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
