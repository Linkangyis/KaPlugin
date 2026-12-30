import fs from 'node:fs/promises';
import path from 'node:path';
import { EditorEngine } from '../src/core/engine';
import { createGearMechanismDemo } from '../src/io/gear-demo';
import { inspectSolidIntersections } from '../src/manufacturing/solid-inspection';
import { validateMechanicsReadiness } from '../src/mechanics/validation';
import { bom, zipProject } from '../src/io/project';

const engine = new EditorEngine();
const stages: { label: string; partCount: number }[] = [];
const directory = path.resolve('tmp/gear-demo');
await fs.mkdir(directory, { recursive: true });
try {
  const result = await createGearMechanismDemo(engine, (label) => {
    stages.push({ label, partCount: engine.activeProject?.parts.length ?? 0 });
    console.log(label);
  });
  const project = engine.getProject(result.projectId);
  const solids = inspectSolidIntersections(project);
  const readiness = validateMechanicsReadiness(project);
  await fs.writeFile(path.join(directory, 'project.json'), JSON.stringify(project, null, 2));
  await fs.writeFile(path.join(directory, 'BOM.csv'), bom(project));
  const archive = await zipProject(project);
  await fs.writeFile(path.join(directory, 'demo.kaproj'), new Uint8Array(await archive.arrayBuffer()));
  await fs.writeFile(
    path.join(directory, 'build-report.json'),
    JSON.stringify({ result, stages, solids, readiness }, null, 2),
  );
  console.log(
    JSON.stringify(
      {
        result,
        solids: {
          status: solids.status,
          maxPenetrationMm: solids.maxPenetrationMm,
          intersections: solids.pairs,
        },
        readiness,
      },
      null,
      2,
    ),
  );
} catch (error) {
  if (engine.activeProject) {
    await fs.writeFile(
      path.join(directory, 'failed-project.json'),
      JSON.stringify(engine.activeProject, null, 2),
    );
  }
  throw error;
}
