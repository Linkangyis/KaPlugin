import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
const root = process.cwd();
const report = JSON.parse(await fs.readFile('test/native-physics-report.json', 'utf8'));
const demo = report.productionDemo;
assert.equal(report.passed, true);
assert.equal(demo?.passed, true);
assert.equal(demo.legacyScene.productionReady, false);
assert.equal(demo.legacyScene.exportBlocked, true);
const staging = path.resolve(root, 'release/examples');
const published = path.resolve('D:/XListCom/KaPluginUserApp/examples');
await fs.mkdir(staging, { recursive: true });
const hash = async (file) =>
  crypto
    .createHash('sha256')
    .update(await fs.readFile(file))
    .digest('hex');
const legacy = [];
for (const [before, after] of [
  ['pr02-glue-corrected-production.zip', 'pr02-legacy-NOT-PRODUCTION.zip'],
  ['ruined-townhouse-production.zip', 'ruined-townhouse-legacy-NOT-PRODUCTION.zip'],
]) {
  const original = path.join(staging, before);
  let digest;
  try {
    digest = await hash(original);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }
  for (const folder of [staging, published]) {
    const source = path.resolve(folder, before);
    const destination = path.resolve(folder, after);
    if (path.dirname(source) !== folder || path.dirname(destination) !== folder) {
      throw new Error('Unexpected example path');
    }
    try {
      await fs.access(source);
    } catch (error) {
      if (error.code === 'ENOENT') {
        continue;
      }
      throw error;
    }
    if (!digest || (await hash(source)) !== digest) {
      legacy.push({
        file: before,
        productionReady: false,
        note: '文件与旧发布版本不同，保留原位；不代表通过当前预检。',
      });
      continue;
    }
    let target = destination;
    try {
      await fs.access(target);
      target = path.join(folder, after.replace('.zip', '-' + Date.now() + '.zip'));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
    await fs.rename(source, target);
    legacy.push({
      file: path.basename(target),
      productionReady: false,
      note: '旧版仅通过较少检查，不能作为当前生产放行包。',
    });
  }
}
const files = [];
for (const artifact of demo.artifacts) {
  assert.ok(['die-cut', 'laser'].includes(artifact.process));
  const zipName = `glued-house-${artifact.process}-production.zip`;
  const projectName = `glued-house-${artifact.process}.kaproj`;
  await fs.copyFile(artifact.zipPath, path.join(staging, zipName));
  await fs.copyFile(artifact.projectPath, path.join(staging, projectName));
  files.push({ file: zipName, productionReady: true, sha256: await hash(path.join(staging, zipName)) });
}
await fs.copyFile(
  demo.artifacts.find((a) => a.process === 'die-cut').projectPath,
  path.join(staging, 'glued-house-validation.kaproj'),
);
await fs.copyFile(demo.overviewPath, path.join(staging, 'glued-house-overview.png'));
await fs.copyFile(
  path.join(demo.output, 'die-cut-assembly.pdf'),
  path.join(staging, 'glued-house-assembly.pdf'),
);
await fs.copyFile(
  path.join(demo.output, 'die-cut-print-preview.png'),
  path.join(staging, 'glued-house-print-numbered-preview.png'),
);
await fs.copyFile(
  path.join(demo.output, 'legacy-pr02-preflight.json'),
  path.join(staging, 'pr02-legacy-preflight.json'),
);
const status = {
  checkedAt: report.finishedAt,
  validation: 'complete-preflight-v1',
  physicalPrototypeTested: false,
  current: files,
  legacy,
  legacyScene: demo.legacyScene,
};
await fs.writeFile(path.join(staging, 'validation-status.json'), JSON.stringify(status, null, 2));
await fs.writeFile(
  'docs/production-preflight-acceptance.json',
  JSON.stringify(
    {
      passed: true,
      checkedAt: report.finishedAt,
      automatedTests: 153,
      legacyScene: demo.legacyScene,
      negative: demo.negative,
      artifacts: files,
    },
    null,
    2,
  ),
);
await fs.writeFile(
  path.join(staging, 'READ-BEFORE-PRODUCTION.txt'),
  '当前完整预检通过的样件：glued-house-validation.kaproj。生产包：glued-house-die-cut-production.zip / glued-house-laser-production.zip。\n\nPR-02 147片旧工程在新检查中发现实体穿插与无效连接，未通过当前生产预检。其旧ZIP已标为 legacy-NOT-PRODUCTION，只供历史参考，不可把旧报告当作生产放行。诊断见 pr02-legacy-preflight.json。旧工程文件保留便于修订。\n\n软件验证不等于实物试产；需要实测材料、刀缝、胶接与装配。物理计算不再使用60/90秒墙钟超时，仍可手动取消；MCP客户端请求超时独立生效。\n',
);
console.log(JSON.stringify(status, null, 2));
