import type { Project, Part } from '../core/types';
import { escapeHtml as esc, field, select, textarea, vector, actionButton, entityPicker } from '../ui/fields';
import { getPartStockId, getStockManufacturing } from '../manufacturing/stocks';
import { box } from '../manufacturing/model';
import { stockManagerHTML, stockOptions } from './stock-panel';
import { physicsSettingsHTML } from './physics-panel';
import { linkRows } from '../projection/panel';

/** The editor owns selection, focus and draft commits. These renderers only read their arguments. */
export function partPanel(p: Project, part: Part | null) {
  if (!part) {
    return '<div class="empty-panel">选择零件后调整位置、尺寸与板厚。<br><button data-action="add-rectangle">＋ 新建零件</button></div>';
  } else {
    const b = box(part);
    return [
      `<h3>${esc(part.code)} <small>卡纸零件</small></h3>`,
      `<form data-form="part">`,
      `<div class="form-grid">`,
      field('名称', 'name', part.name, 'text'),
      field('零件编号', 'code', part.code, 'text'),
      field('宽度 mm', 'width', b.w),
      field('高度 mm', 'height', b.h),
      field('板厚 mm', 'thickness', part.thickness),
      select('生产板材', 'stockId', getPartStockId(part) || '', stockOptions(p)),
      select('所属模块', 'moduleId', part.moduleId || '', [
        ['', '未分组'],
        ...p.modules.map((m) => [m.id, m.name] as [string, string]),
      ]),
      vector('位置 / mm', 'p', part.position),
      vector('旋转 / °', 'r', part.rotation),
      textarea('制作备注', 'notes', part.notes),
      `</div>`,
      `<div class="form-actions">`,
      `<button class="primary" type="submit">应用属性</button>`,
      actionButton('open-texture', '编辑贴图'),
      actionButton('duplicate', '复制'),
      actionButton('delete', '删除', undefined, 'danger'),
      `</div></form>`,
      `<div class="inline-note">${part.locked ? '此零件已锁定，请先在层级中解锁。' : '缩放修改真实轮廓尺寸，板厚单独控制。'}`,
      `</div>`,
    ].join('');
  }
}

export function profilePanel(part: Part | null) {
  return part
    ? [
        `<h3>${esc(part.code)} · 刀模轮廓</h3>`,
        `<div class="form-actions">`,
        `<button data-action="view-2d">二维编辑</button>`,
        `<button data-action="view-split">并排观察</button></div>`,
        `<div class="inline-note">拖动顶点；双击边插入点；Shift 单击点删除。非法轮廓会拒绝并保留原数据。</div>`,
        `<div class="form-actions">`,
        `<button data-action="add-hole">＋孔</button>`,
        `<button data-action="projection">插舌与开槽</button></div>`,
        `<form data-form="profile">`,
        textarea('外轮廓 [[x,y],…]', 'outline', JSON.stringify(part.outline)),
        textarea('内孔 [[[x,y],…],…]', 'holes', JSON.stringify(part.holes)),
        `<button class="primary" type="submit">应用刀模</button></form>`,
        `<h4>贯穿孔 ${part.holes.length}</h4>`,
        part.holes
          .map(
            (h, i) =>
              `<div class="list-row"><span>孔 ${i + 1} · ${h.length} 点</span><button data-hole-delete="${i}">删除</button></div>`,
          )
          .join(''),
      ].join('')
    : '<div class="empty-panel">先选择一个零件</div>';
}

