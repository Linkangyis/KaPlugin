import { EditorError } from './types';

export interface CommandCreatorDefinition {
  primary: 'id';
  outputs: readonly string[];
}
export type CommandCreatorRegistry = Readonly<Record<string, CommandCreatorDefinition>>;
type ReferenceOutput = string | string[];
type CommandResult = Record<string, unknown>;
export const BASE_CREATORS: CommandCreatorRegistry = Object.fromEntries(
  [
    'folder_create',
    'part_create',
    'part_duplicate',
    'module_create',
    'module_duplicate',
    'joint_create',
    'material_create',
    'asset_create',
    'step_create',
    'camera_create',
    'stock_create',
    'texture_layer_add',
    'texture_layer_duplicate',
  ].map((name) => ['kap_' + name, { primary: 'id' as const, outputs: [] }]),
);

/** Stage-only named outputs. No object paths, indexing, forward references or evaluation. */
export class StageCommandReferences {
  private primary = new Map<string, string>();
  private outputs = new Map<string, Map<string, ReferenceOutput>>();
  constructor(
    private readonly creators: CommandCreatorRegistry = {},
    private readonly parts?: () => readonly { code: string; id: string }[],
  ) {}

  canBind(commandName: string) {
    return Object.hasOwn(BASE_CREATORS, commandName) || Object.hasOwn(this.creators, commandName);
  }
  has(alias: string) {
    return this.primary.has(alias);
  }
  get size() {
    return this.primary.size;
  }
  get idMap(): Record<string, string> {
    return Object.fromEntries(this.primary);
  }

  bind(alias: string, commandName: string, result: CommandResult) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(alias) || this.has(alias)) {
      throw new EditorError('INVALID_ARGUMENT', '事务中的别名无效或重复', { alias });
    }
    if (!this.canBind(commandName)) {
      throw new EditorError('INVALID_ARGUMENT', 'as 只能用于已注册的创建或复制命令', {
        alias,
        name: commandName,
      });
    }
    if (typeof result.id !== 'string' || !result.id) {
      throw new EditorError('INVALID_ARGUMENT', '命令没有返回可引用的新对象 ID', {
        alias,
        name: commandName,
      });
    }
    const named = new Map<string, ReferenceOutput>([['id', result.id]]);
    const allowed = this.creators[commandName]?.outputs ?? [];
    const raw = result.outputRefs;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const name of allowed) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) || name === 'id') {
          throw new EditorError('INVALID_ARGUMENT', '创建命令的输出引用注册无效', { name, commandName });
        }
        const value = (raw as CommandResult)[name];
        if (value === undefined || value === null) {
          continue;
        }
        if (typeof value === 'string' && value) {
          named.set(name, value);
        } else if (Array.isArray(value) && value.every((id) => typeof id === 'string' && id.length > 0)) {
          named.set(name, [...value]);
        } else {
          throw new EditorError('INVALID_ARGUMENT', '创建命令的命名输出必须是 ID 或 ID 数组', {
            alias,
            name,
          });
        }
      }
    }
    this.primary.set(alias, result.id);
    this.outputs.set(alias, named);
  }

  resolve(value: unknown, path = 'args'): any {
    if (Array.isArray(value)) {
      return value.map((item, index) => this.resolve(item, `${path}[${index}]`));
    }
    if (value && typeof value === 'object') {
      if (Object.hasOwn(value, '$code')) {
        const code = (value as { $code: unknown }).$code;
        if (Object.keys(value).length !== 1 || typeof code !== 'string' || !code.trim()) {
          throw new EditorError('INVALID_ARGUMENT', '零件编号引用只能包含一个非空 $code', { path });
        }
        const matches = (this.parts?.() ?? []).filter((part) => part.code === code);
        if (!matches.length) {
          throw new EditorError('NOT_FOUND', '找不到零件编号 ' + code, { path, code });
        }
        if (matches.length !== 1) {
          throw new EditorError('AMBIGUOUS_CODE', '零件编号不唯一，请使用稳定 ID 或别名', {
            path,
            code,
            candidates: matches.map((p) => p.id),
          });
        }
        return matches[0].id;
      }
      if (Object.hasOwn(value, '$ref')) {
        const reference = (value as { $ref?: unknown }).$ref;
        if (
          Object.keys(value).length !== 1 ||
          typeof reference !== 'string' ||
          !/^([A-Za-z][A-Za-z0-9_-]{0,63})(?:\.([A-Za-z][A-Za-z0-9_]{0,63}))?$/.test(reference)
        ) {
          throw new EditorError(
            'INVALID_ARGUMENT',
            '引用只能是仅含 $ref 的对象，并使用别名或已注册的命名输出',
            { path },
          );
        }
        const [alias, output = 'id'] = reference.split('.');
        const named = this.outputs.get(alias);
        if (!named) {
          throw new EditorError('INVALID_ARGUMENT', '引用别名不存在或尚未创建', {
            path,
            alias,
            availableAliases: [...this.primary.keys()],
          });
        }
        const resolved = named.get(output);
        if (resolved === undefined) {
          throw new EditorError('INVALID_ARGUMENT', '该创建命令没有提供这个命名输出', {
            path,
            alias,
            output,
            availableOutputs: [...named.keys()],
          });
        }
        return Array.isArray(resolved) ? [...resolved] : resolved;
      }
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, this.resolve(item, `${path}.${key}`)]),
      );
    }
    return value;
  }
}
