package localapi

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"kaplugineditor/internal/diagnostics"
	"kaplugineditor/internal/filestore"
)

type pathSettings struct {
	mu                          sync.RWMutex
	db                          *sql.DB
	dir, static                 string
	defaults, overrides, active filestore.Paths
	database                    string
	warning                     string
	offline                     bool
	revision                    int64
}

type pathView struct {
	Overrides     filestore.Paths `json:"overrides"`
	Effective     filestore.Paths `json:"effective"`
	Defaults      filestore.Paths `json:"defaults"`
	DataDir       string          `json:"dataDir"`
	StaticDir     string          `json:"staticDir"`
	Database      string          `json:"database"`
	ActiveProfile string          `json:"activeProfile"`
	Offline       bool            `json:"offline"`
	CustomRoot    bool            `json:"customRoot"`
	Warning       string          `json:"warning,omitempty"`
	Revision      int64           `json:"revision"`
}

func (s *pathSettings) view() pathView {
	s.mu.RLock()
	defer s.mu.RUnlock()
	effective := s.active
	if s.warning == "" {
		effective.Profile = resolvePaths(s.defaults, s.overrides).Profile
	}
	return pathView{Overrides: s.overrides, Effective: effective, Defaults: s.defaults, Offline: s.offline,
		CustomRoot: !strings.EqualFold(s.dir, filepath.Join(os.Getenv("LOCALAPPDATA"), "KaPluginEditor")),
		DataDir:    s.dir, StaticDir: s.static, Database: filepath.Join(s.active.Workspace, s.database), ActiveProfile: s.active.Profile,
		Warning: s.warning, Revision: s.revision}
}
func (s *pathSettings) output(name string) string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.active.Output(name)
}
func resolvePaths(defaults, p filestore.Paths) filestore.Paths {
	if p.Extensions == "" {
		p.Extensions = defaults.Extensions
	}
	if p.ExtensionCache == "" {
		p.ExtensionCache = defaults.ExtensionCache
	}
	if p.ExtensionDev == "" {
		p.ExtensionDev = defaults.ExtensionDev
	}
	if p.Export == "" {
		p.Export = defaults.Export
	}
	if p.Logs == "" {
		p.Logs = defaults.Logs
	}
	if p.Workspace == "" {
		p.Workspace = defaults.Workspace
	}
	if p.Profile == "" {
		p.Profile = defaults.Profile
	}
	if p.Executable == "" {
		p.Executable = defaults.Executable
	}
	if p.Project == "" {
		p.Project = p.Export
	}
	if p.Production == "" {
		p.Production = p.Export
	}
	if p.Document == "" {
		p.Document = p.Export
	}
	if p.Drawing == "" {
		p.Drawing = p.Export
	}
	if p.Image == "" {
		p.Image = p.Export
	}
	if p.Video == "" {
		p.Video = p.Export
	}
	if p.Model == "" {
		p.Model = p.Export
	}
	return p
}

func newPaths(dir, static string) (*pathSettings, error) {
	dir, err := filestore.SafeWriteDirectory(dir)
	if err != nil {
		return nil, err
	}
	if err = os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	static, err = filepath.EvalSymlinks(static)
	if err != nil {
		return nil, err
	}
	if filestore.Within(dir, static) {
		return nil, errors.New("应用数据目录不能位于静态资源中")
	}
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	db, err := openLocalDB(dir, "settings.sqlite3")
	if err != nil {
		return nil, err
	}
	p := &pathSettings{db: db, dir: dir, static: static, database: databaseName,
		defaults: filestore.Paths{Extensions: filepath.Join(dir, "extensions"), ExtensionCache: filepath.Join(dir, "extension-cache"), ExtensionDev: filepath.Join(dir, "extension-dev"), Executable: exe, Export: filepath.Join(dir, "exports"), Workspace: dir, Profile: filepath.Join(dir, "profile"), Logs: filepath.Join(dir, "logs")}}
	if _, err = db.Exec("CREATE TABLE IF NOT EXISTS app_paths(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,overrides TEXT NOT NULL,workspace_file TEXT NOT NULL)"); err != nil {
		db.Close()
		return nil, err
	}
	var data string
	err = db.QueryRow("SELECT revision,overrides,workspace_file FROM app_paths WHERE id=1").Scan(&p.revision, &data, &p.database)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		db.Close()
		return nil, err
	}
	if err == nil {
		if json.Unmarshal([]byte(data), &p.overrides) != nil || filestore.ValidateName(p.database) != nil || !strings.HasPrefix(p.database, "workspace") || filepath.Ext(p.database) != ".sqlite3" {
			db.Close()
			return nil, errors.New("应用路径配置无效，请检查 settings.sqlite3")
		}
	}
	// A disconnected drive must not prevent opening the preferences. Never
	// reuse a stale database or silently replace the last good selection.
	settings := p.overrides
	location := resolvePaths(p.defaults, settings).Workspace
	if p.database != databaseName || !strings.EqualFold(location, dir) {
		if file, e := os.Lstat(filepath.Join(location, p.database)); e != nil || !file.Mode().IsRegular() {
			p.offline = true
			p.warning = "恢复数据库离线。当前使用独立的备用工作区，请另存工程后重连设备并重启，或重置恢复目录。"
			settings.Workspace = ""
			p.database = "workspace-offline.sqlite3"
		}
	}
	p.active, err = p.validate(&settings, false)
	if err != nil {
		// Keep working overrides even if an individual folder was removed.
		good := filestore.Paths{Workspace: settings.Workspace}
		if _, e := p.validate(&good, false); e != nil {
			db.Close()
			return nil, e
		}
		for _, field := range pathFields(&settings) {
			if *field.value == "" || field.key == "workspace" {
				continue
			}
			candidate := good
			for _, target := range pathFields(&candidate) {
				if target.key == field.key {
					*target.value = *field.value
					break
				}
			}
			if _, e := p.validate(&candidate, false); e != nil {
				p.warning += field.label + "路径不可用，暂用默认位置。"
				continue
			}
			good = candidate
		}
		p.active = resolvePaths(p.defaults, good)
	}
	return p, nil
}

