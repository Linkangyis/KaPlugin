//go:build windows

package desktop

/*
#cgo CXXFLAGS: -std=c++14
#cgo LDFLAGS: -luuid -lgdi32
#include <stdint.h>
int kapListenPanels(uintptr_t owner);
void *kapNewFrame(uintptr_t owner, uint32_t style);
uintptr_t kapMainWidget(uintptr_t owner);
void kapMainEvent(uintptr_t widget, int event);
void kapStopPanels(void);
void kapDisposePanel(uintptr_t hwnd);
void kapPanelEvent(uintptr_t hwnd, int event);
*/
import "C"

import (
	"encoding/json"
	"errors"
	"syscall"
	"unsafe"

	webview "github.com/webview/webview_go"
)

var (
	destroyPanelHWND     = nativeUser.NewProc("DestroyWindow")
	panelSetTitle        = nativeUser.NewProc("SetWindowTextW")
	panelGetRect         = nativeUser.NewProc("GetWindowRect")
	panelGetClient       = nativeUser.NewProc("GetClientRect")
	panelMonitor         = nativeUser.NewProc("MonitorFromRect")
	panelMonitorWorkArea = nativeUser.NewProc("GetMonitorInfoW")
	panelGetDPI          = nativeUser.NewProc("GetDpiForWindow")
	// One callback for every window. NewCallback slots can't be freed per open.
	panelCallback = syscall.NewCallback(panelWndProc)
)

const (
	panelMove       = 0x0003
	panelFocus      = 0x0007
	panelMinMax     = 0x0024
	panelMoved      = 0x0232
	panelDPIChanged = 0x02E0
)

type panelRect struct{ Left, Top, Right, Bottom int32 }
type panelPlacement struct {
	Title   string `json:"title"`
	Message bool   `json:"message"`
	Restore bool   `json:"restore"`
	X       int    `json:"x"`
	Y       int    `json:"y"`
	Width   int    `json:"width"`
	Height  int    `json:"height"`
}

type panelHost struct {
	owner    uintptr
	dispatch func(func())
	emit     func(id, event string, state nativeWindowState, bounds *panelPlacement)
	byID     map[string]*childWindow
	byHandle map[uintptr]*childWindow
}
type childWindow struct {
	pending               *panelPlacement
	hwnd, original        uintptr
	id                    string
	ready, shown, closing bool
	message               bool
	state                 nativeWindowState
}

// There is one main UI thread per process. No worker goroutines access this
// table. The frontend gets opaque window IDs only, never arbitrary HWNDs.
var panelManager *panelHost

func newFrame(owner uintptr) unsafe.Pointer {
	return C.kapNewFrame(C.uintptr_t(owner), C.uint32_t(customFrameStyle(nativeWSClipChildren)))
}

func mainWidget(hwnd uintptr) uintptr {
	return uintptr(C.kapMainWidget(C.uintptr_t(hwnd)))
}

func mainEvent(widget uintptr, event uint32) {
	C.kapMainEvent(C.uintptr_t(widget), C.int(event))
}

func installPanels(window webview.WebView, owner uintptr, dispatch func(func())) (bool, func()) {
	if C.kapListenPanels(C.uintptr_t(owner)) == 0 {
		return false, func() {}
	}
	manager := &panelHost{owner: owner, byID: map[string]*childWindow{}, byHandle: map[uintptr]*childWindow{}}
	panelManager = manager
	manager.dispatch = dispatch
	manager.emit = func(id, event string, state nativeWindowState, bounds *panelPlacement) {
		payload, _ := json.Marshal(map[string]any{"id": id, "event": event, "state": state, "bounds": bounds})
		dispatch(func() {
			window.Eval("window.dispatchEvent(new CustomEvent('kap-host-panel',{detail:" + string(payload) + "}))")
		})
	}
	cleanup := func() {
		for _, child := range manager.byID {
			child.destroy()
		}
		C.kapStopPanels()
		panelManager = nil
	}
	err := window.Bind("kapHostPanelCommand", func(id, command string, placement panelPlacement) error {
		child := manager.byID[id]
		if child == nil || child.closing {
			if command == "show" {
				return errors.New("独立窗口未能创建")
			}
			return nil
		}
		switch command {
		case "show", "focus", "dispose", "title":
		default:
			if !validWindowCommand(command) {
				return errors.New("子窗口操作无效")
			}
		}
		dispatch(func() {
			if manager.byID[id] != child || child.closing {
				return
			}
			switch command {
			case "dispose":
				child.destroy()
			case "show":
				if child.ready && !child.shown {
					child.show(placement)
				} else if !child.ready {
					child.pending = &placement
				}
			case "title":
				child.title(placement.Title)
			case "focus":
				if child.shown {
					if windowState(manager.owner).Minimized {
						nativeShowWindow.Call(manager.owner, 9)
					}
					if windowState(child.hwnd).Minimized {
						nativeShowWindow.Call(child.hwnd, 9)
					}
					nativeForeground.Call(child.hwnd)
				}
			default:
				if child.shown && !(child.message && (command == "maximize" || command == "minimize" || command == "restore")) {
					runWindowCommand(child.hwnd, command)
				}
			}
		})
		return nil
	})
	if err != nil {
		cleanup()
		return false, func() {}
	}
	// Closing a WebView may run its pagehide handler. Release controllers
	// while the command binding is still available to that handler.
	return true, func() { cleanup(); window.Unbind("kapHostPanelCommand") }
}

