//go:build !windows

package localapi

import (
	"errors"
	"os/exec"
)

func runExtensionProcess(cmd *exec.Cmd) error {
	return errors.New("仅 Windows 桌面支持本机转换程序")
}
