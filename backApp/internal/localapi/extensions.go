package localapi

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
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
var formatName = regexp.MustCompile("^[a-z][a-z0-9]{0,15}$")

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
		}
		if err := readJSON(w, r, &request); err != nil {
			return err
		}
		if err := filestore.SetExtensionFormats(request.Extensions); err != nil {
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
			if _, err := db.Exec("DELETE FROM extension_data WHERE k=?", "binary:"+key); err != nil {
				return err
			}
			if err := root.Remove(file); err != nil && !os.IsNotExist(err) {
				return err
			}
		default:
			return fmt.Errorf("action unsupported")
		}
	case "grant":
		if method != "POST" || !digestName.MatchString(q.Get("binary")) {
			return fmt.Errorf("无效的程序授权")
		}
		if _, err := root.Stat(file); err != nil {
			return err
		}
		if _, err := db.Exec("INSERT OR REPLACE INTO extension_data VALUES(?,?)", "binary:"+key, []byte(q.Get("binary"))); err != nil {
			return err
		}
	case "convert":
		if method != "POST" {
			return fmt.Errorf("method")
		}
		var digest string
		if err := db.QueryRow("SELECT v FROM extension_data WHERE k=?", "binary:"+key).Scan(&digest); err != nil {
			return fmt.Errorf("程序未授权")
		}
		return runConverter(w, r, root, file, paths.ExtensionCache, digest)
	default:
		return fmt.Errorf("未知扩展操作")
	}
	writeJSON(w, 200, true)
	return nil
}

func extractConverter(root *os.Root, file, exe, digest string) error {
	f, err := root.Open(file)
	if err != nil {
		return err
	}
	defer f.Close()
	s, err := f.Stat()
	if err != nil {
		return err
	}
	z, err := zip.NewReader(f, s.Size())
	if err != nil {
		return err
	}
	bin, err := z.Open("bin/converter.exe")
	if err != nil {
		return err
	}
	defer bin.Close()
	out, err := os.OpenFile(exe, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0700)
	if err != nil {
		return err
	}
	sum := sha256.New()
	_, err = io.Copy(io.MultiWriter(out, sum), bin)
	closeErr := out.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if fmt.Sprintf("%x", sum.Sum(nil)) != digest {
		return fmt.Errorf("转换器文件已改变，请重新授权")
	}
	return nil
}
func runConverter(w http.ResponseWriter, r *http.Request, root *os.Root, file, cache, digest string) error {
	q := r.URL.Query()
	format := q.Get("format")
	if !formatName.MatchString(format) {
		return fmt.Errorf("无效的输出格式")
	}
	safe, err := filestore.SafeWriteDirectory(cache)
	if err != nil || !strings.EqualFold(cache, safe) {
		return fmt.Errorf("扩展缓存目录不可用")
	}
	dir, err := os.MkdirTemp(safe, "job-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	exe := filepath.Join(dir, "converter.exe")
	if err := extractConverter(root, file, exe, digest); err != nil {
		return err
	}
	in := filepath.Join(dir, "input.svg")
	out := filepath.Join(dir, "output."+format)
	f, err := os.OpenFile(in, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, err = io.Copy(f, r.Body)
	f.Close()
	if err != nil {
		return err
	}
	args := []string{in, out}
	if q.Get("pack") == "1" {
		args = append(args, "--pack")
	}
	if q.Get("width") != "" {
		for _, n := range []string{"width", "height"} {
			if !regexp.MustCompile("^[0-9]+([.][0-9]+)?$").MatchString(q.Get(n)) {
				return fmt.Errorf("无效板幅")
			}
			args = append(args, "--page-"+n, q.Get(n))
		}
		args = append(args, "--page-unit", "mm")
	}
	cmd := exec.CommandContext(r.Context(), exe, args...)
	cmd.Dir = dir
	cmd.Env = []string{"SYSTEMROOT=" + os.Getenv("SYSTEMROOT"), "TEMP=" + dir, "TMP=" + dir}
	if err = runExtensionProcess(cmd); err != nil {
		return fmt.Errorf("独立转换未完成 %w", err)
	}
	stat, err := os.Lstat(out)
	if err != nil || !stat.Mode().IsRegular() || stat.Size() == 0 {
		return fmt.Errorf("转换器没有生成有效文件")
	}
	result, err := os.Open(out)
	if err != nil {
		return err
	}
	defer result.Close()
	w.Header().Set("Content-Type", "application/octet-stream")
	_, err = io.Copy(w, result)
	return err
}
