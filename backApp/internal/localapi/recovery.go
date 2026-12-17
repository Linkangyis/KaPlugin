package localapi

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"kaplugineditor/internal/filestore"
	"net/http"
	"os"
	"sync"
)

const recoveryLimit int64 = 128 << 20

type recoveryEnvelope struct {
	Snapshot json.RawMessage `json:"snapshot"`
}
type recoveryStore struct {
	mu     sync.Mutex
	root   *os.Root
	db     *sql.DB
	legacy bool
}

func newRecoveryStore(dataDir string) (*recoveryStore, error) {
	return newRecoveryStoreNamed(dataDir, databaseName, true)
}
func newRecoveryStoreNamed(dataDir, name string, legacy bool) (*recoveryStore, error) {
	directory, err := filestore.SafeWriteDirectory(dataDir)
	if err != nil {
		return nil, err
	}
	if err = os.MkdirAll(directory, 0700); err != nil {
		return nil, Failure("RECOVERY_UNAVAILABLE", "无法创建自动恢复存储")
	}
	root, err := os.OpenRoot(directory)
	if err != nil {
		return nil, Failure("RECOVERY_UNAVAILABLE", "无法打开自动恢复存储")
	}
	db, err := openWorkspaceDB(directory, name)
	if err != nil {
		root.Close()
		return nil, fmt.Errorf("打开工作区数据库失败: %w", err)
	}
	return &recoveryStore{root: root, db: db, legacy: legacy}, nil
}
func (s *recoveryStore) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	_ = s.db.Close()
	_ = s.root.Close()
}
func decodeRecovery(reader io.Reader) (recoveryEnvelope, error) {
	var value recoveryEnvelope
	decoder := json.NewDecoder(reader)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&value); err != nil {
		return value, Failure("INVALID_ARGUMENT", "自动恢复请求必须是有效JSON，且不超过128MB")
	}
	var trailing any
	if decoder.Decode(&trailing) != io.EOF {
		return value, Failure("INVALID_ARGUMENT", "自动恢复请求必须是单个JSON对象")
	}
	snapshot := bytes.TrimSpace(value.Snapshot)
	if len(snapshot) == 0 || (snapshot[0] != '{' && !bytes.Equal(snapshot, []byte("null"))) {
		return value, Failure("INVALID_ARGUMENT", "snapshot必须是对象或null")
	}
	return value, nil
}
func (s *recoveryStore) Load() (recoveryEnvelope, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	empty := recoveryEnvelope{Snapshot: json.RawMessage("null")}
	data, err := restoreSnapshot(s.db)
	if err == nil {
		return recoveryEnvelope{Snapshot: data}, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return empty, Failure("RECOVERY_INVALID", "无法读取 SQLite 恢复记录，原数据已保留")
	}
	if !s.legacy {
		return empty, nil
	}
	file, err := s.root.Open("recovery.json")
	if os.IsNotExist(err) {
		return empty, nil
	}
	if err != nil {
		return empty, Failure("RECOVERY_UNAVAILABLE", "无法读取自动恢复数据")
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > recoveryLimit {
		return empty, Failure("RECOVERY_INVALID", "自动恢复文件无效或超过128MB")
	}
	value, err := decodeRecovery(io.LimitReader(file, recoveryLimit+1))
	if err != nil {
		return empty, Failure("RECOVERY_INVALID", "自动恢复文件内容无效，原文件已保留")
	}
	// Migrate once. Keep the old JSON untouched for the previous application.
	if err = persistSnapshot(s.db, value.Snapshot); err != nil {
		return empty, Failure("RECOVERY_UNAVAILABLE", "迁移失败，旧恢复文件已保留")
	}
	return value, nil
}
func (s *recoveryStore) Save(value recoveryEnvelope) error {
	data := bytes.TrimSpace(value.Snapshot)
	if len(data) == 0 || int64(len(data)) > recoveryLimit || !json.Valid(data) || (data[0] != '{' && !bytes.Equal(data, []byte("null"))) {
		return Failure("INVALID_ARGUMENT", "自动恢复快照无效或超过128MB")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := persistSnapshot(s.db, data); err != nil {
		return Failure("RECOVERY_UNAVAILABLE", "无法提交自动恢复快照，上一版记录保持不变")
	}
	return nil
}
func (h *Host) recoveryHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		value, err := h.recovery.Load()
		if err != nil {
			h.record("error", "recovery", "load_failed", err.Error(), nil)
			writeError(w, 500, err)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = io.WriteString(w, `{"snapshot":`)
		_, _ = w.Write(value.Snapshot)
		_, _ = io.WriteString(w, "}")
	case http.MethodPut:
		reader := http.MaxBytesReader(w, r.Body, recoveryLimit)
		value, err := decodeRecovery(reader)
		if err != nil {
			writeError(w, 400, err)
			return
		}
		if err = h.recovery.Save(value); err != nil {
			h.record("error", "recovery", "save_failed", err.Error(), nil)
			writeError(w, 500, err)
			return
		}
		h.record("debug", "recovery", "saved", "自动恢复快照已写入", map[string]any{"bytes": len(value.Snapshot)})
		writeJSON(w, 200, map[string]any{"ok": true})
	default:
		writeError(w, 405, Failure("METHOD_NOT_ALLOWED", "自动恢复仅支持GET和PUT"))
	}
}
