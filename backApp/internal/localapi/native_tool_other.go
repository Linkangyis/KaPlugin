//go:build !windows

package localapi

import (
	"context"
	"errors"
	"os/exec"
)

func executeTool(context.Context, <-chan struct{}, *exec.Cmd) error {
	return errors.New("unsupported platform")
}
