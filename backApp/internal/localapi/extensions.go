package localapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"sync"

	"kaplugineditor/internal/filestore"
)

type extState struct {
	mu    sync.RWMutex
	tools *Catalog
}

func (e *extState) current() *Catalog {
	e.mu.RLock()
	defer e.mu.RUnlock()
	if e.tools == nil {
		return &Catalog{}
	}
	return e.tools
}

var digestName = regexp.MustCompile("^[0-9a-f]{64}$")
var devName = regexp.MustCompile("^[a-zA-Z0-9_.-]+[.]kaext$")

func parseExtensions(data []byte) (*Catalog, error) {
	if bytes.Contains(data, []byte(`"$ref"`)) {
		return nil, fmt.Errorf("扩展工具需内联参数结构")
	}
	return parseCatalog(data, true)
}
func ExtensionCatalog(ctx context.Context, dir, previous string) (*Catalog, error) {
	info, ok := Discover(ctx, dir)
	if !ok {
		return nil, fmt.Errorf("offline")
	}
	var result struct {
		Hash  string          `json:"hash"`
		Tools json.RawMessage `json:"tools"`
	}
	if err := RequestJSON(ctx, info, http.MethodGet, "/__kap/extensions/tools?hash="+previous, nil, &result); err != nil {
		return nil, err
	}
	if previous == result.Hash {
		return nil, nil
	}
	c, err := parseExtensions(result.Tools)
	if err != nil {
		return nil, err
	}
	c.Hash = result.Hash
	return c, nil
}

// Only authenticated application requests enter here. Packages are content-addressed.
// There is no API that accepts shell text, a working directory or an executable path.
func (h *Host) extensionHTTP(w http.ResponseWriter, r *http.Request) {
	err := h.extensionCall(w, r)
	if err != nil {
		writeError(w, 400, Failure("EXTENSION_ERROR", err.Error()))
	}
}
func (h *Host) extensionCall(w http.ResponseWriter, r *http.Request) error {
	action := strings.TrimPrefix(r.URL.Path, "/__kap/extensions/")
	q := r.URL.Query()
	key := q.Get("key")
	method := r.Method
	db := h.paths.db
	if action == "formats" && method == "POST" {
		var request struct {
			Extensions []string `json:"extensions"`
			Importers  []string `json:"importers"`
		}
		if err := readJSON(w, r, &request); err != nil {
			return err
		}
		if err := filestore.SetExtensionFileFormats(request.Extensions, request.Importers); err != nil {
			return err
		}
		writeJSON(w, 200, true)
		return nil
	}
	if action == "tools" {
		if method == "POST" {
			var data json.RawMessage
			if err := readJSON(w, r, &data); err != nil {
				return err
			}
			cat, err := parseExtensions(data)
			if err != nil {
				return err
			}
			h.extensions.mu.Lock()
			h.extensions.tools = cat
			h.extensions.mu.Unlock()
			writeJSON(w, 200, map[string]any{"hash": cat.Hash})
			return nil
		}
		c := h.extensions.current()
		if c.Hash == q.Get("hash") {
			writeJSON(w, 200, map[string]string{"hash": c.Hash})
		} else {
			writeJSON(w, 200, map[string]any{"tools": c.Tools, "hash": c.Hash})
		}
		return nil
	}
	if _, err := db.Exec("CREATE TABLE IF NOT EXISTS extension_data (k TEXT PRIMARY KEY, v BLOB NOT NULL)"); err != nil {
		return err
	}
	if action == "native" && method == http.MethodPost {
		return h.runNativeTool(w, r)
	}
	if action == "fetch" && method == "POST" {
		return fetchExtension(w, r, db)
	}
	if action == "state" && len(key) > 0 && len(key) < 200 {
		switch method {
		case "GET":
			var v []byte
			err := db.QueryRow("SELECT v FROM extension_data WHERE k=?", "state:"+key).Scan(&v)
			if err != nil && err != sql.ErrNoRows {
				return err
			}
			writeJSON(w, 200, map[string]any{"value": json.RawMessage(v)})
			return nil
		case "POST":
			var data json.RawMessage
			if err := readJSON(w, r, &data); err != nil {
				return err
			}
			if _, err := db.Exec("INSERT OR REPLACE INTO extension_data VALUES (?,?)", "state:"+key, []byte(data)); err != nil {
				return err
			}
			writeJSON(w, 200, true)
			return nil
		}
	}
	paths := h.paths.view().Effective
	rootPath := paths.Extensions
	if action == "dev" || action == "dev-list" {
		rootPath = paths.ExtensionDev
	}
	dir, err := filestore.SafeWriteDirectory(rootPath)
	if err != nil || !strings.EqualFold(dir, rootPath) {
		return fmt.Errorf("扩展目录不可用")
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	if action == "dev-list" && method == "GET" {
		files, err := os.ReadDir(dir)
		if err != nil {
			return err
		}
		list := map[string]int64{}
		for _, f := range files {
			if f.Type().IsRegular() && devName.MatchString(f.Name()) {
				if s, err := f.Info(); err == nil {
					list[f.Name()] = s.ModTime().UnixMilli()
				}
			}
		}
		writeJSON(w, 200, list)
		return nil
	}
	if action == "dev" && method == "GET" && devName.MatchString(key) {
		f, err := root.Open(key)
		if err != nil {
			return err
		}
		defer f.Close()
		w.Header().Set("Content-Type", "application/octet-stream")
		_, err = io.Copy(w, f)
		return err
	}
	if !digestName.MatchString(key) {
		return fmt.Errorf("无效的包摘要")
	}
	file := key + ".kaext"
	switch action {
	case "package":
		switch method {
		case "POST":
			tmp := randomID() + ".tmp"
			f, err := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
			if err != nil {
				return err
			}
			defer root.Remove(tmp)
			digest := sha256.New()
			_, err = io.Copy(io.MultiWriter(f, digest), r.Body)
			closeErr := f.Close()
			if err != nil {
				return err
			}
			if closeErr != nil {
				return closeErr
			}
			if fmt.Sprintf("%x", digest.Sum(nil)) != key {
				return fmt.Errorf("包摘要不符")
			}
			if err := root.Rename(tmp, file); err != nil {
				return err
			}
		case "GET":
			f, err := root.Open(file)
			if err != nil {
				return err
			}
			defer f.Close()
			w.Header().Set("Content-Type", "application/octet-stream")
			_, err = io.Copy(w, f)
			return err
		case "DELETE":
			if err := root.Remove(file); err != nil && !os.IsNotExist(err) {
				return err
			}
		default:
			return fmt.Errorf("action unsupported")
		}
	default:
		return fmt.Errorf("未知扩展操作")
	}
	writeJSON(w, 200, true)
	return nil
}
