package localapi

import (
	"kaplugineditor/internal/filestore"
	"testing"
)

func TestExtensionCatalogIsolation(t *testing.T) {
	for _, s := range []string{
		`[{"name":"kap_export_production","inputSchema":{"type":"object"}}]`,
		`[{"name":"kap_ext_demo","inputSchema":{"type":"object","$ref":"https://invalid.example"}}]`,
		`[{"name":"kap_ext_test_a","inputSchema":{"type":"object"}},{"name":"kap_ext_test_a","inputSchema":{"type":"object"}}]`,
	} {
		if _, err := parseExtensions([]byte(s)); err == nil {
			t.Fatal("invalid catalog accepted")
		}
	}
	c, err := parseExtensions([]byte(`[{"name":"kap_ext_sample_query","inputSchema":{"type":"object","required":["a"],"properties":{"a":{"type":"number"}}}}]`))
	if err != nil || c.Validate("kap_ext_sample_query", map[string]any{"a": 1.0}) != nil || c.Validate("kap_ext_sample_query", nil) == nil {
		t.Fatal("validation", err)
	}
}
func TestExtensionSaves(t *testing.T) {
	defer filestore.SetExtensionFormats(nil)
	for _, s := range []string{"exe", "cmd", "dll", "../", "scr", "lnk", "ps1", "js", "pif"} {
		if filestore.SetExtensionFormats([]string{s}) == nil {
			t.Fatal(s)
		}
	}
	if err := filestore.SetExtensionFormats([]string{"plt"}); err != nil {
		t.Fatal(err)
	}
	if !filestore.ExtensionFormat("s.PLt") {
		t.Fatal("missing writer")
	}
}
