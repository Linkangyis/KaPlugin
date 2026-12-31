import { defineExtension } from '@kaplugin/sdk';
export default defineExtension({
  activate(ctx) {
    ctx.commands.register('open', () => ctx.window.showView('welcome'));
    ctx.commands.register('reset', () => {
      ctx.storage.set('count', 0);
      ctx.window.status('count', '已点击 0');
      ctx.window.postMessage('welcome', '点击次数 0');
    });
    ctx.hooks.on('onDidReceiveMessage', ({ view, value }) => {
      if (view !== 'welcome' || value?.action !== 'count') {
        return;
      }
      const n = ctx.storage.get('count', 0) + 1;
      ctx.storage.set('count', n);
      ctx.window.status('count', '已点击 ' + n);
      ctx.window.postMessage('welcome', '点击次数 ' + n);
    });
  },
});
