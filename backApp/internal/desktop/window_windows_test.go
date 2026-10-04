//go:build windows

package desktop

import "testing"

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
