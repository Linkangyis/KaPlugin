import clip from 'polygon-clipping';
import type { Project, Part, Joint } from '../core/types';
import { newId } from '../core/defaults';
import { booleanProfile, normalizeProfile, pointInRing, partArea } from '../core/geometry';
import { getPartManufacturing } from '../manufacturing/stocks';
import { ringDistance, offsetProfile } from '../manufacturing/model';
import { inspectSolidPair, sweepSolidPair } from '../manufacturing/solid-inspection';
import {
  aligned,
  insertionOffset,
  positionTabs,
  relativePose,
  sectionFor,
  shoulderProblem,
  worldPose,
} from './section';
import { boundsOf, detectTabs, dot, EPS, fail, manualTabs, sameRing, dist, tabEdges } from './features';
import { createTabs, straightEdges } from './create';
import { boards, resolveFeatures, restored, status, stockKey, verifyLink } from './links';
import type { Plan, Profile, ProjectionLink, ProjectionRequest, Problem, Ring, TabSection } from './types';

export function cutProfile(b: Profile, cut: Ring, edge: boolean) {
  const outside =
    cut.some((p) => pointInRing(p, b.outline) !== 1) || clip.difference([cut], [b.outline]).length > 0;
  if (outside && !edge) {
    fail('EDGE', '投影跨越板边。若确实需要缺口，请明确启用「允许开边槽」。');
  }
  if (b.holes.some((h) => ringDistance(h, cut) < EPS || clip.intersection([h], [cut]).length > 0)) {
    fail('HOLE', '投影与已有孔洞或另一插舌重叠。');
  }
  if (!outside) {
    return normalizeProfile({ outline: b.outline, holes: [...b.holes, cut] });
  }
  const next = booleanProfile(b, cut, 'difference');
  if (partArea(b) - partArea(next) < EPS || next.holes.length !== b.holes.length) {
    fail('OUTSIDE', '投影没有在板边形成有效切口。');
  }
  return next;
}
export function preparePlan(p: Project, args: ProjectionRequest) {
  const { a: source, b, link } = boards(p, args);
  if (args.newTab && (link || args.roots || args.tabIds || args.referenceOnly)) {
    fail('MODE', '创建插舌不能与已有插舌、定位参考或更新关联同时使用。');
  }
  const created = args.newTab ? createTabs(source, args.newTab) : undefined;
  const a = created ? { ...source, ...created.profile } : source;
  const m = getPartManufacturing(p, b);
  if (args.stockFit && args.clearance !== undefined) {
    fail('CLEARANCE', '跟随板材和指定间隙不能同时启用。');
  }
  const clearance =
    args.clearance ?? (link && !link.stockFit && !args.stockFit ? link.clearance : m.fitClearance);
  if (!Number.isFinite(clearance) || clearance < 0) {
    fail('CLEARANCE', '请输入非负总间隙。');
  }
  // Saved root IDs describe the previously linked subset. Fresh tab IDs refer to
  // the current board outline, including edges outside that saved subset.
  const useSaved = link && !args.tabIds?.some((id) => id.startsWith('tab-'));
  const features =
    created?.features ??
    (args.roots?.length ? manualTabs(a, args.roots) : useSaved ? resolveFeatures(a, link) : detectTabs(a));
  if (!features.length) {
    fail('NO_TAB', '未自动识别到插舌。请点选根部两端，或交换 A 和 B。');
  }
  let chosen = features;
  if (args.tabIds) {
    chosen = features.filter((f) => args.tabIds!.includes(f.id));
    if (!chosen.length || chosen.length !== args.tabIds.length) {
      fail('SELECTION', '请选择本次识别的插舌。');
    }
  }
  if (!created && !args.tabIds && !link && !args.roots?.length && !args.placement) {
    // Tabs pointing away from the receiver are not candidates in the current pose.
    const current = relativePose(a, b);
    const entered = features.filter((f) => {
      try {
        return sectionFor(a, b, current, f, 0).envelope.some(
          (r) => clip.intersection([r], [b.outline]).length > 0,
        );
      } catch (e: any) {
        return e.code !== 'PROJECTION_PARALLEL';
      }
    });
    if (entered.length) {
      chosen = entered;
    }
  }
  if (args.placement && args.useCurrent) {
    fail('POSE', '请只指定当前装配位置或试装参数中的一种。');
  }
  if (chosen.some((f) => !Number.isFinite(f.width + f.depth))) {
    fail('INVALID', '插舌尺寸无效。');
  }
  const relative = args.placement
    ? positionTabs(a, b, chosen, args.placement)
    : link && !args.useCurrent
      ? link.relative
      : relativePose(a, b);
  const pose = worldPose(relative, b);
  const placed = aligned(a, pose);
  const problems: Problem[] = [];
  const issue = (code: string, message: string, level: Problem['level'] = 'cut', tabId?: string) =>
    problems.push({ code, message, level, tabId });
  const before = restored(b, link);
  const edge = args.edge ?? link?.edge ?? false;
  const relief = args.relief ?? link?.relief ?? false;
  let after = before;
  let hasEdge = false;
  const slots: TabSection[] = [];
  const cuts: Ring[] = [];
  for (const f of chosen) {
    try {
      const s = sectionFor(a, b, relative, f, clearance, relief, args.section);
      if (!s.envelope.length) {
        fail('EMPTY', '插舌未进入承接板的厚度范围。请调整摆放或改用试装。');
      }
      slots.push(s);
      if (!s.through) {
        issue('DEPTH', '插舌未完全穿出，请增加舌深或校正根部。', 'fit', f.id);
      }
      if (dot(slots[0].feature.direction, f.direction) < 1 - 1e-6) {
        issue('DIRECTION', '同组应沿同一方向装入。', 'fit', f.id);
      }
      if (s.angle < 89.99) {
        issue('SLOPE', '斜插通槽按整段板厚直切，注意活动空间和试插松紧。', 'warning', f.id);
      }
      if (
        !relief &&
        s.sweep.some((r) => clip.difference([r], ...s.cuts.map((c) => [c] as clip.Polygon)).length)
      ) {
        issue('RELIEF', '沿装入方向需要额外空间，可勾选「沿装入方向让位」预览。', 'warning', f.id);
      }
      for (const cut of s.cuts) {
        const next = cutProfile(after, cut, edge);
        const opened = !sameRing(next.outline, after.outline);
        if (opened) {
          hasEdge = true;
        }
        if (cuts.some((c) => ringDistance(c, cut) < EPS || clip.intersection([cut], [c]).length)) {
          fail('OVERLAP', '本组候选孔互相重叠或相切。');
        }
        const bounds = boundsOf(cut);
        if (
          Math.min(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) < m.minFeature ||
          (m.minFeature > 0.0002 && tooNarrow(cut, m.minFeature, b))
        ) {
          issue('FEATURE', '孔宽小于板材建议的最小特征 ' + m.minFeature + ' mm。', 'warning', f.id);
        }
        if (
          (!opened && ringDistance(cut, before.outline) < m.minBridge - EPS) ||
          [...before.holes, ...cuts].some((h) => ringDistance(h, cut) < m.minBridge - EPS)
        ) {
          issue('BRIDGE', '孔边剩余材料小于最小连桥 ' + m.minBridge + ' mm，需调整或试切。', 'warning', f.id);
        }
        if (opened && cut.filter((v) => pointInRing(v, before.outline) > 0).length < 2) {
          issue('WALL', '开边槽缺少定位槽壁。', 'fit', f.id);
        }
        cuts.push(cut);
        after = next;
      }
    } catch (e: any) {
      issue(e.code || 'GEOMETRY', e.message, 'cut', f.id);
    }
  }
  if (hasEdge && p.projections?.some((o) => o.id !== link?.id && o.partB === b.id && o.edgeAfter)) {
    issue('EDGE_CONFLICT', '此板已有开边关联，请在同一组中更新或先解除已有开边关联。');
  }
  if (!slots.length && !problems.length) {
    issue('EMPTY', '没有有效投影。');
  }
  try {
    offsetProfile({ ...b, ...after }, m.process === 'laser' ? m.kerf / 2 : 0);
  } catch (e: any) {
    issue(e.code || 'KERF', e.message);
  }
  const plan: Plan = {
    ...(created ? { sourceAfter: created.profile } : {}),
    partA: a.id,
    partB: b.id,
    features,
    selectedTabIds: chosen.map((f) => f.id),
    pose,
    relative,
    placed,
    clearance,
    slots,
    problems,
    before,
    after,
    cuttable: !problems.some((e) => e.level === 'cut'),
    fits: false,
    oldCuts: link?.cuts ?? [],
    distance: 0,
    offset: [0, 0, 0],
  };
  if (plan.cuttable) {
    if (clearance > 1 + EPS) {
      issue('LOOSE', '总间隙超过 1 mm，只能作让位孔，不能确认插接定位。', 'fit');
    }
    const moving = { ...a, ...pose };
    const target = { ...b, ...after };
    // For a through tongue the near shoulder, including the leading
    // thickness corner, must reach the entrance without passing it.
    for (const slot of slots) {
      const problem = shoulderProblem(a, b, relative, slot);
      if (problem) {
        issue('SHOULDER', problem, 'fit', slot.feature.id);
      }
    }
    try {
      const contact = inspectSolidPair(moving, target, {
        contactToleranceMm: Math.min(0.5, Math.max(0.05, clearance / 2 + 0.03)),
      });
      if (contact.intersects) {
        plan.overlap = contact.penetrationMm;
        issue('OVERLAP', '板肩或未选材料穿入承接板 ' + contact.penetrationMm.toFixed(3) + ' mm。', 'fit');
      }
      if (!contact.contact) {
        issue('GAP', '两板未形成真实接触，请复核装配位置。', 'fit');
      }
      const { offset, distance } = insertionOffset(a, b, relative, slots[0]);
      plan.offset = offset;
      plan.distance = distance;
      const sweep = sweepSolidPair(moving, target, offset);
      if (sweep.intersects) {
        plan.blockedAt = sweep.firstT ?? 0;
        issue('BLOCKED', '沿当前方向无法直线装入，请检查舌形、肩部或让位范围。', 'fit');
      }
    } catch (e: any) {
      issue('INCOMPLETE', e.message, 'fit');
    }
    plan.fits = !problems.some((x) => x.level === 'fit');
  }
  return plan;
}
function tooNarrow(c: Ring, width: number, b: Part) {
  try {
    offsetProfile({ ...b, outline: c, holes: [] }, -(width - 0.0002) / 2);
    return false;
  } catch {
    return true;
  }
}
export function queryProjection(p: Project, name: string, args: ProjectionRequest) {
  if (name === 'kap_tab_detect') {
    const a = p.parts.find((x) => x.id === args.partA);
    if (!a) {
      fail('NOT_FOUND', '请选择插舌板。');
    }
    const features = args.roots?.length ? manualTabs(a, args.roots) : detectTabs(a);
    return { partA: a.id, features, edges: tabEdges(features), straightEdges: straightEdges(a) };
  }
  if (args.newTab && (!args.partA || !args.partB || args.projectionId)) {
    fail('MODE', '请指定 A、B 两块板来创建插舌。');
  }
  if (
    name === 'kap_projection_list' ||
    (name === 'kap_projection_check' && (args.projectionId || !(args.partA && args.partB)))
  ) {
    const items = (p.projections ?? [])
      .filter(
        (l) =>
          (!args.projectionId || l.id === args.projectionId) &&
          (!args.partA || l.partA === args.partA) &&
          (!args.partB || l.partB === args.partB),
      )
      .map((l) => {
        const state = status(p, l);
        let check: Plan | undefined;
        let problem: string | undefined;
        if (name === 'kap_projection_check') {
          try {
            check = preparePlan(p, { ...args, projectionId: l.id });
            problem = l.jointIds.length
              ? verifyLink(p, l)
              : state === 'synced'
                ? undefined
                : '定位参考或孔位待复核';
          } catch (e: any) {
            problem = e.message;
          }
        }
        return {
          id: l.id,
          partA: l.partA,
          partB: l.partB,
          jointIds: l.jointIds,
          referenceOnly: l.referenceOnly,
          state,
          cuts: l.cuts.length,
          clearance: l.clearance,
          ...(check
            ? {
                fits: check.fits && check.placed && !problem,
                trialFits: check.fits,
                cuttable: check.cuttable,
                problems: check.problems,
                placed: check.placed,
              }
            : {}),
          problem,
        };
      });
    if (args.projectionId && !items.length) {
      fail('NOT_FOUND', '找不到投影记录。');
    }
    return { items, count: items.length };
  }
  return preparePlan(p, args);
}
export function applyProjection(p: Project, name: string, args: ProjectionRequest, preview?: Plan) {
  const { a, b, link } = boards(p, args);
  if (b.locked) {
    fail('LOCKED', '承接板已锁定。');
  }
  if (name === 'kap_projection_detach') {
    if (!link) {
      fail('NOT_FOUND', '请选择投影关联。');
    }
    p.projections = p.projections!.filter((l) => l !== link);
    p.joints = p.joints.filter((j) => !link.jointIds.includes(j.id));
    return { id: link.id, partIds: [a.id, b.id], detached: true };
  }
  if ((name === 'kap_projection_update') !== !!link) {
    fail('REFERENCE', '更新已有孔请指定正确的投影关联。');
  }
  const plan = preview ?? preparePlan(p, args);
  const reference = args.referenceOnly ?? false;
  const connect = args.connect ?? !!link?.jointIds.length;
  const keep = args.linked !== false;
  if (link && !keep) {
    fail('REFERENCE', '解除关联请使用 kap_projection_detach。');
  }
  if (reference && (!keep || connect || args.moveSource || (link && !link.referenceOnly))) {
    fail('REFERENCE', '仅保留参考时不能改动板件或现有连接。');
  }
  if (
    (!reference && !plan.cuttable) ||
    (reference && (!plan.slots.length || plan.slots.length !== plan.selectedTabIds.length))
  ) {
    fail('INVALID', plan.problems.find((q) => q.level === 'cut')?.message ?? '没有可用孔位。', plan.problems);
  }
  if (args.moveSource && a.locked) {
    fail('LOCKED', '插舌板已锁定，不能同步摆放。');
  }
  if (connect && (!keep || !plan.fits || (!plan.placed && !args.moveSource))) {
    fail('FIT', '需保留关联，实际对齐并通过贯穿、接触与装入检查后才能建连接。', plan.problems);
  }
  if (args.newTab) {
    if (a.locked) {
      fail('LOCKED', '插舌板已锁定，无法新增插舌。');
    }
    if (!plan.sourceAfter || !plan.fits || reference || link) {
      fail('FIT', '请先确认新插舌可以贯穿并顺利装入承接板。', plan.problems);
    }
    Object.assign(a, plan.sourceAfter);
  }
  if (!reference) {
    Object.assign(b, plan.after);
    if (args.moveSource) {
      Object.assign(a, plan.pose);
    }
    delete p.layout;
  }
  const existing = link ? p.joints.filter((j) => link.jointIds.includes(j.id)) : [];
  const group: ProjectionLink = {
    id: link?.id ?? newId('projection'),
    partA: a.id,
    partB: b.id,
    relative: plan.relative,
    clearance: plan.clearance,
    stockFit: !!args.stockFit || (args.clearance === undefined && (link?.stockFit ?? true)),
    sourceThickness: a.thickness,
    hostThickness: b.thickness,
    roots: plan.slots.map((s) => s.feature.root),
    shapes: plan.slots.map((s) => s.feature.outline),
    voids: plan.slots.map((s) => s.feature.holes),
    referenceOnly: reference,
    edge: args.edge ?? link?.edge ?? false,
    relief: args.relief ?? link?.relief ?? false,
    positioned: plan.placed || !!args.moveSource,
    stockKey: stockKey(p, a, b),
    cuts: plan.slots.flatMap((s) => s.cuts),
    jointIds: [],
  };
  if (!reference && !sameRing(plan.before.outline, plan.after.outline)) {
    group.edgeBefore = plan.before.outline;
    group.edgeAfter = plan.after.outline;
  }
  if (link) {
    p.projections = p.projections!.filter((l) => l !== link);
    p.joints = p.joints.filter((j) => !link.jointIds.includes(j.id));
  }
  if (keep) {
    (p.projections ??= []).push(group);
  }
  if (connect) {
    plan.slots.forEach((s, index) => {
      const match = link?.roots.findIndex(
        ([start, end]) => dist(start, s.feature.root[0]) < EPS && dist(end, s.feature.root[1]) < EPS,
      );
      const oldId = link?.jointIds[match !== undefined && match >= 0 ? match : index];
      const prior = existing.find((j) => j.id === oldId && !group.jointIds.includes(j.id));
      const label = args.newTab?.name?.trim();
      const name = label
        ? plan.slots.length > 1
          ? label.slice(0, 248) + ' ' + (index + 1)
          : label
        : a.code + ' → ' + b.code + ' · 投影插接 ' + (index + 1);
      const joint: Joint = {
        id: prior?.id ?? newId('joint'),
        name: prior?.name ?? name,
        type: 'tab-slot',
        partA: a.id,
        partB: b.id,
        anchorA: s.anchorA,
        anchorB: s.anchorB,
        clearance: plan.clearance,
        notes:
          prior?.notes && !prior.notes.startsWith('投影开孔 · ')
            ? prior.notes
            : '投影开孔 · ' + s.angle.toFixed(2) + '°',
        tab: { width: s.feature.width, depth: s.feature.depth, direction: s.feature.direction },
      };
      if (
        p.joints.some(
          (j) =>
            j.type === joint.type &&
            j.partA === a.id &&
            j.partB === b.id &&
            j.anchorA.every((x, i) => Math.abs(x - joint.anchorA[i]) < EPS),
        )
      ) {
        fail('DUPLICATE', '该插舌已有连接。');
      }
      p.joints.push(joint);
      group.jointIds.push(joint.id);
    });
    const problem = verifyLink(p, group);
    if (problem) {
      fail('FIT', problem);
    }
  }
  return {
    id: keep ? group.id : undefined,
    partIds: [a.id, b.id],
    jointIds: group.jointIds,
    outputRefs: { partIds: [a.id, b.id], jointIds: group.jointIds },
    referenceOnly: reference,
    positioned: group.positioned,
    holes: reference ? 0 : group.cuts.length,
    ...(args.newTab ? { createdTabs: plan.features.length } : {}),
    problems: plan.problems,
  };
}
