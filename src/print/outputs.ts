import { registry, type Entry } from '../extensions/registry';
import { EditorError, type Project } from '../core/types';
import { TiffRgbTileWriter } from '../io/tiff';
import { spaces, type Space } from './color';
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

  ext.require('print.pixels');
  const format = item.format!;
  const id = item.id!;
  const sessionId = crypto.randomUUID();
  const invoke = (phase: string, data: object = {}) =>
    registry.provide(
      ext,
      'printOutputs',
      item,
      { phase, id, format, sessionId, ...data },
      { project, signal: phase === 'dispose' ? undefined : signal, readonly: true },
    );
  const result = await invoke('setup');
  const info = {
    id,
    colorSpace: format,
    provider: ext.id,
    version: ext.manifest.version,
    channels: item.type === 'pixels' ? spaces[format as Space] : result?.channels,
    profile: result?.profile as { name: string; sha256: string; custom: boolean } | undefined,
    options: result?.options,
  };
  let side: 'front' | 'back';
  let sheet: Sheet;
  async function receive(add: Sink, path: string, result: unknown) {
    const file =
      result instanceof Blob
        ? result
        : result instanceof Uint8Array || result instanceof ArrayBuffer
          ? new Blob([result as BlobPart])
          : null;
    if (!file?.size) {
      throw Error(ext.id + ' 未返回有效文件 ' + path);
    }
    await add(path, file);
  }
  if (item.type === 'files') {
    return {
      info,
      async beginSide(value: 'front' | 'back') {
        side = value;
        await invoke('beginSide', { side });
      },
      async beginSheet(meta: Sheet, width: number, height: number, tileSize: number) {
        sheet = meta;
        await invoke('beginSheet', {
          side,
          sheet: meta.sheet,
          stockId: meta.stockId,
          localPage: meta.localPage,
          width,
          height,
          tileSize,
          dpi: meta.dpi,
          widthMm: meta.sheetWidth,
          heightMm: meta.sheetHeight,
        });
      },
      async tile(data: Tile, pixels: Uint8Array<ArrayBuffer>) {
        const frame = {
          id,
          format,
          side,
          sheet: sheet.sheet,
          stockId: sheet.stockId,
          dpi: sheet.dpi,
          ...data,
        };
        await invoke('tile', { ...frame, pixels });
        await printEvent('onDidConvertPrintTile', project, frame, signal);
      },
      async endSheet(add: Sink) {
        await receive(
          add,
          sheet.directory + '/print-' + side + '-' + id + '.tif',
          await invoke('endSheet', { side, sheet: sheet.sheet, stockId: sheet.stockId }),
        );
      },
      async endSide(add: Sink, original: string) {
        await receive(add, original.replace(/\.pdf$/, '-' + id + '.pdf'), await invoke('endSide', { side }));
      },
      async close() {
        try {
          await invoke('dispose');
        } catch (e) {
          ext.log(String(e), 'error');
        }
      },
    };
  }
  const channels = spaces[format as Space];
  let pdf: PrintPDF | undefined;
  let tiff: TiffRgbTileWriter | undefined;
  function beginSide(s: 'front' | 'back') {
    side = s;
    pdf = new PrintPDF(format as Space);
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
      colorSpace: format as Space,
    });
  }
  async function tile(data: Tile, rgba: Uint8Array<ArrayBuffer>) {
    signal?.throwIfAborted();
    const { x, y, width, height, left, top, pixelsWide, pixelsHigh, box } = data;
    const frame = { id, format, side, sheet: sheet.sheet, stockId: sheet.stockId, dpi: sheet.dpi, ...data };
    const pixels: Uint8Array<ArrayBuffer> = await invoke('tile', { ...frame, pixels: rgba });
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
    );
  }
}
