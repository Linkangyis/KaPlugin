# KaPlugin Editor 许可说明

[项目首页](README.md) · [MIT 正文](LICENSE) · [AGPL 正文](https://github.com/Linkangyis/KaPlugin/blob/v0.1.2/src/vendor/ccx-writer/LICENSE)

## 哪些文件可以按 MIT 使用？

KaPlugin Editor 自有源代码和文档按 [MIT](LICENSE) 授权。使用这些文件时请保留版权和许可声明。根目录的 `LICENSE` 与 `package.json` 标识这一部分的许可。单独标注的文件、引入的组件及素材适用各自的许可。

| 内容 | 许可与来源 |
| --- | --- |
| 编辑器自有的 TypeScript、Go、构建脚本和文档 | MIT，详见 [LICENSE](LICENSE) |
| `src/vendor/ccx-writer/`（含原始代码和浏览器适配版）、`test/helpers/corel-cut-audit.mjs` | AGPL-3.0-or-later。保留 [ccx-writer-ts 来源声明](https://github.com/Linkangyis/KaPlugin/blob/v0.1.2/src/vendor/ccx-writer/NOTICE) 及 UniConvertor、Ihor E. Novikov 等原作者的声明 |
| `backApp/vendor-webview2/` | 随附的 Microsoft WebView2 SDK 与 Loader 许可 |
| `public/materials/polyhaven/` | CC0-1.0，详见[材质来源清单](https://github.com/Linkangyis/KaPlugin/blob/v0.1.2/public/materials/polyhaven/sources.json) |
| 其他前端和桌面依赖 | 各组件原有许可，便携版见 `THIRD_PARTY_NOTICES.md` 和 `licenses/` |

## 发布、修改或重新打包

当前版本在应用内直接调用 ccx-writer-ts 生成 CDR 刀线。**集成该转换器的应用整体按 AGPL-3.0-or-later 分发**。单独复用自有代码仍可使用 MIT 授权。再分发集成版时请保留相关声明，并向接收者提供所分发版本对应的源码和构建脚本。修改后通过网络提供服务的情形见 [GNU AGPL 第 13 条](https://www.gnu.org/licenses/agpl-3.0.html#section13)，组合作品和源码分发见[第 5、6 条](https://www.gnu.org/licenses/agpl-3.0.html#section5)。

在 Windows 便携包中可以直接找到以下文件。

- `source/KaPluginEditor-source.zip` 包含本次构建所用的源文件、构建脚本、依赖锁文件和文档。重建步骤见[开发与发布](docs/development.md)。
- `licenses/frontend/ccx-writer-ts/` 包含转换器的 `LICENSE`、`NOTICE`、原始与适配源码及来源校验清单。
- `frontend-manifest.json` 与 `runtime-manifest.json` 记录构建版本和文件摘要。
