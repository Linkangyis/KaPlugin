//go:build windows

package desktop

import (
	"syscall"
	"unsafe"
)

const (
	nativeWMSettingChange     = 0x001A
	nativeWMDisplayChange     = 0x007E
	nativeWMWindowPosChanging = 0x0046
	abmGetAutoHideBarEx       = 0x000B
)

var (
	monitorFromWindow = nativeUser.NewProc("MonitorFromWindow")
	appBarMessage     = syscall.NewLazyDLL("shell32.dll").NewProc("SHAppBarMessage")
)

type frameMonitor struct {
	Size         uint32
	Bounds, Work panelRect
	Flags        uint32
}

type framePoint struct{ X, Y int32 }

// MINMAXINFO coordinates for the maximized position are monitor relative.
// Keep the system's tracking maximum so a restored window can span monitors.
type frameLimits struct {
	Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize framePoint
}

func monitorGeometry(monitor uintptr) (frameMonitor, bool) {
	var info frameMonitor
	info.Size = uint32(unsafe.Sizeof(info))
	ok, _, _ := panelMonitorWorkArea.Call(monitor, uintptr(unsafe.Pointer(&info)))
	return info, ok != 0 && info.Work.Right > info.Work.Left && info.Work.Bottom > info.Work.Top
}

func appBarEdges(info frameMonitor) uint32 {
	if info.Bounds != info.Work || appBarMessage.Find() != nil {
		return 0
	}
	// With auto-hide enabled, rcWork may cover the entire monitor. Keep
	// the shell's reveal edge reachable on that monitor only.
	type appBarData struct {
		Size           uint32
		Window         uintptr
		Callback, Edge uint32
		Rect           panelRect
		Param          uintptr
	}
	var edges uint32
	for edge := uint32(0); edge < 4; edge++ {
		data := appBarData{Edge: edge, Rect: info.Bounds}
		data.Size = uint32(unsafe.Sizeof(data))
		bar, _, _ := appBarMessage.Call(abmGetAutoHideBarEx, uintptr(unsafe.Pointer(&data)))
		if bar != 0 {
			edges |= 1 << edge
		}
	}
	return edges
}

func maximizedArea(info frameMonitor, edges uint32) panelRect {
	work := info.Work
	if edges&1 != 0 && work.Left == info.Bounds.Left {
		work.Left += 2
	}
	if edges&2 != 0 && work.Top == info.Bounds.Top {
		work.Top += 2
	}
	if edges&4 != 0 && work.Right == info.Bounds.Right {
		work.Right -= 2
	}
	if edges&8 != 0 && work.Bottom == info.Bounds.Bottom {
		work.Bottom -= 2
	}
	return work
}

func (limits *frameLimits) fit(bounds, work panelRect) {
	limits.MaxSize = framePoint{work.Right - work.Left, work.Bottom - work.Top}
	limits.MaxPosition = framePoint{work.Left - bounds.Left, work.Top - bounds.Top}
	limits.MinTrackSize.X = min(limits.MinTrackSize.X, limits.MaxSize.X)
	limits.MinTrackSize.Y = min(limits.MinTrackSize.Y, limits.MaxSize.Y)
}

func applyFrameLimits(hwnd, lParam uintptr, minWidth, minHeight int32) {
	limits := (*frameLimits)(unsafe.Pointer(lParam))
	limits.MinTrackSize = framePoint{minWidth, minHeight}
	monitor, _, _ := monitorFromWindow.Call(hwnd, 2) // MONITOR_DEFAULTTONEAREST
	if info, ok := monitorGeometry(monitor); ok {
		limits.fit(info.Bounds, maximizedArea(info, appBarEdges(info)))
	}
}

// Windows may adjust MAXSIZE relative to the primary screen after
// WM_GETMINMAXINFO. Correct the final physical bounds before the move, also
// when Win+Shift+Arrow or a DPI change sends the window to another display.
func fitMaximizedPosition(hwnd, lParam uintptr) {
	const noSize, noMove = 1, 2
	type windowPos struct {
		window, after       uintptr
		x, y, width, height int32
		flags               uint32
	}
	if lParam == 0 {
		return
	}
	pos := (*windowPos)(unsafe.Pointer(lParam))
	if pos.flags&(noMove|noSize) == noMove|noSize {
		return
	}
	state := windowState(hwnd)
	if !state.Maximized || state.Minimized {
		return
	}
	x, y, w, h := pos.x, pos.y, pos.width, pos.height
	if pos.flags&(noMove|noSize) != 0 {
		var current panelRect
		ok, _, _ := panelGetRect.Call(hwnd, uintptr(unsafe.Pointer(&current)))
		if ok == 0 {
			return
		}
		if pos.flags&noMove != 0 {
			x, y = current.Left, current.Top
		}
		if pos.flags&noSize != 0 {
			w, h = current.Right-current.Left, current.Bottom-current.Top
		}
	}
	target := panelRect{x, y, x + w, y + h}
	monitor, _, _ := panelMonitor.Call(uintptr(unsafe.Pointer(&target)), 2)
	if info, ok := monitorGeometry(monitor); ok {
		area := maximizedArea(info, appBarEdges(info))
		pos.x, pos.y = area.Left, area.Top
		pos.width, pos.height = area.Right-area.Left, area.Bottom-area.Top
		pos.flags &^= noMove | noSize
	}
}

func refreshMaximizedFrame(hwnd uintptr) {
	state := windowState(hwnd)
	if !state.Maximized || state.Minimized {
		return
	}
	monitor, _, _ := monitorFromWindow.Call(hwnd, 2)
	if info, ok := monitorGeometry(monitor); ok {
		area := maximizedArea(info, appBarEdges(info))
		var frame panelRect
		panelGetRect.Call(hwnd, uintptr(unsafe.Pointer(&frame)))
		if frame != area {
			placePanel(hwnd, area)
		}
	}
}
