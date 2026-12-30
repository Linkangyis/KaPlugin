import fs from 'node:fs';
const path = 'src/main.ts';
let s = fs.readFileSync(path, 'utf8');
s = s.replace(
  "import './editor/style.css';",
  "import './editor/style.css';\nimport {mountTexturePanel} from './editor/texture-panel';",
);
s = s.replace(
  "['joint','连接'],['material','材质']",
  "['joint','连接'],['texture','贴图'],['material','材质']",
);
s = s.replace(
  'let pendingAskCancel:(()=>void)|null=null;',
  'let pendingAskCancel:(()=>void)|null=null;let textureCleanup:(()=>void)|null=null;',
);
s = s.replace(
  'function renderProperties(){const p=project(),part=selected();',
  'function renderProperties(){textureCleanup?.();textureCleanup=null;const p=project(),part=selected();',
);
s = s.replace(
  "  if(rightTab==='material'){",
  "  if(rightTab==='texture'){html='<div id=\"texture-panel-host\"></div>'; }\n  if(rightTab==='material'){",
);
s = s.replace(
  "  $('properties').innerHTML=html;",
  "  $('properties').innerHTML=html;if(rightTab==='texture'){textureCleanup=mountTexturePanel($('texture-panel-host'),{project:p,part,execute:(name,args)=>run(name,args),showPreview:(title,html)=>showOutput(title,html,820)});}",
);
s = s.replace(
  '<button type="button" data-action="duplicate">复制</button>',
  '<button type="button" data-action="open-texture">编辑贴图</button><button type="button" data-action="duplicate">复制</button>',
);
s = s.replace(
  "  if(name==='fit'){",
  "  if(name==='open-texture'){setTab('texture');return;}\n  if(name==='fit'){",
);
s = s.replace(
  "target.closest('.kap-local-tools,.kap-texture-panel')",
  "target.closest('.kap-local-tools,.kap-texture-panel,.tp-panel')",
);
s = s.replace(
  "inspectedMaterial=r.id;($('output-dialog') as HTMLDialogElement).close();setTab('material');",
  "inspectedMaterial=r.id;($('output-dialog') as HTMLDialogElement).close();setTab('texture');",
);
fs.writeFileSync(path, s);
