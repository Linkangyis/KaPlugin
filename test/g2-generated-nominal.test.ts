import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright';
import { rackProject } from './fixtures/g2-projects';
import { startBrowserTestServer } from './render-browser-harness';
import { inspectMechanismConstruction } from '../src/mechanics/inspection';
import { geometryDigest } from '../src/mechanics/generation-stamp';

test('Node saved guide retains exact source SHA while Edge nominal regeneration differs only by measured ulps', async () => {
  const project = await rackProject();
  const server = await startBrowserTestServer(
    'g2-nominal',
    '/__g2_nominal',
    '<!doctype html><html><body>Nominal generator audit</body></html>',
  );
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage();
    await page.addInitScript('window.__name = value => value;');
    await page.goto(server.url);
    const result = await page.evaluate(async (project) => {
      const generatorPath = '/src/mechanics/board-modules.ts';
      const digestPath = '/src/mechanics/generation-stamp.ts';
      const { generateBoardMechanismModule } = await import(generatorPath);
      const { geometryDigest, sameGearOutline } = await import(digestPath);
      const record = project.mechanics!.generatedModules[0];
      const canonical = generateBoardMechanismModule(
        {
          prefix: record.id,
          center: [0, 0, 0],
          thicknessMm: 3,
          stockId: 'wood-3mm',
          materialId: 'wood',
          minimumBridgeMm: 2,
        },
        record.recipe,
      );
      const members = [];
      for (const [index, id] of record.partIds.entries()) {
        const part = project.parts.find((p) => p.id === id)!;
        const expected = canonical.parts[index];
        const sourceDigest = await geometryDigest(part);
        const nominalDigest = await geometryDigest(expected);
        let maximumDifferenceMm = 0;
        let scale = 0;
        [part.outline, ...part.holes].forEach((ring, r) =>
          ring.forEach(([x, y], i) => {
            const b = [expected.outline, ...expected.holes][r][i];
            maximumDifferenceMm = Math.max(maximumDifferenceMm, Math.hypot(x - b[0], y - b[1]));
            scale = Math.max(scale, Math.abs(x), Math.abs(y));
          }),
        );
        members.push({
          id,
          sourceDigest,
          savedDigest: record.partGeometryDigests[index].geometryDigest,
          nominalDigest,
          maximumDifferenceMm,
          scale,
          machineBoundMm: Math.max(1e-12, Math.min(1e-10, 64 * Number.EPSILON * scale)),
          nominalEquivalent: sameGearOutline(part, expected),
        });
      }
      return members;
    }, project);
    await mkdir('tmp/g2-runtime', { recursive: true });
    await writeFile(
      'tmp/g2-runtime/node-edge-generated-nominal.json',
      JSON.stringify({ node: process.versions, browser: browser.version(), result }, null, 2),
    );
    assert.ok(result.every((r) => r.sourceDigest === r.savedDigest));
    assert.ok(result.every((r) => r.nominalEquivalent));
    assert.ok(result.every((r) => r.maximumDifferenceMm <= r.machineBoundMm));
  } finally {
    await browser?.close();
    await server.close();
  }
});
test('nominal ulp handling still rejects changed source SHA, edited 0.0001mm cut geometry with a refreshed SHA, and wrong recipe', async () => {
  const p = await rackProject();
  const source = structuredClone(p);
  const record = source.mechanics!.generatedModules[0];
  const slider = source.parts.find((p) => p.id.endsWith('-slider'))!;
  slider.holes[0][0][0] += 0.0001;
  let report = await inspectMechanismConstruction(source, 'actual-rack');
  assert.equal(report.status, 'failed');
  assert.ok(report.diagnostics.some((d) => d.code === 'GENERATED_MODULE_EVIDENCE_MISMATCH'));
  record.partGeometryDigests.find((s) => s.partId === slider.id)!.geometryDigest =
    await geometryDigest(slider);
  report = await inspectMechanismConstruction(source, 'actual-rack');
  assert.equal(report.status, 'failed');
  assert.ok(report.diagnostics.some((d) => d.code === 'GENERATED_MODULE_EVIDENCE_MISMATCH'));
  const wrong = structuredClone(p);
  const recipe = wrong.mechanics!.generatedModules[0].recipe;
  assert.equal(recipe.type, 'slider-guide');
  if (recipe.type === 'slider-guide') {
    recipe.sliderWidthMm += 0.0001;
  }
  report = await inspectMechanismConstruction(wrong, 'actual-rack');
  assert.equal(report.status, 'failed');
  assert.ok(report.diagnostics.some((d) => d.code === 'GENERATED_MODULE_EVIDENCE_MISMATCH'));
});
