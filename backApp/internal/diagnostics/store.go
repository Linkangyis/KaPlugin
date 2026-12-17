// Package diagnostics stores bounded, local diagnostic metadata. It never reads
// project, recovery, WebView profile, image or crash-dump files.
package diagnostics

import (
	"archive/zip"
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

const maxRecordBytes = 8 << 10
const maxFileBytes int64 = 4 << 20
const rotations = 4

type Event struct {
	Timestamp string         `json:"timestamp"`
	Level     string         `json:"level"`
	Category  string         `json:"category"`
	Event     string         `json:"event"`
	Message   string         `json:"message"`
	Context   map[string]any `json:"context,omitempty"`
}

type FileInfo struct {
	Name     string `json:"name"`
	Bytes    int64  `json:"bytes"`
	Modified string `json:"modified"`
}

type Store struct {
	mu        sync.Mutex
	directory string
	fileBytes int64
}

func New(dataDir string) (*Store, error) {
	if strings.TrimSpace(dataDir) == "" {
		return nil, errors.New("diagnostics: data directory is empty")
	}
	absolute, err := filepath.Abs(dataDir)
	if err != nil {
		return nil, fmt.Errorf("diagnostics directory: %w", err)
	}
	return NewDirectory(filepath.Join(absolute, "logs"))
}
func NewDirectory(directory string) (*Store, error) {
	if err := os.MkdirAll(directory, 0700); err != nil {
		return nil, fmt.Errorf("create diagnostics directory: %w", err)
	}
	info, err := os.Lstat(directory)
	if err != nil {
		return nil, fmt.Errorf("inspect diagnostics directory: %w", err)
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil, errors.New("diagnostics: logs directory must be a regular directory, not a link")
	}
	return &Store{directory: directory, fileBytes: maxFileBytes}, nil
}

func (s *Store) Directory() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.directory
}

// Use a directory validated by NewDirectory. Files in the previous directory
// are left untouched, including any archived logs.
func (s *Store) UseDirectory(next *Store) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.directory = next.directory
}
func logName(index int) string {
	if index == 0 {
		return "app.jsonl"
	}
	return fmt.Sprintf("app.%d.jsonl", index)
}
func (s *Store) path(index int) string { return filepath.Join(s.directory, logName(index)) }

func regularFile(path string) (os.FileInfo, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("diagnostics: %s is not a regular log file", filepath.Base(path))
	}
	return info, nil
}

func (s *Store) Append(event Event) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	sanitized := sanitize(event)
	data, err := json.Marshal(sanitized)
	if err != nil {
		return fmt.Errorf("encode diagnostics event: %w", err)
	}
	// Encoded size also includes JSON escaping. Drop individual context entries first;
	// record truncation is explicit rather than silently producing invalid JSON/UTF-8.
	truncated := false
	for len(data)+1 > maxRecordBytes && len(sanitized.Context) > 0 {
		keys := make([]string, 0, len(sanitized.Context))
		for key := range sanitized.Context {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		delete(sanitized.Context, keys[len(keys)-1])
		truncated = true
		data, _ = json.Marshal(sanitized)
	}
	for len(data)+1 > maxRecordBytes && len(sanitized.Message) > 0 {
		sanitized.Message = truncate(sanitized.Message, len(sanitized.Message)/2)
		truncated = true
		data, _ = json.Marshal(sanitized)
	}
	if truncated {
		sanitized.Message = truncate(sanitized.Message, 1200) + " [record truncated]"
		data, _ = json.Marshal(sanitized)
		if len(data)+1 > maxRecordBytes {
			sanitized.Context = nil
			data, _ = json.Marshal(sanitized)
		}
	}
	if len(data)+1 > maxRecordBytes {
		return errors.New("diagnostics: sanitized record exceeds 8 KiB")
	}
	data = append(data, '\n')
	info, err := regularFile(s.path(0))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if info != nil && info.Size()+int64(len(data)) > s.fileBytes {
		if err = s.rotate(); err != nil {
			return err
		}
	}
	file, err := os.OpenFile(s.path(0), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		return fmt.Errorf("open diagnostics log: %w", err)
	}
	_, writeErr := file.Write(data)
	closeErr := file.Close()
	if writeErr != nil {
		return fmt.Errorf("write diagnostics log: %w", writeErr)
	}
	if closeErr != nil {
		return fmt.Errorf("close diagnostics log: %w", closeErr)
	}
	return nil
}