type field struct {
	key, label string
	value      *string
}

func pathFields(p *filestore.Paths) []field {
	return []field{
		{"executable", "MCP 启动程序", &p.Executable}, {"import", "素材导入", &p.Import},
		{"export", "默认导出", &p.Export}, {"project", "工程文件", &p.Project},
		{"production", "生产资源包", &p.Production}, {"drawing", "刀线与单板", &p.Drawing},
		{"document", "说明书与清单", &p.Document}, {"image", "预览图片", &p.Image}, {"video", "视频", &p.Video},
		{"extensions", "扩展目录", &p.Extensions}, {"extensionCache", "扩展缓存", &p.ExtensionCache}, {"extensionDev", "扩展开发", &p.ExtensionDev},
		{"model", "三维模型", &p.Model}, {"logs", "诊断日志", &p.Logs}, {"workspace", "自动恢复", &p.Workspace}, {"profile", "WebView2 数据", &p.Profile},
	}
}
func (s *pathSettings) validate(p *filestore.Paths, probe bool) (filestore.Paths, error) {
	if p.Executable != "" {
		file, err := filestore.LocalPath(p.Executable)
		if err != nil || !strings.EqualFold(filepath.Ext(file), ".exe") {
			return *p, errors.New("MCP 启动程序需要本机 .exe 文件的完整路径")
		}
		info, err := os.Stat(file)
		if err != nil || !info.Mode().IsRegular() {
			return *p, errors.New("MCP 启动程序不存在或不是普通文件")
		}
		p.Executable = file
	}
	if p.Import != "" {
		path, err := filestore.LocalPath(p.Import)
		if err != nil {
			return *p, fmt.Errorf("素材导入：%w", err)
		}
		info, err := os.Stat(path)
		if err != nil || !info.IsDir() {
			return *p, errors.New("素材导入目录不存在")
		}
		p.Import = path
	}
	for _, f := range pathFields(p) {
		if f.key == "executable" || f.key == "import" || *f.value == "" {
			continue
		}
		dir, err := filestore.SafeWriteDirectory(*f.value)
		if err != nil {
			return *p, fmt.Errorf("%s：%w", f.label, err)
		}
		if filestore.Within(dir, s.static) {
			return *p, fmt.Errorf("%s不能写入应用静态资源", f.label)
		}
		*f.value = dir
	}
	resolved := resolvePaths(s.defaults, *p)
	if strings.EqualFold(resolved.Logs, resolved.Profile) || strings.EqualFold(resolved.Workspace, resolved.Profile) || strings.EqualFold(resolved.Workspace, resolved.Logs) {
		return *p, errors.New("自动恢复、诊断日志和 WebView2 请分别使用独立目录")
	}
	seen := map[string]bool{}
	for _, f := range pathFields(&resolved) {
		if f.key == "executable" || f.key == "import" {
			continue
		}
		dir := *f.value
		key := strings.ToLower(dir)
		if seen[key] {
			continue
		}
		seen[key] = true
		safe, err := filestore.SafeWriteDirectory(dir)
		if err != nil || !strings.EqualFold(safe, dir) || filestore.Within(safe, s.static) {
			return *p, fmt.Errorf("目录存在重定向或位于受保护位置：%s", dir)
		}
		if err = os.MkdirAll(dir, 0700); err != nil {
			return *p, fmt.Errorf("无法准备目录 %s：%w", dir, err)
		}
		if probe {
			file, e := os.CreateTemp(dir, ".kap-write-check-*")
			if e != nil {
				return *p, fmt.Errorf("目录不可写：%s", dir)
			}
			e = file.Close()
			if os.Remove(file.Name()) != nil || e != nil {
				return *p, fmt.Errorf("无法完成目录写入验证：%s", dir)
			}
		}
	}
	return resolved, nil
}

