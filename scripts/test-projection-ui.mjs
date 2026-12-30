import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs/promises';
const server = await preview({
  configFile: false,
  preview: { host: '127.0.0.1', port: 0, strictPort: false },
});
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1550, height: 980 } });
const errors = [];
page.on('pageerror', (e) => {
  console.error('Page error', e.message);
  errors.push(e.message);
});
const p = page.locator('.pj-dialog');
const btn = (id) => p.locator('[data-do="' + id + '"]').first();
const field = (id) => p.locator('[name="' + id + '"]');
const run = (name, data = {}) =>
  page.evaluate(([name, data]) => window.kapEditor.execute('kap_' + name, data), [name, data]);
const shot = async (name) => {
  await page.mouse.move(10, 10);
  await p.screenshot({ path: 'tmp/' + name + '.png' });
};
const ready = () => p.locator('[data-do=apply]:enabled').waitFor();
const open = async () => {
  await page.locator('.tool-rail [data-action=projection]').click();
  await p.waitFor();
};
try {
  await fs.mkdir('tmp', { recursive: true });
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('#ext-center').waitFor();
  await page.locator('[data-kap-menu=file]').click();
  await page.locator('.kap-menubar-items').getByText('样例', { exact: true }).first().hover();
  await page.locator('[data-action=projection-example]:visible').click();
  await ready();
  assert.equal(await p.locator('tbody tr').count(), 5);
  assert.equal(await p.locator('.pj-space canvas').count(), 1);
  await p.locator('[name="travel"]').fill('0.65');
  assert.equal(await p.locator('[data-role=progress]').textContent(), '65%');
  await p.locator('[name="travel"]').fill('1');
  const snapshot = () => page.evaluate(() => window.kapEditor.engine.activeProject);
  const start = await snapshot();
  const [a, b] = start.parts;
  await shot('projection-90');
  await p.locator('.pj-map').click({ button: 'right' });
  await page.locator('.kap-context-menu').getByText('切换至插舌板').click();
  await btn('roots').click();
  const clickAt = async (v) => {
    const [x, y] = await p.locator('.pj-map').evaluate((svg, v) => {
      const point = new DOMPoint(v[0], -v[1]).matrixTransform(svg.getScreenCTM());
      return [point.x, point.y];
    }, v);
    await page.mouse.click(x, y);
  };
  await clickAt([55, 36]);
  await clickAt([43, 36]);
  await ready();
  assert.equal(await p.locator('tbody tr').count(), 1);
  await btn('auto').click();
  await btn('target').click();
  await ready();
  await page.setViewportSize({ width: 930, height: 740 });
  assert.ok(await p.locator('.pj-body').evaluate((n) => n.scrollWidth <= n.clientWidth + 1));
  await page.setViewportSize({ width: 1550, height: 980 });
  await p.locator('[data-degree="45"]').click();
  await ready();
  await btn('side').click();
  await field('face').selectOption('back');
  await ready();
  await btn('fit').click();
  await shot('projection-45');
  await btn('source').click();
  await p.locator('tbody input').first().uncheck();
  await ready();
  assert.equal(await p.locator('tbody input:checked').count(), 4);
  await btn('all').click();
  await btn('target').click();
  await ready();
  await btn('apply').click();
  await p.waitFor({ state: 'detached' });
  const saved = await snapshot();
  assert.deepEqual(saved.parts[0], start.parts[0]);
  assert.equal(saved.parts[1].holes.length, 5);
  assert.equal(saved.joints.length, 0);
  const args = { projectId: start.id };
  assert.equal((await run('projection_list', args)).items[0].state, 'unplaced');
  await page.locator('.pj-links [data-action=projection]').first().click();
  await ready();
  await field('move').check();
  await field('connect').check();
  await ready();
  await btn('apply').click();
  await p.waitFor({ state: 'detached' });
  const posed = await snapshot();
  assert.equal(posed.joints.length, 5);
  await run('history_undo', args);
  await run('history_undo', args);
  assert.equal((await snapshot()).parts[1].holes.length, 0);
  console.log('PASS sample, five slots, trial pose, linkage and undo');
  // The same wall carries a second row below the board. Do not modify the live editor.
  const wall = [
    a.outline[0],
    [-47, 0],
    [-47, -6],
    [-33, -6],
    [-33, 0],
    [32, 0],
    [32, -6],
    [44, -6],
    [44, 0],
    ...a.outline.slice(1),
  ];
  await run('profile_set', { ...args, partId: a.id, outline: wall });
  await run('selection_set', { ...args, partIds: [a.id, b.id] });
  await open();
  await ready();
  const selected = () => field('tabEdge').locator('option:checked').innerText();
  const edgeButton = (name) => p.locator('.pj-edge-labels').getByRole('button', { name, exact: true });
  assert.equal(await selected(), '上边 · 5 舌');
  assert.equal(await field('mode').inputValue(), 'current');
  await p.locator('[data-degree="90"]').click();
  await ready();
  assert.equal(await p.locator('tbody input:checked').count(), 5);
  await field('mode').selectOption('current');
  await ready();
  await edgeButton('下边').click();
  await ready();
  assert.equal(await selected(), '下边 · 2 舌');
  assert.equal(await field('mode').inputValue(), 'manual');
  assert.equal(await field('face').inputValue(), 'back');
  assert.equal(await p.locator('tbody input:checked').count(), 2);
  assert.equal(await field('move').isChecked(), false);
  await shot('projection-bottom');
  await field('face').selectOption('front');
  await ready();
  assert.equal(await selected(), '下边 · 2 舌');
  await field('tabEdge').selectOption({ label: '上边 · 5 舌' });
  await ready();
  assert.equal(await p.locator('tbody input:checked').count(), 5);
  const tipPosition = () =>
    edgeButton('下边').evaluate((el) => {
      const leader = el.previousElementSibling;
      const rect = leader.parentElement.getBoundingClientRect();
      const m = new DOMMatrix(getComputedStyle(leader).transform);
      return [rect.left + m.e, rect.top + m.f];
    });
  const point = await tipPosition();
  await page.mouse.move(...point);
  await page.mouse.down();
  await page.mouse.move(point[0] + 20, point[1] + 12, { steps: 4 });
  await page.mouse.up();
  assert.equal(await selected(), '上边 · 5 舌');
  const pin = await tipPosition();
  await page.mouse.click(...pin);
  await ready();
  assert.equal(await selected(), '下边 · 2 舌');
  await btn('source').click();
  await clickAt([49, 40]);
  await ready();
  assert.equal(await selected(), '上边 · 5 舌');
  await p.locator('tbody').getByText('下边', { exact: true }).first().click();
  await ready();
  assert.equal(await selected(), '下边 · 2 舌');
  await btn('target').click();
  await ready();
  await btn('center').click();
  await ready();
  assert.equal(Number(await field('x').inputValue()), 0);
  await btn('quarter').click();
  await page.waitForFunction(() => document.querySelector('.pj-note').innerText.includes('跨越板边'));
  assert.ok(await btn('apply').isDisabled());
  await btn('quarter').click();
  await ready();
  await btn('apply').click();
  await p.waitFor({ state: 'detached' });
  const swapped = await snapshot();
  assert.deepEqual(swapped.parts[0].position, a.position);
  assert.deepEqual(swapped.parts[0].rotation, a.rotation);
  assert.equal(swapped.parts[1].holes.length, 2);
  assert.ok(swapped.projections[0].roots.every((r) => r.every((v) => v[1] === 0)));
  await page.locator('.pj-links [data-action=projection]').first().click();
  await ready();
  assert.equal(await selected(), '下边 · 2 舌');
  await edgeButton('上边').click();
  await ready();
  assert.equal(await selected(), '上边 · 5 舌');
  await field('mode').selectOption('saved');
  await ready();
  assert.equal(await selected(), '下边 · 2 舌');
  await edgeButton('上边').click();
  await ready();
  await btn('apply').click();
  await p.waitFor({ state: 'detached' });
  assert.equal((await snapshot()).parts[1].holes.length, 5);
  for (const n of [2, 0]) {
    await run('history_undo', args);
    assert.equal((await snapshot()).parts[1].holes.length, n);
  }
  await run('history_undo', args);
  assert.deepEqual((await snapshot()).parts[0].outline, a.outline);
  console.log('PASS source edge selector, 3D tab picking, drag, toggles, linked reselection and undo');
  const mode = (key) => p.locator('[data-op="' + key + '"]');
  assert.equal(
    await page.locator('[data-action=add-slot],[data-action=connect-pair],[data-action=add-tab]').count(),
    0,
  );
  assert.equal(await page.locator('.tool-rail [data-action=projection]').count(), 1);
  assert.equal(await page.locator('.kap-menubar-items [data-action=projection]').count(), 1);
  const straight = [
    [-63, 0],
    [63, 0],
    [63, 36],
    [-63, 36],
  ];
  await run('profile_set', { ...args, partId: a.id, outline: straight });
  await run('selection_set', { ...args, partIds: [a.id, b.id] });
  const blank = await snapshot();
  await open();
  await ready();
  assert.equal(await mode('pair').getAttribute('aria-pressed'), 'true');
  assert.equal(await field('mode').inputValue(), 'current');
  assert.equal(await field('sideIndex').inputValue(), '2');
  assert.equal(await field('connect').isChecked(), true);
  await field('count').fill('3');
  await field('pitch').fill('27');
  await field('jointName').fill('顶边试装');
  await ready();
  await shot('projection-create');
  await btn('target').click();
  await shot('projection-create-slot');
  assert.equal(await p.locator('tbody tr').count(), 3);
  await field('connect').uncheck();
  await field('mode').selectOption('manual');
  await ready();
  await field('snap').selectOption('free');
  await ready();
  await clickAt([10, 7]);
  await ready();
  assert.ok(Math.abs(Number(await field('x').inputValue()) - 10) < 0.6);
  assert.ok(Math.abs(Number(await field('y').inputValue()) - 7) < 0.6);
  await field('mode').selectOption('current');
  await ready();
  await field('connect').check();
  await ready();
  await field('pitch').fill('3');
  await page.waitForFunction(() => document.querySelector('.pj-note').innerText.includes('中心距'));
  assert.ok(await btn('apply').isDisabled());
  await field('pitch').fill('27');
  await ready();
  await mode('existing').click();
  await p.locator('[data-do="roots"].active').waitFor();
  assert.ok(await btn('apply').isDisabled());
  await mode('pair').click();
  await ready();
  assert.equal(await field('count').inputValue(), '3');
  assert.equal(await field('pitch').inputValue(), '27');
  await field('solo').selectOption('tab');
  await ready();
  await clickAt([0, 0]);
  await ready();
  assert.equal(await field('sideIndex').inputValue(), '0');
  await field('count').fill('2');
  await ready();
  await shot('projection-tab-only');
  await field('solo').selectOption('slot');
  await ready();
  await clickAt([0, 18]);
  await ready();
  await field('cutAngle').fill('30');
  await ready();
  await shot('projection-slot-only');
  assert.deepEqual((await snapshot()).parts, blank.parts);
  await mode('pair').click();
  await ready();
  assert.equal(await field('count').inputValue(), '3');
  await btn('apply').click();
  await p.waitFor({ state: 'detached' });
  const made = await snapshot();
  assert.equal(made.parts[0].outline.length, 16);
  assert.equal(made.parts[1].holes.length, 3);
  assert.equal(made.joints.length, 3);
  assert.equal(made.joints[0].name, '顶边试装 1');
  await run('history_undo', args);
  assert.deepEqual((await snapshot()).parts, blank.parts);
  await run('history_undo', args);
  assert.deepEqual((await snapshot()).parts[0].outline, a.outline);
  console.log(
    'PASS unified paired creation, mode retention, geometry warnings, named joints and single undo',
  );
  await page.locator('#ext-center').click();
  const center = page.locator('.kext-center:visible');
  const chooser = page.waitForEvent('filechooser');
  await center.locator('.kext-header').getByRole('button', { name: '从文件安装' }).click();
  await (await chooser).setFiles(path.resolve('tmp/examples/examples.projection.kaext'));
  await center.getByText('授权并安装', { exact: true }).click();
  await page.waitForFunction(async () =>
    (await window.kapEditor.execute('kap_extension_list', {})).extensions.some(
      (e) => e.id === 'examples.projection',
    ),
  );
  await page.locator('#output-close:visible').click();
  const stat = await run('ext_examples_projection_preview', { partA: a.id, partB: b.id });
  assert.equal(stat.count, 5);
  assert.equal(stat.contours, 5);
  assert.deepEqual(stat.local, [1, 2, 3]);
  assert.ok(stat.contact && stat.blocked);
  assert.equal(stat.relative.position.length, 3);
  await open();
  await ready();
  await p.getByText('试插 +0.2 mm', { exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.pj-dialog [name=clearance]').value === '0.2');
  await ready();
  assert.equal(Number(await field('clearance').inputValue()), 0.2);
  await p.getByText('45° 居中', { exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.pj-dialog [name=inclination]').value === '45');
  await ready();
  assert.equal(Number(await field('inclination').inputValue()), 45);
  await p.getByText('T1', { exact: true }).waitFor();
  await p.getByText('同边舌组', { exact: true }).click();
  await p.locator('tbody [data-tab="root-1"]').waitFor();
  await ready();
  await shot('projection-extension');
  await btn('cancel').click();
  await p.waitFor({ state: 'detached' });
  await open();
  await ready();
  await run('part_update', { ...args, partId: a.id, changes: { name: 'Revision' } });
  assert.ok(await btn('apply').isDisabled());
  await btn('reload').click();
  await ready();
  await p.locator('.pj-map').click({ button: 'right' });
  await page.locator('.kap-context-menu').getByText('按当前姿态开孔并连接').click();
  await page.waitForFunction(() => window.kapEditor.engine.activeProject.joints.length === 5);
  await btn('cancel').click();
  const linked = await snapshot();
  assert.equal(linked.parts[1].holes.length, 5);
  assert.ok(linked.projections[0].id);
  await run('history_undo', args);
  assert.equal((await snapshot()).parts[1].holes.length, 0);
  const diagnostics = await run('extension_diagnostics', { id: 'examples.projection' });
  assert.ok(diagnostics.extensions[0].logs.some((v) => v.message.includes('开孔完成')));
  console.log('PASS installed extension, native JS, dynamic MCP, providers, revision conflict');
  const empty = await run('project_create', { name: '单板试装' });
  const projectId = empty.id;
  const part = await run('part_create', {
    projectId,
    shape: 'rectangle',
    width: 100,
    height: 50,
    thickness: 2,
    name: '一块板',
  });
  assert.ok(part.id);
  await open();
  await ready();
  assert.ok(await mode('existing').isDisabled());
  assert.ok(await mode('pair').isDisabled());
  await field('count').fill('2');
  await ready();
  await btn('apply').click();
  await p.waitFor({ state: 'detached' });
  assert.equal((await snapshot()).parts[0].outline.length, 12);
  await open();
  await field('solo').selectOption('slot');
  await ready();
  await field('cutX').fill('50');
  await field('cutY').fill('0');
  assert.ok(await btn('apply').isDisabled());
  await field('openCut').check();
  await ready();
  await field('openCut').uncheck();
  await field('cutX').fill('0');
  await ready();
  await btn('apply').click();
  await p.waitFor({ state: 'detached' });
  assert.equal((await snapshot()).parts[0].holes.length, 1);
  assert.equal((await snapshot()).joints.length, 0);
  await run('history_undo', { projectId });
  assert.equal((await snapshot()).parts[0].holes.length, 0);
  console.log('PASS one board alone, no phantom receiver, closed slot, edge opt-in, no joints');
  assert.deepEqual(errors, []);
} catch (e) {
  console.error(e.message.slice(0, 525), e.stack?.split('\n').slice(-3).join('\n'));
  console.error(
    'Status:',
    await p.locator('[role=status]').allTextContents(),
    await page.locator('#toast').allTextContents(),
  );
  await page.screenshot({ path: 'tmp/projection-failure.png' });
  process.exitCode = 1;
} finally {
  await browser.close();
  server.httpServer.closeAllConnections();
  server.httpServer.close();
}
