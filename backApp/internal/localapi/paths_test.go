package localapi

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"kaplugineditor/internal/filestore"
)

func callPaths(t *testing.T, h *Host, body string, auth bool) (int, pathView) {
	t.Helper()
	verb := "GET"
	if body != "" {
		verb = "PUT"
	}
	req, err := http.NewRequest(verb, h.info.BaseURL+"/__kap/paths", strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if auth {
		req.Header.Set("Authorization", "Bearer "+h.info.Token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var value pathView
	if res.StatusCode == 200 {
		if err = json.NewDecoder(res.Body).Decode(&value); err != nil {
			t.Fatal(err)
		}
	} else {
		_, _ = io.Copy(io.Discard, res.Body)
	}
	return res.StatusCode, value
}

// Windows runners may expose TEMP via an 8.3 alias. Continue submitting
// the raw alias, but compare write destinations to their actual long names.
func resolvedTestDir(t *testing.T, dir string) string {
	t.Helper()
	resolved, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	return resolved
}

func TestPathUpdatesRouteRealOutputAndPreserveExplicitDestinations(t *testing.T) {
	h := newTestHost(t)
	if status, _ := callPaths(t, h, "", false); status != 401 {
		t.Fatal("paths missing authentication")
	}
	_, original := callPaths(t, h, "", true)
	if original.Effective.Export != h.Info().ExportDir || original.Revision != 0 {
		t.Fatal("unexpected defaults")
	}
	base := t.TempDir()
	location := func(name string) string { return filepath.Join(base, name) }
	p := filestore.Paths{Executable: original.Defaults.Executable, Export: location("默认"), Project: location("工程"), Import: base, Production: location("生产"), Drawing: location("平面"), Document: location("清单"), Image: location("效果图"), Video: location("视频"), Model: location("模型"), Logs: location("诊断"), Profile: location("Web 数据")}
	body, _ := json.Marshal(map[string]any{"revision": 0, "overrides": p})
	status, value := callPaths(t, h, string(body), true)
	if status != 200 {
		t.Fatalf("changing paths returned HTTP %d", status)
	}
	// Import and executable paths are read-only and preserve their spelling.
	for _, dir := range []*string{&p.Export, &p.Project, &p.Production, &p.Drawing, &p.Document, &p.Image, &p.Video, &p.Model, &p.Logs, &p.Profile} {
		*dir = resolvedTestDir(t, *dir)
	}
	if value.Overrides != p || value.ActiveProfile != original.ActiveProfile || value.Effective.Profile != p.Profile || value.Revision != 1 {
		t.Fatal("changing paths failed", status, value)
	}
	if status, _ := callPaths(t, h, string(body), true); status == 200 {
		t.Fatal("stale revision accepted")
	}
	if h.Info().LogDir != p.Logs || h.Info().ExportDir != p.Export {
		t.Fatal("metadata not refreshed")
	}
	h.record("info", "test", "after", "changed log directory", nil)
	if _, err := os.Stat(filepath.Join(p.Logs, "app.jsonl")); err != nil {
		t.Fatal(err)
	}
	for name, dir := range map[string]string{"a.kaproj": p.Project, "a.json": p.Project, "a.zip": p.Project, "a-production.zip": p.Production, "a.AI": p.Drawing, "a.cdr": p.Drawing, "a.svg": p.Drawing, "a.dxf": p.Drawing, "a.pdf": p.Document, "a.html": p.Document, "a.csv": p.Document, "a.JPG": p.Image, "a.webp": p.Image, "a.png": p.Image, "a.mp4": p.Video, "a.glb": p.Model, "KaPluginEditor-logs.zip": p.Export} {
		saved, err := h.files.Export(bytes.NewBufferString("test"), name, "", false)
		if err != nil || filepath.Dir(saved.Path) != dir || h.OutputDirectory(name) != dir {
			t.Fatalf("wrong directory for %s: %s %v", name, saved.Path, err)
		}
	}
	explicit := location("chosen.png")
	archive, e := h.files.ExportProject(bytes.NewBufferString("zip"), "house-production.zip", "", false)
	if e != nil || filepath.Dir(archive.Path) != p.Project {
		t.Fatal("project name matched the production suffix", e)
	}
	saved, err := h.files.Export(bytes.NewBufferString("abc"), "x.png", explicit, false)
	if err != nil || saved.Path != filepath.Join(resolvedTestDir(t, base), "chosen.png") {
		t.Fatal("manual selection ignored", err)
	}
	if _, err = h.files.Export(bytes.NewBufferString("new"), "x.png", explicit, false); err == nil {
		t.Fatal("overwrote explicit path")
	}
	for _, bad := range []filestore.Paths{{Export: "relative"}, {Logs: filestore.ProtectedReference}, {Image: h.paths.static}, {Profile: location("chosen.png")}, {Executable: explicit}, {Import: location("missing")}, {Workspace: filestore.ProtectedReference}, {Drawing: "//server/share/folder"}} {
		if err = h.changePaths(bad, 1); err == nil {
			t.Fatal("unsafe path accepted", bad)
		}
		if h.paths.view().Overrides != p {
			t.Fatal("failed validation replaced settings")
		}
	}
	if status, _ := callPaths(t, h, `{"revision":1,"overrides":{"unknown":"x"}}`, true); status != 400 {
		t.Fatal("unknown field accepted")
	}
	if err = h.changePaths(filestore.Paths{}, 1); err != nil {
		t.Fatal(err)
	}
	if h.OutputDirectory("a.png") != original.Effective.Export {
		t.Fatal("reset did not restore defaults")
	}
}

func TestWorkspaceRelocationRestartAndOfflineRecovery(t *testing.T) {
	h := newTestHost(t)
	static, root := h.paths.static, h.paths.dir
	restart := func() {
		h.Close()
		next, err := StartHost(static, root, "serve")
		if err != nil {
			t.Fatal(err)
		}
		h = next
		t.Cleanup(next.Close)
	}
	set := func(text string) {
		if err := h.recovery.Save(recoveryEnvelope{Snapshot: json.RawMessage(text)}); err != nil {
			t.Fatal(err)
		}
	}
	expect := func(text string) {
		got, err := h.recovery.Load()
		if err != nil || string(got.Snapshot) != text {
			t.Fatalf("got %q %v want %s", string(got.Snapshot), err, text)
		}
	}
	if _, err := h.recovery.db.Exec("INSERT INTO panel_layout VALUES('tools',50,60,700,450)"); err != nil {
		t.Fatal(err)
	}
	set(`{"state":"first"}`)
	target := t.TempDir()
	priorFile := filepath.Join(target, databaseName)
	if err := os.WriteFile(priorFile, []byte("other user"), 0600); err != nil {
		t.Fatal(err)
	}
	p := filestore.Paths{Workspace: target, Import: t.TempDir(), Image: t.TempDir(), Profile: t.TempDir()}
	if err := h.changePaths(p, 0); err != nil {
		t.Fatal(err)
	}
	p.Workspace = resolvedTestDir(t, p.Workspace)
	p.Profile = resolvedTestDir(t, p.Profile)
	p.Image = resolvedTestDir(t, p.Image)
	expect(`{"state":"first"}`)
	contents, err := os.ReadFile(priorFile)
	if err != nil || string(contents) != "other user" {
		t.Fatal("destination overwritten")
	}
	set(`{"state":"second"}`)
	restart()
	expect(`{"state":"second"}`)
	if h.ProfileDirectory() != p.Profile || h.paths.view().Overrides != p {
		t.Fatal("persistence failed")
	}
	layouts, err := h.recovery.layouts()
	if err != nil || len(layouts) != 1 || layouts[0].X != 50 {
		t.Fatal("layout lost", err)
	}
	dbpath := h.paths.view().Database
	h.Close()
	if err = os.Rename(dbpath, dbpath+".offline"); err != nil {
		t.Fatal(err)
	}
	restart()
	if v := h.paths.view(); !v.Offline || v.Warning == "" || v.Database == dbpath {
		t.Fatal("missing disk silently ignored")
	}
	set(`{"state":"offline"}`)
	h.Close()
	if err = os.Rename(dbpath+".offline", dbpath); err != nil {
		t.Fatal(err)
	}
	restart()
	expect(`{"state":"second"}`)
	if err = os.Remove(p.Import); err != nil {
		t.Fatal(err)
	}
	restart()
	if v := h.paths.view(); v.Warning == "" || v.Effective.Image != p.Image || v.Overrides.Import != p.Import || v.Effective.Import != "" {
		t.Fatal("unrelated paths lost", v)
	}
	if err = h.changePaths(filestore.Paths{}, 1); err != nil {
		t.Fatal(err)
	}
	restart()
	expect(`{"state":"second"}`)
	if filepath.Dir(h.paths.view().Database) != root {
		t.Fatal("reset destination incorrect")
	}
	if _, err = os.Stat(dbpath); err != nil {
		t.Fatal("old workspace deleted")
	}
}

func TestPathUpdateDuringActivity(t *testing.T) {
	h := newTestHost(t)
	var wg sync.WaitGroup
	for n := 0; n < 3; n++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 12; i++ {
				_ = h.Info()
				_ = h.paths.view()
				h.record("info", "test", "read", "test log", nil)
				h.workspaceMu.RLock()
				_, err := h.recovery.Load()
				h.workspaceMu.RUnlock()
				if err != nil {
					t.Error(err)
					return
				}
			}
		}()
	}
	for i := 0; i < 3; i++ {
		if err := h.changePaths(filestore.Paths{Workspace: t.TempDir(), Logs: t.TempDir()}, int64(i)); err != nil {
			t.Error(err)
		}
	}
	wg.Wait()
}
