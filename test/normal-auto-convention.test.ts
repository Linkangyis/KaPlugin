import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {startBrowserTestServer} from './render-browser-harness';

test('returning from DirectX custom normals to auto cannot flip bundled OpenGL normals or baked print',async()=>{
  const server=await startBrowserTestServer('normal-auto','/__normal_auto','<!doctype html><html><body></body></html>');const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage();await page.addInitScript('globalThis.__name = (fn) => fn');await page.goto(server.url);
    const result=await page.evaluate(async()=>{
      const enginePath='/src/core/engine.ts',presetsPath='/src/materials/presets.ts',texturesPath='/src/render/textures.ts',normalPath='/src/render/normal-map-renderer.ts';
      const {EditorEngine}=await import(enginePath),{MATERIAL_PRESETS}=await import(presetsPath),{textureBundleFor,disposeFaceTextureBundle}=await import(texturesPath),{createNormalFace}=await import(normalPath);
      const engine=new EditorEngine(),projectId=(await engine.execute('kap_project_create',{})).id,partId=(await engine.execute('kap_part_create',{projectId,width:80,height:60})).id;
      const preset=MATERIAL_PRESETS.find((preset:any)=>preset.scan?.normal);await engine.execute('kap_material_preset_apply',{projectId,partIds:[partId],presetId:preset.id,side:'front'});
      const project=engine.getProject(projectId),part=project.parts[0],material=project.materials.find((m:any)=>m.id===part.materialId),cases=[];
      for(const rotation of [0,23]){
        const a={...material,textureRotation:rotation,normalMap:{source:'auto',convention:'opengl'}},b={...a,normalMap:{source:'auto',convention:'directx'}};
        const bundleA=await textureBundleFor(part,a,project),bundleB=await textureBundleFor(part,b,project);
        const sameRuntime=bundleA.normalMap.image.toDataURL()===bundleB.normalMap.image.toDataURL();
        const canvasA=await createNormalFace(part,a,project,false,{widthMm:80,heightMm:60,widthPx:128,heightPx:96}),canvasB=await createNormalFace(part,b,project,false,{widthMm:80,heightMm:60,widthPx:128,heightPx:96});
        cases.push({rotation,sameRuntime,samePrintNormals:canvasA.toDataURL()===canvasB.toDataURL()});
        disposeFaceTextureBundle(bundleA);disposeFaceTextureBundle(bundleB);canvasA.width=canvasA.height=canvasB.width=canvasB.height=1;
      }
      return cases;
    });
    assert.ok(result.every(item=>item.sameRuntime&&item.samePrintNormals),JSON.stringify(result));
  }finally{await browser.close();await server.close();}
});
