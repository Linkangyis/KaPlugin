//go:build windows

package main

import (
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"time"
	"unsafe"

	webview "github.com/webview/webview_go"
)

type browserResult struct {
	JavaScriptOK bool   `json:"javascriptOK"`
	BridgeOK     bool   `json:"bridgeOK"`
	WebGL2       bool   `json:"webgl2"`
	PixelRGBA    []int  `json:"pixelRGBA"`
	ExpectedRGBA []int  `json:"expectedRGBA"`
	ReadbackOK   bool   `json:"readbackOK"`
	GLError      int    `json:"glError"`
	Renderer     string `json:"renderer"`
	Version      string `json:"version"`
	UserAgent    string `json:"userAgent"`
	Viewport     []int  `json:"viewport"`
	Error        string `json:"error,omitempty"`
}

type renderReport struct {
	Proof                    string        `json:"proof"`
	VerifiedAt               string        `json:"verifiedAt"`
	Passed                   bool          `json:"passed"`
	WindowCreated            bool          `json:"windowCreated"`
	HostHiddenBeforeWebView  bool          `json:"hostHiddenBeforeWebView"`
	HostHiddenAfterRendering bool          `json:"hostHiddenAfterRendering"`
	RuntimeRenderingVerified bool          `json:"runtimeRenderingVerified"`
	LoaderPath               string        `json:"loaderPath"`
	LoaderSHA256             string        `json:"loaderSHA256"`
	ProfileDirectory         string        `json:"profileDirectory"`
	Browser                  browserResult `json:"browser"`
	Error                    string        `json:"error,omitempty"`
}

