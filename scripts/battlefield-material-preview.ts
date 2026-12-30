import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { startBrowserTestServer } from '../test/render-browser-harness';

// This is an application rendering inspection, not a generated or retouched image.
// Every square is the same procedural canvas used by print; each sphere is the
// actual shared Three.js library thumbnail.
const directory = resolve('tmp/battlefield-materials');
await mkdir(directory, { recursive: true });
const server = await startBrowserTestServer(
  'battlefield-gallery',
  '/__battlefield-gallery',
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;padding:28px;background:#202226;color:#e5e7e9;font:14px "Microsoft YaHei",sans-serif}h1{font-size:26px;margin:0 0 8px}p{color:#a8acb5;margin:0 0 24px}.gallery{display:grid;grid-template-columns:repeat(6,384px);gap:14px}.card{padding:12px;background:#2d3035;border:1px solid #454a53;border-radius:6px;height:344px}.samples{display:flex;align-items:center;gap:6px;height:256px}.flat{width:256px;height:256px;flex:none}.sphere{width:98px;height:98px;object-fit:contain}.name{font-size:17px;margin:10px 0 3px}.meta{font:11px Consolas,monospace;color:#aab2be}.category{font-size:11px;color:#bcc499;float:right}
</style><body><h1>战场与废墟材质 · 真实渲染检查</h1><p>每格左侧：256 × 256 原始平铺图；右侧：Three.js 材质球。尺寸为纹理重复周期（mm），可在编辑器调整。</p><main class="gallery"></main></body></html>`,
);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 2430, height: 2300 }, deviceScaleFactor: 1 });
  await page.goto(server.url);
  const report = await page.evaluate(async () => {
    const presetsPath = '/src/materials/presets.ts';
    const compositorPath = '/src/render/material-compositor.ts';
    const swatchesPath = '/src/render/material-swatches.ts';
    const { MATERIAL_PRESETS } = await import(presetsPath);
    const { createPresetTile } = await import(compositorPath);
    const { getMaterialSwatch, disposeMaterialSwatches } = await import(swatchesPath);
    const presets = MATERIAL_PRESETS.filter((preset: any) =>
      ['战场地面', '废墟地坪', '战损表面'].includes(preset.category),
    );
    if (presets.length !== 36) {
      throw new Error(`Expected 36 battlefield materials, received ${presets.length}`);
    }
    const gallery = document.querySelector('.gallery')!;
    const report = [];
    for (const preset of presets) {
      const card = document.createElement('section');
      card.className = 'card';
      const samples = document.createElement('div');
      samples.className = 'samples';
      const tile = createPresetTile(preset, 256);
      tile.className = 'flat';
      const sphere = document.createElement('img');
      sphere.className = 'sphere';
      sphere.src = await getMaterialSwatch(preset.id);
      await sphere.decode();
      samples.append(tile, sphere);
      card.append(samples);
      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = preset.label;
      const category = document.createElement('span');
      category.className = 'category';
      category.textContent = preset.category;
      name.append(category);
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = `${preset.id} · ${preset.tileSizeMm.join(' × ')} mm`;
      card.append(name, meta);
      gallery.append(card);
      report.push({
        id: preset.id,
        label: preset.label,
        category: preset.category,
        periodMm: preset.tileSizeMm,
      });
    }
    await disposeMaterialSwatches();
    return report;
  });
  await page.screenshot({ path: resolve(directory, 'gallery.png'), fullPage: true });
  // Per-category crops retain readable 256 px surfaces at ordinary viewing size.
  for (const [index, category] of ['ground', 'floors', 'surfaces'].entries()) {
    await page
      .locator('.card')
      .nth(index * 12)
      .scrollIntoViewIfNeeded();
    const first = await page
      .locator('.card')
      .nth(index * 12)
      .boundingBox();
    const last = await page
      .locator('.card')
      .nth(index * 12 + 11)
      .boundingBox();
    if (first && last) {
      await page.screenshot({
        path: resolve(directory, `${category}.png`),
        clip: { x: 28, y: first.y, width: 2374, height: last.y + last.height - first.y },
      });
    }
  }
  await writeFile(resolve(directory, 'gallery.json'), JSON.stringify(report, null, 2));
  process.stdout.write(
    `${resolve(directory, 'gallery.png')}\nRendered ${report.length} actual print surfaces and Three.js material spheres.\n`,
  );
} finally {
  await browser.close();
  await server.close();
}
