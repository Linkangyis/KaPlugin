package filestore

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"golang.org/x/sys/windows"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const MaxBytes int64 = 256 << 20

// Reading a project/image still has the smaller import limit. Production packs
// contain several print PDFs and are streamed to disk without buffering in Go.
const MaxExportBytes int64 = 2 << 30
const ProtectedReference = `D:\XListCom\EditorMOX\Ht`

type Error struct{ Code, Message string }

func (e *Error) Error() string        { return e.Message }
func fail(code, message string) error { return &Error{code, message} }

var mimeTypes = map[string]string{
	".json": "application/json", ".zip": "application/zip", ".kaproj": "application/zip",
	".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
	".webp": "image/webp", ".glb": "model/gltf-binary", ".csv": "text/csv; charset=utf-8",
	".html": "text/html; charset=utf-8", ".pdf": "application/pdf",
	".dxf": "image/vnd.dxf", ".mp4": "video/mp4",
	".ai": "application/postscript", ".cdr": "application/vnd.corel-draw", ".tif": "image/tiff", ".tiff": "image/tiff",
}

func id() string {
	b := make([]byte, 12)
	if _, e := rand.Read(b); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b)
}
func Mime(name string) (string, error) {
	m := mimeTypes[strings.ToLower(filepath.Ext(name))]
	if m == "" && ExtensionFormat(name) {
		return "application/octet-stream", nil
	}
	if m == "" {
		return "", fail("UNSUPPORTED_FILE", "不支持该文件类型")
	}
	return m, nil
}
func ValidateName(name string) error {
	if name == "" || len(name) > 240 || strings.ContainsAny(name, `/\<>:"|?*`+"\x00") || strings.TrimRight(name, " .") != name {
		return fail("INVALID_PATH", "文件名无效")
	}
	for _, c := range name {
		if c < 32 {
			return fail("INVALID_PATH", "文件名无效")
		}
	}
	base := strings.ToUpper(strings.SplitN(name, ".", 2)[0])
	if base == "CON" || base == "PRN" || base == "AUX" || base == "NUL" || base == "CLOCK$" || (len(base) == 4 && (strings.HasPrefix(base, "COM") || strings.HasPrefix(base, "LPT")) && base[3] >= '0' && base[3] <= '9') {
		return fail("INVALID_PATH", "不能使用Windows设备文件名")
	}
	return nil
}
func LocalPath(value string) (string, error) {
	if value == "" || strings.ContainsRune(value, 0) || !filepath.IsAbs(value) || strings.HasPrefix(strings.ReplaceAll(value, `\`, "/"), "//") || strings.Contains(strings.TrimPrefix(value, filepath.VolumeName(value)), ":") {
		return "", fail("INVALID_PATH", "需要本机绝对路径，不支持设备、网络或数据流路径")
	}
	clean := filepath.Clean(value)
	for _, piece := range strings.Split(strings.TrimPrefix(clean, filepath.VolumeName(clean)), string(filepath.Separator)) {
		if piece != "" {
			if err := ValidateName(piece); err != nil {
				return "", err
			}
		}
	}
	return clean, nil
}
func Within(path, root string) bool {
	p := strings.ToLower(filepath.Clean(path))
	r := strings.TrimRight(strings.ToLower(filepath.Clean(root)), `\/`)
	return p == r || strings.HasPrefix(p, r+string(filepath.Separator))
}

// SafeWriteDirectory resolves existing symlinks/junctions before any creation.
func SafeWriteDirectory(path string) (string, error) {
	clean, err := LocalPath(path)
	if err != nil {
		return "", err
	}
	if Within(clean, ProtectedReference) {
		return "", fail("READ_ONLY_REFERENCE", "参考项目为只读，不能写入")
	}
	ancestor := clean
	tail := []string{}
	for {
		_, err = os.Lstat(ancestor)
		if err == nil {
			break
		}
		if !os.IsNotExist(err) {
			return "", err
		}
		parent := filepath.Dir(ancestor)
		if parent == ancestor {
			return "", err
		}
		tail = append(tail, filepath.Base(ancestor))
		ancestor = parent
	}
	resolved, err := filepath.EvalSymlinks(ancestor)
	if err != nil {
		return "", err
	}
	for i := len(tail) - 1; i >= 0; i-- {
		resolved = filepath.Join(resolved, tail[i])
	}
	if Within(resolved, ProtectedReference) {
		return "", fail("READ_ONLY_REFERENCE", "参考项目为只读，不能通过链接写入")
	}
	return resolved, nil
}

type ticket struct {
	file       *os.File
	info       os.FileInfo
	mime, name string
	expires    time.Time
}
type Import struct {
	Ticket string `json:"ticket"`
	URL    string `json:"url"`
	Name   string `json:"name"`
	Mime   string `json:"mime"`
	Size   int64  `json:"size"`
}
type Export struct {
	Path string `json:"path"`
	Size int64  `json:"size"`
}
type Store struct {
	mu                       sync.Mutex
	tickets                  map[string]*ticket
	exports, baseURL, static string
	closed                   bool
	writeMu                  sync.Mutex
	outputDir                func(string) string
}

func New(dataDir, baseURL, staticDir string) (*Store, error) {
	return NewWithOutput(filepath.Join(dataDir, "exports"), baseURL, staticDir, nil)
}

// The host owns application preferences. Resolve once when the write starts.
func NewWithOutput(directory, baseURL, staticDir string, resolver func(string) string) (*Store, error) {
	exports, err := SafeWriteDirectory(directory)
	if err != nil {
		return nil, err
	}
	if err = os.MkdirAll(exports, 0700); err != nil {
		return nil, err
	}
	static, _ := filepath.EvalSymlinks(staticDir)
	return &Store{tickets: map[string]*ticket{}, exports: exports, baseURL: strings.TrimRight(baseURL, "/"), static: static, outputDir: resolver}, nil
}
func (s *Store) directory(name string) string {
	if s.outputDir != nil {
		return s.outputDir(name)
	}
	return s.exports
}
func (s *Store) ExportsDir() string { return s.directory("") }
func (s *Store) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	for key, t := range s.tickets {
		t.file.Close()
		delete(s.tickets, key)
	}
}
func (s *Store) expire() {
	for key, t := range s.tickets {
		if time.Now().After(t.expires) {
			t.file.Close()
			delete(s.tickets, key)
		}
	}
}
func (s *Store) Import(path string) (Import, error) {
	clean, err := LocalPath(path)
	if err != nil {
		return Import{}, err
	}
	mime, err := Mime(clean)
	if err != nil {
		return Import{}, err
	}
	file, err := os.Open(clean)
	if err != nil {
		return Import{}, fail("FILE_NOT_FOUND", "无法打开指定本机文件")
	}
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		file.Close()
		return Import{}, fail("INVALID_PATH", "只能导入普通文件")
	}
	if info.Size() > MaxBytes {
		file.Close()
		return Import{}, fail("FILE_TOO_LARGE", "文件超过256MB")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expire()
	if s.closed {
		file.Close()
		return Import{}, fail("EDITOR_OFFLINE", "文件服务已关闭")
	}
	if len(s.tickets) >= 128 {
		file.Close()
		return Import{}, fail("RESOURCE_LIMIT", "导入票据过多，请稍后重试")
	}
	key := id()
	s.tickets[key] = &ticket{file: file, info: info, mime: mime, name: info.Name(), expires: time.Now().Add(15 * time.Minute)}
	return Import{Ticket: key, URL: s.baseURL + "/__kap/files/ticket/" + key, Name: info.Name(), Mime: mime, Size: info.Size()}, nil
}
func (s *Store) ServeTicket(w http.ResponseWriter, r *http.Request, key string) {
	s.mu.Lock()
	s.expire()
	t := s.tickets[key]
	if t == nil || s.closed {
		s.mu.Unlock()
		http.Error(w, "文件票据已失效", http.StatusNotFound)
		return
	}
	// Holding this mutex pins the original file handle through the stream.
	defer s.mu.Unlock()
	w.Header().Set("Content-Type", t.mime)
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", t.name))
	w.Header().Set("Cache-Control", "no-store")
	http.ServeContent(w, r, t.name, t.info.ModTime(), io.NewSectionReader(t.file, 0, t.info.Size()))
}
func (s *Store) Export(reader io.Reader, filename, outputPath string, overwrite bool) (Export, error) {
	return s.exportLimited(reader, filename, outputPath, overwrite, MaxExportBytes)
}

func (s *Store) exportLimited(reader io.Reader, filename, outputPath string, overwrite bool, limit int64) (Export, error) {
	return s.exportWithRoute(reader, filename, outputPath, overwrite, limit, filename)
}

// Project names may end with "-production". Route project archives by the
// producing command so a user-supplied name can't select another category.
func (s *Store) ExportProject(reader io.Reader, filename, outputPath string, overwrite bool) (Export, error) {
	switch strings.ToLower(filepath.Ext(filename)) {
	case ".zip", ".kaproj", ".json":
		return s.exportWithRoute(reader, filename, outputPath, overwrite, MaxExportBytes, "project.kaproj")
	}
	return Export{}, fail("INVALID_ARGUMENT", "工程文件格式不受支持")
}

func (s *Store) exportWithRoute(reader io.Reader, filename, outputPath string, overwrite bool, limit int64, route string) (Export, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if err := ValidateName(filename); err != nil {
		return Export{}, err
	}
	if _, err := Mime(filename); err != nil {
		return Export{}, err
	}
	unique := outputPath == ""
	if unique {
		extension := filepath.Ext(filename)
		outputPath = filepath.Join(s.directory(route), strings.TrimSuffix(filename, extension)+"-"+time.Now().Format("20060102-150405")+"-"+id()[:8]+extension)
	}
	clean, err := LocalPath(outputPath)
	if err != nil {
		return Export{}, err
	}
	if _, err = Mime(clean); err != nil {
		return Export{}, err
	}
	parent, err := SafeWriteDirectory(filepath.Dir(clean))
	if err != nil {
		return Export{}, err
	}
	if _, err = os.Stat(parent); err != nil {
		return Export{}, fail("INVALID_PATH", "输出文件夹不存在")
	}
	target := filepath.Join(parent, filepath.Base(clean))
	if Within(target, ProtectedReference) || (s.static != "" && Within(target, s.static)) {
		return Export{}, fail("READ_ONLY_REFERENCE", "不能覆盖参考项目或应用静态资源")
	}
	if existing, err := os.Lstat(target); err == nil {
		if !overwrite {
			return Export{}, fail("OUTPUT_EXISTS", "目标文件已存在，请另选名称或明确允许覆盖")
		}
		if !existing.Mode().IsRegular() || existing.Mode()&os.ModeSymlink != 0 {
			return Export{}, fail("INVALID_PATH", "不能覆盖目录或链接")
		}
	} else if !os.IsNotExist(err) {
		return Export{}, err
	}
	root, err := os.OpenRoot(parent)
	if err != nil {
		return Export{}, err
	}
	defer root.Close()
	tempName := ".kap-export-" + id() + ".tmp"
	file, err := root.OpenFile(tempName, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return Export{}, err
	}
	defer root.Remove(tempName)
	count, copyErr := io.Copy(file, io.LimitReader(reader, limit+1))
	if copyErr == nil && count > limit {
		copyErr = fail("FILE_TOO_LARGE", "导出文件超过2 GiB，请分批导出")
	}
	if copyErr == nil {
		copyErr = file.Sync()
	}
	closeErr := file.Close()
	if copyErr != nil {
		return Export{}, copyErr
	}
	if closeErr != nil {
		return Export{}, closeErr
	}
	// Resolve again immediately before commit to detect directory replacement.
	current, err := filepath.EvalSymlinks(parent)
	if err != nil || !strings.EqualFold(current, parent) {
		return Export{}, fail("INVALID_PATH", "输出目录在写入期间发生变化")
	}
	from, _ := windows.UTF16PtrFromString(filepath.Join(parent, tempName))
	to, _ := windows.UTF16PtrFromString(target)
	flags := uint32(windows.MOVEFILE_WRITE_THROUGH)
	if overwrite && !unique {
		flags |= windows.MOVEFILE_REPLACE_EXISTING
	}
	if err = windows.MoveFileEx(from, to, flags); err != nil {
		if os.IsExist(err) || err == windows.ERROR_ALREADY_EXISTS || err == windows.ERROR_FILE_EXISTS {
			return Export{}, fail("OUTPUT_EXISTS", "目标文件已存在")
		}
		return Export{}, err
	}
	return Export{Path: target, Size: count}, nil
}
