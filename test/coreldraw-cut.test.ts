import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {sheetCDR,sheetCorelSVG} from '../src/manufacturing/coreldraw';
import {mixedStockFixture} from './fixtures/mixed-stock';
import {rectangle} from '../src/core/geometry';

test('CDR independently decodes to each stock page, rotated cut contours, holes and kerf without labels or registration',async()=>{
 const p=mixedStockFixture(),directory=await fs.mkdtemp(path.join(os.tmpdir(),'kap-cdr-cut-'));
 for(const part of p.parts)part.holes=[rectangle(-8,8,3,4)];
 p.layout!.placements[0].rotation=90;
 const before=JSON.stringify(p);
 for(let sheet=0;sheet<p.layout!.sheetCount;sheet++){
  const svg=sheetCorelSVG(p,p.layout!,sheet),cdr=await sheetCDR(p,p.layout!,sheet);
  assert.match(svg,/inkscape:label="CUT"/);assert.doesNotMatch(svg,/<text|REGISTRATION|<circle/);assert.match(svg,/stroke-width="0.01"/);
  const source=path.join(directory,`${sheet}.svg`),output=path.join(directory,`${sheet}.cdr`),report=path.join(directory,`${sheet}.json`);
  await fs.writeFile(source,svg);await fs.writeFile(output,cdr);
  const decoded=spawnSync(process.execPath,['test/helpers/corel-cut-audit.mjs',source,output,report,'--require-preserved'],{encoding:'utf8',windowsHide:true});
  assert.equal(decoded.status,0,decoded.stdout+decoded.stderr);
  const result=JSON.parse(await fs.readFile(report,'utf8'));assert.ok(result);
 }
 assert.equal(JSON.stringify(p),before);
});

test('CDR export rejects mixed stock assignments and converter errors rather than returning another format',async()=>{
 const p=mixedStockFixture();p.layout!.sheetStockIds![0]='paper-A4';
 await assert.rejects(sheetCDR(p,p.layout!,0),(e:any)=>e.code==='LAYOUT_STOCK_MISMATCH');
 const malformed=mixedStockFixture();malformed.parts[0].outline[0][0]=NaN;
 await assert.rejects(sheetCDR(malformed,malformed.layout!,0),(e:any)=>e.code==='CDR_EXPORT_FAILED');
});
