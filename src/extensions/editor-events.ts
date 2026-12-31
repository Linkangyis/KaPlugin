import type { Project, WorkspaceState } from '../core/types';
import type { EditorViewport } from '../render/viewport';
import type { FlatEditor } from '../editor/flat-editor';
import type { Registry } from './registry';
import type { MechanismPlaybackState } from '../editor/mechanism-playback';

const collections = {
  parts: 'onDidChangeParts',
  folders: 'onDidChangeFolders',
  modules: 'onDidChangeModules',
  joints: 'onDidChangeJoints',
  materials: 'onDidChangeMaterials',
  assets: 'onDidChangeAssets',
  steps: 'onDidChangeSteps',
  cameras: 'onDidChangeCameras',
  stocks: 'onDidChangeStocks',
} as const;
const properties = {
  settings: 'onDidChangeProjectSettings',
  layout: 'onDidChangeLayout',
  physics: 'onDidChangePhysicsSettings',
  manufacturing: 'onDidChangeProductionSettings',
  mechanics: 'onDidChangeMechanismData',
} as const;

/** Only inspect subscribed slices, after the transaction commits. Never include asset bodies. */
export function committed(reg: Registry, before: Project, after: Project, operation: string, label: string) {
  if (!reg.installed.size) {
    return;
  }
  const base = {
    projectId: after.id,
    previousRevision: before.revision,
    revision: after.revision,
    operation,
    label,
  };
  const send = (name: string, extra: object = {}) => {
    if (reg.observes(name)) {
      void reg.emit(name, { ...base, ...extra }, after);
    }
  };
  send('onDidChangeHistory');
  if (
    reg.observes('onDidChangeTutorialTemplate') &&
    JSON.stringify(before.settings.tutorial) !== JSON.stringify(after.settings.tutorial)
  ) {
    send('onDidChangeTutorialTemplate', {
      templateId: after.settings.tutorial?.templateId ?? 'builtin',
      previousTemplateId: before.settings.tutorial?.templateId ?? 'builtin',
      paperId: after.settings.tutorial?.paperId,
      previousPaperId: before.settings.tutorial?.paperId,
    });
  }
  for (const key of Object.keys(properties) as (keyof typeof properties)[]) {
    const name = properties[key];
    if (reg.observes(name) && JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      send(name);
    }
  }
  for (const key of Object.keys(collections) as (keyof typeof collections)[]) {
    const name = collections[key];
    if (!reg.observes(name)) {
      continue;
    }
    const previous = new Map<string, { id: string }>();
    for (const item of before[key] ?? []) {
      previous.set(item.id, item);
    }
    const added: string[] = [];
    const updated: string[] = [];
    for (const item of after[key] ?? []) {
      const old = previous.get(item.id);
      if (!old) {
        added.push(item.id);
      } else if (JSON.stringify(old) !== JSON.stringify(item)) {
        updated.push(item.id);
      }
      previous.delete(item.id);
    }
    const removed = [...previous.keys()];
    const reordered =
      !added.length && !removed.length && before[key]?.some((elem, i) => elem.id !== after[key]?.[i].id);
    if (added.length || updated.length || removed.length || reordered) {
      send(name, { added, updated, removed, reordered: !!reordered });
    }
  }
  if (reg.observes('onDidChangeContours') || reg.observes('onDidChangeTextures')) {
    const old = new Map(before.parts.map((p) => [p.id, p]));
    const contour: string[] = [];
    const material = new Set<string>();
    for (const part of after.parts) {
      const prior = old.get(part.id);
      if (
        !prior ||
        prior.thickness !== part.thickness ||
        JSON.stringify([prior.outline, prior.holes]) !== JSON.stringify([part.outline, part.holes])
      ) {
        contour.push(part.id);
      }
      if (!prior || prior.materialId !== part.materialId || prior.flipPrint !== part.flipPrint) {
        material.add(part.id);
      }
      old.delete(part.id);
    }
    if (contour.length || old.size) {
      send('onDidChangeContours', { partIds: contour, removed: [...old.keys()] });
    }
    if (reg.observes('onDidChangeTextures')) {
      const oldMaterials = new Map(before.materials.map((m) => [m.id, m]));
      const changed = new Set(
        after.materials
          .filter((m) => JSON.stringify(m) !== JSON.stringify(oldMaterials.get(m.id)))
          .map((m) => m.id),
      );
      for (const m of before.materials) {
        if (!after.materials.some((x) => x.id === m.id)) {
          changed.add(m.id);
        }
      }
      for (const part of after.parts) {
        if (changed.has(part.materialId)) {
          material.add(part.id);
        }
      }
      if (material.size || changed.size || old.size) {
        send('onDidChangeTextures', {
          partIds: [...material],
          materialIds: [...changed],
          removed: [...old.keys()],
        });
      }
    }
  }
}
export function motionSnapshot(state?: MechanismPlaybackState, timeSec?: number) {
  if (!state) {
    return null;
  }
  const { sample, ...body } = state;
  return { ...body, timeSec: timeSec ?? body.timeSec, hasSample: !!sample };
}
export function assemblyContext(s: WorkspaceState, playback = s.playback) {
  const p = s.projects.find((v) => v.id === s.activeProjectId);
  let duration = 0;
  let activeIndex = -1;
  const { time, stepId, playing } = playback;
  const steps = p?.steps ?? [];
  for (const [index, step] of steps.entries()) {
    duration += step.duration;
    if (stepId ? step.id === stepId : activeIndex < 0 && time < duration) {
      activeIndex = index;
    }
  }
  if (!stepId && time >= duration && steps.length) {
    activeIndex = steps.length - 1;
  }
  return { time, playing, duration, stepId, activeIndex, activeStepId: steps[activeIndex]?.id ?? null };
}
export function installEditorEvents(
  reg: Registry,
  viewport: EditorViewport,
  flat: FlatEditor,
  state: () => WorkspaceState,
) {
  const frames = new Map<string, number>();
  function sendFrame(name: string, payload: () => object) {
    if (!reg.observes(name)) {
      return;
    }
    const previous = frames.get(name);
    if (previous) {
      cancelAnimationFrame(previous);
    }
    frames.set(
      name,
      requestAnimationFrame(() => {
        frames.delete(name);
        reg.sample(name, payload());
      }),
    );
  }
  function pointer(e: PointerEvent | WheelEvent) {
    const target = e.target as Element;
    const isFlat = !!target.closest?.('#flat-viewport');
    if (!isFlat && !target.closest?.('#viewport')) {
      return;
    }
    const name = (e.type === 'wheel' ? 'onDidWheel' : 'onDidPointer') + (isFlat ? '2D' : '3D');
    if (!reg.observes(name)) {
      return;
    }
    const origin = target.closest(isFlat ? '#flat-viewport' : '#viewport')!;
    const data = () => {
      const box = origin.getBoundingClientRect();
      const coords = isFlat ? flat.hit(e) : viewport.extensionRay(e);
      return {
        ...coords,
        type: e.type,
        view: isFlat ? '2d' : '3d',
        button: e.button,
        buttons: e.buttons,
        shift: e.shiftKey,
        ctrl: e.ctrlKey,
        alt: e.altKey,
        meta: e.metaKey,
        screen: [e.clientX - box.left, e.clientY - box.top],
        timeStamp: e.timeStamp,
        ...('deltaY' in e
          ? { delta: [e.deltaX, e.deltaY], deltaMode: e.deltaMode }
          : { pointerId: e.pointerId, pointerType: e.pointerType, pressure: e.pressure }),
      };
    };
    if (e.type === 'pointermove' || e.type === 'wheel') {
      sendFrame(name, data);
    } else {
      const frame = frames.get(name);
      if (frame) {
        cancelAnimationFrame(frame);
        frames.delete(name);
      }
      void reg.emit(name, data());
    }
  }
  for (const e of ['pointerdown', 'pointerup', 'pointercancel', 'pointermove', 'wheel'] as const) {
    document.addEventListener(e, pointer, { capture: true, passive: true });
  }
  flat.onToolEvent = (name, detail) => {
    if (name === 'onDidDragVertex') {
      reg.sample(name, detail);
    } else if (reg.observes(name)) {
      void reg.emit(name, detail);
    }
  };
  const svg = document.querySelector('.flat-svg');
  if (svg) {
    new MutationObserver(() => sendFrame('onDidChangeDieView', () => flat.snapshot())).observe(svg, {
      attributes: true,
      attributeFilter: ['viewBox'],
    });
  }
  let lastCamera = '';
  const previous = viewport.onOverlayFrame;
  viewport.onOverlayFrame = () => {
    previous?.();
    if (!reg.observes('onDidChangeCamera')) {
      return;
    }
    const camera = viewport.getCamera();
    const key = JSON.stringify([camera.position, camera.target, camera.zoom, camera.projection]);
    if (lastCamera !== key) {
      lastCamera = key;
      reg.sample('onDidChangeCamera', { camera });
    }
  };
  let scrubbing = false;
  for (const type of ['pointerdown', 'pointercancel', 'pointerup', 'input', 'change', 'focusout'] as const) {
    document.addEventListener(
      type,
      (event) => {
        const input = event.target as HTMLInputElement;
        if (!input.matches?.('#scrubber,[data-mt="scrubber"]')) {
          return;
        }
        const payload = {
          mode: input.id === 'scrubber' ? 'assembly' : 'mechanism',
          time: Number(input.value),
          min: +input.min,
          max: +input.max,
          trigger: type,
        };
        if (type === 'input' || type === 'pointerdown') {
          if (!scrubbing) {
            scrubbing = true;
            void reg.emit('onDidStartScrub', payload);
          }
          if (type === 'input') {
            reg.sample('onDidScrub', payload);
          }
        } else if (scrubbing) {
          scrubbing = false;
          void reg.emit('onDidEndScrub', payload);
        }
      },
      { passive: true },
    );
  }
  let panels = '';
  const panelChanged = () => {
    const left = document.querySelector<HTMLElement>('.left-panel .active[data-left]')?.dataset.left;
    const right = document.querySelector<HTMLElement>('.right-tabs .active[data-right]')?.dataset.right;
    const key = left + '|' + right;
    if (key !== panels) {
      panels = key;
      void reg.emit('onDidChangePanel', { left, right });
    }
  };
  const observer = new MutationObserver(panelChanged);
  document
    .querySelectorAll('.panel-tabs')
    .forEach((el) => observer.observe(el, { attributes: true, subtree: true, attributeFilter: ['class'] }));
  document.addEventListener('kap-dialog', (event) => {
    const { open, ...info } = (event as CustomEvent).detail;
    void reg.emit(open ? 'onDidOpenDialog' : 'onDidCloseDialog', info);
  });
  let priorTool = state().view.tool;
  let previousPlayback = assemblyContext(state());
  return {
    update() {
      const s = state();
      if (priorTool !== s.view.tool) {
        priorTool = s.view.tool;
        void reg.emit('onDidChangeToolMode', { tool: priorTool });
      }
      if (!reg.observes('onDidChangePlayback') && !reg.observes('onDidChangeAssemblyStep')) {
        return;
      }
      const playback = assemblyContext(s);
      if (playback.playing !== previousPlayback.playing) {
        void reg.emit('onDidChangePlayback', playback);
      }
      if (playback.activeStepId !== previousPlayback.activeStepId) {
        void reg.emit('onDidChangeAssemblyStep', playback);
      }
      previousPlayback = playback;
    },
  };
}
