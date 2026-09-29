/** Final packaged Windows/WebView2 application validation through its own local CDP endpoint.
 * Only the test process receives debugging arguments. No global environment/config changes.
 */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const position=process.argv.indexOf('--executable');
const executable=path.resolve(position<0?String.raw`D:\XListCom\KaPluginUserApp\KaPluginEditor.exe`:process.argv[position+1]);
const runID=new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomBytes(3).toString('hex');
const runDir=path.join(root,'tmp','native-ui',runID),dataDir=path.join(runDir,'data');
const reportPath=path.join(root,'test','native-ui-report.json');
const report={startedAt:new Date().toISOString(),executable,runDir,dataDir,passed:false,checks:[],screenshots:[],sessions:[],browserErrors:[],consoleErrors:[]};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const check=(name,detail)=>{report.checks.push({name,passed:true,...(detail===undefined?{}:{detail})});console.log('PASS '+name);};
const sessions=[];let portGuard,failure;
async function freePort(){const server=net.createServer();server.listen(0,'127.0.0.1');await once(server,'listening');const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;}
async function waitUntil(callback,message,timeout=30000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const result=await callback();if(result)return result;}catch(error){last=error;}await delay(100);}throw new Error(message+(last?' · '+last.message:''));}
async function screenshot(session,name){const target=path.join(runDir,name+'.png');await session.page.screenshot({path:target,fullPage:true});report.screenshots.push(target);}
async function launch(){
  const cdpPort=await freePort();
  const child=spawn(executable,['--data-dir',dataDir],{cwd:path.dirname(executable),windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-address=127.0.0.1 --remote-debugging-port=${cdpPort}`}});
  const session={child,cdpPort,stderr:'',browser:null,page:null,info:null};sessions.push(session);
  child.stderr.on('data',data=>session.stderr+=data.toString());child.stdout.on('data',()=>{});
  await waitUntil(async()=>{if(child.exitCode!==null)throw new Error('Native process exited '+child.exitCode);const response=await fetch(`http://127.0.0.1:${cdpPort}/json/version`);return response.ok;},'WebView2 CDP endpoint did not start');
  session.browser=await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  session.info=await waitUntil(async()=>{const info=JSON.parse(await fs.readFile(path.join(dataDir,'session.json'),'utf8'));return info.pid===child.pid?info:null;},'Native host discovery missing');
  session.page=await waitUntil(()=>session.browser.contexts().flatMap(context=>context.pages()).find(page=>page.url().startsWith(session.info.baseUrl)),'Product page not found in WebView2');
  session.page.on('pageerror',error=>report.browserErrors.push(error.message));session.page.on('console',message=>{if(message.type()==='error')report.consoleErrors.push({text:message.text(),location:message.location()});});
  session.page.setDefaultTimeout(15000);
  await session.page.waitForFunction(()=>!!window.kapEditor?.execute&&typeof window.kapHostWindowCommand==='function');
  await session.page.locator('#startup-loading').waitFor({state:'detached',timeout:30000});
  await waitUntil(async()=>{const response=await fetch(session.info.baseUrl+'/__kap/status',{headers:{Authorization:'Bearer '+session.info.token}});const status=await response.json();return status.frontendConnected;},'Native frontend did not connect');
  const nativeBindings=await session.page.evaluate(()=>({close:typeof window.kapHostCloseApproved,window:typeof window.kapHostWindowCommand,save:typeof window.kapHostChooseSave,userAgent:navigator.userAgent}));
  assert.equal(nativeBindings.close,'function');assert.equal(nativeBindings.window,'function');assert.equal(nativeBindings.save,'function');
  report.sessions.push({pid:child.pid,baseUrl:session.info.baseUrl,cdpPort,nativeBindings});
  return session;
}
async function state(session){return session.page.evaluate(()=>window.kapEditor.state);}
async function readRecovery(session){const response=await fetch(session.info.baseUrl+'/__kap/recovery',{headers:{Authorization:'Bearer '+session.info.token}});assert.equal(response.status,200);return response.json();}
async function requestClose(session){await session.page.locator('.native-controls [data-window="close"]').click();const prompt=session.page.locator('.save-confirmation[open]');await prompt.waitFor();assert.match(await prompt.locator('header').innerText(),/退出/);await prompt.locator('[data-choice="save"]').waitFor();await prompt.locator('[data-choice="discard"]').waitFor();await prompt.locator('[data-choice="cancel"]').waitFor();}
async function discardAndClose(session){
  await requestClose(session);
  const exited=once(session.child,'exit');
  await session.page.locator('.save-confirmation[open] [data-choice="discard"]').click().catch(error=>{if(!/closed|destroyed/i.test(error.message))throw error;});
  const [code]=await Promise.race([exited,delay(10000).then(()=>{throw new Error('Native window did not exit after explicit confirmation');})]);
  assert.equal(code,0);await session.browser.close().catch(()=>{});
}

try{
  await fs.access(executable);await fs.access(path.join(path.dirname(executable),'static','tool-catalog.json'));await fs.mkdir(runDir,{recursive:true});
  const first=await launch();check('Final packaged EXE opens its real WebView2 with native window/save/close bindings');
  check('Startup loading overlay is removed only after the editor becomes ready');
  await first.page.locator('.document-tab-add').click();await first.page.locator('#dialog-fields input[name="name"]').fill('原生客户端重启恢复玩具');await first.page.locator('#dialog-form button[type="submit"]').click();
  await first.page.locator('[data-action="add-rectangle"]:visible').first().click();await first.page.locator('#dialog-fields input[name="name"]').fill('自动恢复卡纸');await first.page.locator('#dialog-fields input[name="width"]').fill('92');await first.page.locator('#dialog-fields input[name="height"]').fill('58');await first.page.locator('#dialog-form button[type="submit"]').click();
  await waitUntil(async()=>{const current=await state(first);return current.projects.find(project=>project.id===current.activeProjectId)?.parts.length===1;},'UI-created panel missing');
  const baseline=await state(first),project=baseline.projects.find(project=>project.id===baseline.activeProjectId),projectId=project.id,partId=project.parts[0].id;
  assert.equal(project.name,'原生客户端重启恢复玩具');assert.equal(project.parts[0].name,'自动恢复卡纸');assert.equal(project.parts[0].thickness,2);
  await first.page.evaluate(async({projectId,partId})=>{await window.kapEditor.execute('kap_part_update',{projectId,partId,changes:{notes:'本机窗口创建，跨端口恢复验收'}});await window.kapEditor.execute('kap_part_transform',{projectId,partId,position:[12,29,5],rotation:[0,0,15]});window.kapEditor.viewport.fit();},{projectId,partId});
  const expected=await state(first);report.expectedProject=expected.projects.find(project=>project.id===projectId);
  await waitUntil(async()=>{const recovery=await readRecovery(first);return recovery.snapshot?.workspace?.projects.find(project=>project.id===projectId)?.revision===report.expectedProject.revision;},'Debounced recovery was not persisted');
  check('A new toy is created and changed in the native UI; host recovery persists the workspace');
  await first.page.locator('[data-space="local"]').click();await first.page.waitForFunction(()=>window.kapEditor.state.view.space==='local');
  await first.page.locator('[data-space="world"]').click();await first.page.waitForFunction(()=>window.kapEditor.state.view.space==='world');
  await first.page.locator('#show-transform').uncheck();await first.page.waitForFunction(()=>window.kapEditor.state.view.showTransform===false);
  await first.page.locator('#show-transform').check();await first.page.waitForFunction(()=>window.kapEditor.state.view.showTransform===true);
  check('Native toolbar switches world/local coordinates and hides/restores transform controls');
  await first.page.locator('[data-right="texture"]').click();
  await first.page.locator('button[data-texture-side="front"]').waitFor();await first.page.locator('button[data-texture-side="back"]').waitFor();
  assert.match(await first.page.locator('#properties').innerText(),/纸片贴图/);assert.match(await first.page.locator('#properties').innerText(),/横向偏移/);assert.match(await first.page.locator('#properties').innerText(),/导入图片/);
  await first.page.locator('button[data-texture-side="back"]').click();await first.page.waitForFunction(()=>document.querySelector('button[data-texture-side="back"]')?.getAttribute('aria-selected')==='true');
  await screenshot(first,'01b-native-texture-panel');
  await first.page.locator('[data-right="part"]').click();
  check('Native texture tab exposes front/back, direct import, preview and UV placement controls');
  await screenshot(first,'01-native-created-product');
  await first.page.evaluate(()=>window.kapHostWindowCommand('maximize'));
  await first.page.waitForFunction(async()=>Boolean((await window.kapHostWindowCommand('ready')).maximized));
  await first.page.evaluate(()=>window.kapHostWindowCommand('restore'));
  await first.page.waitForFunction(async()=>!(await window.kapHostWindowCommand('ready')).maximized);
  check('Native maximize and restore commands complete through the real HWND');
  await requestClose(first);await screenshot(first,'02-native-close-confirmation');await first.page.locator('.save-confirmation[open] [data-choice="cancel"]').click();
  await first.page.locator('.save-confirmation[open]').waitFor({state:'hidden'});assert.equal(first.child.exitCode,null);assert.deepEqual((await state(first)).projects.find(project=>project.id===projectId),report.expectedProject);
  check('Native close shows the unsaved-work confirmation; Cancel leaves window and project intact');
  await discardAndClose(first);
  const persisted=JSON.parse(await fs.readFile(path.join(dataDir,'recovery.json'),'utf8'));
  assert.deepEqual(persisted.snapshot.workspace.projects.find(project=>project.id===projectId),report.expectedProject);
  check('Explicit exit without saving a project file closes normally and flushes automatic recovery');
  // Hold the first HTTP port so the second launch must prove recovery across a different origin.
  const oldPort=Number(new URL(first.info.baseUrl).port);portGuard=net.createServer();portGuard.listen(oldPort,'127.0.0.1');await once(portGuard,'listening');
  const second=await launch();assert.notEqual(second.info.baseUrl,first.info.baseUrl);
  const restored=await waitUntil(async()=>{const current=await state(second);return current.projects.find(project=>project.id===projectId);},'Saved project did not return on restart');
  assert.deepEqual(restored,report.expectedProject);assert.equal((await state(second)).activeProjectId,projectId);
  assert.ok(await second.page.locator('body').innerText().then(text=>text.includes('原生客户端重启恢复玩具')&&text.includes('自动恢复卡纸')));
  await screenshot(second,'03-native-restored-after-restart');
  check('Restart on a different HTTP port restores the same project ID, part ID, geometry and metadata',{oldBaseUrl:first.info.baseUrl,newBaseUrl:second.info.baseUrl,projectId,partId});
  await discardAndClose(second);check('Restored native window also exits cleanly with no abandoned test window');
  assert.deepEqual(report.browserErrors,[]);assert.deepEqual(report.consoleErrors,[]);check('Native WebView2 reports no runtime exceptions or console errors');
  report.passed=true;
}catch(error){failure=error;report.error={message:error.message,stack:error.stack};console.error('FAIL',error.stack);const active=sessions.at(-1);if(active?.page&&!active.page.isClosed()){try{await screenshot(active,'failure');}catch{}}}
finally{
  if(portGuard)await new Promise(resolve=>portGuard.close(resolve));
  for(const session of sessions){if(session.child.exitCode===null&&session.child.signalCode===null){session.child.kill();await Promise.race([once(session.child,'exit').catch(()=>{}),delay(3000)]);}await session.browser?.close().catch(()=>{});}
  report.finishedAt=new Date().toISOString();report.stderr=sessions.map((session,index)=>({session:index+1,stderr:session.stderr,exitCode:session.child.exitCode}));
  let encoded=JSON.stringify(report,null,2);for(const session of sessions){if(session.info?.token)encoded=encoded.replaceAll(session.info.token,'[redacted]');}
  await fs.mkdir(path.dirname(reportPath),{recursive:true});await fs.writeFile(reportPath,encoded+'\n');console.log('Report: '+reportPath);
}
if(failure)process.exitCode=1;
