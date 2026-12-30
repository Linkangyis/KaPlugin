# Only inspect or exercise HWNDs from the disposable test process.
param([Parameter(Mandatory)][int]$HostProcess, [switch]$RaiseEditor)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public static class KaFrameProbe {
    public struct Rect { public int left,top,right,bottom; }
    public struct Point { public int x,y; }
    [StructLayout(LayoutKind.Sequential)]
    struct MonitorInfo { public uint size; public Rect screen,work; public uint flags; }
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfoW(IntPtr monitor, ref MonitorInfo info);
    public delegate bool EnumProc(IntPtr hwnd,IntPtr arg);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc,IntPtr arg);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out int pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd,StringBuilder value,int count);
    [DllImport("user32.dll")] static extern IntPtr GetWindowLongPtrW(IntPtr hwnd,int index);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd,uint command);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll",SetLastError=true)] static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int w,int h,uint flags);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd,out Rect rect);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd,out Rect rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd,ref Point point);
    [DllImport("user32.dll")] static extern IntPtr SendMessageW(IntPtr hwnd,uint msg,IntPtr wp,IntPtr lp);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    static int Hit(IntPtr hwnd,int x,int y){
        int point=(x & 65535) | ((y & 65535)<<16);
        return (int)SendMessageW(hwnd,0x84,IntPtr.Zero,new IntPtr(point));
    }
    public static void RaiseEditor(int hostPID){
        IntPtr editor=IntPtr.Zero;
        EnumWindows((hwnd,arg)=>{
            int pid;
            GetWindowThreadProcessId(hwnd,out pid);
            if(pid!=hostPID)return true;
            var name=new StringBuilder(100);
            GetClassName(hwnd,name,name.Capacity);
            if(name.ToString()!="KaPluginEditor.Main")return true;
            editor=hwnd;
            return false;
        },IntPtr.Zero);
        // HWND_TOP, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE. The test
        // challenges the z-order without needing global foreground focus.
        if(editor==IntPtr.Zero || !SetWindowPos(editor,IntPtr.Zero,0,0,0,0,0x13))
            throw new InvalidOperationException("Failed to raise the isolated editor");
    }
    public static List<object> Inspect(int hostPID){
        var list=new List<object>();
        IntPtr previous=IntPtr.Zero;
        try { previous=SetThreadDpiAwarenessContext(new IntPtr(-4)); }catch(EntryPointNotFoundException){}
        try {
            EnumWindows((hwnd,arg)=>{
                int pid;
                GetWindowThreadProcessId(hwnd,out pid);
                if (hostPID!=pid || !IsWindowVisible(hwnd) || IsIconic(hwnd))return true;
                var name=new StringBuilder(100);
                GetClassName(hwnd,name,name.Capacity);
                string role=name.ToString();
                if (role!="KaPluginEditor.Main" && role!="KaPluginEditor.Panel" && role!="webview")return true;
                Rect frame,client;
                var origin=new Point();
                if(!GetWindowRect(hwnd,out frame)||!GetClientRect(hwnd,out client)||!ClientToScreen(hwnd,ref origin))return true;
                long style=GetWindowLongPtrW(hwnd,-16).ToInt64();
                IntPtr owner=GetWindow(hwnd,4); // GW_OWNER
                int top=origin.y-frame.top,bottom=frame.bottom-origin.y-client.bottom;
                int left=origin.x-frame.left,right=frame.right-origin.x-client.right;
                MonitorInfo mi=new MonitorInfo{size=(uint)Marshal.SizeOf<MonitorInfo>()};
                if(!GetMonitorInfoW(MonitorFromWindow(hwnd,2),ref mi))throw new InvalidOperationException("Missing work area");
                list.Add(new{
                    role,top,bottom,left,right,maximized=IsZoomed(hwnd),
                    work=new[]{mi.work.left,mi.work.top,mi.work.right,mi.work.bottom},
                    screen=new[]{mi.screen.left,mi.screen.top,mi.screen.right,mi.screen.bottom},
                    windowRect=new[]{frame.left,frame.top,frame.right,frame.bottom},
                    content=new[]{origin.x,origin.y,origin.x+client.right,origin.y+client.bottom},
                    handle=hwnd.ToInt64(),owner=owner.ToInt64(),foreground=GetForegroundWindow()==hwnd,
                    topmost=(GetWindowLongPtrW(hwnd,-20).ToInt64()&8)!=0,
                    minimizeBox=(style&0x00020000)!=0,
                    maximizeBox=(style&0x00010000)!=0,
                    caption=(style&0x00c00000)!=0,
                    popup=(style&0x80000000L)!=0,
                    resize=(style&0x00040000)!=0,
                    closeHit=Hit(hwnd,origin.x+client.right-21,origin.y+14),
                    leftHit=Hit(hwnd,frame.left+1,origin.y+client.bottom/2),
                    rightHit=Hit(hwnd,frame.right-2,origin.y+client.bottom/2)
                });
                return true;
            },IntPtr.Zero);
        } finally {if(previous!=IntPtr.Zero)SetThreadDpiAwarenessContext(previous);}
        return list;
    }
}
'@
if ($RaiseEditor) { [KaFrameProbe]::RaiseEditor($HostProcess) }
$windows = [KaFrameProbe]::Inspect($HostProcess)
ConvertTo-Json -InputObject @($windows) -Compress
