package localapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
)

func sourceURL(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Hostname() == "" || u.Fragment != "" {
		return nil, errors.New("目录地址无效")
	}
	local := u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1"
	if u.Scheme != "https" && !(local && u.Scheme == "http") {
		return nil, errors.New("扩展目录只支持 HTTPS 或本机测试源")
	}
	return u, nil
}

// Only explicit UI requests reach this route. Never forward a bridge token, cookies or project data.
func fetchExtension(w http.ResponseWriter, r *http.Request, db *sql.DB) error {
	var request struct {
		Source string `json:"source"`
		URL    string `json:"url"`
	}
	if err := readJSON(w, r, &request); err != nil {
		return err
	}
	const official = "https://raw.githubusercontent.com/Linkangyis/KaPluginExtensionRegistry/main/index.json"
	sources := []string{official}
	var stored []byte
	err := db.QueryRow("SELECT v FROM extension_data WHERE k='state:sources'").Scan(&stored)
	if err == nil {
		if json.Unmarshal(stored, &sources) != nil {
			return errors.New("扩展源配置无效")
		}
	} else if err != sql.ErrNoRows {
		return err
	}
	ok := false
	for _, s := range sources {
		if s == request.Source {
			ok = true
			break
		}
	}
	if !ok {
		return errors.New("请先在扩展中心保存扩展源")
	}
	origin, err := sourceURL(request.Source)
	if err != nil {
		return err
	}
	target, err := sourceURL(request.URL)
	if err != nil {
		return err
	}
	github := origin.Hostname() == "raw.githubusercontent.com" || origin.Hostname() == "github.com"
	allowed := func(u *url.URL) bool {
		if u.User != nil {
			return false
		}
		if u.Scheme == origin.Scheme && u.Host == origin.Host {
			return true
		}
		if !github || u.Scheme != "https" || u.Port() != "" {
			return false
		}
		switch u.Hostname() {
		case "github.com", "raw.githubusercontent.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com":
			return true
		}
		return false
	}
	if !allowed(target) {
		return errors.New("扩展下载地址与目录来源不匹配")
	}
	local := origin.Scheme == "http"
	tr := &http.Transport{DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(address)
		if err != nil {
			return nil, err
		}
		ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		if err != nil {
			return nil, err
		}
		var dial net.Dialer
		for _, ip := range ips {
			ip = ip.Unmap()
			if local {
				if !ip.IsLoopback() {
					continue
				}
			} else if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() || netip.MustParsePrefix("100.64.0.0/10").Contains(ip) {
				continue
			}
			conn, err := dial.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
			if err == nil {
				return conn, nil
			}
		}
		return nil, errors.New("目录不可达")
	}}
	defer tr.CloseIdleConnections()
	client := &http.Client{Transport: tr, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) > 6 || !allowed(req.URL) {
			return errors.New("下载重定向无效")
		}
		req.Header.Del("Referer")
		return nil
	}}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, target.String(), nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "KaPlugin-ExtensionCenter/"+AppVersion)
	response, err := client.Do(req)
	if err != nil {
		return errors.New("无法访问扩展源，请检查地址或网络")
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		return errors.New("扩展源返回 " + response.Status)
	}
	if strings.HasPrefix(response.Header.Get("Content-Type"), "text/html") {
		return errors.New("需要 JSON 目录或扩展包直链")
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, err = io.Copy(w, response.Body)
	return err
}
