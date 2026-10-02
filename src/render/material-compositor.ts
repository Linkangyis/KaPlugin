import type { Asset, Material, Part, Project, TextureLayer } from '../core/types';
import { getMaterialPreset, type MaterialPreset } from '../materials/presets';
import {createBattlefieldSampler} from '../materials/battlefield-patterns';
import { bounds2 } from './geometry';
import { filteredTextureSource, readTextureFilters } from './texture-filters';
import { loadPresetImage } from './preset-images';

const TAU=Math.PI*2;
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
function hash(x:number,y:number,seed:number):number { let n=Math.imul(x+seed,374761393)+Math.imul(y-seed,668265263);n=Math.imul(n^(n>>>13),1274126177);return((n^(n>>>16))>>>0)/4294967295; }
function noise(u:number,v:number,nx:number,ny:number,seed:number):number {
  const x=u*nx,y=v*ny,ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy,sx=fx*fx*(3-2*fx),sy=fy*fy*(3-2*fy);
  const value=(dx:number,dy:number)=>hash(((ix+dx)%nx+nx)%nx,((iy+dy)%ny+ny)%ny,seed);
  return(value(0,0)*(1-sx)+value(1,0)*sx)*(1-sy)+(value(0,1)*(1-sx)+value(1,1)*sx)*sy;
}
function fbm(u:number,v:number,seed:number):number {return .5*noise(u,v,4,4,seed)+.27*noise(u,v,12,12,seed+1)+.15*noise(u,v,32,32,seed+2)+.08*noise(u,v,96,96,seed+3);}
function rgb(hex:string):number[]{return[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));}

