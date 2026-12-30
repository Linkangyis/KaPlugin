import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { Project, ViewState, PlaybackState, CameraPreset, Vec3 } from '../core/types';
import {
  createCamera,
  createStage,
  DEFAULT_PLAYBACK,
  DEFAULT_VIEW,
  fitCamera,
  RenderAssembly,
  type RenderCamera,
} from './scene';
import { SnapshotRenderer, type SnapshotOptions } from './snapshot';
import { logDiagnostic } from '../diagnostics/client-log';
import type { MechanismPartPose } from '../mechanics/runtime';
import type { UnifiedMechanismSample as MechanismRuntimeSample } from '../mechanics/unified-runtime';
import { createLabelPlacement } from '../editor/label-placement';
import { MechanismGuides } from './mechanism-guides';
import { yieldForPaint } from './frame-yield';

export interface ViewportCallbacks {
  onSelect: (ids: string[]) => void;
  onTransform: (id: string, position: Vec3, rotation: Vec3, scale?: Vec3) => void;
  onCameraChange?: (camera: CameraPreset) => void;
  onMechanismInputStart?: () => void;
  onMechanismInput?: (angleRad: number) => number | void;
}
const initialCamera: CameraPreset = {
  id: 'viewport',
  name: '工作视角',
  position: [420, 300, 550],
  target: [0, 0, 0],
  projection: 'perspective',
  zoom: 1,
};
const CLICK_DISTANCE_PX = 4;

