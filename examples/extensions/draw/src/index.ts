import { defineExtension } from '@kaplugin/sdk';
export default defineExtension({
  activate(ctx) {
    let start: number[] | undefined;
    ctx.commands.register('draw', async (e) => {
      if (!e.snapped) {
        return;
      }
      if (e.type === 'pointerdown') {
        start = e.snapped;
        return;
      }
      if (!start) {
        return;
      }
      const [x, y] = start;
      const [u, v] = e.snapped;
      const points = [
        [x, y],
        [u, y],
        [u, v],
        [x, v],
      ];
      if (e.type === 'pointermove') {
        ctx.canvas.draw([{ points: [...points, points[0]] }]);
      }
      if (e.type === 'pointerup') {
        start = undefined;
        ctx.canvas.clear();
        if (x === u || y === v) {
          return;
        }
        await ctx.workspace.edit(
          '绘制网格矩形',
          { expectedRevision: ctx.projects.active().revision },
          (edit) => edit.parts.createPolygon({ name: '绘制板', outline: points }),
        );
      }
    });
  },
});
