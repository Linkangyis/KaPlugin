package localapi

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"kaplugineditor/internal/filestore"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type unreadExportBody struct{ read bool }

func (body *unreadExportBody) Read(p []byte) (int, error) {
	body.read = true
	return 0, io.EOF
}
func (*unreadExportBody) Close() error { return nil }

func TestExportAdvertisesLimitAndRejectsOversizeBeforeReading(t *testing.T) {
	h := newTestHost(t)
	request := httptest.NewRequest("GET", h.info.BaseURL+"/__kap/bootstrap.js", nil)
	request.RemoteAddr = "127.0.0.1:12345"
	request.Header.Set("Referer", h.info.BaseURL+"/index.html")
	response := httptest.NewRecorder()
	h.ServeHTTP(response, request)
	if response.Code != 200 || !strings.Contains(response.Body.String(), `"maxExportBytes":2147483648`) {
		t.Fatalf("bootstrap must advertise actual export limit: status %d", response.Code)
	}
	output := filepath.Join(t.TempDir(), "production.zip")
	if err := os.WriteFile(output, []byte("existing-output"), 0600); err != nil {
		t.Fatal(err)
	}
	body := &unreadExportBody{}
	request = httptest.NewRequest("POST", h.info.BaseURL+"/__kap/files/export?filename=production.zip&overwrite=true&outputPath="+url.QueryEscape(output), body)
	request.RemoteAddr = "127.0.0.1:12345"
	request.Header.Set("Authorization", "Bearer "+h.info.Token)
	request.ContentLength = filestore.MaxExportBytes + 1
	response = httptest.NewRecorder()
	h.ServeHTTP(response, request)
	if response.Code != http.StatusRequestEntityTooLarge || !strings.Contains(response.Body.String(), `"code":"FILE_TOO_LARGE"`) || body.read {
		t.Fatalf("oversized known body was not rejected before reading: status %d, read=%t", response.Code, body.read)
	}
	value, err := os.ReadFile(output)
	if err != nil || string(value) != "existing-output" {
		t.Fatalf("rejected request changed existing file: %q %v", value, err)
	}
	entries, err := os.ReadDir(filepath.Dir(output))
	if err != nil || len(entries) != 1 {
		t.Fatalf("rejected request left a temporary output: %+v %v", entries, err)
	}
}

type generatedExportBytes struct{}

func (generatedExportBytes) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = 0x5a
	}
	return len(p), nil
}

func TestHTTPLargeChunkedProductionExport(t *testing.T) {
	h := newTestHost(t)
	const size int64 = 280 << 20
	// Unknown Content-Length exercises the streaming guard as well as the file
	// store. A generated stream keeps test memory proportional to copy buffers.
	request, err := http.NewRequest("POST", h.info.BaseURL+"/__kap/files/export?filename=production.zip", io.LimitReader(generatedExportBytes{}, size))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Authorization", "Bearer "+h.info.Token)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var saved filestore.Export
	if err := json.NewDecoder(response.Body).Decode(&saved); err != nil || response.StatusCode != 200 || saved.Size != size {
		t.Fatalf("large streamed HTTP export: status=%d result=%+v error=%v", response.StatusCode, saved, err)
	}
	info, err := os.Stat(saved.Path)
	if err != nil || info.Size() != size {
		t.Fatalf("large HTTP export is incomplete: %+v %v", info, err)
	}
	badRequest, _ := http.NewRequest("POST", h.info.BaseURL+"/__kap/files/export?filename=production.zip&outputPath="+url.QueryEscape(`D:\XListCom\EditorMOX\Ht\production.zip`), strings.NewReader("must-not-write"))
	badRequest.Header.Set("Authorization", "Bearer "+h.info.Token)
	badResponse, err := http.DefaultClient.Do(badRequest)
	if err != nil {
		t.Fatal(err)
	}
	defer badResponse.Body.Close()
	var failure CallResult
	if err := json.NewDecoder(badResponse.Body).Decode(&failure); err != nil || badResponse.StatusCode != 400 || failure.Error == nil || failure.Error.Code != "READ_ONLY_REFERENCE" {
		t.Fatalf("large export support bypassed protected path validation: %+v %v", failure, err)
	}
}

const testCatalog = `[{"name":"kap_test","description":"test","inputSchema":{"type":"object","properties":{"value":{"type":"number"}},"required":["value"],"additionalProperties":false}}]`

