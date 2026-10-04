package filestore

import (
	"bytes"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"
)

// Generates each io.Copy buffer in place: the large-export regression does not
// allocate an in-memory 280 MiB file merely to exercise streaming.
type repeatedExportBytes struct{}

func TestProductionArtworkFormatsWriteActualFiles(t *testing.T) {
	s, err := New(t.TempDir(), "http://127.0.0.1:1", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, sample := range []struct {
		name, mime string
		data       []byte
	}{
		{"CUT.ai", "application/postscript", []byte("%!PS-Adobe-3.0 EPSF-3.0\n%%EOF\n")},
		{"CUT.cdr", "application/vnd.corel-draw", []byte{'R', 'I', 'F', 'F', 4, 0, 0, 0, 'C', 'D', 'R', 'X'}},
		{"print-front.tif", "image/tiff", []byte{'I', 'I', 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0}},
		{"print-back.TIFF", "image/tiff", []byte{'I', 'I', 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0}},
	} {
		mime, err := Mime(sample.name)
		if err != nil || mime != sample.mime {
			t.Fatalf("mime %s: %s %v", sample.name, mime, err)
		}
		saved, err := s.Export(bytes.NewReader(sample.data), sample.name, "", false)
		if err != nil {
			t.Fatal(err)
		}
		actual, err := os.ReadFile(saved.Path)
		if err != nil || !bytes.Equal(actual, sample.data) || saved.Size != int64(len(sample.data)) {
			t.Fatalf("write %s: %v", sample.name, err)
		}
	}
	if mime, err := Mime("CUT.CDR"); err != nil || mime != "application/vnd.corel-draw" {
		t.Fatalf("compatible CDR MIME: %q %v", mime, err)
	}
}

func TestVideoMP4ExportIsAtomicAndKeepsOverwriteProtection(t *testing.T) {
	s, err := New(t.TempDir(), "http://127.0.0.1:1", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	data := []byte{0, 0, 0, 24, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm', 0, 0, 0, 0, 'i', 's', 'o', 'm', 'a', 'v', 'c', '1'}
	result, err := s.Export(bytes.NewReader(data), "装配视频.mp4", "", false)
	if err != nil {
		t.Fatal(err)
	}
	actual, err := os.ReadFile(result.Path)
	if err != nil || !bytes.Equal(actual, data) || filepath.Ext(result.Path) != ".mp4" {
		t.Fatalf("MP4 write corrupted: %+v %v", result, err)
	}
	if mime, err := Mime("MOVIE.MP4"); err != nil || mime != "video/mp4" {
		t.Fatalf("wrong MIME: %q %v", mime, err)
	}
	_, err = s.Export(bytes.NewReader([]byte("replacement")), "装配视频.mp4", result.Path, false)
	var failure *Error
	if !errors.As(err, &failure) || failure.Code != "OUTPUT_EXISTS" {
		t.Fatalf("overwrite guard lost: %v", err)
	}
	actual, _ = os.ReadFile(result.Path)
	if !bytes.Equal(actual, data) {
		t.Fatal("MP4 overwritten without permission")
	}
}

func (repeatedExportBytes) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = 0x5a
	}
	return len(p), nil
}

func TestLargeExportStreamsAndImportLimitStaysSmall(t *testing.T) {
	s, err := New(t.TempDir(), "http://127.0.0.1:1", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	const size int64 = 280 << 20
	saved, err := s.Export(io.LimitReader(repeatedExportBytes{}, size), "production.zip", "", false)
	if err != nil || saved.Size != size {
		t.Fatalf("large streamed export failed: %+v %v", saved, err)
	}
	file, err := os.Open(saved.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || info.Size() != size {
		t.Fatalf("incomplete file: %+v %v", info, err)
	}
	for _, offset := range []int64{0, size - 16} {
		buffer := make([]byte, 16)
		if _, err := file.ReadAt(buffer, offset); err != nil || !bytes.Equal(buffer, bytes.Repeat([]byte{0x5a}, 16)) {
			t.Fatalf("stream data changed at %d: %x %v", offset, buffer, err)
		}
	}
	_, err = s.Import(saved.Path)
	var failure *Error
	if !errors.As(err, &failure) || failure.Code != "FILE_TOO_LARGE" || MaxBytes != 256<<20 {
		t.Fatalf("large production exports must not relax project/image imports: %v", err)
	}
}

func TestOversizeExportIsAtomicAndCleansTemporaryFile(t *testing.T) {
	s, err := New(t.TempDir(), "http://127.0.0.1:1", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	existing, err := s.Export(bytes.NewBufferString("original"), "production.zip", "", false)
	if err != nil {
		t.Fatal(err)
	}
	// Exercise the same limit+1 path without writing a 2 GiB test fixture.
	_, err = s.exportLimited(io.LimitReader(repeatedExportBytes{}, 17), "production.zip", existing.Path, true, 16)
	var failure *Error
	if !errors.As(err, &failure) || failure.Code != "FILE_TOO_LARGE" {
		t.Fatalf("expected size rejection: %v", err)
	}
	value, err := os.ReadFile(existing.Path)
	if err != nil || string(value) != "original" {
		t.Fatalf("oversized replacement destroyed existing output: %q %v", value, err)
	}
	entries, err := os.ReadDir(s.ExportsDir())
	if err != nil || len(entries) != 1 || entries[0].Name() != filepath.Base(existing.Path) {
		t.Fatalf("temporary output leaked: %+v %v", entries, err)
	}
	if MaxExportBytes != 2<<30 {
		t.Fatal("export limit differs from advertised 2 GiB")
	}
}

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
