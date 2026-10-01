package localapi

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"kaplugineditor/internal/filestore"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
)

const CallTimeout = 5 * time.Minute

// Video rendering is frame-count driven and may legitimately take longer than
// five minutes. Keep the caller's cancellation/deadline and the control lane.
func CallContext(parent context.Context, name string) (context.Context, context.CancelFunc) {
	if name == "kap_export_video" {
		return context.WithCancel(parent)
	}
	return context.WithTimeout(parent, CallTimeout)
}

const jsonLimit int64 = 16 << 20

type SessionInfo struct {
	ProtocolVersion int    `json:"protocolVersion"`
	AppName         string `json:"appName"`
	AppVersion      string `json:"appVersion"`
	InstanceID      string `json:"instanceId"`
	BaseURL         string `json:"baseUrl"`
	Token           string `json:"token"`
	PID             int    `json:"pid"`
	Mode            string `json:"mode"`
	CatalogHash     string `json:"catalogHash"`
	ExportDir       string `json:"exportDir"`
	MaxExportBytes  int64  `json:"maxExportBytes"`
}
type Host struct {
	info     SessionInfo
	catalog  *Catalog
	bridge   *Bridge
	files    *filestore.Store
	recovery *recoveryStore
	root     *os.Root
	static   http.Handler
	server   *http.Server
	listener net.Listener
	stop     chan struct{}
	once     sync.Once
	focusMu  sync.Mutex
	focus    func()
}

