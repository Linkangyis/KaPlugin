import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright';
import { internalProject, planetaryProject, rackProject } from './fixtures/g2-projects';
import { fourBarProject } from './fixtures/fourbar-project';
import { camProject } from './fixtures/cam-project';
import { startBrowserTestServer } from './render-browser-harness';
import type {
  MechanismConstructionEvidence,
  VerifiedMechanicsConnectionEdge,
} from '../src/mechanics/inspection-types';
test(
  'real Edge creates original G2 certificates and fresh nonrigid assembly edges for all five saved board designs',
  {},
  async () => {
    const projects = [
      await internalProject(),
      await planetaryProject(),
      await rackProject(),
      await fourBarProject(),
      await camProject(),
    ];
    const server = await startBrowserTestServer(
      'g2-construction',
      '/__g2_construction',
      '<!doctype html><html><body>G2 source certificate</body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.stack ?? e.message));
      page.on('crash', () => errors.push('renderer crash'));
      await page.addInitScript('window.__name = value => value;');
      await page.goto(server.url);
      const reports = await page.evaluate(async (projects) => {
        const constructionPath = '/src/mechanics/g2-construction.ts';
        const legacyPath = '/src/manufacturing/connection-inspection.ts';
        const graphPath = '/src/mechanics/inspection.ts';
        const { inspectG2Construction, isG2ConstructionCurrent, verifiedG2ConstructionEdges } = await import(
          constructionPath
        );
        const { inspectConnections } = await import(legacyPath);
        const { augmentAssemblyConnectionsWithMechanics } = await import(graphPath);
        const results = [];
        for (const project of projects) {
          const before = JSON.stringify(project);
          const id = project.mechanics!.mechanisms[0].id;
          const report = await inspectG2Construction(project, id);
          const graph = augmentAssemblyConnectionsWithMechanics(project, inspectConnections(project), [
            report,
          ]);
          const current = isG2ConstructionCurrent(project, report);
          const copiedTrusted = isG2ConstructionCurrent(project, structuredClone(report));
          project.stocks![0].manufacturing.minBridge += 0.0001;
          const changedTrusted = isG2ConstructionCurrent(project, report);
          const staleEdges = verifiedG2ConstructionEdges(project, report);
          project.stocks![0].manufacturing.minBridge -= 0.0001;
          results.push({
            report,
            graph,
            current,
            copiedTrusted,
            changedTrusted,
            staleEdges,
            unchanged: before === JSON.stringify(project),
          });
        }
        return results;
      }, projects);
      await mkdir('tmp/g2-runtime', { recursive: true });
      await writeFile(
        'tmp/g2-runtime/edge-construction.json',
        JSON.stringify({ browser: browser.version(), errors, reports }, null, 2),
      );
      assert.deepEqual(errors, []);
      for (const result of reports) {
        assert.equal(result.report.status, 'passed', JSON.stringify(result.report.diagnostics));
        assert.equal(result.graph.status, 'passed', JSON.stringify(result.graph.diagnostics));
        assert.equal(result.graph.connectedComponents.length, 1);
        assert.equal(result.current, true);
        assert.equal(result.copiedTrusted, false);
        assert.equal(result.changedTrusted, false);
        assert.deepEqual(result.staleEdges, []);
        assert.equal(result.unchanged, true);
        assert.ok(
          result.report.connectionEdges.every((edge: VerifiedMechanicsConnectionEdge) => !edge.rigid),
        );
        assert.equal(
          result.report.partSources.length,
          result.report.mechanismMembers!.bodyIds.reduce(
            (sum: number, id: string) =>
              sum +
              result.report.evidence.find(
                (e: MechanismConstructionEvidence) => e.check === 'body-glue' && e.entityId === id,
              )!.partIds.length,
            0,
          ),
        );
      }
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
