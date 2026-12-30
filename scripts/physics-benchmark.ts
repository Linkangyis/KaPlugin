import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { makePhysicsInput, physicsError, type PhysicsInput } from '../src/physics/types';
import { simulateGravity } from '../src/physics/simulate';
const flag = (name: string) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const directory = path.resolve('tmp/physics-performance');
await fs.mkdir(directory, { recursive: true });
const inputsPath = path.join(directory, 'inputs.json');
if (flag('--recovery')) {
  const recovery = JSON.parse(await fs.readFile(flag('--recovery')!, 'utf8'));
  const inputs = recovery.snapshot.workspace.projects
    .filter((p: any) => p.parts.length)
    .map((p: any) => makePhysicsInput(p));
  await fs.writeFile(inputsPath, JSON.stringify(inputs));
}
const inputs: PhysicsInput[] = JSON.parse(await fs.readFile(inputsPath, 'utf8'));
const reports: any[] = [];
for (const input of inputs) {
  const start = performance.now();
  console.log(
    `Benchmark ${input.parts.length} parts / ${input.joints.filter((j) => j.type === 'glue').length} glue records`,
  );
  let last = 0;
  try {
    const result = await simulateGravity(input, (p) => {
      if (performance.now() - last > 10000) {
        last = performance.now();
        console.log(p.message);
      }
    });
    reports.push({ ...result, wallMs: performance.now() - start });
  } catch (error) {
    reports.push({ ...physicsError(input, error), wallMs: performance.now() - start });
  }
  const r = reports.at(-1);
  console.log(
    JSON.stringify({
      parts: r.bodyCount,
      colliders: r.colliderCount,
      status: r.status,
      wallMs: r.wallMs,
      moved: r.parts.filter((p: any) => p.failed).length,
      error: r.error,
    }),
  );
}
const output = path.join(directory, (flag('--label') || 'current') + '.json');
await fs.writeFile(output, JSON.stringify(reports, null, 2));
console.log(output);
