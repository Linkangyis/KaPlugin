package localapi

import (
	"bytes"
	"compress/flate"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sync"

	_ "github.com/mattn/go-sqlite3"
)

const databaseName = "workspace.sqlite3"

func openLocalDB(directory, name string) (*sql.DB, error) {
	// Don't allow SQLite or its sidecar files to follow a user-created link.
	for _, suffix := range []string{"", "-wal", "-shm", "-journal"} {
		info, err := os.Lstat(filepath.Join(directory, name+suffix))
		if err != nil && !os.IsNotExist(err) {
			return nil, err
		}
		if info != nil && !info.Mode().IsRegular() {
			return nil, errors.New("工作区数据库路径无效")
		}
	}
	location := url.URL{Scheme: "file", Path: "/" + filepath.ToSlash(filepath.Join(directory, name))}
	db, err := sql.Open("sqlite3", location.String()+"?_journal_mode=WAL&_synchronous=FULL&_foreign_keys=on")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	return db, nil
}

func openWorkspaceDB(directory, name string) (*sql.DB, error) {
	db, err := openLocalDB(directory, name)
	if err != nil {
		return nil, err
	}
	_, err = db.Exec(`
 CREATE TABLE IF NOT EXISTS panel_layout (
   kind TEXT PRIMARY KEY, x INTEGER NOT NULL,y INTEGER NOT NULL,
   width INTEGER NOT NULL,height INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS recovery (
   id INTEGER PRIMARY KEY CHECK(id=1), length INTEGER NOT NULL, digest BLOB NOT NULL
 );
 CREATE TABLE IF NOT EXISTS recovery_chunks (
   position INTEGER PRIMARY KEY, data BLOB NOT NULL
 );`)
	if err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

const chunkSize = 2 << 20

// Disk state is committed in order in one transaction. Compression and
// expansion are independent and run outside the SQLite write transaction.
func parallelBlocks(count int, work func(int) error) error {
	if count == 1 {
		return work(0)
	}
	var group sync.WaitGroup
	jobs := make(chan int, count)
	for i := 0; i < count; i++ {
		jobs <- i
	}
	close(jobs)
	failures := make([]error, count)
	for i := 0; i < min(count, max(1, runtime.GOMAXPROCS(0)-1), 4); i++ {
		group.Add(1)
		go func() {
			defer group.Done()
			for index := range jobs {
				failures[index] = work(index)
			}
		}()
	}
	group.Wait()
	return errors.Join(failures...)
}

func persistSnapshot(db *sql.DB, data []byte) error {
	digest := sha256.Sum256(data)
	var old []byte
	err := db.QueryRow("SELECT digest FROM recovery WHERE id=1").Scan(&old)
	if err == nil && bytes.Equal(old, digest[:]) {
		return nil
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	blocks := make([][]byte, (len(data)+chunkSize-1)/chunkSize)
	if err = parallelBlocks(len(blocks), func(i int) error {
		var out bytes.Buffer
		w, err := flate.NewWriter(&out, flate.BestSpeed)
		if err != nil {
			return err
		}
		if _, err = w.Write(data[i*chunkSize : min((i+1)*chunkSize, len(data))]); err != nil {
			return err
		}
		if err = w.Close(); err != nil {
			return err
		}
		blocks[i] = out.Bytes()
		return nil
	}); err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("DELETE FROM recovery_chunks"); err != nil {
		return err
	}
	for i, block := range blocks {
		if _, err = tx.Exec("INSERT INTO recovery_chunks(position,data) VALUES(?,?)", i, block); err != nil {
			return err
		}
	}
	if _, err = tx.Exec("INSERT OR REPLACE INTO recovery(id,length,digest) VALUES(1,?,?)", len(data), digest[:]); err != nil {
		return err
	}
	return tx.Commit()
}

func restoreSnapshot(db *sql.DB) ([]byte, error) {
	var size int
	var digest []byte
	tx, err := db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err = tx.QueryRow("SELECT length,digest FROM recovery WHERE id=1").Scan(&size, &digest); err != nil {
		return nil, err
	}
	invalid := errors.New("自动恢复数据库内容不完整，已保留原数据")
	if size <= 0 || size > int(recoveryLimit) || len(digest) != sha256.Size {
		return nil, invalid
	}
	blocks := make([][]byte, (size+chunkSize-1)/chunkSize)
	rows, err := tx.Query("SELECT position,data FROM recovery_chunks ORDER BY position")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		var pos int
		if n >= len(blocks) || rows.Scan(&pos, &blocks[n]) != nil || pos != n {
			return nil, invalid
		}
		n++
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	if n != len(blocks) {
		return nil, invalid
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	data := make([]byte, size)
	if err = parallelBlocks(n, func(i int) error {
		r := flate.NewReader(bytes.NewReader(blocks[i]))
		defer r.Close()
		dst := data[i*chunkSize : min((i+1)*chunkSize, size)]
		if _, err := io.ReadFull(r, dst); err != nil {
			return invalid
		}
		var extra [1]byte
		if n, err := r.Read(extra[:]); n != 0 || err != io.EOF {
			return invalid
		}
		return nil
	}); err != nil {
		return nil, err
	}
	actual := sha256.Sum256(data)
	if !bytes.Equal(actual[:], digest) || !json.Valid(data) {
		return nil, invalid
	}
	return data, nil
}

type panelBounds struct {
	Kind   string `json:"kind"`
	X      int    `json:"x"`
	Y      int    `json:"y"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

func (b panelBounds) valid() bool {
	switch b.Kind {
	case "projection", "extensions", "ext-view", "palette", "paths", "tools", "diagnostics", "help", "report", "graph", "tutorial", "layout", "preview", "form", "small-form", "image", "video", "mechanics", "confirm":
	default:
		return false
	}
	return b.Width >= 200 && b.Width <= 32768 && b.Height >= 100 && b.Height <= 32768 && b.X >= -131072 && b.X <= 131072 && b.Y >= -131072 && b.Y <= 131072
}
func (s *recoveryStore) layouts() ([]panelBounds, error) {
	rows, err := s.db.Query("SELECT kind,x,y,width,height FROM panel_layout ORDER BY kind")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []panelBounds{}
	for rows.Next() {
		var b panelBounds
		if err = rows.Scan(&b.Kind, &b.X, &b.Y, &b.Width, &b.Height); err != nil {
			return nil, err
		}
		if b.valid() {
			result = append(result, b)
		}
	}
	return result, rows.Err()
}
func (h *Host) panelHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		bounds, err := h.recovery.layouts()
		if err != nil {
			writeError(w, 500, Failure("LAYOUT_READ_FAILED", "读取独立窗口位置失败"))
			return
		}
		writeJSON(w, 200, map[string]any{"windows": bounds})
	case http.MethodPut:
		var b panelBounds
		if readJSON(w, r, &b) != nil || !b.valid() {
			writeError(w, 400, Failure("INVALID_ARGUMENT", "窗口类型或尺寸不正确"))
			return
		}
		_, err := h.recovery.db.ExecContext(r.Context(), "INSERT OR REPLACE INTO panel_layout(kind,x,y,width,height) VALUES(?,?,?,?,?)", b.Kind, b.X, b.Y, b.Width, b.Height)
		if err != nil {
			writeError(w, 500, Failure("LAYOUT_WRITE_FAILED", fmt.Sprintf("保存窗口位置失败 (%s)", b.Kind)))
			return
		}
		writeJSON(w, 200, map[string]bool{"ok": true})
	default:
		writeError(w, 405, Failure("METHOD_NOT_ALLOWED", "仅支持 GET 和 PUT"))
	}
}
