using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Reflection;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Controls;
using System.Windows.Threading;

namespace FileCheck {
public class Tests {
    static int count;
    static void Assert(bool ok,string name) {
        if(!ok)throw new Exception(name);
        Console.WriteLine("PASS "+name);count++;
    }
    static void Throws<T>(Action task,string name) where T:Exception {
        try {task();}catch(T){Assert(true,name);return;}
        throw new Exception(name);
    }
    static string Dir(string baseDir,string name) {return Directory.CreateDirectory(Path.Combine(baseDir,name)).FullName;}
    static string Put(string dir,string file,string data) {
        var path=Path.Combine(dir,file);
        File.WriteAllText(path,data);
        return path;
    }
    static void Screenshot(Window w,string name,int width=1090,int height=710) {
        var content=(FrameworkElement)w.Content;
        content.Measure(new Size(width,height));
        content.Arrange(new Rect(0,0,width,height));content.UpdateLayout();
        Dispatcher.CurrentDispatcher.Invoke(DispatcherPriority.ApplicationIdle, new Action(()=>{}));
        content.Measure(new Size(width,height));
        content.Arrange(new Rect(0,0,width,height));content.UpdateLayout();
        Assert(((DataGrid)w.FindName("Results")).Columns.All(x=>x.ActualWidth>=110),"visible columns "+name);
        var bitmap=new RenderTargetBitmap(width,height,96,96,PixelFormats.Pbgra32);
        bitmap.Render(content);
        var png=new PngBitmapEncoder();
        png.Frames.Add(BitmapFrame.Create(bitmap));
        using(var f=File.Create("bin/"+name+".png")) png.Save(f);
    }
    static void Interface(string a,string b) {
        var app=new Application();
        var pref=Path.Combine(Path.GetDirectoryName(a),"prefs.json");
        var c=new App(pref);
        var window=(Window)typeof(App).GetField("w",BindingFlags.NonPublic|BindingFlags.Instance).GetValue(c);
        var flags=BindingFlags.NonPublic|BindingFlags.Instance;
        var radio=(RadioButton)window.FindName("Compare");
        radio.IsChecked=true;
        ((TextBox)window.FindName("Source")).Text=a;
        ((TextBox)window.FindName("Target")).Text=b;
        var engine=new Engine(CancellationToken.None,x=>{});
        var report=engine.Compare(a,b,true);
        SynchronizationContext.SetSynchronizationContext(new DispatcherSynchronizationContext());
        ((Button)window.FindName("Run")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        var deadline=DateTime.UtcNow.AddSeconds(15);
        while(typeof(App).GetField("job",flags).GetValue(c)!=null && DateTime.UtcNow<deadline) {
            Dispatcher.CurrentDispatcher.Invoke(DispatcherPriority.ApplicationIdle,new Action(()=>{}));
            Thread.Sleep(5);
        }
        var grid=(DataGrid)window.FindName("Results");
        Assert(grid.Items.Count==report.Rows.Count,"WPF results binding");
        var query=(TextBox)window.FindName("Query");
        query.Text="目标缺失";Assert(grid.Items.Count==1,"WPF search");
        query.Clear();
        ((TextBox)window.FindName("Source")).Text=@"D:\归档\项目资料";
        ((TextBox)window.FindName("Target")).Text=@"Z:\备份\项目资料";
        typeof(App).GetMethod("Display",flags).Invoke(c,new object[]{report});
        Screenshot(window,"verify");
        var theme=(Button)window.FindName("Theme");
        var language=(Button)window.FindName("Language");
        var filter=(ComboBox)window.FindName("Filter");
        filter.SelectedItem="大小不同";
        theme.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        language.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Assert(Preferences.Read(pref).English&&Preferences.Read(pref).Dark,"preferences persist");
        Assert(grid.Items.Count==1&&filter.Text=="Size mismatch","language keeps category");
        var size=(Row)grid.Items[0];
        Assert(size.Path=="清单.csv"&&size.Detail=="Source 1 B   ·   Target 2 B","localized result keeps path");
        Assert(((TextBlock)window.FindName("Title")).Text=="Verify copied files","live English title");
        filter.SelectedIndex=0;
        Screenshot(window,"dark");
        Screenshot(window,"compact",876,585);
        Assert(((TextBlock)window.FindName("Status")).Text.Contains("Identical files 3"),"English totals");
        Assert(grid.RowBackground.ToString()=="#FF192935","dark grid");
        language.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        theme.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Assert(!L.English&&filter.Text=="全部状态","restore Chinese");
        ((RadioButton)window.FindName("Rename")).IsChecked=true;
        ((TextBox)window.FindName("Prefix")).Text="2026_";
        typeof(App).GetMethod("Display",flags).Invoke(c,new object[]{engine.Preview(a,new Rules{Prefix="2026_"})});
        Screenshot(window,"rename");
        var apply=(Button)window.FindName("Apply");
        Assert(apply.Visibility==Visibility.Visible,"WPF plan enabled");
        query.Text="简报";
        Assert(apply.Content.ToString()=="确认改名 (1)","filtered count");
        language.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Assert(query.Text=="简报"&&apply.Content.ToString()=="Rename (1)"&&grid.Items.Count==1,"language preserves rename scope");
        Assert(((Row)grid.Items[0]).Proposed!=null,"rename remains actionable");
        language.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        query.Text="does-not-exist";
        Assert(apply.Visibility==Visibility.Collapsed,"empty filter disables changes");
        query.Clear();
        ((TextBox)window.FindName("Prefix")).Text="two";
        Assert(apply.Visibility==Visibility.Collapsed,"edit invalidates plan");
        ((RadioButton)window.FindName("Undo")).IsChecked=true;
        ((RadioButton)window.FindName("Inspect")).IsChecked=true;
        Assert(grid.Items.Count==0,"mode reset");
        Screenshot(window,"inspect");
    }
    static void TestExport(string root) {
        string file=Path.Combine(root,"文件.csv");
        var report=new Report{Mode="改名预览",Summary="含有换行\n和双引号\"的摘要",EnglishSummary="Ready"};
        report.Add("名称风险","  =SUM(1,2)","a\"b,c");
        report.Add("内容不同","@report.txt","line1\r\nline2");
        report.Add("已改名","+run.txt","状态");
        report.Add("已改名","sub\\-safe.txt","-risk");
        Exporter.Save(report,file,true);
        var bytes=File.ReadAllBytes(file);
        var data=File.ReadAllText(file);
        Assert(bytes.Take(3).SequenceEqual(new byte[]{239,187,191}),"Excel UTF-8 BOM");
        Assert(data.Contains("\"a\"\"b,c\"")&&data.Contains("\"line1\r\nline2\""),"CSV quoting and newlines");
        Assert(data.Contains("\"'  =SUM(1,2)\"")&&data.Contains("\"'@report.txt\"")&&data.Contains("\"'+run.txt\"")&&data.Contains("\"'-risk\""),"spreadsheet formula prefixes");
        Assert(data.Contains("\"sub\\-safe.txt\""),"preserve ordinary paths");
        Throws<IOException>(()=>Exporter.Save(report,file,true),"export refuses overwrite");
        L.English=true;
        string json=Path.Combine(root,"data.json");
        Exporter.Save(report,json,false);
        var raw=File.ReadAllText(json);
        Assert(raw.Contains("Hash mismatch")&&raw.Contains("状态")&&raw.Contains("  =SUM(1,2)")&&!raw.Contains("EnglishSummary"),"JSON preserves user text");
        var empty=Path.Combine(root,"empty.csv");
        report.Rows.Clear();
        Exporter.Save(report,empty,true);
        Assert(File.ReadAllText(empty).Contains("\"No entries\"")&&File.ReadAllText(empty).Contains("\"Ready\""),"empty report retains summary");
        L.English=false;
    }
    static void Run(string root) {
        TestExport(root);
        var a=Dir(root,"源目录");var b=Dir(root,"备份");var logs=Dir(root,"记录");
        var e=new Engine(CancellationToken.None,x=>{});
        Assert(Engine.Problem("LPT².xls",false)!=null&&Engine.Problem("aux",false)!=null&&Engine.Problem("COM12.txt",false)==null,"device names");
        Assert(Engine.Problem(new String('文',85),true)==null&&Engine.Problem(new String('文',86),true)!=null,"UTF-8 limit");
        Assert(Engine.Problem("ab.",false)!=null&&Engine.Problem("a:b",false)!=null,"invalid endings");
        Assert(e.Compare(a,b,true).Rows.Count==0,"empty trees");
        Throws<ArgumentException>(()=>e.Compare(a,a,true),"reject same path");
        Throws<ArgumentException>(()=>e.Compare(a,Dir(a,"相册"),true),"reject nested roots");
        Throws<ArgumentException>(()=>e.Compare(a,"",true),"verify requires target");
        Put(a,"简报.docx","AAAA");Put(b,"简报.docx","BBBB");
        Put(a,"清单.csv","1");Put(b,"清单.csv","22");
        Put(a,"项目.txt","ok");Put(b,"项目.txt","ok");
        Put(a,"空白.bin","");Put(b,"空白.bin","");
        Put(a,"图片.png","file");Dir(b,"图片.png");Put(b,"旧报告.txt","extra");
        Put(a,"数据.bin",new string('a',300000));Put(b,"数据.bin",new string('a',300000));
        var report=e.Compare(a,b,true);
        Assert(report.Equal==3,"multi-block, zero-byte and identical files");
        Assert(report.Rows.Count==5&&report.Rows.Any(x=>x.Type=="内容不同")&&report.Rows.Any(x=>x.Type=="大小不同")&&report.Rows.Any(x=>x.Type=="目标缺失")&&report.Rows.Any(x=>x.Type=="仅目标有")&&report.Rows.Any(x=>x.Type=="类型不同"),"differences including empty directories");
        Assert(e.Compare(a,b,false).Rows.Count==6,"preflight conflicts");
        using(File.Open(Path.Combine(a,"项目.txt"),FileMode.Open,FileAccess.ReadWrite,FileShare.None))
            Assert(e.Compare(a,b,true).Skipped==1,"locked file");
        var stop=new Engine(new CancellationToken(true),x=>{});
        Throws<OperationCanceledException>(()=>stop.Compare(a,b,true),"cancellation");
        var d=Dir(root,"改名");
        var first=Put(d,"图-01.tar.gz","abc");var second=Put(d,"图-02.txt","xyz");
        Put(Dir(d,"sub"),"图-03.txt","sub");
        var rules=new Rules{Find="图-",Replace="照片_",Prefix="新",Suffix="_副本"};
        var plan=e.Preview(d,rules);
        Assert(plan.Plan.Count==2&&File.Exists(first)&&File.Exists(second),"read-only preview excludes subdirectories");
        Assert(e.Preview(d,new Rules{Prefix="a\\..\\"}).Plan.Count==0,"reject path injection");
        Assert(e.Preview(d,new Rules{Prefix="x",Recursive=true}).Plan.Count==3,"recursive plan");
        Assert(e.Preview(d,new Rules{Prefix="X",Find="不存在"}).Plan.Count==0,"filter before prefix");
        var applied=e.Apply(plan,logs);
        var moved=Path.Combine(d,"新照片_01.tar_副本.gz");
        Assert(File.ReadAllText(moved)=="abc"&&!File.Exists(second)&&applied.Skipped==0,"execute preserves extensions and bytes");
        var log=Directory.GetFiles(logs).Single();
        Assert(!File.ReadAllText(log).Contains("图-"),"journal is not plaintext");
        var restore=e.UndoPreview(log);
        Assert(restore.Plan.Count==2,"reload undo across sessions");
        File.AppendAllText(log,"partial-");
        restore=e.UndoPreview(log);
        Assert(restore.Plan.Count==2&&restore.Skipped==1,"recover complete entries after truncated journal");
        e.Apply(restore,logs);
        Assert(File.ReadAllText(first)=="abc"&&File.ReadAllText(second)=="xyz","undo restores originals");
        Assert(e.UndoPreview(log).Plan.Count==0,"undo is not repeated");
        var two=Dir(root,"two");
        Put(two,"x.txt","x");Put(two,"xx.txt","xx");
        Assert(e.Preview(two,new Rules{Find="x",Replace="",Prefix="same"}).Plan.Count==0,"many-to-one rejected");
        Assert(e.Preview(two,new Rules{Find="xx",Replace="x"}).Plan.Count==0,"existing name rejected");
        var plan2=e.Preview(d,rules);
        Put(d,"图-01.tar.gz","xyz");
        Put(d,"新照片_02_副本.txt","other");
        Assert(e.Apply(plan2,logs).Skipped==2&&File.ReadAllText(first)=="xyz"&&File.ReadAllText(second)=="xyz","changed source and occupied destination skipped");
        var sandbox=Dir(root,"rollback");
        var journal=Dir(root,"rollbacklog");
        Put(sandbox,"a","a");Put(sandbox,"b","b");
        e.Apply(e.Preview(sandbox,new Rules{Prefix="new_"}),journal);
        var undo=e.UndoPreview(Directory.GetFiles(journal).Single());
        Put(sandbox,"new_a","z");Put(sandbox,"b","other");
        Assert(e.Apply(undo,journal).Skipped==2&&!File.Exists(Path.Combine(sandbox,"a"))&&File.ReadAllText(Path.Combine(sandbox,"b"))=="other","undo guards changes after preview");
        Assert(e.UndoPreview(Directory.GetFiles(journal).Single()).Plan.Count==0,"undo guards subsequent edits");
        var subset=Dir(root,"subset");var logSubset=Dir(root,"logSubset");
        Put(subset,"file1","test1");Put(subset,"file2","test2");
        var p=e.Preview(subset,new Rules{Prefix="move_"});
        var json=new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(p);
        Assert(!json.Contains("Fingerprint")&&!json.Contains("Journal")&&json.Contains("move_file2"),"JSON report excludes internal state");
        e.Apply(p.Selected(p.Rows.Where(x=>x.Path=="file1")),logSubset);
        Assert(File.Exists(Path.Combine(subset,"file2"))&&File.Exists(Path.Combine(subset,"move_file1")),"only filtered items changed");
        string deep=Dir(Dir(Dir(Engine.IOPath(root),new string('x',110)),new string('a',110)),new string('c',72));
        Put(deep,"deep.txt","test");
        Assert(e.Compare(deep.Substring(4),null,false).Source==1,"long local path");
        Assert(e.Compare(root,null,false).Rows.Any(x=>x.Type=="长路径"),"long relative path warning");
        var deepLog=Dir(root,"deepLog");
        var planDeep=e.Preview(deep.Substring(4),new Rules{Prefix="extra-"});
        e.Apply(planDeep,deepLog);
        e.Apply(e.UndoPreview(Directory.GetFiles(deepLog).Single()),deepLog);
        Assert(File.ReadAllText(Path.Combine(deep,"deep.txt"))=="test","long path rename and undo");
        var internalDir=Dir(a,".filecheck-v2");
        Put(internalDir,"archive","test");
        Assert(e.Compare(a,b,true).Rows.Count==5,"internal workspace files excluded");
        Throws<ArgumentException>(()=>Engine.Root(internalDir),"protect history folder");
        using(var server=App.Launch(Engine.Root(a),Engine.Root(b),Dir(root,"local-state"),false)){
            try{
                var ready=server.StandardOutput.ReadLineAsync();
                Assert(ready.Wait(12000)&&ready.Result!=null&&ready.Result.StartsWith("http://127.0.0.1:"),"launch local workspace");
                var url=new Uri(ready.Result);
                using(var client=new System.Net.WebClient()){
                    client.Proxy=null;
                    client.Encoding=Encoding.UTF8;
                    client.Headers["Authorization"]="Bearer "+url.Fragment.Substring(1);
                    var state=client.UploadString(new Uri(url,"/api"),"{\"op\":\"state\"}");
                    Assert(state.Contains("源目录")&&state.Contains("备份"),"local workspace receives paths");
                }
            }finally{
                server.StandardInput.Close();
                Assert(server.WaitForExit(7500),"workspace shuts down with parent");
            }
        }
        Interface(a,b);
    }
    [STAThread] public static int Main() {
        var root=Dir(Path.GetFullPath("bin"),"check-"+Guid.NewGuid().ToString("N"));
        try {Run(root);Console.WriteLine(count+" tests passed");return 0;}
        catch(Exception ex){Console.Error.WriteLine(ex);return 1;}
        finally {
            if(Path.GetDirectoryName(root)==Path.GetFullPath("bin")&&Path.GetFileName(root).StartsWith("check-"))
                Directory.Delete(Engine.IOPath(root),true);
        }
    }
}
}
