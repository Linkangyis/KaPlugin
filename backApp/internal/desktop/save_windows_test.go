//go:build windows

package desktop

import (
	"strings"
	"testing"
)

func TestCompatibleCDRSaveFilter(t *testing.T) {
	filter := saveFileFilter("cdr")
	if !strings.Contains(filter, "CMX/CCX") || !strings.HasSuffix(filter, "\x00*.cdr\x00\x00") {
		t.Fatalf("CDR save filter must identify compatibility and extension: %q", filter)
	}
	if saveFileFilter("svg") != "SVG 文件\x00*.svg\x00\x00" {
		t.Fatal("existing SVG filter changed")
	}
}

func TestVideoSaveNameRetainsExtensionAndRejectsInvalidPaths(t *testing.T) {
	for _, name := range []string{"装配动画.mp4", "assembly.MP4", "产品.kaproj", "print.pdf"} {
		if err := validateSaveName(name); err != nil {
			t.Fatalf("valid filename %q: %v", name, err)
		}
	}
	for _, name := range []string{"../animation.mp4", `D:\animation.mp4`, "movie.exe", "movie.mp4 ", "movie.mp4\x00.exe"} {
		if validateSaveName(name) == nil {
			t.Fatalf("invalid filename accepted: %q", name)
		}
	}
}
