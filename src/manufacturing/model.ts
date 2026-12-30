import { linkDiagnostics } from '../projection/links';
import ClipperLib from 'clipper-lib';
import type {
  Project,
  Part,
  Vec2,
  ManufacturingSettings,
  CutLayout,
  SheetPlacement,
  Diagnostic,
} from '../core/types';
import { EditorError } from '../core/types';
import { normalizeProfile, jointCheck } from '../core/geometry';
import {
  labelPackingMargin,
  planPrintLabels,
  printLabelSize,
  PRINT_LABEL_GAP_MM,
  type LabelEnvelope,
  type PrintLabel,
} from './print-labels';
import {
  getManufacturing,
  getPartManufacturing,
  getPartStockId,
  getSheetManufacturing,
  getSheetStockId,
  getStockManufacturing,
} from './stocks';
export { DEFAULT_MANUFACTURING, getManufacturing } from './stocks';
export const box = (p: Part) => {
  const x = Math.min(...p.outline.map((v) => v[0]));
  const y = Math.min(...p.outline.map((v) => v[1]));
  return {
    x,
    y,
    w: Math.max(...p.outline.map((v) => v[0])) - x,
    h: Math.max(...p.outline.map((v) => v[1])) - y,
  };
};
export function validateManufacturing(m: ManufacturingSettings) {
  for (const k of ['sheetWidth', 'sheetHeight', 'printDpi', 'materialThickness'] as const) {
    if (!Number.isFinite(m[k]) || m[k] <= 0) {
      throw new EditorError('INVALID_MANUFACTURING', `${k} 必须大于0`);
    }
  }
  for (const k of [
    'margin',
    'spacing',
    'bleed',
    'kerf',
    'fitClearance',
    'minFeature',
    'minBridge',
  ] as const) {
    if (!Number.isFinite(m[k]) || m[k] < 0) {
      throw new EditorError('INVALID_MANUFACTURING', `${k} 不能小于0`);
    }
  }
  if (
    m.sheetWidth > 3000 ||
    m.sheetHeight > 3000 ||
    m.printDpi > 600 ||
    m.printDpi < 72 ||
    m.margin * 2 >= Math.min(m.sheetWidth, m.sheetHeight)
  ) {
    throw new EditorError('INVALID_MANUFACTURING', '纸张、边距或分辨率超过可用范围');
  }
  if (m.partLabels !== undefined && typeof m.partLabels !== 'boolean') {
    throw new EditorError('INVALID_MANUFACTURING', '印刷旁注编号开关必须是布尔值');
  }
  if (
    m.labelFontSizeMm !== undefined &&
    (!Number.isFinite(m.labelFontSizeMm) || m.labelFontSizeMm < 1.5 || m.labelFontSizeMm > 8)
  ) {
    throw new EditorError('INVALID_MANUFACTURING', '印刷编号字号必须在 1.5–8 mm 之间');
  }
  if (m.process === 'die-cut' && m.kerf !== 0) {
    throw new EditorError('INVALID_MANUFACTURING', '模切模式的刀缝补偿应为0；使用试插间隙控制配合');
  }
}
export function packSheets(project: Project): CutLayout {
  // Stock identity is significant even when two boards have the same thickness.
  // Finish the entire stock group before moving to another physical sheet type.
  const groups = new Map<string | null, Part[]>();
  for (const p of project.parts) {
    const stockId = getPartStockId(p);
    const group = groups.get(stockId);
    if (group) {
      group.push(p);
    } else {
      groups.set(stockId, [p]);
    }
  }
  const placements: SheetPlacement[] = [];
  const sheetStockIds: Array<string | null> = [];
  validateManufacturing(getManufacturing(project));
  for (const [stockId, parts] of groups) {
    const m = getStockManufacturing(project, stockId);
    validateManufacturing(m);
    const sorted = [...parts].sort((a, b) => Math.max(box(b).w, box(b).h) - Math.max(box(a).w, box(a).h));
    const labelsEnabled = m.partLabels !== false;
    const margin = labelsEnabled ? labelPackingMargin(m) : m.margin;
    const cellGap = Math.max(m.spacing, labelsEnabled ? PRINT_LABEL_GAP_MM : 0);
    let sheet = sheetStockIds.length;
    let x = margin;
    let y = margin;
    let row = 0;
    sheetStockIds.push(stockId);
    for (const p of sorted) {
      const b = box(p);
      const padding = productionPadding(p, m);
      const label = printLabelSize(p.code, m.labelFontSizeMm ?? 2.5);
      const band = labelsEnabled ? label.h + PRINT_LABEL_GAP_MM : 0;
      const choices: Array<0 | 90> = m.allowRotation ? [0, 90] : [0];
      const dims = (r: 0 | 90) => ({
        w: Math.max((r ? b.h : b.w) + 2 * padding, labelsEnabled ? label.w : 0),
        h: (r ? b.w : b.h) + 2 * padding + band,
      });
      let rotation = choices.find(
        (r) => dims(r).w <= m.sheetWidth - 2 * margin && dims(r).h <= m.sheetHeight - 2 * margin,
      );
      if (rotation === undefined) {
        throw new EditorError(
          'PART_EXCEEDS_SHEET',
          `${p.code} 连同出血、刀缝补偿${labelsEnabled ? '和旁注编号留白' : ''}后超过可用板材尺寸，请放大板材或拆分零件`,
        );
      }
      const fitsCurrent = choices.filter(
        (r) => x + dims(r).w <= m.sheetWidth - margin && y + dims(r).h <= m.sheetHeight - margin,
      );
      if (fitsCurrent.length) {
        rotation = fitsCurrent.sort((a, b) => dims(a).h - dims(b).h)[0];
      }
      const d = dims(rotation);
      if (x + d.w > m.sheetWidth - margin) {
        x = margin;
        y += row + cellGap;
        row = 0;
      }
      if (y + d.h > m.sheetHeight - margin) {
        sheet++;
        sheetStockIds.push(stockId);
        x = margin;
        y = margin;
        row = 0;
      }
      placements.push({
        partId: p.id,
        sheet,
        x: x + (d.w - ((rotation ? b.h : b.w) + 2 * padding)) / 2 + padding,
        y: y + band + padding,
        rotation,
      });
      x += d.w + cellGap;
      row = Math.max(row, d.h);
    }
  }
  const layout: CutLayout = {
    placements,
    sheetCount: sheetStockIds.length,
    sourceRevision: project.revision,
    sheetStockIds,
  };
  const labels = getPrintLabels(project, layout);
  if (labels.diagnostics.length) {
    throw new EditorError(labels.diagnostics[0].code, labels.diagnostics[0].message, labels.diagnostics);
  }
  return layout;
}
export function placementPoint(p: Part, placement: SheetPlacement, point: Vec2): Vec2 {
  const b = box(p);
  const x = point[0] - b.x;
  const y = b.y + b.h - point[1];
  return placement.rotation === 90
    ? [placement.x + b.h - y, placement.y + x]
    : [placement.x + x, placement.y + y];
}
export function offsetProfile(part: Part, delta: number): Vec2[][] {
  return offsetProfileInternal(part, delta, true);
}
/** Printed bleed may legitimately cover a small hole; this helper must never be used for cutting paths. */
export function offsetArtworkProfile(part: Part, bleed: number): Vec2[][] {
  if (!Number.isFinite(bleed) || bleed < 0) {
    throw new EditorError('INVALID_ARGUMENT', '印刷出血必须为非负毫米数值');
  }
  return offsetProfileInternal(part, bleed, false);
}
function offsetProfileInternal(part: Part, delta: number, preserveTopology: boolean): Vec2[][] {
  if (!Number.isFinite(delta)) {
    throw new EditorError('INVALID_ARGUMENT', '刀缝补偿值必须为有限毫米数值');
  }
  const profile = normalizeProfile(part);
  if (delta === 0) {
    return [profile.outline, ...profile.holes];
  }
  const SCALE = 10000;
  const paths = [profile.outline, ...profile.holes].map((r, i) => {
    let p = r.map((v) => ({ X: Math.round(v[0] * SCALE), Y: Math.round(v[1] * SCALE) }));
    if (ClipperLib.Clipper.Orientation(p) !== (i === 0)) {
      p = p.reverse();
    }
    return p;
  });
  const offset = new ClipperLib.ClipperOffset(2, 0.02 * SCALE);
  offset.AddPaths(paths, ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon);
  const result: any[] = [];
  offset.Execute(result, delta * SCALE);
  if (!result.length) {
    throw new EditorError('KERF_COLLAPSE', `${part.code} 在补偿后消失`);
  }
  const outers = result.filter((r) => ClipperLib.Clipper.Orientation(r));
  const holes = result.filter((r) => !ClipperLib.Clipper.Orientation(r));
  if (preserveTopology && (outers.length !== 1 || holes.length !== profile.holes.length)) {
    throw new EditorError(
      'KERF_TOPOLOGY_CHANGE',
      `${part.code} 补偿改变了连通区域或孔洞数量；请调整刀缝或几何后重新生成`,
      {
        before: { components: 1, holes: profile.holes.length },
        after: { components: outers.length, holes: holes.length },
        delta,
      },
    );
  }
  const points = (r: any[]) => r.map((v) => [v.X / SCALE, v.Y / SCALE] as Vec2);
  if (!preserveTopology) {
    return [...outers, ...holes].map(points);
  }
  try {
    const checked = normalizeProfile({ outline: points(outers[0]), holes: holes.map(points) });
    return [checked.outline, ...checked.holes];
  } catch (error) {
    throw new EditorError('KERF_TOPOLOGY_CHANGE', `${part.code} 补偿后轮廓接触或自交`, {
      cause: (error as Error).message,
    });
  }
}
/** Conservative envelope: at least bleed/kerf radius, also includes actual acute-corner miter extension. */
export function productionPadding(part: Part, m: ManufacturingSettings) {
  const radius = m.process === 'laser' ? m.kerf / 2 : 0;
  const b = box(part);
  const paths = [...offsetProfile(part, radius), ...offsetArtworkProfile(part, m.bleed)];
  const points = paths.flat();
  return Math.max(
    m.bleed,
    radius,
    b.x - Math.min(...points.map((p) => p[0])),
    Math.max(...points.map((p) => p[0])) - (b.x + b.w),
    b.y - Math.min(...points.map((p) => p[1])),
    Math.max(...points.map((p) => p[1])) - (b.y + b.h),
  );
}
/** Shared print/preflight/preview ID coordinates; material artwork is never modified. */
export function getPrintLabels(
  project: Project,
  layout: CutLayout,
): { labels: PrintLabel[]; diagnostics: Diagnostic[] } {
  const labels: PrintLabel[] = [];
  const diagnostics: Diagnostic[] = [];
  const parts = new Map(project.parts.map((part) => [part.id, part]));
  for (let sheet = 0; sheet < layout.sheetCount; sheet++) {
    let m: ManufacturingSettings;
    try {
      m = checkedSheetManufacturing(project, layout, sheet);
      validateManufacturing(m);
    } catch (error: any) {
      diagnostics.push({
        severity: 'error',
        code: error.code ?? 'INVALID_MANUFACTURING',
        message: error.message,
      });
      continue;
    }
    if (m.partLabels === false) {
      continue;
    }
    const envelopes: LabelEnvelope[] = [];
    for (const placement of layout.placements.filter((pl) => pl.sheet === sheet)) {
      const part = parts.get(placement.partId);
      if (!part) {
        continue;
      }
      try {
        const b = box(part);
        const padding = productionPadding(part, m);
        envelopes.push({
          partId: part.id,
          code: part.code,
          sheet: placement.sheet,
          x: placement.x - padding,
          y: placement.y - padding,
          w: (placement.rotation ? b.h : b.w) + 2 * padding,
          h: (placement.rotation ? b.w : b.h) + 2 * padding,
        });
      } catch (error: any) {
        diagnostics.push({
          severity: 'error',
          code: error.code ?? 'INVALID_GEOMETRY',
          message: error.message,
          partId: part.id,
        });
      }
    }
    const result = planPrintLabels(envelopes, m);
    labels.push(...result.labels);
    diagnostics.push(...result.diagnostics);
  }
  return { labels, diagnostics };
}
/** A direct cutting/preview export must not silently use another board's kerf or dimensions. */
export function checkedSheetManufacturing(
  project: Project,
  layout: CutLayout,
  sheet: number,
): ManufacturingSettings {
  const stockId = getSheetStockId(layout, sheet);
  const m = getSheetManufacturing(project, layout, sheet);
  for (const placement of layout.placements.filter((pl) => pl.sheet === sheet)) {
    const part = project.parts.find((p) => p.id === placement.partId);
    if (!part) {
      throw new EditorError('INVALID_LAYOUT_REFERENCE', '拼板引用已删除的零件');
    }
    if (getPartStockId(part) !== stockId) {
      throw new EditorError(
        'LAYOUT_STOCK_MISMATCH',
        `${part.code} 指定的板材与第 ${sheet + 1} 板不一致；不同板材不能混在同一块板上`,
        { partId: part.id, sheet, partStockId: getPartStockId(part), sheetStockId: stockId },
      );
    }
  }
  return m;
}
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
  );
