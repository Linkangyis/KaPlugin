import test from 'node:test';
import assert from 'node:assert/strict';
import { sheetOutput, sheetPathSVG, planFormats } from '../src/manufacturing/path-export';
import { mixedStockFixture } from './fixtures/mixed-stock';
import { rectangle } from '../src/core/geometry';
test('可选转换器缺失时保留毫米制纯刀线，按需导出不会伪造其他格式', async () => {
  const p = mixedStockFixture();
  for (const part of p.parts) {
    part.holes = [rectangle(-8, 8, 3, 4)];
  }
  p.layout!.placements[0].rotation = 90;
  const before = JSON.stringify(p);
  for (let sheet = 0; sheet < p.layout!.sheetCount; sheet++) {
    const svg = sheetPathSVG(p, p.layout!, sheet);
    assert.match(svg, /inkscape:label="CUT"/);
    assert.doesNotMatch(svg, /<text|REGISTRATION|<circle/);
    assert.match(svg, /stroke-width="0.01"/);
    assert.match(svg, /width="[0-9.]+mm"/);
    await assert.rejects(
      sheetOutput(p, p.layout!, sheet, 'cdr'),
      (e: any) => e.code === 'FORMAT_UNAVAILABLE',
    );
  }
  assert.deepEqual(
    planFormats().used.map((f) => f.id),
    ['svg', 'dxf', 'ai'],
  );
  assert.equal(JSON.stringify(p), before);
});
test('切割轮廓校验板材归属，未安装必需插件拒绝导出', () => {
  const p = mixedStockFixture();
  p.layout!.sheetStockIds![0] = 'paper-A4';
  assert.throws(
    () => sheetPathSVG(p, p.layout!, 0),
    (e: any) => e.code === 'LAYOUT_STOCK_MISMATCH',
  );
  assert.throws(
    () => planFormats(['cdr']),
    (e: any) => e.code === 'FORMAT_UNAVAILABLE',
  );
});
