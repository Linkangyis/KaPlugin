//go:build windows

package desktop

import (
	"runtime"
	"testing"
)

func TestCaptionlessWindowStyles(t *testing.T) {
	const required = nativeWSPopup | nativeWSClipChildren | nativeWSThickFrame | nativeWSSysMenu | nativeWSMinimizeBox | nativeWSMaximizeBox
	for _, input := range []uintptr{nativeWSClipChildren, nativeWSClipChildren | nativeWSCaption | 0x10000000, required} {
		out := customFrameStyle(input)
		if out&nativeWSCaption != 0 || out&required != required || out&0x10000000 != input&0x10000000 || customFrameStyle(out) != out {
			t.Fatalf("unexpected window style %#x -> %#x", input, out)
		}
	}
}

func TestHiddenMainAndPanelHaveNoCaptionAtCreation(t *testing.T) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	visible := nativeUser.NewProc("IsWindowVisible")
	getWindow := nativeUser.NewProc("GetWindow")
	var owner uintptr
	for _, kind := range []string{"main", "tool", "message"} {
		hwnd := uintptr(newFrame(owner))
		if hwnd == 0 {
			t.Fatal("failed to create hidden frame")
		}
		defer destroyPanelHWND.Call(hwnd)
		for stage := 0; stage < 2; stage++ {
			style, _, _ := nativeGetStyle.Call(hwnd, ^uintptr(15))
			shown, _, _ := visible.Call(hwnd)
			if style == 0 || style&nativeWSCaption != 0 || style&nativeWSPopup == 0 || shown != 0 {
				t.Fatalf("%s stage=%d hidden frame has style %#x visible=%d", kind, stage, style, shown)
			}
			if got, _, _ := getWindow.Call(hwnd, 4 /* GW_OWNER */); got != owner {
				t.Fatalf("%s owner=%#x want %#x", kind, got, owner)
			}
			if stage == 0 {
				if err := enableCustomWindowFrame(hwnd, kind == "message"); err != nil {
					t.Fatal(err)
				}
			} else {
				want := uintptr(nativeWSMinimizeBox | nativeWSMaximizeBox)
				if kind == "message" {
					want = 0
				}
				if style&(nativeWSMinimizeBox|nativeWSMaximizeBox) != want {
					t.Fatalf("%s invalid size buttons %#x", kind, style)
				}
			}
		}
		if kind == "main" {
			owner = hwnd
		}
	}
}

func TestMessageSystemCommands(t *testing.T) {
	for _, command := range []uintptr{nativeSCMaximize, nativeSCMinimize, nativeSCMaximize | 2, nativeSCMinimize | 1} {
		if !panelSizeCommand(command) {
			t.Fatalf("missed command %#x", command)
		}
	}
	for _, command := range []uintptr{0xF060 /* close */, 0xF012 /* move */, 0xF003 /* resize */, nativeSCRestore} {
		if panelSizeCommand(command) {
			t.Fatalf("blocked command %#x", command)
		}
	}
}

func TestCaptionTopAtDifferentDPIAndMonitorOffsets(t *testing.T) {
	for _, top := range []int32{0, -1440, 72} {
		for _, inset := range []int32{0, 7, 9, 11, 15, 22} {
			bottom := top + 900
			if y := customClientTop(top, bottom, bottom-inset, false); y != top {
				t.Fatalf("restored top must have no non-client strip: %d vs %d", y, top)
			}
			if y := customClientTop(top, bottom, bottom-inset, true); y != top+inset {
				t.Fatalf("maximized frame must compensate only the sizing border: %d vs %d", y, top+inset)
			}
		}
	}
}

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
