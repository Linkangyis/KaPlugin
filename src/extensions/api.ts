import { EditorError } from '../core/types';
import type { ToolDefinition } from '../core/types';
import satisfies from 'semver/functions/satisfies';
import valid from 'semver/functions/valid';
import { APP_VERSION } from '../build-info';
import Ajv from 'ajv';
import {
  resolveParameters,
  tutorialParameterSchema,
  tutorialPapersSchema,
  type TutorialPaper,
  type TutorialParameter,
} from '../core/tutorial-settings';
export const EXT_API_VERSION = '1.4.0';
const validPapers = new Ajv({ strict: false, strictNumbers: true, ownProperties: true }).compile<
  TutorialPaper[]
>(tutorialPapersSchema);
const validTutorialParameters = new Ajv({ strict: false, ownProperties: true }).compile({
  type: 'array',
  items: tutorialParameterSchema,
});

export const locations = [
  'menubar.file',
  'menubar.edit',
  'menubar.parts',
  'menubar.modules',
  'menubar.mechanics',
  'menubar.resources',
  'menubar.view',
  'menubar.production',
  'menubar.export',
  'menubar.extensions',
  'menubar.help',
  'context.viewport3d',
  'context.canvas2d',
  'context.parts',
  'context.folder',
  'context.module',
  'context.resources',
  'context.project',
  'context.timeline',
  'context.properties',
  'context.mechanics',
  'context.production',
  'context.texture',
  'toolbar.top',
  'toolbar.left',
  'toolbar.viewport',
  'statusBar',
  'timeline',
  'left',
  'right',
  'bottom',
  'tab',
  'dialog',
  'projection.toolbar',
  'projection.source',
  'projection.target',
  'projection.results',
  'projection.footer',
  'context.projection',
] as const;
export const hooks = [
  'onDidChangeTutorialTemplate',
  'onWillRenderTutorial',
  'onDidRenderTutorial',
  'onDidRenderTutorialPage',
  'onDidFailTutorial',
  'onWillPrint',
  'onDidPrint',
  'onDidFailPrint',
  'onWillPrintSide',
  'onDidPrintSide',
  'onWillPrintSheet',
  'onDidPrintSheet',
  'onDidRenderPrintTile',
  'onDidConvertPrintTile',
  'onDidWriteProductionFile',
  'onWillPackageProduction',
  'onDidPackageProduction',
  'onDidChangePrintProfile',
  'onDidPointer2D',
  'onDidPointer3D',
  'onDidWheel2D',
  'onDidWheel3D',
  'onDidChangeCamera',
  'onDidChangeDieView',
  'onDidChangeDieDraft',
  'onDidStartVertexDrag',
  'onDidDragVertex',
  'onDidEndVertexDrag',
  'onDidChangeTimelineMode',
  'onDidStartScrub',
  'onDidScrub',
  'onDidEndScrub',
  'onDidChangePlayback',
  'onDidChangeAssemblyStep',
  'onDidChangeMechanismTime',
  'onDidClickTimelineMarker',
  'onDidChangePanel',
  'onDidOpenDialog',
  'onDidCloseDialog',
  'onDidFailCommand',
  'onWillCommit',
  'onDidChangeHistory',
  'onDidChangeParts',
  'onDidChangeContours',
  'onDidChangeFolders',
  'onDidChangeModules',
  'onDidChangeMaterials',
  'onDidChangeTextures',
  'onDidChangeAssets',
  'onDidChangeJoints',
  'onDidChangeSteps',
  'onDidChangeCameras',
  'onDidChangeStocks',
  'onDidChangeLayout',
  'onDidChangeProductionSettings',
  'onDidChangePhysicsSettings',
  'onDidChangeMechanismData',
  'onDidChangeProjectSettings',
  'onDidChangeWorkspace',
  'onDidChangeToolMode',
  'onDidChangeOutputProgress',
  'onDidStart',
  'onWillCommand',
  'onDidCommand',
  'onWillOpenProject',
  'onDidOpenProject',
  'onWillSaveProject',
  'onDidSaveProject',
  'onWillCloseProject',
  'onDidCloseProject',
  'onDidSwitchProject',
  'onDidChangeProject',
  'onDidChangeSelection',
  'onDidChangeView',
  'onDidChangeTime',
  'onDidChangeMechanism',
  'onWillPhysics',
  'onDidPhysics',
  'onWillPreflight',
  'onDidPreflight',
  'onWillExport',
  'onDidExport',
  'onDidChangeConfiguration',
  'onDidChangeExtensions',
  'onDidChangeTool',
  'onDidReceiveMessage',
  'onDidOpenProjection',
  'onDidCloseProjection',
  'onDidPickProjectionPart',
  'onDidPickProjectionRoot',
  'onDidChangeProjectionPose',
  'onDidChangeProjectionSection',
  'onDidChangeProjectionSelection',
  'onDidChangeProjectionLinks',
  'onDidFailProjection',
  'onWillDetectTabs',
  'onDidDetectTabs',
  'onWillPreviewProjection',
  'onDidPreviewProjection',
  'onWillApplyProjection',
  'onDidApplyProjection',
  'onWillUpdateProjection',
  'onDidUpdateProjection',
  'onWillDetachProjection',
  'onDidDetachProjection',
  'onWillCheckProjection',
  'onDidCheckProjection',
] as const;
export const permissions = [
  'project.read',
  'project.write',
  'selection.write',
  'ui.contribute',
  'ui.webview',
  'canvas.draw',
  'storage',
  'mcp',
  'production.inspect',
  'production.write',
  'print.pixels',
  'files.import',
  'files.export',
  'native.run',
] as const;
export const contributions = [
  'commands',
  'menus',
  'keybindings',
  'views',
  'configuration',
  'canvas2D',
  'viewport3D',
  'materials',
  'templates',
  'mechanisms',
  'stocks',
  'layout',
  'validators',
  'importers',
  'exporters',
  'productionPackage',
  'printOutputs',
  'tutorialTemplates',
  'tutorial',
  'timeline',
  'mcp',
  'projectionProviders',
  'nativeTools',
] as const;
export type Kind = (typeof contributions)[number];
export const nativeToolSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'title', 'executable'],
  properties: {
    id: { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9_.-]{0,80}$' },
    title: { type: 'string', pattern: '\\S' },
    executable: { type: 'string', pattern: '^(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+\\.[Ee][Xx][Ee]$' },
    args: { type: 'array', items: { type: 'string' } },
    allowArgs: { type: 'boolean' },
    files: { type: 'array', uniqueItems: true, items: { type: 'string' } },
  },
};
const validProgram = new Ajv({ strict: false, ownProperties: true }).compile<Item>(nativeToolSchema);
export interface Item {
  executable?: string;
  files?: string[];
  args?: string[];
  allowArgs?: boolean;
  width?: number;
  height?: number;
  standalone?: boolean;
  parameters?: TutorialParameter[];
  settingsView?: string;
  papers?: TutorialPaper[];
  id?: string;
  title?: string;
  command?: string;
  location?: string;
  group?: string;
  order?: number;
  before?: string;
  after?: string;
  submenu?: string[];
  when?: string;
  enablement?: string;
  checked?: string;
  icon?: string;
  shortcut?: string;
  key?: string;
  html?: string;
  type?: string;
  default?: unknown;
  description?: string;
  scope?: string;
  format?: string;
  mime?: string;
  accept?: string;
  info?: Record<string, unknown>;
  inputSchema?: Record<string, any>;
  exposed?: boolean;
  readOnly?: boolean;
  enabledByDefault?: boolean;
}
export interface Manifest {
  id: string;
  name: string;
  publisher: string;
  description?: string;
  license?: string;
  version: string;
  engines: { kaplugin: string; api: string };
  main?: string;
  files?: string[];
  moduleFormat?: 'esm' | 'cjs';
  activationEvents?: string[];
  dependencies?: Record<string, string>;
  permissions: string[];
  contributes: Partial<Record<Kind, Item[]>>;
}
export interface RecordInfo {
  manifest: Manifest;
  digest: string;
  enabled: boolean;
  trusted?: boolean;
  signer?: string;
  dev?: string;
  grants: string[];
  settings: Record<string, unknown>;
  previous?: Omit<RecordInfo, 'previous'>;
}
export const error = (message: string, code = 'EXTENSION_ERROR', details?: unknown) =>
  new EditorError(code, message, details);
