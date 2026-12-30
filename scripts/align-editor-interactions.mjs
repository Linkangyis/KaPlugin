import fs from 'node:fs';
const path = 'src/main.ts';
let s = fs.readFileSync(path, 'utf8');
s = s.replace(
  "import './editor/style.css';",
  "import './editor/style.css';\nimport {confirmSave} from './editor/save-confirmation';",
);
s = s.replace(
  'restoreReady=false;let recoveryQueue',
  'restoreReady=false,closePending=false;let pendingAskCancel:(()=>void)|null=null;let recoveryQueue',
);
s = s.replace(
  '<label><input type="checkbox" id="snap-toggle" checked> 吸附</label><select id="space-select"><option value="world">世界坐标</option><option value="local">局部坐标</option></select>',
  '<label class="option-check"><input type="checkbox" id="auto-select" checked> 自动选择</label><label class="option-check"><input type="checkbox" id="show-transform" checked> 显示变换控件</label><span class="options-label">坐标</span><button class="option-chip" data-space="world">世界</button><button class="option-chip" data-space="local">局部</button><label class="option-check snap-option"><input type="checkbox" id="snap-toggle" checked> 吸附</label>',
);
s = s.replace(
  "($('space-select') as HTMLSelectElement).value=state.view.space;",
  "document.querySelectorAll('[data-space]').forEach(b=>{b.classList.toggle('active',(b as HTMLElement).dataset.space===state.view.space);b.setAttribute('aria-pressed',String((b as HTMLElement).dataset.space===state.view.space));});($('auto-select') as HTMLInputElement).checked=state.view.autoSelect!==false;($('show-transform') as HTMLInputElement).checked=state.view.showTransform!==false;",
);
s = s.replace(
  "$('space-select').onchange=e=>{void run('kap_view_set',{changes:{space:(e.target as HTMLSelectElement).value}});};",
  "$('auto-select').onchange=e=>{void run('kap_view_set',{changes:{autoSelect:(e.target as HTMLInputElement).checked}});};$('show-transform').onchange=e=>{void run('kap_view_set',{changes:{showTransform:(e.target as HTMLInputElement).checked}});};",
);
s = s.replace(
  "const left=target.closest<HTMLElement>('[data-left]');",
  "const coordinate=target.closest<HTMLElement>('[data-space]');if(coordinate){void run('kap_view_set',{changes:{space:coordinate.dataset.space}});return;}const left=target.closest<HTMLElement>('[data-left]');",
);
s = s.replace(
  "if(name.startsWith('view-'))",
  "if(name==='space-world'||name==='space-local'){await run('kap_view_set',{changes:{space:name.slice(6)}});return;}if(name==='show-transform'){await run('kap_view_set',{changes:{showTransform:state.view.showTransform===false}});return;}if(name.startsWith('view-'))",
);
const askStart = s.indexOf('async function ask(');
const askEnd = s.indexOf('\nfunction showOutput', askStart);
if (askStart < 0 || askEnd < 0) {
  throw new Error('ask missing');
}
s =
  s.slice(0, askStart) +
  `async function ask(title:string,html:string):Promise<Record<string,any>|null>{if(closePending)return null;pendingAskCancel?.();const dialog=$('form-dialog') as HTMLDialogElement;$('dialog-title').textContent=title;$('dialog-fields').innerHTML=html;showFloatingDialog(dialog);return new Promise(resolve=>{let settled=false;const done=(value:any)=>{if(settled)return;settled=true;pendingAskCancel=null;dialog.close();resolve(value);};pendingAskCancel=()=>done(null);$('dialog-form').onsubmit=e=>{e.preventDefault();done(read($('dialog-form') as HTMLFormElement));};$('dialog-cancel').onclick=$('dialog-x').onclick=()=>done(null);dialog.oncancel=event=>{event.preventDefault();done(null);};});}` +
  s.slice(askEnd);
