//go:build windows

package desktop

import "testing"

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
