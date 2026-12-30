import { defineExtension } from '@kaplugin/sdk';
export default defineExtension({
  activate(ctx) {
    ctx.commands.register('open', () => {
      const [partA, partB] = ctx.selection.get();
      ctx.projection.open({ partA, partB });
    });
    ctx.commands.register('detect', ({ args }) => {
      const { features } = ctx.projection.detect({ partA: args.partA });
      const first = features[0];
      if (!first) {
        throw Error('请手选异形舌根部');
      }
      return {
        roots: features
          .filter(
            (f) =>
              Math.hypot(f.direction[0] - first.direction[0], f.direction[1] - first.direction[1]) < 1e-5,
          )
          .map((f) => f.root),
      };
    });
    ctx.commands.register('fit', () => ({ clearance: 0.2 }));
    ctx.commands.register('pose', () => ({ placement: { point: [0, 0], inclination: 45 } }));
    ctx.commands.register('check', ({ plan }) =>
      plan.clearance === 0 ? { message: '零间隙，请先试切。' } : null,
    );
    ctx.commands.register('overlay', ({ plan }) =>
      plan.slots.flatMap((s: any, i: number) => [
        { points: [s.anchorB.slice(0, 2)], color: '#ffffff', text: 'T' + (i + 1) },
        {
          points: [s.anchorB, s.anchorB.map((n: number, k: number) => n - s.insertion[k] * 10)],
          color: '#ffcb76',
        },
      ]),
    );
    ctx.commands.register('inspect', (payload) => {
      const [partA0, partB0] = ctx.selection.get();
      const args = payload.args || { partA: payload.partA ?? partA0, partB: payload.partB ?? partB0 };
      const result = ctx.projection.preview(args);
      const { partA, partB } = result;
      const section = ctx.geometry.section(partA, partB);
      const local = ctx.geometry.worldToLocal(partA, ctx.geometry.localToWorld(partA, [1, 2, 3]));
      const summary = {
        count: result.slots.length,
        cuttable: result.cuttable,
        fits: result.fits,
        local,
        contours: section.envelope.length,
        contact: ctx.geometry.contact(partA, partB).intersects,
        relative: ctx.geometry.relativePose(partA, partB),
        blocked: ctx.geometry.sweep(partA, partB, result.offset).intersects,
      };
      if (payload.args) {
        ctx.window.message('孔位 ' + summary.count + ' 组 · ' + (summary.fits ? '可以试装' : '请检查配合'));
      }
      return summary;
    });
    ctx.commands.register('cut', async ({ args }) => {
      const { revision } = ctx.projects.active();
      if (!args) {
        throw Error('请从投影开孔工具的右键菜单执行');
      }
      const plan = ctx.projection.preview(args);
      if (!plan.placed || !plan.cuttable || !plan.fits) {
        throw Error('请在原生投影窗口复核孔位');
      }
      await ctx.workspace.edit('按当前姿态开孔', { expectedRevision: revision }, (edit) => {
        edit.projection.apply({ ...args, connect: true });
      });
    });
    ctx.hooks.on('onDidApplyProjection', (e) => ctx.log.info('开孔完成 ' + e.result.id));
    ctx.hooks.on('onDidUpdateProjection', (e) => ctx.log.info('孔位更新 ' + e.result.id));
  },
});