export function registrationSVG(m: ManufacturingSettings) {
  if (!m.registrationMarks) {
    return '';
  }
  const inset = Math.max(3, m.margin / 2);
  return [
    [inset, inset],
    [m.sheetWidth - inset, inset],
    [inset, m.sheetHeight - inset],
    [m.sheetWidth - inset, m.sheetHeight - inset],
  ]
    .map(([x, y]) => `<path d="M${x - 2},${y}h4M${x},${y - 2}v4"/><circle cx="${x}" cy="${y}" r="1.25"/>`)
    .join('');
}
export function sheetSVG(project: Project, layout: CutLayout, sheet: number, preview = false) {
  const m = checkedSheetManufacturing(project, layout, sheet);
  const stockId = getSheetStockId(layout, sheet) ?? 'default';
  const stockInfo = escape(
    `Stock ${stockId} / ${m.materialName} / ${m.materialThickness} mm / ${m.sheetWidth} × ${m.sheetHeight} mm / ${m.process}`,
  );
  const paths: string[] = [];
  const labels: string[] = [];
  for (const placed of layout.placements.filter((p) => p.sheet === sheet)) {
    const part = project.parts.find((p) => p.id === placed.partId);
    if (!part) {
      continue;
    }
    const poly = offsetProfile(part, m.process === 'laser' ? m.kerf / 2 : 0);
    paths.push(
      `<path data-part-id="${escape(part.id)}" d="${poly
        .map(
          (r) =>
            'M' +
            r
              .map((p) =>
                placementPoint(part, placed, p)
                  .map((v) => +v.toFixed(4))
                  .join(','),
              )
              .join('L') +
            'Z',
        )
        .join(' ')}"/>`,
    );
  }
  if (preview) {
    for (const label of getPrintLabels(project, layout).labels.filter((item) => item.sheet === sheet)) {
      if (label.leader) {
        labels.push(
          `<path d="M${label.leader.from.join(',')}L${label.leader.to.join(',')}" fill="none" stroke="#444" stroke-width=".15"/>`,
        );
      }
      labels.push(
        `<text data-part-id="${escape(label.partId)}" x="${label.x + label.w / 2}" y="${label.y + label.h / 2}" text-anchor="middle" dominant-baseline="central" font-family="Consolas, Microsoft YaHei, monospace" font-size="${label.fontSizeMm}">${escape(label.code)}</text>`,
      );
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${m.sheetWidth}mm" height="${m.sheetHeight}mm" viewBox="0 0 ${m.sheetWidth} ${m.sheetHeight}"><title>${escape(project.name)} / Sheet ${sheet + 1} / ${stockInfo}</title><metadata>${stockInfo}; Nominal part geometry; ${m.process === 'laser' ? `toolpath compensated outward by kerf/2=${m.kerf / 2}mm` : 'die-cut, no kerf compensation'}; CUT layer only is cutting data.</metadata>${preview ? `<rect width="100%" height="100%" fill="#e0d3b4"/>` : ''}<g id="CUT" fill="${preview ? '#b8a176' : 'none'}" fill-rule="evenodd" stroke="#d32d2d" stroke-width="0.1">${paths.join('')}</g><g id="REGISTRATION" fill="none" stroke="#111" stroke-width=".2">${registrationSVG(m)}</g>${preview ? `<g id="LABELS" fill="#444">${labels.join('')}</g>` : ''}</svg>`;
}
export function sheetDXF(project: Project, layout: CutLayout, sheet: number) {
  const m = checkedSheetManufacturing(project, layout, sheet);
  const pairs: Array<string | number> = [
    0,
    'SECTION',
    2,
    'HEADER',
    9,
    '$ACADVER',
    1,
    'AC1027',
    9,
    '$INSUNITS',
    70,
    4,
    0,
    'ENDSEC',
    0,
    'SECTION',
    2,
    'TABLES',
    0,
    'TABLE',
    2,
    'LAYER',
    70,
    1,
    0,
    'LAYER',
    2,
    'CUT',
    70,
    0,
    62,
    1,
    6,
    'CONTINUOUS',
    0,
    'ENDTAB',
    0,
    'ENDSEC',
    0,
    'SECTION',
    2,
    'ENTITIES',
  ];
  for (const placed of layout.placements.filter((p) => p.sheet === sheet)) {
    const part = project.parts.find((p) => p.id === placed.partId)!;
    for (const ring of offsetProfile(part, m.process === 'laser' ? m.kerf / 2 : 0)) {
      pairs.push(0, 'LWPOLYLINE', 100, 'AcDbEntity', 8, 'CUT', 100, 'AcDbPolyline', 90, ring.length, 70, 1);
      for (const point of ring) {
        const [x, y] = placementPoint(part, placed, point);
        pairs.push(10, +x.toFixed(4), 20, +(m.sheetHeight - y).toFixed(4));
      }
    }
  }
  pairs.push(0, 'ENDSEC', 0, 'EOF');
  return pairs.join('\r\n') + '\r\n';
}
const segmentDistance = (p: Vec2, a: Vec2, b: Vec2) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
export const ringDistance = (a: Vec2[], b: Vec2[]) => {
  let distance = Infinity;
  for (const [points, edges] of [
    [a, b],
    [b, a],
  ]) {
    for (const p of points) {
      for (let i = 0; i < edges.length; i++) {
        distance = Math.min(distance, segmentDistance(p, edges[i], edges[(i + 1) % edges.length]));
      }
    }
  }
  return distance;
};
export function productionPreflight(
  project: Project,
  layout = project.layout,
  checkLegacyJoints = true,
): Diagnostic[] {
  const issues: Diagnostic[] = [];
  const add = (severity: Diagnostic['severity'], code: string, message: string, partId?: string) =>
    issues.push({ severity, code, message, partId });
  for (const stockId of [null, ...(project.stocks ?? []).map((stock) => stock.id)]) {
    try {
      validateManufacturing(getStockManufacturing(project, stockId));
    } catch (e: any) {
      add('error', e.code, e.message);
    }
  }
  if (!project.parts.length) {
    add('error', 'EMPTY_PROJECT', '工程没有可生产零件');
  }
  for (const p of project.parts) {
    let m: ManufacturingSettings;
    try {
      m = getPartManufacturing(project, p);
    } catch (e: any) {
      add('error', e.code, e.message, p.id);
      continue;
    }
    const b = box(p);
    if (Math.abs(p.thickness - m.materialThickness) > 0.001) {
      add(
        'error',
        'STOCK_THICKNESS_MISMATCH',
        `${p.code} 厚度 ${p.thickness} mm 与板材「${m.materialName}」${m.materialThickness} mm 不一致`,
        p.id,
      );
    }
    if (Math.min(b.w, b.h) < m.minFeature) {
      add('error', 'SMALL_PART', `${p.code} 最小尺寸低于 ${m.minFeature} mm`, p.id);
    }
    for (let hi = 0; hi < p.holes.length; hi++) {
      const h = p.holes[hi];
      const hw = Math.max(...h.map((v) => v[0])) - Math.min(...h.map((v) => v[0]));
      const hh = Math.max(...h.map((v) => v[1])) - Math.min(...h.map((v) => v[1]));
      if (Math.min(hw, hh) < m.minFeature) {
        add('warning', 'SMALL_HOLE', `${p.code} 孔 ${hi + 1} 的最小开口低于工艺建议值`, p.id);
      }
      const distance = ringDistance(h, p.outline);
      if (distance < m.minBridge) {
        add(
          'warning',
          'THIN_BRIDGE',
          `${p.code} 孔 ${hi + 1} 距外边缘约 ${distance.toFixed(2)} mm，需打样检查`,
          p.id,
        );
      }
      for (let previous = 0; previous < hi; previous++) {
        const gap = ringDistance(h, p.holes[previous]);
        if (gap < m.minBridge) {
          add(
            'warning',
            'THIN_BRIDGE',
            `${p.code} 孔 ${previous + 1} 与孔 ${hi + 1} 之间仅约 ${gap.toFixed(2)} mm，需打样检查`,
            p.id,
          );
        }
      }
    }
    if (m.process === 'laser' && m.kerf === 0) {
      add('warning', 'KERF_NOT_CALIBRATED', '激光刀缝当前为 0；请用校准试条实测');
    }
    try {
      offsetProfile(p, m.process === 'laser' ? m.kerf / 2 : 0);
    } catch (e: any) {
      add('error', e.code, e.message, p.id);
    }
  }
  const assigned = new Set(project.steps.flatMap((s) => s.partIds));
  for (const p of project.parts) {
    if (!assigned.has(p.id)) {
      add('warning', 'PART_WITHOUT_STEP', `${p.code} 尚未编入装配步骤`, p.id);
    }
  }
  if (checkLegacyJoints) {
    issues.push(...linkDiagnostics(project));
  }
  for (const joint of checkLegacyJoints ? project.joints : []) {
    try {
      const check = jointCheck(project, joint);
      if (joint.type === 'glue') {
        if (!check.anchorAligned) {
          issues.push({
            severity: 'error',
            code: 'JOINT_ALIGNMENT_FAILED',
            message: `${joint.name} 胶接锚点未贴合`,
            jointId: joint.id,
          });
        }
        continue;
      }
      if (joint.tab) {
        if (joint.type !== 'tab-slot') {
          issues.push({
            severity: 'error',
            code: 'JOINT_SECTION_UNSUPPORTED',
            message: `${joint.name} 的截面参数不属于已支持的正交插舌/闭槽连接`,
            jointId: joint.id,
          });
        } else if (
          !check.anchorAligned ||
          !check.orientationValid ||
          check.insertionDirectionValid !== true ||
          check.fitsSlot !== true ||
          check.passesThroughHost !== true
        ) {
          issues.push({
            severity: 'error',
            code: 'JOINT_FIT_FAILED',
            message: `${joint.name} 未通过插接检查：锚点${check.anchorAligned ? '已对齐' : '未对齐'}、方向${check.orientationValid && check.insertionDirectionValid ? '正确' : '错误'}、截面${check.fitsSlot ? '可通过' : '不匹配'}、深度${check.passesThroughHost ? '贯穿' : '不足'}。`,
            jointId: joint.id,
          });
        }
      } else {
        if (!check.anchorAligned || !check.orientationValid) {
          issues.push({
            severity: 'error',
            code: 'JOINT_ALIGNMENT_FAILED',
            message: `${joint.name} 锚点或板面方向不匹配`,
            jointId: joint.id,
          });
        }
        issues.push({
          severity: 'warning',
          code: 'JOINT_SECTION_UNVERIFIED',
          message: `${joint.name} 仅检查了锚点与板面方向，缺少插舌截面参数；槽宽、插入方向和贯穿深度未经完整验证，生产前需试插。`,
          jointId: joint.id,
        });
      }
    } catch (error) {
      issues.push({
        severity: 'error',
        code: 'INVALID_JOINT_REFERENCE',
        message: `${joint.name} 无法检查：${(error as Error).message}`,
        jointId: joint.id,
      });
    }
  }
  if (!layout) {
    add('error', 'MISSING_LAYOUT', '尚未生成生产拼板');
    return issues;
  }
  if (layout.sourceRevision !== project.revision) {
    add('error', 'LAYOUT_STALE', '工程版本与拼板来源不同，请重新拼板后再生产输出');
  }
  if (layout.sheetStockIds && layout.sheetStockIds.length !== layout.sheetCount) {
    add('error', 'INVALID_LAYOUT_STOCK', '拼板的板材列表长度与板数不一致，请重新拼板');
  }
  for (let sheet = 0; sheet < layout.sheetCount; sheet++) {
    try {
      getSheetManufacturing(project, layout, sheet);
    } catch (e: any) {
      add('error', 'INVALID_LAYOUT_STOCK', `第 ${sheet + 1} 板：${e.message}`);
    }
  }
  const seen = new Set<string>();
  const rects: Array<{ id: string; sheet: number; x: number; y: number; w: number; h: number }> = [];
  for (const pl of layout.placements) {
    const part = project.parts.find((p) => p.id === pl.partId);
    if (!part) {
      add('error', 'INVALID_LAYOUT_REFERENCE', '拼板引用已删除的零件');
      continue;
    }
    if (seen.has(part.id)) {
      add('error', 'DUPLICATE_LAYOUT_PART', `${part.code} 在拼板中重复出现`, part.id);
    }
    seen.add(part.id);
    let m: ManufacturingSettings;
    try {
      m = getSheetManufacturing(project, layout, pl.sheet);
      if (getPartStockId(part) !== getSheetStockId(layout, pl.sheet)) {
        add(
          'error',
          'LAYOUT_STOCK_MISMATCH',
          `${part.code} 指定的板材与第 ${pl.sheet + 1} 板不一致；请按板材重新拼板`,
          part.id,
        );
      }
    } catch (e: any) {
      add('error', 'INVALID_LAYOUT_STOCK', `${part.code} 的拼板板材无效：${e.message}`, part.id);
      continue;
    }
    let padding: number;
    try {
      padding = productionPadding(part, m);
    } catch (e: any) {
      add('error', e.code ?? 'INVALID_GEOMETRY', e.message, part.id);
      continue;
    }
    const b = box(part);
    const r = {
      id: part.id,
      sheet: pl.sheet,
      x: pl.x - padding,
      y: pl.y - padding,
      w: (pl.rotation ? b.h : b.w) + 2 * padding,
      h: (pl.rotation ? b.w : b.h) + 2 * padding,
    };
    if (
      !Number.isInteger(pl.sheet) ||
      pl.sheet < 0 ||
      pl.sheet >= layout.sheetCount ||
      r.x < m.margin - 0.001 ||
      r.y < m.margin - 0.001 ||
      r.x + r.w > m.sheetWidth - m.margin + 0.001 ||
      r.y + r.h > m.sheetHeight - m.margin + 0.001
    ) {
      add('error', 'LAYOUT_OUT_OF_BOUNDS', `${part.code} 出血或补偿刀线超出板材有效范围`, part.id);
    }
    for (const prev of rects) {
      if (prev.sheet === r.sheet) {
        const overlap =
          r.x < prev.x + prev.w - 0.001 &&
          r.x + r.w > prev.x + 0.001 &&
          r.y < prev.y + prev.h - 0.001 &&
          r.y + r.h > prev.y + 0.001;
        if (overlap) {
          add(
            'error',
            'LAYOUT_OVERLAP',
            `${part.code} 与 ${project.parts.find((p) => p.id === prev.id)?.code} 的出血或补偿刀线范围重叠`,
            part.id,
          );
        } else {
          const dx = Math.max(prev.x - r.x - r.w, r.x - prev.x - prev.w, 0);
          const dy = Math.max(prev.y - r.y - r.h, r.y - prev.y - prev.h, 0);
          if (Math.hypot(dx, dy) < m.spacing - 0.001) {
            add(
              'error',
              'LAYOUT_SPACING',
              `${part.code} 与 ${project.parts.find((p) => p.id === prev.id)?.code} 的出血或刀线间距不足 ${m.spacing} mm`,
              part.id,
            );
          }
        }
      }
    }
    rects.push(r);
  }
  for (const p of project.parts) {
    if (!seen.has(p.id)) {
      add('error', 'PART_NOT_NESTED', `${p.code} 未放入生产拼板`, p.id);
    }
  }
  if (
    !issues.some(
      (issue) =>
        issue.severity === 'error' &&
        [
          'INVALID_MANUFACTURING',
          'INVALID_LAYOUT_REFERENCE',
          'INVALID_LAYOUT_STOCK',
          'LAYOUT_STOCK_MISMATCH',
          'DUPLICATE_LAYOUT_PART',
          'LAYOUT_OUT_OF_BOUNDS',
          'LAYOUT_OVERLAP',
        ].includes(issue.code),
    )
  ) {
    issues.push(...getPrintLabels(project, layout).diagnostics);
  }
  return issues.filter(
    (item, index, self) =>
      self.findIndex(
        (i) =>
          i.code === item.code &&
          i.message === item.message &&
          i.partId === item.partId &&
          i.jointId === item.jointId,
      ) === index,
  );
}
export function calibrationSVG(project: Project, stockId?: string | null) {
  const m = getStockManufacturing(project, stockId);
  const identity = stockId ?? 'default';
  const stockName =
    stockId == null ? m.materialName : project.stocks!.find((stock) => stock.id === stockId)!.name;
  const stockLabel = `${stockName} [${identity}] / ${m.materialName}`;
  const stockInfo = escape(
    `${stockLabel} / ${m.materialThickness} mm / ${m.sheetWidth} × ${m.sheetHeight} mm / ${m.process}`,
  );
  const labelWidth = [...stockLabel].reduce(
    (width, char) => width + (char.charCodeAt(0) > 0xff ? 2 : 1.2),
    0,
  );
  const widths = [-0.15, -0.1, -0.05, 0, 0.05, 0.1, 0.15].map(
    (d) => m.materialThickness + m.fitClearance + d,
  );
  const processNote =
    m.process === 'laser'
      ? `Laser kerf ${m.kerf} mm: outer +${m.kerf / 2}, holes -${m.kerf / 2} mm; apply before test.`
      : 'Die-cut: no laser kerf compensation; test nominal CUT paths.';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="180mm" height="55mm" viewBox="0 0 180 55"><title>Calibration / ${stockInfo}</title><metadata>${stockInfo}; ${escape(processNote)} CUT geometry is nominal.</metadata><g id="CUT" fill="none" stroke="#d22" stroke-width=".1"><path d="M5 5H175V35H5Z ${widths.map((w, i) => `M${15 + i * 23 - w / 2} 12h${w}v14h-${w}Z`).join(' ')}"/><path d="M5 42H45V50H30V54H20V50H5Z"/></g><g id="LABELS" fill="#333" font-size="3"><text x="7" y="9" font-size="2"${labelWidth > 166 ? ' textLength="166" lengthAdjust="spacingAndGlyphs"' : ''}>${escape(stockLabel)}</text>${widths.map((w, i) => `<text x="${15 + i * 23}" y="32" text-anchor="middle">${w.toFixed(2)}</text>`).join('')}<text x="55" y="47">Nominal slots / t=${m.materialThickness} / gap=${m.fitClearance} mm</text><text x="55" y="52" font-size="2">${escape(processNote)}</text></g></svg>`;
}
