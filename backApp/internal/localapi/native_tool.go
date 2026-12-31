package localapi

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
)

type nativeTool struct {
	ID         string   `json:"id"`
	Executable string   `json:"executable"`
	Args       []string `json:"args"`
	AllowArgs  bool     `json:"allowArgs"`
	Files      []string `json:"files"`
}
type toolManifest struct {
	ID          string
	Permissions []string
	Files       []string
	Contributes struct{ NativeTools []nativeTool }
}

var reservedName = regexp.MustCompile("(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])([.]|$)")
var programPath = regexp.MustCompile("^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$")

func nativePath(name string) bool {
	if !programPath.MatchString(name) || !filepath.IsLocal(name) {
		return false
	}
	for _, part := range strings.Split(name, "/") {
		if reservedName.MatchString(part) || strings.HasSuffix(part, ".") || part == "__proto__" {
			return false
		}
	}
	return true
}

// Resolve only a registered tool in an enabled, user-approved, content-addressed package.
// No executable path, working directory or environment comes from the invocation.
func (h *Host) prepareTool(digest, id, tool, dir string, args []string) (*exec.Cmd, error) {
	if !digestName.MatchString(digest) || id == "" || tool == "" {
		return nil, errors.New("invalid native tool reference")
	}
	var saved []byte
	if err := h.paths.db.QueryRow("SELECT v FROM extension_data WHERE k='state:installed'").Scan(&saved); err != nil {
		return nil, errors.New("native tool not installed")
	}
	type installRecord struct {
		Digest           string
		Enabled, Trusted bool
		Grants           []string
		Manifest         struct{ ID string }
	}
	var records []installRecord
	if err := json.Unmarshal(saved, &records); err != nil {
		return nil, err
	}
	granted := slices.ContainsFunc(records, func(v installRecord) bool {
		return v.Manifest.ID == id && v.Digest == digest && v.Enabled && v.Trusted && slices.Contains(v.Grants, "native.run")
	})
	if !granted {
		return nil, errors.New("native tool permission denied")
	}
	root, err := os.OpenRoot(h.paths.view().Effective.Extensions)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	f, err := root.Open(digest + ".kaext")
	if err != nil {
		return nil, err
	}
	defer f.Close()
	hash := sha256.New()
	n, err := io.Copy(hash, f)
	if err != nil || fmt.Sprintf("%x", hash.Sum(nil)) != digest {
		return nil, errors.New("package digest mismatch")
	}
	archive, err := zip.NewReader(f, n)
	if err != nil {
		return nil, err
	}
	files := map[string]*zip.File{}
	for _, file := range archive.File {
		if files[file.Name] != nil {
			return nil, errors.New("duplicate package member")
		}
		files[file.Name] = file
	}
	manifest, ok := files["extension.json"]
	if !ok {
		return nil, errors.New("missing extension manifest")
	}
	src, err := manifest.Open()
	if err != nil {
		return nil, err
	}
	defer src.Close()
	var m toolManifest
	if err = json.NewDecoder(src).Decode(&m); err != nil {
		return nil, err
	}
	if m.ID != id || !slices.Contains(m.Permissions, "native.run") {
		return nil, errors.New("package permission mismatch")
	}
	var toolInfo *nativeTool
	for i := range m.Contributes.NativeTools {
		if m.Contributes.NativeTools[i].ID != tool {
			continue
		}
		if toolInfo != nil {
			return nil, errors.New("duplicate tool")
		}
		toolInfo = &m.Contributes.NativeTools[i]
	}
	if toolInfo == nil || !strings.EqualFold(filepath.Ext(toolInfo.Executable), ".exe") {
		return nil, errors.New("unregistered native tool")
	}
	if len(args) > 0 && !toolInfo.AllowArgs {
		return nil, errors.New("runtime arguments not declared")
	}
	out, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	defer out.Close()
	for _, name := range append([]string{toolInfo.Executable}, toolInfo.Files...) {
		entry := files[name]
		if !nativePath(name) || !slices.Contains(m.Files, name) || entry == nil || !entry.Mode().IsRegular() {
			return nil, errors.New("invalid or undeclared package resource")
		}
		local := filepath.FromSlash(name)
		if err = out.MkdirAll(filepath.Dir(local), 0700); err != nil {
			return nil, err
		}
		if err = extractToolFile(out, entry, local); err != nil {
			return nil, err
		}
	}
	cmd := exec.Command(filepath.Join(dir, filepath.FromSlash(toolInfo.Executable)), append(toolInfo.Args, args...)...)
	cmd.Dir = dir
	return cmd, nil
}

func extractToolFile(root *os.Root, entry *zip.File, name string) error {
	src, err := entry.Open()
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := root.OpenFile(name, os.O_WRONLY|os.O_EXCL|os.O_CREATE, 0700)
	if err != nil {
		return err
	}
	_, err = io.Copy(dst, src)
	return errors.Join(err, dst.Close())
}

// The two OS streams share a binary response. The bridge does not parse plugin data.
type toolStream struct {
	mu     sync.Mutex
	out    http.ResponseWriter
	cancel context.CancelFunc
}
type toolPipe struct {
	stream *toolStream
	kind   byte
}

func (p toolPipe) Write(data []byte) (int, error) {
	s := p.stream
	s.mu.Lock()
	defer s.mu.Unlock()
	var header [5]byte
	header[0] = p.kind
	binary.LittleEndian.PutUint32(header[1:], uint32(len(data)))
	if _, err := s.out.Write(header[:]); err != nil {
		s.cancel()
		return 0, err
	}
	n, err := s.out.Write(data)
	if err == nil {
		err = http.NewResponseController(s.out).Flush()
	}
	if err != nil {
		s.cancel()
	}
	return n, err
}

func (h *Host) runNativeTool(w http.ResponseWriter, r *http.Request) error {
	if runtime.GOOS != "windows" || runtime.GOARCH != "amd64" {
		return errors.New("当前平台不支持此原生工具")
	}
	q := r.URL.Query()
	var size uint32
	if err := binary.Read(r.Body, binary.LittleEndian, &size); err != nil || int64(size) > jsonLimit {
		return errors.New("invalid tool arguments")
	}
	data := make([]byte, size)
	var args []string
	if _, err := io.ReadFull(r.Body, data); err != nil || json.Unmarshal(data, &args) != nil {
		return errors.New("invalid tool arguments")
	}
	dir, err := os.MkdirTemp("", "KaPlugin-tool-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	cmd, err := h.prepareTool(q.Get("key"), q.Get("extension"), q.Get("tool"), dir, args)
	if err != nil {
		return err
	}
	// Let HTTP finish reading its request before streaming the response. The file is unlinked on return.
	input, err := os.CreateTemp(dir, ".stdin-")
	if err != nil {
		return err
	}
	defer input.Close()
	if _, err = io.Copy(input, r.Body); err != nil {
		return err
	}
	if _, err = input.Seek(0, io.SeekStart); err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	stream := &toolStream{out: w, cancel: cancel}
	cmd.Stdin = input
	cmd.Stdout = toolPipe{stream, 1}
	cmd.Stderr = toolPipe{stream, 2}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Cache-Control", "no-store")
	if err = executeTool(ctx, h.stop, cmd); err != nil {
		var failure *exec.ExitError
		if !errors.As(err, &failure) {
			_, _ = (toolPipe{stream, 4}).Write([]byte(err.Error()))
			return nil
		}
	}
	var code [4]byte
	binary.LittleEndian.PutUint32(code[:], uint32(cmd.ProcessState.ExitCode()))
	_, _ = (toolPipe{stream, 3}).Write(code[:])
	return nil
}
