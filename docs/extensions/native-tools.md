# 随包原生程序与后台任务 · EXT API 1.4

插件可以随包带多个 Windows x64 命令行程序。菜单、界面、输入格式、计算协议、进度和保存行为由插件负责。宿主按已安装包和工具 ID 启动，不接收任意程序路径、shell 脚本或任意工作目录。无需修改编辑器来增加下一种程序。

完整示例见 [KaPluginStudio](https://github.com/Linkangyis/KaPluginStudio)，包括插件自己的 C++ 程序、分块预览与取消。

## 清单

下面是一个文本处理器的声明片段。还需常规 ID、name、publisher、version、入口 main 和 engines。程序和伴随文件都要写入顶层 files。

```json
{
  "engines": {"kaplugin":"^0.2.3","api":"^1.4.0"},
  "permissions": ["native.run","files.export","ui.contribute","ui.webview"],
  "files": ["bin/report.exe","bin/support.dll","data/options.json","bin/filter.exe"],
  "contributes": {
    "nativeTools": [
      {"id":"report","title":"统计报告","executable":"bin/report.exe","files":["bin/support.dll","data/options.json"],"args":["--stdin"]},
      {"id":"filter","title":"数据清理","executable":"bin/filter.exe","allowArgs":true}
    ],
    "commands": [{"id":"open","title":"统计报告…"}],
    "menus": [{"location":"menubar.export","command":"open","after":"export-png"}],
    "views": [{"id":"results","title":"统计报告","location":"dialog","standalone":true,"width":920,"height":580,"html":"results.html"}]
  }
}
```

- 一个程序对应一个唯一 ID。路径相对于包根，使用正斜线，路径各段允许 ASCII 字母、数字、点、短横线和下划线。不要使用父目录、绝对路径或 Windows 设备名。入口必须是 EXE。DLL 由入口程序自行加载。
- 工具在新的临时目录执行，工作目录为解包根目录，只提取该入口和它声明的伴随文件。运行时先用固定 `args`，只有 `allowArgs:true` 才允许追加字符串数组。每个元素是一个独立参数。不要把用户输入拼成 shell 命令。输入通过标准输入传递，程序写完 stdout 和 stderr 后退出。二进制程序在 Windows 上须用二进制模式，及时刷新进度流。
- `standalone:true` 表示自行声明入口，省去自动生成的「视图 → 扩展视图」条目。调用 `ctx.window.showView('results')` 打开自绘窗口。宽高是初始建议值，Windows 可以恢复用户上次的窗口尺寸。
- 用户确认安装时可见权限和程序清单。原生代码与用户拥有相同的本机权限，包括文件与网络访问。请核实来源。开发模式下含原生权限的更新需要手动确认。浏览器没有本机进程服务。

## 调用与保存

```ts
async function buildReport(ctx: Context, bytes: Uint8Array<ArrayBuffer>) {
  const task = ctx.tasks.begin('统计报告')
  const decoder = new TextDecoder()
  let pending = ''
  try {
    const result = await ctx.native.run('report', {
      input: bytes,
      signal: task.signal,
      onStderr(chunk) {
        pending += decoder.decode(chunk, {stream:true})
        const lines = pending.split('\n')
        pending = lines.pop()!
        for (const line of lines) {
          const n = Number(line)
          if (Number.isFinite(n)) task.update('生成报告', n / 100)
        }
      }
    })
    if (result.exitCode !== 0) throw Error('程序退出 ' + result.exitCode)
    return await ctx.files.save('report.csv', result.stdout)
  } finally {
    task.finish()
  }
}
```

1. `ctx.native.run(id, options)` 的 input 接受 string（UTF-8）、Blob、ArrayBuffer 和 Uint8Array。可省略。调用采用一次输入、两个实时输出流的模式，不支持交互式终端。传入 `args` 需声明 `allowArgs`。
2. `onStdout` 与 `onStderr` 收到字节块，可异步消费。块边界与行、像素或 JSON 边界无关。默认只收集没有回调的流，也可以用 `collectStdout` 与 `collectStderr` 显式控制。大数据建议逐块处理。返回 `{exitCode,stdout,stderr}`，两条流都是 Uint8Array。启动失败、连接中断、回调抛错或取消会拒绝 Promise，非零退出码由插件解释。
3. `ctx.tasks.begin(title)` 创建独立的界面任务，需要 ui.contribute。`task.update(message,ratio)` 接受 0 至 1。把 `task.signal` 传给原生调用，并在 finally 里调用 `task.finish()`。窗口可用自建 AbortController 与任务取消信号组合。插件停用会取消关联进程。宿主没有计算时限。长任务应在命令返回后继续执行，避免阻塞该扩展接收窗口消息和取消操作。
4. `ctx.files.save(name, data, options?)` 需要 files.export。name 是含后缀的单个文件名，data 与 input 类型相同。桌面默认弹出系统另存为，用户取消返回 null。传 `{prompt:false}` 使用按类型配置的导出目录并生成唯一文件名，也可传绝对 `outputPath`，明确 `overwrite:true` 才允许覆盖。返回 path 和 size。浏览器使用下载。沿用编辑器文件类型和路径规则。
5. 依赖原生代码时请提供对应源码、构建方法与依赖许可。升级前检查发行包的 SDK 清单含 `nativeTools`，早期 1.4 开发构建未提供该贡献点。

## 场景和板件表面

`ctx.workbench().viewport` 含 Three.js 场景、相机和渲染器，需 ui.contribute。工程根组的 userData.projectId 对应工程 ID，可见板件 Mesh 的 userData.partId 对应板件 ID。用 matrixWorld 捕获当前装配姿态。geometry.groups 的 materialIndex 0、1、2 对应正面、背面、切边，已计入翻面。UV 原点在左下，读取 Canvas 像素时注意翻转 V。

`ctx.geometry.surface(partId)` 需 project.read。得到 widthMm、heightMm、edgeColor 和两个方法。

- `key('front'|'back')` 用于一次工作中的合成缓存。同一侧面键相同、像素尺寸相同才可复用。
- `await compose(side,{widthPx,heightPx,purpose:'print'})` 获取未裁切的材料颜色画布，包括图层、预设与过滤。purpose 也可为 preview。轮廓和孔由调用方的几何决定。读取完成后将 canvas.width 与 height 设为 1，释放画布。它不包含屏幕选择高亮或灯光。
