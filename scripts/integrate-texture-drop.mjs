import fs from 'node:fs';
const path = 'src/main.ts';
let s = fs.readFileSync(path, 'utf8');
s = s.replace(
  "import {mountTexturePanel} from './editor/texture-panel';",
  "import {mountTexturePanel,applyTextureFileToPart} from './editor/texture-panel';",
);
const inputStart = s.indexOf("($('file-input') as HTMLInputElement).onchange=");
const inputEnd = s.indexOf("\ndocument.addEventListener('dragover'", inputStart);
if (inputStart < 0 || inputEnd < 0) {
  throw new Error('File input missing');
}
s =
  s.slice(0, inputStart) +
  `async function applyPaperImage(file:File,side:'front'|'back'='front'){const p=project(),part=selected();if(!p||!part)throw new Error('请先选择一张纸片');await applyTextureFileToPart(p.id,part.id,file,side,(name,args)=>run(name,args));setTab('texture');toast('图片已应用到 '+part.code+' '+(side==='front'?'正面':'背面'));}\n($('file-input') as HTMLInputElement).onchange=async e=>{const input=e.target as HTMLInputElement,files=[...(input.files||[])];if(input.dataset.kind==='import-image'&&selected()&&files.length===1){try{await applyPaperImage(files[0]);}catch(error:any){toast(error.message);}return;}for(const file of files){try{await service.openFile(file);if(file.type.startsWith('image/')){leftTab='assets';renderLeft();toast('图片已加入印刷资源');}else viewport.fit();}catch(error:any){toast(error.message);}}};` +
  s.slice(inputEnd);
const dropStart = s.indexOf("document.addEventListener('drop',e=>{");
const dropEnd = s.indexOf("\ndocument.addEventListener('keydown'", dropStart);
if (dropStart < 0 || dropEnd < 0) {
  throw new Error('Drop missing');
}
s =
  s.slice(0, dropStart) +
  `document.addEventListener('drop',e=>{if(!e.dataTransfer?.files.length)return;e.preventDefault();const files=[...e.dataTransfer.files],onCanvas=(e.target as Element).closest('.canvas-pair');if(onCanvas&&selected()&&files.every(file=>file.type.startsWith('image/')||/\\.(png|jpe?g|webp)$/i.test(file.name))){if(files.length!==1){toast('每次给纸片拖入一张图片，多张图片请导入资源栏');return;}const side=document.querySelector<HTMLElement>('[data-texture-panel]')?.dataset.textureSide==='back'?'back':'front';void applyPaperImage(files[0],side).catch(error=>toast(error.message));return;}for(const file of files)void service.openFile(file).then(()=>{if(file.type.startsWith('image/')){leftTab='assets';renderLeft();}else viewport.fit();}).catch(err=>toast(err.message));});` +
  s.slice(dropEnd);
fs.writeFileSync(path, s);
fs.appendFileSync(
  'src/editor/style.css',
  '\ndialog header>b{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}dialog header>button{flex-shrink:0}\n',
);
