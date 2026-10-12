import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium,type Browser} from 'playwright';
import {startBrowserTestServer} from './render-browser-harness';

test('actual public free-ground Worker consumes declared pilot, retains all boards and cancels a long job without source mutation',{timeout:120000},async()=>{
  const server=await startBrowserTestServer('ground-public-worker','/__ground_public','<!doctype html><html><body></body></html>');let browser:Browser|undefined;
  try{
    browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage(),errors:string[]=[],harnessErrors:string[]=[];page.on('pageerror',e=>{const stack=e.stack??e.message;if(e.message==='WebSocket closed without opened.'&&/\/\@vite\/client:\d+:\d+/.test(stack))harnessErrors.push(stack);else errors.push(stack);});await page.addInitScript('window.__name=value=>value');await page.goto(server.url);
    const result=await page.evaluate(async()=>{
      const ep='/src/core/engine.ts',dp='/src/io/gear-demo.ts',sp='/src/io/service.ts',ap='/src/io/export-progress.ts',pp='/src/physics/types.ts',hp='/src/editor/mechanics-physics-report.ts';
      const{EditorEngine}=await import(ep),{createGearMechanismDemo}=await import(dp),{createToolService}=await import(sp),{subscribeExportActivity}=await import(ap),{getPhysicsSettings}=await import(pp),{mechanismPhysicsHTML}=await import(hp);
      const engine=new EditorEngine(),demo=await createGearMechanismDemo(engine);
      await engine.execute('kap_project_update',{projectId:demo.projectId,changes:{physics:{...getPhysicsSettings(engine.getProject(demo.projectId)),friction:.3}}});
      const before=JSON.stringify(engine.state),activity:any[]=[];const off=subscribeExportActivity((jobs:any)=>activity.push(jobs));
      const service=createToolService(engine,()=>({} as any),{progress:()=>{},tutorialReady:()=>{}});
      try{
        const done=await service.execute('kap_mechanism_physics_check',{projectId:demo.projectId,mechanismId:demo.mechanismId,expectedRevision:engine.getProjectRevision(demo.projectId),mode:'free-ground',direction:'forward',durationSec:.03,minimumInputTurns:.000001,background:false});
        const html=done.report?mechanismPhysicsHTML(done.report,engine.getProject(demo.projectId)):'';
        const started=await service.execute('kap_mechanism_physics_check',{projectId:demo.projectId,mechanismId:demo.mechanismId,mode:'free-ground',durationSec:120,minimumInputTurns:10});
        const cancelled=await service.execute('kap_mechanism_physics_cancel',{projectId:demo.projectId,jobId:started.jobId});
        return{done,html,cancelled,activityCount:activity.at(-1).length,unchanged:before===JSON.stringify(engine.state)};
      }finally{off();service.dispose();}
    });
    await mkdir('tmp/mechanism-ground-public',{recursive:true});await writeFile('tmp/mechanism-ground-public/edge-worker-pilot.json',JSON.stringify({browser:browser.version(),errors,harnessErrors,result},null,2));
    assert.deepEqual(errors,[]);assert.equal(result.done.status,'completed');assert.equal(result.done.mode,'free-ground');assert.equal(result.done.report.status,'passed',result.done.report.reason);assert.equal(result.done.report.model,'ideal-free-ground-board-mechanism-boundary-contact');assert.equal(result.done.result.freeWorldFrameSupport,'validated-declared-model');assert.equal(result.done.result.materialStrength,'not-validated');assert.equal(result.done.report.sourcePartIds.length,107);
    const p=result.done.report.directions[0].physical;assert.equal(p.steps,60);assert.equal(p.groundCertifiedIntervals,60);assert.equal(p.materialCertifiedIntervals,60);assert.ok(p.acceptedToothImpulseTicks>0);assert.equal(p.conditions.stepSec,1/2000);assert.equal(p.conditions.groundFrictionCoefficient,.3);assert.ok(p.relativePhysicalEnergyResidual<.02);assert.ok(p.maximumBaseDisplacementMm<1e-8);assert.match(result.done.report.sourceDigest,/^[0-9a-f]{64}$/);
    assert.ok(result.html.includes('自由机架受载'));assert.ok(result.html.includes('未经实物标定'));assert.ok(result.html.includes('定位板件'));assert.ok(!JSON.stringify(result.done.report).includes('"outline"'));assert.equal(result.cancelled.status,'cancelled');assert.equal(result.activityCount,0);assert.equal(result.unchanged,true);
  }finally{await browser?.close();await server.close();}
});

test('real staged internal and four-pin projects reach the public Worker with their actual mass, controller and constraint evidence',{timeout:180000},async()=>{
  const server=await startBrowserTestServer('g2-ground-public','/__g2_ground_public','<!doctype html><html><body></body></html>');let browser:Browser|undefined;
  try{
    browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage(),errors:string[]=[],harnessErrors:string[]=[];page.on('pageerror',error=>{const stack=error.stack??error.message;if(error.message==='WebSocket closed without opened.'&&stack.includes(server.origin+'/@vite/client:'))harnessErrors.push(stack);else errors.push(stack);});await page.addInitScript('window.__name=value=>value');await page.goto(server.url);
    const result=await page.evaluate(async()=>{
      const ep='/src/core/engine.ts',sp='/src/io/service.ts';const{EditorEngine}=await import(ep),{createToolService}=await import(sp),results:any[]=[];
      for(const preset of ['gear-internal','gear-fourbar']){
        const engine=new EditorEngine(),service=createToolService(engine,()=>({} as any),{progress:()=>{},tutorialReady:()=>{}});
        try{const demo=await service.execute('kap_load_example',{preset}),project=engine.getProject(demo.projectId),before=JSON.stringify(project),report=await service.execute('kap_mechanism_physics_check',{projectId:project.id,mechanismId:demo.mechanismId,mode:'free-ground',direction:'both',durationSec:.1,minimumInputTurns:.000001,background:false});results.push({preset,partCount:project.parts.length,drive:project.mechanics.drives[0],unchanged:before===JSON.stringify(engine.getProject(project.id)),report});}finally{service.dispose();}
      }
      return results;
    });
    await mkdir('tmp/mechanism-ground-public',{recursive:true});await writeFile('tmp/mechanism-ground-public/edge-g2-worker-pilots.json',JSON.stringify({browser:browser.version(),errors,harnessErrors,result},null,2));
    assert.deepEqual(errors,[]);
    for(const item of result){assert.equal(item.report.status,'completed');assert.equal(item.report.result.status,'passed',item.report.report.reason);assert.equal(item.unchanged,true);assert.equal(item.report.report.sourcePartIds.length,item.partCount);assert.equal(item.report.report.directions.length,2);for(const direction of item.report.report.directions){const p=direction.physical;assert.equal(p.steps,200);assert.equal(p.groundCertifiedIntervals,200);assert.equal(p.materialCertifiedIntervals,200);assert.equal(p.trajectoryWorkCertifiedIntervals,200);assert.equal(p.singleStepEnergyCertifiedIntervals,200);assert.equal(p.conditions.velocityGainPerSec,item.drive.velocityGainPerSec??40);assert.ok(p.relativeTrajectoryEnergyResidual<.02);if(item.preset==='gear-fourbar'){assert.equal(p.acceptedToothImpulseTicks,0);assert.equal(p.pinClosure.certifiedIntervals,200);assert.equal(p.pinClosure.constraintSourceJointIds.length,4);assert.equal(item.report.report.preparation.actualBodies.length,4);}else assert.ok(p.acceptedToothImpulseTicks>0);}}
  }finally{await browser?.close();await server.close();}
});
