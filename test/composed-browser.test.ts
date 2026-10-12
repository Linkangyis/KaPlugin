import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium, type Browser} from 'playwright';
import {composedProject} from './fixtures/composed-project';
import {profilePart} from './fixtures/g2-projects';
import {startBrowserTestServer} from './render-browser-harness';
test('real Edge resolves three actual shared-shaft products, original current-source certificates and a mid-motion obstruction', {timeout: 180000}, async () => {
  const projects = await Promise.all([composedProject('cam'), composedProject('rack'), composedProject('four-bar')]), server = await startBrowserTestServer('composed-motion', '/__composed', '<!doctype html><html><body>Shared actual shaft evidence</body></html>'); let browser: Browser | undefined;
  try {
    browser = await chromium.launch({channel: 'msedge', headless: true}); const page = await browser.newPage(), errors: string[] = []; page.on('pageerror', e => errors.push(e.stack ?? e.message)); page.on('crash', () => errors.push('renderer crash')); await page.addInitScript('window.__name = value => value;'); await page.goto(server.url);
    const block = profilePart('COMPOSED-MID-OBSTRUCTION', [[-.025, -.025], [.025, -.025], [.025, .025], [-.025, .025]], [], [0, 119.371, 25.5]); block.thickness = .1;
    const result = await page.evaluate(async ({projects, block}) => {
      const runtimePath = '/src/mechanics/composed-runtime.ts', constructorPath = '/src/mechanics/g2-construction.ts', connectionsPath = '/src/manufacturing/connection-inspection.ts', graphPath = '/src/mechanics/inspection.ts';
      const {prepareIsolatedComposedRuntime, inspectComposedMechanism} = await import(runtimePath), {inspectG2Construction, isG2ConstructionCurrent} = await import(constructorPath), {inspectConnections} = await import(connectionsPath), {augmentAssemblyConnectionsWithMechanics} = await import(graphPath), positive = [];
      for (const p of projects) {
        const id = p.mechanics!.mechanisms[0].id, before = JSON.stringify(p), runtime = await prepareIsolatedComposedRuntime(p, id), zero = runtime.reset();
        for (const sign of [-1, 1]) for (let i = 0; i <= 128; i++) {const input = zero.inputWorkingRangeRad ? sign * Math.max(Math.abs(zero.inputWorkingRangeRad[0]), Math.abs(zero.inputWorkingRangeRad[1])) * i / 128 : sign * 4 * Math.PI * i / 128, sample = runtime.sampleAtInputAngle(input, sign * 2 * Math.PI); if (sample.poses.size !== p.parts.length) throw new Error('partial composed map');}
        runtime.dispose(); const report = await inspectG2Construction(p, id), graph = augmentAssemblyConnectionsWithMechanics(p, inspectConnections(p), [report]), current = isG2ConstructionCurrent(p, report), cloneTrusted = isG2ConstructionCurrent(p, structuredClone(report));
        const old = p.stocks![0].manufacturing.minBridge; p.stocks![0].manufacturing.minBridge = old + .0001; const changedTrusted = isG2ConstructionCurrent(p, report); p.stocks![0].manufacturing.minBridge = old;
        positive.push({report, graph, current, cloneTrusted, changedTrusted, unchanged: before === JSON.stringify(p), actualDriveCount: p.mechanics!.drives.length});
      }
      projects[0].parts.push(block); const negative = await inspectComposedMechanism(projects[0], projects[0].mechanics!.mechanisms[0].id); return {positive, negative};
    }, {projects, block});
    await mkdir('tmp/g2-runtime', {recursive: true}); await writeFile('tmp/g2-runtime/edge-composed.json', JSON.stringify({browser: browser.version(), errors, ...result}, null, 2));
    assert.deepEqual(errors, []);
    for (const entry of result.positive) {
      assert.equal(entry.report.status, 'passed', JSON.stringify(entry.report.diagnostics)); assert.equal(entry.report.g2!.completeWorkingRangeCertified, true); assert.equal(entry.report.g2!.proofs.unresolved, 0); assert.equal(entry.graph.status, 'passed', JSON.stringify(entry.graph.diagnostics)); assert.equal(entry.graph.connectedComponents.length, 1);
      assert.equal(entry.current, true); assert.equal(entry.cloneTrusted, false); assert.equal(entry.changedTrusted, false); assert.equal(entry.unchanged, true); assert.equal(entry.actualDriveCount, 1);
      assert.ok(entry.report.evidence.some((e: {check: string; details: any}) => e.check === 'composed-boundary' && e.details.boundary.sourceDriveId === 'COMPOSED-SINGLE-DRIVE'));
    }
    assert.equal(result.negative.status, 'failed', result.negative.reason); assert.equal(result.negative.completeWorkingRangeCertified, false); assert.ok(result.negative.affectedPartIds.includes(block.id));
  } finally {await browser?.close(); await server.close();}
});
