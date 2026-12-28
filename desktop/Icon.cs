using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

class IconBuilder {
    // Keep the executable icon consistent with the vector mark in Window.xaml.
    static void Main() {
        int[] sizes={16,32,48,64,128,256};
        using(var output=new BinaryWriter(File.Create("bin/FileCheck.ico"))) {
            output.Write((short)0);output.Write((short)1);output.Write((short)sizes.Length);
            int offset=6+16*sizes.Length;
            var frames=new MemoryStream();
            foreach(int size in sizes) {
                using(var img=new Bitmap(size,size))
                using(var g=Graphics.FromImage(img))
                using(var bg=new SolidBrush(Color.FromArgb(0,120,109)))
                using(var line=new Pen(Color.White,2))
                using(var tick=new Pen(Color.FromArgb(172,252,214),2.5f))
                using(var shape=new GraphicsPath())
                using(var buf=new MemoryStream()) {
                    g.SmoothingMode=SmoothingMode.AntiAlias;
                    g.ScaleTransform(size/34f,size/34f);
                    shape.AddArc(0,0,16,16,180,90);shape.AddArc(18,0,16,16,270,90);
                    shape.AddArc(18,18,16,16,0,90);shape.AddArc(0,18,16,16,90,90);
                    shape.CloseFigure();g.FillPath(bg,shape);
                    g.DrawPolygon(line,new[]{new Point(6,26),new Point(6,8),new Point(14,8),new Point(18,12),new Point(28,12),new Point(28,26)});
                    g.DrawLines(tick,new[]{new Point(12,19),new Point(16,22),new Point(22,15)});
                    img.Save(buf,ImageFormat.Png);
                    output.Write((byte)size);output.Write((byte)size);output.Write((short)0);
                    output.Write((short)1);output.Write((short)32);output.Write((int)buf.Length);output.Write(offset);
                    offset+=(int)buf.Length;buf.WriteTo(frames);
                }
            }
            output.Write(frames.ToArray());
        }
    }
}
