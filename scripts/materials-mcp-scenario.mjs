import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';

export async function verifyMaterialLayers({call,page,check,runDir}){
  const presets=await call('kap_material_preset_list');assert.equal(presets.presets.length,60);
  const battlefield=await call('kap_material_preset_list',{search:'二战'});assert.equal(battlefield.presets.length,36);
  const floors=await call('kap_material_preset_list',{category:'战损表面',search:'木地板'});assert.ok(floors.presets.some(preset=>preset.id==='dirty-floorboards'));assert.ok(floors.presets.every(preset=>preset.category==='战损表面'));
  const {projectId}=await call('kap_project_create',{name:'材质球与多图层生产验收'});
  const invoke=(name,args={},error)=>call(name,{projectId,...args},error);
  const part=await invoke('kap_part_create',{name:'战场印刷底板',code:'MAT-P01',width:120,height:90,position:[0,1,0],rotation:[-90,0,0]});
  await invoke('kap_material_preset_apply',{presetId:'oak',partIds:[part.id],side:'both'});
  const pictures=await page.evaluate(()=>['#e6422f','#245ede'].map((color,index)=>{const canvas=document.createElement('canvas');canvas.width=canvas.height=512;const ctx=canvas.getContext('2d');ctx.clearRect(0,0,512,512);ctx.fillStyle=color;ctx.fillRect(50,120,412,272);ctx.fillStyle='#ffffff';ctx.font='bold 160px Arial';ctx.textAlign='center';ctx.fillText(index?'B':'A',256,315);return canvas.toDataURL('image/png').split(',')[1];}));
  const inputs=[];for(let index=0;index<pictures.length;index++){const file=path.join(runDir,`layer-${index+1}.png`);await fs.writeFile(file,Buffer.from(pictures[index],'base64'));inputs.push(file);}
  const imported=await invoke('kap_texture_layer_import',{partId:part.id,side:'front',inputPaths:inputs});assert.equal(imported.layerIds.length,2);
  let layers=await invoke('kap_texture_layer_list',{partId:part.id,side:'front'});assert.equal(layers.layers.length,2);assert.notDeepEqual(layers.layers[0].position,layers.layers[1].position);
  await invoke('kap_texture_layer_update',{partId:part.id,layerId:imported.layerIds[0],changes:{position:[-26,5],size:[45,35],rotation:12,opacity:.8}});
  const copy=await invoke('kap_texture_layer_duplicate',{partId:part.id,layerId:imported.layerIds[1],offset:[0,-20]});
  await invoke('kap_texture_layer_reorder',{partId:part.id,layerIds:[copy.id,...imported.layerIds]});
  await invoke('kap_texture_layer_delete',{partId:part.id,layerId:copy.id});
  await invoke('kap_texture_layer_add',{partId:part.id,side:'back',assetId:imported.added[0].assetId,name:'背面编号',size:[25,25],position:[0,0],flipX:true});
  layers=await invoke('kap_texture_layer_list',{partId:part.id});assert.deepEqual(layers.layers.map(layer=>layer.id),imported.layerIds);
  await invoke('kap_asset_delete',{assetId:imported.added[0].assetId},'INVALID_REFERENCE');
  await invoke('kap_material_preset_apply',{presetId:'tank-track-mud',partIds:[part.id],side:'front'});
  await invoke('kap_material_preset_apply',{presetId:'burned-plaster',partIds:[part.id],side:'back'});
  await invoke('kap_step_create',{name:'摆放战场底板',partIds:[part.id],direction:[0,1,0],distance:20});
  await invoke('kap_manufacturing_set',{changes:{sheetWidth:220,sheetHeight:160,margin:8,spacing:5,bleed:1,printDpi:150}});
  await invoke('kap_physics_settings_set',{changes:{durationSec:.5}});await invoke('kap_layout_pack');
  const inspected=await invoke('kap_production_preflight');assert.equal(inspected.valid,true,JSON.stringify(inspected.diagnostics));assert.equal(inspected.readiness.assetInspections.length,2);
  assert.equal(inspected.readiness.printFaces.filter(face=>face.layerId).length,3);
  await page.locator('[data-right="material"]').click();await page.locator('[data-material-search]').fill('二战');await page.waitForFunction(()=>document.querySelectorAll('[data-material-preset] img').length>=6);await page.screenshot({path:path.join(runDir,'material-library-native.png')});
  await page.locator('[data-right="texture"]').click();await page.locator('[data-texture-mode="layers"]').click();await page.waitForFunction(()=>document.querySelector('[data-texture-panel]')?.dataset.previewState==='ready');await page.screenshot({path:path.join(runDir,'image-layers-native.png')});
  const outputPath=path.join(runDir,'material-layers-production.zip');await invoke('kap_export_production',{outputPath});
  const zip=await JSZip.loadAsync(await fs.readFile(outputPath),{checkCRC32:true}),saved=JSON.parse(await zip.file('project.json').async('string')),material=saved.materials.find(m=>m.id===saved.parts[0].materialId);
  assert.equal(material.presetId,'tank-track-mud');assert.equal(material.backPresetId,'burned-plaster');assert.equal(material.textureLayers.length,2);assert.equal(material.backTextureLayers.length,1);
  for(const name of ['print-front.pdf','print-back.pdf','tutorial/assembly.pdf','project.kaproj','sheets/001/CUT.svg'])assert.ok(zip.file(name),name);
  await fs.writeFile(path.join(runDir,'layered-print-preview.png'),await zip.file('sheets/001/print-front-preview.png').async('nodebuffer'));
  const projectPath=path.join(runDir,'material-layers.kaproj');await invoke('kap_project_save',{outputPath:projectPath});await invoke('kap_project_close');await call('kap_project_open',{inputPath:projectPath});
  const reopened=await invoke('kap_texture_layer_list',{partId:part.id});assert.deepEqual(reopened.layers,layers.layers);
  check('Native MCP exposes 60 material presets with 36 searchable battlefield surfaces and every layer operation; multi-file layers remain editable through production ZIP and project reopening',{presets:60,battlefield:36,frontLayers:2,backLayers:1,outputPath,projectPath});
  await invoke('kap_project_close');
}
