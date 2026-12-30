package filestore

import (
	"path/filepath"
	"strings"
)

// Empty overrides inherit the default export directory. Both automatic
// output and the system Save dialog use the same file classification.
type Paths struct {
	Extensions     string `json:"extensions"`
	ExtensionCache string `json:"extensionCache"`
	ExtensionDev   string `json:"extensionDev"`
	Executable     string `json:"executable"`
	Export         string `json:"export"`
	Project        string `json:"project"`
	Import         string `json:"import"`
	Production     string `json:"production"`
	Drawing        string `json:"drawing"`
	Document       string `json:"document"`
	Image          string `json:"image"`
	Video          string `json:"video"`
	Model          string `json:"model"`
	Logs           string `json:"logs"`
	Workspace      string `json:"workspace"`
	Profile        string `json:"profile"`
}

func (p Paths) Output(name string) string {
	var dir string
	switch strings.ToLower(filepath.Ext(name)) {
	case ".kaproj", ".json":
		dir = p.Project
	case ".zip":
		switch {
		case strings.EqualFold(name, "KaPluginEditor-logs.zip"):
			return p.Export
		case strings.HasSuffix(strings.ToLower(name), "-production.zip"):
			dir = p.Production
		default:
			dir = p.Project
		}
	case ".ai", ".cdr", ".dxf", ".svg", ".tif", ".tiff":
		dir = p.Drawing
	case ".csv", ".pdf", ".html":
		dir = p.Document
	case ".jpg", ".jpeg", ".png", ".webp":
		dir = p.Image
	case ".mp4":
		dir = p.Video
	case ".glb":
		dir = p.Model
	}
	if dir == "" && ExtensionFormat(name) {
		dir = p.Drawing
	}
	if dir == "" {
		return p.Export
	}
	return dir
}
