import { defineExtension } from '@kaplugin/sdk';
export default defineExtension({
  activate(ctx) {
    let a: number[] | undefined;
    ctx.commands.register('measure', (e) => {
      if (e.type !== 'pointerdown' || !e.point) {
        return;
      }
      if (!a) {
        a = e.point;
        ctx.canvas.draw([{ points: [e.point], radius: 4 }]);
        return;
      }
      const b = e.point;
      const d = Math.hypot(...a.map((v, i) => v - b[i])).toFixed(2) + ' mm';
      ctx.canvas.draw([{ points: [a, b] }, { points: [b], text: d }]);
      ctx.window.message(d);
      a = undefined;
    });
  },
});
