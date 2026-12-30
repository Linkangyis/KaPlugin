import fs from 'node:fs/promises';
import { createValidationDemo } from '../src/io/validation-demo';
import { assertValidProject } from '../src/core/validation';
import { productionPreflight, packSheets } from '../src/manufacturing/model';
import { makePhysicsInput } from '../src/physics/types';
import { simulateGravity } from '../src/physics/simulate';
import { zipProject } from '../src/io/project';
import type { Project } from '../src/core/types';
const directory = 'tmp/physics-audit';
await fs.mkdir(directory, { recursive: true });
await fs.mkdir('release/examples', { recursive: true });
const demo = createValidationDemo();
assertValidProject(demo);
const staticIssues = productionPreflight(demo);
if (staticIssues.length) {
  throw new Error(JSON.stringify(staticIssues));
}
const physics = await simulateGravity(makePhysicsInput(demo));
if (!physics.passed) {
  throw new Error(JSON.stringify(physics.diagnostics));
}
await fs.writeFile(directory + '/glued-house.json', JSON.stringify(demo));
await fs.writeFile(
  'release/examples/glued-house-validation.kaproj',
  new Uint8Array(await (await zipProject(demo)).arrayBuffer()),
);
const floating = structuredClone(demo);
for (const p of floating.parts) {
  p.position[1] += 100;
}
const negative = await simulateGravity(makePhysicsInput(floating));
if (negative.passed || !negative.diagnostics.some((d) => d.code === 'PHYSICS_ASSEMBLY_MOVED')) {
  throw new Error('Floating assembly was incorrectly accepted');
}
await fs.writeFile(directory + '/demo-physics.json', JSON.stringify({ physics, negative }, null, 2));
// A new independent copy of the real user scene; the active project and its recovery file remain unchanged.
const recovery = JSON.parse(
  await fs.readFile('C:/Users/Aa196/AppData/Local/KaPluginEditor/recovery.json', 'utf8'),
);
const source: Project = recovery.snapshot.workspace.projects.find(
  (p: Project) => p.id === 'project_a6210dd2-f21a-4ab2-9a3a-787b8a6ad576',
);
const copy = structuredClone(source);
copy.id = 'pr02-glue-audit-copy-20260930';
copy.name = 'PR-02 · 胶接锚点修正验证副本';
copy.revision = 0;
copy.createdAt = copy.updatedAt = new Date().toISOString();
const joint = copy.joints.find((j) => j.id === 'joint_4208b9a1-3a37-4b69-a84b-0ab81670da14');
if (!joint) {
  throw new Error('Expected P27 joint not found; refusing an unrelated edit');
}
joint.anchorA = [-4.5, -1, 0];
joint.anchorB = [114.425, -61, 0];
joint.clearance = 0.2;
joint.notes =
  '在 P27 插舌左侧与 P01 槽壁之间薄涂胶（名义间隙0.075 mm），保持定位直到固化。原锚点位于底板槽内空白，已改为材料表面。';
for (const step of copy.steps) {
  if (step.partIds.includes('ruin_P27')) {
    step.notes += '\n' + joint.notes;
  }
}
copy.layout = packSheets(copy);
assertValidProject(copy);
const copyPhysics = await simulateGravity(makePhysicsInput(copy));
if (!copyPhysics.passed || copyPhysics.diagnostics.some((d) => d.code === 'PHYSICS_GLUE_NOT_APPLIED')) {
  throw new Error(JSON.stringify(copyPhysics.diagnostics));
}
await fs.writeFile(directory + '/pr02-corrected.json', JSON.stringify(copy));
await fs.writeFile(directory + '/pr02-corrected-physics.json', JSON.stringify(copyPhysics, null, 2));
await fs.writeFile(
  'release/examples/pr02-glue-corrected-copy.kaproj',
  new Uint8Array(await (await zipProject(copy)).arrayBuffer()),
);
console.log(
  JSON.stringify({
    demo: {
      parts: demo.parts.length,
      rigidBodies: physics.rigidBodyCount,
      glues: physics.fixedGlueCount,
      maxDisplacementMm: physics.maxDisplacementMm,
      issues: staticIssues.length,
      sheets: demo.layout!.sheetCount,
    },
    realSceneCopy: {
      parts: copy.parts.length,
      glues: copyPhysics.fixedGlueCount,
      rigidBodies: copyPhysics.rigidBodyCount,
      maxDisplacementMm: copyPhysics.maxDisplacementMm,
      productionErrors: productionPreflight(copy)
        .filter((d) => d.severity === 'error')
        .map((d) => d.code),
    },
  }),
);
