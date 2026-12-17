//go:build windows

package desktop

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"unsafe"

	webview "github.com/webview/webview_go"
)

// Options contains the native window and child-process settings.
type Options struct {
	Debug                          bool
	StaticDir, DataDir, Executable string
	ProfileDir                     string
	OutputDirectory                func(string) string
}

var (
	nativeUser        = syscall.NewLazyDLL("user32.dll")
	nativeSetWndProc  = nativeUser.NewProc("SetWindowLongPtrW")
	nativeCallWndProc = nativeUser.NewProc("CallWindowProcW")
	nativePostMessage = nativeUser.NewProc("PostMessageW")
	nativeSetTimer    = nativeUser.NewProc("SetTimer")
	nativeKillTimer   = nativeUser.NewProc("KillTimer")
	nativeMessageBox  = nativeUser.NewProc("MessageBoxW")
	nativeShowWindow  = nativeUser.NewProc("ShowWindow")
	nativeForeground  = nativeUser.NewProc("SetForegroundWindow")
)

const (
	nativeWMClose     = 0x0010
	nativeWMNCDestroy = 0x0082
	nativeWMTimer     = 0x0113
	nativeCloseTimer  = 0x45444D43
)

// All close state transitions run on the native UI thread. A handled request
// only acknowledges that the editor displayed its own prompt; it never means
// that the user approved closing. Cancel can therefore be followed by a fresh
// WM_CLOSE, while duplicate clicks before the acknowledgement are coalesced.
type nativeCloseGate struct{ requested, pending, approved bool }

func (gate *nativeCloseGate) request() bool {
	if gate.approved || gate.pending {
		return false
	}
	gate.requested, gate.pending = true, true
	return true
}
func (gate *nativeCloseGate) handled() { gate.pending = false }
func (gate *nativeCloseGate) approve() bool {
	if !gate.requested {
		return false
	}
	gate.pending, gate.approved = false, true
	return true
}
func (gate *nativeCloseGate) timeout() bool {
	if !gate.pending || gate.approved {
		return false
	}
	gate.pending = false
	return true
}

func temporaryNativeEnvironment(name, value string) (func(), error) {
	previous, existed := os.LookupEnv(name)
	if err := os.Setenv(name, value); err != nil {
		return nil, err
	}
	return func() {
		if existed {
			_ = os.Setenv(name, previous)
		} else {
			_ = os.Unsetenv(name)
		}
	}, nil
}