const closeStart = s.indexOf('async function closeProject(projectId:string)');
const closeEnd = s.indexOf('\nasync function action', closeStart);
if (closeStart < 0 || closeEnd < 0) {
  throw new Error('close missing');
}
s =
  s.slice(0, closeStart) +
  `function setClosePending(value:boolean){closePending=value;document.documentElement.classList.toggle('close-pending',value);if(value){menus.closeAll();pendingAskCancel?.();}}\nasync function closeProject(projectId:string){if(closePending||ioBusy){toast('请先完成当前操作');return;}const target=engine.getProject(projectId);if(!engine.isDirty(projectId)){await execute('kap_project_close',{projectId});return;}await confirmSave({title:'关闭工程',message:'“'+target.name+'”的修改尚未保存到工程文件。关闭后会从恢复工作区移除此工程。',saveLabel:'保存并关闭',discardLabel:'不保存并关闭',onPending:setClosePending,save:async progress=>{progress('正在保存 '+target.name+'…');if(!await saveUI(projectId))return false;if(engine.isDirty(projectId))throw new Error('保存期间工程有新的修改');await execute('kap_project_close',{projectId});return true;},discard:async()=>{await execute('kap_project_close',{projectId});}});}` +
  s.slice(closeEnd);
const nativeStart = s.indexOf("window.addEventListener('kap-host-close-request'");
const nativeEnd = s.indexOf("\ndocument.querySelector<HTMLElement>('.window-drag')", nativeStart);
if (nativeStart < 0 || nativeEnd < 0) {
  throw new Error('nativeclose missing');
}
s =
  s.slice(0, nativeStart) +
  `window.addEventListener('kap-host-close-request',async()=>{await window.kapHostCloseHandled?.();if(closePending||ioBusy||document.documentElement.classList.contains('ai-busy')){toast('请等待当前操作完成后退出');return;}const dirty=state.projects.filter(p=>engine.isDirty(p.id));const approve=async()=>{await flushRecovery();await window.kapHostCloseApproved?.();};if(!dirty.length){await approve();return;}await confirmSave({title:'退出编辑器',message:dirty.length+' 个工程尚未保存到文件。保存全部会保存各个工程；不保存文件仍会保留自动恢复的工作区。',saveLabel:'保存全部并退出',discardLabel:'不保存文件并退出',onPending:setClosePending,save:async progress=>{for(const p of dirty){progress('正在保存 '+p.name+'…');if(!await saveUI(p.id))return false;}if(state.projects.some(p=>engine.isDirty(p.id)))throw new Error('仍有未保存的工程，请继续编辑后再保存');await approve();return true;},discard:approve});});` +
  s.slice(nativeEnd);
s = s.replace(
  'const task=serial.then(async()=>{try{',
  "const task=serial.then(async()=>{if(source==='mcp'&&closePending)throw Object.assign(new Error('正在确认关闭，请先完成窗口中的操作'),{code:'EDITOR_BUSY'});try{",
);
fs.writeFileSync(path, s);
fs.appendFileSync(
  'src/editor/style.css',
  `\n.options-bar .options-label{font-size:10px;color:#919191;margin-left:5px;margin-right:3px}.options-bar .option-chip{border:1px solid transparent;background:none;border-radius:2px;padding:3px 7px;font-size:10px;color:#c4c4c4}.options-bar .option-chip.active{background:#284453;border-color:#4d8cab;color:#e2f4ff}.options-bar .option-check{display:inline-flex;align-items:center;gap:3px;font-size:11px;white-space:nowrap}.options-bar .snap-option{margin-left:5px}.save-confirmation{width:540px;max-width:calc(100vw - 24px)}.save-confirmation header{padding:10px 14px}.save-confirmation header b{font-size:13px;font-weight:600}.save-confirmation header button{display:grid;place-items:center;width:22px;height:22px;padding:0}.save-confirmation header svg{width:10px;height:10px}.save-confirmation-body{padding:16px}.save-confirmation-body p{margin:0 0 14px;color:#a4a4a4;font-size:12px;line-height:1.6;white-space:pre-line}.save-confirmation-actions{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}.save-confirmation-actions button{font-size:11px;padding:6px 10px}.close-pending .workspace,.close-pending .options-bar,.close-pending .timeline,.close-pending .document-tabs,.close-pending .document-bar>button{pointer-events:none}.close-pending .menu-bar .kap-menu-entry{pointer-events:none}\n`,
);
