//go:build windows

package desktop

import "testing"

func TestFitPanelAfterMonitorChange(t *testing.T) {
	area := panelRect{-1920, 30, 0, 1080}
	for _, tc := range []struct {
		x, y, w, h int32
		want       panelRect
	}{
		{-1540, 50, 720, 610, panelRect{-1540, 50, -820, 660}},
		{2400, -500, 600, 500, panelRect{-600, 30, 0, 530}},
		{-2500, 1900, 4000, 2000, area},
	} {
		if got := fitPanel(tc.x, tc.y, tc.w, tc.h, area); got != tc.want {
			t.Errorf("fitPanel: got %v want %v", got, tc.want)
		}
	}
}

func TestCloseNeedsExplicitApproval(t *testing.T) {
	gate := &nativeCloseGate{}
	if gate.approve() {
		t.Fatal("approval without a close request must be ignored")
	}
	if !gate.request() || gate.request() {
		t.Fatal("duplicate native close requests must coalesce")
	}
	gate.handled()
	if gate.approved {
		t.Fatal("frontend acknowledgement is not approval")
	}
	// Cancellation does not prevent the next close request from being delivered.
	if !gate.request() {
		t.Fatal("a later close request was suppressed")
	}
	if !gate.timeout() {
		t.Fatal("unanswered close should trigger native fallback")
	}
	if gate.approved {
		t.Fatal("timeout must not silently discard unsaved edits")
	}
	if !gate.approve() {
		t.Fatal("explicit confirmation must allow closing")
	}
}
func TestNativeSaveSupportsEditorArtifacts(t *testing.T) {
	for _, name := range []string{"工程.kaproj", "project.zip", "project.json", "cut.svg", "cut.dxf", "cut.ai", "cut.cdr", "CUT.CDR", "print.tif", "print.tiff", "image.png", "model.glb", "parts.csv", "guide.html", "guide.pdf"} {
		if err := validateSaveName(name); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	for _, name := range []string{"../project.json", `C:\project.json`, "image.exe", "bad?.svg", "bad. "} {
		if validateSaveName(name) == nil {
			t.Errorf("accepted invalid save name %q", name)
		}
	}
}
