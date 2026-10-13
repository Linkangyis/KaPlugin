package localapi

import (
	"context"
	"encoding/json"
	"reflect"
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

func TestCallsHaveNoApplicationDeadlineAndKeepCallerCancellation(t *testing.T) {
	for _, name := range []string{"kap_export_video", "kap_physics_check", "kap_mechanism_physics_check", "kap_production_preflight", "kap_export_production", "kap_project_save"} {
		ctx, cancel := CallContext(context.Background(), name)
		if _, ok := ctx.Deadline(); ok {
			t.Fatalf("%s has a hidden application deadline", name)
		}
		cancel()
		if ctx.Err() != context.Canceled {
			t.Fatalf("%s lost explicit cancellation", name)
		}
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
	if !ok || !deadline.Equal(parentDeadline) {
		t.Fatal("ordinary tool must inherit the caller deadline without a software cap")
	}
}

func TestActiveCalculationIsNotExpiredByElapsedHeartbeatSilence(t *testing.T) {
	b := NewBridge()
	defer b.Close()
	const session = "long-calculation-session"
	if err := b.Connect(session); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := CallContext(context.Background(), "kap_mechanism_physics_check")
	defer cancel()
	result := bridgeCallAsync(b, ctx, "kap_mechanism_physics_check", nil)
	command, err := b.Poll(context.Background(), session)
	if err != nil || command == nil {
		t.Fatalf("calculation dispatch failed: %v %v", command, err)
	}
	b.mu.Lock()
	b.lastSeen = time.Now().Add(-24 * time.Hour)
	b.mu.Unlock()
	if status := b.Status(); !status.FrontendConnected || !status.Busy {
		t.Fatalf("elapsed silence interrupted an active calculation: %+v", status)
	}
	assertBridgePending(t, result, "long calculation")
	if err := b.Complete(session, command.ID, CallResult{Result: json.RawMessage(`{"finished":true}`)}); err != nil {
		t.Fatal(err)
	}
	if got := <-result; got.Error != nil {
		t.Fatalf("long calculation lost its real result: %+v", got)
	}
}

// These exercise the actual Bridge, queue ownership and session-bound result
// routing. Frontend results below are protocol fixtures, not production passes.
var lifecycleControlNames = []string{
	"kap_export_video_status", "kap_export_video_cancel",
	"kap_production_preflight_status", "kap_production_preflight_cancel",
	"kap_export_production_status", "kap_export_production_cancel",
	"kap_mechanism_check_status", "kap_mechanism_check_cancel",
	"kap_mechanism_physics_status", "kap_mechanism_physics_cancel",
	"kap_mechanism_playback_status", "kap_mechanism_playback_pause", "kap_mechanism_playback_reset",
}

func bridgeCallAsync(b *Bridge, ctx context.Context, name string, args map[string]any) <-chan CallResult {
	result := make(chan CallResult, 1)
	go func() { result <- b.Call(ctx, name, args) }()
	return result
}

func awaitBridgeResult(t *testing.T, result <-chan CallResult) CallResult {
	t.Helper()
	select {
	case value := <-result:
		return value
	case <-time.After(3 * time.Second):
		t.Fatal("bridge caller did not receive its result")
		return CallResult{}
	}
}

func awaitBridgeQueues(t *testing.T, b *Bridge, ordinary, controls int) {
	t.Helper()
	deadline := time.NewTimer(3 * time.Second)
	defer deadline.Stop()
	for {
		b.mu.Lock()
		ready := len(b.queue) == ordinary && len(b.controlQueue) == controls
		changed := b.changed
		b.mu.Unlock()
		if ready {
			return
		}
		select {
		case <-changed:
		case <-deadline.C:
			t.Fatalf("queues did not reach ordinary=%d control=%d", ordinary, controls)
		}
	}
}

func assertBridgePending(t *testing.T, result <-chan CallResult, label string) {
	t.Helper()
	select {
	case value := <-result:
		t.Fatalf("%s returned before its own result: %+v", label, value)
	default:
	}
}

func TestAllThirteenControlsReturnDuringForegroundProductionWithoutReleasingSerialWrites(t *testing.T) {
	b := NewBridge()
	defer b.Close()
	b.pollTimeout = 8 * time.Millisecond
	const session = "production-controls-session"
	if err := b.Connect(session); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	productionResult := bridgeCallAsync(b, ctx, "kap_export_production", map[string]any{"projectId": "source-project", "background": false})
	awaitBridgeQueues(t, b, 1, 0)
	production, err := b.Poll(ctx, session)
	if err != nil || production == nil || production.Name != "kap_export_production" {
		t.Fatalf("foreground dispatch: %+v %v", production, err)
	}
	writeResult := bridgeCallAsync(b, ctx, "kap_part_update", map[string]any{"projectId": "source-project", "partId": "real-part"})
	awaitBridgeQueues(t, b, 1, 0)
	if len(lifecycleControlNames) != 13 {
		t.Fatal("the lifecycle contract must list exactly thirteen operations")
	}
	for _, name := range lifecycleControlNames {
		t.Run(name, func(t *testing.T) {
			args := map[string]any{"projectId": "source-project", "jobId": "captured-job", "requestMarker": name}
			controlResult := bridgeCallAsync(b, ctx, name, args)
			awaitBridgeQueues(t, b, 1, 1)
			if _, err := b.PollControl(ctx, "unrelated-session"); err == nil || AsError(err).Code != "EDITOR_OFFLINE" {
				t.Fatalf("control poll accepted a foreign session: %v", err)
			}
			control, err := b.PollControl(ctx, session)
			if err != nil || control == nil || control.Name != name || !reflect.DeepEqual(control.Arguments, args) {
				t.Fatalf("control blocked or changed: %+v %v", control, err)
			}
			if next, err := b.Poll(ctx, session); err != nil || next != nil {
				t.Fatalf("ordinary write overtook foreground production: %+v %v", next, err)
			}
			assertBridgePending(t, productionResult, "foreground production")
			assertBridgePending(t, writeResult, "queued write")
			assertBridgePending(t, controlResult, "control")
			payload, _ := json.Marshal(map[string]any{"requestMarker": name, "transportOnly": true})
			if err := b.Complete("unrelated-session", control.ID, CallResult{Result: payload}); err == nil || AsError(err).Code != "EDITOR_OFFLINE" {
				t.Fatalf("foreign session supplied a control result: %v", err)
			}
			if err := b.Complete(session, "not-the-control-id", CallResult{Result: payload}); err == nil || AsError(err).Code != "STALE_RESULT" {
				t.Fatalf("wrong command supplied a control result: %v", err)
			}
			if err := b.Complete(session, control.ID, CallResult{Result: payload}); err != nil {
				t.Fatal(err)
			}
			response := awaitBridgeResult(t, controlResult)
			if response.Error != nil || string(response.Result) != string(payload) {
				t.Fatalf("control response did not reach its own caller: %+v", response)
			}
			status := b.Status()
			if !status.Busy || status.Blocked || status.ActiveTool != "kap_export_production" || status.Queued != 1 {
				t.Fatalf("control result changed the serial owner: %+v", status)
			}
		})
	}
	if err := b.Complete(session, production.ID, CallResult{Result: json.RawMessage(`{"transportOnly":true}`)}); err != nil {
		t.Fatal(err)
	}
	if result := awaitBridgeResult(t, productionResult); result.Error != nil {
		t.Fatal(result.Error)
	}
	write, err := b.Poll(ctx, session)
	if err != nil || write == nil || write.Name != "kap_part_update" {
		t.Fatalf("queued write did not resume after its predecessor: %+v %v", write, err)
	}
	if err := b.Complete(session, write.ID, CallResult{Result: json.RawMessage(`{}`)}); err != nil {
		t.Fatal(err)
	}
	if result := awaitBridgeResult(t, writeResult); result.Error != nil {
		t.Fatal(result.Error)
	}
}

func TestControlLaneIsAnExactAllowlistNotASuffixOrClientHint(t *testing.T) {
	b := NewBridge()
	defer b.Close()
	b.pollTimeout = 8 * time.Millisecond
	const session = "exact-controls-session"
	if err := b.Connect(session); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	activeResult := bridgeCallAsync(b, ctx, "kap_production_preflight", nil)
	awaitBridgeQueues(t, b, 1, 0)
	active, err := b.Poll(ctx, session)
	if err != nil || active == nil {
		t.Fatal(err)
	}
	names := []string{"kap_part_update", "kap_project_import_data", "kap_export_production", "kap_mechanism_check",
		"kap_mechanism_physics_check", "kap_mechanism_playback_start", "kap_mechanism_playback_seek",
		"kap_mechanism_playback_step", "kap_mechanism_playback_reverse", "kap_part_status", "kap_project_delete_cancel",
		"kap_export_production_status_extra", "kap_export_production_status ", "KAP_EXPORT_PRODUCTION_STATUS", "arbitrary_pause", "arbitrary_reset"}
	results := make([]<-chan CallResult, 0, len(names))
	for index, name := range names {
		if isControlCommand(name) {
			t.Fatalf("ordinary or invented operation was allowlisted: %s", name)
		}
		results = append(results, bridgeCallAsync(b, ctx, name, map[string]any{"control": true, "lane": "control", "readOnlyHint": true}))
		awaitBridgeQueues(t, b, index+1, 0)
	}
	if command, err := b.PollControl(ctx, session); err != nil || command != nil {
		t.Fatalf("client hint or name suffix bypassed the write queue: %+v %v", command, err)
	}
	if command, err := b.Poll(ctx, session); err != nil || command != nil {
		t.Fatalf("an ordinary operation overtook its predecessor: %+v %v", command, err)
	}
	if err := b.Complete(session, active.ID, CallResult{Result: json.RawMessage(`{}`)}); err != nil {
		t.Fatal(err)
	}
	awaitBridgeResult(t, activeResult)
	for index, name := range names {
		command, err := b.Poll(ctx, session)
		if err != nil || command == nil || command.Name != name {
			t.Fatalf("ordinary sequence changed at %s: %+v %v", name, command, err)
		}
		if err := b.Complete(session, command.ID, CallResult{Result: json.RawMessage(`{}`)}); err != nil {
			t.Fatal(err)
		}
		if result := awaitBridgeResult(t, results[index]); result.Error != nil {
			t.Fatal(result.Error)
		}
	}
}

func TestAllLifecycleControlsRemainAvailableWhenForegroundCallerHasCancelled(t *testing.T) {
	b := NewBridge()
	defer b.Close()
	b.pollTimeout = 8 * time.Millisecond
	const session = "abandoned-production-session"
	if err := b.Connect(session); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	foreground := bridgeCallAsync(b, ctx, "kap_production_preflight", nil)
	awaitBridgeQueues(t, b, 1, 0)
	active, err := b.Poll(context.Background(), session)
	if err != nil || active == nil {
		t.Fatal(err)
	}
	cancel()
	response := awaitBridgeResult(t, foreground)
	if response.Error == nil || response.Error.Code != "CANCELLED" || !reflect.DeepEqual(response.Error.Details, map[string]any{"sent": true, "replayed": false}) {
		t.Fatalf("foreground cancellation lost delivery uncertainty: %+v", response)
	}
	for _, name := range lifecycleControlNames {
		result := bridgeCallAsync(b, context.Background(), name, nil)
		awaitBridgeQueues(t, b, 0, 1)
		control, err := b.PollControl(context.Background(), session)
		if err != nil || control == nil || control.Name != name {
			t.Fatalf("%s cannot pass an abandoned foreground call: %+v %v", name, control, err)
		}
		if err := b.Complete(session, control.ID, CallResult{Result: json.RawMessage(`{}`)}); err != nil {
			t.Fatal(err)
		}
		if returned := awaitBridgeResult(t, result); returned.Error != nil {
			t.Fatal(returned.Error)
		}
		if !b.Status().Blocked || b.Status().ActiveTool != "kap_production_preflight" {
			t.Fatal("control silently completed or replayed the foreground check")
		}
	}
	if result := b.Call(context.Background(), "kap_part_update", nil); result.Error == nil || result.Error.Code != "EDITOR_BUSY" {
		t.Fatalf("ordinary write bypassed an uncertain predecessor: %+v", result)
	}
	if command, err := b.Poll(context.Background(), session); err != nil || command != nil {
		t.Fatalf("foreground command was replayed: %+v %v", command, err)
	}
	if err := b.Complete(session, active.ID, CallResult{Error: Failure("MANUFACTURING_JOB_CANCELLED", "计算已退出")}); err != nil {
		t.Fatal(err)
	}
	if b.Status().Busy {
		t.Fatal("the actual late acknowledgment did not release the foreground lock")
	}
}

func TestCancelledControlAndReconnectNeverReplayEitherLaneOrAcceptOldSessionResults(t *testing.T) {
	b := NewBridge()
	defer b.Close()
	b.pollTimeout = 8 * time.Millisecond
	const oldSession, newSession = "old-production-controls", "new-production-controls"
	if err := b.Connect(oldSession); err != nil {
		t.Fatal(err)
	}
	foregroundResult := bridgeCallAsync(b, context.Background(), "kap_export_production", nil)
	awaitBridgeQueues(t, b, 1, 0)
	foreground, err := b.Poll(context.Background(), oldSession)
	if err != nil || foreground == nil {
		t.Fatal(err)
	}
	writeResult := bridgeCallAsync(b, context.Background(), "kap_part_update", nil)
	awaitBridgeQueues(t, b, 1, 0)
	controlCtx, cancelControl := context.WithCancel(context.Background())
	defer cancelControl()
	controlResult := bridgeCallAsync(b, controlCtx, "kap_export_production_cancel", nil)
	awaitBridgeQueues(t, b, 1, 1)
	control, err := b.PollControl(context.Background(), oldSession)
	if err != nil || control == nil {
		t.Fatal(err)
	}
	cancelControl()
	response := awaitBridgeResult(t, controlResult)
	if response.Error == nil || response.Error.Code != "CANCELLED" || !reflect.DeepEqual(response.Error.Details, map[string]any{"sent": true, "replayed": false}) {
		t.Fatalf("sent control cancellation did not preserve uncertainty: %+v", response)
	}
	if command, err := b.PollControl(context.Background(), oldSession); err != nil || command != nil {
		t.Fatalf("cancelled control was replayed: %+v %v", command, err)
	}
	queuedControl := bridgeCallAsync(b, context.Background(), "kap_mechanism_physics_status", nil)
	awaitBridgeQueues(t, b, 1, 1)
	if command, err := b.PollControl(context.Background(), oldSession); err != nil || command != nil {
		t.Fatalf("queued control overtook an unacknowledged control: %+v %v", command, err)
	}
	if err := b.Connect(newSession); err != nil {
		t.Fatal(err)
	}
	for _, result := range []<-chan CallResult{foregroundResult, writeResult, queuedControl} {
		if response := awaitBridgeResult(t, result); response.Error == nil || response.Error.Code != "EDITOR_OFFLINE" {
			t.Fatalf("old queue survived reconnection: %+v", response)
		}
	}
	for _, command := range []*Command{foreground, control} {
		if err := b.Complete(oldSession, command.ID, CallResult{}); err == nil || AsError(err).Code != "EDITOR_OFFLINE" {
			t.Fatalf("old session result was accepted: %v", err)
		}
		if err := b.Complete(newSession, command.ID, CallResult{}); err == nil || AsError(err).Code != "STALE_RESULT" {
			t.Fatalf("old command result attached to the new session: %v", err)
		}
	}
	if command, err := b.Poll(context.Background(), newSession); err != nil || command != nil {
		t.Fatalf("ordinary request replayed after reconnect: %+v %v", command, err)
	}
	if command, err := b.PollControl(context.Background(), newSession); err != nil || command != nil {
		t.Fatalf("control request replayed after reconnect: %+v %v", command, err)
	}
}

func TestControlCancelledBeforeDispatchIsRemovedWithoutDelivery(t *testing.T) {
	b := NewBridge()
	defer b.Close()
	b.pollTimeout = 8 * time.Millisecond
	const session = "queued-control-cancelled"
	if err := b.Connect(session); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	result := bridgeCallAsync(b, ctx, "kap_mechanism_playback_reset", nil)
	awaitBridgeQueues(t, b, 0, 1)
	cancel()
	response := awaitBridgeResult(t, result)
	if response.Error == nil || response.Error.Code != "CANCELLED" || !reflect.DeepEqual(response.Error.Details, map[string]any{"sent": false, "replayed": false}) {
		t.Fatalf("queued cancellation reported a delivered command: %+v", response)
	}
	awaitBridgeQueues(t, b, 0, 0)
	if command, err := b.PollControl(context.Background(), session); err != nil || command != nil {
		t.Fatalf("cancelled queued command was delivered: %+v %v", command, err)
	}
}
