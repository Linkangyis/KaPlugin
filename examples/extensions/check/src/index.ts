import { defineExtension } from '@kaplugin/sdk';
export default defineExtension({
  activate(ctx) {
    ctx.commands.register('inspect', () =>
      ctx.projects
        .active()
        .parts.filter((p) => p.thickness < 2)
        .map((p) => ({ partId: p.id, message: p.code + ' 薄于 2 mm' })),
    );
    ctx.commands.register('inventory', () => [
      {
        name: 'parts.txt',
        text: ctx.projects
          .active()
          .parts.map((p) => p.code + ' ' + p.name)
          .join('\\n'),
      },
    ]);
  },
});
