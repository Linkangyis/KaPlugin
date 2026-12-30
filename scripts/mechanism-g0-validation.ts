import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { mechanismG0Fixture } from '../test/fixtures/mechanism-g0';
import { startBrowserTestServer } from '../test/render-browser-harness';
import { bom, zipProject } from '../src/io/project';
import { sheetSVG, sheetDXF } from '../src/manufacturing/model';
import { sheetAI } from '../src/manufacturing/illustrator';
import { sheetPathSVG } from '../src/manufacturing/path-export';
import { generateSpurGear } from '../src/mechanics/gear-profile';
import { inspectRotatingProfiles } from '../src/mechanics/continuous-rotation';
import { compileGearTrain, sampleGearTrain, sliderCrankRange } from '../src/mechanics/kinematics';

// Source-owned validation evidence only. Never deploys or modifies an active editor project.
const directory = path.resolve('tmp/mechanism-g0', new Date().toISOString().replaceAll(/[:.]/g, '-'));
await fs.mkdir(directory, { recursive: true });
const fixture = mechanismG0Fixture();
const project = fixture.project;
const archive = await zipProject(project);
await fs.writeFile(
  path.join(directory, 'board-construction-coupon.kaproj'),
  new Uint8Array(await archive.arrayBuffer()),
);
await fs.writeFile(path.join(directory, 'BOM.csv'), bom(project));
const sheets = [];
for (let sheet = 0; sheet < project.layout!.sheetCount; sheet++) {
  const folder = path.join(directory, 'stocks', 'g0-wood-3mm', 'sheets', String(sheet + 1).padStart(3, '0'));
  await fs.mkdir(folder, { recursive: true });
  const svg = sheetPathSVG(project, project.layout!, sheet);
  await fs.writeFile(path.join(folder, 'CUT.svg'), svg);
  await fs.writeFile(path.join(folder, 'CUT.ai'), sheetAI(project, project.layout!, sheet));
  await fs.writeFile(path.join(folder, 'CUT.dxf'), sheetDXF(project, project.layout!, sheet));
  await fs.writeFile(
    path.join(folder, 'layout-preview.svg'),
    sheetSVG(project, project.layout!, sheet, true),
  );
  sheets.push({
    stockId: 'g0-wood-3mm',
    sheet: sheet + 1,
    relativeDirectory: path.relative(directory, folder),
    cutSource: 'svg',
  });
}
const fullCycles = [];
for (const drivenTeeth of [40, 60]) {
  const a = generateSpurGear({ teeth: 20, moduleMm: 2, backlashMm: 0.12 });
  const b = generateSpurGear({ teeth: drivenTeeth, moduleMm: 2, backlashMm: 0.12 });
  const cycle = inspectRotatingProfiles(
    { id: 'input20', ...a, center: [0, 0], initialAngleRad: 0, angleDeltaRad: (Math.PI * 2) / 20 },
    {
      id: `output${drivenTeeth}`,
      ...b,
      center: [20 + drivenTeeth, 0],
      initialAngleRad: Math.PI + Math.PI / drivenTeeth,
      angleDeltaRad: (-Math.PI * 2) / drivenTeeth,
    },
  );
  assert.equal(cycle.status, 'passed', JSON.stringify(cycle));
  fullCycles.push({
    teeth: [20, drivenTeeth],
    moduleMm: 2,
    backlashMm: 0.12,
    verifiedToothSymmetryPeriodInputRad: (Math.PI * 2) / 20,
    ...cycle,
  });
}
const train = compileGearTrain({
  shafts: [{ id: 'input' }, { id: 'middle' }, { id: 'output' }],
  gears: [
    { id: 'g20-a', shaftId: 'input', teeth: 20 },
    { id: 'g40', shaftId: 'middle', teeth: 40, phaseRad: Math.PI + Math.PI / 40 },
    { id: 'g20-b', shaftId: 'middle', teeth: 20 },
    { id: 'g60', shaftId: 'output', teeth: 60, phaseRad: Math.PI + Math.PI / 60 },
  ],
  meshes: [
    { id: 'mesh1', type: 'external', gearAId: 'g20-a', gearBId: 'g40' },
    { id: 'mesh2', type: 'external', gearAId: 'g20-b', gearBId: 'g60' },
  ],
  drives: [{ id: 'hand-input', shaftId: 'input', angularVelocityRadPerSec: Math.PI * 2 }],
});
const motion = sampleGearTrain(train, 1);
const sliderRange = sliderCrankRange({ crankRadiusMm: 10, rodLengthMm: 40 });
assert.ok(Math.abs(motion.shafts[2].rpm - 10) < 1e-10);
assert.ok(Math.abs(sliderRange.strokeMm - 20) < 1e-10);

// Browser render uses only the current Part extrusion path, with visible laminate edges.
const html =
  '<!doctype html><html><head><meta charset="UTF-8"></head><body style="margin:0;background:#f5f4ef"></body></html>';
