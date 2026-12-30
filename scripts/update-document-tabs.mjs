import fs from 'node:fs';
const path = 'src/main.ts';
let s = fs.readFileSync(path, 'utf8');
const start = "$('project-tabs').innerHTML=state.projects.map(item=>";
const i = s.indexOf(start);
const end = s.indexOf(";$('active-title')", i);
if (i < 0 || end < 0) {
  throw new Error('Tab renderer not found');
}
s =
  s.slice(0, i) +
  `$('project-tabs').innerHTML=state.projects.map(item=>\`<div class="document-tab \${p?.id===item.id?'active':''}"><button class="document-tab-select" data-project="\${item.id}" title="\${esc(item.name)}.kaproj\${engine.isDirty(item.id)?' · 未保存':''}"><span class="document-file-icon" aria-hidden="true">◇</span><span class="document-tab-name">\${esc(item.name)}.kaproj\${engine.isDirty(item.id)?' *':''}</span></button><button class="document-tab-close" data-close-project="\${item.id}" aria-label="关闭 \${esc(item.name)}" title="关闭工程">×</button></div>\`).join('')+'<button class="document-tab-add" data-action="new" aria-label="新建工程" title="新建工程">＋</button>'` +
  s.slice(end);
const marker = 'async function action(name:string,id?:string){';
const helper = `async function closeProject(projectId:string){const target=engine.getProject(projectId);if(engine.isDirty(projectId)){const f=await ask('关闭未保存工程','<p>“'+esc(target.name)+'”尚未保存。</p>'+select('关闭方式','mode','save',[['save','保存后关闭'],['discard','放弃未保存修改']]));if(!f)return;if(f.mode==='save')await execute('kap_project_save',{projectId,format:'kaproj'});}await execute('kap_project_close',{projectId});}\n`;
s = s.replace(marker, helper + marker);
const closeStart = s.indexOf("  if(name==='close-project')");
const closeEnd = s.indexOf("\n  if(name==='select-all')", closeStart);
if (closeStart < 0 || closeEnd < 0) {
  throw new Error('Close action not found');
}
s =
  s.slice(0, closeStart) +
  "  if(name==='close-project'){await closeProject(p.id);return;}" +
  s.slice(closeEnd);
s = s.replace(
  "const projectButton=target.closest<HTMLElement>('[data-project]');",
  "const closeTab=target.closest<HTMLElement>('[data-close-project]');if(closeTab){void closeProject(closeTab.dataset.closeProject!).catch(e=>toast(e.message));return;}const projectButton=target.closest<HTMLElement>('[data-project]');",
);
fs.writeFileSync(path, s);
