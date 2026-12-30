import * as THREE from 'three';
import type { Project, Part, Material, MaterialType, Vec3 } from '../core/types';
import { uid } from './project';
export async function loadExample(): Promise<Project> {
  const source = await (await fetch('/examples/ruins.json')).json();
  const now = new Date().toISOString();
  const kinds = [
    ...new Set(source.parts.map((p: any) => (p.kind === 'sign' ? 'wood' : p.kind))),
  ] as MaterialType[];
  const colors: Record<string, string> = {
    wood: '#a07d50',
    brick: '#b57b59',
    plaster: '#d4c6ac',
    stone: '#9b927e',
    roof: '#987555',
    tile: '#b67450',
  };
  const materials: Material[] = kinds.map((type) => ({
    id: 'mat_' + type,
    name:
      (
        {
          wood: '旧木纹',
          brick: '旧砖墙',
          plaster: '剥落灰泥',
          stone: '铺石地面',
          roof: '破损屋瓦',
          tile: '旧红瓦',
        } as Record<string, string>
      )[type] || type,
    type,
    color: colors[type] || '#c9b68d',
    backColor: '#bba681',
    edgeColor: '#8e7650',
    roughness: 0.95,
    textureAssetId: null,
    backTextureAssetId: null,
    textureScale: [1, 1],
    textureRotation: 0,
  }));
  const parts: Part[] = source.parts.map((p: any) => {
    let rotation: Vec3 = p.rotation.map((v: number) => (v * 180) / Math.PI);
    if (p.basis) {
      const x = new THREE.Vector3(...(p.basis.x as Vec3));
      const y = new THREE.Vector3(...(p.basis.y as Vec3));
      const z = new THREE.Vector3().crossVectors(x, y);
      const e = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
      rotation = [e.x, e.y, e.z].map((v) => (v * 180) / Math.PI) as Vec3;
    }
    return {
      id: 'ruin_' + p.id,
      code: p.id,
      name: p.name,
      outline: p.outline,
      holes: p.holes,
      thickness: p.thickness,
      position: p.position,
      rotation,
      moduleId: 'module_' + p.module,
      materialId: 'mat_' + (p.kind === 'sign' ? 'wood' : p.kind),
      visible: true,
      locked: false,
      notes: p.join || '',
      flipPrint: p.flipPrint,
      printFeatures: p.details.map((d: any) => ({
        type: 'beam',
        from: [d.x1, d.y1],
        to: [d.x2, d.y2],
        width: d.w,
      })),
    };
  });
  const modules = source.modules.map((m: any) => ({
    id: 'module_' + m.id,
    name: m.name,
    color: m.color,
    partIds: parts.filter((p) => p.moduleId === 'module_' + m.id).map((p) => p.id),
    notes: m.note,
  }));
  return {
    schemaVersion: 1,
    id: uid('project'),
    name: '废墟街角 · 结构样例',
    revision: 0,
    createdAt: now,
    updatedAt: now,
    settings: {
      units: 'mm',
      defaultThickness: 2,
      clearance: 0.15,
      gridSize: 5,
      snap: true,
      background: '#09131b',
    },
    parts,
    modules,
    materials,
    assets: [],
    joints: source.joints.map((j: any, i: number) => {
      const a = parts.find((p) => p.id === 'ruin_' + j.child)!;
      const b = parts.find((p) => p.id === 'ruin_' + j.host)!;
      const anchorB: Vec3 = [(j.slot[0][0] + j.slot[2][0]) / 2, (j.slot[0][1] + j.slot[2][1]) / 2, 0];
      const mat = (p: Part) =>
        new THREE.Matrix4().compose(
          new THREE.Vector3(...p.position),
          new THREE.Quaternion().setFromEuler(
            new THREE.Euler(...(p.rotation.map((v) => (v * Math.PI) / 180) as Vec3)),
          ),
          new THREE.Vector3(1, 1, 1),
        );
      const anchorA = new THREE.Vector3(...anchorB)
        .applyMatrix4(mat(b))
        .applyMatrix4(mat(a).invert())
        .toArray() as Vec3;
      return {
        id: 'joint_' + i,
        name: j.description,
        type: 'tab-slot' as const,
        partA: a.id,
        partB: b.id,
        anchorA,
        anchorB,
        clearance: 0.15,
        notes: '参考样例的定位连接，生产前请完成试插',
      };
    }),
    steps: modules.map((m: any) => ({
      id: 'step_' + m.id,
      name: m.name,
      partIds: m.partIds,
      direction: [0, 1, 0],
      distance: 65,
      duration: 2.5,
      notes: m.notes,
      cameraId: null,
    })),
    cameras: [],
    manufacturing: {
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
    },
  };
}
