/**
 * Lossless tiled RGB, CMYK or grayscale TIFF for print sheets. A tile is immediately moved into a
 * Blob, so encoding never allocates an RGBA/RGB buffer for the complete sheet.
 * Classic TIFF uses 32-bit offsets: oversized metadata is rejected up front,
 * and encoded data is checked as each tile arrives (before offsets can wrap).
 */
import { spaces, type Space } from '../print/color';
export interface TiffRgbTileOptions {
  colorSpace?: Space;
  profile?: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
  dpiX: number;
  dpiY?: number;
  tileWidth?: number;
  tileHeight?: number;
  compression?: 'deflate' | 'none';
}

export interface TiffRgbaTile {
  x: number;
  y: number;
  width: number;
  height: number;
  rgba: Uint8Array | Uint8ClampedArray;
}

const UINT32_MAX = 0xffffffff;
function headerLayout(space: Space, profile: number, count: number) {
  const channels = spaces[space];
  const entries = 15 + (space === 'CMYK' ? 2 : 0) + (profile ? 1 : 0);
  const bits = 8 + 2 + entries * 12 + 4;
  const x = bits + (channels > 1 ? channels * 2 : 0);
  const y = x + 8;
  const arrays = y + 8;
  const icc = arrays + (count > 1 ? count * 8 : 0);
  return { entries, bits, x, y, arrays, icc, start: icc + profile + (profile % 2) };
}
const MAX_TILE_BYTES = 64 * 1024 * 1024;

function positiveInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > UINT32_MAX) {
    throw new RangeError(`TIFF ${label} 必须是 1–${UINT32_MAX} 的整数。`);
  }
  return value;
}

function resolution(value: number, label: string): [number, number] {
  if (!Number.isFinite(value) || value <= 0 || value > UINT32_MAX) {
    throw new RangeError(`TIFF ${label} 必须是有限的正数。`);
  }
  // The actual pixel count / physical millimetres can have fractional DPI.
  // Retain that resolution instead of rounding to the requested integer DPI.
  const denominator = Math.min(1_000_000, Math.floor(UINT32_MAX / value));
  const numerator = Math.round(value * denominator);
  if (numerator < 1) {
    throw new RangeError(`TIFF ${label} 太小，无法写入分辨率。`);
  }
  return [numerator, denominator];
}

export class TiffRgbTileWriter {
  readonly width: number;
  readonly height: number;
  readonly tileWidth: number;
  readonly tileHeight: number;
  readonly tileCount: number;
  readonly compression: 'deflate' | 'none';
  private readonly space: Space;
  private readonly profile?: Uint8Array<ArrayBuffer>;
  private readonly layout: ReturnType<typeof headerLayout>;
  private readonly columns: number;
  private readonly tileBytes: number;
  private readonly dataOffset: number;
  private readonly dpiX: [number, number];
  private readonly dpiY: [number, number];
  private tiles: Blob[] = [];
  private tileOffsets: number[] = [];
  private encodedBytes = 0;
  private writing = false;
  private closed = false;

  constructor(options: TiffRgbTileOptions) {
    this.width = positiveInteger(options.width, '宽度');
    this.height = positiveInteger(options.height, '高度');
    this.tileWidth = positiveInteger(options.tileWidth ?? 512, '分块宽度');
    this.tileHeight = positiveInteger(options.tileHeight ?? 512, '分块高度');
    // TIFF 6.0 requires tile dimensions to be multiples of 16.
    if (this.tileWidth % 16 || this.tileHeight % 16) {
      throw new RangeError('TIFF 分块宽度和高度必须是 16 的整数倍。');
    }
    this.dpiX = resolution(options.dpiX, '水平 DPI');
    this.dpiY = resolution(options.dpiY ?? options.dpiX, '垂直 DPI');
    this.columns = Math.ceil(this.width / this.tileWidth);
    this.tileCount = this.columns * Math.ceil(this.height / this.tileHeight);
    this.space = options.colorSpace ?? 'RGB';
    this.profile = options.profile;
    this.layout = headerLayout(this.space, this.profile?.length ?? 0, this.tileCount);
    this.tileBytes = this.tileWidth * this.tileHeight * spaces[this.space];
    this.dataOffset = this.layout.start;
    this.compression =
      options.compression === 'none' || typeof CompressionStream === 'undefined' ? 'none' : 'deflate';
    const uncompressedBytes = this.dataOffset + this.tileCount * this.tileBytes;
    if (
      !Number.isSafeInteger(this.dataOffset) ||
      this.dataOffset > UINT32_MAX ||
      (this.compression === 'none' &&
        (!Number.isSafeInteger(uncompressedBytes) || uncompressedBytes > UINT32_MAX))
    ) {
      throw new RangeError(
        'TIFF 文件将达到或超过 4 GiB，超出经典 TIFF 格式范围；请降低印刷 DPI 或缩小板幅。',
      );
    }
    if (this.tileBytes > MAX_TILE_BYTES) {
      throw new RangeError('TIFF 单个分块过大，请使用 2048 × 2048 像素或更小的分块。');
    }
  }

