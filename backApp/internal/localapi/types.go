package localapi

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"kaplugineditor/internal/filestore"
)

const AppName = "KaPluginEditor"
const AppVersion = "0.1.1"

type BridgeError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Details any    `json:"details,omitempty"`
}

func (e *BridgeError) Error() string            { return e.Message }
func Failure(code, message string) *BridgeError { return &BridgeError{Code: code, Message: message} }
func AsError(err error) *BridgeError {
	var failure *BridgeError
	if errors.As(err, &failure) {
		return failure
	}
	var fileError *filestore.Error
	if errors.As(err, &fileError) {
		return Failure(fileError.Code, fileError.Message)
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return Failure("TIMEOUT", "请求超时；已发送的命令不会重放")
	}
	if errors.Is(err, context.Canceled) {
		return Failure("CANCELLED", "请求已取消；已发送的命令不会重放")
	}
	return Failure("INTERNAL_ERROR", err.Error())
}

type CallResult struct {
	Result json.RawMessage `json:"result,omitempty"`
	Error  *BridgeError    `json:"error,omitempty"`
}

func randomID() string {
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}
