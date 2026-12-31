import fs from 'node:fs/promises';
import { tutorialParameterSchema, tutorialPapersSchema } from '../src/core/tutorial-settings';
import {
  nativeToolSchema,
  contributions,
  permissions,
  locations,
  hooks,
  EXT_API_VERSION,
} from '../src/extensions/api';
const s = { type: 'string' };
const props = {
  id: { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9_.-]{0,80}$' },
  title: s,
  command: s,
  when: s,
  enablement: s,
  checked: s,
  icon: s,
  group: s,
  before: s,
  after: s,
  order: { type: 'number' },
  shortcut: s,
  key: s,
  location: { enum: locations },
  submenu: { type: 'array', items: s, maxItems: 8 },
  inputSchema: { type: 'object' },
  description: s,
  type: s,
  default: {},
  scope: s,
  exposed: { type: 'boolean' },
  readOnly: { type: 'boolean' },
  html: s,
  info: { type: 'object' },
  accept: s,
  format: s,
  enabledByDefault: { type: 'boolean' },
  standalone: { type: 'boolean' },
  width: { type: 'integer', minimum: 1 },
  height: { type: 'integer', minimum: 1 },
};
const schema = {
  type: 'object',
  required: ['id', 'name', 'version', 'publisher', 'engines', 'permissions', 'contributes'],
  properties: {
    id: { ...s, pattern: '^[a-z][a-z0-9-]{0,30}\\.[a-z][a-z0-9-]{0,30}$' },
    publisher: s,
    name: s,
    description: s,
    version: s,
    license: s,
    main: s,
    moduleFormat: { enum: ['esm', 'cjs'] },
    files: { type: 'array', items: s },
    engines: { type: 'object', properties: { kaplugin: s, api: s }, required: ['kaplugin', 'api'] },
    permissions: { type: 'array', uniqueItems: true, items: { enum: permissions } },
    activationEvents: { type: 'array', items: s },
    dependencies: { type: 'object', additionalProperties: s },
    contributes: {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(
        contributions.map((n) => [
          n,
          {
            type: 'array',
            items:
              n === 'nativeTools'
                ? nativeToolSchema
                : {
                    type: 'object',
                    ...(n === 'tutorialTemplates' ? { additionalProperties: false } : {}),
                    properties:
                      n === 'tutorialTemplates'
                        ? {
                            id: props.id,
                            settingsView: props.id,
                            papers: tutorialPapersSchema,
                            title: { ...s, pattern: '\\S' },
                            description: s,
                            parameters: { type: 'array', items: tutorialParameterSchema },
                          }
                        : n === 'menus'
                          ? {
                              ...props,
                              submenu: {
                                ...props.submenu,
                                items: { ...s, pattern: '\\S' },
                                description:
                                  '按顺序填写父级菜单标题，例如 ["板件工具", "导入"]。顶层位置由 location 指定，末项通过 command 绑定。',
                              },
                            }
                          : props,
                    required:
                      n === 'tutorialTemplates'
                        ? ['id', 'title', 'papers']
                        : n === 'importers'
                          ? ['id', 'command']
                          : n === 'menus'
                            ? ['command', 'location']
                            : n === 'keybindings'
                              ? ['command', 'key']
                              : n === 'mcp'
                                ? ['id', 'command', 'inputSchema']
                                : n === 'commands'
                                  ? ['id', 'title']
                                  : ['id'],
                  },
          },
        ]),
      ),
    },
  },
};
for (const dir of ['sdk', 'cli']) {
  await fs.writeFile(dir + '/extension.schema.json', JSON.stringify(schema, null, 2) + '\n');
}
await fs.copyFile('sdk/index.js', 'cli/sdk.js');
await fs.mkdir('docs/extensions', { recursive: true });
const api = await fs.readFile('sdk/index.d.ts', 'utf8');
const table = (name: string, ids: readonly string[]) =>
  '## ' + name + '\n\n' + ids.map((id) => '- `' + id + '`').join('\n') + '\n\n';
await fs.writeFile(
  'docs/extensions/api.md',
  '# Extension API ' +
    EXT_API_VERSION +
    ' 参考\n\n[返回开发指南](README.md) · [清单结构](../../sdk/extension.schema.json)\n\n' +
    table('清单贡献点', contributions) +
    table('挂载位置', locations) +
    table('权限', permissions) +
    table('事件', hooks) +
    '## TypeScript 定义\n\n```typescript\n' +
    api +
    '\n```\n',
);
