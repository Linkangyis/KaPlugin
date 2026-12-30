import { EditorError, type CameraPreset, type PlaybackState, type Project } from '../core/types';

export interface ImageRequest {
  width?: number;
  height?: number;
  format?: 'png' | 'jpeg' | 'webp';
  quality?: number;
  cameraId?: string;
  pose?: 'assembled' | 'current';
  time?: number;
  stepId?: string;
  partIds?: string[];
  moduleId?: string;
  transparent?: boolean;
  background?: string;
  labels?: boolean;
  expectedRevision?: number;
  poseMode?: 'assembly' | 'mechanism';
  mechanismId?: string;
  timeSec?: number;
  inputAngleDeltaRad?: number;
}
export interface ImageContext {
  activeProjectId: string | null;
  camera?: CameraPreset;
  playback?: PlaybackState;
  poseMode?: 'assembly' | 'mechanism';
  currentMechanism?: { mechanismId: string; timeSec: number; inputAngleDeltaRad?: number };
}
/** A module/part preview should not decode and upload artwork for the entire toy. */
export function imageRenderProject(project: Project, visiblePartIds: string[]): Project {
  const ids = new Set(visiblePartIds);
  const parts = project.parts.filter((part) => ids.has(part.id));
  const materialIds = new Set(parts.map((part) => part.materialId));
  const materials = project.materials.filter((material) => materialIds.has(material.id));
  const assetIds = new Set(
    materials.flatMap((material) => [
      material.textureAssetId,
      material.backTextureAssetId,
      material.normalMap?.assetId,
      material.backNormalMap?.assetId,
      ...(material.textureLayers || []).filter((layer) => layer.visible).map((layer) => layer.assetId),
      ...(material.backTextureLayers || []).filter((layer) => layer.visible).map((layer) => layer.assetId),
    ]),
  );
  return { ...project, parts, materials, assets: project.assets.filter((asset) => assetIds.has(asset.id)) };
}
export function planImage(
  project: Project,
  args: ImageRequest = {},
  context: ImageContext = { activeProjectId: null },
  preview = false,
) {
  const invalid = (message: string): never => {
    throw new EditorError('INVALID_ARGUMENT', message);
  };
  if (args.expectedRevision !== undefined && args.expectedRevision !== project.revision) {
    throw new EditorError('REVISION_CONFLICT', '工程已发生变化，请重新读取后再导出', {
      expectedRevision: args.expectedRevision,
      actualRevision: project.revision,
    });
  }
  const width = args.width ?? (preview ? 1000 : 1600);
  const height = args.height ?? (preview ? 750 : 1200);
  const limit = preview ? 1600 : 4096;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 16 ||
    height < 16 ||
    width > limit ||
    height > limit
  ) {
    invalid(`图片宽高须为 16–${limit} 的整数像素`);
  }
  const format = preview ? 'png' : (args.format ?? 'png');
  const quality = args.quality ?? 0.92;
  if (
    !['png', 'jpeg', 'webp'].includes(format) ||
    !Number.isFinite(quality) ||
    quality < 0.01 ||
    quality > 1
  ) {
    invalid('请选择 PNG、JPEG 或 WebP，压缩质量须为 0.01–1');
  }
  if (format === 'jpeg' && args.transparent) {
    invalid('JPEG 不支持透明背景，请选择 PNG 或 WebP');
  }
  if (args.background !== undefined && !/^#[\da-f]{6}$/i.test(args.background)) {
    invalid('背景颜色须为 #RRGGBB');
  }
  if (args.pose !== undefined && !['assembled', 'current'].includes(args.pose)) {
    invalid('姿态须为 assembled 或 current');
  }
  const poseMode =
    args.poseMode ??
    (args.pose === 'current'
      ? (context.poseMode ?? (context.currentMechanism ? 'mechanism' : 'assembly'))
      : 'assembly');
  if (!['assembly', 'mechanism'].includes(poseMode)) {
    invalid('poseMode须为assembly或mechanism');
  }
  if (poseMode === 'assembly') {
    if (
      args.mechanismId !== undefined ||
      args.timeSec !== undefined ||
      args.inputAngleDeltaRad !== undefined
    ) {
      invalid('装配模式使用time/stepId；机构模式须明确poseMode:mechanism');
    }
    if (args.pose === 'current' && context.poseMode === 'mechanism') {
      invalid('当前视口是机构姿态，请使用机构模式或明确选择装配时刻');
    }
    if (
      (args.time !== undefined && args.stepId !== undefined) ||
      (args.pose !== undefined && (args.time !== undefined || args.stepId !== undefined))
    ) {
      invalid('选择 pose、time 或 stepId 中的一种姿态方式');
    }
  } else {
    if (args.time !== undefined || args.stepId !== undefined) {
      invalid('机构模式使用timeSec或inputAngleDeltaRad，不能把装配time/stepId当机构时间');
    }
    if (args.timeSec !== undefined && args.inputAngleDeltaRad !== undefined) {
      invalid('选择timeSec或inputAngleDeltaRad中的一种机构姿态');
    }
    if (args.pose !== undefined && (args.timeSec !== undefined || args.inputAngleDeltaRad !== undefined)) {
      invalid('current/assembled与指定机构时刻或角增量互斥');
    }
  }
  if ((args.cameraId === 'current' || args.pose === 'current') && context.activeProjectId !== project.id) {
    throw new EditorError('PROJECT_NOT_ACTIVE', '使用当前视角或当前姿态前，请先激活目标工程');
  }
  let camera: CameraPreset | undefined;
  if (args.cameraId === 'current') {
    camera = context.camera;
    if (!camera) {
      throw new EditorError('VIEWPORT_NOT_READY', '当前视口尚未就绪');
    }
  } else if (args.cameraId && args.cameraId !== 'auto') {
    camera = project.cameras.find((item) => item.id === args.cameraId);
    if (!camera) {
      throw new EditorError('NOT_FOUND', '导出镜头不存在');
    }
  }
  if (args.moduleId && args.partIds) {
    invalid('选择 moduleId 或 partIds 中的一种导出范围');
  }
  let ids = args.partIds;
  if (args.moduleId) {
    const module = project.modules.find((item) => item.id === args.moduleId);
    if (!module) {
      throw new EditorError('NOT_FOUND', '导出模块不存在');
    }
    ids = module.partIds;
  }
  if (ids && (!ids.length || new Set(ids).size !== ids.length)) {
    invalid('导出零件列表不能为空或包含重复项');
  }
  if (ids?.some((id) => !project.parts.some((part) => part.id === id))) {
    throw new EditorError('NOT_FOUND', '导出范围包含不存在的零件');
  }
  let mechanism: { mechanismId: string; timeSec: number; inputAngleDeltaRad?: number } | undefined;
  if (poseMode === 'mechanism') {
    const current = args.pose === 'current' ? context.currentMechanism : undefined;
    if (args.pose === 'current' && !current) {
      throw new EditorError('VIEWPORT_NOT_READY', '当前机构姿态尚未就绪，不能用装配时间代替');
    }
    if (current && args.mechanismId && args.mechanismId !== current.mechanismId) {
      invalid('当前机构与指定mechanismId不一致');
    }
    const mechanismId = args.mechanismId ?? current?.mechanismId;
    if (!mechanismId) {
      invalid('机构图片需要mechanismId，或已就绪的current机构上下文');
    }
    const selected = project.mechanics?.mechanisms.find((item) => item.id === mechanismId);
    if (!selected) {
      throw new EditorError('NOT_FOUND', '导出机构不存在');
    }
    const timeSec = current?.timeSec ?? args.timeSec ?? 0;
    const inputAngleDeltaRad = current?.inputAngleDeltaRad ?? args.inputAngleDeltaRad;
    if (
      !Number.isFinite(timeSec) ||
      (timeSec < 0 && !current) ||
      (inputAngleDeltaRad !== undefined && !Number.isFinite(inputAngleDeltaRad))
    ) {
      invalid('指定机构timeSec须为非负有限秒数，当前有限行程可保留负时间；输入角增量须有限');
    }
    mechanism = {
      mechanismId: mechanismId!,
      timeSec,
      ...(inputAngleDeltaRad !== undefined ? { inputAngleDeltaRad } : {}),
    };
    if (!ids) {
      const members = new Set(
        selected.bodyIds.flatMap(
          (id) => project.mechanics!.bodies.find((body) => body.id === id)?.partIds ?? [],
        ),
      );
      selected.generatedModuleIds.forEach((id) =>
        project
          .mechanics!.generatedModules.find((module) => module.id === id)
          ?.partIds.forEach((id) => members.add(id)),
      );
      selected.gearIds.forEach((id) => {
        const partId = project.mechanics!.gears.find((gear) => gear.id === id)?.partId;
        if (partId) {
          members.add(partId);
        }
      });
      ids = [...members];
    }
  }
  let playback: PlaybackState = { time: 0, playing: false, stepId: null };
  if (poseMode === 'assembly' && args.pose === 'current') {
    if (!context.playback) {
      throw new EditorError('VIEWPORT_NOT_READY', '当前姿态尚未就绪');
    }
    playback = { ...context.playback };
  }
  if (args.time !== undefined) {
    const duration = project.steps.reduce((sum, step) => sum + step.duration, 0);
    if (!duration || !Number.isFinite(args.time) || args.time < 0 || args.time > duration) {
      invalid('时间须在工程装配时间轴范围内');
    }
    // time=0 with playing=false means assembled in the editor; keep the first animation frame explicit.
    playback = { time: args.time, playing: true, stepId: null };
  }
  if (args.stepId !== undefined) {
    const index = project.steps.findIndex((step) => step.id === args.stepId);
    if (index < 0) {
      throw new EditorError('NOT_FOUND', '装配步骤不存在');
    }
    playback = {
      time: project.steps.slice(0, index).reduce((sum, step) => sum + step.duration, 0),
      playing: false,
      stepId: args.stepId,
    };
  }
  let visible = project.parts.filter((part) => part.visible && (!ids || ids.includes(part.id)));
  if (
    poseMode === 'assembly' &&
    project.steps.length &&
    (playback.playing || playback.time > 0 || playback.stepId)
  ) {
    let activeIndex = project.steps.findIndex((step) => step.id === playback.stepId);
    let end = 0;
    if (activeIndex < 0) {
      activeIndex = project.steps.findIndex((step) => (end += step.duration) > playback.time);
    }
    if (activeIndex < 0) {
      activeIndex = project.steps.length - 1;
    }
    visible = visible.filter((part) => {
      const firstUse = project.steps.findIndex((step) => step.partIds.includes(part.id));
      return firstUse < 0 || firstUse <= activeIndex;
    });
  }
  if (!visible.length) {
    throw new EditorError('EMPTY_IMAGE', '所选范围或时间没有可见零件，请调整姿态或显示零件');
  }
  return {
    width,
    height,
    format,
    quality,
    mimeType: format === 'jpeg' ? 'image/jpeg' : `image/${format}`,
    extension: format === 'jpeg' ? 'jpg' : format,
    camera: camera ? structuredClone(camera) : undefined,
    fit: !camera,
    playback,
    poseMode,
    mechanism,
    partIds: ids ? [...ids] : undefined,
    transparent: args.transparent ?? false,
    background: args.background ?? '#ffffff',
    labels: args.labels ?? false,
    metadata: {
      projectId: project.id,
      revision: project.revision,
      width,
      height,
      format,
      cameraId: args.cameraId || 'auto',
      pose: mechanism
        ? args.pose || 'mechanism-time'
        : args.time !== undefined
          ? 'time'
          : args.stepId
            ? 'step'
            : args.pose || 'assembled',
      poseMode,
      time: mechanism?.timeSec ?? playback.time,
      stepId: playback.stepId,
      partIds: visible.map((part) => part.id),
      ...(mechanism
        ? {
            mechanismId: mechanism.mechanismId,
            timeSec: mechanism.timeSec,
            ...(mechanism.inputAngleDeltaRad !== undefined
              ? { inputAngleDeltaRad: mechanism.inputAngleDeltaRad }
              : {}),
          }
        : {}),
    },
  };
}
