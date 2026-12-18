using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

[assembly: System.Reflection.AssemblyTitle("OrbitDesk update helper")]

static class CloseForUpdate {
    const uint Query = 0x1000, Terminate = 1;
    const int QuitForUpdate = 0x8044; // WM_APP + 68, electron/main.ts
    delegate bool WindowCallback(IntPtr window, IntPtr data);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern SafeProcessHandle OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(SafeProcessHandle process, int flags, StringBuilder path, ref int length);
    [DllImport("kernel32.dll")]
    static extern bool TerminateProcess(SafeProcessHandle process, uint status);
    [DllImport("user32.dll")]
    static extern bool EnumWindows(WindowCallback callback, IntPtr data);
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32.dll")]
    static extern bool PostMessage(IntPtr window, int message, IntPtr wParam, IntPtr lParam);

    static readonly int Session = Process.GetCurrentProcess().SessionId;
    static string target;

    static bool Matches(SafeProcessHandle handle) {
        int size = 32768;
        var image = new StringBuilder(size);
        return QueryFullProcessImageName(handle, 0, image, ref size)
            && String.Equals(image.ToString(), target, StringComparison.OrdinalIgnoreCase);
    }

    static HashSet<int> Running() {
        var ids = new HashSet<int>();
        foreach (var process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(target))) {
            using (process) {
                if (process.SessionId != Session) continue;
                using (var handle = OpenProcess(Query, false, process.Id)) {
                    if (handle.IsInvalid) {
                        if (Marshal.GetLastWin32Error() == 5) throw new UnauthorizedAccessException();
                        continue; // exited during enumeration
                    }
                    if (Matches(handle)) ids.Add(process.Id);
                }
            }
        }
        return ids;
    }

    static bool Close() {
        var ids = Running();
        if (ids.Count == 0) return true;
        // Include hidden tray windows. Older releases ignore this message.
        EnumWindows(delegate(IntPtr window, IntPtr unused) {
            int pid;
            GetWindowThreadProcessId(window, out pid);
            if (ids.Contains(pid)) PostMessage(window, QuitForUpdate, IntPtr.Zero, IntPtr.Zero);
            return true;
        }, IntPtr.Zero);
        for (int i = 0; i < 32; i++) {
            Thread.Sleep(250);
            if (Running().Count == 0) return true;
        }
        // Recheck the executable using the very handle we terminate, even if a PID was recycled.
        for (int i = 0; i < 3; i++) {
            foreach (int pid in Running()) {
                using (var handle = OpenProcess(Query | Terminate, false, pid)) {
                    if (!handle.IsInvalid && Matches(handle)) TerminateProcess(handle, 0);
                }
            }
            Thread.Sleep(400);
            if (Running().Count == 0) return true;
        }
        return false;
    }

    static int Finish(string exe) {
        Application.EnableVisualStyles();
        using (var form = new Form()) {
            form.Text = "OrbitDesk Setup";
            form.FormBorderStyle = FormBorderStyle.FixedDialog;
            form.StartPosition = FormStartPosition.CenterScreen;
            form.MaximizeBox = form.MinimizeBox = false;
            form.BackColor = Color.White;
            form.Font = new Font("Segoe UI", 10);
            form.ClientSize = new Size(480, 212);
            form.Icon = Icon.ExtractAssociatedIcon(exe);
            var heading = new Label { Text = "Installation complete", AutoSize = true,
                Font = new Font("Segoe UI", 16, FontStyle.Bold), Location = new Point(24, 20) };
            var detail = new Label { Text = "OrbitDesk is ready to use.",
                AutoSize = true, Location = new Point(26, 64) };
            var open = new CheckBox { Text = "Open OrbitDesk", Checked = true,
                AutoSize = true, Location = new Point(30, 104) };
            var footer = new Panel { Dock = DockStyle.Bottom, Height = 64, BackColor = Color.FromArgb(243,245,250) };
            var finish = new Button { Text = "Finish", DialogResult = DialogResult.OK,
                Size = new Size(110, 34), Location = new Point(344, 15), FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(69,68,180), ForeColor = Color.White };
            footer.Controls.Add(finish);
            form.Controls.AddRange(new Control[] { heading, detail, open, footer });
            form.AcceptButton = finish;
            return form.ShowDialog() == DialogResult.OK && open.Checked ? 10 : 0;
        }
    }

    [STAThread]
    static int Main(string[] args) {
        try {
            if (args.Length != 2) return 1;
            target = Path.GetFullPath(args[0]);
            if (Path.GetFileName(target) != "OrbitDesk.exe" && Path.GetFileName(target) != "Daily Maintain Routine.exe") return 1;
            if (args[1] == "finish") return Finish(target);
            try {
                if (Close()) return 0;
            } catch (UnauthorizedAccessException) {}
            if (args[1] != "interactive") return 1;
            var start = new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName,
                "\"" + target + "\" elevated") { UseShellExecute = true, Verb = "runas" };
            using (var helper = Process.Start(start)) {
                helper.WaitForExit();
                return helper.ExitCode;
            }
        } catch (Exception) { return 1; }
    }
}