func (s *Store) rotate() error {
	// Validate every owned target before any rename/removal. Unrelated files are never touched.
	for i := 0; i <= rotations; i++ {
		if _, err := regularFile(s.path(i)); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	if err := os.Remove(s.path(rotations)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("rotate diagnostics oldest file: %w", err)
	}
	for i := rotations - 1; i >= 0; i-- {
		if err := os.Rename(s.path(i), s.path(i+1)); err != nil && !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("rotate diagnostics %s: %w", logName(i), err)
		}
	}
	return nil
}

func (s *Store) Files() ([]FileInfo, error) { s.mu.Lock(); defer s.mu.Unlock(); return s.files() }
func (s *Store) files() ([]FileInfo, error) {
	files := []FileInfo{}
	for i := 0; i <= rotations; i++ {
		info, err := regularFile(s.path(i))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		files = append(files, FileInfo{Name: logName(i), Bytes: info.Size(), Modified: info.ModTime().UTC().Format(time.RFC3339Nano)})
	}
	return files, nil
}

func (s *Store) Tail(limit int) ([]Event, error) {
	if limit <= 0 {
		limit = 200
	}
	if limit > 1000 {
		limit = 1000
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	ring := make([]Event, limit)
	count := 0
	for i := rotations; i >= 0; i-- {
		_, err := regularFile(s.path(i))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		file, err := os.Open(s.path(i))
		if err != nil {
			return nil, fmt.Errorf("read diagnostics log: %w", err)
		}
		scanner := bufio.NewScanner(file)
		scanner.Buffer(make([]byte, 8192), maxRecordBytes+1)
		line := 0
		for scanner.Scan() {
			line++
			var event Event
			if err = json.Unmarshal(scanner.Bytes(), &event); err != nil {
				file.Close()
				return nil, fmt.Errorf("diagnostics %s line %d is malformed: %w", logName(i), line, err)
			}
			ring[count%limit] = event
			count++
		}
		readErr := scanner.Err()
		closeErr := file.Close()
		if readErr != nil {
			return nil, fmt.Errorf("read diagnostics %s: %w", logName(i), readErr)
		}
		if closeErr != nil {
			return nil, fmt.Errorf("close diagnostics read: %w", closeErr)
		}
	}
	size := count
	if size > limit {
		size = limit
	}
	events := make([]Event, 0, size)
	for i := count - size; i < count; i++ {
		events = append(events, ring[i%limit])
	}
	return events, nil
}

func (s *Store) ExportZIP() ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	files, err := s.files()
	if err != nil {
		return nil, err
	}
	var buffer bytes.Buffer
	writer := zip.NewWriter(&buffer)
	for _, info := range files {
		if info.Bytes > s.fileBytes+maxRecordBytes {
			writer.Close()
			return nil, fmt.Errorf("diagnostics snapshot %s exceeds the log size bound", info.Name)
		}
		input, err := os.Open(filepath.Join(s.directory, info.Name))
		if err != nil {
			writer.Close()
			return nil, fmt.Errorf("open diagnostics snapshot: %w", err)
		}
		entry, err := writer.Create(info.Name)
		if err != nil {
			input.Close()
			writer.Close()
			return nil, fmt.Errorf("create diagnostics ZIP: %w", err)
		}
		_, copyErr := io.Copy(entry, io.LimitReader(input, s.fileBytes+maxRecordBytes))
		closeErr := input.Close()
		if copyErr != nil {
			writer.Close()
			return nil, fmt.Errorf("write diagnostics ZIP: %w", copyErr)
		}
		if closeErr != nil {
			writer.Close()
			return nil, fmt.Errorf("close diagnostics snapshot: %w", closeErr)
		}
	}
	if err = writer.Close(); err != nil {
		return nil, fmt.Errorf("finish diagnostics ZIP: %w", err)
	}
	return buffer.Bytes(), nil
}

var urlPattern = regexp.MustCompile(`(?i)\b(?:https?|wss?|file)://[^\s<>"']+`)
var dataPattern = regexp.MustCompile(`(?i)data:[^\s"'<>]+`)
var bearerPattern = regexp.MustCompile(`(?i)\b(?:bearer|basic)\s+[a-z0-9._~+/=-]+`)
var headerPattern = regexp.MustCompile(`(?i)\b(?:authorization|cookie|set-cookie)\s*[=:][^\r\n]*`)
var secretPattern = regexp.MustCompile(`(?i)\b(token|password|passwd|secret|authorization|cookie|api[_-]?key|license)\s*[=:]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)`)
var opaquePattern = regexp.MustCompile(`[A-Za-z0-9+/=_-]{96,}`)

