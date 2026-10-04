//go:build windows

package desktop

import (
	"errors"
	"fmt"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

var (
	nativeDialogs         = syscall.NewLazyDLL("comdlg32.dll")
	nativeGetSaveFileName = nativeDialogs.NewProc("GetSaveFileNameW")
	nativeDialogError     = nativeDialogs.NewProc("CommDlgExtendedError")
)

// OPENFILENAMEW, including the reserved tail used by Explorer-style dialogs.
type nativeOpenFileName struct {
	Size                         uint32
	Owner, Instance              uintptr
	Filter, CustomFilter         *uint16
	MaxCustomFilter, FilterIndex uint32
	File                         *uint16
	MaxFile                      uint32
	FileTitle                    *uint16
	MaxFileTitle                 uint32
	InitialDir, Title            *uint16
	Flags                        uint32
	FileOffset, FileExtension    uint16
	DefaultExtension             *uint16
	CustomData, Hook             uintptr
	TemplateName                 *uint16
	Reserved                     uintptr
	ReservedFlags, FlagsEx       uint32
}

func validateSaveName(name string) error {
	if name == "" || len(name) > 240 || strings.ContainsAny(name, "/\\<>:\"|?*\x00") || strings.TrimRight(name, " .") != name {
		return errors.New("保存文件名无效")
	}
	for _, char := range name {
		if char < 32 {
			return errors.New("保存文件名无效")
		}
	}
	switch strings.ToLower(filepath.Ext(name)) {
	case ".zip", ".json", ".png", ".jpg", ".jpeg", ".webp", ".kaproj", ".svg", ".glb", ".csv", ".html", ".pdf", ".dxf", ".ai", ".cdr", ".tif", ".tiff", ".mp4":
		return nil
	}
	return errors.New("不支持的导出类型")
}

func chooseNativeSavePath(owner uintptr, name, directory string) (string, error) {
	if err := validateSaveName(name); err != nil {
		return "", err
	}
	file := make([]uint16, 32768)
	copy(file, utf16.Encode([]rune(name)))
	extension := strings.TrimPrefix(strings.ToLower(filepath.Ext(name)), ".")
	filter := utf16.Encode([]rune(saveFileFilter(extension)))
	initialDir, err := syscall.UTF16PtrFromString(directory)
	if err != nil {
		return "", err
	}
	title, _ := syscall.UTF16PtrFromString("另存为 — KaPluginEditor")
	defaultExtension, _ := syscall.UTF16PtrFromString(extension)
	options := nativeOpenFileName{Owner: owner, Filter: &filter[0], FilterIndex: 1, File: &file[0], MaxFile: uint32(len(file)), InitialDir: initialDir, Title: title, DefaultExtension: defaultExtension,
		Flags: 0x00000002 | 0x00000004 | 0x00000008 | 0x00000800 | 0x00008000 | 0x00080000} // overwrite prompt, hide readonly, no cwd change, path exists, no readonly return, Explorer
	options.Size = uint32(unsafe.Sizeof(options))
	result, _, _ := nativeGetSaveFileName.Call(uintptr(unsafe.Pointer(&options)))
	code, _, _ := nativeDialogError.Call()
	runtime.KeepAlive(options)
	runtime.KeepAlive(file)
	runtime.KeepAlive(filter)
	if result == 0 {
		if code == 0 {
			return "", nil
		} // The user cancelled; no file is written.
		return "", fmt.Errorf("无法打开保存对话框（%d）", code)
	}
	path := syscall.UTF16ToString(file)
	if err := validateSaveName(filepath.Base(path)); err != nil {
		return "", err
	}
	return path, nil
}

func saveFileFilter(extension string) string {
	label := strings.ToUpper(extension) + " 文件"
	if extension == "cdr" {
		label = "CorelDRAW 兼容文件（CMX/CCX）"
	} else if extension == "ai" {
		label = "Adobe Illustrator 兼容矢量文件"
	}
	return label + "\x00*." + extension + "\x00\x00"
}
