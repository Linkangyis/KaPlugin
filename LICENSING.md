# KaPlugin Editor 许可与源码

[项目首页](README.md) · [MIT 正文](LICENSE) · [构建指南](docs/development.md) · [安装可选的 CDR 扩展](docs/cdr-export.md)

## v0.2.3 的分发范围

| 交付内容 | 许可 | 源码与声明 |
| --- | --- | --- |
| KaPlugin Editor 的自有前端、Windows 主机、构建脚本和文档 | [MIT](LICENSE) | 本仓库与便携包的 `source/KaPluginEditor-source.zip` |
| 官方扩展 SDK、CLI、八个示例的自有代码 | [MIT](LICENSE) | [sdk](sdk/README.md)、[cli](cli/README.md)、[示例源码](examples/extensions) |
| 官方扩展目录的自有元数据、脚本和文档 | [MIT](https://github.com/Linkangyis/KaPluginExtensionRegistry/blob/main/LICENSE) | [KaPluginExtensionRegistry](https://github.com/Linkangyis/KaPluginExtensionRegistry) |
| 独立安装的 KaPluginStudio | [扩展自有代码与 studio.cpp 使用 MIT](https://github.com/Linkangyis/KaPluginStudio/blob/main/LICENSE) | [独立仓库](https://github.com/Linkangyis/KaPluginStudio) · [编译工具链声明](https://github.com/Linkangyis/KaPluginStudio/tree/main/licenses) |
| 独立安装的 CMYK 印刷导出 | [扩展代码 MIT](https://github.com/Linkangyis/KaPluginCMYK/blob/v1.1.0/LICENSE) | [源码](https://github.com/Linkangyis/KaPluginCMYK/tree/v1.1.0) 与 [FOGRA39L Coated 原始分发条款](https://github.com/Linkangyis/KaPluginCMYK/blob/v1.1.0/profiles/NOTICE.txt) |
| 独立安装的 CorelDRAW Exporter 及其 ccx-writer-ts 转换器 | [AGPL-3.0-or-later](https://github.com/Linkangyis/KaPluginCorelDRAW/blob/v1.1.0/LICENSE) | [v1.1.0 源码](https://github.com/Linkangyis/KaPluginCorelDRAW/tree/v1.1.0)、[NOTICE](https://github.com/Linkangyis/KaPluginCorelDRAW/blob/v1.1.0/NOTICE) 和扩展包中的 `source.zip` |
| 材质、依赖、系统组件和其他作者的扩展 | 各自的许可 | 见下文及各扩展的清单、LICENSE 和 NOTICE |

使用、修改或分发 MIT 覆盖的代码时，请在副本或实质性部分中保留版权声明和许可声明。MIT 正文也包含担保及责任限制。请参阅本仓库的 [LICENSE](LICENSE) 和 [OSI 的 MIT 文本](https://opensource.org/license/mit)。

## 色彩管理与印刷配置

编辑器只提供印刷注册、原始图块和输出文件接口。LittleCMS、lcms-wasm、印刷配置和四色编码器由独立插件提供。许可文件见[插件仓库](https://github.com/Linkangyis/KaPluginCMYK/tree/v1.1.0/licenses)。

## 可选 CDR 转换器

从 v0.2.0 起，编辑器基础包不包含 ccx-writer-ts 的实现、转换程序或 CDR 扩展安装包。基础版可独立构建、运行及输出 SVG、DXF 和 AI 刀线。浏览扩展目录或安装扩展由用户发起。安装新版后由扩展的注册回调执行 SVG 转换与校验。

转换器派生自 UniConvertor，继续按 AGPL-3.0-or-later 提供。扩展[发布页](https://github.com/Linkangyis/KaPluginCorelDRAW/releases/tag/v1.1.0)同时提供签名包、校验文件和对应构建源码。扩展内含 `LICENSE`、`NOTICE`、`source.zip` 及运行时依赖声明。编辑器的 MIT 授权不改变这部分的许可。

再分发该扩展时请保留声明并按适用条款提供对应源码。若自行将转换器集成进程序、组合交付或修改后通过网络提供服务，请根据实际组合和交互方式核对 [AGPL 第 5、6、13 条](https://spdx.org/licenses/AGPL-3.0-or-later.html)。独立仓库、扩展名和进程边界本身不能决定新组合的授权范围。

## 第三方组件和素材

解压 Windows ZIP 后可在以下位置核对依赖版本和授权。GitHub 自动生成的源码压缩包与 Windows 便携包用途不同。

| 位置 | 内容 |
| --- | --- |
| `THIRD_PARTY_NOTICES.md` 和 `licenses/frontend/` | 前端依赖和上游声明，包括 Three.js、Lucide、Rapier 及 Clipper。个别包将许可写入 README 或源文件头，对应文件也一并提供 |
| `licenses/frontend/mediabunny/src/` | 随包分发的 Mediabunny 源码及同目录上级中的 [MPL-2.0](https://www.mozilla.org/en-US/MPL/2.0/) 许可文件与包信息 |
| `THIRD-PARTY-NOTICES.txt` 和 `licenses/` | Go 依赖、WebView2 SDK 和 Loader 的声明。[WebView2 分发文件](backApp/vendor-webview2/WebView2-LICENSE.txt)沿用微软的许可 |
| `static/materials/polyhaven/` | Poly Haven 扫描材质使用 [CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/)。[素材来源](https://github.com/Linkangyis/KaPlugin/blob/v0.2.0/public/materials/polyhaven/sources.json)列出作者、文件地址与摘要 |
| `source/KaPluginEditor-source.zip` | 本次构建的自有源码、锁文件、构建脚本、文档和 `SOURCE-MANIFEST.json`。可依据[构建步骤](docs/development.md)重建 |

## 历史版本

[公开 v0.1.2](https://github.com/Linkangyis/KaPlugin/blob/v0.1.2/LICENSING.md) 集成了转换器。该版本集成应用的 AGPL-3.0-or-later 分发说明和自有代码的 MIT 授权继续有效。其他旧版本以其随附声明为准。新版的拆分不会追溯更改既有版本的许可。
