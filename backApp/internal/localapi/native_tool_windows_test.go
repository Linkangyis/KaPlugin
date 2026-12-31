package localapi

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNativeStreamHelper(t *testing.T) {
	if len(os.Args) < 4 || os.Args[2] != "--" {
		return
	}
	data, err := io.ReadAll(os.Stdin)
	resource, readErr := os.ReadFile("data/help.dat")
	if err != nil || readErr != nil {
		os.Exit(18)
	}
	os.Stdout.Write(data)
	os.Stderr.Write(append(resource, os.Args[3]...))
	os.Exit(7)
}
func TestNativeToolTransport(t *testing.T) {
	h := newTestHost(t)
	for _, name := range []string{"../bin/run.exe", "bad\\path", "c:/tmp/x.exe", "/run.exe", "bin/./x", "bin/NUL.exe", "a//b", "file:stream"} {
		if nativePath(name) {
			t.Fatal(name)
		}
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	f, err := os.Open(exe)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	m, _ := z.Create("extension.json")
	fmt.Fprint(m, `{"id":"test.example","permissions":["native.run"],"files":["bin/echo.exe","data/help.dat"],"contributes":{"nativeTools":[{"id":"echo","executable":"bin/echo.exe","args":["-test.run=^TestNativeStreamHelper$","--"],"allowArgs":true,"files":["data/help.dat"]},{"id":"fixed","executable":"bin/echo.exe"}]}}`)
	res, _ := z.Create("data/help.dat")
	fmt.Fprint(res, "fixture-")
	binaryFile, _ := z.CreateHeader(&zip.FileHeader{Name: "bin/echo.exe", Method: zip.Store})
	if _, err = io.Copy(binaryFile, f); err != nil {
		t.Fatal(err)
	}
	if err = z.Close(); err != nil {
		t.Fatal(err)
	}
	digest := fmt.Sprintf("%x", sha256.Sum256(buf.Bytes()))
	post := func(path string, body []byte) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", h.info.BaseURL+"/__kap/extensions/"+path, bytes.NewReader(body))
		w := httptest.NewRecorder()
		h.extensionHTTP(w, r)
		return w
	}
	if w := post("package?key="+digest, buf.Bytes()); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	var input bytes.Buffer
	args, _ := json.Marshal([]string{"hello world"})
	binary.Write(&input, binary.LittleEndian, uint32(len(args)))
	input.Write(args)
	data := []byte{0, 255, 10, 13, 0, 3}
	input.Write(data)
	base := "native?key=" + digest + "&extension=test.example&tool="
	if w := post(base+"echo", input.Bytes()); w.Code == 200 {
		t.Fatal("missing grant")
	}
	set := func(enabled bool) {
		s := fmt.Sprintf(`[{"manifest":{"id":"test.example"},"digest":"%s","enabled":%t,"trusted":true,"grants":["native.run"]}]`, digest, enabled)
		if w := post("state?key=installed", []byte(s)); w.Code != 200 {
			t.Fatal(w.Body.String())
		}
	}
	set(true)
	for _, q := range []string{"undeclared", "../bin/echo.exe", "fixed"} {
		if w := post(base+q, input.Bytes()); w.Code == 200 {
			t.Fatal("permitted", q)
		}
	}
	result := post(base+"echo", input.Bytes())
	if result.Code != 200 {
		t.Fatal(result.Body.String())
	}
	var streams [5][]byte
	for result.Body.Len() > 0 {
		head := result.Body.Next(5)
		if len(head) != 5 || head[0] > 4 {
			t.Fatal("stream header")
		}
		streams[head[0]] = append(streams[head[0]], result.Body.Next(int(binary.LittleEndian.Uint32(head[1:])))...)
	}
	if !bytes.Equal(streams[1], data) || string(streams[2]) != "fixture-hello world" || !bytes.Equal(streams[3], []byte{7, 0, 0, 0}) {
		t.Fatalf("transport: %q", streams)
	}
	set(false)
	if w := post(base+"echo", input.Bytes()); w.Code == 200 {
		t.Fatal("inactive")
	}
	set(true)
	if err = os.WriteFile(filepath.Join(h.paths.view().Effective.Extensions, digest+".kaext"), []byte("modified"), 0600); err != nil {
		t.Fatal(err)
	}
	if w := post(base+"echo", input.Bytes()); w.Code == 200 || !strings.Contains(w.Body.String(), "digest") {
		t.Fatal("modified package")
	}
}
