package localapi

import (
	"context"
	"encoding/json"
	"testing"
	"time"
)

func TestSerialTimeoutDoesNotReplay(t *testing.T) {
	b := NewBridge()
	defer b.Close()
	b.pollTimeout = 30 * time.Millisecond
	if err := b.Connect("test-session-001"); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 80*time.Millisecond)
	defer cancel()
	first := make(chan CallResult, 1)
	go func() { first <- b.Call(ctx, "kap_test", map[string]any{}) }()
	cmd, err := b.Poll(context.Background(), "test-session-001")
	if err != nil || cmd == nil {
		t.Fatalf("dispatch: %v %v", cmd, err)
	}
	result := <-first
	if result.Error == nil || result.Error.Code != "TIMEOUT" {
		t.Fatalf("%+v", result)
	}
	if !b.Status().Blocked {
		t.Fatal("timed out active command must remain blocked")
	}
	blocked := b.Call(context.Background(), "kap_test", nil)
	if blocked.Error == nil || blocked.Error.Code != "EDITOR_BUSY" {
		t.Fatal("must not overtake abandoned command")
	}
	if next, err := b.Poll(context.Background(), "test-session-001"); err != nil || next != nil {
		t.Fatal("active command was replayed")
	}
	if err := b.Complete("test-session-001", cmd.ID, CallResult{Result: json.RawMessage(`{"ok":true}`)}); err != nil {
		t.Fatal(err)
	}
	if b.Status().Busy {
		t.Fatal("late acknowledgement must release serial queue")
	}
}
func TestReconnectAndExpiry(t *testing.T) {
	b := NewBridge()
	defer b.Close()
	b.ttl = 10 * time.Millisecond
	if result := b.Call(context.Background(), "kap_test", nil); result.Error == nil || result.Error.Code != "EDITOR_OFFLINE" {
		t.Fatal("offline call accepted")
	}
	_ = b.Connect("first-session")
	result := make(chan CallResult, 1)
	go func() { result <- b.Call(context.Background(), "kap_test", nil) }()
	cmd, err := b.Poll(context.Background(), "first-session")
	if err != nil || cmd == nil {
		t.Fatal(err)
	}
	_ = b.Connect("second-session")
	if response := <-result; response.Error == nil || response.Error.Code != "EDITOR_OFFLINE" {
		t.Fatal("old call not cancelled")
	}
	if b.Complete("first-session", cmd.ID, CallResult{}) == nil {
		t.Fatal("old result accepted")
	}
	time.Sleep(15 * time.Millisecond)
	if b.Status().FrontendConnected {
		t.Fatal("heartbeat did not expire")
	}
}

func TestVideoCancelControlLaneDoesNotOvertakeSerialEdits(t *testing.T) {
	b := NewBridge()
	defer b.Close()
	b.pollTimeout = 25 * time.Millisecond
	const session = "video-cancel-test"
	if err := b.Connect(session); err != nil {
		t.Fatal(err)
	}
	videoResult := make(chan CallResult, 1)
	go func() {
		videoResult <- b.Call(context.Background(), "kap_export_video", map[string]any{"projectId": "p1"})
	}()
	video, err := b.Poll(context.Background(), session)
	if err != nil || video == nil {
		t.Fatalf("video dispatch: %v %v", video, err)
	}
	editResult := make(chan CallResult, 1)
	go func() {
		editResult <- b.Call(context.Background(), "kap_part_update", map[string]any{"projectId": "p1"})
	}()
	cancelResult := make(chan CallResult, 1)
	go func() {
		cancelResult <- b.Call(context.Background(), "kap_export_video_cancel", map[string]any{"projectId": "p1"})
	}()
	cancel, err := b.PollControl(context.Background(), session)
	if err != nil || cancel == nil || cancel.Name != "kap_export_video_cancel" {
		t.Fatalf("cancel blocked behind video: %v %v", cancel, err)
	}
	if next, err := b.Poll(context.Background(), session); err != nil || next != nil {
		t.Fatalf("edit overtook active export: %v %v", next, err)
	}
	if err := b.Complete(session, cancel.ID, CallResult{Result: json.RawMessage(`{"cancelled":1}`)}); err != nil {
		t.Fatal(err)
	}
	if r := <-cancelResult; r.Error != nil {
		t.Fatal(r.Error)
	}
	if !b.Status().Busy || b.Status().ActiveTool != "kap_export_video" {
		t.Fatal("cancel acknowledgement released the export's serial lock")
	}
	if next, err := b.PollControl(context.Background(), session); err != nil || next != nil {
		t.Fatalf("ordinary edit entered control lane: %v %v", next, err)
	}
	if err := b.Complete(session, video.ID, CallResult{Error: Failure("EXPORT_CANCELLED", "已取消")}); err != nil {
		t.Fatal(err)
	}
	if r := <-videoResult; r.Error == nil || r.Error.Code != "EXPORT_CANCELLED" {
		t.Fatalf("video result: %+v", r)
	}
	edit, err := b.Poll(context.Background(), session)
	if err != nil || edit == nil || edit.Name != "kap_part_update" {
		t.Fatalf("queued edit lost: %v %v", edit, err)
	}
	if err := b.Complete(session, edit.ID, CallResult{Result: json.RawMessage(`{}`)}); err != nil {
		t.Fatal(err)
	}
	<-editResult
}

