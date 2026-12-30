import { defineExtension } from '@kaplugin/sdk';
export default defineExtension({
  activate(ctx) {
    ctx.commands.register('open', () => ctx.window.showView('welcome'));
    ctx.hooks.on('onDidReceiveMessage', () => {
      const n = ctx.storage.get('count', 0) + 1;
      ctx.storage.set('count', n);
      ctx.window.status('count', '已点击 ' + n);
      ctx.window.postMessage('welcome', '点击次数 ' + n);
    });
  },
});
