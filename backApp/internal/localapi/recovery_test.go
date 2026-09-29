package localapi

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func TestRecoveryHTTPAtomicRoundtripAndMalformed(t *testing.T) {
	h := newTestHost(t)
	request := func(method, body string, token bool, origin string) (int, []byte) {
		t.Helper()
		req, _ := http.NewRequest(method, h.info.BaseURL+"/__kap/recovery", bytes.NewBufferString(body))
		if token {
			req.Header.Set("Authorization", "Bearer "+h.info.Token)
		}
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		data, _ := io.ReadAll(res.Body)
		return res.StatusCode, data
	}
	code, _ := request("GET", "", false, "")
	if code != 401 {
		t.Fatalf("missing authentication: %d", code)
	}
	code, _ = request("PUT", `{"snapshot":{}}`, true, "https://untrusted.invalid")
	if code != 403 {
		t.Fatalf("cross origin accepted: %d", code)
	}
	code, data := request("GET", "", true, "")
	if code != 200 || !bytes.Contains(data, []byte(`"snapshot":null`)) {
		t.Fatalf("missing recovery: %d %s", code, data)
	}
	value := `{"snapshot":{"workspace":{"projects":[{"id":"saved-one"}]},"filePaths":{"saved-one":"C:\\Designs\\saved.kaproj"}}}`
	code, data = request("PUT", value, true, h.info.BaseURL)
	if code != 200 {
		t.Fatalf("save: %d %s", code, data)
	}
	code, original := request("GET", "", true, h.info.BaseURL)
	if code != 200 {
		t.Fatal(code)
	}
	var got, want any
	_ = json.Unmarshal(original, &got)
	_ = json.Unmarshal([]byte(value), &want)
	encodedGot, _ := json.Marshal(got)
	encodedWant, _ := json.Marshal(want)
	if !bytes.Equal(encodedGot, encodedWant) {
		t.Fatalf("roundtrip mismatch: %s", original)
	}
	for _, invalid := range []string{`{"snapshot":`, `{"snapshot":{}} trailing`, `{"snapshot":{},"unknown":true}`, `{}`, `{"snapshot":"not-object"}`} {
		code, _ = request("PUT", invalid, true, "")
		if code != 400 {
			t.Errorf("malformed accepted %q: %d", invalid, code)
		}
		_, after := request("GET", "", true, "")
		if !bytes.Equal(after, original) {
			t.Fatal("malformed JSON overwrote the previous snapshot")
		}
	}
	code, data = request("PUT", `{"snapshot":{"workspace":{"projects":[]},"filePaths":{}}}`, true, "")
	if code != 200 {
		t.Fatalf("replacement: %d %s", code, data)
	}
	code, data = request("PUT", `{"snapshot":null}`, true, "")
	if code != 200 {
		t.Fatalf("clear: %d %s", code, data)
	}
	_, data = request("GET", "", true, "")
	if !bytes.Contains(data, []byte(`"snapshot":null`)) {
		t.Fatal("clear did not persist")
	}
}
func TestRecoveryPersistsAcrossHostPortChanges(t *testing.T) {
	directory := t.TempDir()
	first, err := newRecoveryStore(directory)
	if err != nil {
		t.Fatal(err)
	}
	if err = first.Save(recoveryEnvelope{Snapshot: json.RawMessage(`{"workspace":{"projects":[{"id":"persistent"}]}}`)}); err != nil {
		t.Fatal(err)
	}
	first.Close()
	second, err := newRecoveryStore(directory)
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()
	saved, err := second.Load()
	if err != nil || !bytes.Contains(saved.Snapshot, []byte("persistent")) {
		t.Fatalf("not recovered: %s %v", saved.Snapshot, err)
	}
	if _, err = os.Stat(filepath.Join(directory, "recovery.json")); err != nil {
		t.Fatal(err)
	}
	if _, err = newRecoveryStore(`D:\XListCom\EditorMOX\Ht\must-not-create`); err == nil {
		t.Fatal("protected recovery directory accepted")
	}
}
