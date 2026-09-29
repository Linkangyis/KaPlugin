package localapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func discoveryPath(dataDir string) string { return filepath.Join(dataDir, "session.json") }
func WriteDiscovery(dataDir string, info SessionInfo) error {
	data, _ := json.MarshalIndent(info, "", "  ")
	file, err := os.CreateTemp(dataDir, ".session-*.json")
	if err != nil {
		return err
	}
	name := file.Name()
	defer os.Remove(name)
	if err = file.Chmod(0600); err == nil {
		_, err = file.Write(data)
	}
	if err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(name, discoveryPath(dataDir))
}
func ReadDiscovery(dataDir string) (SessionInfo, error) {
	var info SessionInfo
	file, err := os.Open(discoveryPath(dataDir))
	if err != nil {
		return info, Failure("EDITOR_NOT_STARTED", "请先手动打开KaPluginEditor客户端")
	}
	defer file.Close()
	if err = json.NewDecoder(io.LimitReader(file, 16385)).Decode(&info); err != nil {
		return info, Failure("EDITOR_NOT_STARTED", "客户端发现信息无效，请重启客户端")
	}
	u, err := url.Parse(info.BaseURL)
	if err != nil || u.Scheme != "http" || u.Hostname() != "127.0.0.1" || u.Port() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || info.AppName != AppName || info.ProtocolVersion != 1 || len(info.Token) < 20 || len(info.InstanceID) < 20 {
		return SessionInfo{}, Failure("EDITOR_NOT_STARTED", "客户端发现信息不匹配")
	}
	return info, nil
}
func RemoveDiscovery(dataDir string, info SessionInfo) {
	existing, err := ReadDiscovery(dataDir)
	if err == nil && existing.InstanceID == info.InstanceID {
		_ = os.Remove(discoveryPath(dataDir))
	}
}
func RequestJSON(ctx context.Context, info SessionInfo, method, path string, input, output any) error {
	var body io.Reader
	if input != nil {
		encoded, err := json.Marshal(input)
		if err != nil {
			return err
		}
		body = bytes.NewReader(encoded)
	}
	r, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(info.BaseURL, "/")+path, body)
	if err != nil {
		return err
	}
	r.Header.Set("Authorization", "Bearer "+info.Token)
	r.Header.Set("Content-Type", "application/json")
	client := &http.Client{Transport: &http.Transport{Proxy: nil}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	defer client.CloseIdleConnections()
	response, err := client.Do(r)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		return fmt.Errorf("本机服务返回HTTP %d", response.StatusCode)
	}
	if output == nil {
		_, err = io.Copy(io.Discard, io.LimitReader(response.Body, jsonLimit))
		return err
	}
	return json.NewDecoder(io.LimitReader(response.Body, jsonLimit)).Decode(output)
}
func Discover(ctx context.Context, dataDir string) (SessionInfo, bool) {
	info, err := ReadDiscovery(dataDir)
	if err != nil {
		return SessionInfo{}, false
	}
	probe, cancel := context.WithTimeout(ctx, 800*time.Millisecond)
	defer cancel()
	var status struct {
		InstanceID string `json:"instanceId"`
	}
	if RequestJSON(probe, info, http.MethodGet, "/__kap/status", nil, &status) != nil || status.InstanceID != info.InstanceID {
		return SessionInfo{}, false
	}
	return info, true
}