//export kapCreatePanel
func kapCreatePanel(name *C.char) C.uintptr_t {
	id := C.GoString(name)
	manager := panelManager
	if manager == nil || manager.byID[id] != nil {
		return 0
	}
	// Create hidden, without WS_CHILD. The controller and custom non-client
	// frame must both be ready before the first visible frame.
	hwnd := uintptr(newFrame(manager.owner))
	if hwnd == 0 {
		return 0
	}
	original, _, _ := nativeSetWndProc.Call(hwnd, ^uintptr(3), panelCallback)
	if original == 0 {
		destroyPanelHWND.Call(hwnd)
		return 0
	}
	child := &childWindow{hwnd: hwnd, original: original, id: id}
	manager.byID[id] = child
	manager.byHandle[hwnd] = child
	applyApplicationIcons(hwnd)
	return C.uintptr_t(hwnd)
}

//export kapPanelReady
func kapPanelReady(handle C.uintptr_t, success C.int) {
	manager := panelManager
	if manager == nil {
		return
	}
	child := manager.byHandle[uintptr(handle)]
	if child == nil {
		return
	}
	child.ready = success != 0
	if !child.ready {
		manager.emit(child.id, "failed", child.state, nil)
		manager.dispatch(child.destroy)
		return
	}
	manager.dispatch(func() {
		if !child.closing && !child.shown && child.pending != nil {
			child.show(*child.pending)
		}
	})
}

//export kapPanelClosed
func kapPanelClosed(handle C.uintptr_t) {
	// Do not close the COM controller while inside its close event.
	if panelManager != nil && panelManager.byHandle[uintptr(handle)] != nil {
		nativePostMessage.Call(uintptr(handle), nativeWMClose, 0, 0)
	}
}

func (p *childWindow) destroy() {
	if p.closing {
		return
	}
	p.closing = true
	C.kapDisposePanel(C.uintptr_t(p.hwnd))
	destroyPanelHWND.Call(p.hwnd)
}

func (p *childWindow) title(text string) {
	if len(text) > 1024 || text == "" {
		text = "KaPlugin Editor"
	}
	name, err := syscall.UTF16PtrFromString(text)
	if err == nil {
		panelSetTitle.Call(p.hwnd, uintptr(unsafe.Pointer(name)))
	}
}

