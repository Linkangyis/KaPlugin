import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMechanismGraphData, type MechanismGraphTreeNode } from '../src/editor/mechanism-graph-data';
import { getG2DesignPrototype } from '../src/io/g2-demo';
import { createSixtyBoardGearTrain } from './fixtures/sixty-board-gears';
import { composedProject } from './fixtures/composed-project';
import { createProject } from '../src/core/defaults';
import { createEmptyMechanics } from '../src/mechanics/model';
const leaves = (tree: MechanismGraphTreeNode): string[] =>
  tree.kind === 'part' ? [tree.id] : tree.children.flatMap(leaves);

test('five real G2 families keep every actual material leaf and explicit typed references without modifying their source', async () => {
  for (const kind of ['internal', 'rack', 'planetary', 'fourbar', 'cam'] as const) {
    const project = await getG2DesignPrototype(kind);
    const before = JSON.stringify(project);
    const graph = buildMechanismGraphData(project, project.mechanics!.mechanisms[0].id);
    const keys = new Set(graph.nodes.map((node) => node.key));
    assert.deepEqual(graph.diagnostics, []);
    assert.equal(new Set(leaves(graph.tree)).size, project.parts.length);
    assert.deepEqual(graph.partIds.slice().sort(), project.parts.map((part) => part.id).sort());
    assert.ok(graph.edges.every((edge) => keys.has(edge.from) && keys.has(edge.to)));
    assert.ok(
      graph.nodes.every((node) => node.partIds.every((id) => project.parts.some((part) => part.id === id))),
    );
    assert.equal(JSON.stringify(project), before);
    if (kind === 'planetary') {
      const planet = project.mechanics!.g2!.planetaries[0];
      assert.equal(
        graph.edges.filter((edge) => edge.id === planet.id && edge.label === '行星轮').length,
        planet.planets.length,
      );
      assert.equal(
        graph.edges.filter((edge) => edge.id === planet.id && edge.kind === 'carrier-pin').length,
        planet.planets.length,
      );
    }
    if (kind === 'cam') {
      assert.ok(
        graph.nodes.find((node) => node.id === project.mechanics!.g2!.camFollowers![0].rollerBodyId)!
          .nonlinear,
      );
    }
    if (kind === 'fourbar') {
      assert.ok(
        graph.nodes.find((node) => node.id === project.mechanics!.g2!.fourBars![0].outputShaftId)!.nonlinear,
      );
    }
  }
});
test('the general graph covers a real 60-shaft loop network and preserves distinct ID nodes even when every display name is equal', async () => {
  const fixture = await createSixtyBoardGearTrain();
  const project = fixture.project;
  for (const collection of [project.mechanics!.bodies, project.mechanics!.shafts, project.mechanics!.gears]) {
    for (const record of collection) {
      record.name = '相同名称 <script>not-an-ID</script>';
    }
  }
  const graph = buildMechanismGraphData(project, project.mechanics!.mechanisms[0].id);
  assert.equal(graph.nodes.filter((node) => node.kind === 'shaft').length, 60);
  assert.equal(graph.nodes.filter((node) => node.kind === 'gear').length, 60);
  assert.equal(graph.edges.filter((edge) => edge.kind === 'external-mesh').length, 104);
  assert.equal(new Set(leaves(graph.tree)).size, project.parts.length);
  assert.equal(new Set(graph.nodes.map((node) => node.key)).size, graph.nodes.length);
  assert.deepEqual(graph.diagnostics, []);
});
test('shared-shaft composed rack/cam/fourbar chains retain both the real upstream mesh and nonlinear downstream references', async () => {
  for (const kind of ['rack', 'cam', 'four-bar'] as const) {
    const project = await composedProject(kind);
    const graph = buildMechanismGraphData(project, project.mechanics!.mechanisms[0].id);
    assert.deepEqual(graph.diagnostics, []);
    assert.ok(graph.edges.some((edge) => edge.kind === 'external-mesh' && edge.id === 'COMPOSED-20-40-MESH'));
    assert.ok(
      graph.edges.some(
        (edge) =>
          edge.kind === (kind === 'rack' ? 'rack-mesh' : kind === 'cam' ? 'cam-follower' : 'four-bar'),
      ),
    );
    assert.equal(new Set(leaves(graph.tree)).size, project.parts.length);
  }
});
test('legacy absent G2 and incomplete references remain drafts rather than installing fields or synthesizing endpoint hardware', () => {
  const project = createProject('old');
  const m = (project.mechanics = createEmptyMechanics());
  m.mechanisms = [
    {
      id: 'draft',
      name: 'old draft',
      bodyIds: [],
      shaftIds: [],
      gearIds: ['missing-gear'],
      meshIds: [],
      motionJointIds: [],
      driveIds: [],
      sliderCrankIds: [],
      frameBodyIds: [],
      generatedModuleIds: [],
    },
  ];
  const before = JSON.stringify(project);
  const graph = buildMechanismGraphData(project, 'draft');
  assert.equal(project.mechanics?.g2, undefined);
  assert.equal(graph.nodes.length, 0);
  assert.equal(graph.edges.length, 0);
  assert.ok(graph.diagnostics.some((issue) => issue.includes('missing-gear')));
  assert.equal(JSON.stringify(project), before);
});
