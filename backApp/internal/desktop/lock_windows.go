//go:build windows

package desktop

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

const (
	lockFileExclusive = 0x00000002
	lockFileFailFast  = 0x00000001
	lockPollInterval  = 25 * time.Millisecond
)

var (
	nativeKernel     = syscall.NewLazyDLL("kernel32.dll")
	nativeLockFile   = nativeKernel.NewProc("LockFileEx")
	nativeUnlockFile = nativeKernel.NewProc("UnlockFileEx")
)

type nativeDirectoryLock struct {
	file syscall.Handle
	once sync.Once
	err  error
}

func (lock *nativeDirectoryLock) Close() error {
	lock.once.Do(func() {
		var overlap syscall.Overlapped
		ok, _, err := nativeUnlockFile.Call(uintptr(lock.file), 0, 1, 0, uintptr(unsafe.Pointer(&overlap)))
		if ok == 0 {
			lock.err = err
		}
		lock.err = errors.Join(lock.err, syscall.CloseHandle(lock.file))
	})
	return lock.err
}

func lockNamedDataFile(dataDir, name string) (io.Closer, error) {
	return lockNamedDataFileWithContext(context.Background(), dataDir, name, true)
}

// lockNamedDataFileWithContext opens and locks a named file in dataDir. When
// failImmediately is false the lock is acquired with a cancellable polling
// loop. Windows' blocking LockFileEx form cannot be interrupted by a Go
// context, so polling the fail-fast form is intentional here.
func lockNamedDataFileWithContext(ctx context.Context, dataDir, name string, failImmediately bool) (io.Closer, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if !failImmediately {
		return lockNamedDataFileWaiting(ctx, dataDir, name)
	}
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, err
	}
	path, err := syscall.UTF16PtrFromString(filepath.Join(dataDir, name))
	if err != nil {
		return nil, err
	}
	// Do not allow deleting/replacing the lock file while its handle is held.
	file, err := syscall.CreateFile(path, syscall.GENERIC_READ|syscall.GENERIC_WRITE,
		syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE, nil, syscall.OPEN_ALWAYS, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return nil, fmt.Errorf("无法打开应用数据目录锁：%w", err)
	}
	var overlap syscall.Overlapped
	ok, _, lockErr := nativeLockFile.Call(uintptr(file), 0x00000003 /* exclusive + fail immediately */, 0, 1, 0, uintptr(unsafe.Pointer(&overlap)))
	if ok == 0 {
		_ = syscall.CloseHandle(file)
		return nil, fmt.Errorf("应用数据目录正在被另一个实例使用：%w", lockErr)
	}
	return &nativeDirectoryLock{file: file}, nil
}

// lockNamedDataFileWaiting uses fail-fast LockFileEx calls so a context can
// cancel while another process owns the byte range.
func lockNamedDataFileWaiting(ctx context.Context, dataDir, name string) (io.Closer, error) {
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, err
	}
	path, err := syscall.UTF16PtrFromString(filepath.Join(dataDir, name))
	if err != nil {
		return nil, err
	}
	file, err := syscall.CreateFile(path, syscall.GENERIC_READ|syscall.GENERIC_WRITE,
		syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE, nil, syscall.OPEN_ALWAYS, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return nil, fmt.Errorf("cannot open launch lock: %w", err)
	}
	for {
		var overlap syscall.Overlapped
		ok, _, lockErr := nativeLockFile.Call(uintptr(file), lockFileExclusive|lockFileFailFast, 0, 1, 0, uintptr(unsafe.Pointer(&overlap)))
		if ok != 0 {
			return &nativeDirectoryLock{file: file}, nil
		}
		if !isLockBusy(lockErr) {
			_ = syscall.CloseHandle(file)
			return nil, fmt.Errorf("launch lock failed: %w", lockErr)
		}
		timer := time.NewTimer(lockPollInterval)
		select {
		case <-ctx.Done():
			timer.Stop()
			_ = syscall.CloseHandle(file)
			return nil, ctx.Err()
		case <-timer.C:
		}
	}
}

func isLockBusy(err error) bool {
	if errno, ok := err.(syscall.Errno); ok {
		return errno == syscall.Errno(33) || errno == syscall.Errno(158)
	}
	return false
}

// LockDataDirectory holds the process-wide instance lock until Close.
func LockDataDirectory(dataDir string) (io.Closer, error) {
	return lockNamedDataFile(dataDir, ".instance.lock")
}

// LockLaunchDirectory serializes GUI launch attempts for one data directory.
// Windows releases the underlying handle automatically if the owner crashes.
func LockLaunchDirectory(ctx context.Context, dataDir string) (io.Closer, error) {
	return lockNamedDataFileWithContext(ctx, dataDir, ".launch.lock", false)
}