// Run hosts the editor in a visible WebView and unregisters its focus handler on exit.
func Run(ctx context.Context, options Options, baseURL string, setFocusHandler func(func())) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	// A --serve process owns the instance lock but may have an attached window.
	// A separate lock also prevents two attached WebViews sharing one profile.
	windowLock, err := lockNamedDataFile(options.DataDir, ".window.lock")
	if err != nil {
		return err
	}
	defer windowLock.Close()
	loaderPath, err := filepath.Abs(filepath.Join(filepath.Dir(options.Executable), "WebView2Loader.dll"))
	if err != nil {
		return err
	}
	loader, err := syscall.LoadDLL(loaderPath)
	if err != nil {
		return fmt.Errorf("无法加载程序旁的 WebView2Loader.dll，请重新运行构建脚本发布完整应用：%w", err)
	}
	defer loader.Release()
	if _, err := loader.FindProc("CreateCoreWebView2EnvironmentWithOptions"); err != nil {
		return fmt.Errorf("WebView2Loader.dll 不完整，请重新发布：%w", err)
	}
	profilePath := options.ProfileDir
	if profilePath == "" {
		profilePath = filepath.Join(options.DataDir, "profile")
	}
	if err := os.MkdirAll(profilePath, 0700); err != nil {
		return err
	}
	// The pinned official loader honours this override. The older built-in
	// fallback in webview_go does not, so loading the DLL above is mandatory.
	restoreProfile, err := temporaryNativeEnvironment("WEBVIEW2_USER_DATA_FOLDER", profilePath)
	if err != nil {
		return err
	}
	defer restoreProfile()
	arguments := strings.TrimSpace(os.Getenv("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"))
	if !strings.Contains(arguments, "--force_high_performance_gpu") {
		arguments = strings.TrimSpace(arguments + " --force_high_performance_gpu")
	}
	restoreArguments, err := temporaryNativeEnvironment("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", arguments)
	if err != nil {
		return err
	}
	defer restoreArguments()

	window := webview.New(options.Debug)
	defer window.Destroy()
	if window.Window() == nil {
		return errors.New("创建编辑器窗口失败，请检查 WebView2 Runtime")
	}
	hwnd := uintptr(window.Window())
	applyApplicationIcons(hwnd)
	window.SetTitle("KaPluginEditor")
	window.SetSize(1024, 680, webview.HintMin)
	window.SetSize(1440, 900, webview.HintNone)

	var lifecycle sync.Mutex
	stopped := false
	dispatch := func(action func()) {
		lifecycle.Lock()
		defer lifecycle.Unlock()
		if stopped {
			return
		}
		window.Dispatch(func() {
			lifecycle.Lock()
			live := !stopped
			lifecycle.Unlock()
			if live {
				action()
			}
		})
	}
	done := make(chan struct{})
	defer func() { lifecycle.Lock(); stopped = true; lifecycle.Unlock(); close(done) }()
	gate := &nativeCloseGate{}
	stopTimer := func() { nativeKillTimer.Call(hwnd, nativeCloseTimer) }
	approveClose := func() {
		if gate.approve() {
			stopTimer()
			nativePostMessage.Call(hwnd, nativeWMClose, 0, 0)
		}
	}
	fallback := func() {
		if !gate.timeout() {
			return
		}
		stopTimer()
		message, _ := syscall.UTF16PtrFromString("编辑器未及时响应关闭请求。现在关闭会丢失未保存的修改。是否仍要退出？")
		title, _ := syscall.UTF16PtrFromString("退出 KaPluginEditor")
		choice, _, _ := nativeMessageBox.Call(hwnd, uintptr(unsafe.Pointer(message)), uintptr(unsafe.Pointer(title)), 0x00000134 /* YESNO + warning + default No */)
		if choice == 6 {
			approveClose()
		}
	}
	if err := window.Bind("kapHostCloseHandled", func() { dispatch(func() { gate.handled(); stopTimer() }) }); err != nil {
		return err
	}
	defer window.Unbind("kapHostCloseHandled")
	if err := window.Bind("kapHostCloseApproved", func() { dispatch(approveClose) }); err != nil {
		return err
	}
	defer window.Unbind("kapHostCloseApproved")
	var saveDialogOpen bool
	if err := window.Bind("kapHostChooseSave", func(name, id string) error {
		if err := validateSaveName(name); err != nil {
			return err
		}
		if id == "" || len(id) > 80 {
			return errors.New("保存请求无效")
		}
		if saveDialogOpen {
			return errors.New("请先关闭当前保存对话框")
		}
		saveDialogOpen = true
		// Return from WebView's binding callback before starting a modal loop.
		dispatch(func() {
			defer func() { saveDialogOpen = false }()
			directory := filepath.Join(options.DataDir, "exports")
			if options.OutputDirectory != nil {
				directory = options.OutputDirectory(name)
			}
			path, err := chooseNativeSavePath(hwnd, name, directory)
			result := map[string]string{"id": id, "path": path}
			if err != nil {
				result["error"] = err.Error()
			}
			payload, _ := json.Marshal(result)
			window.Eval("window.dispatchEvent(new CustomEvent('kap-host-save-result',{detail:" + string(payload) + "}))")
		})
		return nil
	}); err != nil {
		return err
	}
	defer window.Unbind("kapHostChooseSave")
	if err := installFilePicker(window, hwnd, dispatch, &saveDialogOpen); err != nil {
		return err
	}
	defer window.Unbind("kapHostChoosePaths")
	customFrame := false
	lastWindowState := windowState(hwnd)
	announceWindowState := func() {
		state := windowState(hwnd)
		lastWindowState = state
		payload, _ := json.Marshal(state)
		window.Eval("window.dispatchEvent(new CustomEvent('kap-host-window-state',{detail:" + string(payload) + "}))")
	}
	if err := window.Bind("kapHostWindowCommand", func(command string) (nativeWindowState, error) {
		if command == "ready" {
			if !customFrame {
				customFrame = true
				if err := enableCustomWindowFrame(hwnd); err != nil {
					customFrame = false
					return nativeWindowState{}, err
				}
			}
			return windowState(hwnd), nil
		}
		if !validWindowCommand(command) {
			return nativeWindowState{}, errors.New("窗口操作无效")
		}
		dispatch(func() { runWindowCommand(hwnd, command); announceWindowState() })
		return windowState(hwnd), nil
	}); err != nil {
		return err
	}
	defer window.Unbind("kapHostWindowCommand")
	panelsEnabled, stopPanels := installPanels(window, hwnd, dispatch)
	defer stopPanels()
	if err := window.Bind("kapHostPanelInfo", func() map[string]any {
		return map[string]any{"executablePath": options.Executable, "customFrame": panelsEnabled}
	}); err != nil {
		return err
	}
	defer window.Unbind("kapHostPanelInfo")

	var original uintptr
	attached := true
	callback := syscall.NewCallback(func(handle uintptr, message uint32, wParam, lParam uintptr) uintptr {
		switch message {
		case nativeWMNCCalcSize:
			if customFrame && wParam != 0 && lParam != 0 {
				return customFrameCalc(hwnd, lParam, func() uintptr {
					result, _, _ := nativeCallWndProc.Call(original, handle, uintptr(message), wParam, lParam)
					return result
				})
			}
		case nativeWMSize:
			if customFrame && windowState(hwnd) != lastWindowState {
				dispatch(announceWindowState)
			}
		case nativeWMClose:
			if !gate.approved {
				if gate.request() {
					timer, _, _ := nativeSetTimer.Call(hwnd, nativeCloseTimer, 3000, 0)
					dispatch(func() { window.Eval("window.dispatchEvent(new Event('kap-host-close-request'))") })
					if timer == 0 {
						dispatch(fallback)
					}
				}
				return 0
			}
		case nativeWMTimer:
			if wParam == nativeCloseTimer {
				fallback()
				return 0
			}
		case nativeWMNCDestroy:
			stopTimer()
			if attached {
				nativeSetWndProc.Call(hwnd, ^uintptr(3), original)
				attached = false
			}
		}
		value, _, _ := nativeCallWndProc.Call(original, handle, uintptr(message), wParam, lParam)
		return value
	})
	original, _, err = nativeSetWndProc.Call(hwnd, ^uintptr(3) /* GWLP_WNDPROC = -4 */, callback)
	if original == 0 {
		return fmt.Errorf("安装窗口关闭确认失败：%w", err)
	}
	defer func() {
		stopTimer()
		if attached {
			nativeSetWndProc.Call(hwnd, ^uintptr(3), original)
		}
		runtime.KeepAlive(callback)
	}()
	focus := func() {
		dispatch(func() {
			if windowState(hwnd).Minimized {
				runWindowCommand(hwnd, "restore")
			}
			nativeForeground.Call(hwnd)
		})
	}
	if setFocusHandler != nil {
		setFocusHandler(focus)
		defer setFocusHandler(nil)
	}
	go func() {
		select {
		case <-ctx.Done():
			dispatch(func() { gate.requested = true; approveClose() })
		case <-done:
		}
	}()
	window.Navigate(strings.TrimRight(baseURL, "/") + "/index.html?host=1")
	// CREATE_NO_WINDOW suppresses a helper console only. Explicitly show the
	// GUI as well, so startup flags inherited from a launcher cannot hide it.
	nativeShowWindow.Call(hwnd, 9 /* SW_RESTORE */)
	nativeForeground.Call(hwnd)
	window.Run()
	return nil
}
