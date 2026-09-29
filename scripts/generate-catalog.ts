import fs from 'node:fs/promises';
import {DOMAIN_TOOLS} from '../src/core/schema';
import {IO_TOOLS} from '../src/io/tool-catalog';
import {MANUFACTURING_TOOLS} from '../src/manufacturing/tools';
const tools=[...DOMAIN_TOOLS,...IO_TOOLS,...MANUFACTURING_TOOLS];
if(new Set(tools.map(t=>t.name)).size!==tools.length)throw new Error('Duplicate tool names');
await fs.mkdir('public',{recursive:true});await fs.writeFile('public/tool-catalog.json',JSON.stringify(tools,null,2)+'\n');
await fs.writeFile('docs/mcp-tool-index.md',`# KaPlugin Editor MCP 工具目录\n\n共 ${tools.length} 个工具，由声明自动生成。长度 mm，旋转 XYZ 度，稳定 ID 为目标。\n\n`+tools.map(t=>`## ${t.name}\n\n${t.description}\n\n\`\`\`json\n${JSON.stringify(t.inputSchema,null,2)}\n\`\`\`\n`).join('\n'));
console.log(`Generated ${tools.length} tools.`);
