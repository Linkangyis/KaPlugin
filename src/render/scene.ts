import * as THREE from 'three';
import type { Material, Part, Project, ViewState, PlaybackState, CameraPreset, Vec3 } from '../core/types';
import {
  bounds2,
  makePartGeometry,
  partQuaternion,
  samplePartPose,
  flatLayout,
  poseContext,
  type PartPose,
} from './geometry';
import { disposeFaceTextureBundle, textureBundleFor, type FaceTextureBundle } from './textures';
import { TextureSourceCache } from './texture-source-cache';
import { compositionSourceKey, needsMaterialComposition } from './material-compositor';
import { scheduleTextureWork } from './texture-work';
import { readNormalMap } from '../core/normal-maps';
import { normalSourceKey } from './normal-map-renderer';

export const DEFAULT_VIEW: ViewState = {
  mode: '3d',
  tool: 'select',
  space: 'world',
  materialMode: 'printed',
  explosion: 0,
  labels: true,
  grid: true,
  cameraId: null,
};
export const DEFAULT_PLAYBACK: PlaybackState = { playing: false, time: 0, stepId: null };
export interface RenderPart {
  part: Part;
  group: THREE.Group;
  mesh: THREE.Mesh;
  materials: THREE.MeshStandardMaterial[];
  lines: THREE.LineSegments;
  textures: (THREE.Texture | null)[];
  surfaceTextures: FaceTextureBundle[];
}
interface RenderPartState {
  geometry: string;
  textureKeys: string[];
  textureData: (string | undefined)[];
  textureVersions: number[];
  pending: Promise<void>[];
  errors: (string | null)[];
}
const fallback: Material = {
  id: 'fallback',
  name: '原纸',
  type: 'paper',
  color: '#cfb995',
  backColor: '#c2aa84',
  edgeColor: '#a78b60',
  roughness: 0.95,
  textureAssetId: null,
  backTextureAssetId: null,
  textureScale: [1, 1],
  textureRotation: 0,
};

