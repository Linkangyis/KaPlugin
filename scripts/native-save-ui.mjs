import fs from 'node:fs';
const file = 'src/main.ts';
let s = fs.readFileSync(file, 'utf8');
s = s.replace(
  "import {initializeHost,nativeHost,DesktopBridge} from './bridge/desktop';",
  "import {initializeHost,nativeHost,DesktopBridge,chooseNativeSave} from './bridge/desktop';\nimport {safeName} from './io/project';",
);
s = s.replace(
  "['save','保存工程包','Ctrl+S'],",
  "['save','保存工程包','Ctrl+S'],['save-as','另存为工程包…',''],",
);
const marker = 'async function closeProject(projectId:string)';
const helper = `const savedPaths=new Map<string,string>(JSON.parse(localStorage.getItem('kap-editor-file-paths')||'[]'));\nasync function saveUI(projectId:string,saveAs=false){const p=engine.getProject(projectId);let outputPath=savedPaths.get(projectId);if(nativeHost()&&window.kapHostChooseSave&&(saveAs||!outputPath)){const chosen=await chooseNativeSave(safeName(p.name)+'.kaproj');if(!chosen)return false;outputPath=chosen;}const result=await execute('kap_project_save',{projectId,format:'kaproj',...(outputPath?{outputPath,overwrite:true}:{})});if(result.path){savedPaths.set(projectId,result.path);localStorage.setItem('kap-editor-file-paths',JSON.stringify([...savedPaths]));}return true;}\n`;
if (!s.includes(marker)) {
  throw new Error('closeProject marker missing');
}
s = s.replace(marker, helper + marker);
s = s.replace(
  "if(f.mode==='save')await execute('kap_project_save',{projectId,format:'kaproj'});",
  "if(f.mode==='save'&&!await saveUI(projectId))return;",
);
s = s.replace(
  "if(name==='save'||name==='save-json'){await run('kap_project_save',{format:name==='save'?'kaproj':'json'});toast('工程已保存');return;}",
  "if(name==='save'||name==='save-as'){if(await saveUI(p.id,name==='save-as'))toast('工程已保存');return;}if(name==='save-json'){await run('kap_project_save',{format:'json'});toast('JSON 工程已导出');return;}",
);
s = s.replace(
  "for(const p of dirty)await execute('kap_project_save',{projectId:p.id,format:'kaproj'});",
  'for(const p of dirty)if(!await saveUI(p.id))return;',
);
s = s.replace(
  '右键拖动旋转 · 滚轮缩放 · Shift 多选 · F 聚焦',
  '左键拖动旋转 · 右键平移 · 滚轮缩放 · Shift 多选 · F 聚焦',
);
fs.writeFileSync(file, s);
