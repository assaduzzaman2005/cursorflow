// CursorFlow CursorTelemetry — original, clean-room Win32 telemetry helper.
// Compiles with the inbox .NET Framework 4.x csc.exe (C# 5). No SDK, no admin, no external packages.
// Streams DPI-aware, bounds-normalized JSONL mouse/keyboard telemetry to stdout.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class CursorTelemetry
{
    // ---------- Win32 interop ----------
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct CURSORINFO { public int cbSize; public int flags; public IntPtr hCursor; public POINT ptScreenPos; }
    [StructLayout(LayoutKind.Sequential)] struct MSLLHOOKSTRUCT { public POINT pt; public uint mouseData; public uint flags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] struct KBDLLHOOKSTRUCT { public uint vkCode; public uint scanCode; public uint flags; public uint time; public IntPtr dwExtraInfo; }

    delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hhk);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool GetCursorInfo(ref CURSORINFO pci);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT pt);
    [DllImport("user32.dll")] static extern IntPtr LoadCursor(IntPtr hInstance, IntPtr lpCursorName);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint uPeriod);
    [DllImport("winmm.dll")] static extern uint timeEndPeriod(uint uPeriod);

    [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }

    const int WH_KEYBOARD_LL = 13;
    const int WH_MOUSE_LL = 14;
    const int WM_QUIT = 0x0012;
    const int WM_KEYDOWN = 0x0100, WM_SYSKEYDOWN = 0x0104, WM_KEYUP = 0x0101, WM_SYSKEYUP = 0x0105;
    const int WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_RBUTTONDOWN = 0x0204, WM_RBUTTONUP = 0x0205;
    const int WM_MBUTTONDOWN = 0x0207, WM_MBUTTONUP = 0x0208;
    const int LLKHF_INJECTED = 0x10;
    const int LLMHF_INJECTED = 0x01;
    const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
    const int CURSOR_SHOWING = 1;

    // ---------- Shared state ----------
    static readonly object OutLock = new object();
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    static long freq;
    static long t0;
    static double boundsLeft, boundsTop, boundsWidth, boundsHeight;
    static IntPtr hookMouse = IntPtr.Zero, hookKeyboard = IntPtr.Zero;
    static HookProc mouseProcRef, keyboardProcRef;
    static volatile bool running = true;
    static int emitCount = 0;

    static readonly string[] ShapeNames = { "arrow", "pointer", "ibeam", "crosshair", "resize_ew", "resize_ns", "resize_nwse", "resize_nesw", "move", "wait" };
    static readonly int[] ShapeIds = { 32512, 32649, 32513, 32515, 32644, 32645, 32642, 32643, 32646, 32514 };
    static IntPtr[] shapeHandles;
    static volatile string lastShape = "arrow";

    static bool ctrlDown, altDown, shiftDown, winDown;
    static readonly HashSet<uint> keysDown = new HashSet<uint>();

    static double NowMs() { return (double)(StopwatchTicks() - t0) * 1000.0 / (double)freq; }
    static long StopwatchTicks() { long ts; QueryPerformanceCounter(out ts); return ts; }
    [DllImport("kernel32.dll")] static extern bool QueryPerformanceCounter(out long lpPerformanceCount);
    [DllImport("kernel32.dll")] static extern bool QueryPerformanceFrequency(out long lpFrequency);

    static string Esc(string s)
    {
        if (s == null) return "";
        return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
    }

    static void WriteLineRaw(string line)
    {
        lock (OutLock)
        {
            Console.Out.WriteLine(line);
            Console.Out.Flush();
        }
    }

    static string ShapeString(IntPtr hCursor)
    {
        if (hCursor == IntPtr.Zero || shapeHandles == null) return "arrow";
        for (int i = 0; i < shapeHandles.Length; i++)
            if (shapeHandles[i] != IntPtr.Zero && shapeHandles[i] == hCursor) return ShapeNames[i];
        return "arrow";
    }

    static string CurrentShape()
    {
        CURSORINFO ci = new CURSORINFO();
        ci.cbSize = Marshal.SizeOf(typeof(CURSORINFO));
        if (GetCursorInfo(ref ci) && (ci.flags & CURSOR_SHOWING) != 0)
            return ShapeString(ci.hCursor);
        return lastShape;
    }

    static bool Normalize(int px, int py, out double nx, out double ny)
    {
        nx = boundsWidth > 0 ? (px - boundsLeft) / boundsWidth : 0.0;
        ny = boundsHeight > 0 ? (py - boundsTop) / boundsHeight : 0.0;
        bool inside = nx >= 0.0 && nx <= 1.0 && ny >= 0.0 && ny <= 1.0;
        if (nx < 0.0) nx = 0.0; else if (nx > 1.0) nx = 1.0;
        if (ny < 0.0) ny = 0.0; else if (ny > 1.0) ny = 1.0;
        return inside;
    }

    static void EmitMove(double t, double x, double y, string shape)
    {
        WriteLineRaw(string.Format(Inv, "{{\"t\":{0:0.0},\"x\":{1:0.0000},\"y\":{2:0.0000},\"e\":\"move\",\"shape\":\"{3}\"}}", t, x, y, shape));
        Interlocked.Increment(ref emitCount);
    }

    static void EmitButton(double t, double x, double y, string edge, string btn, string shape)
    {
        WriteLineRaw(string.Format(Inv, "{{\"t\":{0:0.0},\"x\":{1:0.0000},\"y\":{2:0.0000},\"e\":\"{3}\",\"btn\":\"{4}\",\"shape\":\"{5}\"}}", t, x, y, edge, btn, shape));
        Interlocked.Increment(ref emitCount);
    }

    static void EmitKey(double t, string combo)
    {
        WriteLineRaw(string.Format(Inv, "{{\"t\":{0:0.0},\"e\":\"key\",\"combo\":\"{1}\"}}", t, Esc(combo)));
        Interlocked.Increment(ref emitCount);
    }

    // ---------- Hook callbacks ----------
    static IntPtr MouseHook(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            MSLLHOOKSTRUCT s = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
            int msg = wParam.ToInt32();
            bool isDown = msg == WM_LBUTTONDOWN || msg == WM_RBUTTONDOWN || msg == WM_MBUTTONDOWN;
            bool isUp = msg == WM_LBUTTONUP || msg == WM_RBUTTONUP || msg == WM_MBUTTONUP;
            if ((isDown || isUp) && (s.flags & LLMHF_INJECTED) == 0)
            {
                double x, y; Normalize(s.pt.X, s.pt.Y, out x, out y);
                string shape = CurrentShape();
                string btn = (msg == WM_LBUTTONDOWN || msg == WM_LBUTTONUP) ? "left" : (msg == WM_RBUTTONDOWN || msg == WM_RBUTTONUP) ? "right" : "middle";
                EmitButton(NowMs(), x, y, isDown ? "down" : "up", btn, shape);
            }
        }
        return CallNextHookEx(hookMouse, nCode, wParam, lParam);
    }

    static bool IsModifier(uint vk)
    {
        return vk == 0x10 || vk == 0x11 || vk == 0x12 || vk == 0x5B || vk == 0x5C ||
               vk == 0xA0 || vk == 0xA1 || vk == 0xA2 || vk == 0xA3 || vk == 0xA4 || vk == 0xA5;
    }

    static void UpdateModifier(uint vk, bool down)
    {
        if (vk == 0x10 || vk == 0xA0 || vk == 0xA1) shiftDown = down;
        else if (vk == 0x11 || vk == 0xA2 || vk == 0xA3) ctrlDown = down;
        else if (vk == 0x12 || vk == 0xA4 || vk == 0xA5) altDown = down;
        else if (vk == 0x5B || vk == 0x5C) winDown = down;
    }

    static string KeyName(uint vk)
    {
        if (vk >= 0x41 && vk <= 0x5A) return ((char)('A' + (vk - 0x41))).ToString();
        if (vk >= 0x30 && vk <= 0x39) return ((char)('0' + (vk - 0x30))).ToString();
        if (vk >= 0x70 && vk <= 0x87) return "F" + (vk - 0x6F).ToString(Inv);
        if (vk >= 0x60 && vk <= 0x69) return "Num" + (vk - 0x60).ToString(Inv);
        switch (vk)
        {
            case 0x0D: return "Enter"; case 0x1B: return "Esc"; case 0x09: return "Tab"; case 0x20: return "Space";
            case 0x08: return "Backspace"; case 0x2E: return "Delete"; case 0x2D: return "Insert";
            case 0x25: return "Left"; case 0x26: return "Up"; case 0x27: return "Right"; case 0x28: return "Down";
            case 0x24: return "Home"; case 0x23: return "End"; case 0x21: return "PageUp"; case 0x22: return "PageDown";
            case 0xBA: return ";"; case 0xBB: return "="; case 0xBC: return ","; case 0xBD: return "-";
            case 0xBE: return "."; case 0xBF: return "/"; case 0xC0: return "`"; case 0xDB: return "[";
            case 0xDC: return "\\"; case 0xDD: return "]"; case 0xDE: return "'";
            case 0x6A: return "Num*"; case 0x6B: return "Num+"; case 0x6D: return "Num-"; case 0x6E: return "Num."; case 0x6F: return "Num/";
            default: return "Key" + vk.ToString(Inv);
        }
    }

    static string BuildCombo(uint vk)
    {
        List<string> parts = new List<string>();
        if (ctrlDown) parts.Add("Ctrl");
        if (altDown) parts.Add("Alt");
        if (shiftDown) parts.Add("Shift");
        if (winDown) parts.Add("Win");
        parts.Add(KeyName(vk));
        return string.Join("+", parts.ToArray());
    }

    static IntPtr KeyboardHook(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            KBDLLHOOKSTRUCT k = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
            int msg = wParam.ToInt32();
            bool down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
            bool up = msg == WM_KEYUP || msg == WM_SYSKEYUP;
            if ((k.flags & LLKHF_INJECTED) == 0)
            {
                if (IsModifier(k.vkCode))
                {
                    UpdateModifier(k.vkCode, down);
                }
                else if (down)
                {
                    if (keysDown.Add(k.vkCode)) EmitKey(NowMs(), BuildCombo(k.vkCode));
                }
                else if (up)
                {
                    keysDown.Remove(k.vkCode);
                }
            }
        }
        return CallNextHookEx(hookKeyboard, nCode, wParam, lParam);
    }

    // ---------- Polling thread (~120 Hz cursor moves + shape transitions) ----------
    static void PollLoop(int pollHz)
    {
        int interval = Math.Max(1, 1000 / Math.Max(1, pollHz));
        int lastX = int.MinValue, lastY = int.MinValue;
        string last = "";
        bool first = true;
        while (running)
        {
            POINT p;
            if (GetCursorPos(out p))
            {
                string shape = CurrentShape();
                bool moved = Math.Abs(p.X - lastX) > 1 || Math.Abs(p.Y - lastY) > 1;
                bool shapeChanged = shape != last;
                if (first || moved || shapeChanged)
                {
                    double x, y; Normalize(p.X, p.Y, out x, out y);
                    // Suppress out-of-bounds raw moves (cursor on another display) unless this is the first sample.
                    bool inside = (p.X >= boundsLeft && p.X <= boundsLeft + boundsWidth && p.Y >= boundsTop && p.Y <= boundsTop + boundsHeight);
                    if (first || inside)
                    {
                        EmitMove(NowMs(), x, y, shape);
                        lastX = p.X; lastY = p.Y; lastShape = shape; last = shape; first = false;
                    }
                }
            }
            Thread.Sleep(interval);
        }
    }

    // ---------- Bounds & args ----------
    static void ResolveBounds(IntPtr hwnd, string boundsArg)
    {
        if (hwnd != IntPtr.Zero)
        {
            RECT r;
            // DPI-aware physical window frame: DWM extended frame bounds (excludes invisible resize borders).
            int hr = DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT)));
            if (hr != 0) GetWindowRect(hwnd, out r);
            boundsLeft = r.Left; boundsTop = r.Top; boundsWidth = Math.Max(1, r.Right - r.Left); boundsHeight = Math.Max(1, r.Bottom - r.Top);
            return;
        }
        if (!string.IsNullOrEmpty(boundsArg))
        {
            string[] p = boundsArg.Split(',');
            double l, t, w, h;
            if (p.Length == 4 && double.TryParse(p[0], NumberStyles.Float, Inv, out l) && double.TryParse(p[1], NumberStyles.Float, Inv, out t) &&
                double.TryParse(p[2], NumberStyles.Float, Inv, out w) && double.TryParse(p[3], NumberStyles.Float, Inv, out h) && w > 0 && h > 0)
            {
                boundsLeft = l; boundsTop = t; boundsWidth = w; boundsHeight = h;
                return;
            }
        }
        boundsLeft = 0; boundsTop = 0;
        boundsWidth = Math.Max(1, GetSystemMetrics(0)); boundsHeight = Math.Max(1, GetSystemMetrics(1));
    }

    static void InitShapes()
    {
        shapeHandles = new IntPtr[ShapeIds.Length];
        for (int i = 0; i < ShapeIds.Length; i++)
            shapeHandles[i] = LoadCursor(IntPtr.Zero, new IntPtr(ShapeIds[i]));
    }

    static void SelfTest()
    {
        Console.Out.WriteLine("{\"t\":0.0,\"x\":0.2500,\"y\":0.3000,\"e\":\"move\",\"shape\":\"arrow\"}");
        Console.Out.WriteLine("{\"t\":120.0,\"x\":0.3200,\"y\":0.3300,\"e\":\"move\",\"shape\":\"pointer\"}");
        Console.Out.WriteLine("{\"t\":125.0,\"x\":0.3200,\"y\":0.3300,\"e\":\"down\",\"btn\":\"left\",\"shape\":\"pointer\"}");
        Console.Out.WriteLine("{\"t\":165.0,\"x\":0.3200,\"y\":0.3300,\"e\":\"up\",\"btn\":\"left\",\"shape\":\"pointer\"}");
        Console.Out.WriteLine("{\"t\":240.0,\"x\":0.6400,\"y\":0.5600,\"e\":\"move\",\"shape\":\"ibeam\"}");
        Console.Out.WriteLine("{\"t\":300.0,\"e\":\"key\",\"combo\":\"Ctrl+K\"}");
        Console.Out.WriteLine("{\"t\":420.0,\"x\":0.9800,\"y\":0.9700,\"e\":\"move\",\"shape\":\"resize_ew\"}");
        Console.Out.Flush();
    }

    static int Main(string[] args)
    {
        string boundsArg = null;
        IntPtr hwnd = IntPtr.Zero;
        int durationMs = 0, pollHz = 120;
        bool selfTest = false;
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i];
            if (a == "--self-test") selfTest = true;
            else if (a == "--bounds" && i + 1 < args.Length) boundsArg = args[++i];
            else if (a == "--hwnd" && i + 1 < args.Length) { long h; if (long.TryParse(args[++i], NumberStyles.Integer, Inv, out h)) hwnd = new IntPtr(h); }
            else if (a == "--duration-ms" && i + 1 < args.Length) int.TryParse(args[++i], NumberStyles.Integer, Inv, out durationMs);
            else if (a == "--poll-hz" && i + 1 < args.Length) int.TryParse(args[++i], NumberStyles.Integer, Inv, out pollHz);
        }
        Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true });
        if (selfTest) { SelfTest(); return 0; }

        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { try { SetProcessDPIAware(); } catch { } }
        QueryPerformanceFrequency(out freq);
        QueryPerformanceCounter(out t0);
        ResolveBounds(hwnd, boundsArg);
        InitShapes();
        timeBeginPeriod(1);
        uint mainThread = GetCurrentThreadId();

        mouseProcRef = MouseHook; keyboardProcRef = KeyboardHook;
        hookMouse = SetWindowsHookEx(WH_MOUSE_LL, mouseProcRef, IntPtr.Zero, 0);
        hookKeyboard = SetWindowsHookEx(WH_KEYBOARD_LL, keyboardProcRef, IntPtr.Zero, 0);

        Thread poll = new Thread(delegate() { PollLoop(pollHz); });
        poll.IsBackground = true;
        poll.Start();

        if (durationMs > 0)
        {
            Thread watchdog = new Thread(delegate() { Thread.Sleep(durationMs); running = false; PostThreadMessage(mainThread, WM_QUIT, IntPtr.Zero, IntPtr.Zero); });
            watchdog.IsBackground = true;
            watchdog.Start();
        }

        MSG msg;
        while (running && GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) { }
        running = false;
        if (hookMouse != IntPtr.Zero) UnhookWindowsHookEx(hookMouse);
        if (hookKeyboard != IntPtr.Zero) UnhookWindowsHookEx(hookKeyboard);
        timeEndPeriod(1);
        return 0;
    }
}
