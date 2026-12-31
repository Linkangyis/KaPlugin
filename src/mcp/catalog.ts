import { DOMAIN_TOOLS, discoveryFields, objectSchema, validateToolArguments } from '../core/schema';
import { EditorError, type ToolDefinition, type ToolPolicy } from '../core/types';
import { BASE_CREATORS, type CommandCreatorRegistry } from '../core/command-references';
import { MECHANICS_CREATORS } from '../mechanics/tools-schema';
import { G2_CREATORS } from '../mechanics/g2-tools-schema';
import { isImmediateControlTool } from '../bridge/control-tools';
import { IO_TOOLS } from '../io/tool-catalog';
import { EXT_TOOLS } from '../extensions/api';
import { SCENE_QUERY_TOOLS } from './scene-schema';
import {
  MANUFACTURING_TOOLS,
  MANUFACTURING_JOB_START_SCHEMAS,
  MANUFACTURING_JOB_TOOLS,
} from '../manufacturing/service-schema';
import {
  MECHANISM_CHECK_TOOLS,
  MECHANISM_PLAYBACK_TOOLS,
  MECHANISM_PHYSICS_TOOLS,
} from '../mechanics/service-schema';
import Ajv from 'ajv';
import { cloneData } from '../core/clone-data';

// Static descriptions are shared by the command router, document generator and Go tools/list.
// Only draft-safe engine writes qualify for a transaction. No registration means no access.
export const creators: CommandCreatorRegistry = {
  ...BASE_CREATORS,
  ...MECHANICS_CREATORS,
  ...G2_CREATORS,
  kap_projection_apply: { primary: 'id', outputs: ['jointIds', 'partIds'] },
  kap_module_duplicate: { primary: 'id', outputs: ['partIds'] },
  kap_connector_create: { primary: 'id', outputs: ['jointId', 'partA', 'partB', 'partIds'] },
};
export const transient = new Set(['kap_selection_set', 'kap_view_set', 'kap_playback_set']);
const standalone = new Set([
  'kap_batch',
  'kap_edit_stage',
  'kap_project_create',
  'kap_project_import_data',
  'kap_project_activate',
  'kap_project_close',
  'kap_history_undo',
  'kap_history_redo',
  ...transient,
]);
const jobNames = new Set([
  ...Object.keys(MANUFACTURING_JOB_START_SCHEMAS),
  ...MANUFACTURING_JOB_TOOLS.map((x) => x.name),
]);
const definitions: ToolDefinition[] = [];

const entries = new Map<string, ToolDefinition>();
const ajv = new Ajv({ strict: false, allErrors: true });
const validators = new Map<string, ReturnType<typeof ajv.compile>>();
type Route =
  | 'domain'
  | 'scene'
  | 'discovery'
  | 'extension'
  | 'io'
  | 'manufacturing'
  | 'productionJob'
  | 'mechanismCheck'
  | 'mechanismPhysics'
  | 'playback';
function describe(tool: ToolDefinition, route: Route): ToolDefinition {
  const { name, inputSchema } = tool;
  const stageable = route === 'domain' && !standalone.has(name) && !tool.annotations?.readOnlyHint;
  const creator = stageable && Object.hasOwn(creators, name) ? creators[name] : undefined;
  const lastOnly = name === 'kap_layout_pack' || name === 'kap_layout_set';
  const policy: ToolPolicy = {
    route,
    batchable: stageable,
    stageable,
    acceptsAlias: !!creator,
    outputRefs: creator ? ['id', ...creator.outputs] : [],
    revision: (inputSchema.required as string[] | undefined)?.includes('expectedRevision')
      ? 'required'
      : Object.hasOwn(inputSchema.properties ?? {}, 'expectedRevision')
        ? 'optional'
        : 'unsupported',
    lastOnly,
    immediate: isImmediateControlTool(name),
  };
  const tag = stageable
    ? '可入阶段/批处理' + (lastOnly ? '，须最后' : '') + (creator ? '，可用 as' : '')
    : '单独调用';
  return { ...tool, description: '【' + tag + '】' + tool.description, _meta: { 'kaplugin/editor': policy } };
}
function register(route: Route, tools: ToolDefinition[]) {
  for (const t of tools) {
    if (entries.has(t.name)) {
      throw Error('重复注册工具 ' + t.name);
    }
    const definition = describe(t, route);
    entries.set(t.name, definition);
    definitions.push(definition);
    if (route !== 'domain') {
      validators.set(t.name, ajv.compile(t.inputSchema));
    }
  }
}
register('scene', SCENE_QUERY_TOOLS);
register('discovery', [
  {
    name: 'kap_tool_search',
    description:
      '按关键词或 names 找工具，返回必填参数、可否放入阶段或批处理、as 和命名输出。默认只返回 12 项。includeSchema:true 取精确参数。无需工程。',
    inputSchema: objectSchema(discoveryFields, []),
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: false },
  },
]);
register('domain', DOMAIN_TOOLS);
register('extension', EXT_TOOLS);
register('io', IO_TOOLS);
for (const tool of MANUFACTURING_TOOLS) {
  register(jobNames.has(tool.name) ? 'productionJob' : 'manufacturing', [tool]);
}
register('mechanismCheck', MECHANISM_CHECK_TOOLS);
register('playback', MECHANISM_PLAYBACK_TOOLS);
register('mechanismPhysics', MECHANISM_PHYSICS_TOOLS);
export const toolCatalog = definitions;
export const domainCatalog = definitions.filter((t) => t._meta?.['kaplugin/editor'].route === 'domain');
export const toolPolicy = (name: string) => entries.get(name)?._meta?.['kaplugin/editor'];
export const extensionDefinition = (tool: ToolDefinition) => describe(tool, 'extension');

