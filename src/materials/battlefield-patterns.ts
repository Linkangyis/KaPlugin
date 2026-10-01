/** Tileable printed scenery surfaces. Coordinates are tile UVs, not screen pixels. */
export interface BattlefieldPatternPreset {
  id:string; pattern:string; colors:readonly string[]; seed:number;
}

export type BattlefieldSampler = (u:number,v:number,out:Float64Array)=>void;

const TAU=Math.PI*2;
const clamp=(x:number)=>Math.max(0,Math.min(1,x));
const fract=(x:number)=>x-Math.floor(x);
const smooth=(a:number,b:number,x:number)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};
const mix=(a:number,b:number,t:number)=>a+(b-a)*t;

function hash(x:number,y:number,seed:number):number {
  let h=Math.imul(x,374761393)^Math.imul(y,668265263)^seed;
  h=Math.imul(h^(h>>>13),1274126177);
  return ((h^(h>>>16))>>>0)/4294967295;
}

function noise(u:number,v:number,n:number,seed:number):number {
  return noiseXY(u,v,n,n,seed);
}

function noiseXY(u:number,v:number,nx:number,ny:number,seed:number):number {
  const x=u*nx,y=v*ny,ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy;
  const sx=fx*fx*(3-2*fx),sy=fy*fy*(3-2*fy);
  const x0=((ix%nx)+nx)%nx,y0=((iy%ny)+ny)%ny,x1=(x0+1)%nx,y1=(y0+1)%ny;
  return mix(mix(hash(x0,y0,seed),hash(x1,y0,seed),sx),mix(hash(x0,y1,seed),hash(x1,y1,seed),sx),sy);
}

function rgb(hex:string):[number,number,number] {
  const s=hex.replace('#','');
  const h=parseInt(s.length===3?s.split('').map(c=>c+c).join(''):s,16);
  return [(h>>>16)&255,(h>>>8)&255,h&255];
}

/**
 * The small feature table is built once per tile (at most 144 sites / 9 KiB).
 * Sampling allocates no arrays, objects, canvases or raster-sized caches. Integer
 * noise frequencies and wrapped sites keep geometry/detail continuous at seams.
 */
