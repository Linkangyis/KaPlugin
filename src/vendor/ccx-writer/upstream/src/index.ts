import { readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import { parseSvg } from './svg.js';
import { writeCmx } from './cmx.js';
import { ValueError } from './errors.js';
import { decodeSvgBytes } from './svg-encoding.js';
import { normalizePageSize, type PageSize } from './page-size.js';

export { ValueError, NotImplementedError, ConversionError } from './errors.js';
export { prepare, prepareSvg, flatten, normalize } from './svgprep.js';
export type { SvgDocument, ShapeNode, Curve, Group, Layer } from './types.js';
export type { PageSize, PageUnit } from './page-size.js';
export interface ConvertOptions {
  /** Omitted: .cdr compresses, .cmx does not; buffers default to uncompressed. */
  pack?: boolean | null;
  bits?: 16 | 32;
  uc2Compat?: boolean;
  /** Python-compatible spelling. */
  uc2_compat?: boolean;
  /** Store SVG paper dimensions; use Python-compatible curves (32-bit only). */
  preserveSvg?: boolean;
  /** Output page dimensions; defaults to mm. Preserves artwork size and top-left placement; enables preserveSvg. */
  pageSize?: PageSize;
}
function validated(options:ConvertOptions){
  const uc2Compat=options.uc2Compat??options.uc2_compat??false;
  const bits=options.bits??(uc2Compat?16:32);
  if(![16,32].includes(bits)||uc2Compat&&bits!==16)throw new ValueError(`bits 只能是 16 或 32(兼容模式只有 16):${bits}`);
  const pageSize=options.pageSize===undefined?undefined:normalizePageSize(options.pageSize);
  const preserveSvg=pageSize!==undefined||(options.preserveSvg??false);
  if(preserveSvg&&(bits!==32||uc2Compat))throw new ValueError('保留 SVG 页面和几何或指定页面尺寸需要 32 位输出，不能与 --cmx16 或 --uc2-compat 同用');
  return {bits,uc2Compat,pack:options.pack??false,preserveSvg,pageSize};
}
function convertValidated(source:string|Buffer,opts:ReturnType<typeof validated>):Buffer {
  return writeCmx(parseSvg(Buffer.isBuffer(source)?decodeSvgBytes(source):source,{uc2_compat:opts.uc2Compat,preserveSvg:opts.preserveSvg}),opts);
}
/** Convert in memory using only JavaScript. No Python process or installation is used. */
export function convertSvg(source:string|Buffer,options:ConvertOptions={}):Buffer {
  const opts=validated(options);
  return convertValidated(source,opts);
}
/** Synchronous counterpart of Python convert(svg_path, out_path, ...). */
export function convert(svgPath:string,outPath:string,options:ConvertOptions={}):string {
  let pack=options.pack;
  if(pack===undefined||pack===null){
    const ext=extname(outPath).toLowerCase();
    if(ext!=='.cdr'&&ext!=='.cmx')throw new ValueError(`输出扩展名只能是 .cdr 或 .cmx,收到 '${ext}'`);
    pack=ext==='.cdr';
  }
  // Validate before reading, matching the reference's option-error precedence.
  const opts=validated({...options,pack});
  const output=convertValidated(readFileSync(svgPath),opts);
  writeFileSync(outPath,output);
  return outPath;
}
