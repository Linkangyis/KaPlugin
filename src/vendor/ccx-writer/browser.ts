/**
 * Offline browser adapter for ccx-writer-ts 0.2.0.
 * Derived from its convertSvg entry point; SPDX-License-Identifier: AGPL-3.0-or-later.
 * See LICENSE, NOTICE and README.md in this directory.
 */
import { parseSvg } from './core/svg.js';
import { writeCmx } from './core/cmx.js';
import { normalizePageSize } from './core/page-size.js';
import { ValueError } from './core/errors.js';

export interface BrowserConvertOptions {
  pack: true;
  pageSize: { width: number; height: number; unit: 'mm' };
}

/**
 * Writes packed CDRX (CMX/CCX exchange data), not a modern native CDR document.
 * The SVG is converted at its physical scale; the explicit sheet dimensions are
 * stored in the 32-bit BeginPage record. No external service or Node runtime.
 */
export function convertSvg(source: string, options: BrowserConvertOptions): Uint8Array {
  if (typeof source !== 'string') throw new ValueError('SVG source must be a string');
  if (!options || options.pack !== true || options.pageSize?.unit !== 'mm') {
    throw new ValueError('Browser CDR export requires pack:true and a page size in millimetres');
  }
  const pageSize = normalizePageSize(options.pageSize);
  const bytes = writeCmx(parseSvg(source, { uc2_compat: false, preserveSvg: true }), {
    bits: 32, uc2Compat: false, pack: true, preserveSvg: true, pageSize,
  });
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
