import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright';

test(
  'real-axis tree rows indent monotonically, fill selection width, retain folds and target the selected mechanism graph',
  {},
  async () => {
    const entry = `import {renderMechanismTree,rememberMechanismTreeTarget} from './src/editor/mechanism-tree';import {buildMechanismGraphData,mountMechanismGraphPanel} from './src/editor/mechanism-graph-panel';import {createProject} from './src/core/defaults';import {createEmptyMechanics} from './src/mechanics/model';
 const p=createProject('UI hierarchy');p.parts=Array.from({length:36},(_,i)=>({id:'p'+(i+1),code:'P'+(i+1),name:i===0?'顶部轴承支架与完整长度标签省略测试':'实际板件 '+(i+1),outline:[[0,0],[10,0],[10,10],[0,10]],holes:[],position:[0,0,0],rotation:[0,0,0],thickness:3,materialId:p.materials[0].id,stockId:null,moduleId:null,visible:true,locked:false,notes:''}));p.mechanics=createEmptyMechanics();
 p.mechanics.bodies=[{id:'b1',name:'二级机架刚体',role:'frame',partIds:['p1',...p.parts.slice(5).map(x=>x.id)],referencePartId:'p1',fixedSourceJointIds:[]},{id:'b2',name:'二级输入刚体',role:'rotor',partIds:['p2','p3'],referencePartId:'p2',fixedSourceJointIds:[]},{id:'b3',name:'第二机构机架',role:'frame',partIds:['p4','p5'],referencePartId:'p4',fixedSourceJointIds:[]}];
 p.mechanics.shafts=[{id:'s1',name:'真实层级转轴',bodyId:'b2',axis:{originMm:[0,0,0],axisUnit:[0,0,1],zeroDirectionUnit:[1,0,0]},journalPartIds:['p2'],collarPartIds:[],corePartIds:[],hubPartIds:[],initialAngleRad:0}];
 const mechanism=(id,name,bodyIds,shaftIds)=>({id,name,bodyIds,shaftIds,gearIds:[],meshIds:[],motionJointIds:[],driveIds:[],sliderCrankIds:[],generatedModuleIds:[],frameBodyIds:[bodyIds[0]]});p.mechanics.mechanisms=[mechanism('m1','第一套真实机构',['b1','b2'],['s1']),mechanism('m2','第二套真实机构',['b3'],[])];
 const container=document.querySelector('#left-content');let selection=[],query='',graph;const before=JSON.stringify(p),render=()=>renderMechanismTree(container,p.id,p.mechanics.mechanisms.map(m=>buildMechanismGraphData(p,m.id).tree),selection,query);
 document.addEventListener('click',event=>{const row=event.target.closest('[data-mechanism-tree]');if(row){event.preventDefault();const item=JSON.parse(row.dataset.mechanismTree);rememberMechanismTreeTarget(container,item.mechanismId);selection=item.partIds;render();return;}const button=event.target.closest('[data-action="mechanism-graph"]');if(button){graph?.dispose();graph=mountMechanismGraphPanel(document.querySelector('#graph'),{getProject:()=>p,initialMechanismId:button.dataset.id});window.openedMechanism=graph.mechanismId;}});
 window.fixture={render,select(ids){selection=ids;render()},search(value){query=value;render()},unchanged(){return before===JSON.stringify(p)}};render();`;
    const built = await build({
      stdin: { contents: entry, resolveDir: process.cwd(), loader: 'ts' },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      loader: { '.css': 'empty' },
    });
    const js = Buffer.from(built.outputFiles[0].contents);
    const css = await readFile('src/editor/style.css', 'utf8');
    const graphCSS = await readFile('src/editor/mechanism-graph-panel.css', 'utf8');
    const html = `<!doctype html><html><head><style>${css}\n${graphCSS}\nbody{display:flex;padding:18px;gap:20px}.test-panel{width:300px;height:520px;flex:none;border:1px solid #555}#graph{width:760px;height:560px;overflow:auto}.panel-scroll{flex:1}</style></head><body><aside class="left-panel test-panel"><div class="panel-tabs"><button class="active">轴系</button></div><div id="left-content" class="panel-scroll"></div></aside><div id="graph"></div><script type="module" src="/entry.js"></script></body></html>`;
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', req.url === '/entry.js' ? 'text/javascript' : 'text/html');
      res.end(req.url === '/entry.js' ? js : html);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
      const page = await browser.newPage({ viewport: { width: 1150, height: 650 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript('window.__name = value => value');
      await page.goto('http://127.0.0.1:' + (server.address() as any).port + '/');
      await page.waitForFunction(() => Boolean((window as any).fixture));
      const metrics = await page.evaluate(() => {
        const rect = (key: string) => {
          const row = document.querySelector<HTMLElement>('[data-tree-node="' + key + '"]')!;
          const label = row.querySelector('.mechanism-tree-label')!;
          const r = row.getBoundingClientRect();
          return {
            x: label.getBoundingClientRect().x,
            width: r.width,
            left: r.left,
            depth: row.dataset.treeDepth,
          };
        };
        return {
          root: rect('mechanism:m1'),
          body: rect('body:b1'),
          part: rect('part:p1'),
          toolbarButtons: document.querySelectorAll('.mechanism-tree-toolbar [data-action="mechanism-graph"]')
            .length,
          nodeGraphButtons: document.querySelectorAll(
            '.mechanism-tree-branch [data-action="mechanism-graph"]',
          ).length,
        };
      });
      assert.equal(metrics.body.x - metrics.root.x, 16);
      assert.equal(metrics.part.x - metrics.body.x, 16);
      assert.equal(metrics.body.width, metrics.root.width);
      assert.equal(metrics.part.width, metrics.root.width);
      assert.equal(metrics.body.left, metrics.root.left);
      assert.equal(metrics.toolbarButtons, 1);
      assert.equal(metrics.nodeGraphButtons, 0);
      await page.locator('[data-tree-node="body:b1"] .mechanism-tree-label').click();
      assert.equal(await page.locator('[data-tree-node="body:b1"]').getAttribute('aria-selected'), 'true');
      const bodyColor = await page
        .locator('[data-tree-node="body:b1"]')
        .evaluate((el) => getComputedStyle(el).backgroundColor);
      assert.equal(bodyColor, 'rgb(49, 77, 93)');
      await page.locator('[data-tree-node="part:p1"]').click();
      assert.equal(await page.locator('[data-tree-node="part:p1"]').getAttribute('aria-selected'), 'true');
      assert.equal(await page.locator('[data-tree-node="body:b1"]').getAttribute('aria-selected'), 'false');
      await page.locator('[data-tree-node="body:b1"] [data-mechanism-disclosure]').click();
      await page.evaluate(() => (window as any).fixture.select(['p3']));
      assert.equal(
        await page
          .locator('[data-tree-node="body:b1"]')
          .evaluate((el) => (el.parentElement as HTMLDetailsElement).open),
        false,
      );
      await page.evaluate(() => (window as any).fixture.search('P1'));
      await page.evaluate(() => (window as any).fixture.search(''));
      assert.equal(
        await page
          .locator('[data-tree-node="body:b1"]')
          .evaluate((el) => (el.parentElement as HTMLDetailsElement).open),
        false,
      );
      await page.locator('[data-tree-node="shaft:s1"] [data-mechanism-disclosure]').click();
      const shaftDepth = await page.locator('[data-tree-node="part:p2"]').getAttribute('data-tree-depth');
      assert.equal(shaftDepth, '3');
      await page.locator('[data-tree-node="part:p4"]').click();
      assert.equal(
        await page.locator('.mechanism-tree-toolbar [data-action="mechanism-graph"]').getAttribute('data-id'),
        'm2',
      );
      await page.locator('.mechanism-tree-toolbar [data-action="mechanism-graph"]').click();
      assert.equal(await page.evaluate(() => (window as any).openedMechanism), 'm2');
      assert.equal(await page.locator('[data-mg="mechanism"]').inputValue(), 'm2');
      await page.evaluate(() => (window as any).fixture.select(['p1']));
      await page.locator('[data-tree-node="body:b1"] [data-mechanism-disclosure]').click();
      const toolbarY = await page
        .locator('.mechanism-tree-toolbar')
        .evaluate((el) => el.getBoundingClientRect().y);
      await page.locator('#left-content').evaluate((el) => (el.scrollTop = 200));
      const toolbarAfterY = await page
        .locator('.mechanism-tree-toolbar')
        .evaluate((el) => el.getBoundingClientRect().y);
      assert.ok(Math.abs(toolbarAfterY - toolbarY) < 1);
      assert.equal(await page.evaluate(() => (window as any).fixture.unchanged()), true);
      assert.deepEqual(errors, []);
      await page.locator('#left-content').evaluate((el) => (el.scrollTop = 0));
      await mkdir('tmp/mechanism-tree-ui', { recursive: true });
      await page.screenshot({ path: 'tmp/mechanism-tree-ui/tree.png' });
      await writeFile(
        'tmp/mechanism-tree-ui/evidence.json',
        JSON.stringify(
          {
            browser: browser.version(),
            metrics,
            bodyColor,
            shaftDepth,
            toolbarY,
            toolbarAfterY,
            errors,
            sourceUnchanged: true,
            openedMechanism: 'm2',
          },
          null,
          2,
        ),
      );
    } finally {
      await browser?.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
