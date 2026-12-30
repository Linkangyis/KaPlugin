import { EditorError, type CutLayout, type Project } from '../core/types';
import { offsetProfile, placementPoint, validateManufacturing } from './model';
import { getPartStockId, getSheetManufacturing, getSheetStockId } from './stocks';

const POINTS_PER_MM = 72 / 25.4;
const number = (value: number) => {
  if (!Number.isFinite(value)) {
    throw new EditorError('INVALID_LAYOUT', '切割路径坐标必须是有限数值');
  }
  return String(Number(value.toFixed(6)));
};

/** DSC strings are ASCII, with UTF-8 bytes represented by PostScript octal escapes. */
function psString(value: string): string {
  let result = '(';
  for (const byte of new TextEncoder().encode(value)) {
    result +=
      byte < 32 || byte > 126
        ? `\\${byte.toString(8).padStart(3, '0')}`
        : byte === 40 || byte === 41 || byte === 92
          ? `\\${String.fromCharCode(byte)}`
          : String.fromCharCode(byte);
  }
  return result + ')';
}

/**
 * Editable legacy Illustrator 5 vector syntax with a self-contained PostScript
 * prolog. This is not the proprietary PDF/PGF AI format introduced in AI 9.
 * Based on Adobe Developer Support's AI File Format Specification (1998),
 * sections 2 (DSC/art size), 5.3 (m/L/s), 5.4 (K), 9 (Lb/Ln/LB), and 21.1.5.
 * Original: https://partners.adobe.com/public/developer/en/illustrator/sdk/AI7FileFormat.pdf
 * Archived Adobe-authored PDF: https://13thmonkey.org/documentation/fonts/AI7FileFormat.pdf
 * The tiny prolog below is our own implementation, not Adobe's licensed procsets.
 */
export function sheetAI(project: Project, layout: CutLayout, sheet: number): string {
  const stockId = getSheetStockId(layout, sheet);
  const settings = getSheetManufacturing(project, layout, sheet);
  validateManufacturing(settings);
  const placements = layout.placements.filter((placement) => placement.sheet === sheet);
  if (!placements.length) {
    throw new EditorError('EMPTY_SHEET', `第 ${sheet + 1} 板没有切割零件`);
  }
  const width = settings.sheetWidth * POINTS_PER_MM;
  const height = settings.sheetHeight * POINTS_PER_MM;
  const parts = new Map(project.parts.map((part) => [part.id, part]));
  const used = new Set<string>();
  const paths: string[] = [];
  for (const placement of placements) {
    const part = parts.get(placement.partId);
    if (!part) {
      throw new EditorError('INVALID_LAYOUT_REFERENCE', '拼板引用已删除的零件');
    }
    if (getPartStockId(part) !== stockId) {
      throw new EditorError('LAYOUT_STOCK_MISMATCH', `${part.code} 的板材与第 ${sheet + 1} 板不一致`);
    }
    if (used.has(part.id)) {
      throw new EditorError('DUPLICATE_PLACEMENT', `${part.code} 在第 ${sheet + 1} 板重复排版，不能重复切割`);
    }
    used.add(part.id);
    if (![placement.x, placement.y].every(Number.isFinite) || ![0, 90].includes(placement.rotation)) {
      throw new EditorError('INVALID_LAYOUT', `${part.code} 的拼板坐标或旋转无效`);
    }
    for (const ring of offsetProfile(part, settings.process === 'laser' ? settings.kerf / 2 : 0)) {
      paths.push(`% KaPluginPart: ${psString(part.id)} ${psString(part.code)}`);
      for (let index = 0; index < ring.length; index++) {
        const [x, y] = placementPoint(part, placement, ring[index]);
        if (
          x < -0.0001 ||
          y < -0.0001 ||
          x > settings.sheetWidth + 0.0001 ||
          y > settings.sheetHeight + 0.0001
        ) {
          throw new EditorError('LAYOUT_OUT_OF_BOUNDS', `${part.code} 刀线超过板材边界`);
        }
        paths.push(
          `${number(x * POINTS_PER_MM)} ${number((settings.sheetHeight - y) * POINTS_PER_MM)} ${index ? 'L' : 'm'}`,
        );
      }
      // Lowercase s closes AND strokes. No fill, labels, register marks or board rectangle.
      paths.push('s');
    }
  }

  return [
    '%!PS-Adobe-3.0 EPSF-3.0',
    '%%Creator: KaPlugin Editor (Adobe Illustrator 5 compatible)',
    `%%Title: (CUT / Sheet ${sheet + 1})`,
    `%%BoundingBox: 0 0 ${Math.ceil(width)} ${Math.ceil(height)}`,
    `%%HiResBoundingBox: 0 0 ${number(width)} ${number(height)}`,
    '%%Pages: 1',
    '%%DocumentData: Clean7Bit',
    '%%LanguageLevel: 2',
    '%%DocumentProcessColors: Magenta Yellow',
    '%%DocumentSuppliedResources: procset KaPlugin_AI_CUT 1.0 0',
    '%AI5_FileFormat 1.1',
    '%AI3_ColorUsage: Color',
    '%AI3_DocumentPreview: None',
    `%AI3_TileBox: 0 0 ${number(width)} ${number(height)}`,
    `%AI5_ArtSize: ${number(width)} ${number(height)}`,
    '%AI5_RulerUnits: 1',
    '%AI5_NumLayers: 1',
    '%%KaPluginTextEncoding: UTF-8 bytes in PostScript octal escapes',
    `%%KaPluginProject: ${psString(project.name)}`,
    `%%KaPluginStock: ${psString(stockId ?? 'default')} ${psString(settings.materialName)}`,
    `%%KaPluginSheetMM: ${number(settings.sheetWidth)} ${number(settings.sheetHeight)}`,
    `%%KaPluginKerfMM: ${number(settings.process === 'laser' ? settings.kerf : 0)}`,
    '%%EndComments',
    '%%BeginProlog',
    '%%BeginResource: procset KaPlugin_AI_CUT 1.0 0',
    '/KaPlugin_AI_CUT 20 dict dup begin',
    '/m {moveto} bind def',
    '/L {lineto} bind def',
    '/s {closepath stroke} bind def',
    '/K {setcmykcolor} bind def',
    '/w {setlinewidth} bind def',
    '/j {setlinejoin} bind def',
    '/J {setlinecap} bind def',
    '/M {setmiterlimit} bind def',
    '/d {setdash} bind def',
    '/Lb {10 {pop} repeat} bind def',
    '/Ln {pop} bind def',
    '/LB {} bind def',
    'end def',
    '%%EndResource',
    '%%EndProlog',
    '%%BeginSetup',
    'KaPlugin_AI_CUT begin',
    '%%EndSetup',
    '%%Page: 1 1',
    '%AI5_BeginLayer',
    '1 1 1 1 0 0 1 255 0 0 Lb',
    '(CUT) Ln',
    '0 1 1 0 K',
    // Physical width is .01 mm; the centre line is the actual compensated cut.
    `${number(0.01 * POINTS_PER_MM)} w`,
    '0 j',
    '0 J',
    '10 M',
    '[] 0 d',
    ...paths,
    'LB',
    '%AI5_EndLayer',
    '%%PageTrailer',
    'showpage',
    '%%Trailer',
    'end',
    '%%EOF',
    '',
  ].join('\n');
}
