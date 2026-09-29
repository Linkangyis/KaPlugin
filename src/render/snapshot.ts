import * as THREE from 'three';
import type { Project, ViewState, PlaybackState, CameraPreset } from '../core/types';
import { createCamera, createStage, DEFAULT_PLAYBACK, DEFAULT_VIEW, fitCamera, RenderAssembly } from './scene';
import { partCenter } from './geometry';

export interface SnapshotOptions {
  width?: number; height?: number; transparent?: boolean; background?: string; labels?: boolean;
  view?: Partial<ViewState>; playback?: PlaybackState; camera?: CameraPreset; fit?: boolean;
  partIds?: string[]; moduleId?: string; arrows?: boolean;
}
export const nextRenderTask = () => new Promise<void>(resolve => setTimeout(resolve, 0));
export function validateSnapshotSize(width: number, height: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16 || width > 8192 || height > 8192 || width * height > 32_000_000) throw new Error('导出尺寸须为16–8192像素，且总像素不超过3200万');
}
export class SnapshotRenderer {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  private readonly stage = createStage('#ffffff');
  private readonly assembly: RenderAssembly;
  private disposed = false;
  constructor(readonly project: Project) {
    this.renderer.setPixelRatio(1); this.renderer.outputColorSpace = THREE.SRGBColorSpace; this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.2;
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.assembly = new RenderAssembly(project); this.stage.scene.add(this.assembly.root); this.stage.updateBounds(this.assembly.bounds(), project.settings.gridSize); this.stage.grid.visible = false;
  }
  async render(options: SnapshotOptions = {}): Promise<HTMLCanvasElement> {
    if (this.disposed) throw new Error('导出渲染器已关闭');
    const width = Math.round(options.width || 1600), height = Math.round(options.height || 1200); validateSnapshotSize(width, height);
    await this.assembly.ready; if (this.assembly.errors.length) throw new Error(this.assembly.errors.join('；'));
    if (this.disposed) throw new Error('导出已取消');
    const view = { ...DEFAULT_VIEW, labels: false, grid: false, ...options.view }, playback = options.playback || DEFAULT_PLAYBACK;
    this.assembly.update(view, playback);
    const ids = options.partIds ? new Set(options.partIds) : options.moduleId ? new Set(this.project.parts.filter(p => p.moduleId === options.moduleId).map(p => p.id)) : null;
    if (ids) for (const [id, record] of this.assembly.parts) record.group.visible &&= ids.has(id);
    this.stage.scene.background = options.transparent ? null : new THREE.Color(options.background || '#ffffff'); this.renderer.setClearColor(options.background || '#ffffff', options.transparent ? 0 : 1);
    this.stage.grid.visible = view.grid; this.stage.floor.visible = !options.transparent && view.mode !== '2d';
    const preset = options.camera || { id: 'export', name: '图解', position: view.mode === '2d' ? [0, 0, 1000] as [number, number, number] : [500, 350, 650] as [number, number, number], target: [0, 0, 0] as [number, number, number], projection: 'orthographic' as const, zoom: 1 };
    const camera = createCamera(preset, width / height), target = new THREE.Vector3(...preset.target);
    const bounds = this.assembly.bounds();
    if (options.arrows) for (const record of this.assembly.parts.values()) if (record.group.visible) bounds.expandByPoint(partCenter(record.part));
    if (options.fit !== false) fitCamera(camera, bounds, target, width / height, 1.22);
    this.renderer.setSize(width, height, false);
    await nextRenderTask(); // WebView2/offscreen canvases need a task boundary before their first render.
    if (this.disposed) throw new Error('导出已取消');
    this.renderer.render(this.stage.scene, camera);
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d')!; ctx.drawImage(this.renderer.domElement, 0, 0);
    const screen = (point: THREE.Vector3) => { const p = point.clone().project(camera); return { x: (p.x * .5 + .5) * width, y: (-p.y * .5 + .5) * height, z: p.z }; };
    if (options.arrows) for (const [id, record] of this.assembly.parts) {
      if (!record.group.visible || playback.stepId && !record.group.userData.active) continue;
      const from = screen(this.assembly.centerOf(id)!), to = screen(partCenter(record.part)), length = Math.hypot(from.x - to.x, from.y - to.y);
      if (length < 12) continue;
      const angle = Math.atan2(to.y - from.y, to.x - from.x), size = Math.max(9, width / 90);
      ctx.strokeStyle = ctx.fillStyle = '#cc432e'; ctx.lineWidth = Math.max(1.7, width / 600); ctx.setLineDash([7, 5]); ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(to.x, to.y); ctx.lineTo(to.x - size * Math.cos(angle - .35), to.y - size * Math.sin(angle - .35)); ctx.lineTo(to.x - size * Math.cos(angle + .35), to.y - size * Math.sin(angle + .35)); ctx.closePath(); ctx.fill();
    }
    if (options.labels !== false) {
      const used: { x: number; y: number }[] = [], fontSize = Math.max(13, Math.min(22, width / 55)); let i = 0;
      for (const [id, record] of this.assembly.parts) {
        if (!record.group.visible || playback.stepId && !record.group.userData.active) continue;
        const anchor = screen(this.assembly.centerOf(id)!); if (anchor.z < -1 || anchor.z > 1) continue;
        let x = anchor.x + (i++ % 2 ? 24 : -24), y = anchor.y - 26;
        for (let j = 0; j < 12 && used.some(p => Math.abs(p.x - x) < 65 && Math.abs(p.y - y) < 29); j++) { y -= 29; if (y < 24) { y = anchor.y + 35 + j * 10; x += 38; } }
        x = Math.max(42, Math.min(width - 42, x)); y = Math.max(22, Math.min(height - 22, y)); used.push({ x, y });
        const label = record.part.code || record.part.name; ctx.font = `600 ${fontSize}px "Segoe UI","Microsoft YaHei",sans-serif`; const labelWidth = Math.min(width * .35, Math.max(40, ctx.measureText(label).width + 18));
        ctx.strokeStyle = '#4d5248'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(anchor.x, anchor.y); ctx.lineTo(x, y); ctx.stroke();
        ctx.fillStyle = '#354035'; ctx.beginPath(); ctx.roundRect(x - labelWidth / 2, y - 15, labelWidth, 30, 15); ctx.fill(); ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, x, y, labelWidth - 10);
      }
    }
    return canvas;
  }
  dispose() { if (this.disposed) return; this.disposed = true; this.stage.scene.remove(this.assembly.root); this.assembly.dispose(); this.stage.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.width = this.renderer.domElement.height = 1; }
}