/** Every procedural noise lattice and geometric motif wraps at the tile boundary. */
export function createPresetTile(preset:MaterialPreset,size=512,region?:{height:number;widthMm:number;heightMm:number;sampling:ReturnType<typeof faceSampling>;fullHeight?:number;startY?:number}):HTMLCanvasElement {
  if(preset.scan||preset.pattern==='scan')throw new Error(`真实纹理 ${preset.label} 必须使用异步内置材质加载器`);
  const canvas=document.createElement('canvas');canvas.width=size;canvas.height=region?.height||size;
  const ctx=canvas.getContext('2d')!,pixels=ctx.createImageData(canvas.width,canvas.height),palette=preset.colors.map(rgb),seed=preset.seed;
  const battlefield=createBattlefieldSampler(preset),sample=new Float64Array(3);
  for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
    let u=(x+.5)/size,v=(y+(region?.startY||0)+.5)/(region?.fullHeight||canvas.height);
    if(region){const px=(u-.5)*region.widthMm,py=(v-.5)*region.heightMm,[a,b,c,d,e,f]=region.sampling;u=((a*px+c*py+e)%1+1)%1;v=((b*px+d*py+f)%1+1)%1;}
    if(battlefield){
      battlefield(u,v,sample);const index=(y*size+x)*4;
      for(let channel=0;channel<3;channel++)pixels.data[index+channel]=Math.round(sample[channel]);pixels.data[index+3]=255;
      continue;
    }
    const n=fbm(u,v,seed),fine=noise(u,v,192,192,seed+30);let tone=.5;
    switch(preset.pattern){
      case 'wood':case 'planks': {
        const slow=noise(u,v,3,5,seed),warp=.085*Math.sin(TAU*u)+.14*(slow-.5)+.025*(noise(u,v,7,11,seed+2)-.5);
        // Wrapped elliptical knots bend annual rings naturally along the timber.
        const dx=Math.sin(Math.PI*(u-.27))*1.6,dy=Math.sin(Math.PI*(v-.41));
        const knot=Math.exp(-(dx*dx*5+dy*dy*14));
        const wave=v*22+warp*22+2.4*knot*Math.sin(TAU*(v-.41));
        const grain=Math.pow(.5+.5*Math.cos(TAU*wave),8+slow*13);
        const pores=Math.pow(.5+.5*Math.cos(TAU*(v*123+slow*.8)),18);
        tone=.59+(n-.5)*.55-grain*.27-pores*.07-knot*.2+(noise(u,v,48,8,seed+2)-.5)*.13;
        if(preset.pattern==='planks'){
          const row=Math.floor(v*4),seam=Math.min((v*4)%1,1-(v*4)%1);
          tone+= (hash(row,0,seed)-.5)*.21;if(seam<.019)tone=.025;
          const joint=(u+(row%2)*.5)%1;if(joint<.008||joint>.992)tone=.13;
        }
        break;
      }
      case 'bark': {const ridges=Math.pow(.5+.5*Math.sin(TAU*(u*19+.8*noise(u,v,5,12,seed))),5);tone=.16+ridged(ridges,n)*.68;break;}
      case 'brick': {
        const row=Math.floor(v*4),bx=(u*4+(row%2)*.5)%1,by=(v*4)%1;
        if(Math.min(bx,1-bx)<.023||Math.min(by,1-by)<.055)tone=.015+n*.10;
        else tone=.50+.28*hash(Math.floor(u*4+(row%2)*.5)%4,row,seed)+(n-.5)*.3+(fine-.5)*.14;
        break;
      }
      case 'tile': {
        const bx=(u*2)%1,by=(v*2)%1,edge=Math.min(bx,1-bx,by,1-by);
        tone=edge<.014?.025:edge<.031?.43:.69+.1*hash(Math.floor(u*2),Math.floor(v*2),seed)+(n-.5)*.15;
        break;
      }
      case 'plaster':tone=.63+(n-.5)*.9+(fine-.5)*.12;break;
      case 'concrete':tone=.5+(n-.5)*.62+(fine-.5)*.2;if(fine<.20)tone-=.15;break;
      case 'slate':tone=.49+(n-.5)*.8+Math.sin(TAU*(u*7+noise(u,v,4,8,seed)*1.4))*.055;break;
      case 'stone': {
        const px=u*5,py=v*4;let first=1e9,second=1e9,cell=0;
        for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){const gx=Math.floor(px)+i,gy=Math.floor(py)+j,cx=(gx%5+5)%5,cy=(gy%4+4)%4,xx=gx+.2+.6*hash(cx,cy,seed),yy=gy+.2+.6*hash(cx,cy,seed+1),d=Math.hypot(px-xx,py-yy);if(d<first){second=first;first=d;cell=hash(cx,cy,seed+4);}else if(d<second)second=d;}
        tone=second-first<.035?.03+n*.09:.36+cell*.39+(n-.5)*.32;break;
      }
      case 'marble': {const vein=Math.abs(Math.sin(TAU*(u*2+v*3+1.8*(n-.5))));tone=.87+(n-.5)*.15-Math.exp(-vein*vein*170)*.57;break;}
      case 'metal':tone=.54+(noise(u,v,4,192,seed)-.5)*.38+Math.sin(v*TAU*192)*.04;break;
      case 'rust':tone=clamp((n-.3)*1.6)+(fine-.5)*.16;break;
      case 'paper':tone=.63+(n-.5)*.2+(noise(u,v,40,160,seed)-.5)*.12+(fine-.5)*.06;break;
      case 'weave': {const wx=.5+.5*Math.sin(TAU*u*64),wy=.5+.5*Math.sin(TAU*v*64),checker=(Math.floor(u*64)+Math.floor(v*64))%2;tone=.34+(checker?wx:wy)*.4+(n-.5)*.2;break;}
    }
    tone=clamp(tone);const low=tone<.5?palette[0]:palette[1],high=tone<.5?palette[1]:palette[2],t=tone<.5?tone*2:(tone-.5)*2,index=(y*size+x)*4;
    for(let c=0;c<3;c++)pixels.data[index+c]=Math.round(low[c]*(1-t)+high[c]*t);pixels.data[index+3]=255;
  }
  ctx.putImageData(pixels,0,0);return canvas;
}
function ridged(r:number,n:number):number{return clamp(r*.7+n*.6);}

export function facePreset(material:Material,back=false):MaterialPreset|undefined {return(back?material.backTextureAssetId:material.textureAssetId)?undefined:getMaterialPreset(back?material.backPresetId:material.presetId);}
export function faceLayers(material:Material,back=false):TextureLayer[]{return(back?material.backTextureLayers:material.textureLayers)||[];}
export function needsMaterialComposition(material:Material,back=false):boolean {return !!facePreset(material,back)||hasVisibleLayers(material,back);}
export function hasVisibleLayers(material:Material,back=false):boolean{return faceLayers(material,back).some(layer=>layer.visible&&layer.opacity>0);}
export function readFacePlacement(material:Material,back=false){return{scale:back?material.backTextureScale??material.textureScale:material.textureScale,offset:back?material.backTextureOffset??material.textureOffset??[0,0]:material.textureOffset??[0,0],rotation:back?material.backTextureRotation??material.textureRotation:material.textureRotation};}

