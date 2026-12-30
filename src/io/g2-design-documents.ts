import type { Part, Project } from '../core/types';
import type { G2DemoDocumentation } from './g2-demo';
import { partBounds } from '../core/geometry';
import { getBoardStock, getPartManufacturing, getPartStockId } from '../manufacturing/stocks';

const escape = (value: unknown) =>
  String(value).replace(
    /[&<>"']/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  );
const number = (value: number) => Number(value.toFixed(3));
function boardImage(part: Part, point?: number[]): string {
  const bounds = partBounds(part);
  const padding = Math.max(bounds.width, bounds.height) * 0.08 + 1;
  const path = [part.outline, ...part.holes]
    .map((ring) => 'M' + ring.map(([x, y]) => `${number(x)},${number(-y)}`).join('L') + 'Z')
    .join(' ');
  return `<svg role="img" aria-label="${escape(part.code)}真实轮廓" viewBox="${bounds.x - padding} ${-bounds.maxY - padding} ${bounds.width + 2 * padding} ${bounds.height + 2 * padding}"><path fill="#ddbf86" stroke="#6e5634" stroke-width=".35" fill-rule="evenodd" d="${path}"/>${point ? `<circle cx="${point[0]}" cy="${-point[1]}" r="${Math.max(0.8, padding * 0.35)}" fill="#cf391d"/>` : ''}</svg>`;
}

/** A standalone offline document. The marked points are declared glue anchors,
 * not inferred adhesive coverage or a physical acceptance certificate. */
export type BoardMechanismDocumentation = Pick<
  G2DemoDocumentation,
  'projectId' | 'sourceRevision' | 'partCount' | 'softwareScope' | 'operatingConditions' | 'calibration'
> & {
  glueFaces: (G2DemoDocumentation['glueFaces'][number] & {
    name?: string;
    notes?: string;
    clearanceMm?: number;
  })[];
};
export function boardMechanismDocumentationHTML(
  project: Project,
  document: BoardMechanismDocumentation,
): string {
  if (project.id !== document.projectId || project.revision !== document.sourceRevision) {
    throw new Error('资料必须对应同一实际工程版本，请重新生成');
  }
  const byId = new Map(project.parts.map((part) => [part.id, part]));
  const list = (entries: string[]) =>
    `<ul>${entries.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escape(project.name)} - 设计与装配资料</title><style>
    *{box-sizing:border-box}body{font:14px/1.65 "Microsoft YaHei",Arial,sans-serif;color:#26302c;background:#f2f1ec;margin:0}main{max-width:1000px;margin:32px auto;background:white;padding:38px 44px}h1{font-size:28px;margin:0 0 10px}h2{font-size:19px;margin:28px 0 10px}.stamp{background:#fff1d7;border-left:4px solid #b47a22;padding:12px 16px}.meta{color:#65736a;font-size:12px;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;font-size:12px}th,td{padding:8px;text-align:left;vertical-align:top;border-bottom:1px solid #dce1dc}th{background:#edf2ed}svg{width:88px;height:76px;display:block}.glue{display:grid;grid-template-columns:1fr 1fr;gap:18px}.glue article{border:1px solid #d5ded6;border-radius:6px;padding:10px;break-inside:avoid}.pair{display:flex;gap:18px;align-items:center}.pair small{display:block}code{font-size:11px;overflow-wrap:anywhere}.step{color:#4c6151} @media print{body{background:white}main{margin:0;padding:12mm;max-width:none}h2{break-after:avoid}.stamp{print-color-adjust:exact}.glue{gap:10px}thead{display:table-header-group}}
    </style></head><body><main><h1>${escape(project.name)}</h1><p class="meta">实际工程 ${escape(project.id)} · 版本 ${project.revision} · ${document.partCount} 片 · 单位 mm</p><div class="stamp"><strong>设计与软件装配资料 · 实物尚未测试</strong><br>${escape(document.softwareScope)}</div>
    <h2>运转条件</h2>${list(document.operatingConditions)}<h2>同板试切与实物标定</h2>${list(document.calibration)}
    <h2>实际板件与板材清单</h2><table><thead><tr><th>编号 / 名称</th><th>真实轮廓</th><th>尺寸 / 厚度</th><th>板材 / 加工</th></tr></thead><tbody>${project.parts
      .map((part) => {
        const bounds = partBounds(part);
        const stockId = getPartStockId(part);
        const settings = getPartManufacturing(project, part);
        const stockName = stockId === null ? '默认板材' : getBoardStock(project, stockId).name;
        return `<tr><td>${escape(part.code)}<br>${escape(part.name)}<br><code>${escape(part.id)}</code></td><td>${boardImage(part)}</td><td>${number(bounds.width)} × ${number(bounds.height)} × ${part.thickness}<br>${part.holes.length} 个实际孔槽</td><td>${escape(stockName)}<br><code>${escape(stockId ?? '默认板材（stockId=null）')}</code><br>${escape(settings.materialName)} · 名义厚度 ${number(settings.materialThickness)} mm<br>${settings.process === 'laser' ? `激光 · 刀缝 ${number(settings.kerf)} mm` : '模切 · 不施加激光刀缝补偿'}</td></tr>`;
      })
      .join('')}</tbody></table>
    <h2>逐片装配次序</h2><table><thead><tr><th>顺序 / 板件</th><th>装入方向</th><th>实际安装说明</th></tr></thead><tbody>${project.steps.map((step, index) => `<tr><td>${index + 1} · ${step.partIds.map((id) => escape(byId.get(id)!.code)).join('、')}</td><td>[${step.direction.map(number).join(', ')}]</td><td>${escape(step.notes)}</td></tr>`).join('')}</tbody></table><p class="step">动画会自动延长装入距离，连续材料检查覆盖从模型外部到最终位置的整个直线段；未定义的旋转或弯折路径没有据此通过。</p>
    <h2>真实胶接位置核对</h2><p>红点对应各板件局部声明锚点。局部坐标的第三值标明板面或板边位置；它不是胶水覆盖面积。请在实际接触区域涂胶并固定，运动孔、导轨接触面和齿面保持无胶。</p><div class="glue">${document.glueFaces.map((glue, index) => `<article><strong>${index + 1} · ${escape(glue.codeA)} ↔ ${escape(glue.codeB)}</strong><div class="pair"><div>${boardImage(byId.get(glue.partA)!, glue.faceA)}<small>A [${glue.faceA.map(number).join(', ')}]</small></div><div>${boardImage(byId.get(glue.partB)!, glue.faceB)}<small>B [${glue.faceB.map(number).join(', ')}]</small></div></div><code>${escape(glue.jointId)}</code>${glue.name ? `<p>${escape(glue.name)}</p>` : ''}${glue.notes ? `<p>${escape(glue.notes)}</p>` : ''}${glue.clearanceMm !== undefined ? `<small>声明连接间隙 ${number(glue.clearanceMm)} mm；不代表胶层厚度或强度。</small>` : ''}</article>`).join('')}</div>
    <h2>实物记录栏</h2><p>实测板厚：______　激光刀缝：______　木料 / 胶水批次：______</p><p>正反工作域试摇、机架落地与抗倾覆、输入力矩、摩擦及耐久记录：________________________________</p></main></body></html>`;
}
export const g2DemoDocumentationHTML = boardMechanismDocumentationHTML;
