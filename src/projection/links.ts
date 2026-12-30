import type { Project, Part, Joint, Diagnostic, Vec2 } from '../core/types';
import {
  normalizeProfile,
  normalizeRing,
  pointInRing,
  signedArea,
  checkStandardJoint,
} from '../core/geometry';
import { getPartManufacturing } from '../manufacturing/stocks';
import { detectTabs, dist, dot, EPS, fail, featureAt, sameRing, spaceFeatures } from './features';
import { aligned, relativePose, sectionFor, worldPose, insertionOffset, shoulderProblem } from './section';
import type { Feature, LinkState, ProjectionLink, Profile, ProjectionRequest, Ring } from './types';
import { inspectSolidPair, sweepSolidPair } from '../manufacturing/solid-inspection';
import clip from 'polygon-clipping';

export function boards(p: Project, options: ProjectionRequest) {
  const link = options.projectionId ? p.projections?.find((x) => x.id === options.projectionId) : undefined;
  if (options.projectionId && !link) {
    fail('NOT_FOUND', '投影关联不存在。');
  }
  const a = p.parts.find((x) => x.id === (link?.partA ?? options.partA));
  const b = p.parts.find((x) => x.id === (link?.partB ?? options.partB));
  if (!a || !b || a === b) {
    fail('PAIR', '请指定两块不同的板件。');
  }
  if (
    link &&
    ((options.partA && options.partA !== link.partA) || (options.partB && options.partB !== link.partB))
  ) {
    fail('PAIR', '更新关联不可更换板件。');
  }
  return { a, b, link };
}