// Move the live recovery stream only after its copy and layout rows are
// durable. Never overwrite another workspace in the selected directory.
func (h *Host) copyWorkspace(dir string) (*recoveryStore, string, error) {
	snapshot, err := h.recovery.Load()
	if err != nil {
		return nil, "", err
	}
	layouts, err := h.recovery.layouts()
	if err != nil {
		return nil, "", err
	}
	file, err := os.CreateTemp(dir, "workspace-*.sqlite3")
	if err != nil {
		return nil, "", err
	}
	name := filepath.Base(file.Name())
	if err = file.Close(); err != nil {
		return nil, "", err
	}
	next, err := newRecoveryStoreNamed(dir, name, false)
	if err != nil {
		return nil, "", err
	}
	if err = next.Save(snapshot); err == nil {
		for _, b := range layouts {
			if _, err = next.db.Exec("INSERT INTO panel_layout(kind,x,y,width,height) VALUES(?,?,?,?,?)", b.Kind, b.X, b.Y, b.Width, b.Height); err != nil {
				break
			}
		}
	}
	if err != nil {
		next.Close()
		return nil, "", err
	}
	return next, name, nil
}

func (h *Host) changePaths(overrides filestore.Paths, revision int64) error {
	s := h.paths
	h.pathWrite.Lock()
	defer h.pathWrite.Unlock()
	if revision != s.revision {
		return errors.New("配置已被更新，请关闭后重新打开")
	}
	if s.offline && strings.EqualFold(s.overrides.Workspace, overrides.Workspace) && overrides.Workspace != "" {
		return errors.New("自动恢复目录离线，请重连后重启，或先修改自动恢复目录")
	}
	resolved, err := s.validate(&overrides, true)
	if err != nil {
		return err
	}
	logs, err := diagnostics.NewDirectory(resolved.Logs)
	if err != nil {
		return err
	}
	h.workspaceMu.Lock()
	defer h.workspaceMu.Unlock()
	name := s.database
	var next *recoveryStore
	if s.offline || !strings.EqualFold(resolved.Workspace, s.active.Workspace) {
		next, name, err = h.copyWorkspace(resolved.Workspace)
		if err != nil {
			return fmt.Errorf("自动恢复迁移失败，仍使用原目录：%w", err)
		}
	}
	encoded, err := json.Marshal(overrides)
	if err == nil {
		_, err = s.db.Exec("INSERT OR REPLACE INTO app_paths VALUES(1,?,?,?)", s.revision+1, string(encoded), name)
	}
	if err != nil {
		if next != nil {
			next.Close()
		}
		return errors.New("无法写入应用配置，已保留原设置")
	}
	if next != nil {
		old := h.recovery
		h.recovery = next
		old.Close()
	}
	s.mu.Lock()
	resolved.Profile = s.active.Profile
	s.overrides, s.active, s.database = overrides, resolved, name
	s.revision++
	s.warning = ""
	s.offline = false
	h.journal.UseDirectory(logs)
	s.mu.Unlock()
	return nil
}

func (h *Host) pathsHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
	case http.MethodPut:
		var req struct {
			Revision  *int64           `json:"revision"`
			Overrides *filestore.Paths `json:"overrides"`
		}
		if readJSON(w, r, &req) != nil || req.Revision == nil || req.Overrides == nil {
			writeError(w, 400, Failure("INVALID_ARGUMENT", "请提供完整路径设置和配置版本"))
			return
		}
		if err := h.changePaths(*req.Overrides, *req.Revision); err != nil {
			writeError(w, 400, Failure("INVALID_PATH", err.Error()))
			return
		}
	default:
		writeError(w, 405, Failure("METHOD_NOT_ALLOWED", "路径配置仅支持 GET 和 PUT"))
		return
	}
	writeJSON(w, 200, h.paths.view())
}
