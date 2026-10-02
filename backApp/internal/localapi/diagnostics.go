package localapi

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"kaplugineditor/internal/diagnostics"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Native diagnostics remain usable when the page/renderer is disconnected.
func (h *Host) diagnosticTool(name string, args map[string]any) CallResult {
	var value any
	var err error
	if name == "kap_diagnostics_read" {
		limit := 100
		if n, ok := args["limit"].(float64); ok {
			limit = int(n)
		}
		if limit < 1 || limit > 300 {
			return CallResult{Error: Failure("INVALID_ARGUMENT", "日志条数须为1–300")}
		}
		var events []diagnostics.Event
		events, err = h.journal.Tail(limit)
		if err == nil {
			var files []diagnostics.FileInfo
			files, err = h.journal.Files()
			value = map[string]any{"directory": h.journal.Directory(), "events": events, "files": files}
		}
	} else {
		var data []byte
		data, err = h.journal.ExportZIP()
		if err == nil {
			outputPath, _ := args["outputPath"].(string)
			overwrite, _ := args["overwrite"].(bool)
			value, err = h.files.Export(bytes.NewReader(data), "KaPluginEditor-logs.zip", outputPath, overwrite)
		}
	}
	if err != nil {
		return CallResult{Error: AsError(err)}
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return CallResult{Error: Failure("LOG_RESULT_FAILED", "日志结果无法编码")}
	}
	return CallResult{Result: encoded}
}

func (h *Host) record(level, category, event, message string, fields map[string]any) {
	if h.journal == nil {
		return
	}
	copyFields := make(map[string]any, len(fields)+1)
	for key, value := range fields {
		copyFields[key] = value
	}
	copyFields["sourceType"] = "host"
	_ = h.journal.Append(diagnostics.Event{Level: level, Category: category, Event: event, Message: message, Context: copyFields})
}

// These routes are reached only after loopback/origin/bearer authentication.
func (h *Host) diagnosticsHTTP(w http.ResponseWriter, r *http.Request) {
	switch {
	case r.URL.Path == "/__kap/diagnostics/events" && r.Method == http.MethodPost:
		r.Body = http.MaxBytesReader(w, r.Body, 256<<10)
		var request struct {
			Events []diagnostics.Event `json:"events"`
		}
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		if decoder.Decode(&request) != nil || len(request.Events) > 20 {
			writeError(w, 400, Failure("INVALID_LOG_BATCH", "日志批次无效、超过20条或256 KiB"))
			return
		}
		var extra any
		if decoder.Decode(&extra) != io.EOF {
			writeError(w, 400, Failure("INVALID_LOG_BATCH", "日志请求只允许一个对象"))
			return
		}
		for _, event := range request.Events {
			if event.Context == nil {
				event.Context = map[string]any{}
			}
			event.Context["sourceType"] = "frontend"
			if err := h.journal.Append(event); err != nil {
				writeError(w, 500, Failure("LOG_WRITE_FAILED", "日志写入失败"))
				return
			}
		}
		writeJSON(w, 200, map[string]any{"accepted": len(request.Events)})
	case r.URL.Path == "/__kap/diagnostics" && r.Method == http.MethodGet:
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		events, err := h.journal.Tail(limit)
		if err != nil {
			writeError(w, 500, Failure("LOG_READ_FAILED", "日志读取失败"))
			return
		}
		files, err := h.journal.Files()
		if err != nil {
			writeError(w, 500, Failure("LOG_READ_FAILED", "日志文件信息读取失败"))
			return
		}
		writeJSON(w, 200, map[string]any{"directory": h.journal.Directory(), "files": files, "events": events})
	case r.URL.Path == "/__kap/diagnostics/export" && r.Method == http.MethodGet:
		content, err := h.journal.ExportZIP()
		if err != nil {
			writeError(w, 500, Failure("LOG_EXPORT_FAILED", "日志导出失败"))
			return
		}
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", `attachment; filename="KaPluginEditor-logs.zip"`)
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(content)
	default:
		writeError(w, 404, Failure("NOT_FOUND", "日志接口不存在或请求方法不支持"))
	}
}

// Only the minidump directory/exception header is read. User memory, model data,
// crash upload IDs and annotations are deliberately excluded from the journal.
func crashException(path string) string {
	file, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer file.Close()
	header := make([]byte, 32)
	if _, err = file.ReadAt(header, 0); err != nil || string(header[:4]) != "MDMP" {
		return ""
	}
	count, offset := binary.LittleEndian.Uint32(header[8:12]), binary.LittleEndian.Uint32(header[12:16])
	if count > 128 || offset > 64<<20 {
		return ""
	}
	directory := make([]byte, int(count)*12)
	if _, err = file.ReadAt(directory, int64(offset)); err != nil {
		return ""
	}
	for i := uint32(0); i < count; i++ {
		entry := directory[i*12 : (i+1)*12]
		if binary.LittleEndian.Uint32(entry[:4]) != 6 {
			continue
		}
		rva := binary.LittleEndian.Uint32(entry[8:12])
		if rva > 128<<20 {
			return ""
		}
		exception := make([]byte, 12)
		if _, err = file.ReadAt(exception, int64(rva)); err != nil {
			return ""
		}
		return fmt.Sprintf("0x%08X", binary.LittleEndian.Uint32(exception[8:12]))
	}
	return ""
}

func (h *Host) watchCrashReports(dataDir string) {
	folder := filepath.Join(dataDir, "profile", "EBWebView", "Crashpad", "reports")
	seen := map[string]time.Time{}
	scan := func(initial bool) {
		entries, err := os.ReadDir(folder)
		if err != nil {
			return
		}
		present := map[string]bool{}
		for _, entry := range entries {
			if entry.IsDir() || !strings.EqualFold(filepath.Ext(entry.Name()), ".dmp") {
				continue
			}
			info, err := entry.Info()
			if err != nil {
				continue
			}
			present[entry.Name()] = true
			if when, ok := seen[entry.Name()]; ok && when.Equal(info.ModTime()) {
				continue
			}
			seen[entry.Name()] = info.ModTime()
			// Startup reports provide context, but are not labelled as new crashes.
			if initial && time.Since(info.ModTime()) > 24*time.Hour {
				continue
			}
			code := crashException(filepath.Join(folder, entry.Name()))
			event, message := "crash_report_detected", "发现新的 WebView 崩溃报告"
			if initial {
				event, message = "existing_crash_report", "发现最近的 WebView 崩溃报告"
			}
			h.record("warn", "webview", event, message, map[string]any{"reportFile": entry.Name(), "reportTime": info.ModTime().UTC().Format(time.RFC3339Nano), "bytes": info.Size(), "errorCode": code})
		}
		for name := range seen {
			if !present[name] {
				delete(seen, name)
			}
		}
	}
	scan(true)
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-h.stop:
			return
		case <-ticker.C:
			scan(false)
		}
	}
}