export class RenderAssembly {
  readonly root = new THREE.Group();
  readonly parts = new Map<string, RenderPart>();
  private settled: Promise<void> = Promise.resolve();
  private records = new Map<RenderPart, RenderPartState>();
  private textureSources = new TextureSourceCache();
  get ready(): Promise<void> {
    return this.settled;
  }
  get errors(): string[] {
    return [...this.parts.values()].flatMap((record) =>
      (this.records.get(record)?.errors || [])
        .filter((error): error is string => error !== null)
        .map((error) => `${record.part.code || record.part.id}: ${error}`),
    );
  }
  private disposed = false;
  private view: ViewState = { ...DEFAULT_VIEW };
  private playback: PlaybackState = { ...DEFAULT_PLAYBACK };
  private mechanismPoses: ReadonlyMap<
    string,
    PartPose & { quaternion?: [number, number, number, number] }
  > | null = null;
  private selected = new Set<string>();
  constructor(
    public project: Project,
    readonly edges = true,
    private readonly onAppearanceChange?: () => void,
  ) {
    this.updateProject(project);
  }
  /** Reconcile the derived scene by stable ID; movement and metadata never rebuild a mesh. */
  updateProject(project: Project) {
    if (this.disposed) {
      throw new Error('三维场景已关闭');
    }
    if (this.project.id !== project.id || this.project.revision !== project.revision) {
      this.mechanismPoses = null;
    }
    this.project = project;
    this.root.name = project.name;
    this.root.userData = { projectId: project.id, units: 'mm' };
    const wanted = new Set(project.parts.map((part) => part.id));
    const sources = new Map(project.materials.map((material) => [material.id, material]));
    const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
    const materialKeys = new Map(
      project.materials.map((material) => [material.id, JSON.stringify(material)]),
    );
    for (const [id, record] of this.parts) {
      if (!wanted.has(id)) {
        this.disposePart(record);
        this.parts.delete(id);
      }
    }
    for (const part of project.parts) {
      const source = sources.get(part.materialId) || fallback;
      const geometryKey = JSON.stringify([part.outline, part.holes, part.thickness, !!part.flipPrint]);
      let record = this.parts.get(part.id);
      if (!record) {
        const materials = [source.color, source.backColor, source.edgeColor].map(
          (color) =>
            new THREE.MeshStandardMaterial({
              color,
              roughness: source.roughness,
              metalness: 0,
              side: THREE.FrontSide,
            }),
        );
        const geometry = makePartGeometry(part);
        const mesh = new THREE.Mesh(geometry, materials);
        mesh.name = part.code || part.name;
        mesh.userData = { partId: part.id };
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const lines = new THREE.LineSegments(
          new THREE.EdgesGeometry(geometry, 35),
          new THREE.LineBasicMaterial({ color: '#604e37', transparent: true, opacity: 0.22 }),
        );
        lines.visible = this.edges;
        lines.userData = { partId: part.id };
        lines.name = '切边';
        const group = new THREE.Group();
        group.name = part.name;
        group.userData = { partId: part.id, code: part.code, moduleId: part.moduleId };
        group.add(mesh, lines);
        this.root.add(group);
        record = {
          part,
          group,
          mesh,
          materials,
          lines,
          textures: [null, null],
          surfaceTextures: [
            { map: null, normalMap: null, roughnessMap: null },
            { map: null, normalMap: null, roughnessMap: null },
          ],
        } as RenderPart;
        this.parts.set(part.id, record);
        this.records.set(record, {
          geometry: geometryKey,
          textureKeys: [],
          textureData: [],
          textureVersions: [0, 0],
          pending: [],
          errors: [null, null],
        });
      }
      const state = this.records.get(record)!;
      if (state.geometry !== geometryKey) {
        const geometry = makePartGeometry(part);
        const edges = new THREE.EdgesGeometry(geometry, 35);
        record.mesh.geometry.dispose();
        record.lines.geometry.dispose();
        record.mesh.geometry = geometry;
        record.lines.geometry = edges;
        state.geometry = geometryKey;
      }
      record.part = part;
      record.mesh.name = part.code || part.name;
      record.group.name = part.name;
      Object.assign(record.group.userData, { partId: part.id, code: part.code, moduleId: part.moduleId });
      for (const [index, back] of [
        [0, false],
        [1, true],
      ] as const) {
        const assetId = back ? source.backTextureAssetId : source.textureAssetId;
        // Include material data (also image filters) while keeping pose/notes out of the key.
        // Compare embedded image strings directly rather than re-serializing megabytes per part.
        const sourceKey = materialKeys.get(source.id) || JSON.stringify(source);
        const dataUrl = assetId ? assets.get(assetId)?.dataUrl : undefined;
        const textureKey =
          (needsMaterialComposition(source, back)
            ? compositionSourceKey(part, source, project, back)
            : assetId
              ? JSON.stringify(['image', assetId, sourceKey])
              : back
                ? JSON.stringify(['back', sourceKey])
                : JSON.stringify(['procedural', part.id, bounds2(part), part.printFeatures, sourceKey])) +
          normalSourceKey(part, source, project, back);
        if (state.textureKeys[index] === textureKey && state.textureData[index] === dataUrl) {
          continue;
        }
        state.textureKeys[index] = textureKey;
        state.textureData[index] = dataUrl;
        state.errors[index] = null;
        const version = ++state.textureVersions[index];
        const current = record;
        const old = current.surfaceTextures[index];
        current.textures[index] = null;
        current.surfaceTextures[index] = { map: null, normalMap: null, roughnessMap: null };
        this.paint(current);
        disposeFaceTextureBundle(old);
        const currentRequest = () =>
          !this.disposed && this.parts.get(part.id) === current && state.textureVersions[index] === version;
        state.pending[index] = scheduleTextureWork(
          () => textureBundleFor(part, source, project, back, this.textureSources),
          currentRequest,
        )
          .then((bundle) => {
            if (!bundle) {
              return;
            }
            // A newer edit, deletion or disposed viewport must never receive this stale decode.
            if (
              this.disposed ||
              this.parts.get(part.id) !== current ||
              state.textureVersions[index] !== version
            ) {
              disposeFaceTextureBundle(bundle);
              return;
            }
            current.textures[index] = bundle.map;
            current.surfaceTextures[index] = bundle;
            this.paint(current);
            this.onAppearanceChange?.();
          })
          .catch((error) => {
            if (
              !this.disposed &&
              this.parts.get(part.id) === current &&
              state.textureVersions[index] === version
            ) {
              state.errors[index] = String(error.message || error);
            }
          });
      }
    }
    this.update(this.view, this.playback);
    this.settled = Promise.all([...this.records.values()].flatMap((state) => state.pending)).then(() => {});
  }
  private disposePart(record: RenderPart) {
    this.records.delete(record);
    this.root.remove(record.group);
    // Hidden display modes still own their textures. Clear maps to dispose each resource once.
    for (const bundle of record.surfaceTextures) {
      disposeFaceTextureBundle(bundle);
    }
    record.textures = [null, null];
    record.surfaceTextures = [];
    for (const material of record.materials) {
      material.map = material.normalMap = material.roughnessMap = null;
    }
    disposeObject(record.group);
    record.group.clear();
  }
  private paint(record: RenderPart) {
    const source = this.project.materials.find((m) => m.id === record.part.materialId) || fallback;
    const module = this.project.modules.find((m) => m.id === record.part.moduleId);
    const dim = record.group.userData.dimmed === true;
    const receiving = record.group.userData.tutorialContext === true;
    const selected = this.selected.has(record.part.id);
    const mode = this.view.materialMode;
    record.materials.forEach((material, i) => {
      const surface =
        mode === 'printed' && i < 2 && !dim && !receiving ? record.surfaceTextures[i] : undefined;
      const map = surface?.map || null;
      if (material.map !== map) {
        material.map = map;
        material.needsUpdate = true;
      }
      const normalMap = surface?.normalMap || null;
      const roughnessMap = surface?.roughnessMap || null;
      if (material.normalMap !== normalMap || material.roughnessMap !== roughnessMap) {
        material.normalMap = normalMap;
        material.roughnessMap = roughnessMap;
        material.needsUpdate = true;
      }
      material.normalScale.setScalar(i < 2 ? readNormalMap(source, i === 1).strength : 1);
      const base =
        mode === 'paper'
          ? ['#e8e4db', '#d7d0c2', '#bcb09b'][i]
          : mode === 'modules'
            ? module?.color || '#a0a6ae'
            : i === 0
              ? source.color
              : i === 1
                ? source.backColor
                : source.edgeColor;
      material.color.set(map ? '#ffffff' : base);
      material.roughness = i === 1 ? (source.backRoughness ?? source.roughness) : source.roughness;
      material.metalness =
        i === 2 ? 0 : i === 1 ? (source.backMetalness ?? source.metalness ?? 0) : (source.metalness ?? 0);
      if (dim) {
        material.color.set('#c8cbc5');
      }
      if (receiving) {
        material.color.set('#b3c0c7');
      }
      material.transparent = dim;
      material.opacity = dim ? 0.28 : 1;
      material.depthWrite = !dim;
      material.emissive.set(selected ? '#368cb9' : '#000000');
      material.emissiveIntensity = selected ? 0.22 : 0;
    });
    const lineMaterial = record.lines.material as THREE.LineBasicMaterial;
    lineMaterial.color.set(selected ? '#56c5ff' : receiving ? '#64818e' : '#604e37');
    lineMaterial.opacity = selected ? 0.95 : receiving ? 0.7 : dim ? 0.1 : 0.22;
  }
  update(view: ViewState, playback: PlaybackState) {
    this.view = { ...view };
    this.playback = { ...playback };
    const flat = view.mode === '2d' ? flatLayout(this.project) : null;
    const context = poseContext(this.project, playback);
    for (const record of this.parts.values()) {
      const mechanismPose = this.mechanismPoses?.get(record.part.id);
      const pose =
        mechanismPose ?? samplePartPose(this.project, record.part, playback, view.explosion, context);
      record.group.position.fromArray(flat?.get(record.part.id) || pose.position);
      if (flat) {
        record.group.quaternion.identity();
      } else if (mechanismPose?.quaternion) {
        record.group.quaternion.fromArray(mechanismPose.quaternion);
      } else {
        record.group.quaternion.copy(partQuaternion({ rotation: pose.rotation }));
      }
      record.group.scale.set(1, 1, 1);
      record.group.visible = flat ? record.part.visible : pose.visible;
      record.group.userData.dimmed = flat ? false : pose.dimmed;
      record.group.userData.active = pose.active;
      record.group.userData.tutorialContext = false;
      record.mesh.castShadow = true;
      this.paint(record);
    }
    this.root.updateMatrixWorld(true);
  }
  /** Runtime transforms use the existing Part groups; no geometry/material/history rebuild. */
  setMechanismPoses(
    poses: ReadonlyMap<string, PartPose & { quaternion?: [number, number, number, number] }> | null,
  ) {
    if (this.disposed) {
      throw new Error('三维场景已关闭');
    }
    const previous = this.mechanismPoses;
    this.mechanismPoses = poses;
    if (!poses || (previous && [...previous.keys()].some((id) => !poses.has(id)))) {
      this.update(this.view, this.playback);
      return;
    }
    if (this.view.mode === '2d') {
      return;
    } // Manufacturing layout never takes runtime poses.
    for (const [id, pose] of poses) {
      const record = this.parts.get(id);
      if (!record) {
        continue;
      }
      record.group.position.fromArray(pose.position);
      if (pose.quaternion) {
        record.group.quaternion.fromArray(pose.quaternion);
      } else {
        record.group.quaternion.copy(partQuaternion({ rotation: pose.rotation }));
      }
      record.group.scale.set(1, 1, 1);
      record.group.visible = pose.visible;
      const repaint =
        record.group.userData.dimmed !== pose.dimmed ||
        record.group.userData.active !== pose.active ||
        record.group.userData.tutorialContext;
      record.group.userData.dimmed = pose.dimmed;
      record.group.userData.active = pose.active;
      record.group.userData.tutorialContext = false;
      record.mesh.castShadow = true;
      if (repaint) {
        this.paint(record);
      }
    }
    this.root.updateMatrixWorld(true);
  }
  illustrate(activeIds: string[], contextIds: string[], offsets: Record<string, Vec3>) {
    const active = new Set(activeIds);
    const receivers = new Set(contextIds);
    for (const [id, record] of this.parts) {
      const current = active.has(id);
      const receiver = !current && receivers.has(id);
      const offset = current ? offsets[id] || [0, 0, 0] : [0, 0, 0];
      record.group.visible = current || receiver;
      record.group.position.set(...record.part.position).add(new THREE.Vector3(...offset));
      record.group.quaternion.copy(partQuaternion(record.part));
      record.group.userData.active = current;
      record.group.userData.dimmed = false;
      record.group.userData.tutorialContext = receiver;
      record.mesh.castShadow = !receiver;
      this.paint(record);
    }
    this.root.updateMatrixWorld(true);
  }
  select(ids: string[]) {
    this.selected = new Set(ids);
    for (const record of this.parts.values()) {
      this.paint(record);
    }
  }
  bounds(ids?: string[]): THREE.Box3 {
    const box = new THREE.Box3();
    const wanted = ids?.length ? new Set(ids) : null;
    this.root.updateMatrixWorld(true);
    for (const [id, record] of this.parts) {
      if (record.group.visible && (!wanted || wanted.has(id))) {
        box.expandByObject(record.mesh);
      }
    }
    if (box.isEmpty()) {
      box.set(new THREE.Vector3(-50, -50, -50), new THREE.Vector3(50, 50, 50));
    }
    return box;
  }
  centerOf(id: string) {
    const record = this.parts.get(id);
    if (!record) {
      return null;
    }
    const b = bounds2(record.part);
    return new THREE.Vector3(b.x + b.width / 2, b.y + b.height / 2, 0).applyMatrix4(record.group.matrixWorld);
  }
  dispose() {
    this.mechanismPoses = null;
    this.disposed = true;
    for (const record of this.parts.values()) {
      this.disposePart(record);
    }
    this.textureSources.dispose();
    this.root.clear();
    this.parts.clear();
    this.records.clear();
  }
}

