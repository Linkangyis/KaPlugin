package localapi

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func TestLegacyWorkspaceMigrationAndChunkRollback(t *testing.T) {
	directory := filepath.Join(t.TempDir(), "设计 # 1")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(directory, "recovery.json")
	legacy := []byte(`{"snapshot":{"workspace":{"projects":[{"id":"legacy"}]}}}`)
	if err := os.WriteFile(file, legacy, 0600); err != nil {
		t.Fatal(err)
	}
	store, err := newRecoveryStore(directory)
	if err != nil {
		t.Fatal(err)
	}
	first, err := store.Load()
	if err != nil || !bytes.Contains(first.Snapshot, []byte("legacy")) {
		t.Fatal("migration failed", err)
	}
	large := append([]byte(`{"workspace":{"name":"`), bytes.Repeat([]byte("层级一"), chunkSize/3)...)
	large = append(large, []byte(`"}}`)...)
	if err = store.Save(recoveryEnvelope{Snapshot: large}); err != nil {
		t.Fatal(err)
	}
	store.Close()
	store, err = newRecoveryStore(directory)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	got, err := store.Load()
	if err != nil || !bytes.Equal(got.Snapshot, large) {
		t.Fatal("multi-block restore failed", err)
	}
	saved, err := os.ReadFile(file)
	if err != nil || !bytes.Equal(saved, legacy) {
		t.Fatal("legacy source modified")
	}
	if _, err = store.db.Exec("CREATE TRIGGER fail_write BEFORE INSERT ON recovery_chunks BEGIN SELECT RAISE(ABORT,'disk test'); END"); err != nil {
		t.Fatal(err)
	}
	if err = store.Save(recoveryEnvelope{Snapshot: large}); err != nil {
		t.Fatal("unchanged state was rewritten", err)
	}
	if err = store.Save(recoveryEnvelope{Snapshot: json.RawMessage("null")}); err == nil {
		t.Fatal("failed commit reported success")
	}
	got, err = store.Load()
	if err != nil || !bytes.Equal(got.Snapshot, large) {
		t.Fatal("old snapshot lost on rollback")
	}
	if _, err = store.db.Exec("DROP TRIGGER fail_write"); err != nil {
		t.Fatal(err)
	}
	if err = store.Save(recoveryEnvelope{Snapshot: json.RawMessage("null")}); err != nil {
		t.Fatal(err)
	}
	got, err = store.Load()
	if err != nil || string(got.Snapshot) != "null" {
		t.Fatal("cleared record reimported")
	}
}

func TestDamagedWorkspaceDoesNotReimportLegacyOrReturnPartialData(t *testing.T) {
	directory := t.TempDir()
	store, err := newRecoveryStore(directory)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if err = store.Save(recoveryEnvelope{Snapshot: json.RawMessage(`{"project":"new"}`)}); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(directory, "recovery.json"), []byte(`{"snapshot":{"project":"old"}}`), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = store.db.Exec("UPDATE recovery SET digest=zeroblob(32)"); err != nil {
		t.Fatal(err)
	}
	invalid, err := store.Load()
	if err == nil || string(invalid.Snapshot) != "null" {
		t.Fatal("corrupt record silently recovered")
	}
	if _, err = store.db.Exec("DELETE FROM recovery_chunks"); err != nil {
		t.Fatal(err)
	}
	if _, err = store.Load(); err == nil {
		t.Fatal("missing chunks not detected")
	}
}

func TestPanelBoundsPrivateAndValidated(t *testing.T) {
	h := newTestHost(t)
	request := func(body string, auth bool) int {
		req, _ := http.NewRequest("PUT", h.info.BaseURL+"/__kap/windows", bytes.NewBufferString(body))
		if auth {
			req.Header.Set("Authorization", "Bearer "+h.info.Token)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		return res.StatusCode
	}
	valid := `{"kind":"tools","x":-950,"y":80,"width":720,"height":540}`
	if request(valid, false) != 401 || request(valid, true) != 200 || request(`{"kind":"unknown","width":630,"height":512}`, true) != 400 || request(`{"kind":"tools","width":0,"height":0}`, true) != 400 {
		t.Fatal("invalid layout API response")
	}
	items, err := h.recovery.layouts()
	if err != nil || len(items) != 1 || items[0].X != -950 || items[0].Width != 720 {
		t.Fatal("invalid stored bounds", err)
	}
}
