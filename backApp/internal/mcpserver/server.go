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
	"time"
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
	if (name == "kap_preview_image" || name == "kap_preview_texture" || name == "kap_preview_tutorial") && result.Error == nil {
		if object, ok := output.(map[string]any); ok {
			payload, exists := object["_mcpImage"]
			delete(object, "_mcpImage")
			if exists {
				image, ok := payload.(map[string]any)
				encoded, _ := image["data"].(string)
				mime, _ := image["mimeType"].(string)
				var decodeError error
				if !ok || mime != "image/png" || len(encoded) == 0 || len(encoded) > 16<<20 {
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

const workflowInstructions = `KaPlugin Editor，本机毫米工程，XYZ 欧拉角（度），世界 Y 向上。先用 kap_scene_query 取活动 projectId、revision、零件 ID，按需查 includeEdges、includeJoints 或 includeGeometry。用 kap_tool_search 按 query/names 筛选工具，stageable:true 仅查可组合写入，includeSchema:true 查精确参数。
每个模块用一次 kap_edit_stage，传 projectId、expectedRevision、label、commands，可指定唯一 requestId。阶段最多 50 条，失败整体回滚，成功只增加一个版本。kap_batch 用于更大事务。不要用整包导入或显隐动画冒充逐层制作。子命令省略工程和版本，as:"wall" 命名后用 {"$ref":"wall"} 或 {"$ref":"wall.partId"} 引用已声明输出，{"$code":"P01"} 解析唯一板号。不能跨阶段引用别名。
新板可在同层用 kap_connector_create 创建真实正交插舌、槽和接头，edgeCenter 为 A 局部根部中心，也可传 edgeIndex 与 offset。已有插舌先 kap_projection_preview。kap_stage_preview 只试算，不可沿用试算 ID。失败查看 details.index（从 0 起）、name、cause、hint。CONNECTOR_CONTACT 给出 requiredWorldTranslation。断线或重复请求先用 kap_stage_status 和 kap_scene_query 核对提交，绝不自动重放写入。
工具说明标示可否组合。视图、查询、导入导出、历史和检查独立调用。kap_preview_image 返回图片，kap_view_focus 调整视口。按板材分组，kap_layout_pack 可放在阶段最后。完成设计后 kap_production_preflight 核对 result.valid，kap_export_formats 查询格式。长任务可 background:true，查对应 status/cancel，完成后核对实际路径，不默认覆盖。排错用 kap_diagnostics_read。客户端需已启动。`

func New(catalog *localapi.Catalog, call func(context.Context, string, map[string]any) localapi.CallResult) *mcp.Server {
	server := mcp.NewServer(&mcp.Implementation{Name: "kaplugin-editor-local", Version: localapi.AppVersion}, &mcp.ServerOptions{Instructions: workflowInstructions})
	addCatalog(server, catalog, call)
	return server
}
func addCatalog(server *mcp.Server, catalog *localapi.Catalog, call func(context.Context, string, map[string]any) localapi.CallResult) {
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
			bounded, cancel := localapi.CallContext(ctx, request.Params.Name)
			defer cancel()
			return toolResultForTool(request.Params.Name, call(bounded, request.Params.Name, args)), nil
		})
	}
}
func watchExtensions(ctx context.Context, dir string, server *mcp.Server) {
	var prev string
	var names []string
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		c, err := localapi.ExtensionCatalog(ctx, dir, prev)
		if err != nil || c != nil {
			if len(names) > 0 {
				server.RemoveTools(names...)
			}
			names = nil
			prev = ""
			if c != nil {
				prev = c.Hash
				for _, tool := range c.Tools {
					names = append(names, tool.Name)
				}
				addCatalog(server, c, func(ctx context.Context, name string, args map[string]any) localapi.CallResult {
					return proxy(ctx, dir, name, args)
				})
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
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
	go watchExtensions(connection, options.DataDir, server)
	err = server.Run(connection, &mcp.IOTransport{Reader: reader, Writer: stdoutWriter{os.Stdout}})
	if errors.Is(err, context.Canceled) {
		return nil
	}
	return err
}
