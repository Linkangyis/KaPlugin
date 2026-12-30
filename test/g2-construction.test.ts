import test from 'node:test';
import assert from 'node:assert/strict';
import { internalProject, planetaryProject, rackProject, profilePart } from './fixtures/g2-projects';
import { fourBarProject } from './fixtures/fourbar-project';
import { camProject } from './fixtures/cam-project';
import {
  inspectG2Construction,
  isG2ConstructionCurrent,
  verifiedG2ConstructionEdges,
} from '../src/mechanics/g2-construction';
import { augmentAssemblyConnectionsWithMechanics } from '../src/mechanics/inspection';
import { inspectConnections } from '../src/manufacturing/connection-inspection';
import { inspectAssemblyWithMechanics } from '../src/manufacturing/assembly-inspection';
import type { Project } from '../src/core/types';

test(
  'original G2 certificates cover all actual source boards and records, adding real nonrigid contacts to the whole assembly graph',
  {},
  async () => {
    for (const [make, expectedKinds] of [
      [internalProject, ['internal-gear-mesh']],
      [planetaryProject, ['gear-mesh', 'internal-gear-mesh']],
      [rackProject, ['rack-pinion-mesh']],
      [fourBarProject, []],
      [camProject, ['cam-roller-contact']],
    ] as const) {
      const p = await make();
      const before = JSON.stringify(p);
      const id = p.mechanics!.mechanisms[0].id;
      const report = await inspectG2Construction(p, id);
      assert.equal(report.status, 'passed', JSON.stringify(report.diagnostics));
      assert.equal(report.g2CertificateVersion, 1);
      assert.match(report.sourceDigest, /^[0-9a-f]{64}$/);
      assert.equal(isG2ConstructionCurrent(p, report), true);
      const bodyParts = new Set(p.mechanics!.bodies.flatMap((b) => b.partIds));
      assert.equal(report.partSources.length, bodyParts.size);
      assert.ok(
        report.partSources.every(
          (part) =>
            part.geometryDigest.length === 64 &&
            part.designPoseDigest.length === 64 &&
            part.stockManufacturingDigest.length === 64,
        ),
      );
      assert.deepEqual(report.mechanismMembers!.bodyIds, p.mechanics!.mechanisms[0].bodyIds);
      assert.ok(
        report.evidence.some((e) => e.check === 'g2-world-motion' && e.partIds.length === p.parts.length),
      );
      const graph = augmentAssemblyConnectionsWithMechanics(p, inspectConnections(p), [report]);
      assert.equal(graph.status, 'passed', JSON.stringify(graph.diagnostics));
      assert.equal(graph.connectedComponents.length, 1);
      assert.deepEqual(graph.unconnectedPartIds, []);
      for (const kind of expectedKinds) {
        assert.ok(
          graph.mechanicsEdges.some((e) => e.type === kind && e.rigid === false),
          kind,
        );
      }
      assert.ok(verifiedG2ConstructionEdges(p, report).every((edge) => !edge.rigid));
      assert.equal(JSON.stringify(p), before);
    }
  },
);
test('same-revision geometry, pose, stock, member and external world changes invalidate the capability; JSON copies never become trusted', async () => {
  const p = await internalProject();
  const id = p.mechanics!.mechanisms[0].id;
  const report = await inspectG2Construction(p, id);
  assert.equal(report.status, 'passed');
  const variants: Project[] = [];
  const geometry = structuredClone(p);
  geometry.parts[0].outline[0][0] += 0.0001;
  variants.push(geometry);
  const pose = structuredClone(p);
  pose.parts[0].position[0] += 0.0001;
  variants.push(pose);
  const stock = structuredClone(p);
  stock.stocks![0].manufacturing.minBridge += 0.0001;
  variants.push(stock);
  const member = structuredClone(p);
  member.mechanics!.mechanisms[0].internalMeshIds = [];
  variants.push(member);
  const sourceGlue = structuredClone(p);
  sourceGlue.joints[0].anchorA[0] += 0.0001;
  variants.push(sourceGlue);
  const external = structuredClone(p);
  external.parts.push(
    profilePart(
      'OTHER-WORLD-BOARD',
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ],
      [],
      [500, 0, 0],
    ),
  );
  variants.push(external);
  for (const current of variants) {
    assert.equal(current.revision, p.revision);
    assert.equal(isG2ConstructionCurrent(current, report), false);
    assert.deepEqual(verifiedG2ConstructionEdges(current, report), []);
    const graph = augmentAssemblyConnectionsWithMechanics(current, inspectConnections(current), [report]);
    assert.ok(graph.status !== 'passed');
    assert.deepEqual(graph.mechanicsEdges, []);
  }
  assert.equal(isG2ConstructionCurrent(structuredClone(p), report), true);
  assert.equal(isG2ConstructionCurrent(p, structuredClone(report)), false);
  const untagged = structuredClone(report);
  delete (untagged as any).g2CertificateVersion;
  const untaggedGraph = augmentAssemblyConnectionsWithMechanics(p, inspectConnections(p), [untagged]);
  assert.ok(untaggedGraph.status !== 'passed');
  assert.deepEqual(untaggedGraph.mechanicsEdges, []);
  assert.throws(() =>
    report.connectionEdges.push({
      type: 'fixed-glue',
      sourceId: 'forged',
      partA: p.parts[0].id,
      partB: p.parts.at(-1)!.id,
      rigid: true,
    }),
  );
  const saved = report.sourceDigest;
  report.sourceDigest = '0'.repeat(64);
  assert.equal(isG2ConstructionCurrent(p, report), false);
  report.sourceDigest = saved;
  assert.equal(isG2ConstructionCurrent(p, report), true);
});
test('cancel and source mutation in a final callback cannot produce a trusted G2 construction report', async () => {
  const p = await camProject();
  const controller = new AbortController();
  const cancelled = await inspectG2Construction(p, 'actual-cam', {
    signal: controller.signal,
    onProgress: (ratio) => {
      if (ratio === 1) {
        controller.abort();
      }
    },
  });
  assert.equal(cancelled.status, 'incomplete');
  assert.equal(isG2ConstructionCurrent(p, cancelled), false);
  assert.deepEqual(verifiedG2ConstructionEdges(p, cancelled), []);
  const source = await camProject();
  const stale = await inspectG2Construction(source, 'actual-cam', {
    onProgress: (ratio) => {
      if (ratio === 1) {
        source.stocks![0].manufacturing.minBridge += 0.0001;
      }
    },
  });
  assert.equal(stale.status, 'incomplete');
  assert.ok(stale.diagnostics.some((d) => d.code === 'G2_SOURCE_CHANGED'));
  assert.equal(isG2ConstructionCurrent(source, stale), false);
});
test('async assembly computes fresh original G2 construction and true graph edges rather than using a projected support report', async () => {
  const p = await camProject();
  const report = await inspectAssemblyWithMechanics(p);
  // This fixture deliberately has no instruction steps. Fresh construction
  // and connectivity must pass while the independent assembly-path gate stays
  // closed instead of treating missing manufacturing instructions as approved.
  assert.equal(report.passed, false);
  assert.ok(report.diagnostics.some((d) => d.code === 'ASSEMBLY_STEPS_MISSING'));
  assert.equal((report.connections as any).status, 'passed', JSON.stringify(report.diagnostics));
  assert.equal(report.mechanics![0].g2CertificateVersion, 1);
  assert.equal(report.mechanics![0].status, 'passed');
  assert.ok(
    (report.connections as any).mechanicsEdges.some((e: any) => e.type === 'cam-roller-contact' && !e.rigid),
  );
});
