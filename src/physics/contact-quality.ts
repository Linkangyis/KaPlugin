import * as THREE from 'three';
import type { Diagnostic, Part, Vec3 } from '../core/types';
import { inspectSolidIntersections, type SolidIntersection } from '../manufacturing/solid-inspection';
import type { PartMovement, PhysicsInput } from './types';

/** Solver residual only. Manufacturing checks keep their separate 0.001 mm tolerance. */
export const FINAL_CONTACT_TOLERANCE_MM = 0.02;
const MAX_DETAILS = 100;
export interface PhysicsContactQuality {
  status: 'passed' | 'error';
  toleranceMm: number;
  checkedPartCount: number;
  maxDepthMm: number;
  maxPenetrationMm: number;
  maxGroundPenetrationMm: number;
  intersectionPairCount: number;
  omittedPairCount: number;
  pairs: SolidIntersection[];
  groundPenetrationCount: number;
  omittedGroundPenetrationCount: number;
  groundPenetrations: { partId: string; code: string; name: string; depthMm: number }[];
  affectedPartIds: string[];
  diagnostics: Diagnostic[];
  elapsedMs: number;
}

/** Independently verifies the returned poses against exact material geometry, including holes. */
export function checkFinalPhysicsContacts(
  input: PhysicsInput,
  movements: PartMovement[],
): PhysicsContactQuality {
  const start = performance.now();
  const affected = new Set<string>();
  const result: PhysicsContactQuality = {
    status: 'passed',
    toleranceMm: FINAL_CONTACT_TOLERANCE_MM,
    checkedPartCount: 0,
    maxDepthMm: 0,
    maxPenetrationMm: 0,
    maxGroundPenetrationMm: 0,
    intersectionPairCount: 0,
    omittedPairCount: 0,
    pairs: [],
    groundPenetrationCount: 0,
    omittedGroundPenetrationCount: 0,
    groundPenetrations: [],
    affectedPartIds: [],
    diagnostics: [],
    elapsedMs: 0,
  };
  try {
    if (!input.parts.length || !Number.isFinite(input.settings.groundYmm)) {
      throw new Error('缺少待检查的片件或地面高度无效');
    }
    const byId = new Map(movements.map((m) => [m.partId, m]));
    if (
      byId.size !== movements.length ||
      byId.size !== input.parts.length ||
      new Set(input.parts.map((p) => p.id)).size !== input.parts.length
    ) {
      throw new Error('片件末态记录不齐全或存在重复');
    }
    const finalParts: Part[] = input.parts.map((part) => {
      const m = byId.get(part.id);
      if (!m) {
        affected.add(part.id);
        throw new Error(`${part.code} 缺少末态记录`);
      }
      if (
        m.finalPosition.length !== 3 ||
        m.finalRotationQuaternion.length !== 4 ||
        ![...m.finalPosition, ...m.finalRotationQuaternion].every(Number.isFinite)
      ) {
        affected.add(part.id);
        throw new Error(`${part.code} 的末态位置或旋转无效`);
      }
      const q = new THREE.Quaternion(...m.finalRotationQuaternion);
      const norm = q.length();
      if (Math.abs(norm - 1) > 0.001) {
        affected.add(part.id);
        throw new Error(`${part.code} 的末态旋转四元数未归一化`);
      }
      q.normalize();
      const euler = new THREE.Euler().setFromQuaternion(q, 'XYZ');
      const final: Part = {
        ...part,
        materialId: '',
        notes: '',
        position: [...m.finalPosition],
        rotation: [euler.x, euler.y, euler.z].map(THREE.MathUtils.radToDeg) as Vec3,
      };
      let lowest = Infinity;
      for (const [x, y] of part.outline) {
        for (const z of [-part.thickness / 2, part.thickness / 2]) {
          lowest = Math.min(lowest, new THREE.Vector3(x, y, z).applyQuaternion(q).y + m.finalPosition[1]);
        }
      }
      if (!Number.isFinite(lowest)) {
        affected.add(part.id);
        throw new Error(`${part.code} 的末态材料边界无效`);
      }
      const depthMm = Math.max(0, input.settings.groundYmm - lowest);
      result.maxGroundPenetrationMm = Math.max(result.maxGroundPenetrationMm, depthMm);
      if (depthMm > FINAL_CONTACT_TOLERANCE_MM) {
        affected.add(part.id);
        result.groundPenetrationCount++;
        if (result.groundPenetrations.length < MAX_DETAILS) {
          result.groundPenetrations.push({ partId: part.id, code: part.code, name: part.name, depthMm });
        }
      }
      return final;
    });
    const solids = inspectSolidIntersections({ parts: finalParts }, undefined, {
      toleranceMm: FINAL_CONTACT_TOLERANCE_MM,
    });
    result.checkedPartCount = solids.status === 'error' ? 0 : finalParts.length;
    result.maxPenetrationMm =
      solids.maxPenetrationMm ?? Math.max(0, ...solids.pairs.map((p) => p.penetrationMm));
    result.intersectionPairCount = solids.intersectionPairCount;
    result.pairs = solids.pairs.slice(0, MAX_DETAILS);
    result.omittedPairCount = result.intersectionPairCount - result.pairs.length;
    for (const id of solids.affectedPartIds) {
      affected.add(id);
    }
    for (const pair of result.pairs) {
      result.diagnostics.push({
        severity: 'error',
        code: 'PHYSICS_FINAL_INTERSECTION',
        partId: pair.partA,
        relatedPartId: pair.partB,
        moduleId: pair.moduleA ?? undefined,
        message: `模拟末态 ${pair.codeA}「${pair.nameA}」与 ${pair.codeB}「${pair.nameB}」的材料相互穿透 ${pair.penetrationMm.toFixed(3)} mm，超过 ${FINAL_CONTACT_TOLERANCE_MM} mm 数值接触容差；该模拟结果无效，不能据此判断结构稳定。`,
      });
    }
    if (solids.status === 'error') {
      throw new Error(
        solids.diagnostics
          .filter((d) => d.code !== 'SOLID_INTERSECTION')
          .map((d) => d.message)
          .join('；') || '末态实体检查未完成',
      );
    }
  } catch (error) {
    result.status = 'error';
    result.diagnostics.push({
      severity: 'error',
      code: 'PHYSICS_CONTACT_QUALITY_ERROR',
      message: `模拟末态数值质量检查未完成：${error instanceof Error ? error.message : String(error)}。不能视为物理模拟通过。`,
    });
  }
  for (const entry of result.groundPenetrations) {
    result.diagnostics.push({
      severity: 'error',
      code: 'PHYSICS_FINAL_GROUND_INTERSECTION',
      partId: entry.partId,
      message: `模拟末态 ${entry.code}「${entry.name}」穿入地面 ${entry.depthMm.toFixed(3)} mm，超过 ${FINAL_CONTACT_TOLERANCE_MM} mm 数值接触容差；该模拟结果无效。`,
    });
  }
  if (result.intersectionPairCount || result.groundPenetrationCount) {
    result.status = 'error';
  }
  result.omittedGroundPenetrationCount = result.groundPenetrationCount - result.groundPenetrations.length;
  if (result.omittedPairCount || result.omittedGroundPenetrationCount) {
    result.diagnostics.push({
      severity: 'error',
      code: 'PHYSICS_CONTACT_QUALITY_SUMMARY',
      message: `末态共 ${result.intersectionPairCount} 对材料穿模、${result.groundPenetrationCount} 片穿入地面；各保留前 ${MAX_DETAILS} 条明细，所有异常均已计入，涉及 ${affected.size} 片。`,
    });
  }
  result.maxDepthMm = Math.max(result.maxPenetrationMm, result.maxGroundPenetrationMm);
  result.affectedPartIds = [...affected];
  result.elapsedMs = performance.now() - start;
  return result;
}
