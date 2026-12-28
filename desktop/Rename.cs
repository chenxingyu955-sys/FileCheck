using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace FileCheck {
public partial class Engine {
    const FileAttributes Unsafe = FileAttributes.Directory|FileAttributes.ReparsePoint|FileAttributes.Hidden|FileAttributes.System;
    static void ValidatePaths(string before,string after) {
        if(!Path.IsPathRooted(before)||Path.GetFullPath(before)!=before||Path.GetFullPath(after)!=after||
            Path.GetDirectoryName(before)!=Path.GetDirectoryName(after)||
            Problem(Path.GetFileName(before),false)!=null||Problem(Path.GetFileName(after),false)!=null||
            Key(before)==Key(after)) throw new IOException(L.T("只允许同一目录内的有效新文件名。"));
        CheckParents(Path.GetDirectoryName(before));
        if((File.GetAttributes(before)&Unsafe)!=0) throw new IOException(L.T("源项目不再是普通文件。"));
        if(File.Exists(after)||Directory.Exists(after)) throw new IOException(L.T("目标名称已占用，不会覆盖。"));
    }
    string Stamp(string path) {
        using(var f=OpenRead(path))
            return File.GetLastWriteTimeUtc(path).Ticks+"-"+f.Length+"-"+Digest(f,L.T("读取改名前指纹")+" · "+Path.GetFileName(path));
    }
    public Report Preview(string input,Rules rules) {
        if(rules.Find==""&&rules.Replace!="") throw new ArgumentException(L.T("使用替换功能时需先填写查找文字。"));
        if(rules.Find==""&&rules.Prefix==""&&rules.Suffix=="") throw new ArgumentException(L.T("请设置查找、前缀或后缀。"));
        var r=new Report {Root=Root(input),Mode="改名预览"};
        var root=IOPath(r.Root);
        var entries=Scan(root,"源目录",r,rules.Recursive,true);
        r.Source=entries.Count;
        var occupied=new HashSet<string>(entries.Select(x=>Key(x.Full)));
        var candidates=new List<Change>();
        foreach(var e in entries.Where(x=>!x.Dir)) {
            Tick(L.T("规划名称")+" · "+e.Rel);
            var name=Path.GetFileName(e.Full);
            var suggested=rules.Suggest(name);
            if(name==suggested) continue;
            var error=Problem(suggested,false);
            if(error!=null) { r.Add("不可执行",e.Rel,error);continue; }
            var after=Path.Combine(Path.GetDirectoryName(e.Full),suggested);
            if(occupied.Contains(Key(after))) {r.Add("名称冲突",e.Rel,"已占用或仅改变大小写 · {0}",suggested);continue;}
            candidates.Add(new Change {Before=e.Full,After=after});
        }
        foreach(var group in candidates.GroupBy(c=>Key(c.After))) {
            bool conflict=group.Count()>1;
            foreach(var c in group) {
                string rel=c.Before.Substring(root.Length);
                if(conflict) {r.Add("名称冲突",rel,"多项将改为 {0}",Path.GetFileName(c.After));continue;}
                try {
                    ValidatePaths(c.Before,c.After);
                    c.Fingerprint=Stamp(c.Before);
                    r.Propose(c,"待改名",rel,c.After.Substring(root.Length));
                } catch(Exception e) { if(!Expected(e)) throw; r.Skip(rel,e.Message); }
            }
        }
        r.EnglishSummary="Ready to rename "+r.Plan.Count+"   ·   Conflicts or skipped "+(r.Rows.Count-r.Plan.Count)+"   ·   No changes yet";
        r.Summary="预览 · 可改名 "+r.Plan.Count+" 个文件   ·   冲突或跳过 "+(r.Rows.Count-r.Plan.Count)+" 项   ·   尚未更改文件";
        return r;
    }

    // Journal each move separately. An interrupted intent never authorizes an automatic undo.
    public class Record {
        public string State;
        public Change Item;
    }
    static readonly byte[] Entropy=Encoding.UTF8.GetBytes("FileCheck.1.Rename");
    static void Log(FileStream stream,string state,Change c) {
        var json=new JavaScriptSerializer().Serialize(new Record {State=state,Item=c});
        var data=ProtectedData.Protect(Encoding.UTF8.GetBytes(json),Entropy,DataProtectionScope.CurrentUser);
        var line=Encoding.ASCII.GetBytes(Convert.ToBase64String(data)+"\n");
        stream.Write(line,0,line.Length);
        stream.Flush(true);
    }
    public Report UndoPreview(string journal) {
        var r=new Report {Journal=journal,Mode="撤销预览"};
        var js=new JavaScriptSerializer();
        var pending=new Dictionary<string,Change>();
        var done=new Dictionary<string,Change>();
        int lineNumber=0;
        foreach(var line in File.ReadLines(journal)) {
            lineNumber++;
            if(line.Length==0)continue;
            Tick(L.T("读取改名记录"));
            byte[] plain;
            try {
                plain=ProtectedData.Unprotect(Convert.FromBase64String(line),Entropy,DataProtectionScope.CurrentUser);
            } catch(Exception ex) {
                if(!(ex is FormatException || ex is CryptographicException || ex is ArgumentException))throw;
                r.Skip(Path.GetFileName(journal)+" #"+lineNumber,"记录损坏或当前账户无法读取，请手动核对。");
                continue;
            }
            var item=js.Deserialize<Record>(Encoding.UTF8.GetString(plain));
            var c=item.Item;
            if(item.State=="intent") pending[c.Before]=c;
            else {
                pending.Remove(c.Before);
                if(item.State=="done") done[c.Before]=c;
                if(item.State=="undone") done.Remove(c.Before);
            }
        }
        foreach(var c in pending.Values) r.Skip(c.Before,"操作曾中断，请手动核对 {0}",c.After);
        foreach(var c in done.Values) {
            try {
                ValidatePaths(c.After,c.Before);
                if(Stamp(c.After)!=c.Fingerprint) throw new IOException(L.T("文件已变化，不自动撤销。"));
                r.Propose(new Change {Before=c.After,After=c.Before,Fingerprint=c.Fingerprint},
                    "待撤销",c.After,Path.GetFileName(c.Before));
            } catch(Exception e) {if(!Expected(e)) throw; r.Skip(c.After,e.Message);}
        }
        r.EnglishSummary="Ready to restore "+r.Plan.Count+"   ·   Skipped "+r.Skipped+"   ·   No changes yet";
        r.Summary="可恢复 "+r.Plan.Count+" 个文件   ·   跳过 "+r.Skipped+" 项   ·   尚未更改文件";
        return r;
    }
    public Report Apply(Report preview,string logDir) {
        if(preview.Plan.Count==0) throw new InvalidOperationException(L.T("没有可执行的变更。"));
        bool undo=preview.Journal!=null;
        Directory.CreateDirectory(logDir);
        CheckParents(logDir);
        var log=preview.Journal??Path.Combine(logDir,DateTime.Now.ToString("yyyy-MM-dd HH-mm-ss")+"_"+Guid.NewGuid().ToString("N").Substring(0,8)+".fcj");
        if(!String.Equals(Path.GetFullPath(logDir).TrimEnd('\\'),Path.GetDirectoryName(Path.GetFullPath(log)),StringComparison.OrdinalIgnoreCase))
            throw new IOException(L.T("无效记录目录。"));
        var r=new Report {Root=preview.Root,Mode=undo?"撤销改名":"执行改名"};
        int changed=0;
        using(var stream=new FileStream(log,undo?FileMode.Append:FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
            // Separate new records from a possibly truncated final line.
            if(undo)stream.WriteByte(10);
            foreach(var c in preview.Plan) {
                try {
                    Tick(L.T("再次核对")+" · "+Path.GetFileName(c.Before));
                    if(c.Before.StartsWith(IOPath(Path.GetFullPath(logDir)).TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase))
                        throw new IOException(L.T("不能改动 FileCheck 的撤销记录。"));
                    ValidatePaths(c.Before,c.After);
                    if(c.Fingerprint!=Stamp(c.Before)) throw new IOException(L.T("预览后文件已变化，跳过。"));
                    ValidatePaths(c.Before,c.After);
                } catch(Exception e) { if(!Expected(e)) throw; r.Skip(c.Before,e.Message);continue; }
                var original=undo?new Change{Before=c.After,After=c.Before,Fingerprint=c.Fingerprint}:c;
                if(!undo) Log(stream,"intent",original);
                try {
                    File.Move(c.Before,c.After);
                } catch(Exception e) {
                    if(!Expected(e)) throw;
                    if(!undo) Log(stream,"failed",original);
                    r.Skip(c.Before,e.Message);continue;
                }
                Log(stream,undo?"undone":"done",original);
                changed++;
                r.Add(undo?"已撤销":"已改名",c.Before,Path.GetFileName(c.After));
            }
        }
        r.EnglishSummary=(undo?"Restored ":"Renamed ")+changed+"   ·   Skipped "+r.Skipped;
        r.Summary=(undo?"已恢复 ":"已改名 ")+changed+" 个文件   ·   跳过 "+r.Skipped+" 项";
        return r;
    }
}
}
