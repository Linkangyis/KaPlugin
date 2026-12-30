import fs from 'node:fs';
const path = 'src/main.ts';
let s = fs.readFileSync(path, 'utf8');
s = s.replace('DesktopBridge,chooseNativeSave', 'DesktopBridge,chooseNativeSave,hostRequest');
s = s.replace(
  'let serial=Promise.resolve<any>(null),ioBusy=false;',
  'let serial=Promise.resolve<any>(null),ioBusy=false,restoreReady=false;let recoveryQueue=Promise.resolve();',
);
const persistStart = s.indexOf('  clearTimeout((window as any).persistTimer);');
const persistEnd = s.indexOf('\n}', persistStart);
if (persistStart < 0 || persistEnd < 0) {
  throw new Error('Persist section missing');
}
s =
  s.slice(0, persistStart) +
  "  if(restoreReady){clearTimeout((window as any).persistTimer);(window as any).persistTimer=setTimeout(()=>{void flushRecovery().catch(()=>{$('action-status').textContent='自动恢复保存失败，请手动保存工程';});},800);}" +
  s.slice(persistEnd);
s = s.replace(
  "const savedPaths=new Map<string,string>(JSON.parse(localStorage.getItem('kap-editor-file-paths')||'[]'));",
  `function readPaths(){try{return new Map<string,string>(JSON.parse(localStorage.getItem('kap-editor-file-paths')||'[]'));}catch{return new Map<string,string>();}}\nconst savedPaths=readPaths();\nfunction flushRecovery(){const workspace={...engine.state,playback:{...engine.state.playback,playing:false}},snapshot={version:1,workspace,filePaths:[...savedPaths]};const task=recoveryQueue.then(async()=>{try{localStorage.setItem('kap-editor-workspace-v1',JSON.stringify(workspace));localStorage.setItem('kap-editor-file-paths',JSON.stringify([...savedPaths]));}catch(e){if(!nativeHost())throw e;}if(nativeHost())await hostRequest('/__kap/recovery',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({snapshot})});});recoveryQueue=task.catch(()=>{});return task;}`,
);
const initStart = s.indexOf('async function initialize(){');
const initEnd = s.indexOf("\nwindow.addEventListener('kap-host-close-request'", initStart);
if (initStart < 0 || initEnd < 0) {
  throw new Error('Initialize missing');
}
const initialize = `async function initialize(){
 let host=null,recovered=false;
 try{host=await initializeHost();if(host){const recovery=await hostRequest('/__kap/recovery');if(recovery.snapshot?.workspace){engine.hydrate(recovery.snapshot.workspace);savedPaths.clear();for(const [id,path]of recovery.snapshot.filePaths||[])if(typeof id==='string'&&typeof path==='string')savedPaths.set(id,path);recovered=true;}}}catch(e:any){toast('自动恢复未载入：'+e.message);}
 if(!recovered)try{const stored=localStorage.getItem('kap-editor-workspace-v1');if(stored)engine.hydrate(JSON.parse(stored));}catch{toast('恢复数据无效，已创建空工程');}
 if(!engine.state.projects.length){const created=await engine.execute('kap_project_create',{name:'未命名玩具'});await engine.execute('kap_view_set',{projectId:created.id,changes:{mode:'3d',labels:false}});}
 restoreReady=true;render(engine.state);
 try{if(host){document.querySelector<HTMLElement>('.native-controls')!.hidden=false;document.documentElement.classList.add('desktop-host');const bridge=new DesktopBridge(execute,(text,busy)=>{$('connection-status').textContent=text;document.documentElement.classList.toggle('ai-busy',!!busy);});await bridge.start();await window.kapHostWindowCommand?.('ready');}}catch(e:any){toast(e.message);$('connection-status').textContent='本地工具 · 连接失败';}
 viewport.fit();
}`;
s = s.slice(0, initStart) + initialize + s.slice(initEnd);
s = s.replace(
  'await window.kapHostCloseApproved?.();',
  "try{await flushRecovery();}catch(e:any){toast('恢复保存失败：'+e.message);return;}await window.kapHostCloseApproved?.();",
);
fs.writeFileSync(path, s);
