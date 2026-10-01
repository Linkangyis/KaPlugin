import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getMaterialPreset } from '../materials/presets';
import { createPresetTile } from './material-compositor';

const thumbnails=new Map<string,Promise<string>>();
let renderer:THREE.WebGLRenderer|undefined,environment:THREE.WebGLRenderTarget|undefined;
let work:Promise<unknown>=Promise.resolve(),idle:ReturnType<typeof setTimeout>|undefined;

function sharedRenderer(){
  if(renderer)return renderer;
  renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true});renderer.setSize(176,176,false);renderer.setPixelRatio(1);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.08;
  const pmrem=new THREE.PMREMGenerator(renderer),room=new RoomEnvironment();environment=pmrem.fromScene(room,.04);room.dispose();pmrem.dispose();return renderer;
}

/** All library thumbnails share one WebGL context and are rendered serially. */
export function getMaterialSwatch(id:string):Promise<string>{
  const known=thumbnails.get(id);if(known)return known;
  const preset=getMaterialPreset(id);if(!preset)return Promise.reject(new Error(`未知材质球：${id}`));
  const result=work.then(async()=>{
    if(idle)clearTimeout(idle);
    const gl=sharedRenderer(),scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(35,1,.1,20);camera.position.set(0,.12,3.8);camera.lookAt(0,0,0);
    scene.environment=environment!.texture;
    const texture=new THREE.CanvasTexture(createPresetTile(preset));texture.colorSpace=THREE.SRGBColorSpace;texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.repeat.set(1.8,1);texture.anisotropy=4;
    const material=new THREE.MeshStandardMaterial({map:texture,roughness:preset.roughness,metalness:preset.metalness,envMapIntensity:1.15}),geometry=new THREE.SphereGeometry(.97,48,32),ball=new THREE.Mesh(geometry,material);ball.rotation.set(.08,-.55,-.04);scene.add(ball);
    scene.add(new THREE.HemisphereLight(0xffffff,0x52473c,.7));const light=new THREE.DirectionalLight(0xfff0dc,2.5);light.position.set(-3,4,5);scene.add(light);
    try{
      await new Promise<void>(resolve=>setTimeout(resolve,0));
      gl.setClearColor(0x000000,0);gl.render(scene,camera);const result=gl.domElement.toDataURL('image/png');
      // Yield between thumbnails so opening the library does not stall interaction.
      await new Promise<void>(resolve=>setTimeout(resolve,0));return result;
    }finally{const pixels=texture.image as HTMLCanvasElement;texture.dispose();pixels.width=pixels.height=1;geometry.dispose();material.dispose();scene.clear();idle=setTimeout(disposeMaterialSwatchRenderer,15000);}
  });
  work=result.catch(()=>{});thumbnails.set(id,result);result.catch(()=>thumbnails.delete(id));return result;
}

function disposeMaterialSwatchRenderer(){environment?.dispose();environment=undefined;renderer?.dispose();renderer?.forceContextLoss();renderer=undefined;idle=undefined;}
export async function disposeMaterialSwatches(){await work;if(idle)clearTimeout(idle);disposeMaterialSwatchRenderer();thumbnails.clear();}