export function createBattlefieldSampler(preset:BattlefieldPatternPreset):BattlefieldSampler|null {
  const {id,pattern}=preset;
  if(!['soil','sand','tracks','crater','gravel','rubble','cobbles','damaged-paving','weathered-boards','damaged-plaster','sandbags','worn-steel'].includes(pattern))return null;
  let seed=preset.seed|0;
  for(let i=0;i<id.length;i++)seed=Math.imul(seed^id.charCodeAt(i),16777619);
  const dark=rgb(preset.colors[0]??'#35332d'),base=rgb(preset.colors[1]??'#777062'),light=rgb(preset.colors[2]??'#b5aa91');
  const coarseSeed=seed^0x29a31,fineSeed=seed^0x7ab831,detailSeed=seed^0x378ba;
  const dry=id==='dry-earth',clay=id==='churned-clay',snow=id==='muddy-snow',grass=id==='grass-earth';
  const wet=id==='wet-trench-mud',ash=id==='scorched-earth';
  const wheel=id==='wheel-rut-earth',dune=id==='windblown-dunes',beach=id==='beach-sand';
  const checker=id==='damaged-checker-tile',asphalt=id==='cracked-asphalt',terra=id==='broken-terracotta';
  const charred=id==='charred-floorboards',whiteBoards=id==='chipped-white-boards',dampBoards=id==='damp-cellar-boards';
  const exposed=id==='exposed-brick-plaster',bunker=id==='damp-bunker-concrete';
  const moss=id==='mossy-cobbles',corrugated=id==='rusted-corrugated-steel',olive=id==='chipped-olive-steel';
  const siteCount=pattern==='gravel'?(id==='ballast-stone'?9:12):pattern==='rubble'?7:pattern==='soil'?(grass?12:5):6;
  const sites=new Float64Array(siteCount*siteCount*8);
  for(let y=0;y<siteCount;y++)for(let x=0;x<siteCount;x++) {
    const k=(y*siteCount+x)*8,angle=hash(x,y,seed^713)*TAU;
    sites[k]=.18+.64*hash(x,y,seed^89);sites[k+1]=.18+.64*hash(x,y,seed^97);
    sites[k+2]=Math.cos(angle);sites[k+3]=Math.sin(angle);
    sites[k+4]=.65+.6*hash(x,y,seed^31);sites[k+5]=hash(x,y,seed^41);
    sites[k+6]=.45+.27*hash(x,y,seed^11);sites[k+7]=hash(x,y,seed^53);
  }
  // Scratch feature outputs are closure scalars; no per-pixel temporary records.
  let nearest=0,second=0,siteTint=0,siteKind=0,localX=0,localY=0,siteRadius=0;
  function feature(u:number,v:number,shape:number):void {
    const x=u*siteCount,y=v*siteCount,ix=Math.floor(x),iy=Math.floor(y);
    nearest=100;second=100;
    for(let oy=-1;oy<=1;oy++)for(let ox=-1;ox<=1;ox++) {
      const gx=ix+ox,gy=iy+oy,wx=(gx+siteCount)%siteCount,wy=(gy+siteCount)%siteCount;
      const k=(wy*siteCount+wx)*8,dx=x-gx-sites[k],dy=y-gy-sites[k+1];
      const rx=dx*sites[k+2]+dy*sites[k+3],ry=-dx*sites[k+3]+dy*sites[k+2];
      const ax=rx*sites[k+4],ay=ry/sites[k+4];
      const d=shape===0?dx*dx+dy*dy:shape===1?Math.sqrt(ax*ax+ay*ay):
        Math.max(Math.abs(ax)*.83+Math.abs(ay)*.55,Math.abs(ay)*1.03,ax*.5-ay*.67);
      if(d<nearest){second=nearest;nearest=d;siteTint=sites[k+5];siteKind=sites[k+7];localX=rx;localY=ry;siteRadius=sites[k+6];}
      else if(d<second)second=d;
    }
  }
  function color(out:Float64Array,t:number,grain:number):void {
    t=clamp(t);const a=t<.5?dark:base,b=t<.5?base:light,f=t<.5?t*2:t*2-1;
    out[0]=Math.max(0,Math.min(255,mix(a[0],b[0],f)+grain));
    out[1]=Math.max(0,Math.min(255,mix(a[1],b[1],f)+grain));
    out[2]=Math.max(0,Math.min(255,mix(a[2],b[2],f)+grain));
  }
  function tint(out:Float64Array,r:number,g:number,b:number,amount:number):void {
    const t=clamp(amount);out[0]=mix(out[0],r,t);out[1]=mix(out[1],g,t);out[2]=mix(out[2],b,t);
  }
  return (rawU:number,rawV:number,out:Float64Array):void=>{
    const u=fract(rawU),v=fract(rawV);
    const broad=noise(u,v,4,coarseSeed),medium=noise(u,v,19,fineSeed),fine=noise(u,v,127,detailSeed);
    const grit=(fine-.5)*20,ground=.3+broad*.3+medium*.13;
    if(pattern==='soil') {
      let t=ground;
      if(dry||clay){
        feature(u+.012*(medium-.5),v+.012*(medium-.5),0);
        const seam=second-nearest;
        t=dry?mix(.11+medium*.1,.38+siteTint*.27+medium*.11,smooth(.012,.075,seam)):
          .26+siteTint*.24+Math.max(0,1-nearest)*.13+(localX-localY)*.09;
        color(out,t,grit);
        return;
      }
      if(wet){
        const shore=broad+.19*(medium-.5),pool=smooth(.59,.64,shore);
        t=mix(ground,.19+broad*.12,pool);
        color(out,t,grit*(1-pool*.92));
        const sheen=pool*smooth(.70,.84,noise(u+.02,v,4,coarseSeed))*.2;
        tint(out,109,113,102,sheen);
        const clods=(1-smooth(.008,.05,Math.abs(shore-.60)))*smooth(.55,.74,fine);
        tint(out,111,96,65,clods*.45);
        return;
      }
      if(snow){
        color(out,ground,grit);
        const bank=smooth(.43,.64,broad+.16*(medium-.5));
        tint(out,205+fine*31,203+fine*29,184+fine*28,bank);
        return;
      }
      if(ash){
        color(out,.19+medium*.27+broad*.12,grit*.7);
        const flake=smooth(.72,.85,fine)*smooth(.48,.66,medium);
        tint(out,168,163,148,flake*.8);
        return;
      }
      color(out,t,grit);
      if(grass){
        feature(u,v,1);
        const blade=Math.abs(localX+.28*localY+.13*localY*localY);
        const tuft=(1-smooth(.018,.044,blade))*(1-smooth(.1,.47,Math.abs(localY)));
        const secondBlade=(1-smooth(.012,.03,Math.abs(localX-.4*localY-.10)))*(1-smooth(.09,.38,Math.abs(localY+.07)));
        tint(out,132+siteTint*32,125+siteTint*28,71+siteTint*20,Math.max(tuft,secondBlade)*.86);
      }
      return;
    }
    if(pattern==='sand'){
      const wave=Math.sin(TAU*(v*(dune?12:22)+.58*broad+.19*medium));
      const ridge=wave*.055+Math.max(0,wave)*.055;
      color(out,.47+broad*.14+ridge+(medium-.5)*.065,grit*(beach?1.3:.55));
      if(beach){const pebble=smooth(.80,.90,fine)*smooth(.48,.7,medium);tint(out,104,97,79,pebble*.85);}
      return;
    }
    if(pattern==='tracks'){
      const bend=.014*Math.sin(TAU*v),a=Math.abs(u-(.255+bend)),b=Math.abs(u-(.745+bend));
      const distance=Math.min(a,b),width=wheel?.035:.095;
      const lane=1-smooth(width,width+.014,distance);
      const berm=(1-smooth(.007,.034,Math.abs(distance-width-.014)))*.15;
      const phase=fract(v*(wheel?32:17)+(u<.5?0:.42));
      const bar=1-smooth(.13,.25,Math.abs(phase-.5));
      const tread=wheel?(.035*Math.sin(TAU*(u*100+v*3))):bar*.12;
      color(out,ground+berm-lane*((wheel?.23:.18)+tread)+(medium-.5)*.03,grit*(1-lane*.4));
      return;
    }
    if(pattern==='crater'){
      let depression=0,rim=0,ejecta=0;
      for(let i=0;i<3;i++){
        const cx=i===0?.28:i===1?.78:.66,cy=i===0?.34:i===1?.79:.13,r=i===0?.22:i===1?.155:.10;
        let dx=u-cx,dy=v-cy;dx-=Math.round(dx);dy-=Math.round(dy);
        const angle=Math.atan2(dy,dx),jagged=1+.09*Math.sin(angle*5+i)+.065*Math.sin(angle*13)+.19*(medium-.5);
        const d=Math.sqrt(dx*dx+dy*dy)/(r*jagged);
        depression=Math.max(depression,1-smooth(.50,.93,d));
        rim=Math.max(rim,(1-smooth(.075,.24,Math.abs(d-1)))*(.65-.5*dx/r-.34*dy/r)*(.45+medium));
        const rays=smooth(.35,.82,Math.sin(angle*19+medium*3));
        ejecta=Math.max(ejecta,(1-smooth(1.04,1.7,d))*smooth(.55,.75,medium)*(.4+rays*.6));
      }
      color(out,ground-depression*(.21+medium*.15)+rim*.24-ejecta*.09,grit*(1+rim*.5));
      const scattered=smooth(.71,.84,fine)*clamp(rim+ejecta);
      tint(out,149,134,102,scattered*.64);
      return;
    }
    if(pattern==='gravel'||pattern==='rubble'){
      const rubble=pattern==='rubble',angular=rubble||id==='ballast-stone';feature(u,v,angular?2:1);
      const radius=(rubble?.19:.22)+siteKind*(rubble?.31:.30),edge=radius-nearest;
      const piece=smooth(-.018,.025,edge);
      const facet=rubble?(localX*.14-localY*.19):(localX-localY)*.13;
      const rock=.33+siteTint*.27+facet+medium*.10;
      const bevel=(1-smooth(.035,.10,edge))*(localY<0?.10:-.11);
      // A second, sparse population of tiny chips sits in the dusty gaps.
      const mx=u*37,my=v*37,mi=Math.floor(mx),mj=Math.floor(my),mh=hash(mi,mj,seed^877);
      const tx=fract(mx)-(.24+.52*mh),ty=fract(my)-(.24+.52*hash(mi,mj,seed^911));
      const smallD=Math.max(Math.abs(tx)*.9+Math.abs(ty)*.5,Math.abs(ty)),smallR=.04+mh*.14;
      const chip=(1-smooth(smallR*.62,smallR,smallD))*smooth(.11,.21,mh);
      const powder=.30+broad*.14+medium*.07+chip*(mh>.55?.16:-.10);
      color(out,mix(powder,rock+bevel,piece),grit*.75);
      // Brick and plaster fragments retain recognizable material among gray dust.
      if(id==='rubble-brick'){
        tint(out,126,117,98,(1-piece)*.38);
        if(siteKind>.56)tint(out,130+siteTint*35,78+siteTint*27,51+siteTint*23,piece*.58);
        else tint(out,138,130,110,piece*.28);
      }
      if(id==='debris-plaster')tint(out,203+siteTint*26,196+siteTint*23,179+siteTint*22,piece*.70);
      if(id==='rubble-charred')tint(out,48,47,41,piece*siteKind*.68);
      // A few broken faces expose a lighter irregular interior, never alpha holes.
      if(rubble&&siteKind>.68){const fracture=1-smooth(.013,.034,Math.abs(localX+.36*localY-.055));tint(out,177,162,139,fracture*piece*.28);}
      return;
    }
    if(pattern==='cobbles'){
      const y=v*8,row=Math.floor(y),fy=fract(y);
      const x=u*6+(row%2)*.5,ix=Math.floor(x),fx=fract(x);
      const stone=hash(ix%6,row,seed^37),missing=stone<.085;
      const warp=(medium-.5)*.055;
      const edge=Math.min(fx,1-fx,fy*.83,(1-fy)*.83)+warp;
      const face=smooth(.035,.085,edge)*(missing?0:1);
      const shade=(.5-fx)*.05+(.5-fy)*.10,bevel=(1-smooth(.085,.145,edge))*(fy<.5?.12:-.09);
      color(out,mix(.15+broad*.20,.36+stone*.25+medium*.08+shade+bevel,face),grit*.6);
      if(moss)tint(out,71+medium*23,82+medium*21,42+medium*12,(1-face)*smooth(.34,.62,broad)*.72);
      return;
    }
    if(pattern==='damaged-paving'){
      if(asphalt){
        feature(u+.008*(medium-.5),v+.008*(medium-.5),0);
        const seam=second-nearest;
        color(out,mix(.085,.31+broad*.16+medium*.08,smooth(.005,.030,seam)),grit*.72);
        tint(out,165,160,144,smooth(.79,.90,fine)*.42);
        return;
      }
      const n=checker?8:terra?6:3,x=u*n,y=v*n,col=Math.floor(x),row=Math.floor(y),fx=fract(x),fy=fract(y);
      const tile=hash(col,row,seed^67),edge=Math.min(fx,1-fx,fy,1-fy),chipped=edge-Math.max(0,.5-medium)*.12;
      const face=smooth(.022,.052,chipped),broken=tile<.16;
      const crackY=.23+tile*.5+(fx-.5)*(hash(col,row,seed^9)-.5)*1.3+(medium-.5)*.04;
      const crack=1-smooth(.008,.023,Math.abs(fy-crackY));
      let t=.45+tile*.16+(medium-.5)*.13;
      if(checker)t=(col+row)%2===0?.66+tile*.12:.17+tile*.10;
      if(broken)t-=smooth(crackY-.01,crackY+.01,fy)*.13;
      t=mix(.22+broad*.12,t,face)-crack*(broken?.19:.065)*face;
      color(out,t,grit*.6);
      const grime=smooth(.59,.78,broad+.15*medium);tint(out,69,62,45,grime*.52);
      return;
    }
    if(pattern==='weathered-boards'){
      const x=u*10,col=Math.floor(x),fx=fract(x),fy=fract(v+hash(col,0,seed^91));
      const board=hash(col,0,seed^33),edge=Math.min(fx,1-fx),end=Math.min(fy,1-fy);
      const longNoise=noiseXY(u,v,97,3,fineSeed),fineFiber=noiseXY(u,v,257,5,detailSeed);
      const grainWave=Math.sin(TAU*(u*143+noiseXY(u,v,17,2,fineSeed)*.75));
      const lengthGrain=(longNoise-.5)*.18+grainWave*.026+(fineFiber-.5)*.065;
      const crack=1-smooth(.008,.024,Math.abs(fx-(.26+.10*Math.sin(TAU*v*2+.4*col))));
      const split=crack*smooth(.35,.66,noiseXY(u,v,17,3,coarseSeed))*.23;
      const face=smooth(.012,.035,edge)*smooth(.004,.013,end);
      const dirty=smooth(.48,.75,broad+.15*(medium-.5));
      let t=.34+board*.23+lengthGrain+(broad-.5)*.10-split-dirty*.16;
      if(charred){
        const charcoal=noiseXY(u,v,37,11,detailSeed),charCrack=(1-smooth(.017,.050,Math.abs(Math.sin(TAU*(u*41+.22*medium)))))*smooth(.39,.64,charcoal);
        t-=smooth(.36,.65,broad)*.16+charCrack*.20;
        t+=(charcoal-.5)*.10;
      }
      if(dampBoards)t-=smooth(.44,.69,broad)*.09;
      t=mix(.07+medium*.08,t,face);
      color(out,t,grit*.42);
      if(whiteBoards){
        tint(out,96+board*38+lengthGrain*90,80+board*32+lengthGrain*80,56+board*25+lengthGrain*68,face*.75);
        const paint=smooth(.31,.60,broad+.3*(medium-.5)+grainWave*.065);
        tint(out,190+fine*25-dirty*30,190+fine*23-dirty*31,173+fine*20-dirty*31,paint*face*.93);
      }
      if(dampBoards)tint(out,62,75,42,smooth(.64,.78,broad)*.35);
      const nailX=Math.min(Math.abs(fx-.19),Math.abs(fx-.81)),nailY=Math.min(Math.abs(fy-.023),Math.abs(fy-.977));
      const nail=1-smooth(.013,.026,Math.sqrt(nailX*nailX+nailY*nailY*16));
      tint(out,41,38,30,nail*.8);
      return;
    }
    if(pattern==='damaged-plaster'){
      color(out,.47+broad*.19+(medium-.5)*.15,grit*.65);
      if(exposed){
        const peel=broad+.24*(medium-.5),bare=1-smooth(.40,.47,peel);
        const y=v*12,row=Math.floor(y),fy=fract(y),x=u*6+(row%2)*.5,fx=fract(x);
        const brick=hash(Math.floor(x)%6,row,seed^73),joint=1-smooth(.025,.063,Math.min(fx,1-fx,fy,1-fy));
        const brickR=125+brick*48+grit,brickG=61+brick*32+grit,brickB=39+brick*26+grit;
        tint(out,mix(brickR,153,joint),mix(brickG,144,joint),mix(brickB,121,joint),bare);
        const lip=(1-smooth(.006,.045,Math.abs(peel-.465)))*.19;tint(out,236,225,203,lip);
      }else if(bunker){
        const runs=noiseXY(u+.005*(medium-.5),v,43,3,fineSeed),thinRuns=noiseXY(u,v,113,5,detailSeed);
        const damp=smooth(.37,.70,broad+.15*(medium-.5)),drip=smooth(.49,.74,runs*.57+broad*.43);
        tint(out,71+medium*20,76+medium*20,62+medium*17,damp*.37+drip*.32);
        const hairline=smooth(.63,.78,thinRuns)*drip;
        tint(out,46,54,41,hairline*.46);
        tint(out,76,91,51,smooth(.67,.83,medium)*damp*.30);
        const panel=Math.min(fract(u*2),1-fract(u*2));tint(out,67,68,62,(1-smooth(.007,.017,panel))*.5);
      }else{
        const soot=smooth(.39,.77,broad+.2*(medium-.5));tint(out,40,38,34,soot*.88);
        feature(u,v,0);const cracks=(1-smooth(.006,.018,second-nearest))*smooth(.46,.63,medium);tint(out,76,68,57,cracks*.47);
      }
      return;
    }
    if(pattern==='sandbags'){
      const y=v*4,row=Math.floor(y),fy=fract(y),x=u*3+(row%2)*.5,col=Math.floor(x)%3,fx=fract(x);
      const bag=hash(col,row,seed^61),dx=(fx-.5)*2,dy=(fy-.5)*2;
      const shape=Math.pow(Math.abs(dx),4)+Math.pow(Math.abs(dy)*1.07,4),face=1-smooth(.69,.98,shape);
      const puff=.13*(1-dx*dx-dy*dy*.7),shade=-dx*.04-dy*.07;
      const weave=(Math.sin(TAU*u*171)+Math.sin(TAU*v*223))*.011;
      const wrinkle=Math.sin(TAU*(fy*8+fx*.5))*.025*smooth(.42,.9,Math.abs(dx));
      let t=.40+bag*.13+puff+shade+weave+wrinkle;
      if(id==='wet-sandbags')t-=smooth(.41,.68,broad)*.17;
      color(out,mix(.14+medium*.10,t,face),grit*.43);
      const seam=(1-smooth(.015,.043,Math.abs(shape-.61)))*face;
      const stitches=smooth(.32,.52,Math.sin(TAU*(u*51+v*43)))*seam;
      tint(out,87,73,48,seam*.23+stitches*.31);
      return;
    }
    // Military painted sheet metal: rust, scratches, oil and panel seams.
    let t=.42+broad*.12+(medium-.5)*.08;
    if(corrugated)t+=Math.sin(TAU*u*18)*.16+Math.sin(TAU*u*36+.5)*.035;
    color(out,t,grit*.42);
    const corrode=smooth(olive?.59:.41,olive?.71:.65,broad+.23*(medium-.5));
    tint(out,127+medium*54,62+medium*34,31+medium*20,corrode*.85);
    if(olive){
      const chip=smooth(.64,.72,medium+.09*Math.sin(TAU*u*11));
      tint(out,129+fine*32,131+fine*29,119+fine*25,chip*(1-corrode*.5)*.75);
    }
    if(id==='oil-stained-steel'){
      const oil=smooth(.55,.63,broad+.08*(medium-.5));tint(out,25+medium*12,30+medium*12,28+medium*10,oil*.8);
    }
    const px=fract(u*2),py=fract(v*2),seam=Math.min(px,1-px,py,1-py);
    tint(out,40,39,32,(1-smooth(.003,.011,seam))*.8);
    const nx=Math.min(Math.abs(px-.065),Math.abs(px-.935)),ny=Math.min(Math.abs(py-.065),Math.abs(py-.935));
    const bolt=Math.sqrt(nx*nx+ny*ny),ring=(1-smooth(.007,.013,Math.abs(bolt-.019)));
    tint(out,57,52,43,ring*.75);
    tint(out,150,145,126,(1-smooth(.009,.015,bolt))*.65);
    const scratch=(1-smooth(.002,.009,Math.abs(fract(u*17)-(.45+.08*Math.sin(TAU*v*2)))))*smooth(.60,.72,medium);
    tint(out,156,154,135,scratch*.47);
  };
}