func StartHost(staticDir, dataDir, mode string) (*Host, error) {
	catalog, err := LoadCatalog(staticDir)
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(staticDir)
	if err != nil {
		return nil, err
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		root.Close()
		return nil, err
	}
	baseURL := "http://" + listener.Addr().String()
	files, err := filestore.New(dataDir, baseURL, staticDir)
	if err != nil {
		root.Close()
		listener.Close()
		return nil, err
	}
	recovery, err := newRecoveryStore(dataDir)
	if err != nil {
		files.Close()
		root.Close()
		listener.Close()
		return nil, err
	}
	h := &Host{catalog: catalog, bridge: NewBridge(), files: files, recovery: recovery, root: root, static: http.FileServerFS(root.FS()), listener: listener, stop: make(chan struct{})}
	h.info = SessionInfo{ProtocolVersion: 1, AppName: AppName, AppVersion: AppVersion, InstanceID: randomID(), BaseURL: baseURL, Token: randomID(), PID: os.Getpid(), Mode: mode, CatalogHash: catalog.Hash, ExportDir: files.ExportsDir(), MaxExportBytes: filestore.MaxExportBytes}
	h.server = &http.Server{Handler: h, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 45 * time.Second, MaxHeaderBytes: 16 << 10}
	go func() { _ = h.server.Serve(listener) }()
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				h.bridge.Status()
			case <-h.stop:
				return
			}
		}
	}()
	return h, nil
}
func (h *Host) Info() SessionInfo { return h.info }
func (h *Host) SetFocusHandler(handler func()) {
	h.focusMu.Lock()
	h.focus = handler
	h.focusMu.Unlock()
}
func (h *Host) Close() {
	h.once.Do(func() {
		close(h.stop)
		h.bridge.Close()
		_ = h.server.Close()
		h.files.Close()
		h.recovery.Close()
		_ = h.root.Close()
	})
}
func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
func writeError(w http.ResponseWriter, status int, err error) {
	writeJSON(w, status, CallResult{Error: AsError(err)})
}
func readJSON(w http.ResponseWriter, r *http.Request, value any) error {
	r.Body = http.MaxBytesReader(w, r.Body, jsonLimit)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		return Failure("INVALID_ARGUMENT", "请求JSON无效或超过16MB")
	}
	var tail any
	if decoder.Decode(&tail) != io.EOF {
		return Failure("INVALID_ARGUMENT", "请求只能包含一个JSON对象")
	}
	return nil
}
func (h *Host) trustedRequest(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || !net.ParseIP(host).IsLoopback() {
		return false
	}
	if r.Host != h.listener.Addr().String() {
		return false
	}
	if origin := r.Header.Get("Origin"); origin != "" && origin != h.info.BaseURL {
		return false
	}
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
		return false
	}
	if referer := r.Referer(); referer != "" {
		u, err := url.Parse(referer)
		if err != nil || u.Scheme+"://"+u.Host != h.info.BaseURL {
			return false
		}
	}
	return true
}
func (h *Host) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "same-origin")
	w.Header().Set("X-Frame-Options", "DENY")
	if !h.trustedRequest(r) {
		writeError(w, http.StatusForbidden, Failure("FORBIDDEN", "只允许可信的本机同源请求"))
		return
	}
	if r.Method == http.MethodOptions {
		writeError(w, http.StatusForbidden, Failure("FORBIDDEN", "不允许跨域访问"))
		return
	}
	if r.URL.Path == "/__kap/bootstrap.js" {
		if r.Method != http.MethodGet {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		if r.Header.Get("Origin") == "" && r.Referer() == "" {
			writeError(w, http.StatusForbidden, Failure("FORBIDDEN", "bootstrap只能由编辑器同源页面读取"))
			return
		}
		data, _ := json.Marshal(h.info)
		w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		fmt.Fprintf(w, "window.__KAP_HOST__=%s;", data)
		return
	}
	if !strings.HasPrefix(r.URL.Path, "/__kap/") {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		if strings.Contains(r.URL.Path, `\`) || strings.Contains(r.URL.Path, ":") {
			http.NotFound(w, r)
			return
		}
		for _, part := range strings.Split(r.URL.Path, "/") {
			if part == ".." || strings.HasPrefix(part, ".") {
				http.NotFound(w, r)
				return
			}
		}
		name := strings.TrimPrefix(r.URL.Path, "/")
		if name == "" {
			name = "index.html"
		}
		info, err := h.root.Stat(name)
		if err != nil || info.IsDir() {
			http.NotFound(w, r)
			return
		}
		// The packaged domain's Ajv compiler generates validators with Function().
		w.Header().Set("Content-Security-Policy", "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		h.static.ServeHTTP(w, r)
		return
	}
	auth := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if len(auth) != len(h.info.Token) || subtle.ConstantTimeCompare([]byte(auth), []byte(h.info.Token)) != 1 {
		writeError(w, http.StatusUnauthorized, Failure("UNAUTHORIZED", "本机认证失败"))
		return
	}
	if r.URL.Path == "/__kap/recovery" {
		h.recoveryHTTP(w, r)
		return
	}
	if r.Method == http.MethodGet {
		switch r.URL.Path {
		case "/__kap/status":
			status := h.bridge.Status()
			writeJSON(w, 200, map[string]any{"instanceId": h.info.InstanceID, "appName": AppName, "appVersion": AppVersion, "protocolVersion": 1, "frontendConnected": status.FrontendConnected, "busy": status.Busy, "blocked": status.Blocked, "queued": status.Queued, "activeTool": status.ActiveTool, "catalogHash": h.info.CatalogHash})
			return
		case "/__kap/poll", "/__kap/control-poll":
			var command *Command
			var err error
			if r.URL.Path == "/__kap/control-poll" {
				command, err = h.bridge.PollControl(r.Context(), r.URL.Query().Get("sessionId"))
			} else {
				command, err = h.bridge.Poll(r.Context(), r.URL.Query().Get("sessionId"))
			}
			if err != nil {
				writeError(w, 409, err)
			} else {
				writeJSON(w, 200, map[string]any{"command": command})
			}
			return
		}
		if strings.HasPrefix(r.URL.Path, "/__kap/files/ticket/") {
			h.files.ServeTicket(w, r, strings.TrimPrefix(r.URL.Path, "/__kap/files/ticket/"))
			return
		}
	}
	if r.Method != http.MethodPost {
		writeError(w, 405, Failure("METHOD_NOT_ALLOWED", "不支持该请求方法"))
		return
	}
	switch r.URL.Path {
	case "/__kap/connect", "/__kap/heartbeat":
		var request struct {
			SessionID string `json:"sessionId"`
		}
		if err := readJSON(w, r, &request); err != nil {
			writeError(w, 400, err)
			return
		}
		var err error
		if r.URL.Path == "/__kap/connect" {
			err = h.bridge.Connect(request.SessionID)
		} else {
			err = h.bridge.Heartbeat(request.SessionID)
		}
		if err != nil {
			writeError(w, 409, err)
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true, "sessionId": request.SessionID, "instanceId": h.info.InstanceID})
	case "/__kap/result":
		var request struct {
			SessionID string          `json:"sessionId"`
			ID        string          `json:"id"`
			Result    json.RawMessage `json:"result,omitempty"`
			Error     *BridgeError    `json:"error,omitempty"`
		}
		if err := readJSON(w, r, &request); err != nil {
			writeError(w, 400, err)
			return
		}
		if err := h.bridge.Complete(request.SessionID, request.ID, CallResult{Result: request.Result, Error: request.Error}); err != nil {
			writeError(w, 409, err)
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true})
	case "/__kap/call":
		var request struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if err := readJSON(w, r, &request); err != nil {
			writeError(w, 400, err)
			return
		}
		if err := h.catalog.Validate(request.Name, request.Arguments); err != nil {
			writeJSON(w, 200, CallResult{Error: AsError(err)})
			return
		}
		ctx, cancel := CallContext(r.Context(), request.Name)
		defer cancel()
		writeJSON(w, 200, h.bridge.Call(ctx, request.Name, request.Arguments))
	case "/__kap/files/import":
		var request struct {
			Path string `json:"path"`
		}
		if err := readJSON(w, r, &request); err != nil {
			writeError(w, 400, err)
			return
		}
		result, err := h.files.Import(request.Path)
		if err != nil {
			writeError(w, 400, err)
			return
		}
		writeJSON(w, 200, result)
	case "/__kap/files/export":
		query := r.URL.Query()
		overwrite := query.Get("overwrite")
		if overwrite != "" && overwrite != "true" && overwrite != "false" {
			writeError(w, 400, Failure("INVALID_ARGUMENT", "overwrite须为true或false"))
			return
		}
		// Reject a known oversized upload before touching the destination or reading
		// its body. The UI also checks the advertised limit before starting fetch.
		if r.ContentLength > filestore.MaxExportBytes {
			writeError(w, http.StatusRequestEntityTooLarge, Failure("FILE_TOO_LARGE", "导出文件超过2 GiB，请分批导出"))
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, filestore.MaxExportBytes+1)
		result, err := h.files.Export(r.Body, query.Get("filename"), query.Get("outputPath"), overwrite == "true")
		if err != nil {
			writeError(w, 400, err)
			return
		}
		writeJSON(w, 200, result)
	case "/__kap/focus":
		h.focusMu.Lock()
		focus := h.focus
		h.focusMu.Unlock()
		if focus != nil {
			focus()
		}
		writeJSON(w, 200, map[string]any{"ok": true})
	default:
		writeError(w, 404, Failure("NOT_FOUND", "本机接口不存在"))
	}
}
