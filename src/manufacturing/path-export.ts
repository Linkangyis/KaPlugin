import type { Project, CutLayout } from '../core/types';
import { EditorError } from '../core/types';
import { checkedSheetManufacturing, offsetProfile, placementPoint, sheetDXF, sheetSVG } from './model';
import { sheetAI } from './illustrator';
import { registry } from '../extensions/registry';
import { binaryRequest } from '../extensions/packages';

/** Only actual cutting contours enter the converter: no print labels or registration marks. */
export function sheetPathSVG(project: Project, layout: CutLayout, sheet: number): string {
  const m = checkedSheetManufacturing(project, layout, sheet);
  const paths: string[] = [];
  for (const placed of layout.placements.filter((p) => p.sheet === sheet)) {
    const part = project.parts.find((p) => p.id === placed.partId);
    if (!part) {
      throw new EditorError('INVALID_REFERENCE', '刀线引用了不存在的零件', { partId: placed.partId });
    }
    const rings = offsetProfile(part, m.process === 'laser' ? m.kerf / 2 : 0);
    paths.push(
      `<path d="${rings
        .map(
          (ring) =>
            'M' +
            ring
              .map((point) =>
                placementPoint(part, placed, point)
                  .map((n) => +n.toFixed(4))
                  .join(','),
              )
              .join('L') +
            'Z',
        )
        .join(' ')}"/>`,
    );
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${m.sheetWidth}mm" height="${m.sheetHeight}mm" viewBox="0 0 ${m.sheetWidth} ${m.sheetHeight}"><g id="CUT" inkscape:groupmode="layer" inkscape:label="CUT" fill="none" stroke="#ff0000" stroke-width="0.01">${paths.join('')}</g></svg>`;
}
export function planFormats(required: string[] = []) {
  const formats = registry.formats(false, 'sheet', true);
  for (const id of required) {
    if (!formats.some((f) => f.id === id && f.available)) {
      throw new EditorError('FORMAT_UNAVAILABLE', '所需的刀线格式不可用 ' + id, { format: id, formats });
    }
  }
  const extras = registry
    .entries('exporters')
    .filter((v) => v.item.enabledByDefault !== false || required.includes(v.item.id!));
  const used = formats.filter(
    (f) => f.available && (f.provider === 'builtin' || extras.some((e) => e.item.id === f.id)),
  );
  return { extras, used, missing: formats.filter((f) => !f.available) };
}
export function decodedFile(value: any) {
  if (typeof value === 'string' && value.length) {
    return new TextEncoder().encode(value);
  }
  if (typeof value?.base64 === 'string' && value.base64.length) {
    return Uint8Array.from(atob(value.base64), (v) => v.charCodeAt(0));
  }
  throw new EditorError('INVALID_EXTENSION_OUTPUT', '没有收到扩展文件');
}
export async function sheetOutput(
  project: Project,
  layout: CutLayout,
  sheet: number,
  format: string,
  signal?: AbortSignal,
) {
  if (format === 'svg') {
    return sheetSVG(project, layout, sheet);
  }
  if (format === 'dxf') {
    return sheetDXF(project, layout, sheet);
  }
  if (format === 'ai') {
    return sheetAI(project, layout, sheet);
  }
  const entry = planFormats([format]).extras.find((v) => v.item.id === format)!;
  const { item, ext } = entry;
  const settings = checkedSheetManufacturing(project, layout, sheet);
  const svg = sheetPathSVG(project, layout, sheet);
  const width = settings.sheetWidth;
  const height = settings.sheetHeight;
  try {
    let data: Uint8Array<ArrayBuffer>;
    if (item.native) {
      ext.require('native.execute');
      const q = new URLSearchParams({ key: ext.info.digest, format, pack: item.pack ? '1' : '0' });
      if (item.pageSize) {
        q.set('width', String(width));
        q.set('height', String(height));
      }
      data = new Uint8Array(await binaryRequest('convert?' + q, { method: 'POST', body: svg, signal }));
    } else {
      data = decodedFile(
        await registry.run(
          ext,
          item.command!,
          { sheet, svg, width, height, format },
          { project, signal, readonly: true },
        ),
      );
    }
    if (
      item.info?.container === 'RIFF/CDRX' &&
      (data.length < 12 ||
        new TextDecoder().decode(data.slice(0, 4)) !== 'RIFF' ||
        new TextDecoder().decode(data.slice(8, 12)) !== 'CDRX' ||
        new DataView(data.buffer).getUint32(4, true) + 8 !== data.length)
    ) {
      throw Error('CDRX 文件不完整');
    }
    return data;
  } catch (e) {
    signal?.throwIfAborted();
    throw new EditorError(
      'EXTENSION_EXPORT_FAILED',
      '第 ' + (sheet + 1) + ' 板 ' + format + ' 转换失败 ' + String(e),
      { sheet, format, provider: ext.id },
    );
  }
}
export async function extraFiles(
  project: Project,
  scope: string,
  base: string,
  context: object,
  add: (path: string, content: Uint8Array) => Promise<void>,
  signal?: AbortSignal,
) {
  const entries = registry.entries(scope === 'tutorial' ? 'tutorial' : 'productionPackage');
  for (const { item, ext } of entries) {
    if (scope === 'tutorial' && ['page', 'template'].includes(item.type || '')) {
      continue;
    }
    if (scope !== 'tutorial' && (item.scope || 'project') !== scope) {
      continue;
    }
    const result = await registry.run(
      ext,
      item.command!,
      { scope, ...context },
      { project, readonly: true, signal },
    );
    if (!Array.isArray(result)) {
      throw new EditorError('INVALID_EXTENSION_OUTPUT', '附加文件应为数组');
    }
    for (const f of result) {
      if (
        typeof f.name !== 'string' ||
        !/^[-\w\u4e00-\u9fff ]{1,80}\.(txt|json|csv|md|svg|png|jpg|pdf|tif|dxf|ai|cdr|webp)$/i.test(f.name) ||
        /^(con|nul|prn|aux|lpt\d|com\d)\./i.test(f.name)
      ) {
        throw new EditorError('INVALID_EXTENSION_OUTPUT', '附加文件名无效');
      }
      await add(base + 'extensions/' + ext.id + '/' + item.id + '/' + f.name, decodedFile(f.text ?? f));
    }
  }
}
