using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace FileCheck {
static class L {
    public static bool English;
    static readonly Dictionary<string,string[]> labels=new Dictionary<string,string[]>();
    static L() {
        using(var reader=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("Strings.tsv"))) {
            string line;
            while((line=reader.ReadLine())!=null) {
                var pair=line.Split('\t');
                if(pair.Length>=2) labels.Add(pair[0],pair);
            }
        }
    }
    public static string T(string key) {
        string[] pair;
        return key!=null&&labels.TryGetValue(key,out pair)?pair[English?1:pair.Length==3?2:0]:key;
    }
    public static void Bind(ResourceDictionary resources) {
        foreach(var key in labels.Keys) resources[key]=T(key);
    }
}

public class Preferences {
    public bool Dark,English;
    public static Preferences Read(string path) {
        try {
            return new JavaScriptSerializer().Deserialize<Preferences>(File.ReadAllText(path))??new Preferences();
        } catch(Exception) { return new Preferences(); }
    }
    public void Store(string path) {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        File.WriteAllText(path,new JavaScriptSerializer().Serialize(this));
    }
}

public partial class App {
    readonly Preferences settings;
    readonly string config;
    void SaveOptions() {
        if(config==null)return;
        try {settings.Store(config);}
        catch(Exception ex) {Status((L.English?"Could not save preferences. ":"偏好设置未能保存。 ")+ex.Message);}
    }
    void SetTheme() {
        bool dark=settings.Dark;
        var colors=new Dictionary<string,string>{
            {"Canvas",dark?"#101B25":"#F3F7FA"},{"Ink",dark?"#E5EFF5":"#163449"},
            {"Secondary",dark?"#A9C1D1":"#506C7E"},{"Surface",dark?"#192935":"#FFFFFF"},
            {"Line",dark?"#314757":"#DCE7EC"},{"Input",dark?"#11212E":"#FBFDFE"},
            {"Soft",dark?"#253D4D":"#EDF4F7"},{"InputLine",dark?"#476274":"#BED2DD"},
            {"ButtonInk",dark?"#D8E9F2":"#204760"},{"Accent",dark?"#64DEBF":"#00786D"},
            {"Focus",dark?"#2B524F":"#DFF3F3"}
        };
        foreach(var pair in colors) {
            var brush=new SolidColorBrush((Color)ColorConverter.ConvertFromString(pair.Value));
            brush.Freeze();
            w.Resources[pair.Key]=brush;
        }
        Btn("Theme").Content=L.T(dark?"浅色模式":"深色模式");
    }
    void RefreshLabels() {
        int selection=Combo("Filter").SelectedIndex;
        L.English=settings.English;
        L.Bind(w.Resources);
        w.InvalidateMeasure();
        Btn("Language").Content=L.English?"简体中文":"English";
        SetTheme();
        var columns=Get<DataGrid>("Results").Columns;
        columns[0].Header=L.T("状态");columns[1].Header=L.T("文件或目录");columns[2].Header=L.T("详情");
        Labels(mode);
        if(current!=null) {
            Display(current);
            Combo("Filter").SelectedIndex=Math.Max(0,selection);
        } else Reset();
    }
}

public static class Exporter {
    static string Field(string text) {
        string value=text??"";
        // Some spreadsheet readers trim leading whitespace before detecting formulas.
        int i=0;
        while(i<value.Length&&(Char.IsWhiteSpace(value[i])||Char.IsControl(value[i])||value[i]=='\uFEFF')) i++;
        if((i<value.Length&&"=+-@＝＋－＠".IndexOf(value[i])>=0) ||
           (value.Length>0&&"\r\n\t".IndexOf(value[0])>=0)) value="'"+value;
        return "\""+value.Replace("\"","\"\"")+"\"";
    }
    static void Line(TextWriter output,params string[] fields) {
        output.WriteLine(String.Join(",",fields.Select(Field)));
    }
    public static void Save(Report report,string path,bool csv) {
        using(var stream=new FileStream(path,FileMode.CreateNew,FileAccess.Write))
        using(var writer=new StreamWriter(stream,new UTF8Encoding(csv))) {
            if(!csv) {
                writer.Write(new JavaScriptSerializer {MaxJsonLength=Int32.MaxValue}.Serialize(report));
                return;
            }
            writer.NewLine="\r\n";
            Line(writer,L.T("任务"),L.T("状态"),L.T("文件或目录"),L.T("详情"),L.T("摘要"));
            if(report.Rows.Count==0) Line(writer,report.Mode,L.T("无明细"),"","",report.Summary);
            bool first=true;
            foreach(var row in report.Rows) {
                Line(writer,report.Mode,row.Type,row.Path,row.Detail,first?report.Summary:"");
                first=false;
            }
        }
    }
}
}
