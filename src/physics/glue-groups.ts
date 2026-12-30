import type { Diagnostic, Part } from '../core/types';
import { inspectGlueSurfaceProblem } from '../manufacturing/connection-inspection';
import { inspectSolidPair } from '../manufacturing/solid-inspection';
import type { PhysicsInput, PhysicsPart } from './types';
/** An ideal glued assembly has exactly one rigid transform, including cyclic glue graphs. */
export function glueGroups(input: PhysicsInput) {
  const parts = new Map(input.parts.map((p) => [p.id, p]));
  const parent = new Map(input.parts.map((p) => [p.id, p.id]));
  const diagnostics: Diagnostic[] = [];
  const root = (id: string): string => {
    let r = id;
    while (parent.get(r) !== r) {
      r = parent.get(r)!;
    }
    while (id !== r) {
      const next = parent.get(id)!;
      parent.set(id, r);
      id = next;
    }
    return r;
  };
  let fixedGlueCount = 0;
  let contactConnectionCount = 0;
  // This legacy field remains in reports for consumers; text never creates a weld.
  const mechanicalLockCount = 0;
  const geometryPart = (part: PhysicsPart): Part => ({
    ...part,
    materialId: 'physics-geometry-only',
    stockId: null,
    notes: '',
  });
  for (const joint of input.joints) {
    if (joint.type !== 'glue') {
      contactConnectionCount++;
      // Old versions inferred a rigid weld from these words. Preserve data and
      // explain the migration, but all non-glue joints retain actual contact DOFs.
      if (joint.type === 'tab-slot' && /(贯穿|承力插接)/.test(`${joint.name} ${joint.notes || ''}`)) {
        diagnostics.push({
          severity: 'warning',
          code: 'PHYSICS_LEGACY_NAME_LOCK_IGNORED',
          jointId: joint.id,
          partId: joint.partA,
          relatedPartId: joint.partB,
          message: `连接“${joint.name}”的旧名称/备注隐式固定规则已忽略；原连接保留，插接自由度仅由真实孔槽接触决定。需要固定请建立有真实材料贴合面的明确胶接。`,
        });
      }
      continue;
    }
    const a = parts.get(joint.partA);
    const b = parts.get(joint.partB);
    if (!a || !b) {
      diagnostics.push({
        severity: 'warning',
        code: 'PHYSICS_GLUE_NOT_APPLIED',
        jointId: joint.id,
        message: `胶接“${joint.name}”引用了不存在的片件，未固定。`,
      });
      continue;
    }
    let problem: string | undefined;
    try {
      if (
        joint.partA === joint.partB ||
        joint.anchorA.length !== 3 ||
        joint.anchorB.length !== 3 ||
        ![...joint.anchorA, ...joint.anchorB, joint.clearance].every(Number.isFinite) ||
        joint.clearance < 0
      ) {
        problem = '连接引用或锚点数值无效';
      }
      const actualA = geometryPart(a);
      const actualB = geometryPart(b);
      if (!problem) {
        problem = inspectGlueSurfaceProblem(actualA, actualB, joint);
      }
      if (!problem) {
        const contact = inspectSolidPair(actualA, actualB, { contactToleranceMm: 0.2 });
        if (contact.intersects) {
          problem = `真实材料交叠 ${contact.penetrationMm.toFixed(3)} mm，胶接不能豁免穿模`;
        } else if (!contact.contact) {
          problem = '没有实际配合接触面';
        }
      }
    } catch (error) {
      problem = `真实胶面几何未完成检查：${(error as Error).message}`;
    }
    if (problem) {
      diagnostics.push({
        severity: 'warning',
        code: 'PHYSICS_GLUE_NOT_APPLIED',
        jointId: joint.id,
        partId: a.id,
        relatedPartId: b.id,
        message: `胶接“${joint.name}”未固定：${problem}。`,
      });
      continue;
    }
    const ra = root(a.id);
    const rb = root(b.id);
    if (ra !== rb) {
      parent.set(rb, ra);
    }
    fixedGlueCount++;
  }
  const grouped = new Map<string, PhysicsPart[]>();
  for (const p of input.parts) {
    const key = root(p.id);
    if (!grouped.has(key)) {
      grouped.set(key, []);
    }
    grouped.get(key)!.push(p);
  }
  const groups = [...grouped.values()]
    .map((parts) => {
      parts.sort((a, b) => a.id.localeCompare(b.id));
      return { id: parts[0].id, parts };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  return { groups, fixedGlueCount, mechanicalLockCount, contactConnectionCount, diagnostics };
}
