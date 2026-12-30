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

func TestMaximizedFrameRespectsTaskbarAndMonitorOrigin(t *testing.T) {
	for _, tc := range []struct {
		bounds, work           panelRect
		edges                  uint32
		wantPosition, wantSize framePoint
	}{
		{panelRect{0, 0, 2560, 1440}, panelRect{0, 0, 2560, 1392}, 0, framePoint{0, 0}, framePoint{2560, 1392}},
		{panelRect{-2560, 0, 0, 1600}, panelRect{-2560, 0, 0, 1540}, 0, framePoint{0, 0}, framePoint{2560, 1540}},
		{panelRect{-1920, 0, 0, 1080}, panelRect{-1848, 0, 0, 1080}, 0, framePoint{72, 0}, framePoint{1848, 1080}},
		{panelRect{0, -1440, 2560, 0}, panelRect{0, -1380, 2560, 0}, 0, framePoint{0, 60}, framePoint{2560, 1380}},
		{panelRect{1920, -120, 3840, 960}, panelRect{1920, -120, 3780, 960}, 0, framePoint{0, 0}, framePoint{1860, 1080}},
		{panelRect{0, 0, 800, 600}, panelRect{0, 0, 800, 560}, 0, framePoint{0, 0}, framePoint{800, 560}},
		{panelRect{0, 0, 1920, 1080}, panelRect{0, 0, 1920, 1080}, 8, framePoint{0, 0}, framePoint{1920, 1078}},
		{panelRect{-1600, 0, 0, 900}, panelRect{-1600, 0, 0, 900}, 1, framePoint{2, 0}, framePoint{1598, 900}},
	} {
		info := frameMonitor{Bounds: tc.bounds, Work: tc.work}
		limits := frameLimits{MinTrackSize: framePoint{1024, 680}, MaxTrackSize: framePoint{5120, 2880}}
		limits.fit(info.Bounds, maximizedArea(info, tc.edges))
		if limits.MaxSize != tc.wantSize || limits.MaxPosition != tc.wantPosition ||
			limits.MinTrackSize.X > tc.wantSize.X || limits.MinTrackSize.Y > tc.wantSize.Y ||
			limits.MaxTrackSize != (framePoint{5120, 2880}) {
			t.Errorf("monitor %+v: unexpected limits %+v", tc, limits)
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