func newTestHost(t *testing.T) *Host {
	t.Helper()
	static := t.TempDir()
	_ = os.WriteFile(filepath.Join(static, "tool-catalog.json"), []byte(testCatalog), 0600)
	_ = os.WriteFile(filepath.Join(static, "index.html"), []byte("<!doctype html><title>test</title>"), 0600)
	h, err := StartHost(static, t.TempDir(), "serve")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(h.Close)
	return h
}
func TestHTTPAuthenticationAndStaticBoundary(t *testing.T) {
	h := newTestHost(t)
	for _, item := range []struct {
		path, token, origin, referer, host, site string
		want                                     int
	}{
		{path: "/__kap/status", want: 401},
		{path: "/__kap/control-poll", want: 401},
		{path: "/__kap/control-poll?sessionId=unknown-session", token: h.info.Token, want: 409},
		{path: "/__kap/control-poll", token: h.info.Token, origin: "https://evil.example", want: 403},
		{path: "/__kap/status", token: h.info.Token, want: 200},
		{path: "/__kap/status", token: h.info.Token, origin: "https://evil.example", want: 403},
		{path: "/__kap/status", token: h.info.Token, site: "cross-site", want: 403},
		{path: "/__kap/status", token: h.info.Token, host: "evil.example", want: 403},
		{path: "/__kap/bootstrap.js", want: 403},
		{path: "/__kap/bootstrap.js", referer: h.info.BaseURL + "/index.html", want: 200},
		{path: "/", want: 200},
		{path: "/index.html", want: 301},
		{path: "/%2e%2e/session.json", want: 404},
		{path: "/.secret", want: 404},
	} {
		t.Run(item.path+item.origin+item.host+item.site+item.token, func(t *testing.T) {
			req, _ := http.NewRequest("GET", h.info.BaseURL+item.path, nil)
			if item.token != "" {
				req.Header.Set("Authorization", "Bearer "+item.token)
			}
			if item.origin != "" {
				req.Header.Set("Origin", item.origin)
			}
			if item.referer != "" {
				req.Header.Set("Referer", item.referer)
			}
			if item.host != "" {
				req.Host = item.host
			}
			if item.site != "" {
				req.Header.Set("Sec-Fetch-Site", item.site)
			}
			client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
			response, err := client.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			if response.StatusCode != item.want {
				body, _ := io.ReadAll(response.Body)
				t.Fatalf("got %d want %d: %s", response.StatusCode, item.want, body)
			}
		})
	}
}
func TestHTTPBridgeRoundtripAndFileStream(t *testing.T) {
	h := newTestHost(t)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	var result CallResult
	if err := RequestJSON(ctx, h.info, "POST", "/__kap/call", map[string]any{"name": "kap_test", "arguments": map[string]any{"value": 4}}, &result); err != nil || result.Error == nil || result.Error.Code != "EDITOR_OFFLINE" {
		t.Fatalf("offline: %+v %v", result, err)
	}
	if err := RequestJSON(ctx, h.info, "POST", "/__kap/connect", map[string]any{"sessionId": "http-test-session"}, nil); err != nil {
		t.Fatal(err)
	}
	completed := make(chan error, 1)
	go func() {
		result = CallResult{}
		completed <- RequestJSON(ctx, h.info, "POST", "/__kap/call", map[string]any{"name": "kap_test", "arguments": map[string]any{"value": 4}}, &result)
	}()
	var poll struct {
		Command *Command `json:"command"`
	}
	if err := RequestJSON(ctx, h.info, "GET", "/__kap/poll?sessionId=http-test-session", nil, &poll); err != nil || poll.Command == nil {
		t.Fatalf("poll: %+v %v", poll, err)
	}
	if err := RequestJSON(ctx, h.info, "POST", "/__kap/result", map[string]any{"sessionId": "http-test-session", "id": poll.Command.ID, "result": map[string]any{"answer": 8}}, nil); err != nil {
		t.Fatal(err)
	}
	if err := <-completed; err != nil || !bytes.Contains(result.Result, []byte(`"answer":8`)) {
		t.Fatalf("result %+v %v", result, err)
	}
	input := filepath.Join(t.TempDir(), "drawing.svg")
	_ = os.WriteFile(input, []byte("<svg/>"), 0600)
	var ticket struct {
		URL  string `json:"url"`
		Size int64  `json:"size"`
	}
	if err := RequestJSON(ctx, h.info, "POST", "/__kap/files/import", map[string]any{"path": input}, &ticket); err != nil || ticket.Size != 6 {
		t.Fatal(err)
	}
	request, _ := http.NewRequest("GET", ticket.URL, nil)
	request.Header.Set("Authorization", "Bearer "+h.info.Token)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if string(data) != "<svg/>" {
		t.Fatal("binary input changed")
	}
	request, _ = http.NewRequest("POST", h.info.BaseURL+"/__kap/files/export?filename=out.svg", strings.NewReader("<svg>export</svg>"))
	request.Header.Set("Authorization", "Bearer "+h.info.Token)
	response, err = http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var saved struct {
		Path string `json:"path"`
		Size int64  `json:"size"`
	}
	if err = json.NewDecoder(response.Body).Decode(&saved); err != nil {
		t.Fatal(err)
	}
	data, err = os.ReadFile(saved.Path)
	if err != nil || string(data) != "<svg>export</svg>" {
		t.Fatalf("export: %s %v", data, err)
	}
}
func TestDiscoveryRejectsRemoteAndStaleInstance(t *testing.T) {
	dir := t.TempDir()
	h := newTestHost(t)
	if err := WriteDiscovery(dir, h.info); err != nil {
		t.Fatal(err)
	}
	if _, ok := Discover(context.Background(), dir); !ok {
		t.Fatal("valid host not discovered")
	}
	wrong := h.info
	wrong.InstanceID = randomID()
	RemoveDiscovery(dir, wrong)
	if _, err := os.Stat(discoveryPath(dir)); err != nil {
		t.Fatal("wrong instance removed discovery")
	}
	wrong.BaseURL = "http://example.com:80"
	if err := WriteDiscovery(dir, wrong); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadDiscovery(dir); err == nil {
		t.Fatal("remote discovery accepted")
	}
}
