import { defineExtension } from '@kaplugin/sdk';
export default defineExtension({
  activate(ctx) {
    ctx.commands.register('count', ({ minThickness = 0 } = {}) => ({
      count: ctx.projects.active().parts.filter((p) => p.thickness >= minThickness).length,
    }));
  },
});
