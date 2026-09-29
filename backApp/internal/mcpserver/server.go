package mcpserver

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"image/png"
	"io"
	"kaplugineditor/internal/localapi"
	"net/http"
	"os"
	"sync"
)

type Options struct{ StaticDir, DataDir string }

func toolResult(result localapi.CallResult) *mcp.CallToolResult {
	return toolResultForTool("", result)
}
func toolResultForTool(name string, result localapi.CallResult) *mcp.CallToolResult {
	var output any
	if result.Error != nil {
		output = map[string]any{"error": result.Error}
	} else if len(result.Result) > 0 {
		if json.Unmarshal(result.Result, &output) != nil {
			result.Error = localapi.Failure("INVALID_RESULT", "编辑器返回无效JSON")
			output = map[string]any{"error": result.Error}
		}
	} else {
		output = map[string]any{}
	}
	var preview *mcp.ImageContent
	if (name == "kap_preview_image" || name == "kap_preview_texture") && result.Error == nil {
		if object, ok := output.(map[string]any); ok {
			payload, exists := object["_mcpImage"]
			delete(object, "_mcpImage")
			if exists {
				image, ok := payload.(map[string]any)
				encoded, _ := image["data"].(string)
				mime, _ := image["mimeType"].(string)
				var decodeError error
				if !ok || mime != "image/png" || len(encoded) == 0 || len(encoded) > 12<<20 {
					decodeError = errors.New("invalid preview envelope")
				} else {
					var decoded []byte
					decoded, decodeError = base64.StdEncoding.DecodeString(encoded)
					if decodeError == nil {
						config, err := png.DecodeConfig(bytes.NewReader(decoded))
						if err != nil || config.Width < 1 || config.Height < 1 || config.Width > 4096 || config.Height > 4096 {
							decodeError = errors.New("invalid PNG preview")
						} else {
							preview = &mcp.ImageContent{MIMEType: mime, Data: decoded}
						}
					}
				}
				if decodeError != nil {
					result.Error = localapi.Failure("INVALID_RESULT", "预览图数据无效或超过限制")
					output = map[string]any{"error": result.Error}
				}
			}
		}
	}
	if object, ok := output.(map[string]any); ok {
		if _, exists := object["_mcpImage"]; exists {
			delete(object, "_mcpImage")
			result.Error = localapi.Failure("INVALID_RESULT", "只有明确的图像预览工具可以返回内嵌图片")
			output = map[string]any{"error": result.Error}
		}
	}
	data, _ := json.Marshal(output)
	content := []mcp.Content{&mcp.TextContent{Text: string(data)}}
	if preview != nil {
		content = append(content, preview)
	}
	return &mcp.CallToolResult{Content: content, StructuredContent: output, IsError: result.Error != nil}
}
func New(catalog *localapi.Catalog, call func(context.Context, string, map[string]any) localapi.CallResult) *mcp.Server {
	server := mcp.NewServer(&mcp.Implementation{Name: "kaplugin-editor-local", Version: localapi.AppVersion}, &mcp.ServerOptions{Instructions: "操作本机通用卡纸产品编辑器。请先手动打开KaPluginEditor客户端；工具不会自动弹窗。先查询项目与稳定对象ID；写入携带projectId及expectedRevision。所有写入串行；超时或断线后不自动重放。二进制通过本机资源通道传输，导出返回实际文件路径。"})
	for _, tool := range catalog.Tools {
		server.AddTool(tool, func(ctx context.Context, request *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			args := map[string]any{}
			if len(request.Params.Arguments) > 0 {
				if err := json.Unmarshal(request.Params.Arguments, &args); err != nil {
					return toolResult(localapi.CallResult{Error: localapi.Failure("INVALID_ARGUMENT", "参数须为JSON对象")}), nil
				}
			}
			if err := catalog.Validate(request.Params.Name, args); err != nil {
				return toolResult(localapi.CallResult{Error: localapi.AsError(err)}), nil
			}
			bounded, cancel := context.WithTimeout(ctx, localapi.CallTimeout)
			defer cancel()
			return toolResultForTool(request.Params.Name, call(bounded, request.Params.Name, args)), nil
		})
	}
	return server
}
func proxy(ctx context.Context, dataDir, name string, args map[string]any) localapi.CallResult {
	info, ok := localapi.Discover(ctx, dataDir)
	if !ok {
		return localapi.CallResult{Error: localapi.Failure("EDITOR_NOT_STARTED", "请先手动打开KaPluginEditor客户端")}
	}
	var result localapi.CallResult
	err := localapi.RequestJSON(ctx, info, http.MethodPost, "/__kap/call", map[string]any{"name": name, "arguments": args}, &result)
	if err != nil {
		if ctx.Err() != nil {
			return localapi.CallResult{Error: localapi.AsError(ctx.Err())}
		}
		return localapi.CallResult{Error: localapi.Failure("EDITOR_OFFLINE", "本机连接中断；请求可能已执行，不会自动重放")}
	}
	return result
}

// EOF must cancel in-flight proxy work before Server.Run waits for handlers.
type cancellingReader struct {
	reader  *bufio.Reader
	pending []byte
	cancel  context.CancelFunc
	once    sync.Once
}

func (r *cancellingReader) Read(buffer []byte) (int, error) {
	if len(r.pending) == 0 {
		line, err := r.reader.ReadBytes('\n')
		if err != nil {
			r.once.Do(r.cancel)
			if len(line) == 0 {
				return 0, err
			}
			if err == io.EOF {
				line = append(line, '\n')
			}
		}
		r.pending = line
	}
	n := copy(buffer, r.pending)
	r.pending = r.pending[n:]
	return n, nil
}
func (r *cancellingReader) Close() error { r.once.Do(r.cancel); return nil }

type stdoutWriter struct{ io.Writer }

func (stdoutWriter) Close() error { return nil }
func Run(ctx context.Context, options Options) error {
	catalog, err := localapi.LoadCatalog(options.StaticDir)
	if err != nil {
		return err
	}
	connection, cancel := context.WithCancel(ctx)
	defer cancel()
	reader := &cancellingReader{reader: bufio.NewReader(os.Stdin), cancel: cancel}
	server := New(catalog, func(ctx context.Context, name string, args map[string]any) localapi.CallResult {
		return proxy(ctx, options.DataDir, name, args)
	})
	err = server.Run(connection, &mcp.IOTransport{Reader: reader, Writer: stdoutWriter{os.Stdout}})
	if errors.Is(err, context.Canceled) {
		return nil
	}
	return err
}
