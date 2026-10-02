package diagnostics

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"
)

func newTestStore(t *testing.T) *Store {
	t.Helper()
	store, err := New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return store
}

func TestAppendSanitizesMetadataAndUTC(t *testing.T) {
	store := newTestStore(t)
	event := Event{Timestamp: "2001-01-01", Level: "WARNING", Category: "编辑器", Event: "导出失败", Message: "图片导出失败 https://user:private@example.invalid/export?token=private#session\nAuthorization: Bearer supersecret\nCookie: a=private; b=supersecret\npassword=private data:image/png;base64,cHJpdmF0ZQ==", Context: map[string]any{
		"projectId": "project-123", "revision": 12, "partCount": 496, "stack": "render at https://example.invalid/app.js?token=private\nnext frame", "outputPath": `D:\玩具\效果.png`,
		"token": "private", "access_token": "private", "password": "private", "authorization": "private", "cookie": "private", "license": "private", "base64": "private", "project": map[string]any{"outline": "private"}, "args": "private", "requestBody": "private", "dataUrl": "private", "image": "private", "nested": map[string]any{"a": "private"}, "array": []int{1, 2}, "nonfinite": math.NaN(), "objectString": `{"outline":[[1,2]],"secret":"private"}`,
	}}
	if err := store.Append(event); err != nil {
		t.Fatal(err)
	}
	events, err := store.Tail(10)
	if err != nil || len(events) != 1 {
		t.Fatalf("tail: %v %#v", err, events)
	}
	got := events[0]
	if got.Level != "warn" || got.Category != "编辑器" || got.Event != "导出失败" {
		t.Fatalf("event metadata lost: %#v", got)
	}
	timestamp, err := time.Parse(time.RFC3339Nano, got.Timestamp)
	if err != nil || time.Since(timestamp) > time.Minute || !strings.HasSuffix(got.Timestamp, "Z") {
		t.Fatalf("not server UTC: %s %v", got.Timestamp, err)
	}
	raw, err := os.ReadFile(filepath.Join(store.Directory(), "app.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	for _, secret := range []string{"private", "supersecret", "cHJpdmF0ZQ==", "\"outline\""} {
		if bytes.Contains(raw, []byte(secret)) {
			t.Fatalf("secret %q leaked: %s", secret, raw)
		}
	}
	if got.Context["projectId"] != "project-123" || got.Context["partCount"] != float64(496) || got.Context["outputPath"] != `D:\玩具\效果.png` {
		t.Fatalf("useful metadata lost: %#v", got.Context)
	}
	for _, key := range []string{"token", "access_token", "password", "authorization", "cookie", "license", "base64", "project", "args", "requestBody", "dataUrl", "image", "nested", "array", "nonfinite"} {
		if _, exists := got.Context[key]; exists {
			t.Errorf("unsafe field retained: %s", key)
		}
	}
}

func TestRecordsBoundedValidUTF8AndDefaults(t *testing.T) {
	store := newTestStore(t)
	context := map[string]any{}
	for i := 0; i < 100; i++ {
		context[fmt.Sprintf("field%d", i)] = strings.Repeat("木板纹理<>&\n", 500)
	}
	if err := store.Append(Event{Category: strings.Repeat("类别", 100), Event: strings.Repeat("事件", 100), Message: strings.Repeat("中文<>&错误", 2000), Context: context}); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(store.Directory(), "app.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	if len(raw) > maxRecordBytes || !utf8.Valid(raw) || raw[len(raw)-1] != '\n' {
		t.Fatalf("invalid record length/UTF8: %d", len(raw))
	}
	var event Event
	if err = json.Unmarshal(raw, &event); err != nil {
		t.Fatal(err)
	}
	if event.Level != "info" {
		t.Fatalf("default level: %s", event.Level)
	}
	if !strings.Contains(event.Message, "record truncated") {
		t.Fatalf("missing truncation marker: %s", event.Message)
	}
}

func TestRotationTailAndOwnedFilesOnly(t *testing.T) {
	store := newTestStore(t)
	store.fileBytes = 700
	for _, name := range []string{"recovery.json", "profile.json", "crash.dmp", "app.99.jsonl", "readme.txt"} {
		if err := os.WriteFile(filepath.Join(store.Directory(), name), []byte("PRIVATE DO NOT EXPORT"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 120; i++ {
		if err := store.Append(Event{Event: "rotation", Message: strings.Repeat("片", 20), Context: map[string]any{"index": i}}); err != nil {
			t.Fatal(err)
		}
	}
	files, err := store.Files()
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 5 {
		t.Fatalf("expected five retained logs: %#v", files)
	}
	for _, file := range files {
		if file.Bytes > store.fileBytes {
			t.Fatalf("rotation exceeded bound: %#v", file)
		}
		if _, err = time.Parse(time.RFC3339Nano, file.Modified); err != nil {
			t.Fatal(err)
		}
	}
	tail, err := store.Tail(3)
	if err != nil {
		t.Fatal(err)
	}
	if len(tail) != 3 {
		t.Fatal(len(tail))
	}
	for i, event := range tail {
		if event.Context["index"] != float64(117+i) {
			t.Fatalf("tail order: %#v", tail)
		}
	}
	archive, err := store.ExportZIP()
	if err != nil {
		t.Fatal(err)
	}
	reader, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		t.Fatal(err)
	}
	if len(reader.File) != 5 {
		t.Fatalf("wrong ZIP file count: %d", len(reader.File))
	}
	for _, file := range reader.File {
		allowed := false
		for i := 0; i <= rotations; i++ {
			if file.Name == logName(i) {
				allowed = true
			}
		}
		if !allowed {
			t.Fatalf("unowned file exported: %s", file.Name)
		}
		input, _ := file.Open()
		content, err := io.ReadAll(input)
		input.Close()
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(content, []byte("PRIVATE")) {
			t.Fatalf("private data exported: %s", file.Name)
		}
	}
	for _, name := range []string{"recovery.json", "profile.json", "crash.dmp", "app.99.jsonl", "readme.txt"} {
		content, err := os.ReadFile(filepath.Join(store.Directory(), name))
		if err != nil || string(content) != "PRIVATE DO NOT EXPORT" {
			t.Fatalf("unowned file altered: %s %v", name, err)
		}
	}
}

func TestConcurrentAppendTailExport(t *testing.T) {
	store := newTestStore(t)
	var group sync.WaitGroup
	errors := make(chan error, 32)
	for worker := 0; worker < 12; worker++ {
		group.Add(1)
		go func(worker int) {
			defer group.Done()
			for i := 0; i < 100; i++ {
				if err := store.Append(Event{Category: "mcp", Event: "completed", Context: map[string]any{"worker": worker, "index": i}}); err != nil {
					errors <- err
					return
				}
				if i%25 == 0 {
					if _, err := store.Tail(3); err != nil {
						errors <- err
						return
					}
					if _, err := store.ExportZIP(); err != nil {
						errors <- err
						return
					}
				}
			}
		}(worker)
	}
	group.Wait()
	close(errors)
	for err := range errors {
		t.Fatal(err)
	}
	events, err := store.Tail(2000)
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 1000 {
		t.Fatalf("tail max not enforced: %d", len(events))
	}
	for i := 1; i < len(events); i++ {
		a, _ := time.Parse(time.RFC3339Nano, events[i-1].Timestamp)
		b, _ := time.Parse(time.RFC3339Nano, events[i].Timestamp)
		if b.Before(a) {
			t.Fatal("timestamps not in append order")
		}
	}
	raw, err := os.ReadFile(filepath.Join(store.Directory(), "app.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Count(raw, []byte{'\n'}) != 1200 {
		t.Fatalf("lost/interleaved appends: %d", bytes.Count(raw, []byte{'\n'}))
	}
}

func TestExplicitReadAndWriteErrorsAndNoUnsafeFileTargets(t *testing.T) {
	store := newTestStore(t)
	if err := os.Mkdir(filepath.Join(store.Directory(), "app.jsonl"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := store.Append(Event{Event: "test"}); err == nil {
		t.Fatal("directory accepted as log file")
	}
	if _, err := store.ExportZIP(); err == nil {
		t.Fatal("nonregular file exported")
	}
	malformed := newTestStore(t)
	if err := os.WriteFile(filepath.Join(malformed.Directory(), "app.jsonl"), []byte("invalid JSON\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := malformed.Tail(1); err == nil || !strings.Contains(err.Error(), "line 1 is malformed") {
		t.Fatalf("read corruption not reported: %v", err)
	}
	empty := newTestStore(t)
	events, err := empty.Tail(0)
	if err != nil || len(events) != 0 {
		t.Fatalf("empty logs: %v %#v", err, events)
	}
	if _, err := empty.ExportZIP(); err != nil {
		t.Fatal(err)
	}
}