func panelDPI(hwnd uintptr) int32 {
	if panelGetDPI.Find() == nil {
		dpi, _, _ := panelGetDPI.Call(hwnd)
		if dpi > 0 {
			return int32(dpi)
		}
	}
	return 96
}
func panelWorkArea(rect panelRect) panelRect {
	monitor, _, _ := panelMonitor.Call(uintptr(unsafe.Pointer(&rect)), 2)
	var info struct {
		Size         uint32
		Bounds, Work panelRect
		Flags        uint32
	}
	info.Size = uint32(unsafe.Sizeof(info))
	ok, _, _ := panelMonitorWorkArea.Call(monitor, uintptr(unsafe.Pointer(&info)))
	if ok == 0 {
		width, _, _ := iconSystemMetric.Call(0)
		height, _, _ := iconSystemMetric.Call(1)
		return panelRect{0, 0, int32(width), int32(height)}
	}
	return info.Work
}
func fitPanel(x, y, w, h int32, area panelRect) panelRect {
	width, height := min(w, area.Right-area.Left), min(h, area.Bottom-area.Top)
	left := max(area.Left, min(area.Right-width, x))
	top := max(area.Top, min(area.Bottom-height, y))
	return panelRect{left, top, left + width, top + height}
}
func placePanel(hwnd uintptr, rect panelRect) {
	nativeSetWindowPos.Call(hwnd, 0, uintptr(rect.Left), uintptr(rect.Top), uintptr(rect.Right-rect.Left), uintptr(rect.Bottom-rect.Top), 0x14)
}
func (p *childWindow) show(b panelPlacement) {
	p.pending = nil
	// Only the first show defines the controls. Apply the native style while
	// still hidden, before measuring the border or showing the controller.
	p.message = b.Message
	if err := enableCustomWindowFrame(p.hwnd, p.message); err != nil {
		panelManager.emit(p.id, "failed", p.state, nil)
		p.destroy()
		return
	}
	p.title(b.Title)
	var owner panelRect
	panelGetRect.Call(panelManager.owner, uintptr(unsafe.Pointer(&owner)))
	x, y := (owner.Left+owner.Right)/2, (owner.Top+owner.Bottom)/2
	if b.Restore && b.X >= -131072 && b.X <= 131072 && b.Y >= -131072 && b.Y <= 131072 {
		x, y = int32(b.X), int32(b.Y)
	}
	area := panelWorkArea(panelRect{x, y, x + 1, y + 1})
	// Move to the destination monitor first so border sizes and DPI are local.
	placePanel(p.hwnd, fitPanel(x, y, 500, 400, area))
	var frame, client panelRect
	panelGetRect.Call(p.hwnd, uintptr(unsafe.Pointer(&frame)))
	panelGetClient.Call(p.hwnd, uintptr(unsafe.Pointer(&client)))
	dpi := panelDPI(p.hwnd)
	w := (int32(min(32768, max(340, b.Width)))*dpi+48)/96 + frame.Right - frame.Left - client.Right
	h := (int32(min(32768, max(155, b.Height)))*dpi+48)/96 + frame.Bottom - frame.Top - client.Bottom
	if !b.Restore {
		shift := int32((len(panelManager.byID)-1)%5) * 20
		x += shift - w/2
		y += shift - h/2
	}
	placePanel(p.hwnd, fitPanel(x, y, w, h, area))
	p.shown = true
	C.kapPanelEvent(C.uintptr_t(p.hwnd), nativeWMSize)
	nativeShowWindow.Call(p.hwnd, 5)
	nativeForeground.Call(p.hwnd)
	p.notify()
}
func (p *childWindow) notify() {
	if !p.shown || p.closing {
		return
	}
	p.state = windowState(p.hwnd)
	var b *panelPlacement
	if !p.state.Maximized && !p.state.Minimized {
		var r, c panelRect
		panelGetRect.Call(p.hwnd, uintptr(unsafe.Pointer(&r)))
		panelGetClient.Call(p.hwnd, uintptr(unsafe.Pointer(&c)))
		dpi := panelDPI(p.hwnd)
		b = &panelPlacement{X: int(r.Left), Y: int(r.Top), Width: int((c.Right*96 + dpi/2) / dpi), Height: int((c.Bottom*96 + dpi/2) / dpi)}
	}
	panelManager.emit(p.id, "state", p.state, b)
}

func panelWndProc(hwnd uintptr, message uint32, wParam, lParam uintptr) uintptr {
	child := panelManager.byHandle[hwnd]
	if child == nil {
		return 0
	}
	base := func() uintptr {
		v, _, _ := nativeCallWndProc.Call(child.original, hwnd, uintptr(message), wParam, lParam)
		return v
	}
	switch message {
	case nativeWMSysCommand:
		if child.message && panelSizeCommand(wParam) {
			return 0
		}
	case nativeWMNCCalcSize:
		if lParam != 0 {
			return customFrameCalc(hwnd, lParam, base)
		}
	case nativeWMClose:
		if !child.closing {
			panelManager.emit(child.id, "close", child.state, nil)
		}
		return 0
	case nativeWMNCDestroy:
		delete(panelManager.byID, child.id)
		delete(panelManager.byHandle, hwnd)
		nativeSetWndProc.Call(hwnd, ^uintptr(3), child.original)
	case panelMinMax:
		if lParam != 0 {
			result := base()
			minSize := (*[10]int32)(unsafe.Pointer(lParam))
			dpi := panelDPI(hwnd)
			minSize[6], minSize[7] = 340*dpi/96, 155*dpi/96
			return result
		}
	case panelDPIChanged:
		if lParam != 0 {
			placePanel(hwnd, *(*panelRect)(unsafe.Pointer(lParam)))
			child.notify()
		}
		return 0
	case panelMoved:
		child.notify()
	case nativeWMSize, panelMove, panelFocus:
		if child.ready && !child.closing {
			C.kapPanelEvent(C.uintptr_t(hwnd), C.int(message))
			if message == nativeWMSize && windowState(hwnd) != child.state {
				child.notify()
			}
		}
	}
	return base()
}
