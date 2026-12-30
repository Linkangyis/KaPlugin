import type { Project } from '../core/types';
import type { MechanismPlaybackState, createMechanismPlayback } from './mechanism-playback';
import { latestFrameUpdate } from './latest-frame-update';
import { updatePlaybackButton } from './icons';
import './mechanism-timeline.css';

export type MechanismTimelineMode = 'assembly' | 'mechanism';
export type MechanismPlaybackController = ReturnType<typeof createMechanismPlayback>;
export interface MechanismTimelineOptions {
  getProject(): Project | null;
  getPlaybackController(): MechanismPlaybackController | null;
  initialMode?: MechanismTimelineMode;
  onModeChange?(mode: MechanismTimelineMode, previous: MechanismTimelineMode): void | Promise<void>;
  onError?(error: unknown): void;
}
export interface MechanismTimeline {
  setDefaults(step: number, rate: number): void;
  refresh(): void;
  update(state: MechanismPlaybackState): void;
  setMode(mode: MechanismTimelineMode): Promise<void>;
  readonly mode: MechanismTimelineMode;
  readonly visibleTime?: number;
  dispose(): void;
}
const fixed = (value: number, digits = 3) =>
  Number.isFinite(value) ? Number(value.toFixed(digits)).toFixed(digits) : '—';
const degrees = (radians: number) => (radians * 180) / Math.PI;
const patch = (element: HTMLElement, value: string) => {
  if (element.textContent !== value) {
    element.textContent = value;
  }
};
type Scrub = {
  controller: MechanismPlaybackController;
  projectId: string;
  revision: number;
  mechanismId: string;
  epoch: number;
  time: number;
};
type Row = { label: HTMLElement; value: HTMLElement; root: HTMLElement };

/** Docked transient preview controls. Source metadata is refreshed only on
 * editor changes; frame updates patch existing readouts and never read assets,
 * clone the project, dispatch Engine commands or reconstruct render geometry. */
