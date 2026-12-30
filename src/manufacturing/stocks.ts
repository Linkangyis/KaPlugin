import {
  EditorError,
  type BoardStock,
  type CutLayout,
  type ManufacturingSettings,
  type Part,
  type Project,
} from '../core/types';

export const DEFAULT_MANUFACTURING: ManufacturingSettings = {
  process: 'die-cut',
  sheetWidth: 600,
  sheetHeight: 450,
  margin: 12,
  spacing: 8,
  bleed: 3,
  kerf: 0,
  fitClearance: 0.15,
  minFeature: 1,
  minBridge: 2,
  printDpi: 300,
  duplexFlip: 'long-edge',
  registrationMarks: true,
  allowRotation: true,
  materialName: '印刷裱灰板',
  materialThickness: 2,
  partLabels: true,
  labelFontSizeMm: 2.5,
};
/** Defaults are resolved without mutating old projects. Custom stocks hold independent complete settings. */
export const getManufacturing = (project: Project): ManufacturingSettings => ({
  ...DEFAULT_MANUFACTURING,
  materialThickness: project.settings.defaultThickness,
  fitClearance: project.settings.clearance,
  ...project.manufacturing,
});
export const getPartStockId = (part: Part): string | null => part.stockId ?? null;
export function getBoardStock(project: Project, stockId: string): BoardStock {
  const stock = project.stocks?.find((item) => item.id === stockId);
  if (!stock) {
    throw new EditorError('INVALID_REFERENCE', `板材不存在：${stockId}`, { stockId });
  }
  return stock;
}
export function getStockManufacturing(project: Project, stockId?: string | null): ManufacturingSettings {
  return stockId == null
    ? getManufacturing(project)
    : { ...DEFAULT_MANUFACTURING, ...getBoardStock(project, stockId).manufacturing };
}
export const getPartManufacturing = (project: Project, part: Part): ManufacturingSettings =>
  getStockManufacturing(project, getPartStockId(part));
export function getSheetStockId(layout: CutLayout, sheet: number): string | null {
  if (!Number.isInteger(sheet) || sheet < 0 || sheet >= layout.sheetCount) {
    throw new EditorError('INVALID_ARGUMENT', '排版页码超出范围', { sheet, sheetCount: layout.sheetCount });
  }
  if (layout.sheetStockIds && layout.sheetStockIds.length !== layout.sheetCount) {
    throw new EditorError('INVALID_REFERENCE', '排版板材列表必须与纸张数量一致');
  }
  return layout.sheetStockIds?.[sheet] ?? null;
}
export const getSheetManufacturing = (
  project: Project,
  layout: CutLayout,
  sheet: number,
): ManufacturingSettings => getStockManufacturing(project, getSheetStockId(layout, sheet));
