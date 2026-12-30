import fs from 'node:fs';
const path = 'src/main.ts';
let s = fs.readFileSync(path, 'utf8');
s = s.replace('if(value){menus.closeAll();pendingAskCancel?.();}', 'if(value)menus.closeAll();');
const marker = 'async function closeProject(projectId:string)';
s = s.replace(
  marker,
  "function propertyDraft(){return document.querySelector<HTMLFormElement>('#properties form[data-form][data-dirty=true]');}\nfunction operationBusy(){return ioBusy||!!document.querySelector('[data-texture-busy=true]')||document.documentElement.classList.contains('ai-busy');}\n" +
    marker,
);
s = s.replace(
  "if(closePending||ioBusy){toast('请先完成当前操作');return;}const target=engine.getProject(projectId);if(!engine.isDirty(projectId))",
  "if(closePending||operationBusy()){toast('请先完成当前操作');return;}const draft=project()?.id===projectId?propertyDraft():null;const target=engine.getProject(projectId);if(!engine.isDirty(projectId)&&!draft)",
);
s = s.replace("await confirmSave({title:'关闭工程'", "const confirmed=await confirmSave({title:'关闭工程'");
s = s.replace(
  "progress('正在保存 '+target.name+'…');if(!await saveUI(projectId))",
  "progress('正在保存 '+target.name+'…');if(draft)await submitProperties(draft);if(!await saveUI(projectId))",
);
s = s.replace(
  "discard:async()=>{await execute('kap_project_close',{projectId});}});}",
  "discard:async()=>{await execute('kap_project_close',{projectId});}});if(confirmed)pendingAskCancel?.();}",
);
s = s.replace(
  "if(name==='save'||name==='save-as'){if(await saveUI",
  "if(name==='save'||name==='save-as'){const draft=propertyDraft();if(draft)await submitProperties(draft);if(await saveUI",
);
s = s.replace(
  "if(name==='save-json'){await run",
  "if(name==='save-json'){const draft=propertyDraft();if(draft)await submitProperties(draft);await run",
);
const keyStart = s.indexOf("document.addEventListener('keydown',e=>{");
const keyEnd = s.indexOf('\nsetInterval(', keyStart);
if (keyStart < 0 || keyEnd < 0) {
  throw new Error('Keyboard block missing');
}
s =
  s.slice(0, keyStart) +
  `document.addEventListener('keydown',e=>{const target=e.target as Element,ctrl=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();const fileActions:Record<string,string>={s:e.shiftKey?'save-as':'save',o:'open',n:'new',w:'close-project'};if(ctrl&&fileActions[key]){e.preventDefault();if(closePending||target.closest('dialog[open]'))return;void action(fileActions[key]).catch(err=>toast(err.message));return;}if(closePending||target.closest('input,textarea,select,dialog[open]'))return;let a='';if(ctrl&&key==='d')a='duplicate';else if(ctrl&&key==='z')a=e.shiftKey?'redo':'undo';else if(ctrl&&key==='a')a='select-all';else if(e.key==='Delete')a='delete';else if(key==='f')a='fit';else if(e.code==='Space')a='play';if(a){e.preventDefault();void action(a).catch(err=>toast(err.message));}const tools:Record<string,string>={q:'select',w:'translate',e:'rotate',r:'scale'};if(!ctrl&&tools[key])void run('kap_view_set',{changes:{tool:tools[key]}});});\ndocument.addEventListener('input',event=>{const form=(event.target as HTMLElement).closest<HTMLFormElement>('#properties form[data-form]');if(form)form.dataset.dirty='true';});\ndocument.querySelector('#project-tabs')!.addEventListener('auxclick',event=>{if((event as MouseEvent).button!==1)return;const tab=(event.target as HTMLElement).closest<HTMLElement>('[data-project]');if(tab){event.preventDefault();void closeProject(tab.dataset.project!).catch(error=>toast(error.message));}});` +
  s.slice(keyEnd);
const closeStart = s.indexOf("window.addEventListener('kap-host-close-request'");
const closeEnd = s.indexOf("\ndocument.querySelector<HTMLElement>('.window-drag')", closeStart);
s =
  s.slice(0, closeStart) +
  `window.addEventListener('kap-host-close-request',async()=>{await window.kapHostCloseHandled?.();if(closePending||operationBusy()){toast('请等待当前操作完成后退出');return;}const dirty=state.projects.filter(p=>engine.isDirty(p.id)),draft=propertyDraft(),hasWindowDraft=!!pendingAskCancel;const approve=async()=>{pendingAskCancel?.();await flushRecovery();await window.kapHostCloseApproved?.();};if(!dirty.length&&!draft&&!hasWindowDraft){await approve();return;}await confirmSave({title:'退出编辑器',message:hasWindowDraft?'编辑窗口还有未完成的输入。请继续编辑并确认，或不保存文件并退出；已有工程恢复数据会保留。':dirty.length+' 个工程尚未保存到文件。保存全部会同时应用当前属性输入；不保存文件仍会保留已应用的自动恢复工作区。',saveLabel:'保存全部并退出',discardLabel:'不保存文件并退出',saveEnabled:!hasWindowDraft,onPending:setClosePending,save:async progress=>{if(draft)await submitProperties(draft);for(const p of state.projects.filter(p=>engine.isDirty(p.id))){progress('正在保存 '+p.name+'…');if(!await saveUI(p.id))return false;}if(state.projects.some(p=>engine.isDirty(p.id)))throw new Error('仍有未保存的工程，请继续编辑后再保存');await approve();return true;},discard:approve});});` +
  s.slice(closeEnd);
fs.writeFileSync(path, s);
fs.appendFileSync(
  'src/editor/style.css',
  '\ndialog.save-confirmation.floating-dialog{width:540px}.close-pending #form-dialog,.close-pending #output-dialog{pointer-events:none}#properties form[data-dirty=true] button[type=submit]{border-color:#d8a64b;background:#715023}\n',
);
