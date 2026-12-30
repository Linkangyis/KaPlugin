import * as THREE from 'three';
import type { Project } from '../core/types';
import { generateSpurGear } from '../mechanics/gear-profile';
import { generateInternalSpurGear } from '../mechanics/internal-gear-profile';
import { generateRackProfile } from '../mechanics/rack-profile';
import type { RenderAssembly } from './scene';

const COLORS = {
  pitch: 0x68d7f5,
  base: 0xc297ed,
  tip: 0xffbc65,
  root: 0x9099a2,
  axis: 0x84d6a0,
  mesh: 0xef86a2,
};
type Binding = { partId: string; group: THREE.Group };
type Gear = { id: string; partId: string; pitchRadiusMm: number; moduleMm: number; rack?: boolean };
type MeshGuide = {
  id: string;
  a: Gear;
  b: Gear;
  internal: boolean;
  line: THREE.Line;
  zone: THREE.Line;
  label: HTMLSpanElement | null;
};
export interface MechanismGuideSummary {
  mechanismId: string | null;
  profileIds: string[];
  shaftIds: string[];
  meshIds: string[];
  warnings: string[];
}
function line(points: THREE.Vector3[], color: number, loop = false) {
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const material = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity: 0.78,
    depthTest: false,
    depthWrite: false,
  });
  const result = loop ? new THREE.LineLoop(geometry, material) : new THREE.Line(geometry, material);
  result.renderOrder = 20;
  return result;
}
function circle(radius: number, z: number, color: number) {
  return line(
    Array.from({ length: 128 }, (_, i) => {
      const a = (i / 128) * 2 * Math.PI;
      return new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, z);
    }),
    color,
    true,
  );
}

/** Read-only visual guides, derived from actual source profiles and attached to
 * the SAME live Part groups. Auxiliary circles are never manufacturing solids. */
