import { ValueError } from './errors.js';

export type PageUnit = 'mm' | 'cm' | 'in' | 'pt';
/** Physical output page size. Changing the page never scales the artwork. */
export interface PageSize { width: number; height: number; unit?: PageUnit; }
/** Writer coordinates use points (1/72 inch), independently of API input units. */
export interface PageSizePoints { width: number; height: number; }

const POINTS_PER_UNIT: Record<PageUnit, number> = { mm: 72 / 25.4, cm: 72 / 2.54, in: 72, pt: 1 };

export function normalizePageSize(pageSize: PageSize): PageSizePoints {
  if (!pageSize || typeof pageSize !== 'object' || Array.isArray(pageSize)) {
    throw new ValueError('pageSize 必须包含页面宽度 width 和高度 height');
  }
  const unit = pageSize.unit === undefined ? 'mm' : pageSize.unit;
  if (typeof unit !== 'string' || !Object.prototype.hasOwnProperty.call(POINTS_PER_UNIT, unit)) {
    throw new ValueError('页面尺寸单位只能是 mm、cm、in 或 pt');
  }
  const factor = POINTS_PER_UNIT[unit];
  const dimensions = [pageSize.width, pageSize.height];
  if (dimensions.some(value => typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || !Number.isFinite(value * factor))) {
    throw new ValueError('页面宽度和高度必须同时提供，且均为有限正数');
  }
  return { width: pageSize.width * factor, height: pageSize.height * factor };
}

/** Reject partial numbers, hexadecimal notation, Infinity and implicit empty zero. */
export function parsePageDimension(value: string): number {
  if (!/^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) {
    throw new ValueError(`页面尺寸必须是正数，收到 '${value}'`);
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new ValueError(`页面尺寸必须是有限正数，收到 '${value}'`);
  return number;
}
