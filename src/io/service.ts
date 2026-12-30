import { projectionExample } from '../projection/example';
import Ajv from 'ajv';
import { pref, guideOptions, seedBlankProject, startupView } from '../editor/preferences';
import { registry, tools as extTools } from '../extensions/registry';
import type { EditorEngine } from '../core/engine';
import { DOMAIN_TOOLS } from '../core/schema';
import { EditorError, type Project, type CameraPreset } from '../core/types';
import type { EditorViewport } from '../render/viewport';
import { IO_TOOLS } from './tool-catalog';
import { MANUFACTURING_TOOLS, manufacturingExecute } from '../manufacturing/tools';
import { readNativeFile, writeOutput, nativeHost, hostRequest } from '../bridge/desktop';
import { beginExportProgress, cancelExports } from './export-progress';
import { SCENE_QUERY_TOOLS, sceneQuery } from '../mcp/scene-query';
import { zipProject, decodeProject, safeName, importSVG, fileDataUrl, cutSVG, bom } from './project';
import { loadExample } from './example';
import { createValidationDemo } from './validation-demo';
import { newId } from '../core/defaults';
import { exportGLB, generateTutorial } from './render-exports';
import { planImage } from './image-plan';
import { renderImage } from './image-export';
import { exportAssemblyVideo } from './video-export';
import { planAssemblyVideo } from './video-plan';
import { applyTextureFileToPart, renderClippedTexture } from '../editor/texture-panel';
import { applyTextureFilesAsLayers } from '../editor/texture-layer-import';
import { applyNormalMapFileToPart } from './normal-map-import';
import { MECHANISM_CHECK_TOOLS, createMechanismCheckService } from '../mechanics/check-tools';
import { createManufacturingJobService, MANUFACTURING_JOB_TOOLS } from './manufacturing-jobs';
import { inspectProduction } from '../manufacturing/preflight';
import { exportProduction } from '../manufacturing/export-production';
import {
  MECHANISM_PLAYBACK_TOOLS,
  executeMechanismPlayback,
  type MechanismPlaybackController,
} from '../mechanics/playback-tools';
import { MECHANISM_PHYSICS_TOOLS, createMechanismPhysicsService } from '../mechanics/physics-tools';
import { createGearMechanismDemo } from './gear-demo';
import { createG2MechanismDemo, type G2DemoKind } from './g2-demo';
export function createToolService(
  engine: EditorEngine,
  getViewport: () => EditorViewport,
  hooks: {
    progress: (message: string) => void;
    tutorialReady: (html: string) => void;
    getMechanismPlayback?: () => MechanismPlaybackController | undefined;
  },
) {
  const catalog = [
    ...SCENE_QUERY_TOOLS,
    ...DOMAIN_TOOLS,
    ...IO_TOOLS,
    ...MANUFACTURING_TOOLS,
    ...MECHANISM_CHECK_TOOLS,
    ...MECHANISM_PLAYBACK_TOOLS,
    ...MECHANISM_PHYSICS_TOOLS,
  ];
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validators = new Map(catalog.map((t) => [t.name, ajv.compile(t.inputSchema)]));
  const mechanismChecks = createMechanismCheckService(engine, hooks.progress);
  const mechanismCheckNames = new Set(MECHANISM_CHECK_TOOLS.map((t) => t.name));
  const mechanismPhysics = createMechanismPhysicsService(engine, hooks.progress);
  const mechanismPhysicsNames = new Set(MECHANISM_PHYSICS_TOOLS.map((t) => t.name));
  const ioNames = new Set(IO_TOOLS.map((t) => t.name));
  const manufacturingNames = new Set(MANUFACTURING_TOOLS.map((t) => t.name));
  const manufacturingJobs = createManufacturingJobService<
    Record<string, unknown> & { projectId: string; revision: number }
  >(
    engine,
    async (project, operation, args, signal, onProgress, control) => {
      if (operation === 'preflight') {
        return { ...(await inspectProduction(project, onProgress, [], signal)) };
      }
      await registry.emit(
        'onWillExport',
        { command: 'kap_export_production', revision: project.revision },
        project,
        undefined,
        signal,
      );
      const output = await exportProduction(
        project,
        {
          includeTutorial: args.includeTutorial ?? !!pref('output.tutorial'),
          signal,
          requiredFormats:
            args.requiredFormats ??
            String(pref('output.requiredFormats') ?? '')
              .toLowerCase()
              .split(/[，,\s]+/)
              .filter(Boolean),
          guide: guideOptions(),
        },
        onProgress,
      );
      signal.throwIfAborted();
      control.beginWrite();
      const saved = await writeOutput(output.blob, safeName(project.name) + '-production.zip', args);
      void registry.emit(
        'onDidExport',
        { command: 'kap_export_production', revision: project.revision, cutting: output.manifest.cutting },
        project,
      );
      return {
        ...saved,
        projectId: project.id,
        revision: project.revision,
        manifest: output.manifest,
        diagnostics: output.diagnostics,
      };
    },
    { progress: hooks.progress },
  );
  const manufacturingJobNames = new Set([
    'kap_production_preflight',
    'kap_export_production',
    ...MANUFACTURING_JOB_TOOLS.map((tool) => tool.name),
  ]);
  const active = () => {
    const p = engine.activeProject;
    if (!p) {
      throw new EditorError('NOT_FOUND', '没有活动工程');
    }
    return p;
  };
  type VideoJob = {
    jobId: string;
    projectId: string;
    revision: number;
    status: 'running' | 'writing' | 'completed' | 'failed' | 'cancelled';
    message: string;
    progress?: number;
    startedAt: number;
    endedAt?: number;
    result?: unknown;
    error?: { code: string; message: string };
  };
  const videoJobs = new Map<string, VideoJob>();
  const videoJobState = (job: VideoJob) => ({
    ...job,
    elapsedMs: Math.max(0, (job.endedAt ?? performance.now()) - job.startedAt),
  });
  const trimVideoJobs = () => {
    const finished = [...videoJobs.values()].filter((job) => job.endedAt !== undefined);
    for (const job of finished.slice(0, Math.max(0, finished.length - 20))) {
      videoJobs.delete(job.jobId);
    }
  };
  function videoCamera(project: Project, args: Record<string, any>) {
    if (args.expectedRevision !== undefined && args.expectedRevision !== project.revision) {
      throw new EditorError('REVISION_CONFLICT', '工程已发生变化，请重新读取后再导出', {
        expectedRevision: args.expectedRevision,
        actualRevision: project.revision,
      });
    }
    if (args.cameraId === 'current' && engine.activeProjectId !== project.id) {
      throw new EditorError('PROJECT_NOT_ACTIVE', '使用当前镜头前，请激活目标工程');
    }
    const camera =
      args.cameraId === 'current'
        ? getViewport().getCamera()
        : args.cameraId
          ? project.cameras.find((item) => item.id === args.cameraId)
          : undefined;
    if (args.cameraId && args.cameraId !== 'current' && !camera) {
      throw new EditorError('NOT_FOUND', '导出镜头不存在');
    }
    return camera;
  }
  async function importImage(file: File, projectId: string, name?: string) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      throw new EditorError('INVALID_ASSET', '只支持 PNG/JPEG/WebP 印刷图像');
    }
    if (file.size > 32 * 1024 * 1024) {
      throw new EditorError('FILE_TOO_LARGE', '图像超过32 MB');
    }
    const dataUrl = await fileDataUrl(file);
    await new Promise<void>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve();
      image.onerror = () => reject(new EditorError('INVALID_ASSET', '图像文件无法解码'));
      image.src = dataUrl;
    });
    return engine.execute('kap_asset_create', {
      projectId,
      name: name || file.name,
      mime: file.type,
      dataUrl,
    });
  }
  async function importSvgFile(file: File, projectId: string, scale = 1, thickness?: number) {
    const p = engine.getProject(projectId);
    const profiles = importSVG(await file.text());
    const commands = profiles.map((profile) => ({
      name: 'kap_part_create',
      args: {
        shape: 'polygon',
        name: profile.name,
        outline: profile.outline.map((v) => v.map((x) => x * scale)),
        holes: profile.holes.map((h) => h.map((v) => v.map((x) => x * scale))),
        thickness: thickness || p.settings.defaultThickness,
      },
    }));
    return engine.execute('kap_batch', { projectId, commands });
  }
  async function openFile(file: File, options: { replace?: boolean; projectId?: string } = {}) {
    if (file.name.toLowerCase().endsWith('.svg')) {
      return importSvgFile(file, options.projectId || active().id);
    }
    if (file.type.startsWith('image/')) {
      return importImage(file, options.projectId || active().id);
    }
    const format = file.name.split('.').pop()?.toLowerCase();
    const importer = registry.entries('importers').find((v) => v.item.id === format);
    if (importer) {
      return registry.run(importer.ext, importer.item.command!, { name: file.name, text: await file.text() });
    }
    await registry.emit('onWillOpenProject', { fileName: file.name });
    const project = await decodeProject(file, file.name);
    const result = await engine.execute('kap_project_import_data', {
      project,
      replace: options.replace === true,
    });
    engine.markSaved(result.projectId, result.revision);
    void registry.emit('onDidOpenProject', { projectId: result.projectId, revision: result.revision });
    return result;
  }
  async function executeCommand(
    name: string,
    args: Record<string, any> = {},
    progress: (message: string, ratio?: number) => void = hooks.progress,
    signal?: AbortSignal,
    disableCancel?: () => void,
    videoContext?: { project: Project; camera?: CameraPreset },
  ) {
    const saveOutput = (
      blob: Blob,
      filename: string,
      options: { outputPath?: string; overwrite?: boolean; category?: 'project' } = {},
    ) => {
      signal?.throwIfAborted();
      progress(nativeHost() ? '正在写入文件，请稍候…' : '正在交给浏览器下载…');
      return writeOutput(blob, filename, options);
    };
    // UI-only preview flag is removed before validating the public protocol schema.
    const preview = Boolean(args.preview);
    const clean = { ...args };
    delete clean.preview;
    if (name === 'kap_get_capabilities') {
      return {
        schemaVersion: 1,
        units: 'mm',
        rotation: 'XYZ degrees',
        tools: [...catalog, ...registry.dynamicTools()],
        productionProcesses: ['die-cut', 'laser'],
        workflow: {
          start: 'kap_scene_query',
          build:
            'kap_edit_stage：每次提交一个有意义的层或模块，等回执后继续；同阶段新对象可通过 as 与 {$ref:别名} 引用。',
          edit: 'kap_module_transform 可整体移动旋转一个模块；小修改用原有 part/profile 工具。',
          inspect:
            'kap_view_focus 调整用户当前镜头；kap_preview_image 明确请求图片；结构未完成时无需运行整套生产门禁。',
          import: 'kap_project_import_data 用于载入完整工程，不是默认建模方式。',
        },
      };
    }
    if (name.startsWith('kap_ext_')) {
      return registry.query(name, clean);
    }
    const validate = validators.get(name);
    if (!validate) {
      throw new EditorError('UNKNOWN_TOOL', `不存在工具 ${name}`);
    }
    if (!validate(clean)) {
      throw new EditorError('INVALID_ARGUMENT', ajv.errorsText(validate.errors, { separator: '; ' }));
    }
    args = clean;
    if (extTools.some((v) => v.name === name)) {
      return registry.query(name, clean);
    }
    if (mechanismCheckNames.has(name)) {
      return mechanismChecks.execute(name, args);
    }
    if (mechanismPhysicsNames.has(name)) {
      return mechanismPhysics.execute(name, args);
    }
    if (manufacturingJobNames.has(name)) {
      return manufacturingJobs.execute(name, args);
    }
    if (MECHANISM_PLAYBACK_TOOLS.some((tool) => tool.name === name)) {
      return executeMechanismPlayback(engine, hooks.getMechanismPlayback ?? (() => undefined), name, args);
    }
    if (name === 'kap_diagnostics_read') {
      return hostRequest('/__kap/diagnostics?limit=' + (args.limit || 100));
    }
    if (name === 'kap_diagnostics_export') {
      const host = nativeHost();
      if (!host) {
        throw new EditorError('DESKTOP_REQUIRED', '诊断日志导出需要桌面客户端');
      }
      const response = await fetch(new URL('/__kap/diagnostics/export', host.baseUrl), {
        headers: { Authorization: `Bearer ${host.token}` },
      });
      if (!response.ok) {
        throw new EditorError('LOG_EXPORT_FAILED', '日志打包失败');
      }
      return writeOutput(await response.blob(), 'KaPluginEditor-logs.zip', args);
    }
    if (name === 'kap_export_video_cancel') {
      if (
        !engine.hasProject(args.projectId) &&
        ![...videoJobs.values()].some((job) => job.projectId === args.projectId)
      ) {
        throw new EditorError('NOT_FOUND', '工程不存在');
      }
      return { projectId: args.projectId, cancelled: cancelExports(args.projectId) };
    }
    if (name === 'kap_export_video_status') {
      const job = args.jobId
        ? videoJobs.get(args.jobId)
        : [...videoJobs.values()].reverse().find((item) => item.projectId === args.projectId);
      if (!job || job.projectId !== args.projectId) {
        throw new EditorError('NOT_FOUND', '该工程没有对应的视频导出任务');
      }
      return videoJobState(job);
    }
    if (name === 'kap_scene_query') {
      return sceneQuery(engine, args);
    }
    if (name === 'kap_view_focus') {
      const project = engine.getProject(args.projectId);
      if (engine.state.activeProjectId !== project.id) {
        throw new EditorError(
          'PROJECT_NOT_ACTIVE',
          '先用 kap_project_activate 激活目标工程，再聚焦其当前视口',
        );
      }
      if (args.moduleId && args.partIds) {
        throw new EditorError('INVALID_ARGUMENT', '聚焦时选择 moduleId 或 partIds 其中一种');
      }
      const module = args.moduleId ? project.modules.find((item) => item.id === args.moduleId) : undefined;
      if (args.moduleId && !module) {
        throw new EditorError('NOT_FOUND', '模块不存在');
      }
      const ids: string[] | undefined = module ? module.partIds : args.partIds;
      if (ids?.some((id) => !project.parts.some((part) => part.id === id))) {
        throw new EditorError('NOT_FOUND', '聚焦列表包含不存在的零件');
      }
      if (ids && !ids.length) {
        throw new EditorError('INVALID_ARGUMENT', '该模块没有可聚焦零件');
      }
      if (ids?.every((id) => !project.parts.find((part) => part.id === id)?.visible)) {
        throw new EditorError('INVALID_ARGUMENT', '目标零件全部隐藏，请先显示后再聚焦');
      }
      await getViewport().presentChanges(ids, true);
      return {
        projectId: project.id,
        revision: project.revision,
        partIds: ids || project.parts.filter((part) => part.visible).map((part) => part.id),
        presentation: { status: 'presented', documentVisible: document.visibilityState === 'visible' },
      };
    }
    if (manufacturingNames.has(name)) {
      return manufacturingExecute(engine, name, args, progress);
    }
    if (name === 'kap_project_create') {
      return engine.createBlank(args.name, seedBlankProject, startupView());
    }
    if (!ioNames.has(name)) {
      return engine.execute(name, args);
    }
    if (name === 'kap_load_example') {
      if (args.preset === 'projection') {
        return engine.execute('kap_project_import_data', { project: projectionExample() });
      }
      if (args.preset === 'gear-slider') {
        return createGearMechanismDemo(engine, progress);
      }
      if (args.preset?.startsWith('gear-')) {
        return createG2MechanismDemo(engine, args.preset.slice(5) as G2DemoKind, progress);
      }
      const project =
        args.preset === 'validated-house'
          ? { ...createValidationDemo(), id: newId('project') }
          : await loadExample();
      return engine.execute('kap_project_import_data', { project });
    }
    if (name === 'kap_project_open') {
      return openFile(await readNativeFile(args.inputPath), { replace: args.replace });
    }
    if (name === 'kap_texture_layer_import') {
      const files: File[] = [];
      for (const inputPath of args.inputPaths) {
        files.push(await readNativeFile(inputPath));
      }
      return applyTextureFilesAsLayers(
        args.projectId,
        args.partId,
        files,
        args.side || 'front',
        (tool, arguments_) => engine.execute(tool, arguments_),
        { expectedRevision: args.expectedRevision },
      );
    }
    const p = videoContext?.project ?? engine.getProject(args.projectId);
    const prefix = safeName(p.name);
    if (name === 'kap_export_video') {
      const camera = videoContext ? videoContext.camera : videoCamera(p, args);
      const blob = await exportAssemblyVideo(p, {
        width: args.width,
        height: args.height,
        fps: args.fps,
        bitrateMbps: args.bitrateMbps,
        startTime: args.startTime,
        endTime: args.endTime,
        poseMode: args.poseMode,
        mechanismId: args.mechanismId,
        camera,
        signal,
        progress,
      });
      signal?.throwIfAborted();
      disableCancel?.();
      return {
        ...(await saveOutput(
          blob,
          prefix + (args.poseMode === 'mechanism' ? '-mechanism.mp4' : '-assembly.mp4'),
          args,
        )),
        projectId: p.id,
        revision: p.revision,
        poseMode: args.poseMode || 'assembly',
        ...(args.mechanismId ? { mechanismId: args.mechanismId } : {}),
      };
    }
    if (name === 'kap_import_image') {
      return importImage(await readNativeFile(args.inputPath), p.id, args.name);
    }
    if (name === 'kap_part_texture_import') {
      return applyTextureFileToPart(
        p.id,
        args.partId,
        await readNativeFile(args.inputPath),
        args.side || 'front',
        (tool, arguments_) => engine.execute(tool, arguments_),
      );
    }
    if (name === 'kap_part_normal_import') {
      return applyNormalMapFileToPart(
        p.id,
        args.partId,
        await readNativeFile(args.inputPath),
        args.side || 'front',
        (tool, arguments_) => engine.execute(tool, arguments_),
        { source: args.source, expectedRevision: args.expectedRevision },
      );
    }
    if (name === 'kap_preview_texture') {
      const part = p.parts.find((part) => part.id === args.partId);
      if (!part) {
        throw new EditorError('NOT_FOUND', '纸片不存在');
      }
      const canvas = await renderClippedTexture(p, part, args.side || 'front', args.maxPixels || 640);
      const data = canvas.toDataURL('image/png').split(',')[1];
      const width = canvas.width;
      const height = canvas.height;
      canvas.width = canvas.height = 1;
      return {
        projectId: p.id,
        revision: p.revision,
        partId: part.id,
        side: args.side || 'front',
        width,
        height,
        _mcpImage: { mimeType: 'image/png', data },
      };
    }
    if (name === 'kap_import_svg') {
      return importSvgFile(await readNativeFile(args.inputPath), p.id, args.scale || 1, args.thickness);
    }
    if (name === 'kap_project_save') {
      const format = args.format || 'kaproj';
      const blob =
        format === 'json'
          ? new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' })
          : await zipProject(p, progress);
      const result = await saveOutput(blob, prefix + '.' + format, { ...args, category: 'project' });
      engine.markSaved(p.id, p.revision);
      return { ...result, projectId: p.id, revision: p.revision };
    }
    if (name === 'kap_export_cut_svg') {
      return saveOutput(
        new Blob([cutSVG(p, args.sheetWidth || 600)], { type: 'image/svg+xml' }),
        prefix + '-cut.svg',
        args,
      );
    }
    if (name === 'kap_export_bom') {
      return saveOutput(new Blob([bom(p)], { type: 'text/csv;charset=utf-8' }), prefix + '-BOM.csv', args);
    }
    if (name === 'kap_export_glb') {
      progress('正在生成 GLB…');
      return saveOutput(await exportGLB(p), prefix + '.glb', args);
    }
    if (name === 'kap_export_image' || name === 'kap_preview_image') {
      const isPreview = name === 'kap_preview_image';
      const currentMechanism = args.pose === 'current' ? getViewport().getMechanismPreview?.() : null;
      const context = {
        activeProjectId: engine.activeProjectId,
        ...(args.cameraId === 'current' ? { camera: getViewport().getCamera() } : {}),
        ...(args.pose === 'current'
          ? {
              playback: engine.playback,
              poseMode: currentMechanism ? ('mechanism' as const) : ('assembly' as const),
              ...(currentMechanism ? { currentMechanism } : {}),
            }
          : {}),
      };
      const plan = planImage(p, args, context, isPreview);
      if (!isPreview && args.outputPath) {
        const extension = String(args.outputPath).split('.').at(-1)?.toLowerCase();
        const valid = plan.format === 'jpeg' ? ['jpg', 'jpeg'] : [plan.extension];
        if (!valid.includes(extension || '')) {
          throw new EditorError(
            'INVALID_ARGUMENT',
            `保存文件扩展名须为 ${valid.map((item) => '.' + item).join(' 或 ')}`,
          );
        }
      }
      const blob = await renderImage(p, plan, progress);
      if (isPreview) {
        const dataUrl = await fileDataUrl(blob);
        return {
          ...plan.metadata,
          mimeType: 'image/png',
          bytes: blob.size,
          _mcpImage: { mimeType: 'image/png', data: dataUrl.split(',')[1] },
        };
      }
      return {
        ...(await saveOutput(blob, prefix + '.' + plan.extension, args)),
        ...plan.metadata,
        mimeType: blob.type,
        bytes: blob.size,
      };
    }
    if (name === 'kap_export_tutorial') {
      progress('正在生成装配图解…');
      const output = await generateTutorial(p, guideOptions(), (ratio, message) =>
        progress(message || `图解 ${Math.round(ratio * 100)}%`, ratio),
      );
      if (preview) {
        hooks.tutorialReady(output.html);
      }
      return saveOutput(
        args.format === 'html' ? new Blob([output.html], { type: 'text/html;charset=utf-8' }) : output.pdf,
        prefix + '-assembly.' + (args.format || 'pdf'),
        args,
      );
    }
    throw new EditorError('UNKNOWN_TOOL', name);
  }
  async function execute(name: string, args: Record<string, any> = {}) {
    if (
      !registry.installed.size ||
      !name.startsWith('kap_export_') ||
      name.endsWith('_status') ||
      name.endsWith('_cancel') ||
      ['kap_export_video', 'kap_export_production', 'kap_export_formats'].includes(name)
    ) {
      return handle(name, args);
    }
    const project = engine.getProject(args.projectId);
    await registry.emit('onWillExport', { command: name, revision: project.revision }, project);
    const result = await handle(name, args);
    void registry.emit('onDidExport', { command: name, revision: project.revision }, project);
    return result;
  }
  async function handle(name: string, args: Record<string, any> = {}) {
    if (manufacturingJobNames.has(name)) {
      return executeCommand(name, args);
    }
    const titles: Record<string, string> = {
      kap_project_save: args.format === 'json' ? '导出工程 JSON' : '导出工程资源包',
      kap_export_production: '导出生产资源包',
      kap_export_tutorial: '导出装配说明书',
      kap_export_image: '导出图片',
      kap_preview_image: '渲染预览图',
      kap_export_video: '导出装配视频',
      kap_export_glb: '导出三维模型',
      kap_export_cut_svg: '导出刀线',
      kap_export_bom: '导出物料清单',
      kap_export_sheet: '导出生产刀线',
      kap_export_calibration: '导出试插校准条',
    };
    if (!titles[name]) {
      return executeCommand(name, args);
    }
    // Validate before creating a progress task, preserving the public protocol's error contract.
    const clean = { ...args };
    delete clean.preview;
    const validate = validators.get(name);
    if (!validate?.(clean)) {
      throw new EditorError('INVALID_ARGUMENT', ajv.errorsText(validate?.errors, { separator: '; ' }));
    }
    args = { ...args };
    if (name === 'kap_export_video') {
      if ([...videoJobs.values()].some((job) => job.endedAt === undefined)) {
        throw new EditorError('VIDEO_EXPORT_BUSY', '已有视频正在导出，请等待完成或先取消');
      }
      // Capture before the background response: later edits must not change any
      // frame or the revision recorded beside the saved output.
      const project = engine.getProject(args.projectId);
      const camera = videoCamera(project, args);
      try {
        planAssemblyVideo(project, args);
      } catch (error) {
        if (!(error instanceof EditorError) || error.code !== 'MECHANISM_VIDEO_DURATION_PENDING') {
          throw error;
        }
      }
      const task = beginExportProgress(project, titles[name], { cancellable: true });
      const job: VideoJob = {
        jobId: crypto.randomUUID(),
        projectId: project.id,
        revision: project.revision,
        status: 'running',
        message: '准备导出…',
        startedAt: performance.now(),
      };
      videoJobs.set(job.jobId, job);
      const work = (async () => {
        try {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          task.signal.throwIfAborted();
          await registry.emit(
            'onWillExport',
            { command: name, revision: project.revision },
            project,
            undefined,
            task.signal,
          );
          const result = await executeCommand(
            name,
            args,
            (message, ratio) => {
              job.message = message;
              job.progress = ratio;
              task.update(message, ratio);
              hooks.progress(message);
            },
            task.signal,
            () => {
              job.status = 'writing';
              task.disableCancel();
            },
            { project, camera },
          );
          void registry.emit('onDidExport', { command: name, revision: project.revision }, project);
          job.status = 'completed';
          job.message = '视频已保存';
          job.progress = 1;
          job.result = result;
          return result;
        } catch (error: any) {
          const failure = task.signal.aborted ? new EditorError('VIDEO_CANCELLED', '视频导出已取消') : error;
          job.status = task.signal.aborted ? 'cancelled' : 'failed';
          job.error = { code: failure.code || 'EXPORT_FAILED', message: failure.message || String(failure) };
          job.message = job.error.message;
          throw failure;
        } finally {
          job.endedAt = performance.now();
          task.finish();
          trimVideoJobs();
        }
      })();
      if (args.background) {
        void work.catch(() => {});
        return videoJobState(job);
      }
      return work;
    }
    const task = beginExportProgress(engine.getProject(args.projectId), titles[name], {
      cancellable: name === 'kap_export_video',
    });
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return await executeCommand(
        name,
        args,
        (message, ratio) => {
          task.update(message, ratio);
          hooks.progress(message);
        },
        task.signal,
        task.disableCancel,
      );
    } finally {
      task.finish();
    }
  }
  return {
    catalog,
    execute,
    openFile,
    dispose: () => {
      mechanismChecks.dispose();
      mechanismPhysics.dispose();
      manufacturingJobs.dispose();
    },
    isExternal: (name: string) =>
      ioNames.has(name) ||
      mechanismCheckNames.has(name) ||
      mechanismPhysicsNames.has(name) ||
      manufacturingJobNames.has(name) ||
      name.startsWith('kap_export_') ||
      name === 'kap_production_preflight' ||
      name === 'kap_physics_check' ||
      name === 'kap_assembly_check',
  };
}
