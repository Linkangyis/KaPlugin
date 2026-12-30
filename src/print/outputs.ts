import { registry, type Entry } from '../extensions/registry';
import { EditorError, type Project } from '../core/types';
import { TiffRgbTileWriter } from '../io/tiff';
import { spaces, transformSettings, type Space } from './color';
import { resolveProfile } from './profiles';
import { iccTransform } from './icc';
import { PrintPDF } from './pdf';

type Sink = (name: string, file: Blob) => Promise<void>;
interface Sheet {
  sheet: number;
  stockId: string | null;
  sheetWidth: number;
  sheetHeight: number;
  dpi: number;
  localPage: number;
  directory: string;
}
interface Tile {
  x: number;
  y: number;
  width: number;
  height: number;
  left: number;
  top: number;
  pixelsWide: number;
  pixelsHigh: number;
  box: { x: number; y: number; w: number; h: number };
}
export function selectedOutputs(required: string[] = []) {
  const available = registry.entries('printOutputs', true);
  return available.filter(({ item, ext }) => {
    if (!ext.info.enabled || registry.safe) {
      return false;
    }
    if (item.enabledByDefault === false && !required.includes(item.id!)) {
      return false;
    }
    if (registry.reason(ext)) {
      throw new EditorError('EXTENSION_UNAVAILABLE', ext.id + ' 印刷扩展不可用，请修复或停用。');
    }
    return true;
  });
}

export async function openOutput(entry: Entry, project: Project, signal?: AbortSignal) {
  const { item, ext } = entry;
  const format = item.format as Space;
  const channels = spaces[format];
  const id = item.id!;
  const icc = item.type === 'icc' ? await resolveProfile(entry) : undefined;
  const opts = { signal, compact: true, readonly: true };
  const params = {
    id,
    format,
    phase: 'setup',
    profile: icc ? { sha256: icc.sha256, custom: icc.custom } : undefined,
  };
  const result = await registry.run(ext, item.command!, params, opts);
  const options = transformSettings(result ?? {});
  const converter = icc ? await iccTransform(icc.bytes, format, options, signal) : undefined;
  const profile = icc ? { name: converter!.name, sha256: icc.sha256, custom: icc.custom } : undefined;
  const info = {
    id,
    colorSpace: format,
    channels,
    provider: ext.id,
    version: ext.manifest.version,
    profile,
    options: icc ? options : undefined,
  };
  let pdf: PrintPDF | undefined;
  let tiff: TiffRgbTileWriter | undefined;
  let side: 'front' | 'back';
  let sheet: Sheet;
  function beginSide(s: 'front' | 'back') {
    side = s;
    pdf = new PrintPDF(format, icc?.bytes);
  }
  function beginSheet(meta: Sheet, width: number, height: number, tileSize: number) {
    sheet = meta;
    pdf!.begin(meta.sheetWidth, meta.sheetHeight);
    tiff = new TiffRgbTileWriter({
      width,
      height,
      tileWidth: tileSize,
      tileHeight: tileSize,
      dpiX: (width / meta.sheetWidth) * 25.4,
      dpiY: (height / meta.sheetHeight) * 25.4,
      colorSpace: format,
      profile: icc?.bytes,
    });
  }
  async function tile(data: Tile, rgba: Uint8Array<ArrayBuffer>) {
    signal?.throwIfAborted();
    const { x, y, width, height, left, top, pixelsWide, pixelsHigh, box } = data;
    const frame = { id, format, side, sheet: sheet.sheet, stockId: sheet.stockId, dpi: sheet.dpi, ...data };
    if (!converter) {
      ext.require('print.pixels');
    }
    const pixels: Uint8Array<ArrayBuffer> = converter
      ? await converter.convert(rgba)
      : await registry.run(ext, item.command!, { phase: 'tile', ...frame }, { ...opts, pixels: rgba });
    if (!(pixels instanceof Uint8Array) || pixels.byteLength !== pixelsWide * pixelsHigh * channels) {
      throw Error(ext.id + ' 返回了尺寸或通道数错误的印刷图块。');
    }
    signal?.throwIfAborted();
    await pdf!.tile(pixels, pixelsWide, pixelsHigh, box);
    const core = new Uint8Array(width * height * channels);
    for (let row = 0; row < height; row++) {
      const start = ((row + y - top) * pixelsWide + x - left) * channels;
      core.set(pixels.subarray(start, start + width * channels), row * width * channels);
    }
    await tiff!.appendTile({ x, y, width, height, samples: core });
    await printEvent('onDidConvertPrintTile', project, frame, signal);
  }
  async function endSheet(add: Sink) {
    pdf!.end();
    await add(sheet.directory + '/print-' + side + '-' + id + '.tif', tiff!.finish());
    tiff = undefined;
  }
  async function endSide(add: Sink, original: string) {
    await add(original.replace(/\.pdf$/, '-' + id + '.pdf'), pdf!.finish());
    pdf = undefined;
  }
  function close() {
    tiff?.dispose();
    converter?.close();
    pdf = undefined;
  }
  return { info, beginSide, beginSheet, tile, endSheet, endSide, close };
}
export type PrintOutput = Awaited<ReturnType<typeof openOutput>>;
export async function printEvent(name: string, project: Project, details: object, signal?: AbortSignal) {
  if (registry.observes(name)) {
    await registry.emit(
      name,
      { projectId: project.id, revision: project.revision, ...details },
      project,
      undefined,
      signal,
      true,
    );
  }
}
