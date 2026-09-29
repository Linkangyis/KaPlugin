//go:build windows

// This program validates the Go/CGO/WebView2 link chain. It is not an editor.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"runtime"

	webview "github.com/webview/webview_go"
)

func main() {
	show := flag.Bool("show", false, "explicitly open the optional proof window")
	render := flag.Bool("render-probe", false, "render local HTML and WebGL2 in a hidden window, then exit")
	flag.Parse()
	if *render {
		result, err := runRenderProbe()
		_ = json.NewEncoder(os.Stdout).Encode(result)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	if !*show {
		_ = json.NewEncoder(os.Stdout).Encode(map[string]any{
			"proof": "native-link", "go": runtime.Version(),
			"os": runtime.GOOS, "arch": runtime.GOARCH,
			"webviewLinked": true, "windowCreated": false,
			"runtimeRenderingVerified": false,
		})
		return
	}

	window := webview.New(false)
	defer window.Destroy()
	if window.Window() == nil {
		fmt.Fprintln(os.Stderr, "WebView2 proof window creation failed")
		os.Exit(1)
	}
	window.SetTitle("KaPluginEditor — native proof only")
	window.SetSize(640, 400, webview.HintNone)
	if err := window.Bind("proofHostInfo", func() (map[string]string, error) {
		return map[string]string{"host": "Go", "mode": "proof"}, nil
	}); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	window.SetHtml(`<!doctype html><meta charset="utf-8"><title>Native proof</title>
<body style="font:16px system-ui;padding:32px"><h1>Native build proof</h1>
<p>This is a technical validation, not the product editor.</p>
<pre id="result"></pre><script>proofHostInfo().then(x=>{
document.getElementById('result').textContent=JSON.stringify(x,null,2)
})</script></body>`)
	window.Run()
}
