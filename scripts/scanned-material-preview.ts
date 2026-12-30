import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { startBrowserTestServer } from '../test/render-browser-harness';

// These are real application renders of the bundled maps, never website thumbnails.
const directory = resolve('tmp/scanned-materials');
await mkdir(directory, { recursive: true });
const server = await startBrowserTestServer(
  'scanned-gallery',
  '/__scanned-gallery',
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;padding:28px;background:#202226;color:#e5e7e9;font:14px "Microsoft YaHei",sans-serif}h1{font-size:26px;margin:0 0 10px}p{color:#aeb7c1;margin:0 0 20px;line-height:1.7}.gallery{display:grid;grid-template-columns:repeat(6,384px);gap:14px}.card{padding:12px;background:#2d3035;border:1px solid #454a53;border-radius:6px;height:344px}.samples{display:flex;align-items:center;gap:6px;height:256px}.flat{width:256px;height:256px;flex:none}.sphere{width:98px;height:98px;object-fit:contain}.name{font-size:17px;margin:10px 0 3px}.meta{font:11px Consolas,monospace;color:#aab2be}.category{font-size:11px;color:#bcc499;float:right}
</style><body><h1>实景材质 · 泥地、废墟与旧建筑</h1><p>Poly Haven · CC0 公共领域素材，可用于商业玩具印刷。左：真实颜色图；右：应用实际 PBR 材质球。<br>内置 4K 颜色图用于印刷，1K 颜色、OpenGL 法线和粗糙度用于预览。法线只改变光照，不改变纸片形状和生产尺寸。</p><main class="gallery"></main></body></html>`,
);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 2430, height: 1210 }, deviceScaleFactor: 1 });
  await page.addInitScript('globalThis.__name=(value)=>value;');
  const external: string[] = [];
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== server.origin) {
      external.push(url.href);
      void route.abort();
    } else {
      void route.continue();
    }
  });
  await page.goto(server.url);
  const report = await page.evaluate(async () => {
    const mp = '/src/materials/presets.ts';
    const ip = '/src/render/preset-images.ts';
    const wp = '/src/render/material-swatches.ts';
    const { MATERIAL_PRESETS } = await import(mp);
    const { loadPresetImage } = await import(ip);
    const { getMaterialSwatch, disposeMaterialSwatches } = await import(wp);
    const presets = MATERIAL_PRESETS.filter((preset: any) => preset.scan);
    const report = [];
    if (presets.length !== 18) {
      throw new Error(`Expected 18 scanned materials, received ${presets.length}`);
    }
    for (const preset of presets) {
      const card = document.createElement('section');
      card.className = 'card';
      const samples = document.createElement('div');
      samples.className = 'samples';
      const source = await loadPresetImage(preset, 'preview');
      const tile = document.createElement('canvas');
      tile.width = tile.height = 256;
      tile.className = 'flat';
      tile.getContext('2d')!.drawImage(source, 0, 0, 256, 256);
      source.width = source.height = 1;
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
      meta.textContent = `${preset.source.assetId} · ${preset.tileSizeMm.join(' × ')} mm`;
      card.append(name, meta);
      document.querySelector('.gallery')!.append(card);
      report.push({
        id: preset.id,
        label: preset.label,
        periodMm: preset.tileSizeMm,
        source: preset.source.url,
        license: preset.source.license,
      });
    }
    await disposeMaterialSwatches();
    return report;
  });
  await page.screenshot({ path: resolve(directory, 'gallery.png'), fullPage: true });
  await page.setViewportSize({ width: 1640, height: 1020 });
  const model = await page.evaluate(async () => {
    document.body.innerHTML =
      '<h1>真实材质 · 四分区微缩地台</h1><p>泥泞车辙 / 建筑瓦砾 / 磨损木地板 / 脱灰露砖墙　·　应用真实三维视口与材质库　·　材质展示场景，尚未编制生产连接</p><div style="display:grid;grid-template-columns:1fr 380px;gap:14px;height:840px"><div id="preview" style="height:840px;border:1px solid #494d54;border-radius:6px;overflow:hidden"></div><aside id="library" style="height:840px;border:1px solid #494d54;background:#292b30;padding:14px;overflow:auto"></aside></div>';
    const ep = '/src/core/engine.ts';
    const vp = '/src/render/viewport.ts';
    const sp = '/src/render/scene.ts';
    const lp = '/src/editor/material-library.ts';
    const { EditorEngine } = await import(ep);
    const { EditorViewport } = await import(vp);
    const { DEFAULT_VIEW } = await import(sp);
    const { mountMaterialLibrary } = await import(lp);
    const engine = new EditorEngine();
    const projectId = (await engine.execute('kap_project_create', { name: '实景材质｜四分区微缩地台' })).id;
    const presets = ['ph-muddy-tracks', 'ph-rubble', 'ph-wood-floor-worn', 'ph-red-brick-plaster-patch-02'];
    const labels = ['泥泞车辙', '建筑瓦砾', '磨损木地板', '脱灰露砖墙'];
    const materials = [];
    for (const presetId of presets) {
      materials.push(
        (await engine.execute('kap_material_create', { projectId, presetId, backPresetId: presetId })).id,
      );
    }
    const wood = (
      await engine.execute('kap_material_create', {
        projectId,
        presetId: 'ph-weathered-planks',
        backPresetId: 'ph-weathered-planks',
        texturePeriodMm: [70, 30],
      })
    ).id;
    for (let index = 0; index < 4; index++) {
      const x = (index % 2) * 104 - 52;
      const z = Math.floor(index / 2) * 102 - 51;
      const materialId = materials[index];
      await engine.execute('kap_part_create', {
        projectId,
        name: `${labels[index]}底板`,
        materialId,
        width: 92,
        height: 84,
        position: [x, 0, z],
        rotation: [-90, 0, 0],
        thickness: 2,
      });
      await engine.execute('kap_part_create', {
        projectId,
        name: `${labels[index]}后墙`,
        materialId,
        width: 92,
        height: 30,
        position: [x, 16, z - 42],
        rotation: [0, 0, 0],
        thickness: 2,
      });
      await engine.execute('kap_part_create', {
        projectId,
        name: `${labels[index]}短墙`,
        materialId,
        width: 44,
        height: 22,
        position: [x - 46, 12, z - 20],
        rotation: [0, 90, 0],
        thickness: 2,
      });
      if (index < 2) {
        for (let board = 0; board < 3; board++) {
          await engine.execute('kap_part_create', {
            projectId,
            name: '风化木板',
            materialId: wood,
            width: 42,
            height: 7,
            position: [x + 8, 2.2 + board * 0.15, z + 14 + board * 8],
            rotation: [-90, 0, board % 2 ? 8 : -5],
            thickness: 2,
          });
        }
      }
    }
    const project = engine.getProject();
    const viewport = new EditorViewport(document.getElementById('preview')!, {
      onSelect: () => {},
      onTransform: () => {},
    });
    viewport.setProject(project);
    viewport.setViewState({ ...DEFAULT_VIEW, labels: false, grid: false });
    viewport.setCamera({
      id: 'gallery',
      name: '展示视角',
      projection: 'orthographic',
      position: [420, 400, 550],
      target: [0, 0, 0],
      zoom: 1,
    });
    viewport.fit();
    await viewport.presentChanges();
    const first = project.parts[0];
    const disposeLibrary = mountMaterialLibrary(document.getElementById('library')!, {
      project,
      partIds: [first.id],
      side: 'front',
      execute: (name: string, args: any) => engine.execute(name, args),
    });
    const search = document.querySelector<HTMLInputElement>('[data-material-search]')!;
    search.value = '实景';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    (window as any).disposeScannedDemo = () => {
      disposeLibrary();
      viewport.dispose();
    };
    return project;
  });
  await page.waitForFunction(
    () => document.querySelectorAll('[data-material-preset] img').length >= 12,
    {},
    { timeout: 30000 },
  );
  await page.screenshot({ path: resolve(directory, 'diorama.png'), fullPage: true });
  await page.evaluate(() => {
    (window as any).disposeScannedDemo();
  });
  if (external.length) {
    throw new Error(`Application attempted external requests: ${external.join(', ')}`);
  }
  await writeFile(
    resolve(directory, 'gallery.json'),
    JSON.stringify({ materials: report, externalRequests: external }, null, 2),
  );
  await writeFile(resolve(directory, 'diorama.kaproj'), JSON.stringify(model, null, 2));
  process.stdout.write(
    `${resolve(directory, 'gallery.png')}\n${resolve(directory, 'diorama.png')}\nRendered ${report.length} bundled surfaces/spheres and a real ${model.parts.length}-part material demonstration.\n`,
  );
} finally {
  await browser.close();
  await server.close();
}
