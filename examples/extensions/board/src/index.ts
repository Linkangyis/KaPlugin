import { defineExtension } from '@kaplugin/sdk';
export default defineExtension({
  activate(ctx) {
    ctx.commands.register('build', async (args = {}) => {
      const p = ctx.projects.active();
      const width = Number(args.width ?? ctx.settings.get('width', 120));
      await ctx.workspace.edit(
        '创建标准底板',
        { expectedRevision: p.revision, parameters: { width } },
        (edit) => {
          edit.parts.createRectangle({ width, height: 80, thickness: 3, name: '扩展底板' });
        },
      );
      return { width };
    });
  },
});
