import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import JSZip from 'jszip';
import {startBrowserTestServer} from './render-browser-harness';
import {sheetCorelSVG} from '../src/manufacturing/coreldraw';

// Independent decoders are development-only. The application uses browser APIs.
const bundledPython = path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe');
const python = process.env.KAPLUGIN_TEST_PYTHON ?? bundledPython;
const decoders = spawnSync(python, ['-c', 'from PIL import Image; from pypdf import PdfReader'], {windowsHide: true});

test('real production ZIP has board-specific AI and lossless TIFF matching PDF pixels, duplex, bleed, labels and tile seams', {
  timeout: 180000,
  skip: decoders.status === 0 ? false : 'Python Pillow and pypdf are required for independent production-file decoding',
}, async () => {
  const server = await startBrowserTestServer('production-art-files', '/production-art-files', '<!doctype html><html><body>Production formats</body></html>');
  const browser = await chromium.launch({channel: 'msedge', headless: true}), page = await browser.newPage();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kap-production-art-'));
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(server.url);
    const downloaded = page.waitForEvent('download', {timeout: 120000});
    void downloaded.catch(()=>{}); // Preserve the original export error if it fails before starting a download.
    const result = await page.evaluate(async () => {
      const fixturePath = '/test/fixtures/mixed-stock.ts', exportPath = '/src/manufacturing/export-production.ts';
      const {mixedStockFixture} = await import(fixturePath), {exportProduction} = await import(exportPath);
      const project = mixedStockFixture();
      // Known flat source pixels let the test distinguish stitching artifacts
      // from the deliberate fibers/noise in the default procedural paper.
      const texture = document.createElement('canvas'); texture.width = texture.height = 32;
      const textureContext = texture.getContext('2d')!;
      textureContext.fillStyle = '#b53528'; textureContext.fillRect(0, 0, 32, 32); const front = texture.toDataURL();
      textureContext.fillStyle = '#295ba2'; textureContext.fillRect(0, 0, 32, 32); const back = texture.toDataURL();
      project.assets = [{id: 'art-front', name: 'front.png', mime: 'image/png', dataUrl: front}, {id: 'art-back', name: 'back.png', mime: 'image/png', dataUrl: back}];
      Object.assign(project.materials[0], {type: 'image', color: '#ffffff', backColor: '#ffffff', textureAssetId: 'art-front', backTextureAssetId: 'art-back'});
      texture.width = texture.height = 1;
      project.stocks.find((stock: any) => stock.id === 'paper-A4').manufacturing.printDpi = 100;
      project.stocks.find((stock: any) => stock.id === 'wood-A3').manufacturing.printDpi = 150;
      // Place the actual wooden artwork across x=2048 px. Only its manufacturing
      // placement changes: the physical fixture retains its validated glue joint.
      const woodPlacement = project.layout.placements.find((item: any) => item.partId === 'wood-base');
      woodPlacement.x = 300; woodPlacement.y = 40; woodPlacement.rotation = 0;
      const before = JSON.stringify(project), progress: string[] = [];
      const output = await exportProduction(project, {includeTutorial: false}, (message: string) => progress.push(message));
      const url = URL.createObjectURL(output.blob), link = document.createElement('a');
      link.href = url; link.download = 'production-art-files.zip'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return {unchanged: before === JSON.stringify(project), source: project, progress, diagnostics: output.diagnostics.filter((item: any) => item.severity === 'error')};
    });
    const outputPath = path.join(directory, 'production.zip');
    await (await downloaded).saveAs(outputPath);
    assert.equal(result.unchanged, true); assert.deepEqual(result.diagnostics, []); assert.deepEqual(errors, []);
    assert.ok(result.progress.some((message: string) => message.includes('TIFF')));
    const zip = await JSZip.loadAsync(await fs.readFile(outputPath));
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
    const index = JSON.parse(await zip.file('stock-index.json')!.async('string'));
    assert.equal(manifest.sheets.length, 2); assert.deepEqual(index.sheets, manifest.sheets);
    assert.equal(zip.file('print-front.pdf'), null, 'mixed stocks must not produce ambiguous combined root PDFs');
    assert.equal(Object.keys(zip.files).filter(filename => filename.toLowerCase().endsWith('.cdr')).length,manifest.sheets.length);
    const savedProject = JSON.parse(await zip.file('project.json')!.async('string'));
    assert.deepEqual(savedProject, result.source, 'export must not edit the project, packing, thickness or material settings');
    for (const file of manifest.files) {
      const entry = zip.file(file.path); assert.ok(entry, `missing ${file.path}`);
      const bytes = await entry.async('uint8array');
      assert.equal(bytes.length, file.bytes, file.path);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, file.path);
    }
    assert.equal(new Set(manifest.files.map((file: any) => file.path)).size, manifest.files.length);
    const cdrReports:any[]=[];
    for (const sheet of manifest.sheets) {
      assert.match(sheet.directory, /^stocks\/stock-[^/]+\/sheets\/\d{3}$/);
      assert.equal(sheet.cutAI, `${sheet.directory}/CUT.ai`);
      assert.equal(sheet.frontTIFF, `${sheet.directory}/print-front.tif`);
      assert.equal(sheet.backTIFF, `${sheet.directory}/print-back.tif`);
      assert.equal(sheet.cutCDR,`${sheet.directory}/CUT.cdr`);assert.equal(sheet.formats.cdr.supported,true);assert.equal(sheet.formats.cdr.native,false);assert.equal(sheet.formats.cdr.container,'RIFF/CDRX');
      const cdr=await zip.file(sheet.cutCDR)!.async('nodebuffer'),cdrPath=path.join(directory,`sheet-${sheet.sheet}.cdr`),svgPath=path.join(directory,`sheet-${sheet.sheet}.svg`),auditPath=path.join(directory,`sheet-${sheet.sheet}.json`);
      await fs.writeFile(cdrPath,cdr);await fs.writeFile(svgPath,sheetCorelSVG(result.source,result.source.layout,sheet.sheet));
      const cdrAudit=spawnSync(process.execPath,['test/helpers/corel-cut-audit.mjs',svgPath,cdrPath,auditPath,'--require-preserved'],{encoding:'utf8',windowsHide:true});assert.equal(cdrAudit.status,0,cdrAudit.stdout+cdrAudit.stderr);
      cdrReports.push({stockId:sheet.stockId,path:sheet.cutCDR,bytes:cdr.length,sha256:createHash('sha256').update(cdr).digest('hex'),decoded:JSON.parse(await fs.readFile(auditPath,'utf8'))});
      const ai = await zip.file(sheet.cutAI)!.async('string');
      assert.ok(ai.startsWith('%!PS-Adobe-3.0 EPSF-3.0\n'));
      assert.match(ai, /%AI5_FileFormat 1\.1/); assert.match(ai, /\(CUT\) Ln/);
      assert.match(ai, /%AI5_NumLayers: 1\b/);
      assert.ok(!ai.includes('REGISTRATION') && !/\b(?:colorimage|image)\b/.test(ai), 'AI contains cutting vectors only');
      assert.ok(ai.includes(sheet.stockId));
      assert.ok(ai.includes(sheet.stockId === 'paper-A4' ? 'paper-wall' : 'wood-base'));
      assert.ok(!ai.includes(sheet.stockId === 'paper-A4' ? 'wood-base' : 'paper-wall'));
      assert.match(ai, new RegExp(`%%KaPluginSheetMM: ${sheet.sheetWidth} ${sheet.sheetHeight}\\b`));
      assert.ok(zip.file(sheet.frontTIFF) && zip.file(sheet.backTIFF));
    }
    const decoded = spawnSync(python, ['-c', String.raw`
import io, json, math, sys, zipfile
from PIL import Image, ImageChops
from pypdf import PdfReader

archive = zipfile.ZipFile(sys.argv[1])
manifest = json.loads(archive.read('manifest.json'))
labels = json.loads(archive.read('print-labels.json'))['labels']
project = json.loads(archive.read('project.json'))
parts = {part['id']: part for part in project['parts']}
reports = []
for sheet in manifest['sheets']:
    paper = sheet['stockId'] == 'paper-A4'
    sheet_width, sheet_height = (210, 297) if paper else (420, 297)
    expected_dpi = 100 if paper else 150
    width, height = math.ceil(sheet_width / 25.4 * expected_dpi), math.ceil(sheet_height / 25.4 * expected_dpi)
    assert sheet['rasterPixels'] == {'width': width, 'height': height}
    axis = 'x' if paper else 'y'
    assert sheet['backFlipAxis'] == axis
    placement = sheet['placements'][0]
    assert placement['rotation'] == 0
    part = parts[placement['partId']]
    bounds_x = [point[0] for point in part['outline']]
    bounds_y = [point[1] for point in part['outline']]
    part_width, part_height = max(bounds_x)-min(bounds_x), max(bounds_y)-min(bounds_y)
    center_front = (placement['x'] + part_width/2, placement['y'] + part_height/2)
    for side in ['front', 'back']:
        image = Image.open(io.BytesIO(archive.read(sheet[side+'TIFF'])))
        tags = dict(image.tag_v2)
        image.load()
        assert image.mode == 'RGB' and image.size == (width, height)
        assert tags[258] == (8,8,8) and tags[259] == 8 and tags[274] == 1 and tags[296] == 2
        assert (tags[322], tags[323]) == (2048,2048)
        assert abs(float(tags[282])-width*25.4/sheet_width) < 0.000001
        assert abs(float(tags[283])-height*25.4/sheet_height) < 0.000001
        assert abs(width/float(tags[282])*25.4-sheet_width) < 0.00001
        assert abs(height/float(tags[283])*25.4-sheet_height) < 0.00001
        def flipped(point):
            x,y = point
            if side == 'back':
                if axis == 'x': x = sheet_width-x
                else: y = sheet_height-y
            return x,y
        def pixel(point):
            return image.getpixel((int(point[0]/sheet_width*width), int(point[1]/sheet_height*height)))
        center = flipped(center_front)
        color = pixel(center)
        assert color == ((181,53,40) if side == 'front' else (41,91,162)), 'TIFF changed the original artwork color'
        assert (color[0] > color[2]+30) if side == 'front' else (color[2] > color[0]+30), (side, color)
        if side == 'back': assert pixel(center_front) == (255,255,255), 'back artwork was not flipped onto the correct paper position'
        bleed = sheet['bleedMm']
        bleed_color = pixel(flipped((placement['x']-bleed/2, center_front[1])))
        assert bleed_color == color, ('TIFF lost printed bleed',sheet['stockId'],side,bleed_color,color,placement,bleed)
        assert pixel(flipped((placement['x']-bleed-1, center_front[1]))) == (255,255,255), 'TIFF artwork exceeds bleed'
        label = next(label for label in labels if label['sheet']==sheet['sheet'])
        region = label[side]['boundsMm']
        crop = image.crop((math.floor(region['x']/sheet_width*width), math.floor(region['y']/sheet_height*height),
            math.ceil((region['x']+region['w'])/sheet_width*width), math.ceil((region['y']+region['h'])/sheet_height*height)))
        dark = sum(1 for p in crop.getdata() if max(p)<120)
        assert dark > 5, 'TIFF omitted printed part-number labels'
        preview = Image.open(io.BytesIO(archive.read(sheet['directory']+'/print-'+side+'-preview.png'))).convert('RGB')
        preview_color = preview.getpixel((int(center[0]/sheet_width*preview.width), int(center[1]/sheet_height*preview.height)))
        assert preview_color == color, 'TIFF differs from the production preview'
        # pypdf independently decodes embedded PDF images. Compare every actual
        # print pixel, cropping only the PDF interpolation guard at tile edges.
        pdf = PdfReader(io.BytesIO(archive.read(sheet[side+'PDF'])))
        page = pdf.pages[sheet['localPage']-1]
        assert abs(float(page.mediabox.width)*25.4/72-sheet_width)<0.00001
        assert abs(float(page.mediabox.height)*25.4/72-sheet_height)<0.00001
        tiles = list(page.images)
        tile_count = math.ceil(width/2048)*math.ceil(height/2048)
        assert len(tiles) == tile_count, (len(tiles),tile_count)
        tile_index = 0
        for y in range(0,height,2048):
            for x in range(0,width,2048):
                core_w,core_h = min(2048,width-x),min(2048,height-y)
                left,top,right,bottom = max(0,x-2),max(0,y-2),min(width,x+core_w+2),min(height,y+core_h+2)
                decoded = tiles[tile_index].image.convert('RGB')
                assert decoded.size == (right-left,bottom-top)
                pdf_pixels = decoded.crop((x-left,y-top,x-left+core_w,y-top+core_h))
                tiff_pixels = image.crop((x,y,x+core_w,y+core_h))
                assert ImageChops.difference(pdf_pixels,tiff_pixels).getbbox() is None, 'TIFF and PDF production pixels differ'
                tile_index += 1
        seam_count = 0
        if not paper:
            assert placement['x']/sheet_width*width < 2048 < (placement['x']+part_width)/sheet_width*width
            cy = int(center[1]/sheet_height*height)
            for px in range(2045,2052):
                for py in range(cy-15,cy+16):
                    assert image.getpixel((px,py)) == color, 'TIFF has a seam at its tile boundary'
                    seam_count += 1
        reports.append({'stock':sheet['stockId'],'side':side,'pixels':[width,height],'dpi':[float(tags[282]),float(tags[283])],
            'tiles':tile_count,'labelInkPixels':dark,'comparedPDFPixels':width*height,'seamPixels':seam_count})
print(json.dumps(reports))
`, outputPath], {windowsHide: true, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024, timeout: 90000});
    assert.equal(decoded.status, 0, decoded.stderr);
    const reports = JSON.parse(decoded.stdout);
    assert.equal(reports.length, 4);
    assert.ok(reports.filter((report: any) => report.stock === 'wood-A3').every((report: any) => report.tiles === 2 && report.seamPixels > 200));
    assert.ok(reports.every((report: any) => report.comparedPDFPixels > 500_000));
    console.log(JSON.stringify({productionArtFiles: reports}));
    if(process.env.KAPLUGIN_CDR_EVIDENCE==='1'){
      await fs.mkdir('release/examples',{recursive:true});await fs.copyFile(outputPath,'release/examples/cdr-production.zip');
      await fs.writeFile('docs/cdr-export-validation.json',JSON.stringify({checkedAt:new Date().toISOString(),passed:true,format:'CorelDRAW compatible RIFF/CDRX; 32-bit CMX/CCX exchange',nativeModernCDR:false,externalConverter:false,corelDrawApplicationOpened:false,projectUnchanged:result.unchanged,mixedStocks:true,allFileHashesVerified:true,cdrReports,tiffRegression:reports,productionExample:'examples/cdr-production.zip'},null,2));
    }
  } finally {
    await browser.close(); await server.close();
    await fs.rm(directory, {recursive: true, force: true});
  }
});