const server = await startBrowserTestServer('mechanism-g0', '/mechanism-g0-preview', html);
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let previewRender;
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1000, height: 780 }, deviceScaleFactor: 1 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.url);
  await page.addInitScript('globalThis.__name = (value) => value;');
  await page.reload();
  previewRender = await page.evaluate(async () => {
    const threePath = '/node_modules/three/build/three.module.js';
    const fixturePath = '/test/fixtures/mechanism-g0.ts';
    const geometryPath = '/src/render/geometry.ts';
    // Vite resolves the source module's normal Three.js dependency through the existing fixture.
    const THREE = await import(threePath);
    const { mechanismG0Fixture } = await import(fixturePath);
    const { makePartGeometry, partQuaternion } = await import(geometryPath);
    const { project, frame, shaft } = mechanismG0Fixture();
    const source = JSON.stringify(project);
    const fixed = new Set(frame.parts.map((part: { id: string }) => part.id));
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f5f4ef');
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(1000, 780);
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    document.body.appendChild(renderer.domElement);
    const camera = new THREE.PerspectiveCamera(36, 1000 / 780, 0.1, 1000);
    camera.position.set(120, 100, 140);
    camera.lookAt(0, 25, 2);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x777061, 2));
    const light = new THREE.DirectionalLight(0xffffff, 3);
    light.position.set(80, 120, 90);
    scene.add(light);
    const group = new THREE.Group();
    scene.add(group);
    for (const part of project.parts) {
      const geometry = makePartGeometry(part);
      const material = new THREE.MeshStandardMaterial({
        color: part.id === 'G-20' ? '#cfa94c' : fixed.has(part.id) ? '#ad895e' : '#e0c18d',
        roughness: 0.9,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.fromArray(part.position);
      mesh.quaternion.copy(partQuaternion(part));
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geometry),
        new THREE.LineBasicMaterial({ color: '#53452f', transparent: true, opacity: 0.45 }),
      );
      mesh.add(edges);
      group.add(mesh);
    }
    renderer.render(scene, camera);
    const result = {
      partMeshCount: group.children.length,
      shaftLayerCount: shaft.shaftPartIds.length,
      sourceUnchanged: source === JSON.stringify(project),
      renderer: renderer.info.render,
    };
    (window as unknown as { cleanup: () => void }).cleanup = () => {
      group.traverse((node: { geometry?: { dispose: () => void }; material?: { dispose: () => void } }) => {
        node.geometry?.dispose();
        node.material?.dispose();
      });
      renderer.dispose();
      renderer.forceContextLoss();
    };
    return result;
  });
  assert.equal(previewRender.partMeshCount, 16);
  assert.equal(previewRender.sourceUnchanged, true);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: path.join(directory, 'board-construction-preview.png') });
  await page.evaluate(() => (window as unknown as { cleanup: () => void }).cleanup());
} finally {
  await browser?.close();
  await server.close();
}
const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
  encoding: 'utf8',
  windowsHide: true,
}).trim();
const sourceTreeDirty =
  execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8', windowsHide: true }).trim().length > 0;
const sourceFiles = [
  'src/mechanics/gear-profile.ts',
  'src/mechanics/board-components.ts',
  'src/mechanics/kinematics.ts',
  'src/mechanics/continuous-rotation.ts',
];
const sourceDigests = await Promise.all(
  sourceFiles.map(async (file) => ({
    file,
    sha256: createHash('sha256')
      .update(await fs.readFile(file))
      .digest('hex'),
  })),
);
const report = {
  kind: 'G0 technical-validation-evidence',
  createdAt: new Date().toISOString(),
  sourceCommit: commit,
  sourceTreeDirty,
  sourceDigests,
  physicalPrototype: 'not built / no material strength, wear or efficiency certification',
  productionRelease: false,
  editorMechanismUiIntegrated: false,
  newMcpToolsRegistered: 0,
  boardCount: project.parts.length,
  physicalBoardsOnly: true,
  shaftLayers: fixture.shaft.shaftPartIds.length,
  shaftLengthMm: fixture.shaft.metrics.shaftLengthMm,
  boardThicknessMm: 3,
  nominalPartProfileSha256: createHash('sha256')
    .update(JSON.stringify(project.parts.map((part) => [part.id, part.outline, part.holes, part.thickness])))
    .digest('hex'),
  exportScope: 'cut-file validation coupon; not a production-approved toy package',
  sheets,
  fullCycles,
  idealMotion: {
    rpm: motion.shafts.map((shaft) => ({ id: shaft.id, rpm: shaft.rpm })),
    fullPoseRepeatInputTurns: train.fullPoseRepeatInputTurns,
    sliderRange,
  },
  previewRender,
};
await fs.writeFile(path.join(directory, 'validation.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ directory, ...report }, null, 2));