export const sid = /^[a-z][a-z0-9-]{0,30}\.[a-z][a-z0-9-]{0,30}$/;
export const formatID = /^[a-z][a-z0-9]{0,15}$/;
export const safeKey = (s: string) =>
  typeof s === 'string' &&
  /^[A-Za-z][A-Za-z0-9_.-]{0,80}$/.test(s) &&
  !['constructor', 'prototype', '__proto__'].includes(s);
export const keyOf = (id: string, sub: string) => id + ':' + sub;
export const mcpName = (id: string, command: string) =>
  'kap_ext_' + (id + '_' + command).toLowerCase().replace(/[^a-z0-9]/g, '_');
export function condition(source: string | undefined, ctx: Record<string, unknown>) {
  if (!source) {
    return true;
  }
  const parts = source.match(/&&|\|\||!==?|===?|[()!]|[\w.-]+|'[^']*'|"[^"]*"/g) ?? [];
  if (parts.join('').replace(/\s/g, '') !== source.replace(/\s/g, '') || parts.length > 128) {
    throw error('条件语法错误 ' + source);
  }
  let at = 0;
  const atom = (): boolean => {
    const token = parts[at++];
    if (token === '!') {
      return !atom();
    }
    if (token === '(') {
      const res = or();
      if (parts[at++] !== ')') {
        throw error('条件括号不完整');
      }
      return res;
    }
    if (!token || !safeKey(token)) {
      throw error('非法上下文变量');
    }
    const actual = Object.hasOwn(ctx, token) ? ctx[token] : false;
    const op = parts[at];
    if (['==', '!=', '===', '!=='].includes(op)) {
      at++;
      const right = parts[at++];
      if (!right) {
        throw error('缺少条件值');
      }
      return (String(actual) === right.replace(/^['"]|['"]$/g, '')) === op.startsWith('=');
    }
    return !!actual;
  };
  const and = (): boolean => {
    let v = atom();
    while (parts[at] === '&&') {
      at++;
      v = atom() && v;
    }
    return v;
  };
  const or = (): boolean => {
    let v = and();
    while (parts[at] === '||') {
      at++;
      v = and() || v;
    }
    return v;
  };
  const value = or();
  if (at !== parts.length) {
    throw error('无法解析条件 ' + source);
  }
  return value;
}
export function validateManifest(m: Manifest) {
  if (
    !m ||
    typeof m.id !== 'string' ||
    !sid.test(m.id) ||
    !valid(m.version) ||
    !m.name ||
    !m.publisher ||
    !Array.isArray(m.permissions) ||
    typeof m.contributes !== 'object' ||
    !m.contributes
  ) {
    throw error('清单缺少合法的 ID、名称、发布者、版本或权限');
  }
  if (
    !satisfies(APP_VERSION, m.engines?.kaplugin) ||
    (!satisfies(EXT_API_VERSION, m.engines?.api) &&
      !satisfies('1.3.0', m.engines?.api) &&
      !satisfies('1.2.0', m.engines?.api) &&
      !satisfies('1.1.0', m.engines?.api) &&
      !satisfies('1.0.0', m.engines?.api))
  ) {
    throw error('插件与当前编辑器或 SDK 不兼容', 'EXTENSION_INCOMPATIBLE');
  }
  if (m.permissions.some((p) => !permissions.includes(p as any))) {
    throw error('插件申请了未支持的权限');
  }
  if (
    typeof m.name !== 'string' ||
    typeof m.publisher !== 'string' ||
    (m.moduleFormat !== undefined && !['cjs', 'esm'].includes(m.moduleFormat)) ||
    (m.files !== undefined && (!Array.isArray(m.files) || m.files.some((f) => typeof f !== 'string'))) ||
    (m.main !== undefined && typeof m.main !== 'string') ||
    m.activationEvents?.some((v) => typeof v !== 'string')
  ) {
    throw error('扩展元数据无效');
  }
  for (const [k, values] of Object.entries(m.contributes)) {
    const grant: Record<string, string> = {
      mcp: 'mcp',
      canvas2D: 'canvas.draw',
      viewport3D: 'canvas.draw',
      validators: 'production.inspect',
      exporters: 'production.write',
      tutorial: 'production.write',
      tutorialTemplates: 'production.write',
      productionPackage: 'production.write',
      printOutputs: 'production.write',
      importers: 'files.import',
      nativeTools: 'native.run',
    };
    if (values?.length && grant[k] && !m.permissions.includes(grant[k])) {
      throw error('缺少授权 ' + grant[k]);
    }
  }
  const commands = new Set((m.contributes.commands || []).map((c) => c.id));
  for (const [name, items] of Object.entries(m.contributes)) {
    if (!contributions.includes(name as Kind) || !Array.isArray(items)) {
      throw error('未知贡献点 ' + name);
    }
    const seen = new Set<string>();
    for (const i of items) {
      if (!i || typeof i !== 'object') {
        throw error('贡献项无效');
      }
      for (const k of [
        'id',
        'title',
        'command',
        'location',
        'icon',
        'shortcut',
        'group',
        'when',
        'checked',
        'enablement',
        'html',
        'key',
        'description',
        'mime',
        'format',
        'accept',
        'scope',
      ] as const) {
        if (i[k] !== undefined && typeof i[k] !== 'string') {
          throw error('字段类型错误 ' + k);
        }
      }
      if (!['menus', 'keybindings'].includes(name)) {
        if (!i.id || !safeKey(i.id) || seen.has(i.id)) {
          throw error('贡献 ID 重复或无效 ' + i.id);
        }
        seen.add(i.id);
      }
      if (
        i.submenu !== undefined &&
        (!Array.isArray(i.submenu) ||
          i.submenu.length > 8 ||
          i.submenu.some((t) => typeof t !== 'string' || !t.trim()))
      ) {
        throw error('子菜单路径无效');
      }
      if (['menus', 'views'].includes(name) && !locations.includes(i.location as any)) {
        throw error('未知挂载位置 ' + i.location);
      }
      if (
        name === 'menus' &&
        (i.location?.startsWith('projection.') || i.location === 'context.projection') &&
        !m.permissions.includes('project.read')
      ) {
        throw error('投影菜单需授权 project.read');
      }
      if (name === 'configuration' && i.type === 'file') {
        if (!m.permissions.includes('files.import') || !i.command || !i.accept) {
          throw error('文件配置需要 files.import、accept 和校验命令');
        }
      }
      if (name === 'nativeTools') {
        const names = [i.executable, ...(Array.isArray(i.files) ? i.files : [])];
        if (
          !m.main ||
          !validProgram(i) ||
          new Set(names.map((name) => name?.toLowerCase())).size !== names.length ||
          names.some(
            (name) =>
              !name ||
              !m.files?.includes(name) ||
              !/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(name) ||
              name
                .split('/')
                .some(
                  (p) =>
                    p.endsWith('.') ||
                    p === '__proto__' ||
                    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
                ),
          ) ||
          i.args?.some((v) => v.includes('\0'))
        ) {
          throw error('原生工具需要独立 ID、标题及 files 中的相对 EXE 和依赖路径');
        }
      }
      if (
        name === 'views' &&
        ([i.width, i.height].some((n) => n !== undefined && (!Number.isSafeInteger(n) || n <= 0)) ||
          (i.standalone !== undefined && typeof i.standalone !== 'boolean'))
      ) {
        throw error('扩展视图尺寸或入口设置无效');
      }
      if (name === 'tutorialTemplates') {
        if (
          !validPapers(i.papers) ||
          new Set(i.papers.map((p) => p.id)).size !== i.papers.length ||
          i.papers.some((p) => !safeKey(p.id)) ||
          Object.keys(i).some(
            (key) => !['id', 'title', 'description', 'parameters', 'papers', 'settingsView'].includes(key),
          )
        ) {
          throw error('说明书模板需声明 papers，纸张 ID 不能重复，宽高须为正毫米数。');
        }
        if (
          !m.main ||
          !m.permissions.includes('project.read') ||
          !i.title?.trim() ||
          i.command !== undefined ||
          i.html !== undefined
        ) {
          throw error('说明书模板需声明 main、project.read 和标题，在入口中绑定绘制函数。');
        }
        if (
          i.settingsView !== undefined &&
          (!safeKey(i.settingsView) ||
            !m.contributes.views?.some((v) => v.id === i.settingsView && v.location === 'dialog' && v.html))
        ) {
          throw error('说明书设置须引用已声明的 HTML 对话框视图');
        }
        if (m.contributes.tutorial?.some((old) => old.type === 'template' && old.id === i.id)) {
          throw error('重复的说明书模板 ' + i.id);
        }
        const params = i.parameters === undefined ? [] : i.parameters;
        if (!validTutorialParameters(params) || new Set(params.map((f) => f.id)).size !== params.length) {
          throw error('说明书参数定义无效或重名');
        }
        for (const field of params) {
          if (
            !safeKey(field.id) ||
            (field.type === 'select' &&
              (!field.choices?.length ||
                new Set(field.choices.map((c) => c.value)).size !== field.choices.length)) ||
            (field.type !== 'select' && field.choices !== undefined) ||
            (field.type !== 'number' && (field.min !== undefined || field.max !== undefined))
          ) {
            throw error('说明书参数定义无效 ' + field.id);
          }
        }
        resolveParameters(params);
      }
      if (name === 'printOutputs') {
        if (
          !formatID.test(i.id!) ||
          /^(?:rgb|con|prn|aux|nul|lpt[0-9]|com[0-9])$/i.test(i.id!) ||
          !i.format
        ) {
          throw error('无效的印刷输出声明');
        }
        if (
          !['files', 'pixels'].includes(i.type ?? '') ||
          (i.type === 'pixels' && !['RGB', 'Gray'].includes(i.format))
        ) {
          throw error('此输出方案需要更新扩展，请从官方目录安装兼容版本。');
        }
        if (!m.permissions.includes('print.pixels')) {
          throw error('印刷回调需要 print.pixels 权限');
        }
      }
      if (name === 'projectionProviders') {
        if (
          i.location &&
          ![
            'projection.toolbar',
            'projection.source',
            'projection.target',
            'projection.results',
            'projection.footer',
          ].includes(i.location)
        ) {
          throw error('投影提供程序挂载位置无效');
        }
        if (
          !i.command ||
          !['detect', 'placement', 'clearance', 'overlay', 'validate'].includes(i.type || '')
        ) {
          throw error('投影提供程序需指定类型及命令');
        }
        if (
          !m.permissions.includes('project.read') ||
          !m.permissions.includes('ui.contribute') ||
          (i.type === 'overlay' && !m.permissions.includes('canvas.draw'))
        ) {
          throw error('投影提供程序缺少工程读取、界面或绘制权限');
        }
      }
      if (name === 'commands' && !i.title) {
        throw error('命令需要 title');
      }
      if (name === 'menus' && !i.command) {
        throw error('菜单需要 command');
      }
      if (name === 'keybindings' && !i.key) {
        throw error('快捷键缺少 key');
      }
      if (name === 'views' && !['dialog', 'tab', 'bottom', 'left', 'right'].includes(i.location || '')) {
        throw error('视图位置无效');
      }
      if (
        [
          'templates',
          'stocks',
          'mechanisms',
          'materials',
          'layout',
          'timeline',
          'views',
          'canvas2D',
          'viewport3D',
          'menus',
          'keybindings',
        ].includes(name) &&
        !m.permissions.includes('ui.contribute')
      ) {
        throw error('界面贡献需要 ui.contribute 权限');
      }
      if (name === 'commands' && !m.main) {
        throw error('脚本命令需要 main');
      }
      if (i.command && !commands.has(i.command)) {
        throw error('引用未注册命令 ' + i.command);
      }
      if (
        [
          'keybindings',
          'menus',
          'views',
          'mcp',
          'templates',
          'materials',
          'stocks',
          'layout',
          'mechanisms',
          'timeline',
          'canvas2D',
          'viewport3D',
          'validators',
          'productionPackage',
          'tutorial',
          'importers',
        ].includes(name) &&
        !i.command &&
        !i.html
      ) {
        throw error('缺少 command');
      }
      if ((name === 'exporters' || name === 'printOutputs') && !m.main) {
        throw error('文件提供者需要插件入口');
      }
      if (i.html && (!m.permissions.includes('ui.webview') || name !== 'views')) {
        throw error('自定义页面缺少权限');
      }
      if (
        name === 'mcp' &&
        (!m.permissions.includes('mcp') ||
          !i.command ||
          mcpName(m.id, i.id!).length > 84 ||
          i.inputSchema?.type !== 'object' ||
          JSON.stringify(i.inputSchema).includes('"$ref"'))
      ) {
        throw error('MCP 工具名称、权限或参数 Schema 无效');
      }
      if (
        ['importers', 'exporters'].includes(name) &&
        (!formatID.test(i.id!) ||
          [
            'exe',
            'dll',
            'cmd',
            'com',
            'bat',
            'msi',
            'scr',
            'ps1',
            'js',
            'hta',
            'vbs',
            'lnk',
            'reg',
            'url',
            'sys',
            'pif',
            'msc',
            'msix',
            'msu',
            'appx',
            'cpl',
            'chm',
            'inf',
            'ins',
            'isp',
            'wsf',
            'wsh',
            'vbe',
            'jse',
            'scf',
            'sct',
            'gadget',
            'jar',
            'psm1',
            'msp',
            'mst',
            'diagcab',
            'appinstaller',
            'website',
            'py',
            'sh',
            'vba',
            'ocx',
            'drv',
            'ws',
            'ps1xml',
          ].includes(i.id!))
      ) {
        throw error('文件扩展名无效');
      }
      condition(i.when, {});
      condition(i.enablement, {});
      condition(i.checked, {});
    }
  }
  for (const id of Object.keys(m.dependencies || {})) {
    if (!sid.test(id) || id === m.id) {
      throw error('无效依赖');
    }
  }
  return m;
}
const str = { type: 'string' };
const projectId = str;
const scope = { type: 'string', enum: ['sheet', 'production', 'project', 'image', 'media', 'all'] };
const includeUnavailable = { type: 'boolean' };
function tool(
  name: string,
  description: string,
  properties: object = {},
  required: string[] = [],
  readOnlyHint = true,
): ToolDefinition {
  return {
    name: 'kap_' + name,
    description,
    inputSchema: {
      type: 'object',
      properties: { projectId, ...properties },
      required,
      additionalProperties: false,
    },
    annotations: { readOnlyHint, openWorldHint: false, destructiveHint: false },
  };
}
export const EXT_TOOLS = [
  tool('export_formats', '实时查询可用的导出格式、扩展来源及缺项，生产或单板导出前先调用。', {
    scope,
    includeUnavailable,
  }),
  tool(
    'tutorial_templates',
    '列出说明书模板、参数、各自支持的 papers 与当前纸张。用 kap_settings_update 的 changes.tutorial 提交 templateId、paperId 及参数。',
    { includeUnavailable },
  ),
  tool('import_formats', '查询内置及扩展导入格式。使用 kap_project_open 传入本地文件路径，按后缀分派。', {
    scope,
    includeUnavailable,
  }),
  tool('extension_list', '列出本机扩展、启用及运行状态。'),
  tool('extension_get', '按 ID 查看扩展详情、贡献点和权限。', { id: str }, ['id']),
  tool('extension_commands', '列出允许 AI 调用的扩展命令。', { id: str }),
  tool('extension_tools', '列出扩展 MCP 工具及参数。', { id: str }),
  tool(
    'extension_invoke',
    '按清单调用已授权公开命令，修改时传 expectedRevision。',
    { id: str, command: str, args: { type: 'object' }, expectedRevision: { type: 'integer', minimum: 0 } },
    ['id', 'command'],
    false,
  ),
  tool('extension_diagnostics', '查询扩展运行指标和最近错误。', { id: str }),
];
