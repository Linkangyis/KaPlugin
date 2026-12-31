import type { MechanicsData } from '../mechanics/model';
export type {
  MechanicsData,
  MechanicsFeature,
  BoardBody,
  BoardShaft,
  LocalAxisFrame,
  GenerationStamp,
  ExternalSpurGear,
  ExternalGearMeshRecord,
  MotionJointRecord,
  FixedMotionJoint,
  RevoluteMotionJoint,
  PrismaticMotionJoint,
  BearingSeat,
  AxialStopPair,
  RevoluteDrive,
  SliderCrankRecord,
  MechanismRecord,
  BoardModuleRecipe,
  GeneratedBoardModule,
  LegacyConnectionWarning,
} from '../mechanics/model';

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export interface PrintFeature {
  type: 'beam' | 'line';
  from: Vec2;
  to: Vec2;
  width: number;
  color?: string;
}
export interface Part {
  id: string;
  name: string;
  code: string;
  outline: Vec2[];
  holes: Vec2[][];
  thickness: number;
  position: Vec3;
  rotation: Vec3;
  moduleId: string | null;
  materialId: string;
  /** Physical production stock; omitted/null uses the project's default manufacturing settings. */
  stockId?: string | null;
  visible: boolean;
  locked: boolean;
  notes: string;
  flipPrint?: boolean;
  printFeatures?: PrintFeature[];
}
export interface Module {
  id: string;
  name: string;
  color: string;
  partIds: string[];
  notes: string;
}
/** Organizational only. A part outside all folders appears at the root. */
export interface LayerFolder {
  id: string;
  name: string;
  parentId: string | null;
  partIds: string[];
}
export interface Joint {
  id: string;
  name: string;
  type: 'tab-slot' | 'cross-lap' | 'glue';
  partA: string;
  partB: string;
  anchorA: Vec3;
  anchorB: Vec3;
  clearance: number;
  notes: string;
  tab?: { width: number; depth: number; direction: Vec2 };
}
export type MaterialType = 'paper' | 'wood' | 'brick' | 'plaster' | 'stone' | 'roof' | 'tile' | 'image';
export interface TextureFilters {
  brightness: number;
  contrast: number;
  saturation: number;
}
/** Surface lighting only; never changes physical thickness, cut geometry or collisions. */
export interface NormalMapSettings {
  source: 'auto' | 'normal' | 'height' | 'off';
  assetId: string | null;
  strength: number;
  convention: 'opengl' | 'directx';
  heightMm: number;
  printEnabled: boolean;
  printStrength: number;
  lightAzimuth: number;
  lightElevation: number;
}
/** One non-repeating picture, seen from the physical outward face. Millimetres relative to face centre. */
export interface TextureLayer {
  id: string;
  name: string;
  assetId: string;
  visible: boolean;
  opacity: number;
  position: Vec2;
  size: Vec2;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
  fit: 'contain' | 'cover' | 'stretch';
}
export interface Material {
  id: string;
  name: string;
  type: MaterialType;
  color: string;
  backColor: string;
  edgeColor: string;
  roughness: number;
  textureAssetId: string | null;
  backTextureAssetId: string | null;
  textureScale: Vec2;
  textureRotation: number;
  textureOffset?: Vec2;
  backTextureScale?: Vec2;
  backTextureOffset?: Vec2;
  backTextureRotation?: number;
  /** Multipliers, 0–3; omitted channels are neutral (1). Each print side is independent. */
  textureFilters?: Partial<TextureFilters>;
  backTextureFilters?: Partial<TextureFilters>;
  /** Preset tile period in mm; omitted preserves legacy base appearance. */
  presetId?: string | null;
  backPresetId?: string | null;
  texturePeriodMm?: Vec2;
  backTexturePeriodMm?: Vec2;
  metalness?: number;
  backRoughness?: number;
  backMetalness?: number;
  /** Ordered bottom to top, maximum 32 per face; IDs are scoped to material and face. */
  textureLayers?: TextureLayer[];
  backTextureLayers?: TextureLayer[];
  /** Independent artwork faces; omitted uses existing built-in scan normals automatically. */
  normalMap?: Partial<NormalMapSettings>;
  backNormalMap?: Partial<NormalMapSettings>;
}
export interface Asset {
  id: string;
  name: string;
  mime: string;
  dataUrl: string;
}
export interface AssemblyStep {
  id: string;
  name: string;
  partIds: string[];
  direction: Vec3;
  distance: number;
  duration: number;
  notes: string;
  cameraId: string | null;
}
export interface CameraPreset {
  id: string;
  name: string;
  position: Vec3;
  target: Vec3;
  projection: 'perspective' | 'orthographic';
  zoom: number;
}
export interface ProjectSettings {
  tutorial?: import('./tutorial-settings').TutorialSettings;
  units: 'mm';
  defaultThickness: number;
  clearance: number;
  gridSize: number;
  snap: boolean;
  background: string;
}
export interface ManufacturingSettings {
  process: 'die-cut' | 'laser';
  sheetWidth: number;
  sheetHeight: number;
  margin: number;
  spacing: number;
  bleed: number;
  kerf: number;
  fitClearance: number;
  minFeature: number;
  minBridge: number;
  printDpi: number;
  duplexFlip: 'long-edge' | 'short-edge';
  registrationMarks: boolean;
  allowRotation: boolean;
  /** Sheet-side identification in waste area only; omitted in older projects. */
  partLabels?: boolean;
  labelFontSizeMm?: number;
  materialName: string;
  materialThickness: number;
}
export interface SheetPlacement {
  partId: string;
  sheet: number;
  x: number;
  y: number;
  rotation: 0 | 90;
}
export interface BoardStock {
  id: string;
  name: string;
  manufacturing: ManufacturingSettings;
}
export interface CutLayout {
  placements: SheetPlacement[];
  sheetCount: number;
  sourceRevision: number;
  /** One stock per physical sheet; legacy layouts without this array contain default stock only. */
  sheetStockIds?: Array<string | null>;
}
export interface PhysicsSettings {
  durationSec: number;
  displacementThresholdMm: number;
  dropThresholdMm: number;
  rotationThresholdDeg: number;
  groundYmm: number;
  friction: number;
  densityKgM3: number;
  mechanismLoadMode?: 'duration' | 'full-cycle';
  mechanismDurationSec?: number;
}
export interface Project {
  schemaVersion: 1;
  id: string;
  name: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  settings: ProjectSettings;
  parts: Part[];
  modules: Module[];
  joints: Joint[];
  folders?: LayerFolder[];
  projections?: import('../projection/types').ProjectionLink[];
  materials: Material[];
  assets: Asset[];
  steps: AssemblyStep[];
  cameras: CameraPreset[];
  manufacturing?: ManufacturingSettings;
  layout?: CutLayout;
  stocks?: BoardStock[];
  physics?: PhysicsSettings;
  /** Omission preserves legacy projects; runtime motion never writes into this data. */
  mechanics?: MechanicsData;
  extensions?: {
    requiredChecks?: string[];
    recipes?: {
      id: string;
      provider: string;
      version: string;
      command: string;
      parameters: Record<string, unknown>;
      partIds: string[];
      fingerprint: string;
    }[];
  };
}
export interface ViewState {
  mode: '3d' | '2d' | 'split';
  tool: 'select' | 'translate' | 'rotate' | 'scale';
  space: 'world' | 'local';
  materialMode: 'printed' | 'paper' | 'modules';
  explosion: number;
  labels: boolean;
  grid: boolean;
  cameraId: string | null;
  autoSelect?: boolean;
  showTransform?: boolean;
  mechanismGuides?: boolean;
}
export interface PlaybackState {
  playing: boolean;
  time: number;
  stepId: string | null;
}
export interface WorkspaceState {
  projects: Project[];
  activeProjectId: string | null;
  selection: string[];
  view: ViewState;
  playback: PlaybackState;
}
export interface ToolPolicy {
  route: string;
  batchable: boolean;
  stageable: boolean;
  acceptsAlias: boolean;
  outputRefs: readonly string[];
  revision: 'required' | 'optional' | 'unsupported';
  lastOnly: boolean;
  immediate: boolean;
}
export interface ToolDefinition {
  _meta?: { 'kaplugin/editor': ToolPolicy };
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}
export interface Diagnostic {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  partId?: string;
  relatedPartId?: string;
  jointId?: string;
  moduleId?: string;
  stepId?: string;
  field?: string;
  mechanismId?: string;
  bodyId?: string;
  shaftId?: string;
  gearId?: string;
  motionJointId?: string;
  driveId?: string;
  generatedModuleId?: string;
  timeSec?: number;
}
export class EditorError extends Error {
  constructor(
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'EditorError';
  }
}
