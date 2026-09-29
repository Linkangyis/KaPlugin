package filestore

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestAtomicExportAndTicketHandle(t *testing.T) {
	data := t.TempDir()
	static := t.TempDir()
	s, err := New(data, "http://127.0.0.1:1", static)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	one, err := s.Export(bytes.NewBufferString("first"), "part.svg", "", false)
	if err != nil {
		t.Fatal(err)
	}
	two, err := s.Export(bytes.NewBufferString("second"), "part.svg", "", false)
	if err != nil || one.Path == two.Path {
		t.Fatal("default names must be unique")
	}
	_, err = s.Export(bytes.NewBufferString("wrong"), "part.svg", one.Path, false)
	var failure *Error
	if !errors.As(err, &failure) || failure.Code != "OUTPUT_EXISTS" {
		t.Fatalf("overwrite accepted: %v", err)
	}
	value, _ := os.ReadFile(one.Path)
	if string(value) != "first" {
		t.Fatal("original overwritten")
	}
	_, err = s.Export(bytes.NewBufferString("updated"), "part.svg", one.Path, true)
	if err != nil {
		t.Fatal(err)
	}
	value, _ = os.ReadFile(one.Path)
	if string(value) != "updated" {
		t.Fatal("explicit overwrite failed")
	}
	ticket, err := s.Import(one.Path)
	if err != nil || ticket.Size != 7 || ticket.Mime != "image/svg+xml" {
		t.Fatalf("bad ticket: %+v %v", ticket, err)
	}
	_, err = s.Export(bytes.NewBufferString("x"), "index.html", filepath.Join(static, "index.html"), true)
	if err == nil {
		t.Fatal("static root may not be overwritten")
	}
}
func TestProtectedAndDevicePaths(t *testing.T) {
	for _, path := range []string{`D:\XListCom\EditorMOX\Ht\new`, `d:\xlistcom\editormox\ht\backApp`, `\\server\share\file`, `\\?\D:\test`, `D:\test:stream`, `D:\foo.\bar`} {
		if _, err := SafeWriteDirectory(path); err == nil {
			t.Errorf("accepted unsafe path %s", path)
		}
	}
	for _, name := range []string{"CON.json", "NUL", "LPT1.csv", "../file.json", "bad:.png", "bad ."} {
		if ValidateName(name) == nil {
			t.Errorf("accepted invalid name %s", name)
		}
	}
	if _, err := SafeWriteDirectory(t.TempDir()); err != nil {
		t.Fatal(err)
	}
}
