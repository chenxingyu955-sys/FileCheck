using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Windows;

namespace FileCheck {
public partial class App {
    Process hub;
    string hubSession,hubRoot,hubDestination;
    bool openingHub;
    bool StopHub() {
        if(hub==null||hub.HasExited)return true;
        var prompt=L.English?
          "Close the workspace service? Running scans and backups will stop. Daily backups only run while this workspace is open.":
          "关闭工作台服务会停止当前扫描和备份。每日备份只在工作台运行时执行。确定关闭？";
        if(MessageBox.Show(w,prompt,"FileCheck",MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)!=MessageBoxResult.Yes)return false;
        hub.StandardInput.Close();
        hubSession=null;
        return true;
    }
    internal static Process Launch(string source,string target,string home,bool dark) {
        var folder=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"hub");
        var runtime=Path.Combine(folder,"node.exe");
        var start=new ProcessStartInfo(File.Exists(runtime)?runtime:"node.exe","server.mjs"){
            WorkingDirectory=folder,UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
            StandardOutputEncoding=System.Text.Encoding.UTF8,StandardErrorEncoding=System.Text.Encoding.UTF8
        };
        start.EnvironmentVariables["FILECHECK_DESKTOP"]="1";
        start.EnvironmentVariables["FILECHECK_SOURCE"]=source;
        start.EnvironmentVariables["FILECHECK_TARGET"]=target;
        start.EnvironmentVariables["FILECHECK_HOME"]=home;
        start.EnvironmentVariables["FILECHECK_LANG"]=L.English?"en":"zh";
        start.EnvironmentVariables["FILECHECK_DARK"]=dark?"1":"0";
        start.EnvironmentVariables["FILECHECK_CLEAN"]="1";
        return Process.Start(start);
    }
    async void OpenHub() {
        if(openingHub||job!=null)return;
        openingHub=true;
        Btn("Hub").IsEnabled=false;
        try{
            var source=Engine.Root(Box("Source").Text);
            var target=String.IsNullOrWhiteSpace(Box("Target").Text)?"":Engine.Root(Box("Target").Text);
            if(hub!=null&&!hub.HasExited&&(source!=hubRoot||target!=hubDestination)) {
                if(!StopHub())return;
                if(!await Task.Run(()=>hub.WaitForExit(12000)))throw new IOException(L.English?"Previous workspace is stopping. Try again shortly.":"上个工作台正在停止，请稍后再试。");
            }
            if(hub==null||hub.HasExited||hubSession==null){
                hub=Launch(source,target,Path.Combine(Path.GetDirectoryName(config),"Jobs"),settings.Dark);
                hubRoot=source;hubDestination=target;
                var ready=hub.StandardOutput.ReadLineAsync();
                if(await Task.WhenAny(ready,Task.Delay(15000))!=ready){
                    hub.StandardInput.Close();
                    throw new IOException(L.English?"Workspace timed out.":"工作台启动超时。");
                }
                var url=await ready;
                if(url==null||!url.StartsWith("http://127.0.0.1:",StringComparison.Ordinal)){
                    hub.StandardInput.Close();
                    throw new IOException(await hub.StandardError.ReadToEndAsync());
                }
                hubSession=url;
            }
            Process.Start(new ProcessStartInfo(hubSession){UseShellExecute=true});
            Status(L.English?"Workspace running. Keep FileCheck open for scheduled backups.":"本机工作台已启动。执行定时备份时请保持 FileCheck 开启。");
        }catch(Exception ex){Alert(ex.Message);}
        finally{openingHub=false;Btn("Hub").IsEnabled=job==null;}
    }
}
}