  /** Current encoded file size, including its fixed metadata. */
  get byteLength(): number {
    return this.dataOffset + this.encodedBytes;
  }

  /** Append regular-grid tiles from left to right, then top to bottom. */
  async appendTile(
    tile: TiffRgbaTile | (Omit<TiffRgbaTile, 'rgba'> & { samples: Uint8Array }),
  ): Promise<void> {
    if (this.closed) {
      throw new Error('TIFF 写入器已经结束或释放。');
    }
    if (this.writing) {
      throw new Error('TIFF 分块必须顺序写入；请等待前一个 appendTile 完成。');
    }
    if (this.tiles.length >= this.tileCount) {
      throw new Error('TIFF 分块数量超过图像范围。');
    }
    const expectedX = (this.tiles.length % this.columns) * this.tileWidth;
    const expectedY = Math.floor(this.tiles.length / this.columns) * this.tileHeight;
    const width = Math.min(this.tileWidth, this.width - expectedX);
    const height = Math.min(this.tileHeight, this.height - expectedY);
    if (tile.x !== expectedX || tile.y !== expectedY || tile.width !== width || tile.height !== height) {
      throw new RangeError(
        `TIFF 分块顺序或尺寸错误；下一块应为 (${expectedX}, ${expectedY})，${width} × ${height} 像素。`,
      );
    }
    const channels = spaces[this.space];
    if (
      'samples' in tile
        ? tile.samples.length !== width * height * channels
        : this.space !== 'RGB' || tile.rgba.length !== width * height * 4
    ) {
      throw new RangeError('TIFF 分块 RGBA 数据长度与尺寸不一致。');
    }
    this.writing = true;
    try {
      const rgb = new Uint8Array(this.tileBytes);
      // Complete edge tiles are stored as TIFF requires; unused pixels are white.
      if (this.space !== 'CMYK') {
        rgb.fill(255);
      }
      for (let y = 0; y < height; y++) {
        if ('samples' in tile) {
          rgb.set(
            tile.samples.subarray(y * width * channels, (y + 1) * width * channels),
            y * this.tileWidth * channels,
          );
          continue;
        }
        let source = y * width * 4;
        let target = y * this.tileWidth * 3;
        for (let x = 0; x < width; x++, source += 4, target += 3) {
          const alpha = tile.rgba[source + 3];
          if (alpha === 255) {
            rgb[target] = tile.rgba[source];
            rgb[target + 1] = tile.rgba[source + 1];
            rgb[target + 2] = tile.rgba[source + 2];
          } else if (alpha !== 0) {
            rgb[target] = Math.round((tile.rgba[source] * alpha + 255 * (255 - alpha)) / 255);
            rgb[target + 1] = Math.round((tile.rgba[source + 1] * alpha + 255 * (255 - alpha)) / 255);
            rgb[target + 2] = Math.round((tile.rgba[source + 2] * alpha + 255 * (255 - alpha)) / 255);
          }
        }
      }
      // Blob takes a snapshot; the caller can clear/reuse its canvas immediately.
      // Retain only Blob parts, not the temporary RGBA/RGB typed arrays.
      const raw = new Blob([rgb]);
      const encoded =
        this.compression === 'deflate'
          ? await new Response(raw.stream().pipeThrough(new CompressionStream('deflate'))).blob()
          : raw;
      if (this.closed) {
        throw new Error('TIFF 写入器已经结束或释放。');
      }
      // Align each data block to a TIFF word boundary. Padding is deliberately
      // excluded from TileByteCounts, which counts only the compressed stream.
      if (this.byteLength + encoded.size + (encoded.size % 2) > UINT32_MAX) {
        throw new RangeError(
          'TIFF 文件将达到或超过 4 GiB，超出经典 TIFF 格式范围；请降低印刷 DPI 或缩小板幅。',
        );
      }
      this.tileOffsets.push(this.byteLength);
      this.tiles.push(encoded);
      this.encodedBytes += encoded.size + (encoded.size % 2);
    } finally {
      this.writing = false;
    }
  }

