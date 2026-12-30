import * as THREE from 'three';
import type { Project, ViewState, PlaybackState, CameraPreset, Vec3 } from '../core/types';
import type { TutorialContext } from './tutorial-context';
import { pointInRing } from '../core/geometry';
import {
  createCamera,
  createStage,
  DEFAULT_PLAYBACK,
  DEFAULT_VIEW,
  fitCamera,
  RenderAssembly,
} from './scene';
import { partCenter, type PartPose } from './geometry';
import { acquireExportRenderer, type ExportRendererLease } from './export-renderer';

export interface SnapshotOptions {
  width?: number;
  height?: number;
  transparent?: boolean;
  background?: string;
  labels?: boolean;
  view?: Partial<ViewState>;
  playback?: PlaybackState;
  camera?: CameraPreset;
  fit?: boolean;
  partIds?: string[];
  moduleId?: string;
  arrows?: boolean;
  tutorial?: TutorialContext;
  focusBounds?: { min: Vec3; max: Vec3 };
  connectionNumbers?: Record<string, number>;
  mechanismPoses?: ReadonlyMap<string, PartPose & { quaternion?: [number, number, number, number] }>;
}
export const nextRenderTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
export function validateSnapshotSize(width: number, height: number) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 16 ||
    height < 16 ||
    width > 8192 ||
    height > 8192 ||
    width * height > 32_000_000
  ) {
    throw new Error('导出尺寸须为16–8192像素，且总像素不超过3200万');
  }
}
export class SnapshotRenderer {
  private renderer!: THREE.WebGLRenderer;
  private lease?: ExportRendererLease;
  private pendingLease?: Promise<ExportRendererLease>;
  private readonly stage = createStage('#ffffff');
  private readonly assembly: RenderAssembly;
  private disposed = false;
  constructor(readonly project: Project) {
    this.assembly = new RenderAssembly({ ...project, parts: [] });
    try {
      this.assembly.updateProject(project);
      this.stage.scene.add(this.assembly.root);
      this.stage.updateBounds(this.assembly.bounds(), project.settings.gridSize);
      this.stage.grid.visible = false;
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  async render(options: SnapshotOptions = {}): Promise<HTMLCanvasElement> {
    if (this.disposed) {
      throw new Error('导出渲染器已关闭');
    }
    const width = Math.round(options.width || 1600);
    const height = Math.round(options.height || 1200);
    validateSnapshotSize(width, height);
    await this.assembly.ready;
    if (this.assembly.errors.length) {
      throw new Error(this.assembly.errors.join('；'));
    }
    if (this.disposed) {
      throw new Error('导出已取消');
    }
    if (!this.lease) {
      const lease = await (this.pendingLease ??= acquireExportRenderer());
      if (this.disposed) {
        lease.release();
        throw new Error('导出已取消');
      }
      this.lease = lease;
      this.renderer = lease.renderer;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.2;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    const view = { ...DEFAULT_VIEW, labels: false, grid: false, ...options.view };
    const playback = options.playback || DEFAULT_PLAYBACK;
    this.assembly.setMechanismPoses(options.mechanismPoses ?? null);
    this.assembly.update(view, playback);
    const ids = options.partIds
      ? new Set(options.partIds)
      : options.moduleId
        ? new Set(this.project.parts.filter((p) => p.moduleId === options.moduleId).map((p) => p.id))
        : null;
    if (ids) {
      for (const [id, record] of this.assembly.parts) {
        record.group.visible &&= ids.has(id);
      }
    }
    if (options.mechanismPoses) {
      this.stage.updateBounds(this.assembly.bounds(), this.project.settings.gridSize);
    }
    if (options.tutorial) {
      this.assembly.illustrate(
        options.tutorial.activePartIds,
        options.tutorial.contextPartIds,
        options.tutorial.offsets,
      );
    }
    this.stage.scene.background = options.transparent
      ? null
      : new THREE.Color(options.background || '#ffffff');
    this.renderer.setClearColor(options.background || '#ffffff', options.transparent ? 0 : 1);
    this.stage.grid.visible = view.grid;
    this.stage.floor.visible = !options.transparent && view.mode !== '2d';
    const preset = options.camera || {
      id: 'export',
      name: '图解',
      position:
        view.mode === '2d'
          ? ([0, 0, 1000] as [number, number, number])
          : ([500, 350, 650] as [number, number, number]),
      target: [0, 0, 0] as [number, number, number],
      projection: 'orthographic' as const,
      zoom: 1,
    };
    const camera = createCamera(preset, width / height);
    const target = new THREE.Vector3(...preset.target);
    const bounds = options.focusBounds
      ? new THREE.Box3(
          new THREE.Vector3(...options.focusBounds.min),
          new THREE.Vector3(...options.focusBounds.max),
        )
      : this.assembly.bounds();
    if (options.arrows && !options.focusBounds) {
      for (const record of this.assembly.parts.values()) {
        if (record.group.visible) {
          bounds.expandByPoint(partCenter(record.part));
        }
      }
    }
    if (options.fit !== false) {
      fitCamera(camera, bounds, target, width / height, 1.22);
    }
    const previousSize = this.renderer.getSize(new THREE.Vector2());
    if (previousSize.x !== width || previousSize.y !== height) {
      this.renderer.setSize(width, height, false);
    }
    await nextRenderTask(); // WebView2/offscreen canvases need a task boundary before their first render.
    if (this.disposed) {
      throw new Error('导出已取消');
    }
    this.renderer.render(this.stage.scene, camera);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(this.renderer.domElement, 0, 0);
    const reservedLabels: { x: number; y: number }[] = [];
    const screen = (point: THREE.Vector3) => {
      const p = point.clone().project(camera);
      return { x: (p.x * 0.5 + 0.5) * width, y: (-p.y * 0.5 + 0.5) * height, z: p.z };
    };
    if (options.arrows && !options.tutorial) {
      for (const [id, record] of this.assembly.parts) {
        if (!record.group.visible || (playback.stepId && !record.group.userData.active)) {
          continue;
        }
        const from = screen(this.assembly.centerOf(id)!);
        const to = screen(partCenter(record.part));
        const length = Math.hypot(from.x - to.x, from.y - to.y);
        if (length < 12) {
          continue;
        }
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        const size = Math.max(9, width / 90);
        ctx.strokeStyle = ctx.fillStyle = '#cc432e';
        ctx.lineWidth = Math.max(1.7, width / 600);
        ctx.setLineDash([7, 5]);
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(to.x, to.y);
        ctx.lineTo(to.x - size * Math.cos(angle - 0.35), to.y - size * Math.sin(angle - 0.35));
        ctx.lineTo(to.x - size * Math.cos(angle + 0.35), to.y - size * Math.sin(angle + 0.35));
        ctx.closePath();
        ctx.fill();
      }
    }
    if (options.tutorial) {
      let order = 0;
      for (const connection of options.tutorial.connections) {
        const moving = this.assembly.parts.get(connection.movingPartId);
        const receiver = this.assembly.parts.get(connection.targetPartId);
        if (!moving?.group.visible || !receiver?.group.visible) {
          continue;
        }
        const source = new THREE.Vector3(...connection.movingAnchor).applyMatrix4(moving.group.matrixWorld);
        const destination = new THREE.Vector3(...connection.targetAnchor).applyMatrix4(
          receiver.group.matrixWorld,
        );
        const from = screen(source);
        const to = screen(destination);
        const number = options.connectionNumbers?.[connection.jointId] || ++order;
        if (to.z < -1 || to.z > 1) {
          continue;
        }
        // Outline only an actual stored hole. A marker is never substituted for a missing slot.
        const hole =
          connection.type !== 'glue'
            ? receiver.part.holes.find(
                (h) => pointInRing([connection.targetAnchor[0], connection.targetAnchor[1]], h) >= 0,
              )
            : undefined;
        if (hole) {
          const center = new THREE.Vector3(
            connection.targetAnchor[0],
            connection.targetAnchor[1],
            0,
          ).applyMatrix4(receiver.group.matrixWorld);
          const normal = new THREE.Vector3(0, 0, 1).transformDirection(receiver.group.matrixWorld);
          const z =
            normal.dot(camera.position.clone().sub(center)) >= 0
              ? receiver.part.thickness / 2
              : -receiver.part.thickness / 2;
          ctx.strokeStyle = '#007f9c';
          ctx.lineWidth = 2.8;
          ctx.setLineDash([]);
          ctx.beginPath();
          hole.forEach(([x, y], i) => {
            const p = screen(new THREE.Vector3(x, y, z).applyMatrix4(receiver.group.matrixWorld));
            if (i) {
              ctx.lineTo(p.x, p.y);
            } else {
              ctx.moveTo(p.x, p.y);
            }
          });
          ctx.closePath();
          ctx.stroke();
        }
        const length = Math.hypot(from.x - to.x, from.y - to.y);
        if (options.arrows && length > 8) {
          const angle = Math.atan2(to.y - from.y, to.x - from.x);
          const size = Math.max(8, Math.min(13, width / 75));
          ctx.strokeStyle = ctx.fillStyle = '#c74630';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(from.x, from.y);
          ctx.lineTo(to.x, to.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(to.x, to.y);
          ctx.lineTo(to.x - size * Math.cos(angle - 0.4), to.y - size * Math.sin(angle - 0.4));
          ctx.lineTo(to.x - size * Math.cos(angle + 0.4), to.y - size * Math.sin(angle + 0.4));
          ctx.closePath();
          ctx.fill();
        }
        ctx.setLineDash([]);
        ctx.strokeStyle = '#007f9c';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(to.x, to.y, 7, 0, Math.PI * 2);
        ctx.stroke();
        let labelX = to.x + 15;
        let labelY = to.y - 15;
        for (let attempt = 0; attempt < 30; attempt++) {
          const radius = 21 + Math.floor(attempt / 8) * 18;
          const angle = -Math.PI / 4 + ((attempt % 8) * Math.PI) / 4;
          labelX = Math.max(13, Math.min(width - 13, to.x + Math.cos(angle) * radius));
          labelY = Math.max(13, Math.min(height - 13, to.y + Math.sin(angle) * radius));
          if (!reservedLabels.some((p) => Math.hypot(p.x - labelX, p.y - labelY) < 24)) {
            break;
          }
        }
        ctx.strokeStyle = '#007f9c';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(to.x, to.y);
        ctx.lineTo(labelX, labelY);
        ctx.stroke();
        ctx.fillStyle = '#007f9c';
        ctx.beginPath();
        ctx.arc(labelX, labelY, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = '600 12px "Segoe UI","Microsoft YaHei",sans-serif';
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(number), labelX, labelY);
        reservedLabels.push({ x: labelX, y: labelY });
      }
    }
    if (options.labels !== false) {
      const used: { x: number; y: number }[] = [...reservedLabels];
      const fontSize = Math.max(13, Math.min(22, width / 55));
      let i = 0;
      for (const [id, record] of this.assembly.parts) {
        if (
          !record.group.visible ||
          (!options.tutorial && playback.stepId && !record.group.userData.active)
        ) {
          continue;
        }
        const anchor = screen(this.assembly.centerOf(id)!);
        if (anchor.z < -1 || anchor.z > 1) {
          continue;
        }
        let x = anchor.x + (i++ % 2 ? 24 : -24);
        let y = anchor.y - 26;
        for (let j = 0; j < 12 && used.some((p) => Math.abs(p.x - x) < 65 && Math.abs(p.y - y) < 29); j++) {
          y -= 29;
          if (y < 24) {
            y = anchor.y + 35 + j * 10;
            x += 38;
          }
        }
        x = Math.max(42, Math.min(width - 42, x));
        y = Math.max(22, Math.min(height - 22, y));
        used.push({ x, y });
        const receiving = record.group.userData.tutorialContext === true;
        const label = (record.part.code || record.part.name) + (receiving ? ' · 承接' : '');
        ctx.font = `600 ${fontSize}px "Segoe UI","Microsoft YaHei",sans-serif`;
        const labelWidth = Math.min(width * 0.35, Math.max(40, ctx.measureText(label).width + 18));
        ctx.strokeStyle = '#4d5248';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(anchor.x, anchor.y);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.fillStyle = receiving ? '#587481' : '#354035';
        ctx.beginPath();
        ctx.roundRect(x - labelWidth / 2, y - 15, labelWidth, 30, 15);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, y, labelWidth - 10);
      }
    }
    return canvas;
  }
  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stage.scene.remove(this.assembly.root);
    this.assembly.dispose();
    this.stage.dispose();
    this.lease?.release();
    this.lease = undefined;
  }
}
