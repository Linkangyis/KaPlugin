//go:build windows

package desktop

import (
	"errors"
	"syscall"
	"unsafe"
)

var (
	nativeGetStyle        = nativeUser.NewProc("GetWindowLongPtrW")
	nativeSetWindowPos    = nativeUser.NewProc("SetWindowPos")
	nativeIsZoomed        = nativeUser.NewProc("IsZoomed")
	nativeIsIconic        = nativeUser.NewProc("IsIconic")
	nativeReleaseCapture  = nativeUser.NewProc("ReleaseCapture")
	nativeSendMessage     = nativeUser.NewProc("SendMessageW")
	nativeGetCursorPos    = nativeUser.NewProc("GetCursorPos")
	nativeGetSystemMenu   = nativeUser.NewProc("GetSystemMenu")
	nativeTrackPopupMenu  = nativeUser.NewProc("TrackPopupMenu")
	nativeDwmSetAttribute = syscall.NewLazyDLL("dwmapi.dll").NewProc("DwmSetWindowAttribute")
)

const (
	nativeWMSize         = 0x0005
	nativeWMNCCalcSize   = 0x0083
	nativeWMSysCommand   = 0x0112
	nativeWSMaximizeBox  = 0x00010000
	nativeWSMinimizeBox  = 0x00020000
	nativeWSThickFrame   = 0x00040000
	nativeWSSysMenu      = 0x00080000
	nativeWSCaption      = 0x00C00000
	nativeWSPopup        = 0x80000000
	nativeWSClipChildren = 0x02000000
	nativeSCMinimize     = 0xF020
	nativeSCMaximize     = 0xF030
	nativeSCRestore      = 0xF120
)

type nativeWindowState struct {
	Maximized bool `json:"maximized"`
	Minimized bool `json:"minimized"`
}

func windowState(hwnd uintptr) nativeWindowState {
	zoomed, _, _ := nativeIsZoomed.Call(hwnd)
	iconic, _, _ := nativeIsIconic.Call(hwnd)
	return nativeWindowState{Maximized: zoomed != 0, Minimized: iconic != 0}
}

func customFrameStyle(style uintptr) uintptr {
	// Do not request a system caption. The window owns its caption buttons
	// even while the WebView, workspace or local tools are still starting.
	return style&^nativeWSCaption | nativeWSPopup | nativeWSThickFrame | nativeWSSysMenu | nativeWSMinimizeBox | nativeWSMaximizeBox
}

func panelSizeCommand(wParam uintptr) bool {
	// WM_SYSCOMMAND reserves the low four bits for Windows.
	switch wParam & 0xfff0 {
	case nativeSCMinimize, nativeSCMaximize:
		return true
	}
	return false
}

func enableCustomWindowFrame(hwnd uintptr, message bool) error {
	style, _, _ := nativeGetStyle.Call(hwnd, ^uintptr(15)) // GWL_STYLE
	if style == 0 {
		return errors.New("无法读取窗口样式")
	}
	frameStyle := customFrameStyle(style)
	if message {
		frameStyle &^= nativeWSMaximizeBox | nativeWSMinimizeBox
	}
	previous, _, _ := nativeSetWndProc.Call(hwnd, ^uintptr(15), frameStyle)
	if previous == 0 {
		return errors.New("无法启用应用内标题栏")
	}
	// These DWM settings are cosmetic. Older runtimes can ignore them.
	dark := int32(1)
	if nativeDwmSetAttribute.Find() == nil {
		nativeDwmSetAttribute.Call(hwnd, 20, uintptr(unsafe.Pointer(&dark)), unsafe.Sizeof(dark))
		transitionsDisabled := int32(0)
		nativeDwmSetAttribute.Call(hwnd, 3, uintptr(unsafe.Pointer(&transitionsDisabled)), unsafe.Sizeof(transitionsDisabled)) // DWMWA_TRANSITIONS_FORCEDISABLED
	}
	ok, _, _ := nativeSetWindowPos.Call(hwnd, 0, 0, 0, 0, 0, 0x0037) // FRAMECHANGED | NOMOVE | NOSIZE | NOZORDER | NOACTIVATE
	if ok == 0 {
		nativeSetWndProc.Call(hwnd, ^uintptr(15), style)
		return errors.New("无法更新窗口边框")
	}
	return nil
}

func validWindowCommand(command string) bool {
	switch command {
	case "minimize", "maximize", "restore", "close", "drag", "resize-top", "menu":
		return true
	}
	return false
}

func runWindowCommand(hwnd uintptr, command string) {
	if systemCommand := windowSystemCommand(command, windowState(hwnd)); systemCommand != 0 {
		// Follow the same native path as the taskbar/system-menu buttons so
		// DWM owns minimize/maximize/restore animations and taskbar placement.
		nativePostMessage.Call(hwnd, nativeWMSysCommand, systemCommand, 0)
		return
	}
	switch command {
	case "close":
		nativePostMessage.Call(hwnd, nativeWMClose, 0, 0)
	case "drag", "resize-top":
		nativeReleaseCapture.Call()
		// Windows owns the move loop, including snapping and restore-on-drag.
		var point struct{ X, Y int32 }
		nativeGetCursorPos.Call(uintptr(unsafe.Pointer(&point)))
		position := uintptr(uint32(uint16(point.X)) | uint32(uint16(point.Y))<<16)
		action := uintptr(0xF012) // SC_MOVE | HTCAPTION
		if command == "resize-top" {
			action = 0xF003
		} // SC_SIZE | WMSZ_TOP
		nativeSendMessage.Call(hwnd, nativeWMSysCommand, action, position)
	case "menu":
		var point struct{ X, Y int32 }
		nativeGetCursorPos.Call(uintptr(unsafe.Pointer(&point)))
		menu, _, _ := nativeGetSystemMenu.Call(hwnd, 0)
		selected, _, _ := nativeTrackPopupMenu.Call(menu, 0x0102, uintptr(point.X), uintptr(point.Y), 0, hwnd, 0)
		if selected != 0 {
			nativePostMessage.Call(hwnd, nativeWMSysCommand, selected, 0)
		}
	}
}

func windowSystemCommand(command string, state nativeWindowState) uintptr {
	switch command {
	case "minimize":
		return nativeSCMinimize
	case "restore":
		return nativeSCRestore
	case "maximize":
		if state.Maximized {
			return nativeSCRestore
		}
		return nativeSCMaximize
	}
	return 0
}

// When wParam is false lParam is RECT, otherwise NCCALCSIZE_PARAMS begins
// with the same RECT. Let Windows size the side and bottom resize borders
// for the monitor DPI. A nonzero top inset can expose Win10 caption buttons.
func customFrameCalc(hwnd, lParam uintptr, original func() uintptr) uintptr {
	bounds := (*panelRect)(unsafe.Pointer(lParam))
	top, bottom := bounds.Top, bounds.Bottom
	original()
	bounds.Top = customClientTop(top, bottom, bounds.Bottom, windowState(hwnd).Maximized)
	return 0
}

func customClientTop(top, bottom, clientBottom int32, maximized bool) int32 {
	if maximized {
		return top + max(0, bottom-clientBottom)
	}
	return top
}