  finish(): Blob {
    if (this.closed) {
      throw new Error('TIFF 写入器已经结束或释放。');
    }
    if (this.writing) {
      throw new Error('TIFF 分块还在写入；请等待 appendTile 完成。');
    }
    if (this.tiles.length !== this.tileCount) {
      throw new Error(`TIFF 图像不完整：已写入 ${this.tiles.length}/${this.tileCount} 个分块。`);
    }
    const header = new Uint8Array(this.dataOffset);
    const view = new DataView(header.buffer);
    header[0] = 0x49;
    header[1] = 0x49;
    view.setUint16(2, 42, true);
    view.setUint32(4, 8, true);
    const { entries, bits, x: xResolution, y: yResolution, arrays, icc } = this.layout;
    const channels = spaces[this.space];
    view.setUint16(8, entries, true);
    let entry = 10;
    const tag = (id: number, type: number, count: number, value: number) => {
      view.setUint16(entry, id, true);
      view.setUint16(entry + 2, type, true);
      view.setUint32(entry + 4, count, true);
      if (type === 3 && count === 1) {
        view.setUint16(entry + 8, value, true);
      } else {
        view.setUint32(entry + 8, value, true);
      }
      entry += 12;
    };
    tag(256, 4, 1, this.width);
    tag(257, 4, 1, this.height);
    tag(258, 3, channels, channels === 1 ? 8 : bits);
    tag(259, 3, 1, this.compression === 'deflate' ? 8 : 1); // lossless Adobe Deflate or raw
    tag(262, 3, 1, this.space === 'CMYK' ? 5 : this.space === 'RGB' ? 2 : 1);
    tag(274, 3, 1, 1); // top-left origin
    tag(277, 3, 1, channels);
    tag(282, 5, 1, xResolution);
    tag(283, 5, 1, yResolution);
    tag(284, 3, 1, 1); // chunky/interleaved RGB
    tag(296, 3, 1, 2); // inches
    tag(322, 4, 1, this.tileWidth);
    tag(323, 4, 1, this.tileHeight);
    tag(324, 4, this.tileCount, this.tileCount > 1 ? arrays : this.dataOffset);
    tag(325, 4, this.tileCount, this.tileCount > 1 ? arrays + this.tileCount * 4 : this.tiles[0].size);
    if (this.space === 'CMYK') {
      tag(332, 3, 1, 1);
      tag(334, 3, 1, 4);
    }
    if (this.profile) {
      tag(34675, 7, this.profile.length, icc);
      header.set(this.profile, icc);
    }
    if (channels > 1) {
      for (let i = 0; i < channels; i++) {
        view.setUint16(bits + 2 * i, 8, true);
      }
    }
    for (const [offset, dpi] of [
      [xResolution, this.dpiX],
      [yResolution, this.dpiY],
    ] as const) {
      view.setUint32(offset, dpi[0], true);
      view.setUint32(offset + 4, dpi[1], true);
    }
    if (this.tileCount > 1) {
      for (let i = 0; i < this.tileCount; i++) {
        view.setUint32(arrays + i * 4, this.tileOffsets[i], true);
        view.setUint32(arrays + (this.tileCount + i) * 4, this.tiles[i].size, true);
      }
    }
    const parts: BlobPart[] = [header];
    const padding = new Blob([new Uint8Array(1)]);
    for (const tile of this.tiles) {
      parts.push(tile);
      if (tile.size % 2) {
        parts.push(padding);
      }
    }
    const result = new Blob(parts, { type: 'image/tiff' });
    this.dispose();
    return result;
  }

  dispose(): void {
    this.tiles = [];
    this.tileOffsets = [];
    this.closed = true;
  }
}