func runRenderProbe() (report renderReport, finalError error) {
	report.Proof = "hidden-webview2-webgl2"
	report.VerifiedAt = time.Now().UTC().Format(time.RFC3339)
	defer func() {
		if finalError != nil {
			report.Error = finalError.Error()
		}
	}()
	executable, err := os.Executable()
	if err != nil {
		return report, err
	}
	report.LoaderPath = filepath.Join(filepath.Dir(executable), "WebView2Loader.dll")
	loaderBytes, err := os.ReadFile(report.LoaderPath)
	if err != nil {
		return report, err
	}
	report.LoaderSHA256 = fmt.Sprintf("%x", sha256.Sum256(loaderBytes))
	loader, err := syscall.LoadDLL(report.LoaderPath)
	if err != nil {
		return report, err
	}
	defer loader.Release()
	if _, err := loader.FindProc("CreateCoreWebView2EnvironmentWithOptions"); err != nil {
		return report, err
	}
	report.ProfileDirectory = filepath.Clean(filepath.Join(filepath.Dir(executable), "..", "proofprofile"))
	if err := os.MkdirAll(report.ProfileDirectory, 0700); err != nil {
		return report, err
	}
	if err := os.Setenv("WEBVIEW2_USER_DATA_FOLDER", report.ProfileDirectory); err != nil {
		return report, err
	}

	// Embedded mode delegates COM and the parent HWND lifecycle to the caller.
	// The main goroutine is already pinned by webview_go's init().
	ole32 := syscall.NewLazyDLL("ole32.dll")
	hresult, _, _ := ole32.NewProc("CoInitializeEx").Call(0, 2 /* COINIT_APARTMENTTHREADED */)
	if int32(hresult) < 0 {
		return report, fmt.Errorf("CoInitializeEx failed: 0x%08x", hresult)
	}
	defer ole32.NewProc("CoUninitialize").Call()
	user32 := syscall.NewLazyDLL("user32.dll")
	className, _ := syscall.UTF16PtrFromString("STATIC")
	title, _ := syscall.UTF16PtrFromString("KaPluginEditor hidden rendering proof")
	// No WS_VISIBLE bit is ever set on this parent. Passing an existing HWND
	// prevents webview_go from creating/showing a top-level window itself.
	hwnd, _, createErr := user32.NewProc("CreateWindowExW").Call(
		0x00000080 /* WS_EX_TOOLWINDOW */, uintptr(unsafe.Pointer(className)), uintptr(unsafe.Pointer(title)),
		0x02CF0000, /* WS_CLIPCHILDREN | WS_OVERLAPPEDWINDOW, no WS_VISIBLE */
		0, 0, 640, 400, 0, 0, 0, 0,
	)
	if hwnd == 0 {
		return report, fmt.Errorf("CreateWindowExW: %w", createErr)
	}
	defer user32.NewProc("DestroyWindow").Call(hwnd)
	user32.NewProc("ShowWindow").Call(hwnd, 0 /* SW_HIDE */)
	visible, _, _ := user32.NewProc("IsWindowVisible").Call(hwnd)
	report.WindowCreated = true
	report.HostHiddenBeforeWebView = visible == 0
	if visible != 0 {
		return report, fmt.Errorf("proof host unexpectedly visible")
	}

	window := webview.NewWindow(false, unsafe.Pointer(hwnd))
	defer window.Destroy()
	if window.Window() == nil {
		return report, fmt.Errorf("WebView2 initialization failed")
	}
	widgetClass, _ := syscall.UTF16PtrFromString("webview_widget")
	widget, _, _ := user32.NewProc("FindWindowExW").Call(hwnd, 0, uintptr(unsafe.Pointer(widgetClass)), 0)
	if widget == 0 {
		return report, fmt.Errorf("WebView2 child widget not created")
	}
	user32.NewProc("MoveWindow").Call(widget, 0, 0, 640, 400, 0)
	if err := window.Bind("proofHostInfo", func(value string) (string, error) {
		return "go:" + value, nil
	}); err != nil {
		return report, err
	}
	if err := window.Bind("proofFinish", func(value browserResult) error {
		report.Browser = value
		visible, _, _ := user32.NewProc("IsWindowVisible").Call(hwnd)
		report.HostHiddenAfterRendering = visible == 0
		report.RuntimeRenderingVerified = value.JavaScriptOK && value.BridgeOK && value.WebGL2 && value.ReadbackOK && value.GLError == 0
		report.Passed = report.RuntimeRenderingVerified && report.HostHiddenBeforeWebView && report.HostHiddenAfterRendering
		window.Dispatch(func() { window.Terminate() })
		return nil
	}); err != nil {
		return report, err
	}
	window.SetHtml(renderHTML)
	timer := time.AfterFunc(20*time.Second, func() {
		window.Dispatch(func() {
			report.Error = "hidden WebView2 page did not report within 20 seconds"
			window.Terminate()
		})
	})
	window.Run()
	timer.Stop()
	if !report.Passed {
		if report.Error != "" {
			return report, fmt.Errorf("%s", report.Error)
		}
		return report, fmt.Errorf("rendering proof failed: %s", report.Browser.Error)
	}
	return report, nil
}

const renderHTML = `<!doctype html><html><head><meta charset="utf-8"><title>Hidden render proof</title></head>
<body><canvas id="proof" width="16" height="16"></canvas><script>
(async function () {
  const result = { javascriptOK:true, bridgeOK:false, webgl2:false,
    pixelRGBA:[], expectedRGBA:[17,85,204,255], readbackOK:false, glError:-1,
    renderer:'', version:'', userAgent:navigator.userAgent, viewport:[innerWidth,innerHeight] };
  try {
    result.bridgeOK = await proofHostInfo('roundtrip-20260929') === 'go:roundtrip-20260929';
    const gl = document.getElementById('proof').getContext('webgl2', {antialias:false,preserveDrawingBuffer:true});
    if (!gl) throw new Error('WebGL2 context unavailable');
    result.webgl2 = true;
    result.renderer = gl.getParameter(gl.RENDERER);
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    if (debug) result.renderer = gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
    result.version = gl.getParameter(gl.VERSION);
    gl.viewport(0,0,16,16);
    gl.disable(gl.DITHER);
    gl.clearColor(17/255,85/255,204/255,1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.finish();
    const pixel = new Uint8Array(4);
    gl.readPixels(8,8,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    result.pixelRGBA = Array.from(pixel);
    result.glError = gl.getError();
    result.readbackOK = result.expectedRGBA.every((value,index)=>Math.abs(value-pixel[index])<=1);
  } catch (error) { result.error=String(error); }
  await proofFinish(result);
})();
</script></body></html>`
