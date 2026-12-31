import { boardSurface, extensionTask, runNative, saveExtensionFile } from './native-tools';
import type { NativeInput, NativeRunOptions } from '../../sdk/index';
import { error, hooks as names } from './api';
import { extensionQuery } from './queries';
import type { Project } from '../core/types';
import type { Installed, UIAction, Request } from './registry';
import { readSettingFile } from './setting-files';

type Callback = (value: any) => any;
type Disposable = { dispose(): void };
type HookEntry = { fn: Callback; priority: number };
type Invocation = {
  request: Request;
  actions: UIAction[];
  report: (message: string, ratio?: number) => void;
  signal: AbortSignal;
};
const makeEdit = (commands: any[]) => {
  const run = (name: string, args: any = {}, as?: string) =>
    commands.push({ name: name.startsWith('kap_') ? name : 'kap_' + name, args, as });
  const domain = (prefix: string) =>
    new Proxy(
      {},
      {
        get(_, key: string) {
          return (args: any, as?: string) =>
            run(prefix + '_' + key.replace(/[A-Z]/g, (s) => '_' + s.toLowerCase()), args, as);
        },
      },
    );
  return {
    run,
    parts: {
      createRectangle: (p: any, as?: string) => run('part_create', { ...p, shape: 'rectangle' }, as),
      createCircle: (p: any, as?: string) => run('part_create', { ...p, shape: 'circle' }, as),
      createPolygon: (p: any, as?: string) => run('part_create', { ...p, shape: 'polygon' }, as),
      update: (p: any) => run('part_update', p),
      delete: (p: any) => run('part_delete', p),
    },
    projection: domain('projection'),
    modules: domain('module'),
    joints: domain('joint'),
    folders: domain('folder'),
    materials: domain('material'),
    steps: domain('step'),
    stocks: domain('stock'),
  };
};