export function mountMechanismTimeline(
  container: HTMLElement,
  options: MechanismTimelineOptions,
): MechanismTimeline {
  const document = container.ownerDocument;
  const abort = new AbortController();
  let disposed = false;
  let busy = false;
  let togglePending = false;
  let mode = options.initialMode ?? 'assembly';
  let modeEpoch = 0;
  let scrubEpoch = 0;
  let selected = '';
  let projectKey = '';
  let projectId = '';
  let revision = -1;
  let rate = 1;
  let dragging = false;
  let intent: number | null = null;
  let state: MechanismPlaybackState | null = null;
  let scaleKey = '';
  const names = new Map<string, string>();
  const rows = new Map<string, Row>();
  const mechanismIds = new Set<string>();
  container.classList.add('mechanism-timeline');
  container.dataset.mechanismTimeline = '';
  container.innerHTML = [
    `<div class="mt-heading">`,
    `<div class="mt-modes" role="group" aria-label="时间条模式">`,
    `<button type="button" data-mt-mode="assembly">装配步骤</button>`,
    `<button type="button" data-mt-mode="mechanism">理想运转</button></div>`,
    `<label class="mt-choice">`,
    `<span>真实机构</span>`,
    `<select data-mt="mechanism" aria-label="选择真实机构"></select></label>`,
    `<span data-mt="status" class="mt-status" aria-live="polite"></span></div>\n`,
    `    <div data-mt="operation" class="mt-operation">`,
    `<div class="mt-toolbar">`,
    `<button type="button" data-mt-action="play" aria-label="播放">播放</button>`,
    `<button type="button" data-mt-action="reverse" title="反转预览方向，保留当前角度">反转</button>`,
    `<button type="button" data-mt-action="back" title="按工程驱动时间后退一步">−步</button>`,
    `<button type="button" data-mt-action="forward" title="按工程驱动时间前进一步">+步</button>`,
    `<button type="button" data-mt-action="reset" title="回到设计初态，保持暂停">归零</button>`,
    `<label>步长 `,
    `<input data-mt="step" aria-label="单步时长（秒）" type="number" min=".001" step=".01" value=".02"> s</label>`,
    `<label>倍率 <select data-mt="rate" aria-label="预览播放倍率">`,
    `<option value=".25">0.25×</option>`,
    `<option value=".5">0.5×</option>`,
    `<option value="1" selected>1×</option>`,
    `<option value="2">2×</option>`,
    `<option value="4">4×</option></select></label>`,
    `<span data-mt="direction" class="mt-direction"></span></div>\n`,
    `    <div class="mt-scale-row">`,
    `<div class="mt-time-fields">`,
    `<label>时间 `,
    `<input data-mt="time" type="number" step=".001" aria-label="运转时间（秒）"> s</label>`,
    `<label>输入增角 `,
    `<input data-mt="angle" type="number" step="1" aria-label="展开输入增角（度）"> °</label></div>`,
    `<div class="mt-time-axis">`,
    `<div class="mt-scrub-track">`,
    `<input data-mt="scrubber" type="range" min="0" max="1" step="any" value="0" aria-label="拖动理想运转时间"><i data-mt="playhead" class="mt-playhead"></i></div>`,
    `<div data-mt="ticks" class="mt-ticks"></div></div></div>\n`,
    `    <div class="mt-readouts" data-mt="readouts" aria-label="当前真实机构读数"></div>`,
    `<div class="mt-foot">`,
    `<span data-mt="cycle"></span>`,
    `<span data-mt="limit"></span></div></div>\n    `,
    `<div data-mt="assembly" class="mt-assembly-note">装配步骤使用原时间条；当前理想运转位置已暂停保留。</div>`,
  ].join('');
  const element = <T extends HTMLElement = HTMLElement>(key: string) =>
    container.querySelector<T>(`[data-mt="${key}"]`)!;
  const selector = element<HTMLSelectElement>('mechanism');
  const slider = element<HTMLInputElement>('scrubber');
  const timeInput = element<HTMLInputElement>('time');
  const angleInput = element<HTMLInputElement>('angle');
  const stepInput = element<HTMLInputElement>('step');
  const rateInput = element<HTMLSelectElement>('rate');
  const buttons = [...container.querySelectorAll<HTMLButtonElement>('[data-mt-action]')];
  const playbackButton = container.querySelector<HTMLButtonElement>('[data-mt-action="play"]')!;
  const current = () => options.getPlaybackController();
  const report = (error: unknown) => {
    if (!disposed) {
      options.onError?.(error);
    }
  };
  const ready = () =>
    !!state?.sample &&
    state.projectId === projectId &&
    state.revision === revision &&
    state.mechanismId === selected;
  const cancelScrub = () => {
    scrubEpoch++;
    scrubber.cancel();
    dragging = false;
    intent = null;
  };
  const scrubber = latestFrameUpdate<Scrub>(async (sample) => {
    if (
      disposed ||
      mode !== 'mechanism' ||
      sample.epoch !== scrubEpoch ||
      sample.controller !== current() ||
      sample.projectId !== projectId ||
      sample.revision !== revision ||
      sample.mechanismId !== selected
    ) {
      return;
    }
    const actual = sample.controller.state;
    if (
      actual.projectId !== sample.projectId ||
      actual.revision !== sample.revision ||
      actual.mechanismId !== sample.mechanismId
    ) {
      return;
    }
    try {
      sample.controller.seek(sample.time);
    } finally {
      intent = null;
      update(sample.controller.state);
    }
  }, report);
  const readController = () => {
    const controller = current();
    if (!controller) {
      throw new Error('机构预览控制器尚未就绪');
    }
    return controller;
  };
  const run = (action: () => void | Promise<void>) => {
    void Promise.resolve()
      .then(() => {
        if (!disposed) {
          return action();
        }
      })
      .catch(report);
  };
  const statusText = () =>
    busy || state?.status === 'preparing'
      ? '正在准备真实机构'
      : state?.status === 'playing'
        ? '播放中'
        : ready()
          ? '已暂停'
          : '选择机构后播放';
  const controls = () => {
    if (disposed) {
      return;
    }
    const available = !!selected && !!current();
    const isReady = ready();
    const preparing = busy || state?.status === 'preparing';
    const active = mode === 'mechanism';
    element('operation').hidden = !active;
    element('assembly').hidden = active;
    for (const button of container.querySelectorAll<HTMLButtonElement>('[data-mt-mode]')) {
      const chosen = button.dataset.mtMode === mode;
      button.classList.toggle('active', chosen);
      button.setAttribute('aria-pressed', String(chosen));
    }
    selector.disabled = !selected || preparing;
    for (const button of buttons) {
      button.disabled = !active || !available || preparing || (button !== playbackButton && !isReady);
    }
    updatePlaybackButton(playbackButton, state?.status === 'playing');
    slider.disabled = timeInput.disabled = angleInput.disabled = !active || !isReady || preparing;
    stepInput.disabled = rateInput.disabled = !active || !available || preparing;
    patch(element('status'), mode === 'assembly' ? '装配模式' : statusText());
    patch(element('direction'), state?.direction === -1 ? '反向' : '正向');
  };
  const renderScale = () => {
    const range = ready() ? state!.timeRangeSec : [0, 0];
    const key = `${range[0]}:${range[1]}:${state?.cycleKind ?? ''}`;
    if (key === scaleKey) {
      return;
    }
    scaleKey = key;
    const usable = range[1] > range[0];
    slider.min = String(range[0]);
    slider.max = String(usable ? range[1] : range[0] + 1);
    timeInput.min = String(range[0]);
    timeInput.max = String(range[1]);
    const ticks = element('ticks');
    ticks.replaceChildren();
    for (let index = 0; index <= 4; index++) {
      const tick = document.createElement('span');
      tick.style.left = `${index * 25}%`;
      tick.textContent = fixed(range[0] + ((range[1] - range[0]) * index) / 4, 3) + ' s';
      tick.dataset.mtTick = String(index);
      ticks.append(tick);
    }
    if (ready() && state!.inputWorkingRangeRad) {
      angleInput.min = String(degrees(state!.inputWorkingRangeRad[0]));
      angleInput.max = String(degrees(state!.inputWorkingRangeRad[1]));
    } else {
      angleInput.removeAttribute('min');
      angleInput.removeAttribute('max');
    }
  };
  const addReadout = (key: string, label: string, value: string, seen: Set<string>) => {
    seen.add(key);
    let row = rows.get(key);
    if (!row) {
      const root = document.createElement('div');
      const name = document.createElement('span');
      const output = document.createElement('output');
      root.className = 'mt-readout';
      root.dataset.mtReadout = key;
      root.append(name, output);
      element('readouts').append(root);
      row = { root, label: name, value: output };
      rows.set(key, row);
    }
    patch(row.label, label);
    patch(row.value, value);
  };
  function update(next: MechanismPlaybackState): void {
    if (disposed) {
      return;
    }
    if (
      next.projectId === projectId &&
      next.revision === revision &&
      next.mechanismId &&
      mechanismIds.has(next.mechanismId) &&
      next.mechanismId !== selected
    ) {
      cancelScrub();
      selected = next.mechanismId;
      selector.value = selected;
    }
    state = next;
    controls();
    renderScale();
    const isReady = ready();
    const value = intent ?? (isReady ? next.timeSec : 0);
    const range = isReady ? next.timeRangeSec : [0, 1];
    const ratio = range[1] > range[0] ? (value - range[0]) / (range[1] - range[0]) : 0;
    slider.value = String(value);
    element('playhead').style.left = `${Math.max(0, Math.min(1, ratio)) * 100}%`;
    if (document.activeElement !== timeInput) {
      timeInput.value = isReady ? String(next.timeSec) : '';
    }
    if (document.activeElement !== angleInput) {
      angleInput.value = isReady ? String(degrees(next.inputAngleDeltaRad)) : '';
    }
    if (next.status === 'playing' || isReady) {
      rate = next.playbackRate;
      rateInput.value = [...rateInput.options].find((o) => Number(o.value) === rate)?.value ?? String(rate);
    }
    patch(
      element('cycle'),
      !isReady
        ? '瞬态理想预览，不写入板件或编辑历史'
        : next.cycleKind === 'finite'
          ? `有限工作域 · ${fixed(range[0])} 至 ${fixed(range[1])} s`
          : next.cycleKind === 'drive'
            ? `驱动周期 ${fixed(next.periodSec)} s · 滚轮累计姿态不保证循环复位`
            : `完整姿态循环 ${fixed(next.periodSec)} s`,
    );
    const atLimit =
      isReady &&
      !next.cyclic &&
      next.status === 'paused' &&
      (Math.abs(next.timeSec - range[0]) < 1e-9 || Math.abs(next.timeSec - range[1]) < 1e-9);
    patch(element('limit'), atLimit ? '已到行程限位 · 播放已停止' : '理想运转 · 受载与实物须独立验证');
    const seen = new Set<string>();
    const sample = isReady ? next.sample : null;
    if (sample) {
      for (const shaft of sample.shafts) {
        addReadout(
          `shaft:${shaft.id}`,
          `轴 · ${names.get(shaft.id) ?? shaft.id}`,
          `${fixed(degrees(shaft.angleRad), 2)}°　${fixed(shaft.rpm, 2)} rpm`,
          seen,
        );
      }
      for (const gear of sample.gears) {
        addReadout(
          `gear:${gear.id}`,
          `齿轮 · ${names.get(gear.id) ?? gear.id}`,
          `${fixed(degrees(gear.angleRad), 2)}°　${fixed(gear.rpm, 2)} rpm`,
          seen,
        );
      }
      for (const member of sample.members ?? []) {
        if (
          !sample.shafts.some((shaft) => shaft.id === member.id) &&
          !sample.gears.some((gear) => gear.id === member.id)
        ) {
          addReadout(
            `member:${member.id}`,
            `成员 · ${names.get(member.id) ?? member.id}`,
            `${fixed(degrees(member.angleRad), 2)}°　${fixed(member.rpm, 2)} rpm`,
            seen,
          );
        }
      }
      for (const link of sample.sliderCranks) {
        addReadout(
          `slider:${link.id}`,
          `滑块 · ${names.get(link.id) ?? link.id}`,
          `${fixed(link.guideDisplacementMm)} mm　${fixed(link.sliderVelocityMmPerSec)} mm/s`,
          seen,
        );
      }
      if (sample.rack) {
        addReadout(
          `rack:${sample.rack.partId}`,
          `齿条 · ${names.get(sample.rack.partId) ?? sample.rack.partId}`,
          `位移 ${fixed(sample.rack.displacementMm)} mm　${fixed(sample.rack.velocityMmPerSec)} mm/s`,
          seen,
        );
      }
      if (sample.camFollower) {
        addReadout(
          `cam:${sample.camFollower.followerBodyId}`,
          `凸轮从动 · ${names.get(sample.camFollower.followerBodyId) ?? sample.camFollower.followerBodyId}`,
          `升程 ${fixed(sample.camFollower.liftMm)} mm　位移 ${fixed(sample.camFollower.displacementMm)} mm　${fixed(sample.camFollower.velocityMmPerSec)} mm/s`,
          seen,
        );
      }
    }
    for (const [key, row] of rows) {
      if (!seen.has(key)) {
        row.root.remove();
        rows.delete(key);
      }
    }
  }
  function refresh(): void {
    if (disposed) {
      return;
    }
    const project = options.getProject();
    const key = project ? `${project.id}:${project.revision}` : '';
    if (key !== projectKey) {
      projectKey = key;
      projectId = project?.id ?? '';
      revision = project?.revision ?? -1;
      cancelScrub();
      names.clear();
      for (const part of project?.parts ?? []) {
        names.set(part.id, part.code + ' ' + part.name);
      }
      for (const collection of Object.values(project?.mechanics ?? {})) {
        if (Array.isArray(collection)) {
          for (const record of collection) {
            if (record && typeof record === 'object' && 'id' in record && 'name' in record) {
              names.set(record.id, record.name);
            }
          }
        }
      }
      for (const collection of Object.values(project?.mechanics?.g2 ?? {})) {
        if (Array.isArray(collection)) {
          for (const record of collection) {
            names.set(record.id, record.name);
          }
        }
      }
    }
    const mechanisms = project?.mechanics?.mechanisms ?? [];
    const selection = mechanisms.some((mechanism) => mechanism.id === selected)
      ? selected
      : (mechanisms[0]?.id ?? '');
    mechanismIds.clear();
    for (const mechanism of mechanisms) {
      mechanismIds.add(mechanism.id);
    }
    if (selection !== selected) {
      selected = selection;
      cancelScrub();
    }
    const fingerprint = JSON.stringify(mechanisms.map((mechanism) => [mechanism.id, mechanism.name]));
    if (selector.dataset.members !== fingerprint) {
      selector.dataset.members = fingerprint;
      selector.replaceChildren();
      for (const mechanism of mechanisms) {
        const option = document.createElement('option');
        option.value = mechanism.id;
        option.textContent = mechanism.name;
        selector.append(option);
      }
      if (!mechanisms.length) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = '尚无真实机构';
        selector.append(option);
      }
    }
    selector.value = selected;
    const controller = current();
    if (controller) {
      update(controller.state);
    } else {
      state = null;
      controls();
      renderScale();
    }
  }
  async function setMode(next: MechanismTimelineMode): Promise<void> {
    if (disposed || next === mode) {
      return;
    }
    const previous = mode;
    const token = ++modeEpoch;
    cancelScrub();
    if (next === 'assembly') {
      current()?.pause();
    }
    mode = next;
    controls();
    try {
      await options.onModeChange?.(next, previous);
      if (!disposed && token === modeEpoch) {
        const controller = current();
        if (controller) {
          update(controller.state);
        }
      }
    } catch (error) {
      if (!disposed && token === modeEpoch) {
        mode = previous;
        controls();
      }
      throw error;
    }
  }
  const seek = (value: number) => {
    if (!Number.isFinite(value)) {
      throw new Error('时间或输入角必须是有限数');
    }
    cancelScrub();
    readController().seek(value);
    update(readController().state);
  };
  const step = (sign: 1 | -1) => {
    const seconds = Number(stepInput.value);
    if (!Number.isFinite(seconds) || seconds <= 0) {
      throw new Error('单步时长必须是正有限数');
    }
    cancelScrub();
    const controller = readController();
    const before = controller.state;
    if (!before.cyclic) {
      controller.seek(
        Math.max(before.timeRangeSec[0], Math.min(before.timeRangeSec[1], before.timeSec + sign * seconds)),
      );
    } else {
      controller.step(sign * seconds);
    }
    update(controller.state);
  };
  container.addEventListener(
    'click',
    (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button');
      if (!button || button.disabled) {
        return;
      }
      if (button.dataset.mtMode) {
        run(() => setMode(button.dataset.mtMode as MechanismTimelineMode));
        return;
      }
      if (button === playbackButton) {
        // Lock at dispatch, before run's microtask, so two rapid clicks cannot
        // enter asynchronous preparation twice or toggle against stale UI state.
        if (togglePending) {
          return;
        }
        togglePending = true;
        run(async () => {
          try {
            const controller = readController();
            cancelScrub();
            if (controller.state.status === 'playing') {
              controller.pause();
            } else if (!busy && controller.state.status !== 'preparing') {
              busy = true;
              controls();
              try {
                await controller.start(selected, { expectedRevision: revision, playbackRate: rate });
              } finally {
                busy = false;
              }
            }
          } finally {
            togglePending = false;
            const controller = current();
            if (controller) {
              update(controller.state);
            }
          }
        });
        return;
      }
      run(async () => {
        const action = button.dataset.mtAction;
        const controller = readController();
        cancelScrub();
        if (action === 'reverse') {
          controller.reverse();
        } else if (action === 'reset') {
          controller.seekAngle(0);
        } else if (action === 'back') {
          step(-1);
        } else if (action === 'forward') {
          step(1);
        }
        update(controller.state);
      });
    },
    { signal: abort.signal },
  );
  selector.addEventListener(
    'change',
    () => {
      cancelScrub();
      selected = selector.value;
      try {
        const controller = readController();
        controller.reset();
        update(controller.state);
      } catch (error) {
        report(error);
      }
    },
    { signal: abort.signal },
  );
  slider.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || slider.disabled) {
        return;
      }
      dragging = true;
      run(() => {
        readController().pause();
        update(readController().state);
      });
    },
    { signal: abort.signal },
  );
  slider.addEventListener(
    'input',
    () => {
      if (slider.disabled || !ready()) {
        return;
      }
      const controller = readController();
      const range = state!.timeRangeSec;
      // Native range values use a shorter decimal serialization. Reapply the
      // exact declared endpoints before invoking the strict physical-domain seek.
      const value = Math.max(range[0], Math.min(range[1], Number(slider.value)));
      intent = value;
      scrubber.schedule({
        controller,
        projectId,
        revision,
        mechanismId: selected,
        epoch: scrubEpoch,
        time: value,
      });
      element('playhead').style.left = `${(100 * (value - range[0])) / (range[1] - range[0])}%`;
    },
    { signal: abort.signal },
  );
  const flush = () =>
    run(async () => {
      await scrubber.flush();
      dragging = false;
      intent = null;
      const controller = current();
      if (controller) {
        update(controller.state);
      }
    });
  slider.addEventListener('change', flush, { signal: abort.signal });
  document.defaultView?.addEventListener(
    'pointerup',
    () => {
      if (dragging) {
        flush();
      }
    },
    { signal: abort.signal },
  );
  document.defaultView?.addEventListener(
    'pointercancel',
    () => {
      if (dragging) {
        cancelScrub();
        const controller = current();
        if (controller) {
          update(controller.state);
        }
      }
    },
    { signal: abort.signal },
  );
  timeInput.addEventListener('change', () => run(() => seek(Number(timeInput.value))), {
    signal: abort.signal,
  });
  angleInput.addEventListener(
    'change',
    () =>
      run(() => {
        const angle = Number(angleInput.value);
        if (!Number.isFinite(angle)) {
          throw new Error('输入增角必须是有限数');
        }
        cancelScrub();
        const controller = readController();
        const range = controller.state.inputWorkingRangeRad;
        let radians = (angle * Math.PI) / 180;
        if (range && angle >= degrees(range[0]) && angle <= degrees(range[1])) {
          radians = Math.max(range[0], Math.min(range[1], radians));
        }
        controller.seekAngle(radians);
        update(controller.state);
      }),
    { signal: abort.signal },
  );
  rateInput.addEventListener(
    'change',
    () =>
      run(async () => {
        rate = Number(rateInput.value);
        if (!ready()) {
          return;
        }
        const controller = readController();
        const playing = controller.state.status === 'playing';
        busy = true;
        controls();
        try {
          await controller.start(selected, { playbackRate: rate, expectedRevision: revision });
          if (!playing) {
            controller.pause();
          }
        } finally {
          busy = false;
          update(controller.state);
        }
      }),
    { signal: abort.signal },
  );
  refresh();
  return {
    refresh,
    update,
    setMode,
    setDefaults(step, newRate) {
      stepInput.value = String(step);
      if (!ready()) {
        rate = newRate;
        const choice = [...rateInput.options].find((o) => Number(o.value) === rate);
        if (choice) {
          rateInput.value = choice.value;
        }
      }
    },
    get visibleTime() {
      return intent ?? state?.timeSec;
    },
    get mode() {
      return mode;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      modeEpoch++;
      cancelScrub();
      abort.abort();
      try {
        current()?.pause();
      } catch {
        /* A stale controller is already stopped by the host. */
      }
      rows.clear();
      container.replaceChildren();
      container.classList.remove('mechanism-timeline');
      delete container.dataset.mechanismTimeline;
    },
  };
}