/** Sampling coefficients from outward-face millimetres (right/down, centred) to image UV (right/down). */
export function faceSampling(part:Part,material:Material,back=false):[number,number,number,number,number,number]{
  const b=bounds2(part),preset=facePreset(material,back),placement=readFacePlacement(material,back),angle=placement.rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle),[sx,sy]=placement.scale,[ox,oy]=placement.offset;
  const period=(back?material.backTexturePeriodMm:material.texturePeriodMm)||preset?.tileSizeMm||[b.width,b.height];
  return preset?[sx*c/period[0],sy*s/period[1],-sx*s/period[0],sy*c/period[1],.5+ox,.5-oy]
    :[sx*c/b.width,sy*s/b.width,-sx*s/b.height,sy*c/b.height,.5+ox,.5-oy];
}

function loadEmbeddedImage(dataUrl:string):Promise<HTMLImageElement>{return new Promise((resolve,reject)=>{if(!/^data:image\//i.test(dataUrl)){reject(new Error('贴图必须是工程内嵌图像'));return;}const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('贴图图像无法解码'));image.src=dataUrl;});}
export function fillRepeating(ctx:CanvasRenderingContext2D,source:CanvasImageSource,width:number,height:number,sample:ReturnType<typeof faceSampling>,widthMm:number,heightMm:number){
  const pattern=ctx.createPattern(source,'repeat');if(!pattern)throw new Error('无法创建材质平铺图案');const[a,b,c,d,e,f]=sample;
  pattern.setTransform(new DOMMatrix([a*width,b*height,c*width,d*height,e*width,f*height]).inverse());
  // Restore fillStyle as well as the transform so the destination cannot retain a released 4K tile through its pattern.
  ctx.save();try{ctx.fillStyle=pattern;ctx.fillRect(-widthMm/2,-heightMm/2,widthMm,heightMm);}finally{ctx.restore();}
}
export interface ComposeMaterialOptions {widthPx:number;heightPx:number;widthMm:number;heightMm:number;legacyBase?:HTMLCanvasElement;purpose?:'print'|'preview';skipFilters?:boolean;includeLayers?:boolean}

/** Shared compositor: preview and 3D use bounded pixels; print asks for its true output DPI. */
export async function composeMaterialFace(part:Part,material:Material,project:Project,back:boolean,options:ComposeMaterialOptions):Promise<HTMLCanvasElement>{
  const {widthPx,heightPx,widthMm,heightMm}=options;
  if(!Number.isInteger(widthPx)||!Number.isInteger(heightPx)||widthPx<1||heightPx<1||widthPx>8192||heightPx>8192||widthPx*heightPx>32_000_000)throw new Error('材质合成尺寸超过允许范围');
  const canvas=document.createElement('canvas');canvas.width=widthPx;canvas.height=heightPx;const ctx=canvas.getContext('2d')!;
  ctx.setTransform(widthPx/widthMm,0,0,heightPx/heightMm,widthPx/2,heightPx/2);
  ctx.fillStyle=back?material.backColor:material.color;ctx.fillRect(-widthMm/2,-heightMm/2,widthMm,heightMm);
  const preset=facePreset(material,back),assetId=back?material.backTextureAssetId:material.textureAssetId;
  let base:HTMLCanvasElement|HTMLImageElement|undefined;
  try{
    if(preset?.scan)base=await loadPresetImage(preset,options.purpose||'print');
    else if(preset){
      // Evaluate procedural colour at every requested output pixel, including bleed.
      // A large physical period never allocates an enormous off-screen whole tile.
      const sampling=faceSampling(part,material,back);
      for(let row=0;row<heightPx;row+=128){
        const height=Math.min(128,heightPx-row),strip=createPresetTile(preset,widthPx,{height,fullHeight:heightPx,startY:row,widthMm,heightMm,sampling});
        // Draw at integer pixel boundaries to avoid interpolation seams between strips.
        ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(strip,0,row);ctx.restore();strip.width=strip.height=1;
        await new Promise<void>(resolve=>setTimeout(resolve,0));
      }
    }
    else if(assetId){const asset=project.assets.find(item=>item.id===assetId);if(!asset)throw new Error(`材质 ${material.name} 缺少贴图资源 ${assetId}`);base=await loadEmbeddedImage(asset.dataUrl);}
    else base=options.legacyBase;
    if(base&&(!preset||preset.scan))fillRepeating(ctx,base,base instanceof HTMLImageElement?base.naturalWidth:base.width,base instanceof HTMLImageElement?base.naturalHeight:base.height,faceSampling(part,material,back),widthMm,heightMm);
  }finally{if(base instanceof HTMLImageElement)base.removeAttribute('src');else if(base)base.width=base.height=1;}
  if(preset&&!back&&part.printFeatures?.length){
    const b=bounds2(part);for(const feature of part.printFeatures){ctx.strokeStyle=feature.color||'#59432f';ctx.lineWidth=feature.width;ctx.beginPath();ctx.moveTo(feature.from[0]-b.x-b.width/2,b.y+b.height/2-feature.from[1]);ctx.lineTo(feature.to[0]-b.x-b.width/2,b.y+b.height/2-feature.to[1]);ctx.stroke();}
  }
  // Decode one overlay at a time. In particular, 32 high-resolution pictures never coexist as decoded canvases.
  for(const layer of options.includeLayers===false?[]:faceLayers(material,back)){
    if(!layer.visible||layer.opacity<=0)continue;
    const asset=project.assets.find(item=>item.id===layer.assetId);if(!asset)throw new Error(`图层 ${layer.name} 缺少图片资源 ${layer.assetId}`);
    const image=await loadEmbeddedImage(asset.dataUrl);
    try{
      ctx.save();ctx.translate(layer.position[0],-layer.position[1]);ctx.rotate(layer.rotation*Math.PI/180);ctx.scale(layer.flipX?-1:1,layer.flipY?-1:1);ctx.globalAlpha=layer.opacity;
      const[boxW,boxH]=layer.size,ratio=layer.fit==='cover'?Math.max(boxW/image.naturalWidth,boxH/image.naturalHeight):Math.min(boxW/image.naturalWidth,boxH/image.naturalHeight);
      const w=layer.fit==='stretch'?boxW:image.naturalWidth*ratio,h=layer.fit==='stretch'?boxH:image.naturalHeight*ratio;
      ctx.beginPath();ctx.rect(-boxW/2,-boxH/2,boxW,boxH);ctx.clip();ctx.drawImage(image,-w/2,-h/2,w,h);ctx.restore();
    }finally{image.removeAttribute('src');}
  }
  if(options.skipFilters)return canvas;
  const filtered=filteredTextureSource(canvas,readTextureFilters(material,back)) as HTMLCanvasElement;if(filtered!==canvas)canvas.width=canvas.height=1;return filtered;
}

// Embedded data strings are compared by value without building giant JSON strings in each scene update.
const assetVersions=new Map<string,{asset:WeakRef<Asset>;version:number}>();let nextAssetVersion=1;
export function assetVersion(project:Project,id:string):number{const asset=project.assets.find(asset=>asset.id===id),key=project.id+':'+id,old=assetVersions.get(key);if(!asset)return 0;if(old?.asset.deref()?.dataUrl===asset.dataUrl){old.asset=new WeakRef(asset);return old.version;}const entry={asset:new WeakRef(asset),version:nextAssetVersion++};assetVersions.set(key,entry);if(assetVersions.size>512)assetVersions.delete(assetVersions.keys().next().value!);return entry.version;}
export function compositionSourceKey(part:Part,material:Material,project:Project,back:boolean):string{
  const layers=faceLayers(material,back),baseId=back?material.backTextureAssetId:material.textureAssetId,b=bounds2(part);
  return JSON.stringify([b.width,b.height,back,material,(!facePreset(material,back)&&!baseId&&!back)?[part.id,b,part.printFeatures]:part.printFeatures,baseId?assetVersion(project,baseId):null,layers.map(layer=>[layer.assetId,assetVersion(project,layer.assetId)])]);
}
