package localapi

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"encoding/json"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func diagRequest(h *Host, method, path, body string, authenticated bool) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, h.info.BaseURL+path, strings.NewReader(body))
	request.RemoteAddr = "127.0.0.1:12345"
	if authenticated {
		request.Header.Set("Authorization", "Bearer "+h.info.Token)
	}
	response := httptest.NewRecorder()
	h.ServeHTTP(response, request)
	return response
}
func TestDiagnosticsAuthenticatedMetadataAndExport(t *testing.T) {
	h := newTestHost(t)
	if response := diagRequest(h, "GET", "/__kap/diagnostics", "", false); response.Code != 401 {
		t.Fatal("unauthenticated logs exposed")
	}
	payload := `{"events":[{"timestamp":"untrusted","level":"error","category":"test","event":"failure","message":"request https://localhost/run?token=SHOULD-NOT-LEAK Bearer OTHER-SECRET","context":{"toolName":"kap_part_get","password":"PRIVATE","args":{"image":"MODEL-DATA"},"durationMs":25}}]}`
	if response := diagRequest(h, "POST", "/__kap/diagnostics/events", payload, true); response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	result := diagRequest(h, "GET", "/__kap/diagnostics?limit=100", "", true)
	if result.Code != 200 {
		t.Fatal(result.Body.String())
	}
	text := result.Body.String()
	for _, secret := range []string{"SHOULD-NOT-LEAK", "OTHER-SECRET", "PRIVATE", "MODEL-DATA", "untrusted"} {
		if strings.Contains(text, secret) {
			t.Fatalf("log leaked %s", secret)
		}
	}
	if !strings.Contains(text, "kap_part_get") || !strings.Contains(text, "durationMs") {
		t.Fatal("useful operation metadata missing")
	}
	output := diagRequest(h, "GET", "/__kap/diagnostics/export", "", true)
	if output.Code != 200 || output.Header().Get("Content-Type") != "application/zip" {
		t.Fatal("ZIP export failed")
	}
	archive, err := zip.NewReader(bytes.NewReader(output.Body.Bytes()), int64(output.Body.Len()))
	if err != nil || len(archive.File) == 0 {
		t.Fatal("invalid ZIP", err)
	}
	for _, file := range archive.File {
		if !strings.HasPrefix(file.Name, "app") || !strings.HasSuffix(file.Name, ".jsonl") {
			t.Fatal("non-log included", file.Name)
		}
	}
	oversized := `{"events":[` + strings.TrimSuffix(strings.Repeat(`{"level":"info","category":"test","event":"x"},`, 21), ",") + `]}`
	if response := diagRequest(h, "POST", "/__kap/diagnostics/events", oversized, true); response.Code != 400 {
		t.Fatal("oversized event batch accepted")
	}
}
func TestNativeDiagnosticToolsWorkWithoutFrontend(t *testing.T) {
	static, data := t.TempDir(), t.TempDir()
	catalog := `[{"name":"kap_diagnostics_read","inputSchema":{"type":"object","properties":{"limit":{"type":"integer","minimum":1,"maximum":300}},"additionalProperties":false}},{"name":"kap_diagnostics_export","inputSchema":{"type":"object","properties":{"outputPath":{"type":"string"},"overwrite":{"type":"boolean"}},"additionalProperties":false}}]`
	if err := os.WriteFile(filepath.Join(static, "tool-catalog.json"), []byte(catalog), 0600); err != nil {
		t.Fatal(err)
	}
	h, err := StartHost(static, data, "test")
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	h.bridge.Close()
	response := diagRequest(h, "POST", "/__kap/call", `{"name":"kap_diagnostics_read","arguments":{"limit":2}}`, true)
	if response.Code != 200 || strings.Contains(response.Body.String(), `"error"`) || !strings.Contains(response.Body.String(), "started") {
		t.Fatal(response.Body.String())
	}
	target := filepath.Join(t.TempDir(), "logs.zip")
	body, _ := json.Marshal(map[string]any{"name": "kap_diagnostics_export", "arguments": map[string]any{"outputPath": target}})
	response = diagRequest(h, "POST", "/__kap/call", string(body), true)
	if response.Code != 200 || strings.Contains(response.Body.String(), `"error"`) {
		t.Fatal(response.Body.String())
	}
	file, err := os.Open(target)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	signature := make([]byte, 2)
	_, _ = io.ReadFull(file, signature)
	if string(signature) != "PK" {
		t.Fatal("native log archive missing")
	}
	response = diagRequest(h, "POST", "/__kap/call", string(body), true)
	if !strings.Contains(response.Body.String(), `"error"`) {
		t.Fatal("overwrote existing log bundle without consent")
	}
}
func TestCrashHeaderReaderNeverReturnsDumpContent(t *testing.T) {
	file := filepath.Join(t.TempDir(), "sample.dmp")
	data := make([]byte, 128)
	copy(data, "MDMP")
	binary.LittleEndian.PutUint32(data[8:], 1)
	binary.LittleEndian.PutUint32(data[12:], 32)
	binary.LittleEndian.PutUint32(data[32:], 6)
	binary.LittleEndian.PutUint32(data[36:], 40)
	binary.LittleEndian.PutUint32(data[40:], 44)
	binary.LittleEndian.PutUint32(data[52:], 0xc0000005)
	copy(data[70:], "private captured memory")
	if err := os.WriteFile(file, data, 0600); err != nil {
		t.Fatal(err)
	}
	if result := crashException(file); result != "0xC0000005" {
		t.Fatal(result)
	}
	binary.LittleEndian.PutUint32(data[12:], 0xffffffff)
	_ = os.WriteFile(file, data, 0600)
	if crashException(file) != "" {
		t.Fatal("invalid dump accepted")
	}
}
