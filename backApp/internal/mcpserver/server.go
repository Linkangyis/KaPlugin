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
	if (name == "kap_preview_image" || name == "kap_preview_texture") && result.Error == nil {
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

const workflowInstructions = `操作本机卡纸产品编辑器，所有尺寸 mm、旋转 XYZ 度。客户端须先由用户打开，工具不会自动弹窗。
先调用 kap_scene_query 获取活动工程、revision、精简模块/零件/材质信息；可按编号 codes、名称 query、模块筛选并分页，只有确需轮廓时设置 includeGeometry:true。不要反复读取整个工程。
创建产品默认按有意义的层/模块增量制作，例如底座→墙体→屋顶→附件。每层调用一次 kap_edit_stage，携带 projectId、当前 expectedRevision、label 与 commands；每次最多50条，通常一层只需要几条。等待本层结果后检查，再继续下一层。禁止为模仿逐步创建而先整包导入再播放显隐动画；kap_project_import_data/kap_project_open 主要用于载入现有文件或明确的完整工程替换，不应作为默认建模方法。kap_batch 本来是原子事务，只刷新一次，不会逐条显示。
同一阶段中新建模块/零件/材质可写 as:"wall"，后续参数引用 {"$ref":"wall"} 或 {"$ref":"wall.id"}；只能引用前序新建对象，返回 idMap 供下一层使用。每层一次提交、一次撤销；错误会回滚整层，之前完成的层保留。读当前revision再修复重试；超时或断线先查询结果，不自动重放写操作。
小修改直接用 part/profile 工具；整体移动或旋转一个模块用 kap_module_transform，避免逐片重复计算。kap_view_focus 聚焦用户当前视口，kap_preview_image 明确请求截图。创建/修改后的 presentation 反馈表示界面呈现情况；若呈现失败但已返回新revision，不要重复创建。
图片预览与文件导出均已提供：kap_preview_image 返回可直接查看的 PNG ImageContent；kap_export_image 保存 PNG/JPEG/WebP 到 outputPath 并返回真实路径。cameraId:"current"使用活动工程当前镜头，"auto"自动全景，也可指定保存镜头ID；time/stepId选择装配姿态，partIds/moduleId限定对象，labels/transparent/background控制外观。保存指定format和width/height，JPEG/WebP可指定quality；输出路径默认不覆盖，明确overwrite:true才覆盖。预览与图片导出不需要先运行生产检查，半成品也可以直接查看。检查工具的计算结果和截图各有用途，不能用截图冒充生产放行。
法线凹凸用kap_part_normal_get/set读取和设置每张纸片的物理正背面，kap_part_normal_import原子导入法线图或灰度高度图并隔离共享材质。source:auto沿用内置扫描法线，normal用法线资产，height用灰度资产或从基底亮度估算，off关闭；后者只是外观估算，不是测得的真实高度。strength控制凹凸，convention区分OpenGL/DirectX，设置不改变板厚、孔槽或物理。printEnabled默认false，法线只影响三维光照；明确开启才将固定方向明暗烘焙进印刷图案，可调printStrength/lightAzimuth/lightElevation。印出的纸仍是平的，不会获得真实浮雕；不可将蓝紫色法线图当彩色贴图。用kap_preview_image检查三维、kap_preview_texture检查实际印刷裁切效果，确认后再导出。
排错可先调用kap_diagnostics_read读取脱敏本地日志（无需工程，默认100条）；页面失联而原生服务仍在时也能使用。kap_diagnostics_export把日志ZIP保存到明确本机路径，不上传日志。
设计期间使用 kap_project_validate / kap_joint_check / kap_assembly_check 按需检查；半成品尚未连接完整是正常阶段，不要每建一片就运行整套生产门禁。实际连接用 kap_connector_create 生成真实插舌和槽；CONNECTOR_CONTACT.details.requiredWorldTranslation 给出A需要移动的世界向量，先核对并修正位置再重试，不放宽几何校验。
外观制作先用 kap_material_preset_list 选择内置木材/砖石等材质球，用 kap_material_preset_apply 应用基底。多张招牌、纹样或污渍图片用 kap_texture_layer_import 导入成独立图层，也可 asset_create 后 texture_layer_add。图层位置和尺寸是毫米，原点在纸片该面包围盒中心，X向右/Y向上，角度顺时针；side指实物正背面，工具会处理flipPrint。通过texture_layer_list/update/duplicate/delete/reorder逐层编辑，数组从底到顶；不要把多图拼成一张整图替代可编辑图层。图层改变仍可在kap_edit_stage内原子提交，新增图层支持as/$ref。原图不改写，3D与生产印刷共用数据。
实体板材与外观材质分别设置。单工程可有多种板材：kap_stock_list/get读取，kap_stock_create/update定义各自厚度、板幅、模切/激光、刀缝、出血、DPI与背翻；kap_stock_assign按partIds或moduleId分配现有零件，null为默认板材。默认同步实际板厚，孔槽和连接不自动改，厚度变化后必须重检；锁定零件受保护。kap_layout_pack按stockId分组，不同板材即使同厚也不混板；手工layout_set需要明确sheetStockIds。多板材生产ZIP通过stock-index.json/csv映射ID、名称、厚度、工艺、用量和文件夹；每种板材文件夹各有正反PDF、BOM与校准条；每板含正反 TIFF。先调用 kap_export_formats 查询刀线格式。kap_export_sheet 和 kap_export_production 以当前授权扩展为准。kap_extension_tools 列出动态工具，kap_extension_invoke 按权限调用。
整套完成后才拼板、完整生产预检和导出；检查通过不等于实物打样。kap_production_preflight和kap_export_production可显式设置background:true，携带projectId和expectedRevision，在捕获真实工程快照后先取得jobId。分别用kap_production_preflight_status/cancel、kap_export_production_status/cancel查询或取消；status中includeResult:true仅在completed后返回完整result。sourceRevision表示捕获版本，stale表示当前工程已变或关闭；切换工程不会替换任务源。预检任务completed仅表示检查结束，仍须核对result.valid。cancelling表示尚待计算退出，取消不会给出成功结果；生产包writing阶段已开始写出，不能假称撤销文件。失败或连接中断不自动重试写入，先核对目标文件与任务记录。
长任务执行期间，视频、生产预检、生产包、机构周期检查和机构受载检查的status/cancel，以及kap_mechanism_playback_status/pause/reset，可以走独立的已认证控制通道。仅这些明确操作可以越过普通等待队列；编辑、创建、导出启动和其他名称不会因status/cancel后缀或客户端提示而绕过串行提交。控制回执不会提前释放正在执行的普通写入，超时、取消和断线均不重放原命令。
装配视频用 kap_export_video 按固定帧率逐帧输出 MP4，默认 1280×720、30 fps，宽高须为偶数；cameraId 省略为自动全景，current 为当前视口，其他值为保存镜头 ID，startTime/endTime 控制导出区间。视频不依赖实时播放帧率。AI 建议 background:true 立即取得 jobId，再通过 kap_export_video_status({projectId,jobId}) 查看精简进度，避免客户端同步调用超时；状态 completed/result 才是保存成功，失败原因在 error。导出采用请求时不可变快照并记录 revision，全应用同时只能有一个活动视频作业。长任务可通过 kap_export_video_cancel 立即取消指定工程的导出，返回取消任务数，不修改工程；写入已提交后不可取消。UI和MCP共用领域命令与撤销记录。二进制通过本机资源通道传输，导出返回实际文件路径。`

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
