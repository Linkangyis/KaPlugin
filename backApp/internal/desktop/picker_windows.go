//go:build windows

package desktop

/*
#include <stdint.h>
#include <stddef.h>
long kapPickPaths(uintptr_t owner,int mode,int multi,const wchar_t *title,const wchar_t *dir,const wchar_t *name,const wchar_t *filter,wchar_t **paths,size_t *length);
void kapFreePaths(wchar_t *);
*/
import "C"

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf16"
	"unsafe"

	webview "github.com/webview/webview_go"
	"kaplugineditor/internal/filestore"
)

type pickRequest struct {
	Kind     string `json:"kind"`
	Initial  string `json:"initial"`
	Panel    string `json:"panel"`
	Multiple bool   `json:"multiple"`
}
type pickOptions struct {
	mode          int
	title, filter string
}

var pickTypes = map[string]pickOptions{
	"directory":  {1, "选择文件夹", ""},
	"executable": {0, "选择 MCP 启动程序", "应用程序 (*.exe)\x00*.exe\x00"},
	"project":    {0, "打开工程", "KaPlugin 工程\x00*.kaproj;*.json;*.zip\x00"},
	"svg":        {0, "导入矢量图", "SVG 文件\x00*.svg\x00"},
	"image":      {0, "导入图片", "图片文件\x00*.png;*.jpg;*.jpeg;*.webp\x00"},
}

func nativePicker(owner uintptr, options pickOptions, directory, name string, multiple bool) ([]string, error) {
	wide := func(s string) *C.wchar_t {
		data := utf16.Encode([]rune(s + "\x00"))
		return (*C.wchar_t)(unsafe.Pointer(&data[0]))
	}
	var data *C.wchar_t
	var n C.size_t
	var multi C.int
	if multiple {
		multi = 1
	}
	hr := C.kapPickPaths(C.uintptr_t(owner), C.int(options.mode), multi, wide(options.title), wide(directory), wide(name), wide(options.filter), &data, &n)
	if hr == 1 {
		return nil, nil
	}
	if hr != 0 {
		return nil, fmt.Errorf("无法打开文件选择窗口，请检查目录是否可用 (0x%08X)", uint32(hr))
	}
	defer C.kapFreePaths(data)
	raw := unsafe.Slice((*uint16)(unsafe.Pointer(data)), int(n))
	var paths []string
	for _, value := range strings.Split(string(utf16.Decode(raw)), "\x00") {
		if value == "" {
			continue
		}
		path, err := filestore.LocalPath(value)
		if err != nil {
			return nil, err
		}
		paths = append(paths, path)
	}
	return paths, nil
}
func chooseNativeSavePath(owner uintptr, name, directory string) (string, error) {
	if err := validateSaveName(name); err != nil {
		return "", err
	}
	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(name)), ".")
	paths, err := nativePicker(owner, pickOptions{2, "另存为 — KaPluginEditor", saveFileFilter(ext)}, directory, name, false)
	if err != nil || len(paths) == 0 {
		return "", err
	}
	if err = validateSaveName(filepath.Base(paths[0])); err != nil {
		return "", err
	}
	return paths[0], nil
}
func initialFolder(input string) string {
	dir, err := filestore.LocalPath(input)
	if err != nil {
		return ""
	}
	for {
		if info, e := os.Stat(dir); e == nil && info.IsDir() {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return ""
		}
		dir = parent
	}
}

// A picker opened by a confirmation or a tool must stay above that panel
// as well. Only accept a foreground HWND from this editor's own registry.
func activeDialogOwner(editor uintptr) uintptr {
	if panelManager != nil && panelManager.owner == editor {
		foreground, _, _ := nativeUser.NewProc("GetForegroundWindow").Call()
		if child := panelManager.byHandle[foreground]; child != nil && child.shown && !child.closing {
			return child.hwnd
		}
	}
	return editor
}

func installFilePicker(window webview.WebView, hwnd uintptr, dispatch func(func()), busy *bool) error {
	return window.Bind("kapHostChoosePaths", func(request pickRequest, id string) error {
		options, ok := pickTypes[request.Kind]
		if !ok || id == "" || len(id) > 80 || request.Multiple && (request.Kind == "directory" || request.Kind == "executable") {
			return errors.New("文件选择参数无效")
		}
		if request.Kind == "project" {
			if suffixes := filestore.ImportSuffixes(); len(suffixes) > 0 {
				options.filter = "工程和扩展文件\x00*.kaproj;*.json;*.zip;*" + strings.Join(suffixes, ";*") + "\x00"
			}
		}
		if *busy {
			return errors.New("请先关闭当前系统对话框")
		}
		*busy = true
		dispatch(func() {
			defer func() { *busy = false }()
			owner := activeDialogOwner(hwnd)
			if panelManager != nil {
				if child := panelManager.byID[request.Panel]; child != nil && child.shown && !child.closing {
					owner = child.hwnd
				}
			}
			paths, err := nativePicker(owner, options, initialFolder(request.Initial), "", request.Multiple)
			result := map[string]any{"id": id, "paths": paths}
			if err != nil {
				result["error"] = err.Error()
			}
			payload, _ := json.Marshal(result)
			window.Eval("window.dispatchEvent(new CustomEvent('kap-host-pick-result',{detail:" + string(payload) + "}))")
		})
		return nil
	})
}
