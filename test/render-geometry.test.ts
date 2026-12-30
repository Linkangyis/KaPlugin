import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type { Part, Project } from '../src/core/types';
import { bounds2, makePartGeometry, partCenter, samplePartPose, flatLayout } from '../src/render/geometry';
import { createCamera, fitCamera } from '../src/render/scene';

const part = (id = 'a'): Part => ({
  id,
  code: id,
  name: id,
  outline: [
    [0, 0],
    [80, 0],
    [80, 50],
    [0, 50],
  ],
  holes: [
    [
      [20, 10],
      [40, 10],
      [40, 20],
      [20, 20],
    ],
  ],
  thickness: 3,
  position: [10, 20, 30],
  rotation: [0, 0, 0],
  materialId: 'm',
  moduleId: null,
  visible: true,
  locked: false,
  notes: '',
});
const project = (): Project => ({
  schemaVersion: 1,
  id: 'project',
  name: '任意产品',
  revision: 1,
  createdAt: '',
  updatedAt: '',
  settings: {
    units: 'mm',
    defaultThickness: 3,
    clearance: 0.1,
    gridSize: 10,
    snap: false,
    background: '#202020',
  },
  parts: [part(), { ...part('b'), position: [110, 20, 30] }],
  modules: [],
  joints: [],
  materials: [],
  assets: [],
  cameras: [],
  steps: [
    {
      id: 's1',
      name: '第一步',
      partIds: ['a'],
      direction: [0, 2, 0],
      distance: 60,
      duration: 2,
      notes: '',
      cameraId: null,
    },
    {
      id: 's2',
      name: '第二步',
      partIds: ['b'],
      direction: [1, 0, 0],
      distance: 40,
      duration: 3,
      notes: '',
      cameraId: null,
    },
  ],
});

test('extrusion is symmetric in mm, caps preserve a true through hole and separate materials', () => {
  const geometry = makePartGeometry(part());
  const position = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  assert.equal(geometry.boundingBox!.min.z, -1.5);
  assert.equal(geometry.boundingBox!.max.z, 1.5);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let area = 0;
  for (let i = 0; i < position.count; i += 3) {
    if (normals.getZ(i) > 0.5) {
      a.fromBufferAttribute(position, i);
      b.fromBufferAttribute(position, i + 1);
      c.fromBufferAttribute(position, i + 2);
      area += new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).length() / 2;
    }
  }
  assert.equal(area, 80 * 50 - 20 * 10);
  assert.deepEqual([...new Set(geometry.groups.map((g) => g.materialIndex))].sort(), [0, 1, 2]);
  for (const group of geometry.groups) {
    assert.equal(
      group.materialIndex,
      normals.getZ(group.start) > 0.5 ? 0 : normals.getZ(group.start) < -0.5 ? 1 : 2,
    );
  }
  geometry.dispose();
});
test('flipPrint swaps physical printed face; back UV is viewed from its outward face', () => {
  const geometry = makePartGeometry({ ...part(), flipPrint: true });
  const normal = geometry.getAttribute('normal');
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  for (const group of geometry.groups) {
    assert.equal(
      group.materialIndex,
      normal.getZ(group.start) > 0.5 ? 1 : normal.getZ(group.start) < -0.5 ? 0 : 2,
    );
  }
  for (let i = 0; i < position.count; i++) {
    if (normal.getZ(i) < -0.5) {
      assert.ok(Math.abs(uv.getX(i) - (1 - position.getX(i) / 80)) < 1e-6);
    }
  }
  geometry.dispose();
});
test('XYZ rotations are degrees and local plate center transforms into world coordinates', () => {
  const p = {
    ...part(),
    position: [0, 0, 0] as [number, number, number],
    rotation: [90, 0, 0] as [number, number, number],
  };
  const center = partCenter(p);
  assert.ok(center.distanceTo(new THREE.Vector3(40, 0, 25)) < 1e-7);
});
test('step sampling hides future pieces, moves along normalized direction and preserves source', () => {
  const p = project();
  const original = JSON.stringify(p);
  const start = samplePartPose(p, p.parts[0], { playing: false, time: 0, stepId: 's1' });
  assert.deepEqual(start.position, [10, 80, 30]);
  assert.equal(samplePartPose(p, p.parts[1], { playing: true, time: 1, stepId: null }).visible, false);
  assert.deepEqual(
    samplePartPose(p, p.parts[0], { playing: false, time: 2, stepId: 's1' }).position,
    p.parts[0].position,
  );
  assert.equal(samplePartPose(p, p.parts[0], { playing: false, time: 2, stepId: 's2' }).dimmed, true);
  assert.deepEqual(
    samplePartPose(p, p.parts[1], { playing: false, time: 3.5, stepId: 's2' }).position,
    [130, 20, 30],
  );
  samplePartPose(p, p.parts[0], { playing: false, time: 0, stepId: null }, 1);
  assert.equal(JSON.stringify(p), original);
});
test('flat arrangement adapts to arbitrary count and does not overlap bounding boxes', () => {
  const p = project();
  p.parts = Array.from({ length: 37 }, (_, i) => ({
    ...part(`part-${i}`),
    outline: [
      [-10, -5],
      [15 + i, -5],
      [15 + i, 25 + (i % 5)],
      [-10, 25 + (i % 5)],
    ],
  }));
  const layout = flatLayout(p);
  assert.equal(layout.size, 37);
  const rects = p.parts.map((part) => {
    const b = bounds2(part);
    const pos = layout.get(part.id)!;
    return { x: b.x + pos[0], y: b.y + pos[1], w: b.width, h: b.height };
  });
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i];
      const b = rects[j];
      assert.equal(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y, false);
    }
  }
});
test('perspective and orthographic fit handle arbitrary offsets and aspect ratio', () => {
  const box = new THREE.Box3(new THREE.Vector3(900, -30, -140), new THREE.Vector3(1120, 65, 25));
  for (const projection of ['perspective', 'orthographic'] as const) {
    const camera = createCamera(
      { id: 'camera', name: 'test', projection, position: [350, 500, 800], target: [0, 0, 0], zoom: 1 },
      0.7,
    );
    const target = new THREE.Vector3();
    fitCamera(camera, box, target, 0.7);
    assert.ok(target.distanceTo(box.getCenter(new THREE.Vector3())) < 1e-7);
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          const projected = new THREE.Vector3(x, y, z).project(camera);
          assert.ok(Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1 && Math.abs(projected.z) <= 1);
        }
      }
    }
  }
});