export function disposeObject(object: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  object.traverse((node) => {
    const renderable = node as THREE.Mesh;
    if (renderable.geometry) {
      geometries.add(renderable.geometry);
    }
    if (renderable.material) {
      for (const material of Array.isArray(renderable.material)
        ? renderable.material
        : [renderable.material]) {
        materials.add(material);
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) {
            textures.add(value);
          }
        }
      }
    }
  });
  textures.forEach((texture) => texture.dispose());
  materials.forEach((material) => material.dispose());
  geometries.forEach((geometry) => geometry.dispose());
}
export interface Stage {
  scene: THREE.Scene;
  grid: THREE.GridHelper;
  floor: THREE.Mesh;
  light: THREE.DirectionalLight;
  updateBounds: (box: THREE.Box3, gridSize: number) => void;
  dispose: () => void;
}
export function createStage(background = '#202020'): Stage {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);
  scene.add(new THREE.HemisphereLight('#fff8ef', '#727983', 2.1));
  const light = new THREE.DirectionalLight('#fff3dd', 3);
  light.position.set(300, 500, 400);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  light.shadow.bias = -0.0002;
  light.shadow.normalBias = 0.25;
  scene.add(light, light.target);
  const fill = new THREE.DirectionalLight('#dce8ff', 1.4);
  fill.position.set(-250, 250, -300);
  scene.add(fill);
  const grid = new THREE.GridHelper(1000, 50, '#656565', '#444444');
  (grid.material as THREE.Material).transparent = true;
  (grid.material as THREE.Material).opacity = 0.45;
  scene.add(grid);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.18 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  return {
    scene,
    grid,
    floor,
    light,
    updateBounds(box, gridSize) {
      const center = box.getCenter(new THREE.Vector3());
      const span = Math.max(50, box.getSize(new THREE.Vector3()).length());
      const extent = span * 1.2;
      grid.position.set(center.x, box.min.y - 0.2, center.z);
      floor.position.set(center.x, box.min.y - 0.4, center.z);
      floor.scale.set(extent * 3, extent * 3, 1);
      const replacement = new THREE.GridHelper(
        extent * 2,
        Math.max(2, Math.min(200, Math.ceil((extent * 2) / Math.max(1, gridSize)))),
        '#626262',
        '#434343',
      );
      grid.geometry.dispose();
      grid.geometry = replacement.geometry;
      (replacement.material as THREE.Material).dispose();
      light.position.copy(center).add(new THREE.Vector3(0.65, 1.2, 0.85).multiplyScalar(extent));
      light.target.position.copy(center);
      Object.assign(light.shadow.camera, {
        left: -extent,
        right: extent,
        top: extent,
        bottom: -extent,
        near: 0.1,
        far: extent * 5,
      });
      light.shadow.camera.updateProjectionMatrix();
      fill.position.copy(center).add(new THREE.Vector3(-1, 0.8, -0.8).multiplyScalar(extent));
    },
    dispose() {
      disposeObject(scene);
      light.shadow.map?.dispose();
      light.shadow.mapPass?.dispose();
      scene.clear();
    },
  };
}
export type RenderCamera = THREE.PerspectiveCamera | THREE.OrthographicCamera;
export function createCamera(preset?: CameraPreset, aspect = 1): RenderCamera {
  const camera =
    preset?.projection === 'perspective'
      ? new THREE.PerspectiveCamera(38, aspect, 0.1, 100000)
      : new THREE.OrthographicCamera(-200 * aspect, 200 * aspect, 200, -200, 0.1, 100000);
  camera.position.fromArray(preset?.position || [400, 300, 500]);
  camera.zoom = preset?.zoom || 1;
  camera.lookAt(new THREE.Vector3(...(preset?.target || [0, 0, 0])));
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}
export function fitCamera(
  camera: RenderCamera,
  box: THREE.Box3,
  target: THREE.Vector3,
  aspect: number,
  padding = 1.18,
) {
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const span = Math.max(1, size.length());
  const direction = camera.position.clone().sub(target);
  if (direction.lengthSq() < 0.001) {
    direction.set(1, 0.7, 1.2);
  }
  direction.normalize();
  camera.zoom = 1;
  camera.position.copy(center).addScaledVector(direction, span * 2);
  camera.lookAt(center);
  camera.updateMatrixWorld(true);
  const corners: THREE.Vector3[] = [];
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) {
        corners.push(new THREE.Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse));
      }
    }
  }
  if (camera instanceof THREE.OrthographicCamera) {
    const halfX = Math.max(...corners.map((p) => Math.abs(p.x)));
    const halfY = Math.max(...corners.map((p) => Math.abs(p.y)));
    const half = Math.max(1, halfY, halfX / aspect) * padding;
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.top = half;
    camera.bottom = -half;
  } else {
    camera.aspect = aspect;
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const required = Math.max(
      ...corners.map(
        (p) => Math.max(Math.abs(p.y) / tan, Math.abs(p.x) / (tan * aspect)) * padding + p.z + span * 2,
      ),
    );
    camera.position.copy(center).addScaledVector(direction, Math.max(required, span));
  }
  camera.near = Math.max(0.01, span / 10000);
  camera.far = Math.max(1000, span * 20);
  camera.updateProjectionMatrix();
  target.copy(center);
  camera.lookAt(center);
  camera.updateMatrixWorld(true);
}