export function jointCheck(p: Project, j: Joint) {
  const base = checkStandardJoint(p, j);
  const l = findLink(p, j);
  if (!l) {
    return base;
  }
  const problem = verifyLink(p, l);
  return {
    ...base,
    orientationValid: !problem,
    insertionDirectionValid: !problem,
    passesThroughHost: !problem,
    fitsSlot: !problem,
    aligned: !problem && base.anchorAligned,
    scope: 'projected-material-and-sweep',
    problem,
  };
}
export function stockKey(p: Project, a: Part, b: Part) {
  const m = getPartManufacturing(p, b);
  return JSON.stringify([
    a.stockId ?? null,
    b.stockId ?? null,
    m.process,
    m.kerf,
    m.minBridge,
    m.minFeature,
    m.materialThickness,
  ]);
}
export function resolveFeatures(a: Part, link: ProjectionLink): Feature[] {
  const normalized = { ...a, ...normalizeProfile(a) };
  const used = new Set<string>();
  let auto: Feature[] | undefined;
  const result = link.roots.map((root, i) => {
    let same: Feature | undefined;
    try {
      same = featureAt(normalized, root, 'root-' + (i + 1));
    } catch {}
    if (same && sameRing(same.outline, link.shapes[i])) {
      return same;
    }
    const d = [root[1][1] - root[0][1], root[0][0] - root[1][0]] as Vec2;
    const w = Math.hypot(...d);
    const center = root.map((_, k) => (root[0][k] + root[1][k]) / 2) as Vec2;
    auto ??= detectTabs(normalized);
    const list = auto.filter(
      (f) =>
        dot(f.direction, d) > w * 0.99999 &&
        Math.abs(dot(f.direction, [f.center[0] - center[0], f.center[1] - center[1]])) < 0.001 &&
        dist(f.center, center) < (f.width + w) / 2 - EPS,
    );
    if (list.length === 1 && !used.has(list[0].id)) {
      used.add(list[0].id);
      return { ...list[0], id: 'root-' + (i + 1) };
    }
    if (!list.length && same && same.outline.length === link.shapes[i].length) {
      return same;
    }
    fail('SOURCE', '无法唯一匹配插舌 ' + (i + 1) + '，请重新指定根部。');
  });
  for (const [i, f] of result.entries()) {
    if (result.slice(0, i).some((g) => sameRing(f.outline, g.outline))) {
      fail('SOURCE', '多个旧插舌匹配到同一特征，请重选根部。');
    }
  }
  return spaceFeatures(result);
}
export function restored(b: Part, link?: ProjectionLink): Profile {
  let outline = b.outline;
  const holes = [...b.holes];
  if (link && !link.referenceOnly) {
    if (link.edgeAfter) {
      if (!sameRing(outline, link.edgeAfter) || !link.edgeBefore) {
        fail('CONFLICT', '开边槽外轮廓已改动，请保留手工轮廓并解除关联。');
      }
      outline = link.edgeBefore;
    }
    for (const cut of link.cuts) {
      const i = holes.findIndex((h) => sameRing(h, cut));
      if (i >= 0) {
        holes.splice(i, 1);
      } else if (
        !link.edgeAfter ||
        (cut.every((v) => pointInRing(v, outline) === 1) && !clip.difference([cut], [outline]).length)
      ) {
        fail('CONFLICT', '投影孔已被编辑或删除，不能覆盖。请先解除关联。');
      }
    }
  }
  return { outline, holes };
}
export function status(p: Project, link: ProjectionLink): LinkState {
  try {
    const { a, b } = boards(p, { projectionId: link.id });
    try {
      restored(b, link);
    } catch {
      return 'conflict';
    }
    const fs = resolveFeatures(a, link);
    if (
      fs.some(
        (f, i) =>
          !sameRing(f.outline, link.shapes[i]) ||
          f.holes.length !== link.voids[i]?.length ||
          !f.holes.every((h) => link.voids[i].some((v) => sameRing(h, v))),
      ) ||
      a.thickness !== link.sourceThickness ||
      b.thickness !== link.hostThickness ||
      stockKey(p, a, b) !== link.stockKey ||
      (link.stockFit && getPartManufacturing(p, b).fitClearance !== link.clearance)
    ) {
      return 'stale';
    }
    if (!aligned(a, worldPose(link.relative, b))) {
      return link.positioned ? 'stale' : 'unplaced';
    }
    return link.referenceOnly ? 'reference' : 'synced';
  } catch {
    return 'missing';
  }
}
export const states: Record<LinkState, string> = {
  reference: '定位参考',
  synced: '已同步',
  unplaced: '待装配',
  conflict: '手工修改冲突',
  stale: '需要更新',
  missing: '请重选插舌',
};
export function findLink(p: Project, j: Joint) {
  return p.projections?.find((l) => l.jointIds.includes(j.id));
}
export function linkDiagnostics(p: Project): Diagnostic[] {
  return (p.projections ?? []).flatMap((l) => {
    const s = status(p, l);
    if (s === 'synced' || s === 'reference' || l.referenceOnly) {
      return [];
    }
    const a = p.parts.find((x) => x.id === l.partA);
    const b = p.parts.find((x) => x.id === l.partB);
    return [
      {
        severity: 'error' as const,
        code: 'PROJECTION_' + s.toUpperCase(),
        partId: l.partB,
        relatedPartId: l.partA,
        message:
          (a?.code || '来源') +
          ' → ' +
          (b?.code || '目标') +
          ' 投影孔' +
          states[s] +
          '，请在连接面板复查并更新，或解除关联后独立使用。',
      },
    ];
  });
}
export function validateLinks(p: Project) {
  const seen = new Set<string>();
  for (const l of p.projections ?? []) {
    boards(p, { projectionId: l.id });
    if (
      !l.roots.length ||
      l.roots.length !== l.shapes.length ||
      l.voids.length !== l.roots.length ||
      (l.jointIds.length && (l.jointIds.length !== l.roots.length || l.referenceOnly)) ||
      !!l.edgeBefore !== !!l.edgeAfter ||
      (!l.referenceOnly && !l.cuts.length)
    ) {
      fail('RECORD', '投影记录的轮廓、连接数量或开边数据不完整。');
    }
    for (const r of [...l.cuts, ...l.shapes, ...l.voids.flat()]) {
      normalizeRing(r);
    }
    if (l.edgeAfter && l.edgeBefore) {
      normalizeRing(l.edgeBefore);
      normalizeRing(l.edgeAfter);
    }
    for (const id of l.jointIds) {
      const j = p.joints.find((j) => j.id === id);
      if (!j || j.partA !== l.partA || j.partB !== l.partB || j.type !== 'tab-slot' || seen.has(id)) {
        fail('REFERENCE', '投影连接引用无效。');
      }
      seen.add(id);
    }
  }
}
/** A linked joint never gains validity merely from saved metadata. Recut from
 * the live source and compare the entire cut and insertion corridor. */
