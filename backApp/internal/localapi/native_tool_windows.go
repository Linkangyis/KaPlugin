package localapi

import (
	"context"
	"golang.org/x/sys/windows"
	"os/exec"
	"syscall"
	"unsafe"
)

// Keep helper processes attached to the session. A caller abort or client shutdown
// terminates the job, with no deadline on successful computation.
func executeTool(ctx context.Context, stop <-chan struct{}, cmd *exec.Cmd) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(job)
	limits := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		return err
	}
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	if err = cmd.Start(); err != nil {
		return err
	}
	proc, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(cmd.Process.Pid))
	if err == nil {
		err = windows.AssignProcessToJobObject(job, proc)
		windows.CloseHandle(proc)
	}
	if err != nil {
		// A short-lived helper may already have exited before assignment.
		_ = cmd.Process.Kill()
		if wait := cmd.Wait(); wait == nil || cmd.ProcessState.ExitCode() != 1 {
			return wait
		}
		return err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case result := <-done:
		return result
	case <-stop:
	case <-ctx.Done():
	}
	if err = windows.TerminateJobObject(job, 1); err != nil {
		_ = cmd.Process.Kill()
	}
	<-done
	return context.Canceled
}
