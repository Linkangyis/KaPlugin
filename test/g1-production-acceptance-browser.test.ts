import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { chromium, type Browser } from 'playwright';
import { startOwnedResourceMonitor } from './g1-owned-resource-monitor';
import { startBrowserTestServer } from './render-browser-harness';
import { startG1DistServer, distInventory } from './g1-dist-harness';

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const sources = [
  'src/core/engine.ts',
  'src/io/service.ts',
  'src/io/manufacturing-jobs.ts',
  'src/io/gear-demo.ts',
  'src/manufacturing/preflight.ts',
  'src/manufacturing/export-production.ts',
  'src/mechanics/production-check.ts',
  'src/mechanics/ground-physics-coverage.ts',
  'src/mechanics/floating-physics-report.ts',
  'src/mechanics/physics.worker.ts',
  'src/mechanics/floating-base-physics.ts',
  'src/mechanics/floating-friction.ts',
  'src/mechanics/floating-ground-kkt.ts',
  'src/mechanics/floating-nullspace.ts',
  'src/mechanics/floating-energy.ts',
  'src/mechanics/planar-contact.ts',
  'src/mechanics/planar-train-physics.ts',
];
const sourceHashes = () =>
  Promise.all(sources.map(async (path) => ({ path, sha256: sha(await fs.readFile(path)) })));

