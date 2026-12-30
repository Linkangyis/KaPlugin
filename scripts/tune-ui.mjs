import fs from 'node:fs';
const path = 'src/main.ts';
let s = fs.readFileSync(path, 'utf8');
function edit(from, to) {
  if (!s.includes(from)) {
    throw new Error('Missing source fragment: ' + from.slice(0, 60));
  }
  s = s.replace(from, to);
}
edit(
  '<button data-action="layout-preview">查看拼板</button>',
  '<button data-action="layout-preview">查看拼板</button><button data-action="layout-edit">调整位置</button>',
);
edit(
  '<button type="button" data-action="import-image">导入图片</button></div></form>',
  '<button type="button" data-action="import-image">导入图片</button><button type="button" data-action="delete-material" data-id="${m.id}">删除材质</button></div></form>',
);
edit(
  "if(name==='assign-material'){await run('kap_material_assign',{materialId:id,partIds:state.selection});return;}",
  `if(name==='assign-material'){await run('kap_material_assign',{materialId:id,partIds:state.selection});return;}
  if(name==='delete-material'){await run('kap_material_delete',{materialId:id});inspectedMaterial='';propsKey='';render(state);return;}
  if(name==='asset-preview'){const a=p.assets.find(a=>a.id===id);if(a)showOutput(a.name,'<img class="asset-preview-image" src="'+esc(a.dataUrl)+'" alt="'+esc(a.name)+'"><div class="form-actions"><button data-action="apply-image" data-id="'+a.id+'">创建印刷材质并赋予所选</button><button data-action="delete-asset" data-id="'+a.id+'">删除资源</button></div>');return;}
  if(name==='apply-image'){const a=p.assets.find(a=>a.id===id);if(!a)return;const r=await run('kap_material_create',{name:a.name,type:'image',textureAssetId:a.id});if(state.selection.length)await run('kap_material_assign',{materialId:r.id,partIds:state.selection});inspectedMaterial=r.id;($('output-dialog') as HTMLDialogElement).close();setTab('material');return;}
  if(name==='delete-asset'){await run('kap_asset_delete',{assetId:id});($('output-dialog') as HTMLDialogElement).close();return;}`,
);
edit(
  "if(name==='production-export'){if(!p.layout)await run('kap_layout_pack');await run('kap_export_production');toast('整套生产资料已导出');return;}",
  `if(name==='production-export'){if(!p.layout)await run('kap_layout_pack');else if(p.layout.sourceRevision!==p.revision)await run('kap_layout_set',{placements:p.layout.placements,sheetCount:p.layout.sheetCount});await run('kap_export_production');toast('整套生产资料已导出');return;}
  if(name==='layout-edit'){if(!p.layout){toast('请先生成拼板');return;}const current=p.layout.placements.find(pl=>pl.partId===part?.id)||p.layout.placements[0];const f=await ask('调整生产拼板位置','<div class="form-grid">'+select('零件','partId',current.partId,p.parts.map(x=>[x.id,x.code+' '+x.name]))+field('板号（从1开始）','sheet',current.sheet+1)+field('X / mm','x',current.x)+field('Y / mm','y',current.y)+select('旋转','rotation',String(current.rotation),[['0','0°'],['90','90°']])+'</div><p class="inline-note">坐标为零件名义包围盒左上角，软件检查出血与板材边界。</p>');if(f){const placements=p.layout.placements.map(pl=>pl.partId===f.partId?{...pl,sheet:+f.sheet-1,x:+f.x,y:+f.y,rotation:+f.rotation}:pl);await run('kap_layout_set',{placements,sheetCount:Math.max(...placements.map(pl=>pl.sheet))+1});await action('layout-preview');}return;}`,
);
edit(
  "const step=target.closest<HTMLElement>('[data-step]');",
  "const asset=target.closest<HTMLElement>('[data-asset]');if(asset){void action('asset-preview',asset.dataset.asset).catch(e=>toast(e.message));return;}const step=target.closest<HTMLElement>('[data-step]');",
);
edit(
  "if(!engine.state.projects.length)await engine.execute('kap_project_create',{name:'未命名玩具'});",
  "if(!engine.state.projects.length){const created=await engine.execute('kap_project_create',{name:'未命名玩具'});await engine.execute('kap_view_set',{projectId:created.id,changes:{mode:'3d',labels:false}});}",
);
// Reject handling is centralized for direct native control events; user sees every failure.
edit(
  'void initialize();',
  "window.addEventListener('unhandledrejection',event=>{event.preventDefault();toast(event.reason?.message||String(event.reason));});\nvoid initialize();",
);
fs.writeFileSync(path, s);
fs.appendFileSync(
  'src/editor/style.css',
  '\n.asset-preview-image{display:block;max-width:100%;max-height:65vh;margin:auto;background:repeating-conic-gradient(#aaa 0% 25%,#777 0% 50%) 0/20px 20px;object-fit:contain}\n',
);