func truncate(value string, max int) string {
	if len(value) <= max {
		return value
	}
	for max > 0 && !utf8.RuneStart(value[max]) {
		max--
	}
	return value[:max]
}
func cleanText(value string, max int) string {
	value = strings.ToValidUTF8(value, "�")
	value = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) && r != '\n' && r != '\t' {
			return -1
		}
		return r
	}, value)
	value = dataPattern.ReplaceAllString(value, "[data omitted]")
	value = headerPattern.ReplaceAllString(value, "[sensitive header redacted]")
	value = bearerPattern.ReplaceAllString(value, "[authorization redacted]")
	value = urlPattern.ReplaceAllStringFunc(value, func(raw string) string {
		parsed, err := url.Parse(raw)
		if err != nil {
			if at := strings.IndexAny(raw, "?#"); at >= 0 {
				return raw[:at] + "?[redacted]"
			}
			return "[invalid URL]"
		}
		parsed.User = nil
		if parsed.RawQuery != "" {
			parsed.RawQuery = "[redacted]"
		}
		if parsed.Fragment != "" {
			parsed.Fragment = "[redacted]"
		}
		return parsed.String()
	})
	value = secretPattern.ReplaceAllString(value, "${1}=[redacted]")
	value = opaquePattern.ReplaceAllString(value, "[encoded data omitted]")
	// JSON/array payloads are not diagnostics, even when passed as a scalar string.
	if at := strings.IndexAny(value, "{["); at >= 0 && strings.ContainsAny(value[at:], "\"}") {
		value = value[:at] + "[structured payload omitted]"
	}
	return truncate(value, max)
}
func sensitiveKey(key string) bool {
	canonical := strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, key)
	for _, word := range []string{"token", "password", "passwd", "secret", "authorization", "cookie", "apikey", "license", "base64", "dataurl", "credential"} {
		if strings.Contains(canonical, word) {
			return true
		}
	}
	switch canonical {
	case "project", "projectdata", "recovery", "profile", "args", "arguments", "params", "parameters", "payload", "body", "request", "response", "model", "modeldata", "image", "imagebytes", "texture", "pixels", "data", "buffer", "content":
		return true
	}
	for _, word := range []string{"payload", "arguments", "recovery", "rawproject", "rawargs", "requestbody", "responsebody"} {
		if strings.Contains(canonical, word) {
			return true
		}
	}
	return false
}
func sanitize(event Event) Event {
	out := Event{Timestamp: time.Now().UTC().Format(time.RFC3339Nano), Level: strings.ToLower(strings.TrimSpace(event.Level)), Category: cleanText(event.Category, 96), Event: cleanText(event.Event, 96), Message: cleanText(event.Message, 3072), Context: map[string]any{}}
	switch out.Level {
	case "debug", "info", "warn", "error":
	case "warning":
		out.Level = "warn"
	default:
		out.Level = "info"
	}
	keys := make([]string, 0, len(event.Context))
	for key := range event.Context {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		if len(out.Context) >= 32 {
			break
		}
		if sensitiveKey(key) {
			continue
		}
		safeKey := cleanText(key, 64)
		if safeKey == "" {
			continue
		}
		switch value := event.Context[key].(type) {
		case nil:
			out.Context[safeKey] = nil
		case bool:
			out.Context[safeKey] = value
		case string:
			maximum := 512
			if strings.EqualFold(key, "stack") {
				maximum = 2048
			}
			out.Context[safeKey] = cleanText(value, maximum)
		case json.Number:
			if number, err := value.Float64(); err == nil && !math.IsNaN(number) && !math.IsInf(number, 0) {
				out.Context[safeKey] = number
			}
		case float64:
			if !math.IsNaN(value) && !math.IsInf(value, 0) {
				out.Context[safeKey] = value
			}
		case float32:
			if !math.IsNaN(float64(value)) && !math.IsInf(float64(value), 0) {
				out.Context[safeKey] = value
			}
		case int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64:
			out.Context[safeKey] = value
		}
	}
	if len(out.Context) == 0 {
		out.Context = nil
	}
	return out
}
