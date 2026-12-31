# @kaplugin/cli · 1.4.0

使用 Node.js 24。在便携版根目录运行 `npm.cmd install --prefix cli --no-audit --no-fund`。从源码构建时，在仓库根目录运行 `npm ci`。

| 命令 | 用途 |
| --- | --- |
| `node cli/kap-ext.mjs create my-tool` | 创建清单、入口和 SDK 类型依赖 |
| `node cli/kap-ext.mjs validate my-tool` | 校验清单、权限、文件与引用 |
| `node cli/kap-ext.mjs test my-tool` | 校验并运行项目中的测试 |
| `node cli/kap-ext.mjs package my-tool output` | 写入新目录，保留已有同名包 |
| `node cli/kap-ext.mjs install my-tool` | 一次性写入开发目录，首次需在扩展中心确认 |
| `node cli/kap-ext.mjs dev my-tool` | 监听源码变化并更新开发包 |
| `node cli/kap-ext.mjs keygen 私钥文件路径` | 创建签名密钥。路径必须位于项目外，发布时设置 KA_SIGN_KEY |

[SDK 入门](../sdk/README.md) · [八个示例](../docs/extensions/README.md#八个工程示例) · [分发和签名](../docs/extensions/distribution.md)