function csv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (c === ',' && !quoted) {
      row.push(value);
      value = '';
    } else if ((c === '\r' || c === '\n') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') {
        i++;
      }
      row.push(value.replace(/^\uFEFF/, ''));
      rows.push(row);
      row = [];
      value = '';
    } else {
      value += c;
    }
  }
  if (value || row.length) {
    row.push(value);
    rows.push(row);
  }
  assert.equal(quoted, false);
  return rows;
}
function svgRings(path: string) {
  const tokens = path.match(/[MLZ]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const rings: number[][][] = [];
  let ring: number[][] | undefined;
  for (let i = 0; i < tokens.length;) {
    const token = tokens[i++];
    if (token === 'M') {
      assert.equal(ring, undefined);
      ring = [];
    } else if (token === 'L') {
      assert.ok(ring);
    } else if (token === 'Z') {
      assert.ok(ring && ring.length >= 3);
      rings.push(ring);
      ring = undefined;
      continue;
    } else {
      throw new Error('Unsupported independent CUT path instruction ' + token);
    }
    const x = Number(tokens[i++]);
    const y = Number(tokens[i++]);
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
    ring!.push([x, y]);
  }
  assert.equal(ring, undefined);
  return rings;
}
function dxfRings(text: string, height: number) {
  const pairs = text.trim().split(/\r?\n/);
  const rings: number[][][] = [];
  let ring: number[][] | undefined;
  for (let i = 0; i < pairs.length; i += 2) {
    if (pairs[i] === '0' && pairs[i + 1] === 'LWPOLYLINE') {
      ring = [];
      rings.push(ring);
    }
    if (pairs[i] === '10' && ring) {
      assert.equal(pairs[i + 2], '20');
      ring.push([Number(pairs[i + 1]), height - Number(pairs[i + 3])]);
      i += 2;
    }
  }
  assert.match(text, /\$INSUNITS\r\n70\r\n4/);
  return rings;
}
function aiRings(text: string, height: number) {
  const body = text.split('%%EndSetup\n')[1].split('%%PageTrailer')[0];
  const rings: number[][][] = [];
  let ring: number[][] | undefined;
  for (const line of body.split('\n')) {
    const m = /^(-?[\d.]+) (-?[\d.]+) ([mL])$/.exec(line);
    if (m) {
      if (m[3] === 'm') {
        assert.equal(ring, undefined);
        ring = [];
      }
      assert.ok(ring);
      ring.push([(Number(m[1]) * 25.4) / 72, height - (Number(m[2]) * 25.4) / 72]);
    } else if (line === 's') {
      assert.ok(ring && ring.length >= 3);
      rings.push(ring);
      ring = undefined;
    }
  }
  assert.equal(ring, undefined);
  return rings;
}
function sameRings(actual: number[][][], expected: number[][][], label: string) {
  assert.equal(actual.length, expected.length, label + ' ring count');
  let maximum = 0;
  for (let r = 0; r < expected.length; r++) {
    assert.equal(actual[r].length, expected[r].length, label + ' vertex count');
    for (let v = 0; v < expected[r].length; v++) {
      for (let a = 0; a < 2; a++) {
        maximum = Math.max(maximum, Math.abs(actual[r][v][a] - expected[r][v][a]));
      }
    }
  }
  assert.ok(maximum <= 0.000051, label + ' max coordinate error ' + maximum);
  return maximum;
}

const rasterAudit = String.raw`
import json,sys,math,os
from PIL import Image,ImageChops
from pypdf import PdfReader
from pypdf.generic import ContentStream
root=sys.argv[1]
manifest=json.load(open(os.path.join(root,'manifest.json'),encoding='utf-8-sig'))
project=json.load(open(os.path.join(root,'project.json'),encoding='utf-8-sig'))
parts={p['id']:p for p in project['parts']}
def inside(point,ring):
 x,y=point; yes=False
 for i,a in enumerate(ring):
  b=ring[(i+1)%len(ring)]
  if (a[1]>y)!=(b[1]>y) and x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]:yes=not yes
 return yes
def interior(part):
 xs=[v[0] for v in part['outline']];ys=[v[1] for v in part['outline']]
 found=[]
 for iy in range(1,20):
  for ix in range(1,20):
   p=[min(xs)+(max(xs)-min(xs))*ix/20,min(ys)+(max(ys)-min(ys))*iy/20]
   if inside(p,part['outline']) and not any(inside(p,h) for h in part['holes']):
    found.append(p)
    if len(found)>=12:return found
 assert found,part['code']+' has no independently found material point'
 return found
def placement_point(part,placement,p):
 xs=[v[0] for v in part['outline']];ys=[v[1] for v in part['outline']]
 x=p[0]-min(xs);y=max(ys)-p[1]
 if placement['rotation']==90:return[placement['x']+(max(ys)-min(ys))-y,placement['y']+x]
 return[placement['x']+x,placement['y']+y]
reports=[]; pdfreaders={}
for sheet in manifest['sheets']:
 for side in ['front','back']:
  tifpath=sheet['frontTIFF' if side=='front' else 'backTIFF'];pdfpath=sheet['frontPDF' if side=='front' else 'backPDF']
  with Image.open(os.path.join(root,tifpath)) as im:
   im.load();assert im.mode=='RGB';assert im.size==(sheet['rasterPixels']['width'],sheet['rasterPixels']['height'])
   tags=dict(im.tag_v2);assert list(tags[258])==[8,8,8];assert tags[296]==2;assert tags[274]==1;assert tags[259] in [1,8]
   assert abs(float(tags[282])-im.width*25.4/sheet['sheetWidth'])<1e-6
   assert abs(float(tags[283])-im.height*25.4/sheet['sheetHeight'])<1e-6
   assert ImageChops.difference(im,Image.new('RGB',im.size,'white')).getbbox() is not None
   printed=[]
   for placement in sheet['placements']:
    part=parts[placement['partId']];samples=[]
    for point in interior(part):
     x,y=placement_point(part,placement,point)
     if side=='back':
      if sheet['backFlipAxis']=='x':x=sheet['sheetWidth']-x
      else:y=sheet['sheetHeight']-y
     px=max(0,min(im.width-1,int(x/sheet['sheetWidth']*im.width)));py=max(0,min(im.height-1,int(y/sheet['sheetHeight']*im.height)))
     samples.append(im.getpixel((px,py)))
    assert any(min(pixel)<235 for pixel in samples),part['code']+' material printing is blank or misplaced on '+side
    printed.append(part['id'])
   reader=pdfreaders.setdefault(pdfpath,PdfReader(os.path.join(root,pdfpath)))
   page=reader.pages[sheet['localPage']-1]
   pagew=float(page.mediabox.width)*25.4/72;pageh=float(page.mediabox.height)*25.4/72
   assert abs(pagew-sheet['sheetWidth'])<.001 and abs(pageh-sheet['sheetHeight'])<.001
   images={image.name.split('.')[0]:image.image.convert('RGB') for image in page.images}
   operations=ContentStream(page.get_contents(),reader).operations
   matrix=None;count=0
   for operands,op in operations:
    if op==b'cm':matrix=[float(v) for v in operands]
    elif op==b'Do':
     name=str(operands[0]).lstrip('/');image=images[name];a,b,c,d,e,f=matrix
     assert abs(b)<1e-10 and abs(c)<1e-10
     left=round(e*25.4/72/sheet['sheetWidth']*im.width)
     top=round((pageh-(f+d)*25.4/72)/sheet['sheetHeight']*im.height)
     assert abs(a*25.4/72/sheet['sheetWidth']*im.width-image.width)<.01
     assert abs(d*25.4/72/sheet['sheetHeight']*im.height-image.height)<.01
     corex=0 if left==0 else left+2;corey=0 if top==0 else top+2
     width=min(2048,im.width-corex);height=min(2048,im.height-corey)
     actual=image.crop((corex-left,corey-top,corex-left+width,corey-top+height))
     expected=im.crop((corex,corey,corex+width,corey+height))
     assert ImageChops.difference(actual,expected).getbbox() is None, pdfpath+' pixel mismatch against actual TIFF core'
     count+=1
   assert count==math.ceil(im.width/2048)*math.ceil(im.height/2048)
   reports.append({'sheet':sheet['sheet'],'side':side,'tiff':tifpath,'pdf':pdfpath,'size':im.size,'dpi':[float(tags[282]),float(tags[283])],'pdfTilesCompared':count,'everyCorePixelEqual':True,'printedPartIds':printed})
for stock in manifest['stocks']:
 assert len(pdfreaders[stock['frontPDF']].pages)==stock['sheetCount']
 assert len(pdfreaders[stock['backPDF']].pages)==stock['sheetCount']
tutorial=PdfReader(os.path.join(root,'tutorial','assembly.pdf'))
assert len(tutorial.pages)>0
result={'passed':True,'sheets':reports,'tutorialPages':len(tutorial.pages),'decoder':'Pillow + pypdf, independent of production writer'}
json.dump(result,open(sys.argv[2],'w',encoding='utf-8'),ensure_ascii=False,indent=2)
print(json.dumps({'passed':True,'tiffs':len(reports),'tutorialPages':len(tutorial.pages)}))
`;

test(
  process.env.KAP_G1_RESOURCE_PROBE_SECONDS
    ? 'actual G1 public Worker resource diagnostic (not full production acceptance)'
    : 'actual G1 staged MCP production preflight and stock-separated ZIP preserve every board and complete free-ground evidence',
  async (t) => {
    const productionHost = process.env.KAP_G1_PRODUCTION_HOST === 'dist';
    const javascriptFlags = process.env.KAP_G1_PRODUCTION_EDGE_JS_FLAGS ?? '';
    const browserFlags = javascriptFlags ? ['--js-flags=' + javascriptFlags] : [];
    if (productionHost) {
      assert.equal(javascriptFlags, '', 'Production acceptance retains default JavaScript execution');
    }
    const directory = join(
      process.cwd(),
      'tmp',
      'g1-production-acceptance',
      `run-${productionHost ? 'dist-' : ''}${javascriptFlags ? 'jsdiag-' + sha(javascriptFlags).slice(0, 8) : 'default'}-${Date.now()}`,
    );
    const extracted = join(directory, 'extracted');
    await fs.mkdir(directory, { recursive: true });
    const hashes = await sourceHashes();
    const server = productionHost
      ? await startG1DistServer()
      : await startBrowserTestServer(
          'g1-production',
          '/__g1_production',
          '<!doctype html><html><meta charset="utf-8"><body><h1>真实全板件生产验收</h1><div id="progress"></div></body></html>',
        );
    const launchOptions = {
      channel: 'msedge' as const,
      headless: true,
      args: browserFlags,
      ...(productionHost ? { chromiumSandbox: true, ignoreDefaultArgs: ['--disable-breakpad'] } : {}),
    };
    if ('manifest' in server) {
      await fs.writeFile(
        join(directory, 'dist-manifest-start.json'),
        JSON.stringify(server.manifest, null, 2),
      );
    }
    const output = join(directory, 'g1-production.zip');
    const errors: string[] = [];
    const harnessErrors: string[] = [];
    const states: any[] = [];
    let browser: Browser | undefined;
    let resources: Awaited<ReturnType<typeof startOwnedResourceMonitor>> | undefined;
    let writes = 0;
    let terminal: string | undefined;
    let currentStage = 'initialization';
    let lastState: any;
    async function observed<T>(stage: string, operation: () => Promise<T>): Promise<T> {
      currentStage = stage;
      const pending = operation().then((value) => ({ done: true as const, value }));
      const started = Date.now();
      for (;;) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let result: { done: true; value: T } | { done: false };
        try {
          result = await Promise.race([
            pending,
            new Promise<{ done: false }>((resolve) => {
              timer = setTimeout(() => resolve({ done: false }), 30000);
            }),
          ]);
        } finally {
          if (timer) {
            clearTimeout(timer);
          }
        }
        if (result.done) {
          return result.value;
        }
        const wait = {
          at: new Date().toISOString(),
          stage,
          elapsedMs: Date.now() - started,
          sameOperationStillAwaited: true,
          terminal,
          lastState,
        };
        await fs.writeFile(join(directory, 'driver-wait.json'), JSON.stringify(wait, null, 2));
        t.diagnostic(JSON.stringify({ type: 'observation-wait', stage, terminal }));
        if (terminal) {
          throw new Error('Explicit browser terminal state: ' + terminal);
        }
      }
    }
    try {
      browser = await chromium.launch(launchOptions);
      browser.on('disconnected', () => {
        terminal = 'browser disconnected';
      });
      const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
      resources = await startOwnedResourceMonitor(browser, page, directory);
      if (productionHost) {
        const environment = JSON.parse(
          await fs.readFile(join(directory, 'browser-environment.json'), 'utf8'),
        );
        assert.ok(!environment.commandLine.includes('--no-sandbox'));
        assert.ok(!environment.commandLine.includes('--disable-breakpad'));
        assert.ok(!environment.commandLine.some((argument: string) => argument.startsWith('--js-flags')));
      }
      page.on('pageerror', (error) => {
        const stack = error.stack ?? error.message;
        if (
          error.message === 'WebSocket closed without opened.' &&
          stack.includes(server.origin + '/@vite/client:')
        ) {
          harnessErrors.push(stack);
        } else {
          errors.push(stack);
        }
      });
      page.on('crash', () => {
        terminal = 'page crash event';
        errors.push(terminal);
      });
      page.on('close', () => {
        terminal ??= 'page closed';
      });
      await page.addInitScript('globalThis.__name=(value)=>value;');
      if (productionHost) {
        await page.route('**/__kap/**', async (route) => {
          const path = new URL(route.request().url()).pathname;
          if (path.endsWith('/poll') || path.endsWith('/control-poll')) {
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
          if (!page.isClosed()) {
            await route.fulfill({ json: {} }).catch(() => {});
          }
        });
      }
      await page.route('**/__kap/bootstrap.js', (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: 'window.__KAP_HOST__={baseUrl:location.origin,token:"g1-production-test-only",instanceId:"g1-production-acceptance",appName:"KaPluginEditor",appVersion:"source-test",protocolVersion:1,exportDir:"isolated-test",maxExportBytes:268435456};',
        }),
      );
      await page.route('**/__kap/files/export?**', async (route) => {
        assert.equal(route.request().headers().authorization, 'Bearer g1-production-test-only');
        const query = new URL(route.request().url()).searchParams;
        assert.equal(query.get('outputPath'), output);
        assert.equal(query.get('overwrite'), 'false');
        assert.equal(++writes, 1, 'one actual ZIP write only');
        const bytes = route.request().postDataBuffer();
        assert.ok(bytes);
        await fs.writeFile(output, bytes, { flag: 'wx' });
        await route.fulfill({ json: { path: output, bytes: bytes.length, written: true } });
      });
      await page.goto(server.url + '?host=1');
      await page.bringToFront();
      if (productionHost) {
        await page.waitForFunction(
          () =>
            (globalThis as any).kapEditor?.state.projects.length > 0 &&
            document.getElementById('connection-status')?.textContent?.includes('已连接'),
        );
      }
      const setup = await observed('create-and-pack', () =>
        page.evaluate(async () => {
          const editor = (globalThis as any).kapEditor;
          let engine: any;
          let service: any;
          let createToolService: any;
          if (editor) {
            engine = editor.engine;
            service = { execute: (name: string, args: any) => editor.execute(name, args, 'mcp') };
          } else {
            const ep = '/src/core/engine.ts';
            const sp = '/src/io/service.ts';
            const hp = '/src/bridge/desktop.ts';
            const { EditorEngine } = await import(ep);
            const factory = await import(sp);
            const { initializeHost } = await import(hp);
            await initializeHost();
            engine = new EditorEngine();
            createToolService = factory.createToolService;
          }
          const calls: any[] = [];
          const frames: any[] = [];
          const execute = engine.execute.bind(engine);
          engine.execute = async (name: string, args: any = {}) => {
            const before =
              name === 'kap_edit_stage'
                ? new Set(engine.getProject(args.projectId).parts.map((part: any) => part.id))
                : null;
            const result = await execute(name, args);
            if (name === 'kap_edit_stage') {
              const p = engine.getProject(args.projectId);
              const stage = {
                name,
                label: args.label,
                expectedRevision: args.expectedRevision,
                revision: result.revision,
                partCount: p.parts.length,
                createdPartIds: p.parts
                  .filter((part: any) => !before!.has(part.id))
                  .map((part: any) => part.id),
                commands: args.commands.map((command: any) => command.name),
              };
              calls.push(stage);
              requestAnimationFrame(() =>
                frames.push({
                  label: args.label,
                  partCount: engine.getProject(args.projectId).parts.length,
                  revision: engine.getProjectRevision(args.projectId),
                }),
              );
            } else {
              calls.push({ name });
            }
            return result;
          };
          service ??= createToolService(engine, () => ({}) as any, {
            progress: (message: string) => {
              document.getElementById('progress')!.textContent = message;
            },
            tutorialReady: () => {},
          });
          const loaded = await service.execute('kap_load_example', { preset: 'gear-slider' });
          const projectId = loaded.projectId;
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const packed = await service.execute('kap_layout_pack', {
            projectId,
            expectedRevision: engine.getProjectRevision(projectId),
          });
          const project = engine.getProject(projectId);
          const history = await service.execute('kap_history_get', { projectId });
          (globalThis as any).__g1Production = {
            engine,
            service,
            projectId,
            revision: project.revision,
            before: JSON.stringify(project),
            history: JSON.stringify(history),
          };
          return {
            loaded,
            packed,
            project,
            history,
            calls,
            frames,
            visibility: document.visibilityState,
            applicationHost: editor ? 'actual-unchanged-dist-application' : 'source-module-test-host',
          };
        }),
      );
      await fs.writeFile(join(directory, 'source.json'), JSON.stringify(setup.project, null, 2));
      await fs.writeFile(join(directory, 'setup.json'), JSON.stringify(setup, null, 2));
      assert.equal(setup.project.parts.length, 107);
      const stages = setup.calls.filter((call: any) => call.name === 'kap_edit_stage');
      assert.equal(stages.length, 19);
      assert.equal(setup.frames.length, 19);
      assert.equal(
        setup.calls.some((call: any) => call.name === 'kap_project_import_data'),
        false,
      );
      assert.equal(new Set(stages.flatMap((stage: any) => stage.createdPartIds)).size, 107);
      stages.forEach((stage: any, index: number) => {
        assert.equal(stage.revision, stage.expectedRevision + 1);
        assert.equal(setup.frames[index].partCount, stage.partCount);
      });
      assert.equal(new Set(setup.packed.layout.placements.map((p: any) => p.partId)).size, 107);
      assert.deepEqual(
        [...new Set(setup.project.stocks.map((stock: any) => stock.manufacturing.materialThickness))].sort(),
        [1, 3],
      );
      async function command(name: string, args: any) {
        return observed(name, () =>
          page.evaluate(
            async ({ name, args }) => (globalThis as any).__g1Production.service.execute(name, args),
            { name, args },
          ),
        );
      }
      async function wait(name: string, jobId: string, resultKey = 'includeResult') {
        let previous = '';
        for (;;) {
          const state = await command(name, { projectId: setup.project.id, jobId, [resultKey]: false });
          lastState = state;
          const marker = JSON.stringify([state.status, state.message, state.progress]);
          if (marker !== previous) {
            states.push({ ...state, observedAt: new Date().toISOString() });
            await fs.writeFile(join(directory, 'latest-job.json'), JSON.stringify(state, null, 2));
            await fs.appendFile(join(directory, 'job-states.ndjson'), JSON.stringify(states.at(-1)) + '\n');
            t.diagnostic(
              JSON.stringify({
                operation: state.operation,
                status: state.status,
                message: state.message,
                elapsedMs: state.elapsedMs,
              }),
            );
            previous = marker;
          }
          if (!['running', 'writing', 'cancelling'].includes(state.status)) {
            return command(name, { projectId: setup.project.id, jobId, [resultKey]: true });
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
      if (process.env.KAP_G1_RESOURCE_PROBE_SECONDS) {
        const durationSec = Number(process.env.KAP_G1_RESOURCE_PROBE_SECONDS);
        assert.ok(Number.isFinite(durationSec) && durationSec > 0);
        const request = {
          projectId: setup.project.id,
          expectedRevision: setup.project.revision,
          mechanismId: setup.loaded.mechanismId,
          mode: 'free-ground',
          driveReaction: 'frame',
          direction: 'forward',
          durationSec,
          minimumInputTurns: 0.001,
          background: true,
        };
        const started = await command('kap_mechanism_physics_check', request);
        const checked = await wait('kap_mechanism_physics_status', started.jobId, 'includeReport');
        const hashesEnd = await sourceHashes();
        const unchanged = await page.evaluate(async () => {
          const s = (globalThis as any).__g1Production;
          return {
            project: JSON.stringify(s.engine.getProject(s.projectId)) === s.before,
            history:
              JSON.stringify(await s.service.execute('kap_history_get', { projectId: s.projectId })) ===
              s.history,
          };
        });
        await fs.writeFile(
          join(directory, 'worker-resource-diagnostic.json'),
          JSON.stringify(
            {
              scope:
                'A declared forward public-Worker resource diagnostic; not a full production or physical prototype acceptance.',
              request,
              checked,
              browserVersion: browser.version(),
              browserFlags,
              hashes,
              hashesEnd,
              unchanged,
              writes,
              errors,
              harnessErrors,
            },
            null,
            2,
          ),
        );
        assert.equal(checked.status, 'completed', JSON.stringify(checked.error));
        assert.equal(checked.report.status, 'passed', checked.report.reason);
        assert.equal(checked.report.directions.length, 1);
        assert.equal(checked.report.directions[0].physical.simulatedSeconds, durationSec);
        assert.equal(checked.report.directions[0].physical.steps, Math.ceil(durationSec * 2000));
        assert.deepEqual(
          checked.report.sourcePartIds.slice().sort(),
          setup.project.parts.map((part: any) => part.id).sort(),
        );
        assert.deepEqual(hashesEnd, hashes);
        assert.deepEqual(unchanged, { project: true, history: true });
        assert.equal(writes, 0);
        assert.deepEqual(errors, []);
        t.diagnostic(
          JSON.stringify({
            diagnosticOnly: true,
            directory,
            durationSec,
            actualAcceptedTicks: checked.report.directions[0].physical.steps,
            actualInputTurns: checked.report.directions[0].physical.inputTurns,
            writes,
          }),
        );
        return;
      }
      const base = { projectId: setup.project.id, expectedRevision: setup.project.revision };
      const started = await command('kap_production_preflight', { ...base, background: true });
      assert.equal(started.status, 'running');
      const checked = await wait('kap_production_preflight_status', started.jobId);
      await fs.writeFile(join(directory, 'preflight-job.json'), JSON.stringify(checked, null, 2));
      assert.equal(checked.status, 'completed', JSON.stringify(checked.error));
      assert.equal(
        checked.result.valid,
        true,
        JSON.stringify(checked.result.diagnostics.filter((value: any) => value.severity === 'error')),
      );
      const exportStart = await command('kap_export_production', {
        ...base,
        includeTutorial: true,
        outputPath: output,
        overwrite: false,
        background: true,
      });
      const exported = await wait('kap_export_production_status', exportStart.jobId);
      await fs.writeFile(join(directory, 'export-job.json'), JSON.stringify(exported, null, 2));
      assert.equal(exported.status, 'completed', JSON.stringify(exported.error));
      assert.equal(exported.result.path, output);
      assert.equal(exported.writeStarted, true);
      assert.equal(writes, 1);
      const unchanged = await page.evaluate(async () => {
        const s = (globalThis as any).__g1Production;
        return {
          project: JSON.stringify(s.engine.getProject(s.projectId)) === s.before,
          history:
            JSON.stringify(await s.service.execute('kap_history_get', { projectId: s.projectId })) ===
            s.history,
        };
      });
      assert.deepEqual(unchanged, { project: true, history: true });
      const zip = await JSZip.loadAsync(await fs.readFile(output), { checkCRC32: true });
      const entries = Object.values(zip.files).filter((file) => !file.dir);
      await fs.mkdir(extracted, { recursive: true });
      for (const entry of entries) {
        assert.ok(
          !entry.name.includes('..') &&
            !entry.name.includes('\\') &&
            !entry.name.includes(':') &&
            !entry.name.startsWith('/'),
        );
        const target = resolve(extracted, ...entry.name.split('/'));
        assert.ok(target.startsWith(extracted + '\\') || target.startsWith(extracted + '/'));
        await fs.mkdir(dirname(target), { recursive: true });
        await fs.writeFile(target, await entry.async('nodebuffer'));
      }
      const readJson = async (name: string) => JSON.parse(await zip.file(name)!.async('string'));
      const manifest = await readJson('manifest.json');
      const project = await readJson('project.json');
      const checks = await readJson('production-checks.json');
      const physics = await readJson('physics-report.json');
      const operating = await readJson('mechanisms/operating.json');
      assert.deepEqual(project, setup.project);
      assert.equal(manifest.partCount, 107);
      assert.equal(manifest.projectRevision, project.revision);
      assert.equal(manifest.physics.mode, 'free-ground');
      assert.equal(manifest.physics.status, 'passed');
      assert.equal(
        checks.mechanismPhysics.cacheHit,
        true,
        'export must reuse the actual complete production check',
      );
      assert.deepEqual(
        checks.mechanismPhysics.checks[0].physics,
        checked.result.mechanismPhysics.checks[0].physics,
      );
      assert.deepEqual([...physics.sourcePartIds].sort(), project.parts.map((p: any) => p.id).sort());
      for (const item of manifest.files) {
        const bytes = await zip.file(item.path)!.async('nodebuffer');
        assert.equal(bytes.length, item.bytes, item.path);
        assert.equal(sha(bytes), item.sha256, item.path);
      }
      assert.equal(new Set(manifest.files.map((item: any) => item.path)).size, manifest.files.length);
      assert.equal(entries.length, manifest.files.length + 1);
      const bomRows = csv(await zip.file('BOM.csv')!.async('string'));
      assert.equal(bomRows.length, 108);
      for (const p of project.parts) {
        const row = bomRows.find((row) => row[0] === p.code)!;
        assert.ok(row);
        assert.equal(Number(row[6]), p.thickness);
        assert.equal(row[9], p.stockId);
      }
      assert.equal(manifest.stocks.length, 2);
      assert.equal(zip.file('print-front.pdf'), null);
      assert.equal(zip.file('print-back.pdf'), null);
      const vectorReports: any[] = [];
      for (const stock of manifest.stocks) {
        assert.ok(stock.folder.startsWith('stocks/'));
        assert.deepEqual(
          [...stock.partIds].sort(),
          project.parts
            .filter((p: any) => p.stockId === stock.stockId)
            .map((p: any) => p.id)
            .sort(),
        );
        const rows = csv(await zip.file(stock.bom)!.async('string'));
        assert.equal(rows.length, stock.partCount + 1);
        assert.ok(rows.slice(1).every((row) => row[9] === stock.stockId));
        assert.ok(zip.file(stock.calibration));
      }
      for (const sheet of manifest.sheets) {
        const placements = project.layout.placements.filter((p: any) => p.sheet === sheet.sheet);
        assert.ok(
          placements.every(
            (p: any) => project.parts.find((part: any) => part.id === p.partId).stockId === sheet.stockId,
          ),
        );
        const svg = await zip.file(sheet.directory + '/CUT.svg')!.async('string');
        const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
        const cut = Array.from(document.getElementsByTagName('g')).find(
          (node: any) => node.getAttribute('id') === 'CUT',
        )!;
        const paths = Array.from(cut.getElementsByTagName('path'));
        const expected = paths.flatMap((node: any) => svgRings(node.getAttribute('d')));
        assert.deepEqual(
          paths.map((node: any) => node.getAttribute('data-part-id')).sort(),
          placements.map((p: any) => p.partId).sort(),
        );
        const dxf = await zip.file(sheet.directory + '/CUT.dxf')!.async('string');
        const ai = await zip.file(sheet.cutAI)!.async('string');
        const dxfError = sameRings(dxfRings(dxf, sheet.sheetHeight), expected, 'DXF');
        const aiError = sameRings(aiRings(ai, sheet.sheetHeight), expected, 'AI');
        assert.equal(sheet.cutCDR, undefined);
        vectorReports.push({
          sheet: sheet.sheet,
          partCount: placements.length,
          rings: expected.length,
          dxfErrorMm: dxfError,
          aiErrorMm: aiError,
        });
      }
      assert.equal(operating.projectId, project.id);
      assert.equal(operating.sourceRevision, project.revision);
      assert.equal(operating.sourceDigest, physics.sourceDigest);
      assert.equal(operating.physicalPrototypeEvidence, 'not-tested');
      assert.deepEqual(
        operating.inventory.map((p: any) => p.partId).sort(),
        project.parts.map((p: any) => p.id).sort(),
      );
      assert.deepEqual(operating.assembly, project.steps);
      assert.equal(
        operating.glueFaces.length,
        project.joints.filter((joint: any) => joint.type === 'glue').length,
      );
      const calibration = csv(await zip.file('mechanisms/physical-calibration-record.csv')!.async('string'));
      assert.ok(calibration.length > 10);
      assert.ok(
        calibration.slice(1).every((row) => row[3] === ''),
        'no physical measurements may be invented',
      );
      const python =
        process.env.KAPLUGIN_TEST_PYTHON ??
        join(
          homedir(),
          '.cache',
          'codex-runtimes',
          'codex-primary-runtime',
          'dependencies',
          'python',
          'python.exe',
        );
      const auditScript = join(directory, 'raster-audit.py');
      const rasterReport = join(directory, 'raster-audit.json');
      await fs.writeFile(auditScript, rasterAudit);
      const decoded = spawnSync(python, [auditScript, extracted, rasterReport], {
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
      });
      assert.equal(decoded.status, 0, decoded.stdout + decoded.stderr);
      const visual = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
      await visual.setContent(await zip.file('mechanisms/operating.html')!.async('string'));
      await visual.screenshot({ path: join(directory, 'operating.png'), fullPage: true });
      await visual.setContent(await zip.file('tutorial/assembly.html')!.async('string'));
      await visual.waitForFunction(() => Array.from(document.images).every((image) => image.complete));
      await visual.screenshot({ path: join(directory, 'assembly.png'), fullPage: true });
      await visual.close();
      const hashesEnd = await sourceHashes();
      const distEnd = productionHost ? await distInventory() : undefined;
      if ('manifest' in server) {
        assert.deepEqual(distEnd, server.manifest);
        assert.equal(
          server.requests.some(
            (request) => request.path.includes('/@vite/') || request.path.startsWith('/src/'),
          ),
          false,
        );
      }
      await fs.writeFile(
        join(directory, 'acceptance.json'),
        JSON.stringify(
          {
            passed: true,
            productionHost,
            launchOptions,
            browserVersion: browser.version(),
            browserFlags,
            nodeExecArgv: process.execArgv,
            hashes,
            hashesEnd,
            distEnd,
            errors,
            harnessErrors,
            writes,
            output,
            unchanged,
            stages: stages.length,
            stageFrames: setup.frames,
            manifest,
            vectorReports,
            raster: JSON.parse(await fs.readFile(rasterReport, 'utf8')),
            preflightJobId: started.jobId,
            exportJobId: exportStart.jobId,
          },
          null,
          2,
        ),
      );
      assert.deepEqual(hashesEnd, hashes);
      assert.deepEqual(errors, []);
      t.diagnostic(
        JSON.stringify({
          passed: true,
          directory,
          sheets: manifest.sheetCount,
          parts: 107,
          stages: 19,
          writes,
          cacheHit: checks.mechanismPhysics.cacheHit,
        }),
      );
    } catch (error) {
      if (terminal && productionHost) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      await resources?.crashes().catch(async (crashReadError) => {
        await fs.writeFile(join(directory, 'crash-read-error.txt'), String(crashReadError));
      });
      await fs.writeFile(
        join(directory, 'failure.json'),
        JSON.stringify(
          {
            at: new Date().toISOString(),
            productionHost,
            launchOptions,
            browserFlags,
            nodeExecArgv: process.execArgv,
            currentStage,
            lastState,
            terminal,
            errors,
            harnessErrors,
            writes,
            error: String(error),
            stack: error instanceof Error ? error.stack : undefined,
            hashes,
            hashesEnd: await sourceHashes(),
            ...(productionHost ? { distEnd: await distInventory() } : {}),
            ...('requests' in server ? { requests: server.requests } : {}),
          },
          null,
          2,
        ),
      );
      throw error;
    } finally {
      resources?.stop();
      await browser?.close();
      await server.close();
    }
  },
);
