package filestore

import (
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync/atomic"
)

// Opening a new writer must not turn arbitrary executable suffixes into valid Save targets.
type formatRegistry struct {
	writers, readers map[string]bool
}

var customFormats atomic.Value // formatRegistry; publish both directions together
var dataSuffix = regexp.MustCompile("^[a-z][a-z0-9]{0,15}$")
var dangerousSuffix = regexp.MustCompile("^(exe|dll|cmd|com|bat|msi|scr|ps1|js|hta|vbs|lnk|reg|url|sys|pif|msc|msix|msu|appx|cpl|chm|inf|ins|isp|wsf|wsh|vbe|jse|scf|sct|gadget|jar|psm1|msp|mst|diagcab|appinstaller|settingcontent-ms|website|py|sh|vba|ocx|drv|ws|ps1xml)$")

func SetExtensionFormats(keys []string) error {
	return SetExtensionFileFormats(keys, nil)
}

func SetExtensionFileFormats(exports, imports []string) error {
	writers, err := suffixSet(exports)
	if err != nil {
		return err
	}
	readers, err := suffixSet(imports)
	if err != nil {
		return err
	}
	customFormats.Store(formatRegistry{writers: writers, readers: readers})
	return nil
}

func suffixSet(keys []string) (map[string]bool, error) {
	values := map[string]bool{}
	for _, k := range keys {
		if !dataSuffix.MatchString(k) || dangerousSuffix.MatchString(k) {
			return nil, fail("INVALID_FORMAT", "扩展名不可用")
		}
		values["."+k] = true
	}
	return values, nil
}
func ExtensionFormat(name string) bool {
	v, _ := customFormats.Load().(formatRegistry)
	return v.writers[strings.ToLower(filepath.Ext(name))]
}

func ImportSuffixes() []string {
	v, _ := customFormats.Load().(formatRegistry)
	keys := make([]string, 0, len(v.readers))
	for suffix := range v.readers {
		keys = append(keys, suffix)
	}
	sort.Strings(keys)
	return keys
}

func importMime(name string) (string, error) {
	ext := strings.ToLower(filepath.Ext(name))
	v, _ := customFormats.Load().(formatRegistry)
	if v.readers[ext] {
		return "application/octet-stream", nil
	}
	if m := mimeTypes[ext]; m != "" {
		return m, nil
	}
	return "", fail("UNSUPPORTED_FILE", "不支持该文件类型，请检查对应的导入扩展是否已启用")
}
