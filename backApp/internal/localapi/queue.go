package localapi

import (
	"context"
	"encoding/json"
	"regexp"
	"sync"
	"time"
)

type Command struct {
	ID        string         `json:"id"`
	Name      string         `json:"name"`
	Arguments map[string]any `json:"arguments"`
}
type call struct {
	Command
	done                chan CallResult
	finished, abandoned bool
}
type Status struct {
	FrontendConnected bool   `json:"frontendConnected"`
	Busy              bool   `json:"busy"`
	Blocked           bool   `json:"blocked"`
	Queued            int    `json:"queued"`
	ActiveTool        string `json:"activeTool,omitempty"`
}
type Bridge struct {
	mu                sync.Mutex
	session           string
	lastSeen          time.Time
	queue             []*call
	active            *call
	controlQueue      []*call
	controlActive     *call
	changed           chan struct{}
	closed            bool
	polling           bool
	pollSerial        uint64
	controlPolling    bool
	controlPollSerial uint64
	ttl, pollTimeout  time.Duration
}

func NewBridge() *Bridge {
	return &Bridge{changed: make(chan struct{}), ttl: 45 * time.Second, pollTimeout: 20 * time.Second}
}
func (b *Bridge) notify() { close(b.changed); b.changed = make(chan struct{}) }
func finish(c *call, r CallResult) {
	if !c.finished {
		c.finished = true
		c.done <- r
	}
}
func (b *Bridge) disconnect(message string) {
	r := CallResult{Error: Failure("EDITOR_OFFLINE", message)}
	if b.active != nil {
		finish(b.active, r)
	}
	if b.controlActive != nil {
		finish(b.controlActive, r)
	}
	for _, c := range b.queue {
		finish(c, r)
	}
	for _, c := range b.controlQueue {
		finish(c, r)
	}
	b.active = nil
	b.queue = nil
	b.controlActive = nil
	b.controlQueue = nil
	b.session = ""
	b.polling = false
	b.pollSerial++
	b.controlPolling = false
	b.controlPollSerial++
	b.notify()
}
func (b *Bridge) expire() {
	// A busy frontend may spend arbitrarily long computing before it can
	// service another heartbeat. Elapsed silence is not a calculation error.
	// Only expire a truly idle session; active/queued ownership remains until
	// acknowledgement, explicit cancellation, reconnect or host closure.
	if b.session != "" && b.active == nil && b.controlActive == nil && len(b.queue) == 0 && len(b.controlQueue) == 0 && time.Since(b.lastSeen) > b.ttl {
		b.disconnect("编辑器心跳已断开；命令不会自动重放")
	}
}

var sessionPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{8,128}$`)

func (b *Bridge) Connect(id string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		return Failure("EDITOR_OFFLINE", "主机已关闭")
	}
	if !sessionPattern.MatchString(id) {
		return Failure("INVALID_ARGUMENT", "sessionId格式无效")
	}
	b.expire()
	if b.session != "" && b.session != id {
		b.disconnect("编辑器页面已重连；旧命令不会重放")
	}
	b.session = id
	b.lastSeen = time.Now()
	b.notify()
	return nil
}
func (b *Bridge) Heartbeat(id string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.expire()
	if id == "" || id != b.session {
		return Failure("EDITOR_OFFLINE", "编辑器会话已失效")
	}
	b.lastSeen = time.Now()
	return nil
}
func (b *Bridge) Status() Status {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.expire()
	s := Status{FrontendConnected: b.session != "", Busy: b.active != nil, Queued: len(b.queue)}
	if b.active != nil {
		s.ActiveTool = b.active.Name
		s.Blocked = b.active.abandoned
	}
	return s
}
func (b *Bridge) Close() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.closed = true
	b.disconnect("主机已关闭")
}
func (b *Bridge) Poll(ctx context.Context, id string) (*Command, error) {
	return b.poll(ctx, id, false)
}

// Only the explicitly listed lifecycle controls can enter this lane. Names,
// suffixes or client-provided arguments cannot promote ordinary edits to it.
// Both lanes retain the same authenticated frontend session and acknowledgments.
func isControlCommand(name string) bool {
	switch name {
	case "kap_export_video_status", "kap_export_video_cancel",
		"kap_production_preflight_status", "kap_production_preflight_cancel",
		"kap_export_production_status", "kap_export_production_cancel",
		"kap_mechanism_check_status", "kap_mechanism_check_cancel",
		"kap_mechanism_physics_status", "kap_mechanism_physics_cancel",
		"kap_mechanism_playback_status", "kap_mechanism_playback_pause", "kap_mechanism_playback_reset":
		return true
	default:
		return false
	}
}

// Project mutations retain the original serial queue throughout long checks,
// rendering and exports; small lifecycle controls can still be acknowledged.
func (b *Bridge) PollControl(ctx context.Context, id string) (*Command, error) {
	return b.poll(ctx, id, true)
}
func (b *Bridge) poll(ctx context.Context, id string, control bool) (*Command, error) {
	b.mu.Lock()
	b.expire()
	if id == "" || id != b.session {
		b.mu.Unlock()
		return nil, Failure("EDITOR_OFFLINE", "会话已失效，请重新连接")
	}
	polling, pollSerial := &b.polling, &b.pollSerial
	if control {
		polling, pollSerial = &b.controlPolling, &b.controlPollSerial
	}
	if *polling {
		b.mu.Unlock()
		return nil, Failure("POLL_CONFLICT", "已有进行中的轮询")
	}
	*polling = true
	*pollSerial++
	serial := *pollSerial
	b.lastSeen = time.Now()
	b.mu.Unlock()
	defer func() {
		b.mu.Lock()
		if *pollSerial == serial {
			*polling = false
		}
		b.mu.Unlock()
	}()
	timer := time.NewTimer(b.pollTimeout)
	defer timer.Stop()
	for {
		b.mu.Lock()
		b.expire()
		if b.session != id || b.closed {
			b.mu.Unlock()
			return nil, Failure("EDITOR_OFFLINE", "编辑器会话已断开")
		}
		active, queue := &b.active, &b.queue
		if control {
			active, queue = &b.controlActive, &b.controlQueue
		}
		if *active == nil && len(*queue) > 0 {
			c := (*queue)[0]
			*queue = (*queue)[1:]
			*active = c
			b.lastSeen = time.Now()
			b.notify()
			value := c.Command
			b.mu.Unlock()
			return &value, nil
		}
		changed := b.changed
		b.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-timer.C:
			return nil, nil
		case <-changed:
		}
	}
}
func (b *Bridge) Call(ctx context.Context, name string, args map[string]any) CallResult {
	if err := ctx.Err(); err != nil {
		return CallResult{Error: AsError(err)}
	}
	// Detach caller-owned maps before queueing.
	encoded, _ := json.Marshal(args)
	copyArgs := map[string]any{}
	_ = json.Unmarshal(encoded, &copyArgs)
	c := &call{Command: Command{ID: randomID(), Name: name, Arguments: copyArgs}, done: make(chan CallResult, 1)}
	b.mu.Lock()
	b.expire()
	control := isControlCommand(name)
	if b.closed || b.session == "" {
		b.mu.Unlock()
		return CallResult{Error: Failure("EDITOR_OFFLINE", "编辑器页面尚未连接")}
	}
	if !control && b.active != nil && b.active.abandoned {
		b.mu.Unlock()
		return CallResult{Error: Failure("EDITOR_BUSY", "前一命令超时后仍可能执行，请等待其完成或重新连接")}
	}
	queue := &b.queue
	if control {
		queue = &b.controlQueue
	}
	if len(*queue) >= 128 {
		b.mu.Unlock()
		return CallResult{Error: Failure("QUEUE_FULL", "命令队列已满")}
	}
	*queue = append(*queue, c)
	b.notify()
	b.mu.Unlock()
	select {
	case result := <-c.done:
		return result
	case <-ctx.Done():
		b.mu.Lock()
		defer b.mu.Unlock()
		if c.finished {
			return <-c.done
		}
		sent := b.active == c || b.controlActive == c
		if sent {
			c.abandoned = true
		} else {
			for i, q := range *queue {
				if q == c {
					*queue = append((*queue)[:i], (*queue)[i+1:]...)
					break
				}
			}
		}
		err := AsError(ctx.Err())
		err.Details = map[string]any{"sent": sent, "replayed": false}
		finish(c, CallResult{Error: err})
		b.notify()
		return <-c.done
	}
}
func (b *Bridge) Complete(session, id string, result CallResult) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.expire()
	if session == "" || session != b.session {
		return Failure("EDITOR_OFFLINE", "编辑器会话已失效")
	}
	active := &b.active
	if b.controlActive != nil && b.controlActive.ID == id {
		active = &b.controlActive
	}
	if *active == nil || (*active).ID != id {
		return Failure("STALE_RESULT", "命令已结束或不属于当前会话")
	}
	finish(*active, result)
	*active = nil
	b.lastSeen = time.Now()
	b.notify()
	return nil
}