// Bundled modules use the editor's own JS realm. A private module scope prevents accidental global name clashes.
async function load(code: string, format: string | undefined) {
  const source =
    format === 'esm'
      ? code
      : 'const module={exports:{}}; const exports=module.exports;\n' +
        code +
        '\nexport default module.exports.default ?? module.exports;';
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    const mod = await import(/* @vite-ignore */ url);
    const def = mod.default ?? mod;
    if (typeof def.activate !== 'function') {
      throw error('缺少 activate(ctx)');
    }
    return def;
  } finally {
    URL.revokeObjectURL(url);
  }
}
export function createRuntime(ext: Installed) {
  const pkg = ext.module!;
  const commands = new Map<string, Callback>();
  const providers = new Map<string, Callback>();
  function register(kind: 'exporters' | 'printOutputs' | 'tutorialTemplates', id: string, fn: Callback) {
    ensure();
    const key = kind + ':' + id;
    if (!ext.manifest.contributes[kind]?.some((i) => i.id === id) || providers.has(key)) {
      throw error('提供者未声明或重复 ' + key);
    }
    providers.set(key, fn);
    return disposable(() => providers.delete(key));
  }
  const handlers = new Map<string, HookEntry[]>();
  const subscriptions = new Set<Disposable>();
  const lifetime = new AbortController();
  let definition: any;
  let current: Invocation | undefined;
  const ensure = () => {
    lifetime.signal.throwIfAborted();
  };
  const send = (kind: string, payload: unknown) => {
    ensure();
    if (current) {
      current.actions.push({ kind, payload });
      return;
    }
    if (['draw', 'view', 'post', 'status', 'message'].includes(kind)) {
      ext.require(kind === 'draw' ? 'canvas.draw' : 'ui.contribute');
      ext.owner.ui?.apply(ext, { kind, payload });
      return;
    }
    throw error('请在命令回调中调用 ' + kind);
  };
  const disposable = (fn: () => void) => {
    ensure();
    const d = {
      dispose: () => {
        if (subscriptions.delete(d)) {
          fn();
        }
      },
    };
    subscriptions.add(d);
    return d;
  };
  const add = (name: string, fn: Callback, priority = 0) => {
    ensure();
    if (!names.includes(name as any)) {
      throw error('未知 Hook ' + name);
    }
    const list = handlers.get(name) ?? [];
    const item = { fn, priority };
    list.push(item);
    list.sort((a, b) => b.priority - a.priority);
    handlers.set(name, list);
    ext.listeners.add(name);
    return disposable(() => {
      const at = list.indexOf(item);
      if (at >= 0) {
        list.splice(at, 1);
      }
      if (!list.length) {
        handlers.delete(name);
        ext.listeners.delete(name);
      }
    });
  };
  const active = (): Project => {
    ensure();
    ext.require('project.read');
    const p = current?.request.project ?? ext.owner.ui?.project?.() ?? ext.owner.engine?.activeProject;
    if (!p) {
      throw error('没有活动工程');
    }
    return p;
  };
  const query = (name: string, args: any = {}) => extensionQuery(active(), name, args);
  const ctx = {
    signal: lifetime.signal,
    native: {
      run: (id: string, options: NativeRunOptions = {}) => runNative(ext, id, options, lifetime.signal),
    },
    files: {
      save: (
        name: string,
        data: NativeInput,
        options?: { prompt?: boolean; overwrite?: boolean; outputPath?: string },
      ) => saveExtensionFile(ext, lifetime.signal, name, data, options),
    },
    exporters: { register: (id: string, fn: Callback) => register('exporters', id, fn) },
    print: { register: (id: string, fn: Callback) => register('printOutputs', id, fn) },
    tutorial: {
      register: (id: string, fn: Callback) => {
        ext.require('production.write');
        ext.require('project.read');
        if (typeof fn !== 'function') {
          throw error('说明书模板缺少绘制函数');
        }
        return register('tutorialTemplates', id, fn);
      },
    },
    resources: {
      read: (path: string) => {
        ensure();
        const data = pkg.resources.get(path);
        if (!data) {
          throw error('包内资源不存在 ' + path);
        }
        return data.slice();
      },
      list: () => [...pkg.resources.keys()],
    },
    workbench: () => {
      ensure();
      ext.require('ui.contribute');
      return ext.owner.ui?.workbench?.();
    },
    subscriptions,
    commands: {
      register: (id: string, fn: Callback) => {
        ensure();
        if (commands.has(id)) {
          throw error('重复命令 ' + id);
        }
        commands.set(id, fn);
        return disposable(() => commands.delete(id));
      },
      execute: (id: string, args: any = {}) => {
        ensure();
        const fn = commands.get(id);
        if (!fn) {
          throw error('未注册扩展命令 ' + id);
        }
        return fn(args);
      },
    },
    hooks: {
      on: add,
      register: add,
      context: () => {
        ensure();
        return ext.has('project.read') ? (ext.owner.ui?.context?.() ?? {}) : {};
      },
    },
    selection: {
      get: () => {
        ensure();
        return ext.has('project.read') ? (ext.owner.engine?.selectionIds ?? []) : [];
      },
      set: (partIds: string[]) => send('selection', partIds),
      onDidChange: (fn: Callback) => add('onDidChangeSelection', fn),
    },
    projects: { active, onDidChange: (fn: Callback) => add('onDidChangeProject', fn) },
    workspace: {
      async edit(label: string, options: object, fn: Callback) {
        const commands: any[] = [];
        await fn(makeEdit(commands));
        send('edit', { label, options, commands });
      },
    },
    storage: {
      get: (k: string, d: any) => (Object.hasOwn(ext.storage, k) ? ext.storage[k] : d),
      set: (key: string, value: unknown) => send('storage', { key, value }),
    },
    settings: {
      get: (k: string, d: any) => ext.info.settings[k] ?? d,
      readFile: (id: string) => {
        ensure();
        return readSettingFile(ext, id);
      },
    },
    window: {
      message: (text: string) => send('message', String(text)),
      showView: (id: string) => send('view', id),
      postMessage: (id: string, value: unknown) => send('post', { id, value }),
      status: (id: string, text: string) => send('status', { id, text }),
    },
    projection: {
      detect: (args: any) => query('tab_detect', args),
      preview: (args: any) => query('projection_preview', args),
      check: (args: any) => query('projection_check', args),
      list: (args: any) => query('projection_list', args),
      open: (args = {}) => send('projectionOpen', args),
    },
    geometry: {
      surface: (id: string) => boardSurface(active(), id, lifetime.signal),
      localToWorld: (partId: string, point: number[]) => query('geometry_local', { partId, point }),
      worldToLocal: (partId: string, point: number[]) => query('geometry_world', { partId, point }),
      section: (partA: string, partB: string, section = 0.5) =>
        query('geometry_section', { partA, partB, section }),
      relativePose: (partA: string, partB: string) => query('geometry_relative', { partA, partB }),
      contact: (partA: string, partB: string) => query('geometry_contact', { partA, partB }),
      sweep: (partA: string, partB: string, offset: number[]) =>
        query('geometry_sweep', { partA, partB, offset }),
    },
    canvas: {
      draw: (shapes: any[], view?: string) => send('draw', view ? { shapes, view } : shapes),
      clear: (view?: string) => send('draw', view ? { shapes: [], view } : []),
      getCamera: () => (ext.has('canvas.draw') ? ext.owner.ui?.camera() : undefined),
    },
    tasks: {
      begin: (title: string) =>
        extensionTask(ext, ext.has('project.read') ? active() : undefined, lifetime.signal, title),
      progress: (message: string, ratio?: number) => current?.report(message, ratio),
      get signal() {
        return current?.signal ?? lifetime.signal;
      },
    },
    log: { info: (text: string) => ext.log(text, 'info'), error: (text: string) => ext.log(text, 'error') },
  };
  const dispose = () => {
    if (lifetime.signal.aborted) {
      return;
    }
    lifetime.abort();
    for (const d of [...subscriptions]) {
      try {
        d.dispose();
      } catch (e) {
        ext.log(String(e), 'error');
      }
    }
    subscriptions.clear();
    providers.clear();
    commands.clear();
    handlers.clear();
    ext.listeners.clear();
  };
  return {
    dispose,
    signal: lifetime.signal,
    async run(call: Invocation) {
      ensure();
      current = call;
      try {
        const { type, name, payload } = call.request;
        if (type === 'start') {
          definition = await load(pkg.code, pkg.manifest.moduleFormat);
          ensure();
          await definition.activate(ctx);
          ensure();
          for (const cmd of ext.manifest.contributes.commands ?? []) {
            if (!commands.has(cmd.id!)) {
              throw error('没有注册命令 ' + cmd.id);
            }
          }
          for (const key of ['printOutputs', 'exporters', 'tutorialTemplates'] as const) {
            for (const item of ext.manifest.contributes[key] ?? []) {
              if (!item.command && !providers.has(key + ':' + item.id)) {
                throw error('未注册文件提供者 ' + item.id);
              }
            }
          }
        } else if (type === 'stop') {
          await definition?.deactivate?.();
        } else if (type === 'hook') {
          for (const entry of [...(handlers.get(name) ?? [])]) {
            ensure();
            const result = await entry.fn(payload);
            if (result === false || result?.cancel) {
              return result;
            }
          }
        } else if (type === 'provider') {
          const provider = providers.get(name);
          if (!provider) {
            throw error('未注册提供者 ' + name);
          }
          return await provider(payload);
        } else {
          return await ctx.commands.execute(name, payload);
        }
      } finally {
        current = undefined;
      }
    },
  };
}
