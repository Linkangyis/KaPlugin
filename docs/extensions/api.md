# Extension API 1.4.0 参考

[快速入门](../../sdk/README.md) · [开发指南](README.md) · [清单结构](../../sdk/extension.schema.json) · [类型文件](../../sdk/index.d.ts)

[清单贡献点](#清单贡献点) · [挂载位置](#挂载位置) · [权限](#权限) · [事件](#事件) · [TypeScript 定义](#typescript-定义)

本页由 npm run ext:docs 生成。清单列出可用能力，入口函数在 activate(ctx) 中绑定处理程序。

| 要接入的功能 | 接口与示例 |
| --- | --- |
| 操作画布、时间轴、窗口和状态 | [注册和注销 Hook](hooks.md) · [板件几何](projection.md) |
| 输出说明书或生产文件 | [纸张及图解](tutorial-templates.md) · [印刷和 MCP](production.md) |
| 调用程序、显示进度和保存文件 | [原生工具](native-tools.md) · [签名和分发](distribution.md) |

## 清单贡献点

- `commands`
- `menus`
- `keybindings`
- `views`
- `configuration`
- `canvas2D`
- `viewport3D`
- `materials`
- `templates`
- `mechanisms`
- `stocks`
- `layout`
- `validators`
- `importers`
- `exporters`
- `productionPackage`
- `printOutputs`
- `tutorialTemplates`
- `tutorial`
- `timeline`
- `mcp`
- `projectionProviders`
- `nativeTools`

## 挂载位置

- `menubar.file`
- `menubar.edit`
- `menubar.parts`
- `menubar.modules`
- `menubar.mechanics`
- `menubar.resources`
- `menubar.view`
- `menubar.production`
- `menubar.export`
- `menubar.extensions`
- `menubar.help`
- `context.viewport3d`
- `context.canvas2d`
- `context.parts`
- `context.folder`
- `context.module`
- `context.resources`
- `context.project`
- `context.timeline`
- `context.properties`
- `context.mechanics`
- `context.production`
- `context.texture`
- `toolbar.top`
- `toolbar.left`
- `toolbar.viewport`
- `statusBar`
- `timeline`
- `left`
- `right`
- `bottom`
- `tab`
- `dialog`
- `projection.toolbar`
- `projection.source`
- `projection.target`
- `projection.results`
- `projection.footer`
- `context.projection`

## 权限

- `project.read`
- `project.write`
- `selection.write`
- `ui.contribute`
- `ui.webview`
- `canvas.draw`
- `storage`
- `mcp`
- `production.inspect`
- `production.write`
- `print.pixels`
- `files.import`
- `files.export`
- `native.run`

## 事件

- `onDidChangeTutorialTemplate`
- `onWillRenderTutorial`
- `onDidRenderTutorial`
- `onDidRenderTutorialPage`
- `onDidFailTutorial`
- `onWillPrint`
- `onDidPrint`
- `onDidFailPrint`
- `onWillPrintSide`
- `onDidPrintSide`
- `onWillPrintSheet`
- `onDidPrintSheet`
- `onDidRenderPrintTile`
- `onDidConvertPrintTile`
- `onDidWriteProductionFile`
- `onWillPackageProduction`
- `onDidPackageProduction`
- `onDidChangePrintProfile`
- `onDidPointer2D`
- `onDidPointer3D`
- `onDidWheel2D`
- `onDidWheel3D`
- `onDidChangeCamera`
- `onDidChangeDieView`
- `onDidChangeDieDraft`
- `onDidStartVertexDrag`
- `onDidDragVertex`
- `onDidEndVertexDrag`
- `onDidChangeTimelineMode`
- `onDidStartScrub`
- `onDidScrub`
- `onDidEndScrub`
- `onDidChangePlayback`
- `onDidChangeAssemblyStep`
- `onDidChangeMechanismTime`
- `onDidClickTimelineMarker`
- `onDidChangePanel`
- `onDidOpenDialog`
- `onDidCloseDialog`
- `onDidFailCommand`
- `onWillCommit`
- `onDidChangeHistory`
- `onDidChangeParts`
- `onDidChangeContours`
- `onDidChangeFolders`
- `onDidChangeModules`
- `onDidChangeMaterials`
- `onDidChangeTextures`
- `onDidChangeAssets`
- `onDidChangeJoints`
- `onDidChangeSteps`
- `onDidChangeCameras`
- `onDidChangeStocks`
- `onDidChangeLayout`
- `onDidChangeProductionSettings`
- `onDidChangePhysicsSettings`
- `onDidChangeMechanismData`
- `onDidChangeProjectSettings`
- `onDidChangeWorkspace`
- `onDidChangeToolMode`
- `onDidChangeOutputProgress`
- `onDidStart`
- `onWillCommand`
- `onDidCommand`
- `onWillOpenProject`
- `onDidOpenProject`
- `onWillSaveProject`
- `onDidSaveProject`
- `onWillCloseProject`
- `onDidCloseProject`
- `onDidSwitchProject`
- `onDidChangeProject`
- `onDidChangeSelection`
- `onDidChangeView`
- `onDidChangeTime`
- `onDidChangeMechanism`
- `onWillPhysics`
- `onDidPhysics`
- `onWillPreflight`
- `onDidPreflight`
- `onWillExport`
- `onDidExport`
- `onDidChangeConfiguration`
- `onDidChangeExtensions`
- `onDidChangeTool`
- `onDidReceiveMessage`
- `onDidOpenProjection`
- `onDidCloseProjection`
- `onDidPickProjectionPart`
- `onDidPickProjectionRoot`
- `onDidChangeProjectionPose`
- `onDidChangeProjectionSection`
- `onDidChangeProjectionSelection`
- `onDidChangeProjectionLinks`
- `onDidFailProjection`
- `onWillDetectTabs`
- `onDidDetectTabs`
- `onWillPreviewProjection`
- `onDidPreviewProjection`
- `onWillApplyProjection`
- `onDidApplyProjection`
- `onWillUpdateProjection`
- `onDidUpdateProjection`
- `onWillDetachProjection`
- `onDidDetachProjection`
- `onWillCheckProjection`
- `onDidCheckProjection`

## TypeScript 定义

```typescript
export interface Board {
  id: string;
  name: string;
  code: string;
  outline: number[][];
  holes: number[][][];
  position: number[];
  rotation: number[];
  thickness: number;
  locked: boolean;
  moduleId: string | null;
  stockId?: string | null;
  materialId: string;
  visible: boolean;
}
export interface Project {
  id: string;
  name: string;
  revision: number;
  parts: Board[];
  assets: { id: string; name: string; mime: string }[];
  modules: object[];
  joints: object[];
  materials: object[];
  settings: { tutorial?: TutorialSettings; [key: string]: unknown };
  manufacturing?: object;
  physics?: object;
  mechanics?: object;
  steps: object[];
  cameras: object[];
  layout?: object;
  extensions?: object;
  stocks?: object[];
  projections?: Array<{
    id: string;
    partA: string;
    partB: string;
    roots: TabRoot[];
    cuts: XY[][];
    jointIds: string[];
  }>;
}
export type MaybePromise<T> = T | Promise<T>;
export type Callback = (event: any) => MaybePromise<unknown>;
/** Entries in extension.json → contributes.menus. Installed and removed with the extension. */
export interface MenuContribution<Command extends string = string> {
  location:
    | `menubar.${'file' | 'edit' | 'parts' | 'modules' | 'mechanics' | 'resources' | 'view' | 'production' | 'export' | 'extensions' | 'help'}`
    | `context.${'viewport3d' | 'canvas2d' | 'parts' | 'folder' | 'module' | 'resources' | 'project' | 'timeline' | 'properties' | 'mechanics' | 'production' | 'texture' | 'projection'}`
    | `toolbar.${'top' | 'left' | 'viewport'}`
    | `projection.${'toolbar' | 'source' | 'target' | 'results' | 'footer'}`
    | 'timeline'
    | 'statusBar';
  /** A command declared in this extension's contributes.commands. */
  command: Command;
  /** Parent titles in order, excluding the top-level menu and command. At most eight. */
  submenu?: readonly string[];
  title?: string;
  id?: string;
  group?: string;
  order?: number;
  before?: string;
  after?: string;
  when?: string;
  enablement?: string;
  checked?: string;
  icon?: string;
  shortcut?: string;
}
/** Declared in extension.json → contributes.importers. The id is a suffix without a dot. */
export interface ImporterContribution<Command extends string = string> {
  id: string;
  title?: string;
  command: Command;
}
/** UTF-8 file passed to the command selected by the active importer. */
export interface ImporterInput {
  name: string;
  text: string;
}
export interface Disposable {
  dispose(): void;
}
export interface BoardOptions {
  name?: string;
  code?: string;
  materialId?: string;
  stockId?: string;
  position?: number[];
  rotation?: number[];
  thickness?: number;
}
export type XY = [number, number];
export type XYZ = [number, number, number];
export type TabRoot = [XY, XY];
export interface TabFeature {
  id: string;
  center: XY;
  root: TabRoot;
  outline: XY[];
  holes: XY[][];
  direction: XY;
  width: number;
  depth: number;
  thickness: number;
  boardSpan: number;
  edgeDistances: XY;
  pitch?: number;
  gap?: number;
}
export interface TabEdge {
  label: string;
  direction: XY;
  tabIds: string[];
}
export interface StraightEdge {
  index: number;
  start: XY;
  end: XY;
  center: XY;
  length: number;
  along: XY;
  normal: XY;
  label: string;
}
export interface NewTab {
  edgeIndex: number;
  offset?: number;
  width: number;
  depth: number;
  count?: number;
  pitch?: number;
  name?: string;
}
export interface ProjectionOptions {
  newTab?: NewTab;
  partA?: string;
  partB?: string;
  projectionId?: string;
  roots?: TabRoot[];
  tabIds?: string[];
  placement?: {
    point: XY;
    face?: 'front' | 'back';
    inclination?: number;
    rotation?: number;
    reverse?: boolean;
  };
  clearance?: number;
  stockFit?: boolean;
  edge?: boolean;
  relief?: boolean;
  useCurrent?: boolean;
}
export interface ProjectionWrite extends ProjectionOptions {
  moveSource?: boolean;
  connect?: boolean;
  linked?: boolean;
  referenceOnly?: boolean;
}
export interface ProjectionPreview {
  sourceAfter?: { outline: XY[]; holes: XY[][] };
  partA: string;
  partB: string;
  features: TabFeature[];
  selectedTabIds: string[];
  placed: boolean;
  fits: boolean;
  cuttable: boolean;
  clearance: number;
  pose: { position: XYZ; rotation: XYZ };
  relative: { position: XYZ; rotation: XYZ };
  offset: XYZ;
  distance: number;
  slots: {
    feature: TabFeature;
    entry: XY[][];
    middle: XY[][];
    exit: XY[][];
    envelope: XY[][];
    sweep: XY[][];
    slice: XY[][];
    cuts: XY[][];
    angle: number;
    through: boolean;
    face: 'front' | 'back';
    insertion: XYZ;
    anchorA: XYZ;
    anchorB: XYZ;
  }[];
  problems: { message: string; code: string; level: 'cut' | 'fit' | 'warning'; tabId?: string }[];
  before: { outline: XY[]; holes: XY[][] };
  after: { outline: XY[]; holes: XY[][] };
  oldCuts: XY[][];
}
export interface ProjectionSummary {
  id: string;
  partA: string;
  partB: string;
  state: string;
  cuts: number;
  clearance: number;
  jointIds: string[];
  referenceOnly: boolean;
  fits?: boolean;
  problem?: string;
}
export interface ProjectionList {
  items: ProjectionSummary[];
  count: number;
}
export interface ProjectionContext {
  detect(args: { partA: string; roots?: TabRoot[] }): {
    partA: string;
    features: TabFeature[];
    edges: TabEdge[];
    straightEdges: StraightEdge[];
  };
  preview(args: ProjectionOptions & { section?: number }): ProjectionPreview;
  check(args?: ProjectionOptions): ProjectionList | ProjectionPreview;
  list(args?: Pick<ProjectionOptions, 'partA' | 'partB' | 'projectionId'>): ProjectionList;
  open(args?: ProjectionOptions): void;
}
export interface Edit {
  projection: {
    apply(args: ProjectionWrite & { partA: string; partB: string }): void;
    update(args: Omit<ProjectionWrite, 'newTab'> & { projectionId: string }): void;
    detach(args: { projectionId: string }): void;
  };
  run(command: string, args: object, alias?: string): void;
  parts: {
    createRectangle(data: BoardOptions & { width: number; height: number }, alias?: string): void;
    createCircle(data: BoardOptions & { radius: number; segments?: number }, alias?: string): void;
    createPolygon(data: BoardOptions & { outline: number[][]; holes?: number[][][] }, alias?: string): void;
    update(data: { partId: string; changes: object }): void;
    delete(data: { partId: string }): void;
  };
  modules: Entity;
  folders: Entity;
  materials: Entity;
  joints: Entity;
  steps: Entity;
  stocks: Entity;
}
export type Entity = Record<string, (args: object, alias?: string) => void>;
export type Hook =
  | 'onDidChangeTutorialTemplate'
  | 'onWillRenderTutorial'
  | 'onDidRenderTutorial'
  | 'onDidFailTutorial'
  | 'onDidRenderTutorialPage'
  | 'onWillPrint'
  | 'onDidPrint'
  | 'onDidFailPrint'
  | 'onWillPrintSide'
  | 'onDidPrintSide'
  | 'onWillPrintSheet'
  | 'onDidPrintSheet'
  | 'onDidRenderPrintTile'
  | 'onDidConvertPrintTile'
  | 'onDidWriteProductionFile'
  | 'onWillPackageProduction'
  | 'onDidPackageProduction'
  | 'onDidChangePrintProfile'
  | 'onDidPointer2D'
  | 'onDidPointer3D'
  | 'onDidWheel2D'
  | 'onDidWheel3D'
  | 'onDidChangeCamera'
  | 'onDidChangeDieView'
  | 'onDidChangeDieDraft'
  | 'onDidStartVertexDrag'
  | 'onDidDragVertex'
  | 'onDidEndVertexDrag'
  | 'onDidChangeTimelineMode'
  | 'onDidStartScrub'
  | 'onDidScrub'
  | 'onDidEndScrub'
  | 'onDidChangePlayback'
  | 'onDidChangeAssemblyStep'
  | 'onDidChangeMechanismTime'
  | 'onDidClickTimelineMarker'
  | 'onDidChangePanel'
  | 'onDidOpenDialog'
  | 'onDidCloseDialog'
  | 'onDidFailCommand'
  | 'onWillCommit'
  | 'onDidChangeHistory'
  | 'onDidChangeParts'
  | 'onDidChangeContours'
  | 'onDidChangeFolders'
  | 'onDidChangeModules'
  | 'onDidChangeMaterials'
  | 'onDidChangeTextures'
  | 'onDidChangeAssets'
  | 'onDidChangeJoints'
  | 'onDidChangeSteps'
  | 'onDidChangeCameras'
  | 'onDidChangeStocks'
  | 'onDidChangeLayout'
  | 'onDidChangeProductionSettings'
  | 'onDidChangePhysicsSettings'
  | 'onDidChangeMechanismData'
  | 'onDidChangeProjectSettings'
  | 'onDidChangeWorkspace'
  | 'onDidChangeToolMode'
  | 'onDidChangeOutputProgress'
  | 'onDidStart'
  | 'onWillCommand'
  | 'onDidCommand'
  | 'onWillOpenProject'
  | 'onDidOpenProject'
  | 'onWillSaveProject'
  | 'onDidSaveProject'
  | 'onWillCloseProject'
  | 'onDidCloseProject'
  | 'onDidSwitchProject'
  | 'onDidChangeProject'
  | 'onDidChangeSelection'
  | 'onDidChangeView'
  | 'onDidChangeTime'
  | 'onDidChangeMechanism'
  | 'onWillPhysics'
  | 'onDidPhysics'
  | 'onWillPreflight'
  | 'onDidPreflight'
  | 'onWillExport'
  | 'onDidExport'
  | 'onDidChangeConfiguration'
  | 'onDidChangeExtensions'
  | 'onDidChangeTool'
  | 'onDidReceiveMessage'
  | 'onDidOpenProjection'
  | 'onDidCloseProjection'
  | 'onDidPickProjectionPart'
  | 'onDidPickProjectionRoot'
  | 'onDidChangeProjectionPose'
  | 'onDidChangeProjectionSection'
  | 'onDidChangeProjectionSelection'
  | 'onDidChangeProjectionLinks'
  | 'onDidFailProjection'
  | 'onWillDetectTabs'
  | 'onDidDetectTabs'
  | 'onWillPreviewProjection'
  | 'onDidPreviewProjection'
  | 'onWillApplyProjection'
  | 'onDidApplyProjection'
  | 'onWillUpdateProjection'
  | 'onDidUpdateProjection'
  | 'onWillDetachProjection'
  | 'onDidDetachProjection'
  | 'onWillCheckProjection'
  | 'onDidCheckProjection';
export interface CanvasShape {
  points: number[][];
  color?: string;
  radius?: number;
  text?: string;
  fill?: string;
  closed?: boolean;
  dashed?: boolean;
  opacity?: number;
  width?: number;
}
export interface GeometryContext {
  surface(partId: string): BoardSurface;
  localToWorld(partId: string, point: XYZ): XYZ;
  worldToLocal(partId: string, point: XYZ): XYZ;
  relativePose(partA: string, partB: string): { position: XYZ; rotation: XYZ };
  section(
    partA: string,
    partB: string,
    fraction?: number,
  ): { z: number; section: XY[][][]; envelope: XY[][][] };
  contact(
    partA: string,
    partB: string,
  ): { intersects: boolean; penetrationMm: number; distanceMm: number; contact: boolean; axis: XYZ | null };
  sweep(
    partA: string,
    partB: string,
    offset: XYZ,
  ): {
    intersects: boolean;
    firstT: number | null;
    lastT: number | null;
    intervals: { firstT: number; lastT: number }[];
  };
}
export interface CanvasPointer {
  view: '2d' | '3d';
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';
  button: number;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  partId?: string;
  revision?: number;
  point?: XY | XYZ;
  snapped?: XY;
  gridSize?: number;
  localPoint?: XYZ;
  origin?: XYZ;
  direction?: XYZ;
  normal?: XYZ;
  localNormal?: XYZ;
  face?: 'front' | 'back' | 'edge';
}
export interface EditorContext {
  timestamp: number;
  projectId?: string;
  revision?: number;
  selection: string[];
  view: Record<string, unknown>;
  leftTab: string;
  rightTab: string;
  busy: boolean;
  timelineMode: 'assembly' | 'mechanism';
  assembly: {
    time: number;
    playing: boolean;
    duration: number;
    stepId: string | null;
    activeStepId: string | null;
    activeIndex: number;
  };
  mechanism: {
    mechanismId: string | null;
    status: string;
    timeSec: number;
    periodSec: number;
    direction: number;
    playbackRate: number;
    inputAngleDeltaRad: number;
  } | null;
  die: {
    partId?: string;
    gridSize?: number;
    snap?: boolean;
    drawing: boolean;
    pointCount: number;
    viewBox: { minX: number; minY: number; width: number; height: number } | null;
  };
}
export interface PrintTile {
  phase: 'tile';
  format: string;
  side: 'front' | 'back';
  sheet: number;
  stockId: string | null;
  dpi: number;
  x: number;
  y: number;
  width: number;
  height: number;
  left: number;
  top: number;
  pixelsWide: number;
  pixelsHigh: number;
  pixels: Uint8Array<ArrayBuffer>;
  box: { x: number; y: number; w: number; h: number };
}
export interface SheetInput {
  format: string;
  svg: string;
  width: number;
  height: number;
  sheet: number;
}
export type ExtensionBytes = Uint8Array<ArrayBuffer> | ArrayBuffer;
export type PrintEvent = { sessionId: string; id: string; format: string } & (
  | { phase: 'setup' | 'dispose' }
  | { phase: 'beginSide' | 'endSide'; side: 'front' | 'back' }
  | {
      phase: 'beginSheet';
      sheet: number;
      stockId: string | null;
      side: 'front' | 'back';
      tileSize: number;
      width: number;
      height: number;
      widthMm: number;
      heightMm: number;
      dpi: number;
      localPage: number;
    }
  | PrintTile
  | { phase: 'endSheet'; sheet: number; stockId: string | null; side: 'front' | 'back' }
);
export interface PrintMetadata {
  channels?: number;
  profile?: { name: string; sha256: string; custom: boolean };
  options?: Record<string, unknown>;
}
export type TutorialValue = string | number | boolean;
export interface TutorialPaper {
  /** Stable within this template. Width and height already include orientation. */
  id: string;
  title: string;
  widthMm: number;
  heightMm: number;
}
export interface TutorialSettings {
  templateId: string;
  /** One of the selected template's paper IDs. Omit to use its first entry. */
  paperId?: string;
  parameters?: Record<string, TutorialValue>;
}
export interface TutorialTemplateContribution {
  /** Required. The first paper is the default. Each format needs its own layout. */
  papers: [TutorialPaper, ...TutorialPaper[]];
  settingsView?: string;
  id: string;
  title: string;
  description?: string;
  parameters?: Array<{
    id: string;
    title: string;
    description?: string;
    default: TutorialValue;
    type: 'text' | 'color' | 'number' | 'boolean' | 'select';
    min?: number;
    max?: number;
    choices?: { value: string; title: string }[];
  }>;
}
export interface TutorialStep {
  id: string;
  name: string;
  notes: string;
  partIds: string[];
  direction: XYZ;
  distance: number;
  duration: number;
  cameraId: string | null;
}
export interface TutorialModule {
  id: string;
  name: string;
  partIds: string[];
  notes: string;
  color: string;
}
export interface TutorialJoint {
  id: string;
  name: string;
  type: 'glue' | 'tab-slot' | 'cross-lap';
  partA: string;
  partB: string;
  anchorA: XYZ;
  anchorB: XYZ;
  clearance: number;
  notes: string;
}
export interface TutorialCamera {
  id: string;
  name: string;
  position: XYZ;
  target: XYZ;
  projection: 'orthographic' | 'perspective';
  zoom: number;
}
export interface TutorialConnection {
  jointId: string;
  movingPartId: string;
  targetPartId: string;
  movingAnchor: XYZ;
  targetAnchor: XYZ;
  type: TutorialJoint['type'];
}
export interface TutorialPlan {
  activePartIds: string[];
  contextPartIds: string[];
  offsets: Record<string, XYZ>;
  connections: TutorialConnection[];
  internalConnections: TutorialConnection[];
}
export interface TutorialSnapshot {
  width?: number;
  height?: number;
  camera?: TutorialCamera;
  partIds?: string[];
  moduleId?: string;
  fit?: boolean;
  background?: string;
  transparent?: boolean;
  labels?: boolean;
  arrows?: boolean;
  view?: {
    mode?: '2d' | '3d';
    explosion?: number;
    grid?: boolean;
    materialMode?: 'printed' | 'paper' | 'modules';
  };
  focusBounds?: { min: XYZ; max: XYZ };
  tutorial?: TutorialPlan;
}
export interface TutorialBook {
  /** Captured revision, including edits already applied. Never write into this object. */
  readonly project: Readonly<
    Omit<Project, 'joints' | 'steps' | 'modules' | 'settings' | 'cameras'> & {
      settings: { defaultThickness: number; clearance: number; units: 'mm'; tutorial?: TutorialSettings };
      joints: TutorialJoint[];
      steps: TutorialStep[];
      modules: TutorialModule[];
      cameras: TutorialCamera[];
    }
  >;
  readonly templateId: string;
  readonly paper: Readonly<TutorialPaper>;
  readonly paperId: string;
  readonly parameters: Readonly<Record<string, TutorialValue>>;
  readonly title: string;
  readonly includeModules: boolean;
  readonly steps: TutorialStep[];
  readonly groups: TutorialModule[];
  readonly rows: {
    module: TutorialModule;
    partIds: string[];
    index: number;
    total: number;
    imageKey: string;
  }[];
  readonly images: Readonly<Record<string, string>>;
  readonly dpi: number;
  /** Layout uses 6 units per mm at every resolution. Reflow using these effective dimensions on every render. */
  readonly width: number;
  readonly height: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly pageNumber: number;
  readonly signal: AbortSignal;
  /** Starting another page commits and releases the preceding canvas. */
  newPage(title: string): CanvasRenderingContext2D;
  /** Add an HTML and PDF page link in logical page coordinates. Target page starts at 1. */
  linkToPage(target: number, label: string, x: number, y: number, width: number, height: number): void;
  drawImage(
    ctx: CanvasRenderingContext2D,
    keyOrDataURL: string,
    x: number,
    y: number,
    width: number,
    height: number,
  ): Promise<void>;
  drawPart(
    ctx: CanvasRenderingContext2D,
    part: Board,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void;
  wrapText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    width: number,
    font?: number,
    lines?: number,
    color?: string,
  ): number;
  snapshot(options: TutorialSnapshot): Promise<string>;
  assembly(
    partIds: string[],
    options: { width: number; height: number; stepId?: string; camera?: TutorialCamera },
  ): Promise<string>;
  connectionPlan(partIds: string[], stepId?: string): TutorialPlan;
  artwork(partId: string, side?: 'front' | 'back', maxPixels?: number): Promise<string>;
  progress(ratio: number, message?: string): void;
}
export interface TutorialEvent {
  projectId: string;
  revision: number;
  templateId: string;
  destination: 'preview' | 'standalone' | 'production';
  paperId?: string;
  previousPaperId?: string;
  /** Effective page size. Not available if template resolution itself failed. */
  widthMm?: number;
  heightMm?: number;
  pageCount?: number;
  pageNumber?: number;
  title?: string;
  message?: string;
  cancelled?: boolean;
}
export interface NativeToolContribution {
  id: string;
  title: string;
  /** Windows x64 standalone program, relative to the package root and also included in files. */
  executable: string;
  /** Additional assets or libraries to extract, retaining their relative paths. */
  files?: string[];
  args?: string[];
  allowArgs?: boolean;
}
export type NativeInput = ExtensionBytes | Blob | string;
export interface NativeRunOptions {
  input?: NativeInput;
  args?: string[];
  signal?: AbortSignal;
  /** Chunks are binary, with no line or record boundaries. Optional backpressure via returned promises. */
  onStdout?: (chunk: Uint8Array<ArrayBuffer>) => MaybePromise<void>;
  onStderr?: (chunk: Uint8Array<ArrayBuffer>) => MaybePromise<void>;
  /** Defaults to true when no handler is supplied for that stream. */
  collectStdout?: boolean;
  collectStderr?: boolean;
}
export interface NativeResult {
  exitCode: number;
  stdout: Uint8Array<ArrayBuffer>;
  stderr: Uint8Array<ArrayBuffer>;
}
export interface BoardSurface {
  widthMm: number;
  heightMm: number;
  edgeColor: string;
  /** Stable within a project snapshot. Identical keys may share an image at the same resolution. */
  key(side: 'front' | 'back'): string;
  /** Material pixels before outline clipping. Origin at upper left. Release canvas after use. */
  compose(
    side: 'front' | 'back',
    options: { widthPx: number; heightPx: number; purpose?: 'print' | 'preview' },
  ): Promise<HTMLCanvasElement>;
}
export interface ExtensionTask {
  readonly signal: AbortSignal;
  update(message: string, ratio?: number): void;
  finish(): void;
}
export interface ExtensionSaveResult {
  path?: string;
  filename?: string;
  size: number;
  downloaded?: boolean;
}
export interface Context {
  native: {
    /** Only manifest-declared programs, available on Windows x64. Rejects aborts, returns nonzero exit codes. */
    run(id: string, options?: NativeRunOptions): Promise<NativeResult>;
  };
  files: {
    /** Defaults to the OS Save As dialog. Pass prompt:false for a unique local export. */
    save(
      name: string,
      data: NativeInput,
      options?: { prompt?: boolean; outputPath?: string; overwrite?: boolean },
    ): Promise<ExtensionSaveResult | null>;
  };
  tutorial: {
    /** Bind only a template declared in contributes.tutorialTemplates at activation. */
    register(id: string, draw: (book: TutorialBook) => MaybePromise<void>): Disposable;
  };
  /** Aborted on extension unload. */
  signal: AbortSignal;
  exporters: {
    register(id: string, fn: (input: SheetInput) => MaybePromise<ExtensionBytes | string>): Disposable;
  };
  print: {
    register(
      id: string,
      fn: (event: PrintEvent) => MaybePromise<void | PrintMetadata | Blob | ExtensionBytes>,
    ): Disposable;
  };
  resources: { list(): string[]; read(path: string): Uint8Array<ArrayBuffer> };
  workbench(): {
    document: Document;
    viewport: { three: any; scene: any; renderer: any; readonly camera: any; invalidate(): void };
    die: SVGSVGElement | null;
    timeline: HTMLElement | null;
  };
  geometry: GeometryContext;
  projection: ProjectionContext;
  subscriptions: Set<Disposable>;
  commands: {
    /** Bind a handler. Menu locations and their hierarchy belong in extension.json. */
    register(id: string, fn: Callback): Disposable;
    execute(id: string, args?: object): MaybePromise<unknown>;
  };
  hooks: {
    on(name: Hook, fn: Callback, priority?: number): Disposable;
    register(name: Hook, fn: Callback, priority?: number): Disposable;
    context(): Partial<EditorContext>;
  };
  projects: { active(): Readonly<Project>; onDidChange(fn: Callback): Disposable };
  workspace: {
    edit(
      label: string,
      options: { expectedRevision: number; parameters?: Record<string, unknown> },
      callback: (edit: Edit) => MaybePromise<void>,
    ): Promise<void>;
  };
  selection: { get(): string[]; set(partIds: string[]): void; onDidChange(fn: Callback): Disposable };
  storage: { get<T>(key: string, fallback: T): T; set(key: string, value: unknown): void };
  settings: {
    get<T>(key: string, fallback: T): T;
    readFile(id: string): Promise<Uint8Array<ArrayBuffer> | undefined>;
  };
  window: {
    message(text: string): void;
    /** Open an existing contributes.views entry, including a custom HTML dialog. */
    showView(id: string): void;
    postMessage(id: string, value: unknown): void;
    status(id: string, text: string): void;
  };
  canvas: {
    getCamera(): unknown;
    clear(view?: '2d' | '3d'): void;
    draw(shapes: CanvasShape[], view?: '2d' | '3d'): void;
  };
  tasks: {
    begin(title: string): ExtensionTask;
    readonly signal: AbortSignal;
    progress(message: string, ratio?: number): void;
  };
  log: { info(text: string): void; error(text: string): void };
}
export interface Definition {
  activate(ctx: Context): MaybePromise<void>;
  deactivate?(): MaybePromise<void>;
}
export function defineExtension(definition: Definition): Definition;

```