export function modulePanel(p: Project, part: Part | null, inspectedModule: string) {
  const m = p.modules.find((m) => m.id === (inspectedModule || part?.moduleId)) || p.modules[0];
  return (
    [
      `<h3>结构模块 <button data-action="add-module">＋</button></h3>`,
      entityPicker('module-inspect', p.modules, m?.id),
    ].join('') +
    (m
      ? [
          `<form data-form="module" data-id="${m.id}">`,
          `<div class="form-grid">`,
          field('名称', 'name', m.name, 'text'),
          field('模块色', 'color', m.color, 'color'),
          textarea('模块说明', 'notes', m.notes),
          `</div><p class="muted">${m.partIds.length} 个零件</p>`,
          `<div class="form-actions">`,
          `<button class="primary" type="submit">应用模块</button>`,
          actionButton('assign-module', '加入所选', m.id),
          actionButton('duplicate-module', '复制模块', m.id),
          actionButton('delete-module', '删除模块', m.id),
          `</div></form>`,
          `<form data-form="module-stock" class="stock-module-form" data-id="${m.id}">`,
          select(
            '当前成员的生产板材',
            'stockId',
            part?.moduleId === m.id ? getPartStockId(part) || '' : '',
            stockOptions(p),
          ),
          `<button type="submit">分配到模块全部 ${m.partIds.length} 个零件</button><p class="inline-note">只影响已有成员，默认同步板厚；以后添加的零件单独选择板材。</p></form>`,
        ].join('')
      : '<div class="empty-panel">按产品结构建立模块</div>')
  );
}

export function jointPanel(p: Project, inspectedJoint: string) {
  const j = p.joints.find((j) => j.id === inspectedJoint) || p.joints[0];
  const projectionLink = p.projections?.find((l) => l.jointIds.includes(j?.id));
  return (
    [
      `<h3>连接与配合</h3>`,
      `<div class="form-actions">`,
      `<button data-action="projection" class="primary">插舌与开槽</button>`,
      `<button data-action="add-joint">记录连接</button></div>`,
      linkRows(p),
      entityPicker('joint-inspect', p.joints, j?.id),
    ].join('') +
    (j && projectionLink
      ? [
          `<form data-form="projection-label" data-id="${esc(j.id)}">`,
          `<div class="form-grid">`,
          field('连接名称', 'name', j.name, 'text'),
          textarea('连接备注', 'notes', j.notes),
          `</div><p class="inline-note">投影插接 · 总间隙 ${j.clearance} mm。孔位、角度和间隙由关联的插舌组管理。</p>`,
          `<div class="form-actions">`,
          `<button type="submit">保存说明</button>`,
          actionButton('projection', '查看与更新', projectionLink.id),
          actionButton('check-joint', '检查', j.id),
          `</div></form>`,
        ].join('')
      : j
        ? [
            `<form data-form="joint" data-id="${j.id}">`,
            `<div class="form-grid">`,
            field('连接名称', 'name', j.name, 'text'),
            select('连接方式', 'type', j.type, [
              ['tab-slot', '插舌 / 槽'],
              ['cross-lap', '半槽互锁'],
              ['glue', '粘接'],
            ]),
            select(
              '零件 A',
              'partA',
              j.partA,
              p.parts.map((x) => [x.id, x.code + ' ' + x.name]),
            ),
            select(
              '零件 B',
              'partB',
              j.partB,
              p.parts.map((x) => [x.id, x.code + ' ' + x.name]),
            ),
            vector('A 本地锚点 mm', 'a', j.anchorA),
            vector('B 本地锚点 mm', 'b', j.anchorB),
            field('间隙 mm', 'clearance', j.clearance),
            textarea('连接备注', 'notes', j.notes),
            `</div>`,
            `<div class="form-actions">`,
            `<button class="primary" type="submit">应用连接</button>`,
            actionButton('align-joint', '对齐 B', j.id),
            actionButton('check-joint', '检查', j.id),
            actionButton('delete-joint', '删除', j.id),
            `</div></form>`,
          ].join('')
        : '<div class="inline-note">可新建插舌或使用已有插舌开槽。确认配合后可同时建立连接。</div>')
  );
}

export function texturePanel() {
  return '<div id="texture-panel-host"></div>';
}

