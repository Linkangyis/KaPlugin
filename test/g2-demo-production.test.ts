import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { EditorEngine } from '../src/core/engine';
import { localToWorld } from '../src/core/geometry';
import { validateProject } from '../src/core/validation';
import { createG2MechanismDemo, getG2DesignPrototype, type G2DemoKind } from '../src/io/g2-demo';
import { g2DemoDocumentationHTML } from '../src/io/g2-design-documents';
import { bom, zipProject, decodeProject } from '../src/io/project';
import { geometryDigest } from '../src/mechanics/generation-stamp';
import { prepareIsolatedG2Runtime } from '../src/mechanics/g2-runtime';
import { inspectSolidIntersections } from '../src/manufacturing/solid-inspection';
import { inspectProduction } from '../src/manufacturing/preflight';
import {
  packSheets,
  productionPreflight,
  sheetSVG,
  sheetDXF,
  offsetProfile,
  placementPoint,
} from '../src/manufacturing/model';
import { sheetAI } from '../src/manufacturing/illustrator';
import { sheetPathSVG } from '../src/manufacturing/path-export';
import { getSheetStockId } from '../src/manufacturing/stocks';

const kinds: G2DemoKind[] = ['internal', 'rack', 'planetary', 'fourbar', 'cam'];
const count = { internal: 35, rack: 30, planetary: 71, fourbar: 56, cam: 38 };
function aiRings(ai: string): number[][][] {
  const rings: number[][][] = [];
  const body = ai.split('%%EndSetup\n')[1].split('%%PageTrailer')[0];
  let active: number[][] | undefined;
  for (const line of body.split('\n')) {
    const match = /^(-?[\d.]+) (-?[\d.]+) ([mL])$/.exec(line);
    if (match) {
      if (match[3] === 'm') {
        assert.equal(active, undefined);
        active = [];
      }
      assert.ok(active);
      active.push([(Number(match[1]) * 25.4) / 72, (Number(match[2]) * 25.4) / 72]);
    } else if (line === 's') {
      assert.ok(active && active.length >= 3);
      rings.push(active);
      active = undefined;
    }
  }
  assert.equal(active, undefined);
  return rings;
}
function dxfRings(dxf: string): number[][][] {
  const pairs = dxf.trim().split(/\r?\n/);
  const rings: number[][][] = [];
  let ring: number[][] | undefined;
  for (let index = 0; index < pairs.length; index += 2) {
    if (pairs[index] === '0' && pairs[index + 1] === 'LWPOLYLINE') {
      ring = [];
      rings.push(ring);
    }
    if (pairs[index] === '10' && ring) {
      assert.equal(pairs[index + 2], '20');
      ring.push([Number(pairs[index + 1]), Number(pairs[index + 3])]);
      index += 2;
    }
  }
  return rings;
}
const isolatedKind = process.env.KAP_G2_DEMO_TEST_KIND;
// Keep each geometry-heavy certificate in a fresh ordinary Node process. The
// bundled Windows V8 has previously exited natively after repeated hot sweeps;
// no solver flag, geometry tolerance, certificate or result is changed here.
if (!isolatedKind) {
  for (const kind of kinds) {
    test(`${kind} design sample software evidence`, {}, async () => {
      const environment: NodeJS.ProcessEnv = { ...process.env, KAP_G2_DEMO_TEST_KIND: kind };
      delete environment.NODE_TEST_CONTEXT;
      const run = await promisify(execFile)(
        process.execPath,
        [
          '--import',
          'tsx',
          '--test',
          '--test-reporter=spec',
          '--test-name-pattern',
          `${kind} design sample uses`,
          'test/g2-demo-production.test.ts',
        ],
        { env: environment, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      );
      assert.match(run.stdout, /pass 1/);
      assert.doesNotMatch(run.stdout, /fail [1-9]/);
    });
  }
}
for (const kind of kinds.filter((kind) => kind === isolatedKind)) {
  test(
    `${kind} design sample uses registered real staged commands, one common frame, every Part once and complete same-stock cut contours`,
    {},
    async () => {
      const engine = new EditorEngine();
      const called: { name: string; args: any; result: any }[] = [];
      const execute = engine.execute.bind(engine);
      engine.execute = async (name, args) => {
        const result = await execute(name, args);
        called.push({ name, args, result });
        return result;
      };
      const result = await createG2MechanismDemo(engine, kind);
      const project = engine.getProject(result.projectId);
      const source = await getG2DesignPrototype(kind);
      assert.equal(project.parts.length, count[kind]);
      assert.equal(result.stageCount, called.filter((call) => call.name === 'kap_edit_stage').length);
      assert.ok(result.stageCount >= 14);
      assert.ok(called.every((call) => !['kap_project_import_data', 'kap_batch'].includes(call.name)));
      for (const call of called.filter((call) => call.name === 'kap_edit_stage')) {
        assert.ok(call.args.commands.length <= 50);
        assert.equal(call.args.expectedRevision, call.result.revision - 1);
        for (const [index, command] of call.args.commands.entries()) {
          if (command.as) {
            assert.equal(call.result.idMap[command.as], call.result.results[index].id);
          }
        }
      }
      assert.deepEqual(
        validateProject(project).filter((diagnostic) => diagnostic.severity === 'error'),
        [],
      );
      for (const part of source.parts) {
        const actual = project.parts.find((actual) => actual.id === result.sourceIds[part.id])!;
        assert.ok(actual);
        assert.notEqual(actual.id, part.id);
        assert.equal(await geometryDigest(actual), await geometryDigest(part));
        for (let axis = 0; axis < 3; axis++) {
          assert.ok(Math.abs(actual.position[axis] - part.position[axis]) < 1e-10);
        }
        assert.equal(actual.stockId, result.sourceIds[part.stockId!]);
      }
      assert.equal(result.assembly.status, 'passed');
      assert.equal(result.assembly.checkedPairs, (count[kind] * (count[kind] - 1)) / 2);
      const used = project.steps.flatMap((step) => step.partIds);
      assert.equal(used.length, count[kind]);
      assert.equal(new Set(used).size, count[kind]);
      assert.ok(project.steps.every((step) => step.partIds.length === 1));
      assert.equal(inspectSolidIntersections(project).status, 'passed');
      const frameRoots = project.mechanics!.mechanisms[0].frameBodyIds;
      assert.equal(frameRoots.length, 1, 'actual common stock-backed frame replaces unlisted bench clamps');
      const frames = project.mechanics!.bodies.filter((body) => body.role === 'frame');
      const parent = new Map(frames.map((body) => [body.id, body.id]));
      const root = (id: string): string => (parent.get(id) === id ? id : root(parent.get(id)!));
      for (const joint of project.mechanics!.motionJoints.filter((joint) => joint.type === 'fixed')) {
        parent.set(root(joint.bodyBId), root(joint.bodyAId));
      }
      assert.equal(new Set(frames.map((body) => root(body.id))).size, 1);
      const minY = Math.min(
        ...project.parts.flatMap((part) =>
          part.outline.flatMap((point) =>
            [-part.thickness / 2, part.thickness / 2].map((z) => localToWorld(part, [...point, z])[1]),
          ),
        ),
      );
      assert.ok(Math.abs(minY) < 1e-8);
      const layout = packSheets(project);
      assert.equal(layout.placements.length, count[kind]);
      assert.equal(new Set(layout.placements.map((placement) => placement.partId)).size, count[kind]);
      assert.deepEqual(
        productionPreflight(project, layout, false).filter((diagnostic) => diagnostic.severity === 'error'),
        [],
      );
      const directory = join(process.cwd(), 'tmp', 'g2-design-production', kind, 'node-evidence');
      await mkdir(directory, { recursive: true });
      for (let sheet = 0; sheet < layout.sheetCount; sheet++) {
        const placements = layout.placements.filter((placement) => placement.sheet === sheet);
        const stockId = getSheetStockId(layout, sheet);
        const parts = placements.map((placement) =>
          project.parts.find((part) => part.id === placement.partId)!,
        );
        assert.ok(parts.every((part) => part.stockId === stockId));
        const rings = parts.reduce((sum, part) => sum + offsetProfile(part, 0.06).length, 0);
        const svg = sheetSVG(project, layout, sheet);
        const ai = sheetAI(project, layout, sheet);
        const dxf = sheetDXF(project, layout, sheet);
        const prefix = join(directory, `sheet-${sheet + 1}`);
        assert.equal((svg.match(/data-part-id=/g) || []).length, placements.length);
        assert.equal((ai.match(/^s$/gm) || []).length, rings);
        assert.equal((dxf.match(/LWPOLYLINE/g) || []).length, rings);
        assert.match(dxf, /\$INSUNITS\r\n70\r\n4/);
        assert.match(ai, /%%KaPluginSheetMM: 600 450/);
        const expected = placements.flatMap((placement) =>
          offsetProfile(
            project.parts.find((part) => part.id === placement.partId)!,
            0.06,
          ).map((ring) =>
            ring.map((point) => {
              const [x, y] = placementPoint(
                project.parts.find((part) => part.id === placement.partId)!,
                placement,
                point,
              );
              return [x, 450 - y];
            }),
          ),
        );
        for (const decoded of [aiRings(ai), dxfRings(dxf)]) {
          assert.equal(decoded.length, expected.length);
          for (let ring = 0; ring < expected.length; ring++) {
            assert.equal(decoded[ring].length, expected[ring].length);
            for (let vertex = 0; vertex < expected[ring].length; vertex++) {
              for (let axis = 0; axis < 2; axis++) {
                assert.ok(Math.abs(decoded[ring][vertex][axis] - expected[ring][vertex][axis]) <= 0.000051);
              }
            }
          }
        }
        for (const part of parts) {
          assert.ok(svg.includes(part.id));
          assert.ok(ai.includes(part.id));
        }
        await writeFile(prefix + '.svg', sheetPathSVG(project, layout, sheet));
        await writeFile(prefix + '.ai', ai);
        await writeFile(prefix + '.dxf', dxf);
        assert.match(sheetPathSVG(project, layout, sheet), /inkscape:label="CUT"/);
      }
      const csv = bom(project);
      for (const part of project.parts) {
        assert.ok(csv.includes(part.code));
      }
      assert.match(csv, /桦木/);
      await writeFile(join(directory, 'BOM.csv'), csv);
      await writeFile(join(directory, 'design.html'), g2DemoDocumentationHTML(project, result.documentation));
      await writeFile(join(directory, 'design.json'), JSON.stringify(result.documentation, null, 2));
      assert.equal(result.documentation.physicalEvidence, 'not-tested');
      assert.equal(
        result.documentation.glueFaces.length,
        project.joints.filter((joint) => joint.type === 'glue').length,
      );
      assert.ok(
        result.documentation.glueFaces.every((glue) =>
          project.joints.some(
            (joint) => joint.id === glue.jointId && joint.partA === glue.partA && joint.partB === glue.partB,
          ),
        ),
      );
      const decoded = await decodeProject(await zipProject({ ...project, layout }), project.name + '.kaproj');
      assert.deepEqual(decoded.mechanics, project.mechanics);
      // The default Edge/Worker test independently executes the original complete
      // world certificate and total production gate. Repeating that high-load proof
      // here is an explicit native-runtime diagnostic, not a replacement gate.
      const runtime = await prepareIsolatedG2Runtime(project, result.mechanismId);
      assert.equal(runtime.boardSourceReport.status, 'passed');
      runtime.dispose();
      const production =
        process.env.KAP_G2_DEMO_NODE_FULL_CERTIFICATE === '1'
          ? await inspectProduction({ ...project, layout })
          : null;
      const construction = production?.assembly?.mechanics?.[0];
      if (production) {
        assert.equal(construction?.status, 'passed', JSON.stringify(construction?.diagnostics));
        assert.equal(production.valid, false);
        assert.equal(production.physics, null);
        assert.ok(
          production.diagnostics.some((diagnostic) => diagnostic.code === 'MECHANISM_LOAD_CHECK_UNAVAILABLE'),
        );
      }
      await writeFile(
        join(directory, 'software-evidence.json'),
        JSON.stringify(
          {
            kind,
            sourceIds: result.sourceIds,
            partCount: count[kind],
            stageCount: result.stageCount,
            assembly: result.assembly,
            construction,
            production,
            layout,
          },
          null,
          2,
        ),
      );
    },
  );
}

if (!isolatedKind) {
  test('staged sample construction detects concurrent build and active-project changes without modifying another project', async () => {
    const engine = new EditorEngine();
    const first = createG2MechanismDemo(engine, 'rack');
    await assert.rejects(createG2MechanismDemo(engine, 'internal'), { code: 'G2_DEMO_BUSY' });
    await first;
    const other = await engine.execute('kap_project_create', { name: '用户工程' });
    const before = JSON.stringify(engine.getProject(other.id));
    let switchRequested = false;
    await assert.rejects(
      createG2MechanismDemo(engine, 'internal', () => {
        if (!switchRequested) {
          switchRequested = true;
          void engine.execute('kap_project_activate', { projectId: other.id });
        }
      }),
      { code: 'G2_DEMO_PROJECT_SWITCHED' },
    );
    assert.equal(JSON.stringify(engine.getProject(other.id)), before);
    const retained = engine.state.projects.find(
      (project) => project.id !== other.id && project.name === '全板件内齿传动样件',
    );
    assert.ok(retained);
    assert.ok(retained.parts.length < 35);
  });
}
