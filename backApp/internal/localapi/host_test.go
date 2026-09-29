package localapi

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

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