export function materialPanel(p: Project, part: Part | null, inspectedMaterial: string) {
  const m = p.materials.find((m) => m.id === (inspectedMaterial || part?.materialId)) || p.materials[0];
  return (
    [
      `<div id="material-library-host"></div>`,
      `<h3>正反面与切边</h3>`,
      entityPicker('material-inspect', p.materials, m?.id),
    ].join('') +
    (m
      ? [
          `<form data-form="material" data-id="${m.id}">`,
          `<div class="form-grid">`,
          field('材质名称', 'name', m.name, 'text'),
          select('纹理类型', 'type', m.type, [
            ['paper', '纯色卡纸'],
            ['wood', '木纹'],
            ['brick', '砖墙'],
            ['plaster', '灰泥'],
            ['stone', '铺石'],
            ['roof', '屋架'],
            ['tile', '屋瓦'],
            ['image', '印刷图片'],
          ]),
          field('正面基色', 'color', m.color, 'color'),
          field('背面纸色', 'backColor', m.backColor, 'color'),
          field('切边颜色', 'edgeColor', m.edgeColor, 'color'),
          field('正面粗糙度', 'roughness', m.roughness),
          field('正面金属度', 'metalness', m.metalness ?? 0),
          field('背面粗糙度', 'backRoughness', m.backRoughness ?? m.roughness),
          field('背面金属度', 'backMetalness', m.backMetalness ?? m.metalness ?? 0),
          select('正面印刷图', 'textureAssetId', m.textureAssetId || '', [
            ['', '无'],
            ...p.assets.map((a) => [a.id, a.name] as [string, string]),
          ]),
          select('背面印刷图', 'backTextureAssetId', m.backTextureAssetId || '', [
            ['', '无'],
            ...p.assets.map((a) => [a.id, a.name] as [string, string]),
          ]),
          field('UV X 倍率', 'u', m.textureScale[0]),
          field('UV Y 倍率', 'v', m.textureScale[1]),
          field('UV 旋转 °', 'textureRotation', m.textureRotation),
          `</div>`,
          `<div class="form-actions">`,
          `<button class="primary" type="submit">应用材质</button>`,
          actionButton('assign-material', '赋予所选', m.id),
          actionButton('import-image', '导入图片'),
          actionButton('delete-material', '删除材质', m.id),
          `</div></form>`,
        ].join('')
      : '')
  );
}

export function stepPanel(p: Project, stepId: string | null) {
  const s = p.steps.find((s) => s.id === stepId) || p.steps[0];
  return (
    `<h3>装配步骤 <button data-action="add-step">＋</button></h3>` +
    (s
      ? [
          `<form data-form="step" data-id="${s.id}">`,
          `<div class="form-grid">`,
          field('步骤名称', 'name', s.name, 'text'),
          field('时长 s', 'duration', s.duration),
          vector('装入前偏移方向', 'd', s.direction),
          field('移开距离 mm', 'distance', s.distance),
          select('教程镜头', 'cameraId', s.cameraId || '', [
            ['', '自动镜头'],
            ...p.cameras.map((c) => [c.id, c.name] as [string, string]),
          ]),
          textarea('装配说明', 'notes', s.notes),
          `</div>`,
          `<h4>本步新增零件</h4>`,
          `<div class="check-list">`,
          p.parts
            .map(
              (part) =>
                `<label><input type="checkbox" name="parts" value="${part.id}" ${s.partIds.includes(part.id) ? 'checked' : ''}>${esc(part.code)} ${esc(part.name)}</label>`,
            )
            .join(''),
          `</div>`,
          `<div class="form-actions">`,
          `<button class="primary" type="submit">应用步骤</button>`,
          actionButton('delete-step', '删除步骤', s.id),
          `</div></form>`,
        ].join('')
      : '<div class="empty-panel">将模块或零件组织成装配顺序</div>')
  );
}