func TestVideoCancelStillAvailableAfterCallerDeadlineAndReconnectCleansLane(t *testing.T) {
	b := NewBridge()
	defer b.Close()
	b.pollTimeout = 20 * time.Millisecond
	const session = "video-abandoned-test"
	_ = b.Connect(session)
	ctx, stop := context.WithCancel(context.Background())
	videoResult := make(chan CallResult, 1)
	go func() { videoResult <- b.Call(ctx, "kap_export_video", nil) }()
	video, err := b.Poll(context.Background(), session)
	if err != nil || video == nil {
		t.Fatal(err)
	}
	stop()
	<-videoResult
	if !b.Status().Blocked {
		t.Fatal("abandoned export lost its lock")
	}
	cancelResult := make(chan CallResult, 1)
	go func() {
		cancelResult <- b.Call(context.Background(), "kap_export_video_cancel", map[string]any{"projectId": "p1"})
	}()
	cancel, err := b.PollControl(context.Background(), session)
	if err != nil || cancel == nil {
		t.Fatalf("cancel cannot release abandoned export: %v %v", cancel, err)
	}
	if err := b.Connect("video-new-session"); err != nil {
		t.Fatal(err)
	}
	if r := <-cancelResult; r.Error == nil || r.Error.Code != "EDITOR_OFFLINE" {
		t.Fatalf("control request survived reconnect: %+v", r)
	}
	if b.Complete(session, cancel.ID, CallResult{}) == nil {
		t.Fatal("stale cancel acknowledgement accepted")
	}
	if cmd, err := b.PollControl(context.Background(), "video-new-session"); err != nil || cmd != nil {
		t.Fatal("control request was replayed")
	}
}

func TestVideoContextKeepsCallerDeadlineWithoutFiveMinuteCap(t *testing.T) {
	ctx, cancel := CallContext(context.Background(), "kap_export_video")
	if _, ok := ctx.Deadline(); ok {
		t.Fatal("video has a hidden deadline")
	}
	cancel()
	if ctx.Err() != context.Canceled {
		t.Fatal("video cancellation lost")
	}
	parent, stop := context.WithTimeout(context.Background(), time.Hour)
	defer stop()
	video, finish := CallContext(parent, "kap_export_video")
	defer finish()
	parentDeadline, _ := parent.Deadline()
	deadline, ok := video.Deadline()
	if !ok || !deadline.Equal(parentDeadline) {
		t.Fatal("caller deadline not retained")
	}
	ordinary, done := CallContext(parent, "kap_project_save")
	defer done()
	deadline, ok = ordinary.Deadline()
	if !ok || time.Until(deadline) > CallTimeout {
		t.Fatal("ordinary tool deadline changed")
	}
}
