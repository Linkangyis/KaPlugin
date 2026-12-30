import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine } from '../src/core/engine';
import { createGearMechanismDemo } from '../src/io/gear-demo';
import { inspectAssemblyPaths } from '../src/manufacturing/assembly-paths';
import { checkAssembly } from '../src/manufacturing/assembly-check';
import { inspectSolidIntersections } from '../src/manufacturing/solid-inspection';
import { inspectMechanismConstruction } from '../src/mechanics/inspection';
import { packSheets, productionPreflight, sheetSVG } from '../src/manufacturing/model';
import { getSheetStockId } from '../src/manufacturing/stocks';
import { zipProject, decodeProject, bom } from '../src/io/project';
import { validateProject } from '../src/core/validation';
import { yieldForPaint } from '../src/render/frame-yield';

test('Minimized WebView2 can suspend either paint while still reporting a visible document', async () => {
  const globals = globalThis as unknown as Record<string, unknown>;
  const names = ['document', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const saved = names.map((name) => Object.getOwnPropertyDescriptor(globals, name));
  const pending = new Map<number, FrameRequestCallback>();
  let id = 0;
  try {
    globals.document = { visibilityState: 'visible' };
    globals.requestAnimationFrame = (cb: FrameRequestCallback) => {
      pending.set(++id, cb);
      return id;
    };
    globals.cancelAnimationFrame = (key: number) => pending.delete(key);
    await yieldForPaint();
    assert.equal(id, 1);
    assert.equal(pending.size, 0);
    const second = yieldForPaint(2);
    const first = pending.get(id)!;
    pending.delete(id);
    first(1);
    assert.equal(id, 3);
    await second;
    assert.equal(pending.size, 0);
  } finally {
    names.forEach((name, i) => {
      if (saved[i]) {
        Object.defineProperty(globals, name, saved[i]!);
      } else {
        delete globals[name];
      }
    });
  }
});

test('A slow visible frame holds the stage until paint, but native minimization releases it', async () => {
  const globals = globalThis as unknown as Record<string, unknown>;
  const names = ['document', 'window', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const saved = names.map((name) => Object.getOwnPropertyDescriptor(globals, name));
  let pending: FrameRequestCallback | undefined;
  let checked = 0;
  const host = Object.assign(new EventTarget(), {
    kapHostWindowCommand: async () => {
      checked++;
      return { minimized: false };
    },
  });
  try {
    globals.window = host;
    globals.document = Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => true });
    globals.requestAnimationFrame = (cb: FrameRequestCallback) => {
      pending = cb;
      return 1;
    };
    globals.cancelAnimationFrame = () => {
      pending = undefined;
    };
    let finished = false;
    const first = yieldForPaint().then(() => {
      finished = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.ok(checked > 0);
    assert.equal(finished, false);
    assert.ok(pending);
    pending(150);
    await first;
    const second = yieldForPaint(2);
    host.dispatchEvent(new CustomEvent('kap-host-window-state', { detail: { minimized: true } }));
    await second;
    assert.equal(pending, undefined);
  } finally {
    names.forEach((name, i) => {
      if (saved[i]) {
        Object.defineProperty(globals, name, saved[i]!);
      } else {
        delete globals[name];
      }
    });
  }
});

test(
  '全板件样件具有真实分板BOM、可执行逐片装配路径、可保存跨引擎资料，构造通过不冒充受载物理',
  {},
  async () => {
    const engine = new EditorEngine();
    const phases: string[] = [];
    const demo = await createGearMechanismDemo(engine, (label) => phases.push(label));
    const p = engine.getProject(demo.projectId);
    assert.equal(p.parts.length, 107);
    assert.equal(phases.filter((label) => /^\d\d ·/.test(label)).length, 19);
    assert.equal(p.steps.length, 28);
    const used = p.steps.flatMap((s) => s.partIds);
    assert.equal(used.length, 107);
    assert.equal(new Set(used).size, 107);
    assert.ok(
      p.parts.every(
        (part) => used.includes(part.id) && part.stockId && part.thickness > 0 && part.outline.length >= 3,
      ),
    );
    const solids = inspectSolidIntersections(p);
    assert.equal(solids.status, 'passed');
    assert.equal(solids.pairs.length, 0);
    const paths = inspectAssemblyPaths(p);
    assert.equal(paths.status, 'passed', JSON.stringify(paths.diagnostics));
    assert.equal(paths.checkedSteps, 28);
    assert.equal(paths.checkedPairs, 5671);
    const wrongOrder = structuredClone(p);
    const postStep = wrongOrder.steps.findIndex((s) => s.name.startsWith('09B'));
    const gearStep = wrongOrder.steps.findIndex((s) => s.name.startsWith('09 ·'));
    const [posts] = wrongOrder.steps.splice(postStep, 1);
    wrongOrder.steps.splice(gearStep, 0, posts);
    const blocked = inspectAssemblyPaths(wrongOrder);
    assert.equal(blocked.status, 'failed');
    assert.ok(
      blocked.diagnostics.some((d) => d.code === 'ASSEMBLY_PATH_BLOCKED' && d.message.includes('P50')),
      'putting posts before the large output wheel must remain a real assembly blocker',
    );
    const construction = await inspectMechanismConstruction(p, demo.mechanismId);
    assert.equal(construction.status, 'passed', JSON.stringify(construction.diagnostics));
    assert.match(construction.scope, /物理|受载|周期/);
    const fullAssembly = await checkAssembly(p);
    assert.equal(fullAssembly.status, 'passed', JSON.stringify(fullAssembly.diagnostics));
    assert.equal(fullAssembly.connections!.connectedComponents.length, 1);
    assert.equal(fullAssembly.paths!.status, 'passed');
    const layout = packSheets(p);
    assert.equal(layout.placements.length, 107);
    assert.equal(new Set(layout.placements.map((s) => s.partId)).size, 107);
    assert.ok(layout.sheetCount >= 2);
    const stocks = new Set(layout.sheetStockIds);
    assert.equal(stocks.size, 2);
    for (let sheet = 0; sheet < layout.sheetCount; sheet++) {
      const stock = getSheetStockId(layout, sheet);
      assert.ok(
        layout.placements
          .filter((s) => s.sheet === sheet)
          .every((s) => p.parts.find((part) => part.id === s.partId)!.stockId === stock),
      );
      const cut = sheetSVG(p, layout, sheet);
      assert.match(cut, /path/);
    }
    const layoutIssues = productionPreflight(p, layout, false).filter((d) => d.severity === 'error');
    assert.deepEqual(layoutIssues, []);
    const csv = bom(p);
    for (const part of p.parts) {
      assert.ok(csv.includes(part.code));
    }
    const blob = await zipProject({ ...p, layout });
    const decoded = await decodeProject(blob, p.name + '.kaproj');
    assert.equal(decoded.parts.length, 107);
    assert.equal(decoded.steps.length, 28);
    assert.deepEqual(decoded.mechanics, p.mechanics);
    assert.deepEqual(
      validateProject(decoded).filter((d) => d.severity === 'error'),
      [],
    );
    const original = JSON.stringify(p);
    const detached = engine.getGeometryProject(p.id);
    assert.deepEqual(detached.assets, []);
    detached.parts[0].outline[0][0] += 1;
    assert.equal(
      JSON.stringify(engine.getProject(p.id)),
      original,
      'worker snapshots must never mutate the real editor',
    );
  },
);
