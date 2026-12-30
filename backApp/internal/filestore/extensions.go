package filestore

import (
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
)

// Opening a new writer must not turn arbitrary executable suffixes into valid Save targets.
var customFormats atomic.Value
var dataSuffix = regexp.MustCompile("^[a-z][a-z0-9]{0,15}$")
var dangerousSuffix = regexp.MustCompile("^(exe|dll|cmd|com|bat|msi|scr|ps1|js|hta|vbs|lnk|reg|url|sys|pif|msc|msix|msu|appx|cpl|chm|inf|ins|isp|wsf|wsh|vbe|jse|scf|sct|gadget|jar|psm1|msp|mst|diagcab|appinstaller|settingcontent-ms|website|py|sh|vba|ocx|drv|ws|ps1xml)$")

func SetExtensionFormats(keys []string) error {
	values := map[string]bool{}
	for _, k := range keys {
		if !dataSuffix.MatchString(k) || dangerousSuffix.MatchString(k) {
			return fail("INVALID_FORMAT", "扩展名不可用")
		}
		values["."+k] = true
	}
	customFormats.Store(values)
	return nil
}
func ExtensionFormat(name string) bool {
	v, _ := customFormats.Load().(map[string]bool)
	return v[strings.ToLower(filepath.Ext(name))]
}
