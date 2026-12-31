import fs from 'node:fs/promises';
import { toolCatalog as tools } from '../src/mcp/catalog';
await fs.mkdir('public', { recursive: true });
await fs.writeFile('public/tool-catalog.json', JSON.stringify(tools, null, 2) + '\n');
await fs.writeFile(
  'docs/mcp-tool-index.md',
  `# KaPlugin Editor MCP 工具目录\n\n共 ${tools.length} 个工具，由声明自动生成。长度 mm，旋转 XYZ 度，稳定 ID 为目标。命令是否可组合、别名和返回值见每项的执行说明，也可调用 kap_tool_search。\n\n` +
    tools
      .map(
        (t) =>
          `## ${t.name}\n\n${t.description}\n\n${t._meta!['kaplugin/editor'].acceptsAlias ? '可引用输出　' + t._meta!['kaplugin/editor'].outputRefs.join('、') + '\n\n' : ''}\`\`\`json\n${JSON.stringify(t.inputSchema, null, 2)}\n\`\`\`\n`,
      )
      .join('\n'),
);
console.log(`Generated ${tools.length} tools.`);
