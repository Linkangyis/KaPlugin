// Injected only into QuickJS. The host supplies JSON snapshots and accepts typed operations.
globalThis.module = { exports: {} };
globalThis.exports = module.exports;
globalThis.__run = (() => {
  const commands = new Map();
  const hooks = new Map();
  const subscriptions = new Set();
  let extension;
  let request;
  let actions;
  let state;
  const disposable = (fn) => {
    const d = {
      dispose: () => {
        fn();
        subscriptions.delete(d);
      },
    };
    subscriptions.add(d);
    return d;
  };
  const send = (kind, payload) => actions.push({ kind, payload });
  const add = (name, fn, priority = 0) => {
    const list = hooks.get(name) || [];
    const item = { fn, priority };
    list.push(item);
    list.sort((a, b) => b.priority - a.priority);
    hooks.set(name, list);
    return disposable(() => {
      const at = list.indexOf(item);
      if (at >= 0) {
        list.splice(at, 1);
      }
    });
  };
  const makeEdit = (commands) => {
    const run = (name, args = {}, as) =>
      commands.push({ name: name.startsWith('kap_') ? name : 'kap_' + name, args, as });
    const domain = (prefix) =>
      new Proxy(
        {},
        {
          get(_, key) {
            return (args, as) =>
              run(prefix + '_' + key.replace(/[A-Z]/g, (s) => '_' + s.toLowerCase()), args, as);
          },
        },
      );
    return {
      run,
      parts: {
        ...{},
        createRectangle: (p, as) => run('part_create', { ...p, shape: 'rectangle' }, as),
        createCircle: (p, as) => run('part_create', { ...p, shape: 'circle' }, as),
        createPolygon: (p, as) => run('part_create', { ...p, shape: 'polygon' }, as),
        update: (p) => run('part_update', p),
        delete: (p) => run('part_delete', p),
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
  const query = (name, args = {}) => {
    const reply = JSON.parse(__projectionQuery(JSON.stringify({ name: 'kap_' + name, args })));
    if (reply.error) {
      throw Object.assign(Error(reply.error), { code: reply.code });
    }
    return reply.result;
  };
  const ctx = {
    projection: {
      detect: (args) => query('tab_detect', args),
      preview: (args) => query('projection_preview', args),
      check: (args) => query('projection_check', args),
      list: (args) => query('projection_list', args),
      open: (args = {}) => send('projectionOpen', args),
    },
    subscriptions,
    commands: {
      register(id, fn) {
        if (commands.has(id)) {
          throw Error('重复命令 ' + id);
        }
        commands.set(id, fn);
        return disposable(() => commands.delete(id));
      },
      execute(id, args) {
        if (!commands.has(id)) {
          throw Error('未注册扩展命令 ' + id);
        }
        return commands.get(id)(args);
      },
    },
    hooks: { on: add, register: add, context: () => request.context ?? {} },
    selection: {
      get: () => request.selection,
      set: (partIds) => send('selection', partIds),
      onDidChange: (fn) => add('onDidChangeSelection', fn),
    },
    projects: {
      active: () => {
        if (!request.project) {
          throw Error('没有工程或未授予读取权限');
        }
        return request.project;
      },
      onDidChange: (fn) => add('onDidChangeProject', fn),
    },
    workspace: {
      async edit(label, options, fn) {
        const commands = [];
        await fn(makeEdit(commands));
        send('edit', { label, options, commands });
      },
    },
    storage: {
      get: (k, d) => (Object.hasOwn(state, k) ? state[k] : d),
      set(k, v) {
        state[k] = v;
        send('storage', { key: k, value: v });
      },
    },
    settings: { get: (k, d) => request.settings[k] ?? d },
    window: {
      message: (text) => send('message', String(text)),
      showView: (id) => send('view', id),
      postMessage: (id, value) => send('post', { id, value }),
      status: (id, text) => send('status', { id, text }),
    },
    geometry: {
      localToWorld: (partId, point) => query('geometry_local', { partId, point }),
      worldToLocal: (partId, point) => query('geometry_world', { partId, point }),
      section: (partA, partB, section = 0.5) => query('geometry_section', { partA, partB, section }),
      relativePose: (partA, partB) => query('geometry_relative', { partA, partB }),
      contact: (partA, partB) => query('geometry_contact', { partA, partB }),
      sweep: (partA, partB, offset) => query('geometry_sweep', { partA, partB, offset }),
    },
    canvas: {
      draw: (shapes, view) => send('draw', view ? { shapes, view } : shapes),
      clear: (view) => send('draw', view ? { shapes: [], view } : []),
      getCamera: () => request.camera,
    },
    tasks: { progress: (message, ratio) => globalThis.__report(JSON.stringify({ message, ratio })) },
    log: { info: (text) => send('log', String(text)), error: (text) => send('error', String(text)) },
  };
  globalThis.console = { log: ctx.log.info, error: ctx.log.error, warn: ctx.log.info };
  return async (input, pixels) => {
    request = JSON.parse(input);
    actions = [];
    state = request.storage;
    let result;
    if (request.type === 'start') {
      extension = module.exports.default || module.exports;
      if (typeof extension.activate !== 'function') {
        throw Error('缺少 activate(ctx)');
      }
      await extension.activate(ctx);
      result = { commands: [...commands.keys()] };
    } else if (request.type === 'stop') {
      await extension?.deactivate?.();
      for (const d of subscriptions) {
        d.dispose();
      }
    } else if (request.type === 'hook') {
      for (const entry of [...(hooks.get(request.name) || [])]) {
        const value = await entry.fn(request.payload);
        if (value === false || value?.cancel) {
          result = value;
          break;
        }
      }
    } else {
      if (pixels) {
        request.payload.pixels = new Uint8Array(pixels);
      }
      result = await ctx.commands.execute(request.name, request.payload);
      if (pixels) {
        if (!(result instanceof Uint8Array)) {
          throw Error('印刷回调必须返回 Uint8Array');
        }
        globalThis.__printOutput =
          result.byteOffset === 0 && result.byteLength === result.buffer.byteLength
            ? result.buffer
            : result.slice().buffer;
        delete request.payload.pixels;
        result = undefined;
      }
    }
    const listeners = [...hooks.keys()].filter((name) => hooks.get(name).length);
    return JSON.stringify({ result, actions, hooks: listeners });
  };
})();
