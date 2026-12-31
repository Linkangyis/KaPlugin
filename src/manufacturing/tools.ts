import { calibrationSVG } from './model';
import { getStockManufacturing } from './stocks';
import { getPhysicsSettings } from '../physics/types';
import { toolPolicy } from '../mcp/catalog';
export { MANUFACTURING_TOOLS } from './service-schema';
import { EditorError } from '../core/types';
import type { EditorEngine } from '../core/engine';
import { exportProduction } from './export-production';
import { writeOutput, nativeHost } from '../bridge/desktop';
import { safeName } from '../io/project';
import { checkPhysics } from '../physics/check';
import { checkAssembly } from './assembly-check';
import { inspectProduction } from './preflight';
import { sheetOutput, planFormats } from './path-export';
import { registry } from '../extensions/registry';
export async function manufacturingExecute(
  engine: EditorEngine,
  name: string,
  args: Record<string, any>,
  progress: (message: string, ratio?: number) => void,
) {
  if (toolPolicy(name)?.stageable) {
    return engine.execute(name, args);
  }

  const p = engine.getProject(args.projectId);
  if (args.expectedRevision !== undefined && args.expectedRevision !== p.revision) {
    throw new EditorError('REVISION_CONFLICT', '工程版本已经改变', {
      expectedRevision: args.expectedRevision,
      actualRevision: p.revision,
    });
  }
  if (name === 'kap_manufacturing_get') {
    return {
      projectId: p.id,
      revision: p.revision,
      stockId: args.stockId ?? null,
      manufacturing: getStockManufacturing(p, args.stockId),
    };
  }
  if (name === 'kap_layout_get') {
    return { projectId: p.id, revision: p.revision, layout: p.layout ?? null };
  }
  if (name === 'kap_physics_settings_get') {
    return { projectId: p.id, revision: p.revision, physics: getPhysicsSettings(p) };
  }
  if (name === 'kap_physics_check') {
    const physics = await checkPhysics(p, {
      settings: args.settings,
      onProgress: (item) => progress(item.message),
    });
    return {
      projectId: p.id,
      revision: p.revision,
      valid: physics.passed,
      physics,
      diagnostics: physics.diagnostics,
    };
  }
  if (name === 'kap_assembly_check') {
    const assembly = await checkAssembly(p, progress);
    return {
      projectId: p.id,
      revision: p.revision,
      valid: assembly.passed,
      assembly,
      diagnostics: assembly.diagnostics,
    };
  }
  if (name === 'kap_production_preflight') {
    return inspectProduction(p, progress);
  }
  if (name === 'kap_export_calibration') {
    return writeOutput(
      new Blob([calibrationSVG(p, args.stockId)], { type: 'image/svg+xml' }),
      safeName(p.name) + (args.stockId ? '-' + safeName(args.stockId) : '') + '-calibration.svg',
      args,
    );
  }
  if (name === 'kap_export_sheet') {
    if (!p.layout) {
      throw new EditorError('MISSING_LAYOUT', '请先生成拼板');
    }
    if (args.sheet >= p.layout.sheetCount) {
      throw new EditorError('INVALID_ARGUMENT', '板号超出范围');
    }
    const format = args.format || 'svg';
    const provider = planFormats([format]).used.find((v) => v.id === format);
    registry.leases++;
    try {
      const preflight = await inspectProduction(p, progress);
      if (!preflight.valid) {
        throw new EditorError('PRODUCTION_PREFLIGHT_FAILED', '生产板材未通过完整预检', { preflight });
      }
      progress('正在转换第 ' + (args.sheet + 1) + ' 板 ' + format);
      const data = await sheetOutput(p, p.layout, args.sheet, format);
      const type =
        provider.info?.mime ||
        (
          {
            svg: 'image/svg+xml',
            ai: 'application/postscript',
            dxf: 'application/dxf',
          } as Record<string, string>
        )[format] ||
        'application/octet-stream';
      const saved = await writeOutput(
        new Blob([data], { type }),
        safeName(p.name) + '-sheet-' + (args.sheet + 1) + '.' + format,
        args,
      );
      return { ...saved, formatInfo: provider.info, provider: provider.provider, format };
    } finally {
      registry.leases--;
    }
  }
  if (name === 'kap_export_production') {
    const output = await exportProduction(
      p,
      { includeTutorial: args.includeTutorial !== false, requiredFormats: args.requiredFormats },
      progress,
    );
    progress(nativeHost() ? '正在写入生产资源包，请稍候…' : '正在交给浏览器下载生产资源包…');
    const saved = await writeOutput(output.blob, safeName(p.name) + '-production.zip', args);
    return {
      ...saved,
      projectId: p.id,
      revision: p.revision,
      manifest: output.manifest,
      diagnostics: output.diagnostics,
    };
  }
  throw new EditorError('UNKNOWN_TOOL', name);
}