export class EditorViewport {
  readonly renderer: THREE.WebGLRenderer;
  private readonly stage = createStage();
  extensionView() {
    const cameraNow = () => this.camera;
    return {
      three: THREE,
      scene: this.stage.scene,
      renderer: this.renderer,
      get camera() {
        return cameraNow();
      },
      invalidate: () => this.invalidate(),
    };
  }
  private camera: RenderCamera = createCamera(initialCamera);
  private readonly controls: OrbitControls;
  private readonly transform: TransformControls;
  private readonly resizeObserver: ResizeObserver;
  private readonly labels: HTMLDivElement;
  private readonly mechanismGuides: MechanismGuides;
  private readonly events = new AbortController();
  private assembly: RenderAssembly | null = null;
  private project: Project | null = null;
  private revision = -1;
  private view: ViewState = { ...DEFAULT_VIEW };
  private playback: PlaybackState = { ...DEFAULT_PLAYBACK };
  private mechanismPreview = false;
  private currentMechanism: {
    projectId: string;
    sourceRevision: number;
    mechanismId: string;
    timeSec: number;
    inputAngleDeltaRad: number;
  } | null = null;
  private selection: string[] = [];
  onOverlayFrame?: () => void;
  private projectionHighlight: string[] | null = null;
  highlightProjection(ids: string[] | null) {
    this.projectionHighlight = ids;
    this.assembly?.select(ids ?? this.selection);
    this.invalidate();
  }
  private frame = 0;
  private readonly controlsPosition = new THREE.Vector3();
  private readonly controlsTarget = new THREE.Vector3();
  private readonly controlsQuaternion = new THREE.Quaternion();
  private disposed = false;
  private dirty = true;
  private contextLost = false;
  private pointer: [number, number] | null = null;
  private transformed = false;
  private transformChanged = false;
  private lastCameraName = '工作视角';
  private lastCameraId = 'viewport';
  private beforeFlat: CameraPreset | null = null;
  private labelNodes = new Map<string, HTMLButtonElement>();
  private boundsKey = '';
  private inputDrag: {
    pointerId: number;
    start: [number, number];
    started: boolean;
    plane: THREE.Plane;
    center: THREE.Vector3;
    axis: THREE.Vector3;
    last: THREE.Vector3;
    angle: number;
    orbitEnabled: boolean;
  } | null = null;
  constructor(
    private readonly host: HTMLElement,
    private readonly callbacks: ViewportCallbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.cssText =
      'display:block;width:100%;height:100%;outline:none;touch-action:none';
    this.renderer.domElement.setAttribute('aria-label', '卡纸产品三维视口');
    this.renderer.domElement.tabIndex = 0;
    if (getComputedStyle(host).position === 'static') {
      host.style.position = 'relative';
    }
    host.appendChild(this.renderer.domElement);
    this.labels = document.createElement('div');
    this.labels.className = 'kap-part-label-layer';
    this.labels.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden';
    host.appendChild(this.labels);
    this.mechanismGuides = new MechanismGuides(host);
    this.stage.scene.add(this.mechanismGuides.root);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.target.set(0, 0, 0);
    this.controls.addEventListener('change', this.invalidate);
    this.controls.addEventListener('end', () => this.callbacks.onCameraChange?.(this.getCamera()));
    this.transform = new TransformControls(this.camera, this.renderer.domElement);
    this.transform.setSize(0.85);
    this.stage.scene.add(this.transform.getHelper());
    this.transform.addEventListener('change', this.invalidate);
    this.transform.addEventListener('dragging-changed', (event) => {
      this.controls.enabled = !event.value;
    });
    this.transform.addEventListener('mouseDown', () => {
      this.transformed = true;
      this.transformChanged = false;
    });
    this.transform.addEventListener('objectChange', () => {
      this.transformChanged = true;
    });
    this.transform.addEventListener('mouseUp', () => {
      const object = this.transform.object;
      const id = object?.userData.partId as string | undefined;
      if (!object || !id || !this.transformChanged) {
        return;
      }
      const rotation = new THREE.Euler().setFromQuaternion(object.quaternion, 'XYZ');
      this.callbacks.onTransform(
        id,
        object.position.toArray() as Vec3,
        [rotation.x, rotation.y, rotation.z].map(THREE.MathUtils.radToDeg) as Vec3,
        this.view.tool === 'scale' ? (object.scale.toArray() as Vec3) : undefined,
      );
      this.transformChanged = false;
    });
    const signal = this.events.signal;
    this.renderer.domElement.addEventListener('pointerdown', (e) => this.beginInputDrag(e), {
      signal,
      capture: true,
    });
    this.renderer.domElement.addEventListener('pointermove', (e) => this.moveInputDrag(e), {
      signal,
      capture: true,
    });
    this.renderer.domElement.addEventListener('pointerup', (e) => this.endInputDrag(e), {
      signal,
      capture: true,
    });
    this.renderer.domElement.addEventListener('pointercancel', (e) => this.endInputDrag(e), {
      signal,
      capture: true,
    });
    this.renderer.domElement.addEventListener(
      'lostpointercapture',
      (e) => {
        if (this.inputDrag?.pointerId === e.pointerId) {
          this.stopInputDrag();
        }
      },
      { signal },
    );
    this.renderer.domElement.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button === 0) {
          this.pointer = [e.clientX, e.clientY];
        }
      },
      { signal },
    );
    this.renderer.domElement.addEventListener('pointerup', (e) => this.pick(e), { signal });
    this.renderer.domElement.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        this.contextLost = true;
        this.cancelFrame();
        this.host.dataset.renderError = '显卡上下文已中断，正在等待恢复';
        logDiagnostic({
          level: 'error',
          category: 'webgl',
          event: 'context-lost',
          context: {
            projectId: this.project?.id,
            revision: this.revision,
            partCount: this.project?.parts.length,
            ...this.renderer.info.memory,
          },
        });
      },
      { signal },
    );
    this.renderer.domElement.addEventListener(
      'webglcontextrestored',
      () => {
        this.contextLost = false;
        delete this.host.dataset.renderError;
        this.invalidate();
        logDiagnostic({
          category: 'webgl',
          event: 'context-restored',
          context: { projectId: this.project?.id, revision: this.revision },
        });
      },
      { signal },
    );
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) {
          this.cancelFrame();
        } else {
          this.invalidate();
        }
      },
      { signal },
    );
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
  }
  setProject(project: Project | null) {
    if (project === this.project && project?.revision === this.revision) {
      return;
    }
    const changedProject = this.project?.id !== project?.id;
    const firstGeometry = !this.project?.parts.length && !!project?.parts.length;
    if (!this.contextLost) {
      delete this.host.dataset.renderError;
    }
    this.invalidate();
    this.transform.detach();
    if (this.assembly && (changedProject || !project)) {
      this.stage.scene.remove(this.assembly.root);
      this.assembly.dispose();
      this.assembly = null;
    }
    this.project = project;
    this.revision = project?.revision ?? -1;
    this.stopInputDrag();
    this.mechanismGuides.setProject(project);
    this.mechanismPreview = false;
    this.currentMechanism = null;
    const wanted = new Set(project?.parts.map((part) => part.id) || []);
    for (const [id, button] of this.labelNodes) {
      if (changedProject || !wanted.has(id)) {
        button.remove();
        this.labelNodes.delete(id);
      }
    }
    if (!project) {
      return;
    }
    if (this.assembly) {
      this.assembly.updateProject(project);
    } else {
      this.assembly = new RenderAssembly(project, true, this.invalidate);
      this.stage.scene.add(this.assembly.root);
    }
    this.stage.scene.background = new THREE.Color(project.settings.background || '#202020');
    const bounds = this.assembly.bounds();
    const boundsKey = JSON.stringify([bounds.min.toArray(), bounds.max.toArray(), project.settings.gridSize]);
    if (boundsKey !== this.boundsKey) {
      this.stage.updateBounds(bounds, project.settings.gridSize);
      this.boundsKey = boundsKey;
    }
    for (const part of project.parts) {
      let button = this.labelNodes.get(part.id);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.dataset.viewportPart = part.id;
        button.style.cssText =
          'position:absolute;left:0;top:0;transform:translate(-50%,-50%);pointer-events:auto;border:1px solid #707070;border-radius:3px;background:#292929df;color:#ddd;font:10px Arial,sans-serif;padding:3px 5px;max-width:120px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
        button.addEventListener('click', (e) => {
          e.stopPropagation();
          this.callbacks.onSelect(e.shiftKey ? [...new Set([...this.selection, part.id])] : [part.id]);
        });
        this.labelNodes.set(part.id, button);
        this.labels.appendChild(button);
      }
      button.textContent = part.code || part.name;
      button.title = `${part.code} · ${part.name}`;
    }
    const activeAssembly = this.assembly;
    const activeRevision = this.revision;
    void activeAssembly.ready.then(() => {
      if (this.assembly !== activeAssembly || this.revision !== activeRevision) {
        return;
      }
      this.invalidate();
      if (activeAssembly.errors.length) {
        this.host.dataset.renderError = activeAssembly.errors.join('；');
      }
    });
    this.update();
    if (changedProject || firstGeometry) {
      this.fit();
    }
    const activeCamera =
      this.view.cameraId && project.cameras.find((camera) => camera.id === this.view.cameraId);
    if (activeCamera && this.view.mode !== '2d') {
      this.setCamera(activeCamera);
    }
  }
  setSelection(ids: string[]) {
    this.selection = [...ids];
    this.assembly?.select(this.projectionHighlight ?? ids);
    this.attachTransform();
    this.updateLabels();
    this.invalidate();
  }
  setViewState(view: ViewState) {
    const wasFlat = this.view.mode === '2d';
    const cameraChanged = this.view.cameraId !== view.cameraId;
    this.view = { ...view };
    this.mechanismGuides.setVisible(view.mechanismGuides === true);
    if (!wasFlat && view.mode === '2d') {
      this.beforeFlat = this.getCamera();
      this.setCamera({
        id: 'flat',
        name: '平面排布',
        position: [0, 0, 1000],
        target: [0, 0, 0],
        projection: 'orthographic',
        zoom: 1,
      });
    }
    if (wasFlat && view.mode !== '2d' && this.beforeFlat) {
      this.setCamera(this.beforeFlat);
    }
    this.controls.enableRotate = view.mode !== '2d';
    this.update();
    if (wasFlat !== (view.mode === '2d')) {
      this.fit();
    }
    if (cameraChanged && view.mode !== '2d') {
      const preset = view.cameraId && this.project?.cameras.find((camera) => camera.id === view.cameraId);
      if (preset) {
        this.setCamera(preset);
      } else {
        this.fit();
      }
    }
  }
  setPlayback(playback: PlaybackState) {
    this.playback = { ...playback };
    this.update();
  }
  setMechanismPoses(poses: ReadonlyMap<string, MechanismPartPose> | null) {
    this.currentMechanism = null;
    this.mechanismPreview = poses !== null;
    this.assembly?.setMechanismPoses(poses);
    this.attachTransform();
    this.invalidate();
  }
  setMechanismSample(sample: MechanismRuntimeSample | null) {
    if (sample && (sample.projectId !== this.project?.id || sample.sourceRevision !== this.revision)) {
      throw new Error('机构预览版本与当前视口不同');
    }
    this.setMechanismPoses(sample?.poses ?? null);
    if (sample) {
      this.currentMechanism = {
        projectId: sample.projectId,
        sourceRevision: sample.sourceRevision,
        mechanismId: sample.mechanismId,
        timeSec: sample.timeSec,
        inputAngleDeltaRad: sample.inputAngleDeltaRad,
      };
      this.mechanismGuides.setProject(this.project, sample.mechanismId);
    } else {
      this.stopInputDrag();
    }
  }
  getMechanismPreview() {
    return this.currentMechanism ? { ...this.currentMechanism } : null;
  }
  setMechanismGuidesVisible(visible: boolean, mechanismId?: string) {
    this.mechanismGuides.setProject(this.project, mechanismId ?? this.currentMechanism?.mechanismId);
    this.mechanismGuides.setVisible(visible);
    this.invalidate();
  }
  getMechanismGuides() {
    return { visible: this.mechanismGuides.visible, ...this.mechanismGuides.getSummary() };
  }
  private update() {
    this.invalidate();
    if (this.transform.dragging) {
      return;
    }
    this.assembly?.update(this.view, this.playback);
    this.assembly?.select(this.projectionHighlight ?? this.selection);
    this.stage.grid.visible = this.view.grid && this.view.mode !== '2d';
    this.stage.floor.visible = this.view.mode !== '2d';
    this.attachTransform();
    this.updateLabels();
  }
  private rotationSnapDegrees = 5;
  configure(options: {
    rotate: number;
    pan: number;
    zoom: number;
    damping: boolean;
    angle: number;
    gizmo: number;
    pixelRatio: number;
  }) {
    this.controls.rotateSpeed = options.rotate;
    this.controls.zoomSpeed = options.zoom;
    this.controls.panSpeed = options.pan;
    this.controls.enableDamping = options.damping;
    this.rotationSnapDegrees = options.angle;
    this.transform.setSize(options.gizmo);
    const ratio = Math.min(window.devicePixelRatio || 1, options.pixelRatio);
    if (this.renderer.getPixelRatio() !== ratio) {
      this.renderer.setPixelRatio(ratio);
    }
    this.attachTransform();
    this.resize();
    this.invalidate();
  }
  private attachTransform() {
    const record = this.selection.length === 1 ? this.assembly?.parts.get(this.selection[0]) : null;
    if (
      !record ||
      record.part.locked ||
      this.mechanismPreview ||
      this.view.showTransform === false ||
      this.view.tool === 'select' ||
      this.view.mode === '2d' ||
      this.view.explosion > 0 ||
      this.playback.playing ||
      this.playback.stepId ||
      this.playback.time > 0 ||
      !record.group.visible
    ) {
      this.transform.detach();
      return;
    }
    this.transform.setMode(this.view.tool);
    this.transform.setSpace(this.view.space);
    this.transform.attach(record.group);
    this.transform.setTranslationSnap(this.project?.settings.snap ? this.project.settings.gridSize : null);
    this.transform.setRotationSnap(
      this.project?.settings.snap ? (this.rotationSnapDegrees * Math.PI) / 180 : null,
    );
  }
  setCamera(preset: CameraPreset) {
    this.lastCameraId = preset.id;
    this.lastCameraName = preset.name;
    this.camera = createCamera(
      preset,
      Math.max(1, this.host.clientWidth) / Math.max(1, this.host.clientHeight),
    );
    this.controls.object = this.camera;
    this.controls.target.fromArray(preset.target);
    this.controls.update();
    this.transform.camera = this.camera;
    this.resize();
  }
  getCamera(): CameraPreset {
    const zoom =
      this.camera instanceof THREE.OrthographicCamera
        ? (400 / (this.camera.top - this.camera.bottom)) * this.camera.zoom
        : this.camera.zoom;
    return {
      id: this.lastCameraId,
      name: this.lastCameraName,
      position: this.camera.position.toArray() as Vec3,
      target: this.controls.target.toArray() as Vec3,
      projection: this.camera instanceof THREE.PerspectiveCamera ? 'perspective' : 'orthographic',
      zoom,
    };
  }
  async whenReady(): Promise<void> {
    await this.assembly?.ready;
    await yieldForPaint(2);
  }
  /** Acknowledge actual current geometry/texture presentation before the next AI stage. */
  async presentChanges(partIds?: string[], fit = false): Promise<void> {
    // Edits may replace the assembly while an image is decoding; wait for the current one.
    while (!this.disposed) {
      const assembly = this.assembly;
      const ready = assembly?.ready;
      await ready;
      if (this.disposed) {
        return;
      }
      if (assembly !== this.assembly || ready !== this.assembly?.ready) {
        continue;
      }
      if (assembly?.errors.length) {
        throw new Error(assembly.errors.join('；'));
      }
      if (fit) {
        this.fit(partIds);
      }
      this.update();
      this.controls.update();
      this.updateLabels();
      if (this.contextLost) {
        throw new Error('显卡上下文正在恢复，暂时无法确认画面');
      }
      this.renderer.render(this.stage.scene, this.camera);
      this.dirty = false;
      this.host.dataset.renderedProjectId = this.project?.id || '';
      this.host.dataset.renderedRevision = String(this.revision);
      this.host.dataset.renderedPartCount = String(this.assembly?.parts.size || 0);
      await yieldForPaint(2);
      return;
    }
  }
  fit(ids?: string[]) {
    if (!this.assembly) {
      return;
    }
    fitCamera(
      this.camera,
      this.assembly.bounds(ids),
      this.controls.target,
      Math.max(1, this.host.clientWidth) / Math.max(1, this.host.clientHeight),
    );
    this.controls.update();
    this.updateLabels();
    this.invalidate();
  }
  resize() {
    if (this.disposed) {
      return;
    }
    this.invalidate();
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    const aspect = width / height;
    const drawingSize = this.renderer.getSize(new THREE.Vector2());
    if (drawingSize.x !== width || drawingSize.y !== height) {
      this.renderer.setSize(width, height, false);
    }
    if (this.camera instanceof THREE.PerspectiveCamera) {
      this.camera.aspect = aspect;
    } else {
      const half = (this.camera.top - this.camera.bottom) / 2;
      this.camera.left = -half * aspect;
      this.camera.right = half * aspect;
    }
    this.camera.updateProjectionMatrix();
    this.updateLabels();
  }
  private pick(event: PointerEvent) {
    const start = this.pointer;
    this.pointer = null;
    if (this.transformed) {
      this.transformed = false;
      return;
    }
    if (this.view.autoSelect === false && this.view.tool !== 'select') {
      return;
    }
    if (
      !start ||
      event.button !== 0 ||
      Math.hypot(event.clientX - start[0], event.clientY - start[1]) > CLICK_DISTANCE_PX ||
      !this.assembly
    ) {
      return;
    }
    const id = this.partAt(event);
    const multiple = event.shiftKey || event.ctrlKey || event.metaKey;
    if (!id) {
      if (!multiple) {
        this.callbacks.onSelect([]);
      }
      return;
    }
    this.callbacks.onSelect(
      multiple
        ? this.selection.includes(id)
          ? this.selection.filter((x) => x !== id)
          : [...this.selection, id]
        : [id],
    );
  }
  partAt(event: Pick<MouseEvent, 'clientX' | 'clientY'>): string | undefined {
    if (!this.assembly) {
      return;
    }
    const objects = [...this.assembly.parts.values()].filter((r) => r.group.visible).map((r) => r.mesh);
    return this.pointerRay(event).intersectObjects(objects, false)[0]?.object.userData.partId;
  }
  extensionRay(event: Pick<MouseEvent, 'clientX' | 'clientY'>) {
    const ray = this.pointerRay(event);
    const meshes = [...(this.assembly?.parts.values() ?? [])]
      .filter((v) => v.group.visible)
      .map((v) => v.mesh);
    const hit = ray.intersectObjects(meshes, false)[0];
    const normal = hit?.face?.normal;
    const face = normal ? (Math.abs(normal.z) < 0.5 ? 'edge' : normal.z > 0 ? 'front' : 'back') : undefined;
    return {
      origin: ray.ray.origin.toArray(),
      direction: ray.ray.direction.toArray(),
      point: hit?.point.toArray(),
      partId: hit?.object.userData.partId,
      face,
      localPoint: hit?.object.worldToLocal(hit.point.clone()).toArray(),
      localNormal: normal?.toArray(),
      normal: normal
        ?.clone()
        .applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit!.object.matrixWorld))
        .toArray(),
    };
  }
  extensionProject(point: number[]) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector3().fromArray(point).project(this.camera);
    return [((p.x + 1) * rect.width) / 2, ((1 - p.y) * rect.height) / 2, p.z];
  }
  private pointerRay(event: Pick<MouseEvent, 'clientX' | 'clientY'>) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(
      new THREE.Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        (-(event.clientY - rect.top) / rect.height) * 2 + 1,
      ),
      this.camera,
    );
    return ray;
  }
  private beginInputDrag(event: PointerEvent) {
    if (
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      this.inputDrag ||
      !this.currentMechanism ||
      !this.callbacks.onMechanismInput ||
      !this.assembly ||
      !this.project?.mechanics ||
      this.view.mode === '2d'
    ) {
      return;
    }
    const data = this.project.mechanics;
    const mechanism = data.mechanisms.find((m) => m.id === this.currentMechanism!.mechanismId);
    const drives = data.drives.filter((d) => mechanism?.driveIds.includes(d.id));
    if (drives.length !== 1) {
      return;
    }
    const shaft = data.shafts.find((s) => s.id === drives[0].shaftId);
    const body = data.bodies.find((b) => b.id === shaft?.bodyId);
    const reference = body && this.assembly.parts.get(body.referencePartId);
    if (!shaft || !body || !reference) {
      return;
    }
    const ray = this.pointerRay(event);
    const hit = ray.intersectObjects(
      [...this.assembly.parts.values()].filter((r) => r.group.visible).map((r) => r.mesh),
      false,
    )[0];
    if (!hit || !body.partIds.includes(hit.object.userData.partId)) {
      return;
    }
    const center = new THREE.Vector3(...shaft.axis.originMm).applyMatrix4(reference.group.matrixWorld);
    const axis = new THREE.Vector3(...shaft.axis.axisUnit).transformDirection(reference.group.matrixWorld);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(axis, center);
    const point = ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (!point || point.distanceToSquared(center) < 1e-10) {
      return;
    }
    // Reserve only this possible gesture. A press/click must not pause playback
    // or seek the mechanism; the normal pick path remains available on release.
    const start: [number, number] = [event.clientX, event.clientY];
    this.inputDrag = {
      pointerId: event.pointerId,
      start,
      started: false,
      plane,
      center,
      axis,
      last: point.sub(center).normalize(),
      angle: this.currentMechanism.inputAngleDeltaRad,
      orbitEnabled: this.controls.enabled,
    };
    this.controls.enabled = false;
    this.pointer = start;
    this.renderer.domElement.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  private moveInputDrag(event: PointerEvent) {
    const drag = this.inputDrag;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    if (
      !drag.started &&
      Math.hypot(event.clientX - drag.start[0], event.clientY - drag.start[1]) <= CLICK_DISTANCE_PX
    ) {
      if (event.type !== 'pointerup') {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const point = this.pointerRay(event).ray.intersectPlane(drag.plane, new THREE.Vector3());
    if (!point || point.distanceToSquared(drag.center) < 1e-10) {
      return;
    }
    if (!drag.started) {
      drag.started = true;
      this.pointer = null;
      try {
        this.callbacks.onMechanismInputStart?.();
      } catch (error) {
        this.stopInputDrag();
        throw error;
      }
      if (this.inputDrag !== drag || !this.currentMechanism) {
        return;
      }
      // Automatic playback may have advanced while the mouse was merely held.
      drag.angle = this.currentMechanism.inputAngleDeltaRad;
    }
    const next = point.sub(drag.center).normalize();
    const delta = Math.atan2(
      drag.axis.dot(drag.last.clone().cross(next)),
      THREE.MathUtils.clamp(drag.last.dot(next), -1, 1),
    );
    const angle = drag.angle + delta;
    const accepted = this.callbacks.onMechanismInput?.(angle);
    drag.angle = typeof accepted === 'number' && Number.isFinite(accepted) ? accepted : angle;
    drag.last.copy(next);
  }
  private stopInputDrag() {
    const drag = this.inputDrag;
    if (!drag) {
      return;
    }
    this.inputDrag = null;
    this.controls.enabled = drag.orbitEnabled;
    this.pointer = null;
    if (this.renderer.domElement.hasPointerCapture(drag.pointerId)) {
      this.renderer.domElement.releasePointerCapture(drag.pointerId);
    }
  }
  private endInputDrag(event: PointerEvent) {
    const drag = this.inputDrag;
    if (!drag || drag.pointerId !== event.pointerId) {
      if (event.type === 'pointercancel') {
        this.pointer = null;
      }
      return;
    }
    if (event.type === 'pointerup') {
      this.moveInputDrag(event);
    }
    const clicked = event.type === 'pointerup' && !drag.started;
    this.stopInputDrag();
    if (clicked) {
      this.pointer = [...drag.start];
      return;
    } // Bubble to ordinary auto-select/multi-select pick.
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  private updateLabels() {
    if (!this.assembly || this.disposed) {
      return;
    }
    this.camera.updateMatrixWorld();
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    const placement = createLabelPlacement();
    if (!this.mechanismPreview || this.transform.dragging) {
      this.assembly.root.updateMatrixWorld(true);
    }
    for (const [id, button] of this.labelNodes) {
      const record = this.assembly.parts.get(id)!;
      if (!this.view.labels || !record.group.visible) {
        if (!button.hidden) {
          button.hidden = true;
        }
        continue;
      }
      const center = this.assembly.centerOf(id)!;
      center.project(this.camera);
      const x = (center.x * 0.5 + 0.5) * w;
      let y = (-center.y * 0.5 + 0.5) * h;
      const show =
        this.view.labels &&
        record.group.visible &&
        center.z > -1 &&
        center.z < 1 &&
        x > 12 &&
        x < w - 12 &&
        y > 12 &&
        y < h - 12;
      if (button.hidden === show) {
        button.hidden = !show;
      }
      if (!show) {
        continue;
      }
      y = placement.place(x, y);
      const left = `${x}px`;
      const top = `${Math.min(h - 14, y)}px`;
      const border = this.selection.includes(id) ? 'rgb(85, 185, 238)' : 'rgb(112, 112, 112)';
      if (button.style.left !== left) {
        button.style.left = left;
      }
      if (button.style.top !== top) {
        button.style.top = top;
      }
      if (button.style.borderColor !== border) {
        button.style.borderColor = border;
      }
    }
  }
  private scheduleFrame() {
    if (!this.frame && !this.disposed && !this.contextLost && !document.hidden) {
      this.frame = requestAnimationFrame(this.animate);
    }
  }
  private cancelFrame() {
    if (this.frame) {
      cancelAnimationFrame(this.frame);
    }
    this.frame = 0;
  }
  private invalidate = () => {
    this.dirty = true;
    this.scheduleFrame();
  };
  private animate = () => {
    this.frame = 0;
    if (this.disposed || document.hidden || this.contextLost) {
      return;
    }
    this.controlsPosition.copy(this.camera.position);
    this.controlsTarget.copy(this.controls.target);
    this.controlsQuaternion.copy(this.camera.quaternion);
    const changed = this.controls.update();
    // OrbitControls suppresses sub-threshold change events before damping has
    // finished. Follow the remaining motion to a much smaller tolerance, then
    // stop scheduling frames altogether until an interaction or edit wakes us.
    const settling =
      this.controlsPosition.distanceToSquared(this.camera.position) > 1e-12 ||
      this.controlsTarget.distanceToSquared(this.controls.target) > 1e-12 ||
      8 * (1 - Math.abs(this.controlsQuaternion.dot(this.camera.quaternion))) > 1e-12;
    if (changed || settling) {
      this.dirty = true;
      this.scheduleFrame();
    }
    if (!this.dirty) {
      return;
    }
    this.dirty = false;
    this.updateLabels();
    this.mechanismGuides.update(this.assembly, this.camera, this.host.clientWidth, this.host.clientHeight);
    this.renderer.render(this.stage.scene, this.camera);
    this.onOverlayFrame?.();
  };
  async capture(options: SnapshotOptions = {}): Promise<string> {
    if (!this.project) {
      throw new Error('没有可导出的工程');
    }
    const snapshot = new SnapshotRenderer(this.project);
    let canvas: HTMLCanvasElement | undefined;
    try {
      canvas = await snapshot.render({
        width: this.host.clientWidth,
        height: this.host.clientHeight,
        view: this.view,
        playback: this.playback,
        camera: this.getCamera(),
        fit: false,
        ...options,
      });
      return canvas.toDataURL('image/png');
    } finally {
      if (canvas) {
        canvas.width = canvas.height = 1;
      }
      snapshot.dispose();
    }
  }
  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.cancelFrame();
    this.events.abort();
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.transform.dispose();
    this.stopInputDrag();
    this.stage.scene.remove(this.mechanismGuides.root);
    this.mechanismGuides.dispose();
    if (this.assembly) {
      this.stage.scene.remove(this.assembly.root);
      this.assembly.dispose();
    }
    this.stage.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.labels.remove();
  }
}
