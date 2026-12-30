//go:build windows

package desktop

import (
	"errors"
	"kaplugineditor/internal/filestore"
	"path/filepath"
	"strings"
)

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
	if filestore.ExtensionFormat(name) {
		return nil
	}
	return errors.New("不支持的导出类型")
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
