using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Threading;
using System.Diagnostics;
using System.Web.Script.Serialization;

namespace FileCheck {
public class Row {
    [ScriptIgnore] public Change Proposed;
    readonly string type,path,detail;
    readonly object[] values;
    public string Type {get{return L.T(type);}}
    public string Path {get{return path;}}
    public string Detail {
        get {
            if(Proposed!=null || type=="已改名" || type=="已撤销") return detail;
            return values.Length==0?L.T(detail):String.Format(L.T(detail),values);
        }
    }
    public Row(string type,string path,string detail,params object[] args) {
        this.type=type;this.path=path;this.detail=detail;values=args;
    }
}
public class Entry {
    public string Rel, Full;
    public bool Dir;
}
public class Change {
    public string Before, After, Fingerprint;
}
public class Report {
    public List<Row> Rows = new List<Row>();
    public int Source, Target, Equal, Skipped;
    public string Root, Destination;
    string mode,summary;
    [ScriptIgnore] public string EnglishSummary;
    public string Summary {get{return L.English?EnglishSummary??summary:summary;}set{summary=value;}}
    public string Mode {get{return L.T(mode);}set{mode=value;}}
    [ScriptIgnore] public List<Change> Plan = new List<Change>();
    [ScriptIgnore] public string Journal;
    public void Add(string type,string path,string detail,params object[] args) { Rows.Add(new Row(type,path,detail,args)); }
    public void Skip(string path,string detail,params object[] args) { Skipped++; Add("未检查",path,detail,args); }
    public void Propose(Change change,string type,string path,string detail) {
        Plan.Add(change);
        Rows.Add(new Row(type,path,detail){Proposed=change});
    }
    public Report Selected(IEnumerable<Row> visible) {
        return new Report {Root=Root,Journal=Journal,
            Plan=visible.Where(row=>row.Proposed!=null).Select(row=>row.Proposed).ToList()};
    }
}
public class Rules {
    public string Find="", Replace="", Prefix="", Suffix="";
    public bool Recursive;
    public string Suggest(string file) {
        var ext = Path.GetExtension(file);
        var stem = file.Substring(0,file.Length-ext.Length);
        if(Find.Length>0) {
            if(!stem.Contains(Find)) return file;
            stem=stem.Replace(Find,Replace);
        }
        return Prefix+stem+Suffix+ext;
    }
}
public partial class Engine {
    readonly CancellationToken cancel;
    readonly Action<string> notify;
    readonly Stopwatch clock=Stopwatch.StartNew();
    public Engine(CancellationToken token,Action<string> progress) { cancel=token;notify=progress; }
    void Tick(string status) {
        cancel.ThrowIfCancellationRequested();
        if(clock.ElapsedMilliseconds>=100) { notify(status); clock.Restart(); }
    }
    static readonly Regex Reserved=new Regex(@"^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]) *(\.|$)",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    static readonly char[] Invalid=Path.GetInvalidFileNameChars();
    static string Key(string p) { return p.Normalize().ToUpperInvariant(); }
    public static string Problem(string name,bool nas) {
        if(nas) return Encoding.UTF8.GetByteCount(name)>255 ? "名称超过 255 字节" : null;
        if(String.IsNullOrWhiteSpace(name)||name.IndexOfAny(Invalid)>=0) return "名称为空或含非法字符";
        if(Reserved.IsMatch(name)) return "Windows 保留名称";
        if(name.EndsWith(" ",StringComparison.Ordinal)||name.EndsWith(".",StringComparison.Ordinal)) return "结尾为空格或句点";
        if(name.Length>255) return "名称超过 255 个代码单元";
        return null;
    }
    public static string IOPath(string path) {
        if(path.StartsWith(@"\\?\")) return path;
        return path.StartsWith(@"\\")?@"\\?\UNC\"+path.Substring(2):@"\\?\"+path;
    }
    public static string Root(string input) {
        if(String.IsNullOrWhiteSpace(input)) throw new ArgumentException(L.T("请选择目录。"));
        string p=input.Trim().Trim('"').Replace('/','\\');
        if(!Regex.IsMatch(p,@"^(?:[a-zA-Z]:\\|\\\\[^\\?.][^\\]*\\[^\\]+)"))
            throw new ArgumentException(L.T("请使用盘符开头的完整路径或网络共享路径。"));
        p=Path.GetFullPath(p);
        if(p.Split('\\').Any(part=>String.Equals(part,".filecheck-v2",StringComparison.OrdinalIgnoreCase)))
            throw new ArgumentException(L.T("保留目录不可作为工作目录。"));
        if(!Directory.Exists(IOPath(p))) throw new IOException(L.T("目录不存在或无法访问。")+ " " +p);
        CheckParents(IOPath(p));
        return p.TrimEnd('\\')+"\\";
    }
    static void CheckParents(string folder) {
        for(var d=new DirectoryInfo(folder);d!=null;d=d.Parent)
            if((File.GetAttributes(d.FullName)&FileAttributes.ReparsePoint)!=0)
                throw new IOException(L.T("为避免跨目录操作，不能使用链接目录。")+ " "+d.FullName);
    }
    static void Separate(string a,string b) {
        if(a.StartsWith(b,StringComparison.OrdinalIgnoreCase)||b.StartsWith(a,StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException(L.T("源目录与目标目录不能相同或互相包含。"));
    }
    static bool Expected(Exception e) {
        return e is IOException || e is UnauthorizedAccessException || e is System.Security.SecurityException;
    }
    List<Entry> Scan(string root,string side,Report r,bool recursive=true,bool rename=false) {
        root=IOPath(root);
        var list=new List<Entry>();
        var stack=new Stack<string>();
        stack.Push(root);
        while(stack.Count!=0) {
            var folder=stack.Pop();
            try {
                foreach(string path in Directory.EnumerateFileSystemEntries(folder)) {
                    Tick(L.T("正在枚举")+" "+L.T(side)+" · "+list.Count.ToString("N0"));
                    var rel=path.Substring(root.Length);
                    if(String.Equals(Path.GetFileName(path),".filecheck-v2",StringComparison.OrdinalIgnoreCase)) continue;
                    try {
                        var attr=File.GetAttributes(path);
                        if((attr&FileAttributes.ReparsePoint)!=0 ||
                           (rename && (attr&(FileAttributes.Hidden|FileAttributes.System))!=0)) {
                            r.Skip(L.T(side)+" · "+rel,"跳过链接、重解析点或受保护的项目。");continue;
                        }
                        var item=new Entry {Full=path,Rel=rel,Dir=(attr&FileAttributes.Directory)!=0};
                        list.Add(item);
                        if(item.Dir&&recursive) stack.Push(path);
                    } catch(Exception ex) { if(!Expected(ex)) throw; r.Skip(L.T(side)+" · "+rel,ex.Message); }
                }
            } catch(Exception ex) { if(!Expected(ex)) throw; r.Skip(L.T(side)+" · "+folder,ex.Message); }
        }
        return list;
    }
    public Report Compare(string source,string target,bool verify,bool nas=false) {
        string a=Root(source),b=String.IsNullOrWhiteSpace(target)?null:Root(target);
        if(verify&&b==null) throw new ArgumentException(L.T("完整性校验需要目标目录。"));
        if(b!=null) Separate(a,b);
        var r=new Report {Root=a,Destination=b, Mode=verify?"SHA-256 校验":nas?"NAS 预检":"Windows 预检"};
        var left=Scan(a,"源目录",r);
        var right=b==null?new List<Entry>():Scan(b,"目标目录",r);
        r.Source=left.Count;r.Target=right.Count;
        if(verify) Verify(r,left,right);
        else {
            var other=right.ToLookup(i=>Key(i.Rel));
            var seen=new Dictionary<string,string>();
            foreach(var f in left) {
                Tick(L.T("检查名称")+" · "+f.Rel);
                var name=Path.GetFileName(f.Rel);
                string problem=Problem(name,nas);
                if(problem!=null) r.Add("名称风险",f.Rel,problem);
                if(!nas&&(b??"").Length+f.Rel.Length>=260)
                    r.Add("长路径",f.Rel,"达到传统 Windows 路径长度限制，建议缩短目录层级。");
                var id=Key(f.Rel);
                if(seen.ContainsKey(id)) r.Add("源内重名",f.Rel,"可能与 {0} 冲突。",seen[id]);
                else seen.Add(id,f.Rel);
                foreach(var x in other[id]) if(!(x.Dir&&f.Dir&&x.Rel==f.Rel))
                    r.Add("目标冲突",f.Rel,x.Dir==f.Dir?"目标已有同名项 · {0}":"文件与目录类型不同 · {0}",x.Rel);
            }
        }
        r.EnglishSummary=String.Format("Source {0:N0}   ·   {1}   ·   {2}Issues {3:N0}   ·   Skipped {4:N0}",
            r.Source,b==null?"No target":"Target "+r.Target.ToString("N0"),
            verify?"Identical files "+r.Equal.ToString("N0")+"   ·   ":"",r.Rows.Count-r.Skipped,r.Skipped);
        r.Summary=String.Format("源 {0:N0} 项   ·   {1}   ·   {2}发现 {3:N0} 项问题   ·   {4:N0} 项未检查",
            r.Source,b==null?"未指定目标":"目标 "+r.Target.ToString("N0")+" 项",
            verify?"内容一致 "+r.Equal.ToString("N0")+" 个文件   ·   ":"",r.Rows.Count-r.Skipped,r.Skipped);
        return r;
    }
    void Verify(Report r,List<Entry> left,List<Entry> right) {
        var remaining=right.ToDictionary(e=>e.Rel,StringComparer.Ordinal);
        int n=0;
        foreach(var f in left) {
            string progress=L.T("校验")+" "+(++n)+" / "+left.Count+" · "+f.Rel;
            Tick(progress);
            Entry dest;
            if(!remaining.TryGetValue(f.Rel,out dest)) {r.Add("目标缺失",f.Rel,"目标目录中未找到完全相同的相对路径。");continue;}
            remaining.Remove(f.Rel);
            if(dest.Dir!=f.Dir) {r.Add("类型不同",f.Rel,"文件与文件夹无法对应。");continue;}
            if(f.Dir) continue;
            try {
                using(var s=OpenRead(f.Full))
                using(var t=OpenRead(dest.Full)) {
                    if(s.Length!=t.Length) r.Add("大小不同",f.Rel,"源 {0} 字节   ·   目标 {1} 字节",s.Length,t.Length);
                    else if(Digest(s,progress)!=Digest(t,progress)) r.Add("内容不同",f.Rel,"文件大小相同，SHA-256 摘要不同。");
                    else r.Equal++;
                }
            } catch(Exception ex) { if(!Expected(ex)) throw; r.Skip(f.Rel,ex.Message); }
        }
        foreach(var x in remaining.Values) {Tick(L.T("核对目标独有项目"));r.Add("仅目标有",x.Rel,"源目录无对应项，请手动核实。");}
    }
    static FileStream OpenRead(string path) {
        return new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read,65536,FileOptions.SequentialScan);
    }
    string Digest(FileStream file,string progress) {
        using(var hash=SHA256.Create()) {
            var buffer=new byte[131072];int count;
            while((count=file.Read(buffer,0,buffer.Length))>0) {
                Tick(progress);
                hash.TransformBlock(buffer,0,count,buffer,0);
            }
            hash.TransformFinalBlock(buffer,0,0);
            return Convert.ToBase64String(hash.Hash);
        }
    }
}
}
