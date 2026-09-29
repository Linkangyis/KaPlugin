package app

import (
	"path/filepath"
	"testing"
)

func TestMCPOptionsAndProtectedData(t *testing.T) {
	opts, err := Parse([]string{"--mcp", "--data-dir", t.TempDir()}, `D:\new\KaPluginEditor.exe`)
	if err != nil || !opts.MCP || opts.Serve {
		t.Fatalf("%+v %v", opts, err)
	}
	if opts.StaticDir != filepath.Clean(`D:\new\static`) {
		t.Fatal(opts.StaticDir)
	}
	if _, err = Parse([]string{"--mcp", "--serve"}, `D:\new\app.exe`); err == nil {
		t.Fatal("conflicting modes accepted")
	}
	if _, err = Parse([]string{"--data-dir", `D:\XListCom\EditorMOX\Ht\data`}, `D:\new\app.exe`); err == nil {
		t.Fatal("protected directory accepted")
	}
}
