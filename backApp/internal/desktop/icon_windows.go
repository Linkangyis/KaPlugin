//go:build windows

package desktop

import "syscall"

var (
	iconKernel       = syscall.NewLazyDLL("kernel32.dll")
	iconModuleHandle = iconKernel.NewProc("GetModuleHandleW")
	iconLoadImage    = nativeUser.NewProc("LoadImageW")
	iconSendMessage  = nativeUser.NewProc("SendMessageW")
	iconSystemMetric = nativeUser.NewProc("GetSystemMetrics")
)

// Resource 1 is embedded by build.ps1. LR_SHARED keeps resource icon handles
// owned by Windows; this function is called only in the visible desktop mode.
func applyApplicationIcons(hwnd uintptr) {
	module, _, _ := iconModuleHandle.Call(0)
	for _, spec := range []struct{ kind, xMetric, yMetric, fallback uintptr }{
		{0, 49, 50, 16}, // ICON_SMALL / SM_CXSMICON / SM_CYSMICON
		{1, 11, 12, 32}, // ICON_BIG / SM_CXICON / SM_CYICON
	} {
		width, _, _ := iconSystemMetric.Call(spec.xMetric)
		height, _, _ := iconSystemMetric.Call(spec.yMetric)
		if width == 0 {
			width = spec.fallback
		}
		if height == 0 {
			height = spec.fallback
		}
		icon, _, _ := iconLoadImage.Call(module, 1, 1, width, height, 0x8000)
		if icon != 0 {
			iconSendMessage.Call(hwnd, 0x0080, spec.kind, icon)
		}
	}
}