export function verifyLink(p: Project, l: ProjectionLink) {
  try {
    if (l.referenceOnly || status(p, l) !== 'synced') {
      return '投影未同步，需先复查关联和定位。';
    }
    const { a, b } = boards(p, { projectionId: l.id });
    const relative = relativePose(a, b);
    const fs = resolveFeatures(a, l);
    const cuts: Ring[] = [];
    const base = restored(b, l);
    const dir = fs[0].direction;
    for (const [i, f] of fs.entries()) {
      if (dot(dir, f.direction) < 1 - 1e-6) {
        return '同组插舌的装入方向不一致。';
      }
      const s = sectionFor(a, b, relative, f, l.clearance, l.relief);
      const j = p.joints.find((x) => x.id === l.jointIds[i]);
      if (!s.through) {
        return '插舌未贯穿板厚。';
      }
      if (!j || j.type !== 'tab-slot' || j.partA !== a.id || j.partB !== b.id) {
        return '投影连接缺失或引用已变化。';
      }
      const problem = shoulderProblem(a, b, relative, s);
      if (problem) {
        return problem;
      }
      if (
        j.clearance !== l.clearance ||
        !j.tab ||
        Math.abs(j.tab.width - f.width) > EPS ||
        Math.abs(j.tab.depth - f.depth) > EPS ||
        dist(j.tab.direction, f.direction) > EPS ||
        [s.anchorA, s.anchorB].some((v, k) =>
          v.some((x, n) => Math.abs(x - (k ? j.anchorB : j.anchorA)[n]) > 0.001),
        )
      ) {
        return '连接锚点或插舌与轮廓不一致。';
      }
      cuts.push(...s.cuts);
      if (!s.envelope.some((r) => clip.intersection([base.outline, ...base.holes], [r]).length)) {
        return '插舌未落在承接板上。';
      }
      if (i === 0) {
        const { offset } = insertionOffset(a, b, relative, s);
        if (sweepSolidPair(a, b, offset).intersects) {
          return '板件沿插入方向存在干涉。';
        }
      }
    }
    if (!l.edge && l.edgeAfter) {
      return '未明确指定开边槽。';
    }
    if (l.clearance > 1 + EPS) {
      return '总配合间隙超过 1 mm，无法确认槽壁定位。';
    }
    if (cuts.length !== l.cuts.length || !cuts.every((c) => l.cuts.some((r) => sameRing(r, c)))) {
      return '孔槽与实时投影不符。';
    }
    const actual = clip.difference([base.outline, ...base.holes], ...cuts.map((r) => [r] as clip.Polygon));
    const mismatch = clip.xor(actual, [b.outline, ...b.holes]);
    if (mismatch.some((r) => Math.abs(signedArea(r[0] as Ring)) > 1e-6)) {
      return '实际刀模与投影结果不一致。';
    }
    if (l.edgeAfter) {
      for (const cut of cuts) {
        const hits = cut.filter((pt) => pointInRing(pt, base.outline) > 0);
        if (hits.length < 2) {
          return '开边槽定位不足，请复核槽壁。';
        }
      }
    }
    const contact = inspectSolidPair(a, b, {
      contactToleranceMm: Math.min(0.5, Math.max(0.05, l.clearance / 2 + 0.03)),
    });
    if (contact.intersects || !contact.contact) {
      return '存在实体穿插或缺少真实配合接触。';
    }
    return undefined;
  } catch (e) {
    return (e as Error).message || '投影检查无法完成。';
  }
}