export function productionPanel(
  p: Project,
  stockId: string | null,
  selectionCount: number,
  formats: string[],
) {
  const m = getStockManufacturing(p, stockId);
  return [
    `<h3>生产板材</h3>`,
    stockManagerHTML(p, stockId, selectionCount),
    `<h4>当前板材的制造参数</h4>`,
    `<form data-form="production" data-stock-id="${esc(stockId ?? '')}">`,
    `<div class="form-grid">`,
    select('工艺', 'process', m.process, [
      ['die-cut', '印刷裱板 + 模切'],
      ['laser', '印刷板材 / 木板 + 激光'],
    ]),
    field('板材名称', 'materialName', m.materialName, 'text'),
    field('实测板厚 mm', 'materialThickness', m.materialThickness),
    field('配合间隙 mm', 'fitClearance', m.fitClearance),
    field('板材宽 mm', 'sheetWidth', m.sheetWidth),
    field('板材高 mm', 'sheetHeight', m.sheetHeight),
    field('安全边距 mm', 'margin', m.margin),
    field('零件间距 mm', 'spacing', m.spacing),
    field('印刷出血 mm', 'bleed', m.bleed),
    field('激光刀缝 mm', 'kerf', m.kerf),
    field('最小特征 mm', 'minFeature', m.minFeature),
    field('最小桥宽 mm', 'minBridge', m.minBridge),
    field('印刷 DPI', 'printDpi', m.printDpi),
    field('旁注编号字号 mm', 'labelFontSizeMm', m.labelFontSizeMm ?? 2.5),
    select('双面翻转', 'duplexFlip', m.duplexFlip, [
      ['long-edge', '长边翻转'],
      ['short-edge', '短边翻转'],
    ]),
    `</div>`,
    `<div class="checkbox-row">`,
    `<label>`,
    `<input name="registrationMarks" type="checkbox" ${m.registrationMarks ? 'checked' : ''}>套准标记</label>`,
    `<label>`,
    `<input name="allowRotation" type="checkbox" ${m.allowRotation ? 'checked' : ''}>允许旋转拼板</label>`,
    `<label>`,
    `<input name="partLabels" type="checkbox" ${m.partLabels !== false ? 'checked' : ''}>印刷旁注编号</label></div><p class="inline-note">编号印在零件旁的留白处，与说明书一致。正反面均标注，不覆盖图案；自动拼板会预留编号空间。</p>`,
    `<button class="primary" type="submit">应用板材参数并同步板厚</button></form>`,
    `<h4>工厂文件</h4>`,
    `<div class="form-actions">`,
    `<button data-action="pack">自动拼板</button>`,
    `<button data-action="layout-preview">查看拼板</button>`,
    `<button data-action="layout-edit">调整位置</button>`,
    `<button data-action="preflight">生产前检查</button>`,
    `<button data-action="calibration">试插条</button>`,
    `<button data-action="export-sheet">导出单板刀线…</button></div><p class="inline-note">`,
    `${p.layout ? `${p.layout.sheetCount} 张板材 / ${p.layout.placements.length} 个零件` : '尚未拼板'}`,
    `。按板材 ID 分目录输出正反 PDF；每板附 `,
    `${formats.map((v) => esc(v.toUpperCase())).join('/')}`,
    ` 刀线及正反 TIFF，另有 BOM，另附整套说明书。</p>`,
    `<button class="primary full" data-action="production-export">导出整套生产 ZIP</button>`,
    physicsSettingsHTML(p),
  ].join('');
}

export function projectPanel(p: Project) {
  return [
    `<h3>工程设置</h3>`,
    `<form data-form="project">`,
    `<div class="form-grid">`,
    field('工程名称', 'name', p.name, 'text'),
    field('默认板厚 mm', 'defaultThickness', p.settings.defaultThickness),
    field('默认间隙 mm', 'clearance', p.settings.clearance),
    field('网格步长 mm', 'gridSize', p.settings.gridSize),
    field('背景颜色', 'background', p.settings.background, 'color'),
    `</div><div data-tutorial-settings></div>`,
    `<div class="form-actions">`,
    `<button class="primary" type="submit">应用设置</button>`,
    actionButton('validate', '校验工程'),
    `</div></form><p class="inline-note">工程 ID `,
    esc(p.id),
    `<br>版本 ${p.revision}<br>${p.parts.length} 零件 / ${p.modules.length} 模块 / ${p.steps.length} 步骤`,
    `<br>默认参数仅影响随后创建的零件。</p>`,
    `<div class="form-actions">`,
    `<button data-action="save">保存工程包</button>`,
    `<button data-action="save-json">导出 JSON</button></div>`,
  ].join('');
}
