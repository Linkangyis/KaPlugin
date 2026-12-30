import { queryProjection } from '../projection/plan';
import { validateToolArguments } from '../core/schema';
import type { Project, Vec3 } from '../core/types';
import { localToWorld, worldToLocal } from '../core/geometry';
import { materialSection, relativePose } from '../projection/section';
import { inspectSolidPair, sweepSolidPair } from '../manufacturing/solid-inspection';
import { boards } from '../projection/links';

export function extensionQuery(readable: Project, op: string, args: any = {}) {
  const name = 'kap_' + op;
  if (name.startsWith('kap_geometry_')) {
    const vector = (v: Vec3) => {
      if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) {
        throw Error('需要有限的三维坐标');
      }
      return v;
    };
    if (name === 'kap_geometry_local' || name === 'kap_geometry_world') {
      const part = readable.parts.find((p) => p.id === args.partId);
      if (!part) {
        throw Error('找不到板件');
      }
      return (name === 'kap_geometry_local' ? localToWorld : worldToLocal)(part, vector(args.point));
    }
    const { a, b } = boards(readable, args);
    const result =
      name === 'kap_geometry_section'
        ? materialSection(a, b, args.section)
        : name === 'kap_geometry_relative'
          ? relativePose(a, b)
          : name === 'kap_geometry_contact'
            ? inspectSolidPair(a, b)
            : name === 'kap_geometry_sweep'
              ? sweepSolidPair(a, b, vector(args.offset))
              : undefined;
    if (!result) {
      throw Error('未知几何查询');
    }
    return result;
  }
  if (
    !['kap_tab_detect', 'kap_projection_preview', 'kap_projection_list', 'kap_projection_check'].includes(
      name,
    )
  ) {
    throw Error('不允许的投影命令');
  }
  validateToolArguments(name, { ...args, projectId: readable.id });
  return queryProjection(readable, name, args);
}
