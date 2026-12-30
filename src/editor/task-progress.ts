import { cancelPhysicsChecks, subscribePhysicsActivity, type PhysicsActivity } from '../physics/check';
import {
  cancelAssemblyChecks,
  subscribeAssemblyActivity,
  type AssemblyActivity,
} from '../manufacturing/assembly-check';
import { cancelExportProgress, subscribeExportActivity, type ExportActivity } from '../io/export-progress';
import './physics-panel.css';

let mounted: { users: number; dispose: () => void } | undefined;
/** Physics, assembly and exports share one card; nested preflight never covers its parent. */
export function mountTaskProgress() {
  if (!mounted) {
    const panel = document.createElement('section');
    panel.className = 'physics-progress';
    panel.hidden = true;
    panel.innerHTML =
      '<div><b></b><button type="button" hidden>取消计算</button></div><p class="physics-progress-project"></p><progress max="1"></progress><p class="physics-progress-message" role="status"></p><small></small>';
    document.body.append(panel);
    const title = panel.querySelector('b')!;
    const button = panel.querySelector('button')!;
    const project = panel.querySelector('.physics-progress-project')!;
    const bar = panel.querySelector('progress')!;
    const message = panel.querySelector('.physics-progress-message')!;
    const detail = panel.querySelector('small')!;
    let physics: PhysicsActivity[] = [];
    let assembly: AssemblyActivity[] = [];
    let exports: ExportActivity[] = [];
    let timer: ReturnType<typeof setInterval> | undefined;
    let current: { startedAt: number; ratio?: number; detail: string } | undefined;
    const tick = () => {
      if (current) {
        detail.textContent = `${current.ratio === undefined ? '处理中' : `当前阶段 ${Math.round(current.ratio * 100)}%`} · 已用时 ${((performance.now() - current.startedAt) / 1000).toFixed(1)} 秒${current.detail ? ` · ${current.detail}` : ''}`;
      }
    };
    const render = () => {
      const job = exports[0];
      const phys = job ? physics.find((p) => p.projectId === job.projectId) : physics[0];
      const structure = job ? assembly.find((p) => p.projectId === job.projectId) : assembly[0];
      const visible = !!(job || phys || structure);
      panel.hidden = !visible;
      button.hidden = true;
      button.disabled = false;
      button.textContent = '取消计算';
      button.onclick = null;
      delete button.dataset.cancelPhysics;
      delete button.dataset.cancelAssembly;
      delete button.dataset.cancelExport;
      if (!visible) {
        current = undefined;
        clearInterval(timer);
        timer = undefined;
        delete panel.dataset.progressKind;
        return;
      }
      const text = phys?.progress.message || structure?.message || job!.message;
      const ratio = phys ? phys.progress.ratio : structure ? structure.ratio : job?.ratio;
      const heading = job?.title || (phys ? '物理稳定性检查' : '结构与装配检查');
      title.textContent = heading;
      panel.setAttribute('aria-label', heading + '进度');
      panel.dataset.progressKind = job ? 'export' : phys ? 'physics' : 'assembly';
      project.textContent = job?.projectName || phys?.projectName || structure!.name;
      message.textContent = (job && (phys || structure) ? '生产前检查 · ' : '') + text;
      if (ratio === undefined) {
        bar.removeAttribute('value');
      } else {
        bar.value = Math.max(0, Math.min(1, ratio));
      }
      bar.setAttribute('aria-label', '当前阶段进度');
      bar.setAttribute(
        'aria-valuetext',
        ratio === undefined ? text : `${Math.round(ratio * 100)}% · ${text}`,
      );
      if (phys) {
        button.hidden = false;
        button.dataset.cancelPhysics = '';
        button.onclick = () => cancelPhysicsChecks(phys.projectId);
      } else if (structure) {
        button.hidden = false;
        button.dataset.cancelAssembly = '';
        button.onclick = () => cancelAssemblyChecks();
      } else if (job?.cancellable) {
        button.hidden = false;
        button.dataset.cancelExport = '';
        button.textContent = job.cancelling ? '正在取消…' : job.cancelLabel || '取消导出';
        button.disabled = !!job.cancelling;
        button.onclick = () => cancelExportProgress(job.id);
      }
      current = {
        startedAt: job?.startedAt ?? phys?.startedAt ?? structure!.startedAt,
        ratio,
        detail: phys
          ? `${phys.progress.colliderCount === undefined ? '' : phys.progress.colliderCount + ' 个碰撞体 · '}原设计保持不变`
          : structure
            ? '含隐藏和锁定纸片'
            : '',
      };
      tick();
      if (!timer) {
        timer = setInterval(tick, 100);
      }
    };
    const unsubscribe = [
      subscribePhysicsActivity((jobs) => {
        physics = jobs;
        render();
      }),
      subscribeAssemblyActivity((jobs) => {
        assembly = jobs;
        render();
      }),
      subscribeExportActivity((jobs) => {
        exports = jobs;
        render();
      }),
    ];
    mounted = {
      users: 0,
      dispose: () => {
        clearInterval(timer);
        unsubscribe.forEach((stop) => stop());
        panel.remove();
      },
    };
  }
  const instance = mounted;
  instance.users++;
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    if (--instance.users === 0) {
      instance.dispose();
      if (mounted === instance) {
        mounted = undefined;
      }
    }
  };
}
