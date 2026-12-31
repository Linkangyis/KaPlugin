# 安装、签名与分发

[开发指南](README.md) · [清单字段](api.md) · [MCP](production.md)

## 清单与文件

`.kaext` 使用 ZIP 容器。根目录包含 extension.json、编译脚本、页面、可选的 signature.json、文档及授权材料。清单 files 提供额外资源的精确相对路径。engines.kaplugin 指定编辑器版本范围，engines.api 指定 SDK 范围。dependencies 使用扩展 ID 与 SemVer 范围，缺失或循环依赖会暂停扩展。升级前核对权限和版本，扩展中心保留前一个安装包供回退。

EXT 1.4 使用应用内 JavaScript。扩展入口推荐 ESM 单文件，保留对旧 CommonJS 包的支持。脚本能访问页面、工程和浏览器 API。只安装可信来源，用户在安装时确认信任。旧脚本升级后需重新确认。清单权限用于 SDK 调用与能力发现。Node.js 模块需要在构建时打包为浏览器兼容代码。

| 权限 | 能力 |
| --- | --- |
| project.read / project.write | 读取脱敏工程快照 / 通过事务修改工程 |
| selection.write | 改选板件 |
| ui.contribute / ui.webview | 工作台命令、交互 / 自定义 HTML 页面 |
| canvas.draw | 画布工具与辅助标注 |
| production.inspect / production.write | 生产检查与印刷事件元数据 / 生成附加文件和格式 |
| print.pixels | 将每个印刷图块的完整 RGBA 图案交给扩展。所有读取图块的扩展都需要此权限 |
| files.import | 解析用户明确选择的导入文件 |
| files.export | 系统另存为、按类别导出和指定输出路径 |
| native.run | 按清单运行随包的 Windows EXE，拥有当前系统用户的权限 |
| mcp | 向 AI 公开明确声明的工具 |
| storage | 保存扩展私有数据 |

## 签名

在私有开发目录建立 Ed25519 密钥，私钥留在发布端并做好备份。每个发布者使用自己的密钥。以下命令仅供首次设置。

```powershell
$env:KA_SIGN_KEY = Join-Path $env:LOCALAPPDATA 'my-extension-signing.pem'
node cli/kap-ext.mjs keygen $env:KA_SIGN_KEY
node cli/kap-ext.mjs package my-board tmp/signed-build
```

签名对象为按文件名排序的 SHA-256 映射，排除 signature.json。signature.json 包含原始公钥和签名的 Base64。安装时核验文件摘要、签名、目录指纹及已有发布者一致性。签名证明包与密钥的对应关系，首次安装要独立核对发布者指纹。本地无签名脚本需用户确认，在线包要求签名。

## 目录

[官方目录](https://github.com/Linkangyis/KaPluginExtensionRegistry)使用 `https://raw.githubusercontent.com/Linkangyis/KaPluginExtensionRegistry/main/index.json`。首次启用扩展前请核对独立发布页的指纹。[CDR 扩展安装与迁移](../cdr-export.md)。

进入 **扩展中心 → 设置 → 扩展源**，每行输入一个 HTTPS 索引，点右下角的 **应用**。切换分类会保留输入，点 **取消** 放弃未应用的更改。**恢复默认** 会填回默认地址，点 **应用** 后生效。可以使用 GitHub raw 托管 JSON 和独立仓库的版本附件。浏览器版的服务器须允许跨域获取。桌面版走本机下载接口，通常要求同源下载。GitHub 目录可使用 GitHub Release 附件地址。开发环境还可使用回环地址。点击刷新后才访问网络，下载失败保留旧版。安装好的插件和默认编辑功能支持离线工作。

```json
{"version":1,"extensions":[
  {"id":"local.my-board","name":"标准板工具","version":"1.0.0",
   "publisher":"local","license":"MIT","categories":["commands"],
   "url":"packages/local.my-board.kaext",
   "sha256":"替换成打包时输出的摘要","signer":"替换成发布者公钥指纹"}
]}
```

## 自定义转换器

插件通过 [文件提供者](production.md) 自行转换。使用 ctx.resources.read 读取包内资源，后台计算由插件按需启动并管理。原生程序使用通用的 [nativeTools 声明与流式接口](native-tools.md)，转换器的调用协议和数据处理均由扩展决定。

## 保存位置与卸载

桌面默认在用户的 KaPluginEditor 数据目录下存放 extensions、extension-cache 和 extension-dev。在文件 → 应用配置 → 本地数据调整。设定新安装目录前先备份旧目录，按摘要保留同名包，切换后重新启动。权限记录、扩展清单和私有设置保存在 SQLite。浏览器使用当前站点的 IndexedDB。

禁用会注销工具、面板、菜单与运行进程。卸载删除当前和回退包，工程内板件及配方会保留。重新安装要再次授权。可使用 --safe-mode 启动一次不运行扩展的桌面会话，浏览器可用 ?safe=1。
