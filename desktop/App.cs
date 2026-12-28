using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using System.Reflection;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Web.Script.Serialization;
using Forms=System.Windows.Forms;
[assembly: AssemblyTitle("FileCheck")]
[assembly: AssemblyVersion("2.0.0.0")]
[assembly: AssemblyCopyright("2026 FileCheck contributors · LicenseRef-MITNC-1.0")]

namespace FileCheck {
public partial class App {
    readonly Window w;
    readonly string logs=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"FileCheck","History");
    readonly string[] modes={"Inspect","Compare","Rename","Undo"};
    readonly string[] titles={"文件迁移预检","核对迁移结果","批量修改文件名","恢复原文件名"};
    readonly string[] hints={
        "检查复制到目标位置时可能发生的重名、路径过长和名称不兼容问题。只读取目录信息。",
        "按相对路径逐项比对。对大小相同的文件读取内容并计算 SHA-256，列出所有差异和未检查项。",
        "仅改普通文件的主文件名，保留扩展名。查找区分大小写，留空时前后缀作用于所有文件。",
        "选择本机账户的改名记录，预览可恢复的文件。原名称被占用或文件已变化时会跳过。"
    };
    readonly string[] action={"开始预检","开始校验","预览改名","预览撤销"};
    int mode;
    Report current;
    CancellationTokenSource job;
    bool changing;
    T Get<T>(string name) where T:FrameworkElement {return (T)w.FindName(name);}
    TextBox Box(string id) {return Get<TextBox>(id);}
    Button Btn(string id) {return Get<Button>(id);}
    ComboBox Combo(string id) {return Get<ComboBox>(id);}
    void Text(string id,string value) {Get<TextBlock>(id).Text=value;}
    void Show(string id,bool value) {Get<FrameworkElement>(id).Visibility=value?Visibility.Visible:Visibility.Collapsed;}
    void Status(string value) {Text("Status",value);Get<TextBlock>("Status").ToolTip=value;}
    void Alert(string message) {MessageBox.Show(w,message,"FileCheck",MessageBoxButton.OK,MessageBoxImage.Information);}
    public App():this(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"FileCheck","preferences.json")) {}
    internal App(string preferencesFile) {
        config=preferencesFile;
        settings=config==null?new Preferences():Preferences.Read(config);
        L.English=settings.English;
        using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("Window.xaml"))
            w=(Window)XamlReader.Load(stream);
        RefreshLabels();
        Btn("Theme").Click+=(s,e)=>{settings.Dark=!settings.Dark;SetTheme();SaveOptions();};
        Btn("Language").Click+=(s,e)=>{settings.English=!settings.English;RefreshLabels();SaveOptions();};
        foreach(var name in modes) Get<RadioButton>(name).Checked+=(s,e)=>SelectMode(Array.IndexOf(modes,((RadioButton)s).Name));
        foreach(var id in new[]{"Source","Target","Find","Replace","Prefix","Suffix"})
            Box(id).TextChanged+=(s,e)=>Reset();
        foreach(var id in new[]{"Source","Target"}) {
            var field=Box(id);
            Btn("Pick"+id).Click+=(s,e)=>{
                using(var dialog=new Forms.FolderBrowserDialog()) {
                    dialog.Description=(L.English?"Choose ":"选择")+L.T(field.Name=="Source"?"源目录":"目标目录");
                    dialog.ShowNewFolderButton=false;
                    if(Directory.Exists(field.Text)) dialog.SelectedPath=field.Text;
                    if(dialog.ShowDialog()==Forms.DialogResult.OK) field.Text=dialog.SelectedPath;
                }
            };
            field.PreviewDragOver+=(s,e)=>{e.Effects=e.Data.GetDataPresent(DataFormats.FileDrop)?DragDropEffects.Copy:DragDropEffects.None;e.Handled=true;};
            field.PreviewDrop+=(s,e)=>{
                var paths=e.Data.GetData(DataFormats.FileDrop) as string[];
                if(paths!=null&&paths.Length==1&&Directory.Exists(paths[0])) field.Text=paths[0];
                else Alert(L.T("请拖入一个文件夹。"));
                e.Handled=true;
            };
        }
        Get<CheckBox>("Recursive").Click+=(s,e)=>Reset();
        Combo("Profile").SelectionChanged+=(s,e)=>Reset();
        Combo("Logs").SelectionChanged+=(s,e)=>Reset();
        Combo("Filter").SelectionChanged+=(s,e)=>Filter();
        Box("Query").TextChanged+=(s,e)=>Filter();
        Btn("Run").Click+=(s,e)=>{if(job==null) Start(false);else {job.Cancel();Status(L.T("正在停止，请等待当前读取结束…"));}};
        Btn("Apply").Click+=(s,e)=>Start(true);
        Btn("Clear").Click+=(s,e)=>{
            foreach(var id in new[]{"Source","Target","Find","Replace","Prefix","Suffix"}) Box(id).Clear();
            Get<CheckBox>("Recursive").IsChecked=false;
            Reset();
        };
        Btn("Export").Click+=(s,e)=>Export();
        Btn("Help").Click+=(s,e)=>Alert(L.English?
            "Preflight maps the contents of the source into the target. Without a target, only relative paths are checked. NAS warns above 255 UTF-8 bytes per name.\n\n"+
            "Verify compares exact, case-sensitive paths and contents. Pause other writes first. No files are copied or deleted.\n\n"+
            "Rename reads file fingerprints. Confirmation applies to ALL eligible filtered rows, regardless of selection. Back up important files first. Undo requires this user account and its local history.\n\n"+
            "Double-click a result for details. CSV and JSON include all rows and may contain private paths. Licensed under MITNC 1.0.\n\nHistory folder  "+logs :
            "迁移预检   将源目录中的内容直接映射到目标目录。目标可留空，此时只检查相对路径。NAS 按每段 255 个 UTF-8 字节预警。\n\n"+
            "完整性校验   逐文件核对内容和路径，区分大小写。不会复制、同步或删除文件。检查时请暂停其他写入。\n\n"+
            "批量改名   预览会读取文件生成指纹。确认后执行当前筛选范围内所有可用项，与鼠标选中行无关。请先备份，避免操作应用程序目录。撤销依赖本机账户记录。\n\n"+
            "双击结果查看完整路径和详情。CSV 和 JSON 导出包含全部结果，可能含完整路径，分享前注意隐私。离线运行，使用 MITNC 1.0 许可。\n\n记录位置  "+logs);
        Get<DataGrid>("Results").MouseDoubleClick+=(s,e)=>{
            var row=Get<DataGrid>("Results").SelectedItem as Row;
            if(row!=null) Alert(row.Type+"\n\n"+row.Path+"\n\n"+row.Detail);
        };
        Btn("Hub").Click+=(s,e)=>OpenHub();
        w.Closing+=(s,e)=>{
            if(job!=null||openingHub){e.Cancel=true;Status(L.T("任务进行中，请等待完成或先停止扫描。"));}
            else if(!StopHub())e.Cancel=true;
        };
        SelectMode(0);
    }
    void Labels(int n) {
        mode=n;
        Text("Title",L.T(titles[n]));Text("Hint",L.T(hints[n]));Btn("Run").Content=L.T(action[n]);
        Show("SourceRow",n!=3); Show("TargetRow",n<=1); Show("ProfilePanel",n==0);
        Text("TargetCaption",n==0?L.T("目标 (可选)"):L.T("目标目录"));
        Show("Patterns",n==2); Show("Recursive",n==2); Show("History",n==3);
        Show("Clear",n!=3); Show("Hub",n<=1);
        Text("OptionHint",n==1?L.T("只读校验   ·   跳过链接及重解析点"):n==3?L.T("仅恢复内容与记录一致的文件"):"");
    }
    void SelectMode(int n) {
        Labels(n);
        if(n==3) {
            try {
                var files=Directory.Exists(logs)?Directory.GetFiles(logs,"*.fcj").OrderByDescending(x=>x).Select(x=>Path.GetFileNameWithoutExtension(x)).ToArray():new string[0];
                Combo("Logs").ItemsSource=files;
                Combo("Logs").SelectedIndex=files.Length>0?0:-1;
            } catch(Exception e) { Alert(e.Message); }
        }
        Reset();
    }
    void Reset() {
        current=null;
        Box("Query").Clear();
        Combo("Filter").ItemsSource=new[]{L.T("全部状态")};
        Combo("Filter").SelectedIndex=0;
        Btn("Export").IsEnabled=false;Show("Apply",false);
        Status(mode==2?L.T("预览不会修改文件。请先备份重要资料。"):L.T("所有操作在本机完成。"));
        Filter();
    }
    void Filter() {
        var query=Box("Query").Text.Trim();
        var type=Combo("Filter").SelectedIndex>0?(string)Combo("Filter").SelectedItem:null;
        var rows=current==null?new List<Row>():current.Rows.Where(row=>
            (type==null||row.Type==type)&&(query.Length==0||
            (row.Type+" "+row.Path+" "+row.Detail).IndexOf(query,StringComparison.OrdinalIgnoreCase)>=0)).ToList();
        Get<DataGrid>("Results").ItemsSource=rows;
        var available=rows.Count(row=>row.Proposed!=null);
        Show("Apply",available>0);
        Btn("Apply").Content=(mode==2?L.T("确认改名"):L.T("确认撤销"))+" ("+available+")";
        Text("Count",current==null?L.T("检查结果"):L.T("结果")+"   "+rows.Count.ToString("N0")+" / "+current.Rows.Count.ToString("N0"));
        Show("Empty",rows.Count==0);
        Text("EmptyText",current==null?
            (mode==3?(Combo("Logs").SelectedIndex<0?L.T("暂无本机改名记录"):L.T("选择一批记录并预览可恢复的文件。")):L.T("粘贴目录路径，或将文件夹拖到上方输入框。")):
            current.Rows.Count>0?L.T("没有符合筛选条件的项目。"):mode>=2?L.T("没有可执行的变更。"):
            mode==1?L.T("未发现差异，请查看下方校验数量。"):L.T("所选范围内未发现风险。"));
    }
    void Display(Report result) {
        current=result;
        Combo("Filter").ItemsSource=new[]{L.T("全部状态")}.Concat(result.Rows.Select(x=>x.Type).Distinct()).ToList();
        Combo("Filter").SelectedIndex=0;
        Filter();Status(result.Summary);Btn("Export").IsEnabled=true;
    }
    async void Start(bool apply) {
        if(job!=null) return;
        var previous=current==null?null:current.Selected(Get<DataGrid>("Results").Items.Cast<Row>());
        if(apply) {
            if(previous==null||previous.Plan.Count==0) return;
            var prompt=(L.English?
                (mode==2?"Rename ":"Restore ")+previous.Plan.Count+" files in the current filter? Selecting a row does not narrow the scope.\n\n":
                "即将"+(mode==2?"改名":"恢复")+"当前筛选范围内的 "+previous.Plan.Count+" 个文件。只选中一行不会缩小范围。\n\n")+
                String.Join("\n",previous.Plan.Take(3).Select(c=>Path.GetFileName(c.Before)+"  →  "+Path.GetFileName(c.After)))+"\n\n"+
                (L.English?"No files will be overwritten. If interrupted, check Undo for partially completed changes. Continue?":
                "不会覆盖已有文件。执行中若发生错误，部分文件可能已经改名，请检查撤销记录。确认继续？");
            if(MessageBox.Show(w,prompt,L.T("确认修改文件名"),MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)!=MessageBoxResult.Yes)return;
        }
        var source=Box("Source").Text;var target=Box("Target").Text;
        var rules=new Rules {Find=Box("Find").Text,Replace=Box("Replace").Text,Prefix=Box("Prefix").Text,Suffix=Box("Suffix").Text,Recursive=Get<CheckBox>("Recursive").IsChecked==true};
        bool nas=Combo("Profile").SelectedIndex==1;
        var log=Combo("Logs").SelectedItem as string;
        Reset();
        var token=new CancellationTokenSource();
        job=token;changing=apply;
        Busy(true);
        try {
            var engine=new Engine(job.Token,msg=>w.Dispatcher.BeginInvoke(new Action(()=>{if(job==token&&!token.IsCancellationRequested) Status(msg);})));
            var result=await Task.Run(()=>{
                if(apply) return engine.Apply(previous,logs);
                if(mode==2) return engine.Preview(source,rules);
                if(mode==3) {
                    if(log==null) throw new InvalidOperationException(L.T("暂无改名记录。"));
                    return engine.UndoPreview(Path.Combine(logs,log+".fcj"));
                }
                return engine.Compare(source,target,mode==1,nas);
            });
            token.Token.ThrowIfCancellationRequested();
            Display(result);
        } catch(OperationCanceledException) {Status(L.T("检查已停止，未生成报告。"));}
        catch(Exception ex) {
            var message=apply?L.T("操作中断，部分项目可能已更改。请检查撤销记录和原目录。"):L.T("未能完成本次检查。");
            Status(message);Alert(message+"\n\n"+ex.Message);
        } finally { job=null;token.Dispose();Busy(false); }
    }
    void Busy(bool active) {
        foreach(var name in new[]{"Tabs","Fields","Options","Clear","Filter","Query","Language","Hub"}) Get<FrameworkElement>(name).IsEnabled=!active;
        Btn("Run").Content=active?(changing?L.T("正在执行…"):L.T("停止检查")):L.T(action[mode]);
        Btn("Run").IsEnabled=!active||!changing;
        Get<ProgressBar>("Progress").IsIndeterminate=active;
        if(active) {Status(L.T("正在处理，请稍候…"));Text("EmptyText",L.T("正在处理…"));}
        else if(current==null) Filter();
    }
    void Export() {
        if(current==null)return;
        var save=new Microsoft.Win32.SaveFileDialog {
            Filter="CSV (*.csv)|*.csv|JSON (*.json)|*.json",AddExtension=true,OverwritePrompt=false,
            FileName="FileCheck-"+DateTime.Now.ToString("yyyyMMdd-HHmmss")
        };
        if(save.ShowDialog(w)!=true)return;
        try {
            string ext=Path.GetExtension(save.FileName).ToLowerInvariant();
            if(ext!=".json"&&ext!=".csv") throw new IOException(L.English?"Choose .csv or .json.":"请使用 .csv 或 .json 扩展名。");
            Exporter.Save(current,save.FileName,ext==".csv");
            Status((L.English?"Exported all rows · ":"已导出全部结果 · ")+save.FileName);
        } catch(Exception e) {Alert((L.English?"Export failed. Choose a new file name.\n":"未能导出，请选择一个未被占用的新文件名。\n")+e.Message);}
    }
    [STAThread] public static void Main() {
        var app=new Application();
        var controller=new App();
        app.Run(controller.w);
    }
}
}