export class MechanismGuides {
  readonly root = new THREE.Group();
  private bindings: Binding[] = [];
  private meshes: MeshGuide[] = [];
  private labels: HTMLDivElement | null = null;
  private projectKey = '';
  private summary: MechanismGuideSummary = {
    mechanismId: null,
    profileIds: [],
    shaftIds: [],
    meshIds: [],
    warnings: [],
  };
  constructor(private readonly host?: HTMLElement) {
    this.root.name = '机构尺寸辅助';
    this.root.visible = false;
    this.root.userData.mechanismGuides = true;
    if (host) {
      this.labels = document.createElement('div');
      this.labels.className = 'mechanism-guide-labels';
      this.labels.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden';
      this.labels.hidden = true;
      host.append(this.labels);
    }
  }
  setVisible(visible: boolean) {
    this.root.visible = visible;
    if (this.labels) {
      this.labels.hidden = !visible;
    }
  }
  get visible() {
    return this.root.visible;
  }
  getSummary(): MechanismGuideSummary {
    return structuredClone(this.summary);
  }
  setProject(project: Project | null, mechanismId?: string) {
    const mechanism =
      project?.mechanics?.mechanisms.find((m) => m.id === mechanismId) ?? project?.mechanics?.mechanisms[0];
    const key = project ? `${project.id}:${project.revision}:${mechanism?.id ?? ''}` : '';
    if (key === this.projectKey) {
      return;
    }
    this.clear();
    this.projectKey = key;
    this.summary = {
      mechanismId: mechanism?.id ?? null,
      profileIds: [],
      shaftIds: [],
      meshIds: [],
      warnings: [],
    };
    if (!project?.mechanics || !mechanism) {
      return;
    }
    const data = project.mechanics;
    const gears = new Map<string, Gear>();
    const partGroup = (partId: string) => {
      const part = project.parts.find((p) => p.id === partId);
      if (!part) {
        throw new Error('缺少实际板件 ' + partId);
      }
      const group = new THREE.Group();
      group.matrixAutoUpdate = false;
      this.bindings.push({ partId, group });
      this.root.add(group);
      return { part, group };
    };
    const guard = (label: string, operation: () => void) => {
      try {
        operation();
      } catch (error) {
        this.summary.warnings.push(`${label}：${error instanceof Error ? error.message : String(error)}`);
      }
    };
    const profile = (
      id: string,
      partId: string,
      moduleMm: number,
      metrics: {
        pitchDiameterMm: number;
        baseDiameterMm: number;
        rootDiameterMm: number;
        outerDiameterMm?: number;
        tipDiameterMm?: number;
      },
    ) => {
      const { part, group } = partGroup(partId);
      const z = part.thickness / 2 + 0.35;
      group.userData.profileId = id;
      group.add(
        circle(metrics.pitchDiameterMm / 2, z, COLORS.pitch),
        circle(metrics.baseDiameterMm / 2, z, COLORS.base),
        circle((metrics.tipDiameterMm ?? metrics.outerDiameterMm!) / 2, z, COLORS.tip),
        circle(metrics.rootDiameterMm / 2, z, COLORS.root),
      );
      // The two pitch circles also show the actual material face separation.
      group.add(circle(metrics.pitchDiameterMm / 2, -part.thickness / 2 - 0.35, COLORS.pitch));
      for (const angle of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
        const x = (Math.cos(angle) * metrics.pitchDiameterMm) / 2;
        const y = (Math.sin(angle) * metrics.pitchDiameterMm) / 2;
        group.add(
          line(
            [new THREE.Vector3(x, y, -part.thickness / 2), new THREE.Vector3(x, y, part.thickness / 2)],
            COLORS.pitch,
          ),
        );
      }
      gears.set(id, { id, partId, pitchRadiusMm: metrics.pitchDiameterMm / 2, moduleMm });
      this.summary.profileIds.push(id);
    };
    for (const gear of data.gears.filter((g) => mechanism.gearIds.includes(g.id))) {
      guard(gear.name, () =>
        profile(gear.id, gear.partId, gear.parameters.moduleMm, generateSpurGear(gear.parameters).metrics),
      );
    }
    for (const gear of data.g2?.internalGears.filter((g) =>
      (mechanism.internalGearIds ?? []).includes(g.id),
    ) ?? []) {
      guard(gear.name, () =>
        profile(
          gear.id,
          gear.partId,
          gear.parameters.moduleMm,
          generateInternalSpurGear(gear.parameters).metrics,
        ),
      );
    }
    for (const rack of data.g2?.racks.filter((r) => (mechanism.rackIds ?? []).includes(r.id)) ?? []) {
      guard(rack.name, () => {
        const { part, group } = partGroup(rack.partId);
        const metrics = generateRackProfile(rack.parameters).metrics;
        group.userData.profileId = rack.id;
        group.add(
          line(
            [
              new THREE.Vector3(-metrics.lengthMm / 2, 0, part.thickness / 2 + 0.35),
              new THREE.Vector3(metrics.lengthMm / 2, 0, part.thickness / 2 + 0.35),
            ],
            COLORS.pitch,
          ),
        );
        gears.set(rack.id, {
          id: rack.id,
          partId: rack.partId,
          pitchRadiusMm: 0,
          moduleMm: rack.parameters.moduleMm,
          rack: true,
        });
        this.summary.profileIds.push(rack.id);
      });
    }
    for (const cam of data.g2?.cams.filter((c) => (mechanism.camIds ?? []).includes(c.id)) ?? []) {
      guard(cam.name, () => {
        const { part, group } = partGroup(cam.partId);
        group.add(circle(cam.parameters.baseRadiusMm, part.thickness / 2 + 0.35, COLORS.base));
        this.summary.profileIds.push(cam.id);
      });
    }
    for (const shaft of data.shafts.filter((s) => mechanism.shaftIds.includes(s.id))) {
      guard(shaft.name, () => {
        const body = data.bodies.find((b) => b.id === shaft.bodyId);
        if (!body) {
          throw new Error('缺少轴的实际刚体');
        }
        const { group } = partGroup(body.referencePartId);
        const origin = new THREE.Vector3(...shaft.axis.originMm);
        const axis = new THREE.Vector3(...shaft.axis.axisUnit).normalize();
        const length = Math.max(
          24,
          body.partIds.reduce((sum, id) => sum + (project.parts.find((p) => p.id === id)?.thickness ?? 0), 0),
        );
        group.add(
          line(
            [
              origin.clone().addScaledVector(axis, -length / 2 - 5),
              origin.clone().addScaledVector(axis, length / 2 + 5),
            ],
            COLORS.axis,
          ),
        );
        group.userData.shaftId = shaft.id;
        this.summary.shaftIds.push(shaft.id);
      });
    }
    const mesh = (id: string, aId: string, bId: string, internal = false) => {
      const a = gears.get(aId);
      const b = gears.get(bId);
      if (!a || !b) {
        return;
      }
      const centerLine = line([new THREE.Vector3(), new THREE.Vector3()], COLORS.mesh);
      const zone = circle(Math.max(a.moduleMm, b.moduleMm), 0, COLORS.mesh);
      this.root.add(centerLine, zone);
      let label: HTMLSpanElement | null = null;
      if (this.labels) {
        label = document.createElement('span');
        label.style.cssText =
          'position:absolute;transform:translate(-50%,-50%);background:#20242bdf;border:1px solid #785b6a;border-radius:3px;color:#f0bfcd;padding:2px 5px;font:10px Arial;white-space:nowrap';
        label.title = '实际当前中心距；圆圈标示名义啮合区，不是受载接触证明';
        this.labels.append(label);
      }
      this.meshes.push({ id, a, b, internal, line: centerLine, zone, label });
      this.summary.meshIds.push(id);
    };
    for (const record of data.meshes.filter((m) => mechanism.meshIds.includes(m.id))) {
      mesh(record.id, record.gearAId, record.gearBId);
    }
    for (const record of data.g2?.internalMeshes.filter((m) =>
      (mechanism.internalMeshIds ?? []).includes(m.id),
    ) ?? []) {
      mesh(record.id, record.pinionGearId, record.internalGearId, true);
    }
    for (const record of data.g2?.rackMeshes.filter((m) => (mechanism.rackMeshIds ?? []).includes(m.id)) ??
      []) {
      mesh(record.id, record.pinionGearId, record.rackId);
    }
    for (const record of data.g2?.planetaries.filter((p) => (mechanism.planetaryIds ?? []).includes(p.id)) ??
      []) {
      for (const planet of record.planets) {
        mesh(`${record.id}:${planet.gearId}:sun`, record.sunGearId, planet.gearId);
        mesh(`${record.id}:${planet.gearId}:ring`, planet.gearId, record.ringGearId, true);
      }
    }
  }
  update(assembly: RenderAssembly | null, camera?: THREE.Camera, width = 0, height = 0) {
    if (!this.root.visible || !assembly) {
      return;
    }
    for (const binding of this.bindings) {
      const part = assembly.parts.get(binding.partId);
      binding.group.visible = !!part?.group.visible;
      if (part) {
        binding.group.matrix.copy(part.group.matrixWorld);
      }
    }
    for (const mesh of this.meshes) {
      const a = assembly.parts.get(mesh.a.partId);
      const b = assembly.parts.get(mesh.b.partId);
      const visible = !!a?.group.visible && !!b?.group.visible;
      mesh.line.visible = mesh.zone.visible = visible;
      if (mesh.label) {
        mesh.label.hidden = !visible;
      }
      if (!a || !b || !visible) {
        continue;
      }
      const ca = new THREE.Vector3().setFromMatrixPosition(a.group.matrixWorld);
      const cb = new THREE.Vector3().setFromMatrixPosition(b.group.matrixWorld);
      if (mesh.b.rack) {
        cb.copy(ca).applyMatrix4(b.group.matrixWorld.clone().invert());
        cb.y = 0;
        cb.z = 0;
        cb.applyMatrix4(b.group.matrixWorld);
      }
      const axis = new THREE.Vector3(0, 0, 1).transformDirection(a.group.matrixWorld);
      const delta = cb.clone().sub(ca);
      const planar = delta.clone().addScaledVector(axis, -delta.dot(axis));
      const distance = planar.length();
      const positions = mesh.line.geometry.getAttribute('position') as THREE.BufferAttribute;
      positions.setXYZ(0, ...ca.toArray());
      positions.setXYZ(1, ...cb.toArray());
      positions.needsUpdate = true;
      mesh.line.geometry.computeBoundingSphere();
      const unit = planar.normalize();
      const contact = ca
        .clone()
        .addScaledVector(unit, (mesh.internal ? -1 : 1) * mesh.a.pitchRadiusMm)
        .addScaledVector(axis, a.part.thickness / 2 + 0.6);
      mesh.zone.position.copy(contact);
      mesh.zone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
      if (mesh.label) {
        const text = `${mesh.b.rack ? '轴至节线' : '中心距'} ${distance.toFixed(2)} mm`;
        if (mesh.label.textContent !== text) {
          mesh.label.textContent = text;
        }
        if (camera) {
          const screen = ca.clone().lerp(cb, 0.5).project(camera);
          mesh.label.hidden = screen.z < -1 || screen.z > 1;
          mesh.label.style.left = `${(screen.x * 0.5 + 0.5) * width}px`;
          mesh.label.style.top = `${(-screen.y * 0.5 + 0.5) * height}px`;
        }
      }
    }
    this.root.updateMatrixWorld(true);
  }
  private clear() {
    this.root.traverse((object) => {
      const shape = object as THREE.Line;
      if (shape.geometry) {
        shape.geometry.dispose();
      }
      if (shape.material) {
        for (const material of Array.isArray(shape.material) ? shape.material : [shape.material]) {
          material.dispose();
        }
      }
    });
    this.root.clear();
    this.bindings = [];
    this.meshes = [];
    this.labels?.replaceChildren();
  }
  dispose() {
    this.clear();
    this.labels?.remove();
    this.labels = null;
    this.projectKey = '';
  }
}
