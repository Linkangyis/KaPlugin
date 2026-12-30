import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import * as THREE from 'three';
import JSZip from 'jszip';
import {
  rect,
  profileArea,
  validateProfile,
  extrudeProfile,
  inspectGeometry,
  booleanProfile,
  inspectTabSlot,
} from './geometry-proof.mjs';
import {
  projectSchema,
  stableId,
  sha256,
  validateProject,
  packProject,
  unpackProject,
  applyBatchProof,
  undoBatchProof,
} from './data-proof.mjs';

const outputDirectory = fileURLToPath(new URL('./evidence/', import.meta.url));
await mkdir(outputDirectory, { recursive: true });
const results = [];
const started = performance.now();
async function test(name, action) {
  const start = performance.now();
  try {
    const evidence = await action();
    results.push({
      name,
      status: 'PASS',
      durationMs: +(performance.now() - start).toFixed(3),
      ...(evidence ? { evidence } : {}),
    });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({
      name,
      status: 'FAIL',
      durationMs: +(performance.now() - start).toFixed(3),
      error: error.message,
    });
    console.error(`FAIL ${name}: ${error.message}`);
  }
}
const close = (a, b, tolerance = 1e-5) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} differs from ${b} by more than ${tolerance}`);
const makeTransform = (positionMm = [0, 0, 0], quaternion = [0, 0, 0, 1]) => ({ positionMm, quaternion });
function verifyMesh(profile, thickness) {
  const geometry = extrudeProfile(profile, thickness);
  const stats = inspectGeometry(geometry);
  const area = profileArea(profile);
  close(stats.frontAreaMm2, area, Math.max(1e-5, area * 2e-6));
  close(stats.backAreaMm2, area, Math.max(1e-5, area * 2e-6));
  close(stats.volumeMm3, area * thickness, Math.max(1e-5, area * thickness * 3e-6));
  assert.equal(stats.openOrNonManifoldEdges, 0);
  assert.equal(stats.inconsistentEdges, 0);
  assert.equal(stats.degenerateTriangles, 0);
  assert.equal(stats.eulerCharacteristic, 2 - 2 * (profile.holes?.length ?? 0));
  geometry.dispose();
  return stats;
}

const boxWithHoles = { outline: rect(0, 0, 100, 70), holes: [rect(12, 12, 20, 15), rect(55, 15, 27, 30)] };
const concave = {
  outline: [
    [0, 0],
    [80, 0],
    [80, 24],
    [38, 24],
    [38, 80],
    [0, 80],
  ],
  holes: [rect(8, 34, 18, 24)],
};
let tabbed;
let slotted;
let edgeSlotted;

await test('geometry.rectangular-sheet-with-two-holes.closed-volume', () => verifyMesh(boxWithHoles, 2));
await test('geometry.concave-sheet-with-hole.closed-volume', () => verifyMesh(concave, 1.8));
await test('geometry.winding-and-explicit-closing-point.normalize', () => {
  const reversed = {
    outline: [...boxWithHoles.outline].reverse(),
    holes: boxWithHoles.holes.map((h) => [...h].reverse()),
  };
  reversed.outline.push(reversed.outline[0]);
  reversed.holes[0].push(reversed.holes[0][0]);
  verifyMesh(reversed, 2);
  return { acceptedWinding: 'either direction', duplicateClosingPoint: 'removed' };
});
await test('geometry.raycast.holes-remain-open-through-sheet', () => {
  const geometry = extrudeProfile(boxWithHoles, 2);
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.updateMatrixWorld();
  const hits = (x, y) =>
    new THREE.Raycaster(new THREE.Vector3(x, y, 20), new THREE.Vector3(0, 0, -1)).intersectObject(mesh)
      .length;
  assert.equal(hits(20, 20), 0);
  assert.equal(hits(60, 20), 0);
  assert.ok(hits(45, 40) > 0);
  geometry.dispose();
  material.dispose();
  return { holesHit: false, materialHit: true };
});

const invalidProfiles = [
  [
    'self-crossing-bowtie',
    {
      outline: [
        [0, 0],
        [10, 10],
        [0, 10],
        [10, 0],
      ],
      holes: [],
    },
  ],
  [
    'self-crossing-nonzero-area',
    {
      outline: [
        [0, 0],
        [30, 0],
        [0, 20],
        [30, 20],
        [0, 40],
      ],
      holes: [],
    },
  ],
  [
    'self-touching',
    {
      outline: [
        [0, 0],
        [10, 0],
        [5, 5],
        [10, 10],
        [0, 10],
        [5, 5],
      ],
      holes: [],
    },
  ],
  [
    'adjacent-overlap-backtracking',
    {
      outline: [
        [0, 0],
        [10, 0],
        [5, 0],
        [5, 10],
        [0, 10],
      ],
      holes: [],
    },
  ],
  [
    'zero-length-edge',
    {
      outline: [
        [0, 0],
        [10, 0],
        [10, 0],
        [0, 10],
      ],
      holes: [],
    },
  ],
  [
    'zero-area',
    {
      outline: [
        [0, 0],
        [5, 0],
        [10, 0],
      ],
      holes: [],
    },
  ],
  [
    'nonfinite',
    {
      outline: [
        [0, 0],
        [10, 0],
        [0, Infinity],
      ],
      holes: [],
    },
  ],
  [
    'invalid-coordinate-dimension',
    {
      outline: [
        [0, 0],
        [10, 0, 3],
        [0, 10],
      ],
      holes: [],
    },
  ],
  ['hole-outside', { outline: rect(0, 0, 50, 50), holes: [rect(60, 10, 10, 10)] }],
  ['hole-touching-outline', { outline: rect(0, 0, 50, 50), holes: [rect(0, 10, 10, 10)] }],
  ['hole-crossing-concave-boundary', { outline: concave.outline, holes: [rect(30, 15, 20, 20)] }],
  ['holes-overlapping', { outline: rect(0, 0, 50, 50), holes: [rect(10, 10, 20, 20), rect(25, 25, 15, 15)] }],
  ['holes-touching', { outline: rect(0, 0, 50, 50), holes: [rect(10, 10, 10, 10), rect(20, 10, 10, 10)] }],
  ['holes-nested', { outline: rect(0, 0, 50, 50), holes: [rect(10, 10, 30, 30), rect(20, 20, 5, 5)] }],
];
for (const [name, profile] of invalidProfiles) {
  await test(`geometry.reject.${name}`, () => {
    assert.throws(() => validateProfile(profile));
  });
}
await test('geometry.reject.nonpositive-thickness', () => {
  for (const t of [0, -1, NaN, Infinity]) {
    assert.throws(() => extrudeProfile(boxWithHoles, t));
  }
});

await test('boolean.integral-tab-union.shared-edge', () => {
  tabbed = booleanProfile({ outline: rect(0, 0, 80, 60), holes: [] }, rect(24, -8, 12, 8), 'union');
  close(profileArea(tabbed), 80 * 60 + 12 * 8);
  assert.equal(tabbed.holes.length, 0);
  assert.ok(tabbed.outline.length >= 8);
  return { areaMm2: profileArea(tabbed), ...verifyMesh(tabbed, 2) };
});
await test('boolean.closed-slot-difference', () => {
  slotted = booleanProfile(tabbed, rect(45, 20, 12.2, 2.2), 'difference');
  assert.equal(slotted.holes.length, 1);
  close(profileArea(slotted), profileArea(tabbed) - 12.2 * 2.2);
  return { holeCount: slotted.holes.length, ...verifyMesh(slotted, 2) };
});
await test('boolean.open-edge-slot-difference', () => {
  edgeSlotted = booleanProfile(slotted, rect(50, 52, 2.2, 12), 'difference');
  assert.equal(edgeSlotted.holes.length, 1);
  close(profileArea(edgeSlotted), profileArea(slotted) - 2.2 * 8);
  return { holesRemain: 1, openSlotBecomesOutline: true, ...verifyMesh(edgeSlotted, 2) };
});
await test('boolean.reject.detached-tab', () => {
  assert.throws(() => booleanProfile(tabbed, rect(200, 200, 10, 8), 'union'), /多个分离/);
});
await test('boolean.reject.cut-splits-part', () => {
  assert.throws(() => booleanProfile(tabbed, rect(39, -20, 2, 100), 'difference'), /多个分离/);
});
await test('boolean.reject.removes-whole-part', () => {
  assert.throws(() => booleanProfile(tabbed, rect(-100, -100, 500, 500), 'difference'), /删除整个/);
});
await test('boolean.millimetre-clearance-not-lost', () => {
  const smallSlot = booleanProfile(
    { outline: rect(0, 0, 10, 10), holes: [] },
    rect(3, 4, 0.15, 2.15),
    'difference',
  );
  close(profileArea(smallSlot), 100 - 0.15 * 2.15, 1e-10);
  return verifyMesh(smallSlot, 0.5);
});

const tabProfile = rect(-5, -6, 10, 6);
const slot = rect(14.9, 28.9, 10.2, 2.2);
function alignmentFixture(position, angles, delta = [0, 0, 0], childZRotation = 0) {
  const hostMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...angles)),
    new THREE.Vector3(1, 1, 1),
  );
  const childLocal = new THREE.Matrix4()
    .makeTranslation(20 + delta[0], 30 + delta[1], 3 + delta[2])
    .multiply(new THREE.Matrix4().makeRotationZ(childZRotation))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  return {
    hostMatrix,
    childMatrix: hostMatrix.clone().multiply(childLocal),
    tabProfile,
    slot,
    childThicknessMm: 2,
    hostThicknessMm: 2,
  };
}
for (const [i, position, angles] of [
  [0, [0, 0, 0], [0, 0, 0]],
  [1, [126, -39, 287], [0.3, 0.7, -0.4]],
  [2, [-750, 380, 65], [-Math.PI / 2, Math.PI / 3, Math.PI / 7]],
  [3, [1e4, -1e4, 2e4], [1.8, -1.2, 2.5]],
]) {
  await test(`alignment.transformed-host-and-child.${i}`, () => {
    const alignment = inspectTabSlot(alignmentFixture(position, angles));
    assert.equal(alignment.fits, true);
    assert.equal(alignment.passesThroughHost, true);
    close(alignment.minMarginMm, 0.1, 1e-8);
    close(alignment.centerMm[0], 20, 1e-8);
    close(alignment.centerMm[1], 30, 1e-8);
    return alignment;
  });
}
await test('alignment.reject.translation-beyond-clearance', () => {
  const r = inspectTabSlot(alignmentFixture([0, 0, 0], [0.5, 0.7, 0.2], [0, 0.3, 0]));
  assert.equal(r.fits, false);
  return r;
});
await test('alignment.reject.rotated-tab-with-perfect-center', () => {
  const r = inspectTabSlot(alignmentFixture([125, 75, 100], [0.5, 0.7, 0.2], [0, 0, 0], Math.PI / 2));
  close(r.centerMm[0], 20);
  close(r.centerMm[1], 30);
  assert.equal(r.fits, false);
  return r;
});
await test('alignment.reject.tab-does-not-cross-host', () => {
  const r = inspectTabSlot(alignmentFixture([0, 0, 0], [0.1, 0.2, 0.3], [0, 0, 30]));
  assert.equal(r.fits, true);
  assert.equal(r.passesThroughHost, false);
  return r;
});

await test('geometry.seeded-64-concave-profiles-and-holes', () => {
  let seed = 20260929;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  let triangleCount = 0;
  for (let n = 0; n < 64; n++) {
    const count = 12 + (n % 10) * 2;
    const outline = Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * Math.PI * 2;
      const r = (i % 2 ? 32 : 60) + random() * 8;
      return [Math.cos(angle) * r, Math.sin(angle) * r];
    });
    const p = { outline, holes: [rect(-8, -8, 16, 16)] };
    triangleCount += verifyMesh(p, 0.5 + random() * 3).triangleCount;
  }
  return { seed: 20260929, profileCount: 64, triangleCount };
});

const pngBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nAAAAABJRU5ErkJggg==',
  'base64',
);
const imageId = stableId('image', 1);
const materialId = stableId('material', 1);
const hostId = stableId('part', 1);
const childId = stableId('part', 2);
const hostFeatureId = stableId('feature', 1);
const childFeatureId = stableId('feature', 2);
const jointId = stableId('joint', 1);
const moduleId = stableId('module', 1);
const assets = new Map([['assets/images/test-print.png', pngBytes]]);
const surface = (image = null) => ({
  color: '#c8b28b',
  imageId: image,
  uvTransform: { offset: [0, 0], scale: [1, 1], rotationRadians: 0 },
});
const fixture = {
  format: 'kaplugineditor.project',
  schemaVersion: 1,
  id: stableId('project', 1),
  name: '独立薄板与图像存档验证',
  units: 'mm',
  parts: [
    {
      id: hostId,
      name: '有槽底板',
      profile: {
        outline: { id: stableId('ring', 1), points: rect(0, 0, 70, 60) },
        holes: [{ id: stableId('ring', 2), points: slot }],
      },
      thicknessMm: 2,
      transform: makeTransform(),
      materialId,
      features: [{ id: hostFeatureId, kind: 'slot', polygon: slot }],
    },
    {
      id: childId,
      name: '带插舌立板',
      profile: {
        outline: {
          id: stableId('ring', 3),
          points: booleanProfile({ outline: rect(-20, 0, 40, 40), holes: [] }, tabProfile, 'union').outline,
        },
        holes: [],
      },
      thicknessMm: 2,
      transform: makeTransform(
        [20, 30, 3],
        new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)).toArray(),
      ),
      materialId,
      features: [{ id: childFeatureId, kind: 'tab', polygon: tabProfile }],
    },
  ],
  materials: [
    {
      id: materialId,
      name: '牛皮纸与测试印刷',
      front: surface(imageId),
      back: surface(),
      edgeColor: '#9f8464',
      roughness: 0.98,
    },
  ],
  modules: [{ id: moduleId, name: '底板与立板', parentId: null, partIds: [hostId, childId] }],
  joints: [
    {
      id: jointId,
      kind: 'tab-slot',
      child: { partId: childId, featureId: childFeatureId, frame: makeTransform([0, -3, 0]) },
      host: { partId: hostId, featureId: hostFeatureId, frame: makeTransform([20, 30, 0]) },
      clearanceMm: 0.2,
    },
  ],
  assemblySteps: [
    {
      id: stableId('step', 1),
      title: '插入立板',
      partIds: [hostId, childId],
      jointIds: [jointId],
      movements: [{ partId: childId, offsetMm: [0, 0, 30], coordinateSpace: 'world' }],
    },
  ],
  images: [
    {
      id: imageId,
      path: 'assets/images/test-print.png',
      mimeType: 'image/png',
      byteLength: pngBytes.length,
      sha256: sha256(pngBytes),
      width: 1,
      height: 1,
    },
  ],
  history: { revision: 0, lastBatchId: null },
};
let packed;
await test('data.ajv-and-semantic-validation.fixture', () => {
  assert.equal(validateProject(fixture, assets), true);
});
await test('data.json-roundtrip.stable-ids-and-values', () => {
  const roundtripped = JSON.parse(JSON.stringify(fixture));
  assert.deepEqual(roundtripped, fixture);
  validateProject(roundtripped, assets);
  return { partIds: roundtripped.parts.map((p) => p.id), revision: roundtripped.history.revision };
});
await test('data.zip-roundtrip.image-bytes-sha256-and-all-references', async () => {
  packed = await packProject(fixture, assets);
  const roundtripped = await unpackProject(packed);
  assert.deepEqual(roundtripped.project, fixture);
  assert.deepEqual(roundtripped.assets, assets);
  await writeFile(new URL('./evidence/roundtrip-project.kaproj', import.meta.url), packed);
  await writeFile(
    new URL('./evidence/roundtrip-project.json', import.meta.url),
    JSON.stringify(roundtripped.project, null, 2),
  );
  await writeFile(
    new URL('./evidence/roundtrip-image.png', import.meta.url),
    roundtripped.assets.values().next().value,
  );
  return {
    archiveBytes: packed.length,
    imageBytes: pngBytes.length,
    imageSha256: sha256(pngBytes),
    exactProjectEquality: true,
    exactImageEquality: true,
  };
});
const invalidData = [
  [
    'duplicate-id',
    (p) => {
      p.parts[1].id = p.parts[0].id;
    },
  ],
  [
    'missing-material',
    (p) => {
      p.parts[0].materialId = stableId('material', 999);
    },
  ],
  [
    'dangling-joint',
    (p) => {
      p.joints[0].child.partId = stableId('part', 999);
    },
  ],
  [
    'dangling-feature',
    (p) => {
      p.joints[0].child.featureId = stableId('feature', 999);
    },
  ],
  [
    'dangling-step',
    (p) => {
      p.assemblySteps[0].partIds.push(stableId('part', 999));
    },
  ],
  [
    'dangling-image',
    (p) => {
      p.materials[0].front.imageId = stableId('image', 999);
    },
  ],
  [
    'non-normalized-quaternion',
    (p) => {
      p.parts[0].transform.quaternion = [0, 0, 0, 2];
    },
  ],
  [
    'unknown-fields',
    (p) => {
      p.parts[0].arbitraryScale = 12;
    },
  ],
  [
    'module-cycle',
    (p) => {
      p.modules[0].parentId = p.modules[0].id;
    },
  ],
  [
    'newer-schema-version',
    (p) => {
      p.schemaVersion = 99;
    },
  ],
];
for (const [name, mutation] of invalidData) {
  await test(`data.reject.${name}`, () => {
    const bad = structuredClone(fixture);
    mutation(bad);
    assert.throws(() => validateProject(bad, assets));
  });
}
await test('data.zip-reject.image-corruption', async () => {
  const zip = await JSZip.loadAsync(packed);
  const corrupted = Buffer.from(pngBytes);
  corrupted[corrupted.length - 1] ^= 1;
  zip.file('assets/images/test-print.png', corrupted, { createFolders: false });
  await assert.rejects(unpackProject(await zip.generateAsync({ type: 'nodebuffer' })), /完整性/);
});
await test('data.zip-reject.missing-image', async () => {
  const zip = await JSZip.loadAsync(packed);
  zip.remove('assets/images/test-print.png');
  await assert.rejects(unpackProject(await zip.generateAsync({ type: 'nodebuffer' })), /缺少图像/);
});
await test('data.zip-reject.path-traversal', async () => {
  const zip = await JSZip.loadAsync(packed);
  zip.file('../outside.txt', 'proof only', { createFolders: false });
  await assert.rejects(unpackProject(await zip.generateAsync({ type: 'nodebuffer' })), /非法资源路径/);
});

const batch = (n, operations, expectedRevision = 0) => ({
  id: stableId('batch', n),
  expectedRevision,
  operations,
});
let successfulTransaction;
await test('history.batch-success.commits-once', () => {
  successfulTransaction = applyBatchProof(
    fixture,
    assets,
    batch(1, [
      { type: 'renamePart', partId: childId, name: '重命名立板' },
      { type: 'movePart', partId: childId, positionMm: [22, 30, 3] },
    ]),
  );
  assert.equal(successfulTransaction.project.history.revision, 1);
  assert.equal(successfulTransaction.project.parts[1].name, '重命名立板');
  assert.deepEqual(successfulTransaction.project.parts[1].transform.positionMm, [22, 30, 3]);
  assert.equal(fixture.history.revision, 0);
  assert.equal(fixture.parts[1].name, '带插舌立板');
  return { operationCount: 2, committedRevisionIncrement: 1 };
});
await test('history.batch-failure.all-prior-changes-rolled-back', () => {
  const before = JSON.stringify(fixture);
  const beforeHash = sha256(Buffer.from(before));
  assert.throws(() =>
    applyBatchProof(
      fixture,
      assets,
      batch(2, [
        { type: 'renamePart', partId: hostId, name: '不应保留' },
        { type: 'movePart', partId: childId, positionMm: [200, 30, 3] },
        { type: 'setThickness', partId: childId, thicknessMm: -1 },
      ]),
    ),
  );
  assert.equal(JSON.stringify(fixture), before);
  assert.equal(fixture.history.revision, 0);
  return { failedOperation: 3, unchangedProjectSha256: beforeHash, committedRevisionIncrement: 0 };
});
await test('history.batch-failure.dangling-references-rolled-back', () => {
  const before = JSON.stringify(fixture);
  assert.throws(
    () => applyBatchProof(fixture, assets, batch(3, [{ type: 'removePart', partId: childId }])),
    /不存在/,
  );
  assert.equal(JSON.stringify(fixture), before);
});
await test('history.batch-reject.stale-revision', () => {
  assert.throws(
    () =>
      applyBatchProof(
        successfulTransaction.project,
        assets,
        batch(4, [{ type: 'renamePart', partId: hostId, name: '旧请求' }], 0),
      ),
    /版本过期/,
  );
});
await test('history.undo.restores-entire-batch-and-increments-revision', () => {
  const restored = undoBatchProof(
    successfulTransaction.project,
    assets,
    successfulTransaction,
    stableId('batch', 5),
  );
  assert.equal(restored.history.revision, 2);
  const comparable = structuredClone(restored);
  comparable.history = structuredClone(fixture.history);
  assert.deepEqual(comparable, fixture);
  return {
    revisions: [
      fixture.history.revision,
      successfulTransaction.project.history.revision,
      restored.history.revision,
    ],
    contentRestored: true,
  };
});

await test('performance.150-perforated-extrusions-and-100-booleans', () => {
  const extrusionStart = performance.now();
  let triangles = 0;
  for (let i = 0; i < 150; i++) {
    const g = extrudeProfile(boxWithHoles, 2);
    triangles += g.getAttribute('position').count / 3;
    g.dispose();
  }
  const extrusionMs = performance.now() - extrusionStart;
  const booleanStart = performance.now();
  for (let i = 0; i < 100; i++) {
    booleanProfile(tabbed, rect(45, 20, 12.2, 2.2), 'difference');
  }
  return {
    extrusionCount: 150,
    triangleCount: triangles,
    extrusionMs: +extrusionMs.toFixed(2),
    booleanCount: 100,
    booleanMs: +(performance.now() - booleanStart).toFixed(2),
    scope: 'Node CPU only; no WebGL/UI performance claim',
  };
});

await writeFile(
  new URL('./project-schema.proposal.json', import.meta.url),
  JSON.stringify(projectSchema, null, 2),
);
const svgProfile = (profile, x, caption) => {
  const d = [profile.outline, ...profile.holes]
    .map((r) => `M ${r.map((p) => `${p[0]},${p[1]}`).join(' L ')} Z`)
    .join(' ');
  return `<g transform="translate(${x},75)"><path d="${d}" fill="#ddc398" stroke="#523f2e" stroke-width="0.75" fill-rule="evenodd"/><text x="0" y="-28" font-size="8" fill="#242424">${caption}</text></g>`;
};
await writeFile(
  new URL('./evidence/geometry-cases.svg', import.meta.url),
  `<svg xmlns="http://www.w3.org/2000/svg" width="1020" height="440" viewBox="0 0 440 190"><rect width="440" height="190" fill="#f5f1e9"/><text x="12" y="20" font-family="sans-serif" font-size="10">Geometry proof: actual test outlines, millimetres</text>${svgProfile(concave, 15, 'Concave + hole')}${svgProfile(tabbed, 126, 'Tab union')}${svgProfile(edgeSlotted, 237, 'Closed + open slot')}<text x="15" y="180" font-family="sans-serif" font-size="6">1.8 / 2 mm sheets; no bevels. SVG is evidence, not a rendered view or production cutting template.</text></svg>`,
);

const report = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  platform: process.platform,
  architecture: process.arch,
  elapsedMs: +(performance.now() - started).toFixed(2),
  passed: results.filter((r) => r.status === 'PASS').length,
  failed: results.filter((r) => r.status === 'FAIL').length,
  cases: results,
};
await writeFile(new URL('./evidence/results.json', import.meta.url), JSON.stringify(report, null, 2));
console.log(`\n${report.passed} passed, ${report.failed} failed; ${report.elapsedMs} ms total.`);
if (report.failed) {
  process.exitCode = 1;
}
