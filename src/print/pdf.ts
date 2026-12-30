import { spaces, type Space } from './color';
const pt = (mm: number) => Number(((mm * 72) / 25.4).toFixed(7));
type Page = { width: number; height: number; images: string[]; operations: string[] };

/** Lossless image-only pages. Write binary streams with byte offsets, no canvas/JPEG colour conversion. */
export class PrintPDF {
  private parts: BlobPart[] = [];
  private size = 0;
  private offsets = [0, 0, 0];
  private pages: number[] = [];
  private page?: Page;
  private color: string;
  private intent = '';
  private space: Space;
  constructor(space: Space, profile?: Uint8Array<ArrayBuffer>) {
    this.space = space;
    this.append('%PDF-1.7\n');
    this.append(new Uint8Array([37, 226, 227, 207, 211, 10]));
    this.color = '/Device' + space;
    if (profile) {
      const id = this.stream('/N ' + spaces[space] + ' /Alternate ' + this.color, new Blob([profile]));
      this.color = '[/ICCBased ' + id + ' 0 R]';
      if (space === 'CMYK') {
        const intent = this.object(
          '<< /Type /OutputIntent /S /GTS_PDFX /OutputConditionIdentifier (Custom) /DestOutputProfile ' +
            id +
            ' 0 R >>',
        );
        this.intent = ' /OutputIntents [' + intent + ' 0 R]';
      }
    }
  }
  private append(part: string | Blob | Uint8Array<ArrayBuffer>) {
    this.parts.push(part);
    this.size += typeof part === 'string' ? part.length : part instanceof Blob ? part.size : part.length;
  }
  private start(id = this.offsets.length) {
    this.offsets[id] = this.size;
    this.append(id + ' 0 obj\n');
    return id;
  }
  private object(body: string, id?: number) {
    const index = this.start(id);
    this.append(body + '\nendobj\n');
    return index;
  }
  private stream(attrs: string, data: Blob) {
    const id = this.start();
    this.append('<< ' + attrs + ' /Length ' + data.size + ' >>\nstream\n');
    this.append(data);
    this.append('\nendstream\nendobj\n');
    return id;
  }
  begin(width: number, height: number) {
    if (this.page) {
      throw Error('上一张印刷页尚未完成。');
    }
    this.page = { width, height, images: [], operations: [] };
  }
  async tile(
    pixels: Uint8Array<ArrayBuffer>,
    width: number,
    height: number,
    box: { x: number; y: number; w: number; h: number },
  ) {
    const page = this.page;
    if (!page || pixels.length !== width * height * spaces[this.space]) {
      throw Error('PDF 图块大小或通道不符。');
    }
    const raw = new Blob([pixels]);
    const encoded = await new Response(raw.stream().pipeThrough(new CompressionStream('deflate'))).blob();
    const image = this.stream(
      [
        '/Type /XObject /Subtype /Image /Width ' + width + ' /Height ' + height,
        '/ColorSpace ' + this.color + ' /BitsPerComponent 8 /Filter /FlateDecode /Interpolate false',
      ].join(' '),
      encoded,
    );
    const key = '/Im' + page.images.length;
    page.images.push(key + ' ' + image + ' 0 R');
    page.operations.push(
      `q ${pt(box.w)} 0 0 ${pt(box.h)} ${pt(box.x)} ${pt(page.height - box.y - box.h)} cm ${key} Do Q\n`,
    );
  }
  end() {
    const page = this.page;
    if (!page?.images.length) {
      throw Error('印刷页为空。');
    }
    const content = this.stream('', new Blob(page.operations));
    this.pages.push(
      this.object(
        [
          '<< /Type /Page /Parent 2 0 R',
          `/MediaBox [0 0 ${pt(page.width)} ${pt(page.height)}]`,
          '/Resources << /XObject << ' + page.images.join(' ') + ' >> >>',
          '/Contents ' + content + ' 0 R >>',
        ].join(' '),
      ),
    );
    this.page = undefined;
  }
  finish() {
    if (this.page || !this.pages.length) {
      throw Error('印刷 PDF 未完成。');
    }
    this.object(
      '<< /Type /Pages /Count ' +
        this.pages.length +
        ' /Kids [' +
        this.pages.map((id) => id + ' 0 R').join(' ') +
        '] >>',
      2,
    );
    this.object('<< /Type /Catalog /Pages 2 0 R' + this.intent + ' >>', 1);
    const xref = this.size;
    this.append('xref\n0 ' + this.offsets.length + '\n0000000000 65535 f \n');
    for (const pos of this.offsets.slice(1)) {
      this.append(String(pos).padStart(10, '0') + ' 00000 n \n');
    }
    this.append(
      'trailer\n<< /Size ' + this.offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n',
    );
    return new Blob(this.parts, { type: 'application/pdf' });
  }
}