export function suggestTools(name: string) {
  const clean = name.trim().toLowerCase().replace(/^kap_/, '').slice(0, 85);
  if (!clean) {
    return [];
  }
  // Suggestions never change the requested command.
  function distance(candidate: string) {
    const row = Array.from({ length: clean.length + 1 }, (_, i) => i);
    for (let i = 1; i <= candidate.length; i++) {
      let diagonal = row[0];
      row[0] = i;
      for (let j = 1; j <= clean.length; j++) {
        const above = row[j];
        row[j] = Math.min(above + 1, row[j - 1] + 1, diagonal + Number(candidate[i - 1] !== clean[j - 1]));
        diagonal = above;
      }
    }
    return row[clean.length];
  }
  return definitions
    .map((t) => ({ name: t.name, d: distance(t.name.slice(4)) }))
    .filter((x) => x.d <= Math.max(3, Math.ceil(clean.length / 3)))
    .sort((a, b) => a.d - b.d)
    .slice(0, 3)
    .map((x) => x.name);
}
export function requireTool(name: string) {
  const def = entries.get(name);
  if (!def) {
    throw new EditorError('NOT_FOUND', '未注册工具 ' + name + '，请用 kap_tool_search 查找。', {
      name,
      kind: 'UNKNOWN_TOOL',
      suggestions: suggestTools(name),
    });
  }
  return def;
}
export function validateCall(name: string, args: unknown) {
  const policy = requireTool(name)._meta!['kaplugin/editor'];
  if (policy.route === 'domain') {
    validateToolArguments(name, args);
  } else {
    const validate = validators.get(name)!;
    if (!validate(args)) {
      throw new EditorError(
        'INVALID_ARGUMENT',
        ajv.errorsText(validate.errors),
        validate.errors?.map((e) => ({ path: e.instancePath, message: e.message, params: e.params })),
      );
    }
  }
  return policy;
}
type Filter = {
  query?: string;
  names?: string[];
  stageable?: boolean;
  batchable?: boolean;
  readOnly?: boolean;
  offset?: number;
  limit?: number;
  includeSchema?: boolean;
};
export function discoverTools(
  args: Filter = {},
  dynamic: ToolDefinition[] = [],
  full = false,
  scope: ToolDefinition[] = definitions,
) {
  const all = [...scope, ...dynamic.map((t) => (t._meta ? t : extensionDefinition(t)))];
  const normalize = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '');
  const q = args.query?.trim().split(/\s+/).map(normalize).filter(Boolean) ?? [];
  const names = args.names ? new Set(args.names) : null;
  const matches = all.filter((t) => {
    const p = t._meta!['kaplugin/editor'];
    return (
      (!names || names.has(t.name)) &&
      (args.stageable === undefined || args.stageable === p.stageable) &&
      (args.batchable === undefined || args.batchable === p.batchable) &&
      (args.readOnly === undefined || args.readOnly === !!t.annotations?.readOnlyHint) &&
      q.every((term) => normalize(t.name + ' ' + t.description + ' ' + p.route).includes(term))
    );
  });
  if (q.length) {
    matches.sort(
      (a, b) => Number(normalize(b.name).includes(q[0])) - Number(normalize(a.name).includes(q[0])),
    );
  }
  const offset = args.offset ?? 0;
  const limit = args.limit ?? (full ? all.length : 12);
  const page = matches.slice(offset, offset + limit);
  const missing = (args.names ?? []).filter((n) => !all.some((t) => t.name === n));
  return {
    total: matches.length,
    offset,
    returned: page.length,
    nextOffset: offset + page.length < matches.length ? offset + page.length : null,
    ...(missing.length
      ? { missing: missing.map((name) => ({ name, suggestions: suggestTools(name) })) }
      : {}),
    tools: page.map((t) => {
      if (full && args.includeSchema !== false) {
        return cloneData(t);
      }
      return {
        name: t.name,
        description: t.description,
        readOnly: !!t.annotations?.readOnlyHint,
        ...cloneData(t._meta!['kaplugin/editor']),
        required: cloneData(t.inputSchema.required ?? []),
        arguments: Object.keys(t.inputSchema.properties ?? {}),
        ...(args.includeSchema ? { inputSchema: cloneData(t.inputSchema) } : {}),
      };
    }),
  };
}
