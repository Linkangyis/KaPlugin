import * as THREE from 'three';
import type { CameraPreset, Project, PlaybackState } from '../core/types';
import { createCamera, createStage, DEFAULT_PLAYBACK, DEFAULT_VIEW, fitCamera, RenderAssembly, type RenderCamera, type Stage } from './scene';
import { nextRenderTask, validateSnapshotSize } from './snapshot';

export interface AssemblyVideoRendererOptions {
  width: number;
  height: number;
  /** Retains the chosen viewing direction and projection; frames the complete motion once. */
  camera?: CameraPreset;
}

/** An isolated, reusable drawing buffer for deterministic timeline sampling.
 * The encoder must consume each returned canvas before requesting the next frame.
 * It never changes the editor's camera, playback, scene or source project.
 */
export class AssemblyVideoRenderer {
  private renderer?: THREE.WebGLRenderer;
  private stage?: Stage;
  private assembly?: RenderAssembly;
  private camera?: RenderCamera;
  private readonly view = { ...DEFAULT_VIEW, labels: false, grid: false };
  private readonly duration: number;
  private preparation?: Promise<void>;
  private prepared = false;
  private disposed = false;

  constructor(readonly project: Project, options: AssemblyVideoRendererOptions) {
    validateSnapshotSize(options.width, options.height);
    this.duration = project.steps.reduce((sum, step) => sum + Math.max(.001, step.duration), 0);
    try {
      this.stage = createStage('#ffffff');
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(options.width, options.height, false);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.2;
      this.renderer.setClearColor('#ffffff', 1);
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      // Assign the owner before building any geometry so constructor failures can
      // dispose already-created parts and late image decodes through the same path.
      this.assembly = new RenderAssembly({ ...project, parts: [] });
      this.assembly.updateProject(project);
      this.stage.scene.add(this.assembly.root);
      this.assembly.update(this.view, DEFAULT_PLAYBACK);
      const assembledBounds = this.assembly.bounds();
      const motionBounds = assembledBounds.clone();
      let start = 0;
      for (const step of project.steps) {
        // The shared sampler owns direction normalization, repeated part use,
        // visibility and zero-duration handling. Linear translations remain
        // inside the union of their initial and assembled bounding boxes.
        this.assembly.update(this.view, { playing: true, time: start, stepId: step.id });
        motionBounds.union(this.assembly.bounds());
        start += Math.max(.001, step.duration);
      }
      this.stage.updateBounds(motionBounds, project.settings.gridSize);
      this.stage.grid.visible = false;
      this.stage.floor.position.y = assembledBounds.min.y - .4;
      const preset = options.camera || {
        id: 'video', name: '装配视频', position: [500, 350, 650] as [number, number, number],
        target: [0, 0, 0] as [number, number, number], projection: 'orthographic' as const, zoom: 1
      };
      this.camera = createCamera(preset, options.width / options.height);
      fitCamera(this.camera, motionBounds, new THREE.Vector3(...preset.target), options.width / options.height, 1.16);
      this.assembly.update(this.view, this.playback(0));
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  ready(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('视频渲染器已关闭'));
    return this.preparation ??= this.prepare();
  }

  private async prepare(): Promise<void> {
    try {
      await this.assembly!.ready;
      if (this.disposed) throw new Error('视频导出已取消');
      if (this.assembly!.errors.length) throw new Error(this.assembly!.errors.join('；'));
      await nextRenderTask(); // WebView2 needs a task boundary before its first offscreen render.
      if (this.disposed) throw new Error('视频导出已取消');
      this.prepared = true;
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  private playback(time: number): PlaybackState {
    // time=0 with playing=false means "show the assembled model" in the editor.
    return { playing: true, time: Math.max(0, Math.min(this.duration, time)), stepId: null };
  }

  render(time: number): HTMLCanvasElement {
    if (this.disposed) throw new Error('视频渲染器已关闭');
    if (!this.prepared) throw new Error('请先等待视频贴图准备完成');
    if (!Number.isFinite(time)) throw new Error('视频采样时间必须是有限数值');
    this.assembly!.update(this.view, this.playback(time));
    this.renderer!.render(this.stage!.scene, this.camera!);
    return this.renderer!.domElement;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.prepared = false;
    if (this.assembly) this.stage?.scene.remove(this.assembly.root);
    this.assembly?.dispose();
    this.stage?.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    if (this.renderer) this.renderer.domElement.width = this.renderer.domElement.height = 1;
    this.assembly = undefined;
    this.stage = undefined;
    this.renderer = undefined;
    this.camera = undefined;
  }
}
