package localapi

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"kaplugineditor/internal/diagnostics"
	"kaplugineditor/internal/filestore"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
)

// Work is completion-driven. Never impose an application wall-clock deadline
// on physics, geometry, saving or exports. Explicit caller cancellation and
// caller-supplied deadlines are still inherited, as are host/connection errors.
func CallContext(parent context.Context, _ string) (context.Context, context.CancelFunc) {
	return context.WithCancel(parent)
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
	LogDir          string `json:"logDir"`
}
type Host struct {
	extensions  extState
	paths       *pathSettings
	pathWrite   sync.Mutex
	workspaceMu sync.RWMutex
	info        SessionInfo
	catalog     *Catalog
	bridge      *Bridge
	files       *filestore.Store
	recovery    *recoveryStore
	journal     *diagnostics.Store
	root        *os.Root
	static      http.Handler
	server      *http.Server
	listener    net.Listener
	stop        chan struct{}
	once        sync.Once
	focusMu     sync.Mutex
	focus       func()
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
	paths, err := newPaths(dataDir, staticDir)
	if err != nil {
		root.Close()
		listener.Close()
		return nil, err
	}
	initialized := false
	defer func() {
		if !initialized {
			paths.db.Close()
		}
	}()
	files, err := filestore.NewWithOutput(paths.active.Export, baseURL, staticDir, paths.output)
	if err != nil {
		root.Close()
		listener.Close()
		return nil, err
	}
	recovery, err := newRecoveryStoreNamed(paths.active.Workspace, paths.database, paths.database == databaseName)
	if err != nil {
		files.Close()
		root.Close()
		listener.Close()
		return nil, err
	}
	journal, err := diagnostics.NewDirectory(paths.active.Logs)
	if err != nil {
		recovery.Close()
		files.Close()
		root.Close()
		listener.Close()
		return nil, fmt.Errorf("诊断日志初始化失败: %w", err)
	}
	h := &Host{catalog: catalog, bridge: NewBridge(), files: files, recovery: recovery, journal: journal, root: root, static: http.FileServerFS(root.FS()), listener: listener, stop: make(chan struct{})}
	h.info = SessionInfo{ProtocolVersion: 1, AppName: AppName, AppVersion: AppVersion, InstanceID: randomID(), BaseURL: baseURL, Token: randomID(), PID: os.Getpid(), Mode: mode, CatalogHash: catalog.Hash, ExportDir: files.ExportsDir(), MaxExportBytes: filestore.MaxExportBytes}
	h.info.LogDir = journal.Directory()
	h.paths = paths
	initialized = true
	h.record("info", "host", "started", "本机服务已启动", map[string]any{"mode": mode, "pid": os.Getpid(), "version": AppVersion, "toolCount": len(catalog.Tools)})
	h.server = &http.Server{Handler: h, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 45 * time.Second, MaxHeaderBytes: 16 << 10}
	go func() { _ = h.server.Serve(listener) }()
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		wasConnected := false
		for {
			select {
			case <-ticker.C:
				status := h.bridge.Status()
				if status.FrontendConnected != wasConnected {
					level, event, message := "info", "connected", "编辑器页面已连接"
					if !status.FrontendConnected {
						level, event, message = "warn", "disconnected", "编辑器页面心跳中断或连接关闭"
					}
					h.record(level, "bridge", event, message, map[string]any{"busy": status.Busy, "queued": status.Queued, "toolName": status.ActiveTool})
					wasConnected = status.FrontendConnected
				}
			case <-h.stop:
				return
			}
		}
	}()
	go h.watchCrashReports(paths.active.Profile)
	return h, nil
}
func (h *Host) Info() SessionInfo {
	info := h.info
	info.ExportDir = h.files.ExportsDir()
	info.LogDir = h.journal.Directory()
	return info
}
func (h *Host) ProfileDirectory() string           { return h.paths.view().ActiveProfile }
func (h *Host) OutputDirectory(name string) string { return h.paths.output(name) }
func (h *Host) SetFocusHandler(handler func()) {
	h.focusMu.Lock()
	h.focus = handler
	h.focusMu.Unlock()
}
func (h *Host) Close() {
	h.once.Do(func() {
		h.record("info", "host", "stopped", "本机服务正在关闭", nil)
		close(h.stop)
		h.bridge.Close()
		_ = h.server.Close()
		h.files.Close()
		h.pathWrite.Lock()
		h.workspaceMu.Lock()
		h.recovery.Close()
		h.paths.db.Close()
		h.workspaceMu.Unlock()
		h.pathWrite.Unlock()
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
		data, _ := json.Marshal(h.Info())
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
		// Installed extension modules use local Blob URLs. Ajv compiles validators with Function().
		w.Header().Set("Content-Security-Policy", "default-src 'self' blob: data:; script-src 'self' blob: 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		h.static.ServeHTTP(w, r)
		return
	}
	auth := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if len(auth) != len(h.info.Token) || subtle.ConstantTimeCompare([]byte(auth), []byte(h.info.Token)) != 1 {
		writeError(w, http.StatusUnauthorized, Failure("UNAUTHORIZED", "本机认证失败"))
		return
	}
	if strings.HasPrefix(r.URL.Path, "/__kap/extensions/") {
		h.extensionHTTP(w, r)
		return
	}
	if r.URL.Path == "/__kap/paths" {
		h.pathsHTTP(w, r)
		return
	}
	if r.URL.Path == "/__kap/recovery" || r.URL.Path == "/__kap/windows" {
		h.workspaceMu.RLock()
		defer h.workspaceMu.RUnlock()
	}
	if r.URL.Path == "/__kap/recovery" {
		h.recoveryHTTP(w, r)
		return
	}
	if r.URL.Path == "/__kap/windows" {
		h.panelHTTP(w, r)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/__kap/diagnostics") {
		h.diagnosticsHTTP(w, r)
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
		catalog := h.catalog
		if strings.HasPrefix(request.Name, "kap_ext_") {
			catalog = h.extensions.current()
		}
		if err := catalog.Validate(request.Name, request.Arguments); err != nil {
			h.record("warn", "mcp", "validation_failed", err.Error(), map[string]any{"toolName": request.Name})
			writeJSON(w, 200, CallResult{Error: AsError(err)})
			return
		}
		if request.Name == "kap_diagnostics_read" || request.Name == "kap_diagnostics_export" {
			writeJSON(w, 200, h.diagnosticTool(request.Name, request.Arguments))
			return
		}
		ctx, cancel := CallContext(r.Context(), request.Name)
		defer cancel()
		started := time.Now()
		operationID := randomID()
		fields := map[string]any{"toolName": request.Name, "operationId": operationID}
		if id, ok := request.Arguments["projectId"].(string); ok {
			fields["projectId"] = id
		}
		h.record("info", "mcp", "command_started", "", fields)
		result := h.bridge.Call(ctx, request.Name, request.Arguments)
		fields["durationMs"] = time.Since(started).Milliseconds()
		fields["success"] = result.Error == nil
		if result.Error != nil {
			fields["errorCode"] = result.Error.Code
			h.record("error", "mcp", "command_failed", result.Error.Message, fields)
		} else {
			h.record("info", "mcp", "command_completed", "", fields)
		}
		writeJSON(w, 200, result)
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
			h.record("error", "files", "import_failed", err.Error(), nil)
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
		started := time.Now()
		write := h.files.Export
		if query.Get("category") == "project" {
			write = h.files.ExportProject
		}
		result, err := write(r.Body, query.Get("filename"), query.Get("outputPath"), overwrite == "true")
		if err != nil {
			h.record("error", "files", "export_failed", err.Error(), map[string]any{"bytes": r.ContentLength, "durationMs": time.Since(started).Milliseconds()})
			writeError(w, 400, err)
			return
		}
		h.record("info", "files", "export_completed", "", map[string]any{"bytes": r.ContentLength, "durationMs": time.Since(started).Milliseconds()})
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
