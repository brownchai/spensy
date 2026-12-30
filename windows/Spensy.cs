// The Windows app: starts Spensy's server, opens it in the browser, and stops it again on Quit. It lives beside the clock.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Program {
    static string port = Environment.GetEnvironmentVariable("SPENSY_PORT") ?? "4830";
    static string url = "http://127.0.0.1:" + port;
    static string data = Environment.GetEnvironmentVariable("SPENSY_DATA_DIR") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Spensy");
    static Process server;
    static StreamWriter log;
    static StringBuilder said = new StringBuilder();
    static volatile bool quitting;

    [STAThread]
    static void Main() {
        Application.EnableVisualStyles();
        bool first;
        using (new Mutex(true, "Spensy-" + port, out first)) {
            // Already open: a second double-click only brings the page back.
            if (!first) { if (Wait(60)) Show(); return; }
            var menu = new ContextMenuStrip();
            menu.Items.Add("Open Spensy", null, delegate { Show(); });
            menu.Items.Add("Show data folder", null, delegate { Process.Start("explorer.exe", "\"" + data + "\""); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Quit Spensy", null, delegate { Application.Exit(); });
            var icon = new NotifyIcon { Text = "Spensy", Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), ContextMenuStrip = menu, Visible = true };
            icon.MouseClick += delegate(object s, MouseEventArgs e) { if (e.Button == MouseButtons.Left) Show(); };
            icon.BalloonTipClicked += delegate { Show(); };
            Application.ApplicationExit += delegate { icon.Visible = false; Stop(); };
            var ui = new Control(); ui.CreateControl(); var handle = ui.Handle;
            new Thread(delegate() {
                string error = null;
                try { if (!Running()) Start(); if (!Wait(60)) error = Said(); } catch (Exception e) { error = e.Message; }
                if (quitting) return;
                ui.BeginInvoke((Action)delegate {
                    if (error == null) { Show(); icon.ShowBalloonTip(8000, "Spensy is running", "It is beside the clock. Click the icon to open it, right-click to quit.", ToolTipIcon.None); return; }
                    Stop();
                    MessageBox.Show(error == "" ? "Nothing in your records was changed." : error, "Spensy could not start", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    Application.Exit();
                });
            }) { IsBackground = true }.Start();
            Application.Run();
        }
    }
    static void Start() {
        var home = AppDomain.CurrentDomain.BaseDirectory;
        if (!File.Exists(Path.Combine(home, "node.exe"))) throw new Exception("Some files are missing. Right-click the downloaded zip file, choose Extract All, and open Spensy from the extracted folder.");
        Directory.CreateDirectory(data);
        log = new StreamWriter(Path.Combine(data, "server.log"), false, new UTF8Encoding(false)) { AutoFlush = true };
        server = new Process { StartInfo = new ProcessStartInfo(Path.Combine(home, "node.exe"), "\"" + Path.Combine(home, @"app\server\index.ts") + "\"") {
            WorkingDirectory = Path.Combine(home, "app"), UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 } };
        DataReceivedEventHandler write = delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) lock (said) { said.AppendLine(e.Data); log.WriteLine(e.Data); } };
        server.OutputDataReceived += write; server.ErrorDataReceived += write;
        server.Start(); server.BeginOutputReadLine(); server.BeginErrorReadLine();
    }
    static string Said() { lock (said) { var s = said.ToString(); return s.Length > 800 ? s.Substring(s.Length - 800) : s; } }
    // Every change is already on the disk, so ending the server loses nothing.
    static void Stop() { quitting = true; try { if (server != null && !server.HasExited) { server.Kill(); server.WaitForExit(3000); } } catch (InvalidOperationException) { } }
    static void Show() { if (Environment.GetEnvironmentVariable("SPENSY_NO_BROWSER") == null) Process.Start(url); }
    static bool Wait(int seconds) {
        var end = DateTime.Now.AddSeconds(seconds);
        while (DateTime.Now < end && !quitting) { if (Running()) return true; if (server != null && server.HasExited) return false; Thread.Sleep(200); }
        return false;
    }
    static bool Running() {
        try {
            var ask = (HttpWebRequest)WebRequest.Create(url + "/api/health"); ask.Timeout = 2000; ask.Proxy = null;
            using (var answer = ask.GetResponse()) using (var r = new StreamReader(answer.GetResponseStream())) return r.ReadToEnd().Contains("\"spensy\"");
        } catch (WebException) { return false; }
    }
}
