// SVG frontend port of UniConvertor / ccx_writer. AGPL-3.0-or-later.
// Browser adaptation: explicit Buffer import, with no global mutation.
import { Buffer } from 'buffer/index.js';
import * as geom from './geometry.js';
import type {Point, Path, Trafo} from './geometry.js';
import {SVG_COLORS} from './svg-colors.js';
import {ValueError} from './errors.js';

export const asciiStrip = (s:string):string => s.replace(/^[ \t\n\r\v\f]+|[ \t\n\r\v\f]+$/g, '');
export const byteSlice = (s:string, start:number, stop?:number):string => Buffer.from(s,'utf8').slice(start,stop).toString('utf8');
export const clone = <T>(v:T):T => structuredClone(v);
export function pyFloat(value:string | number): number {
  if (typeof value === 'number') return value;
  const s = asciiStrip(value);
  if (/^[+-]?(?:inf(?:inity)?|nan)$/i.test(s)) return /nan/i.test(s) ? NaN : s.startsWith('-') ? -Infinity : Infinity;
  if (!/^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(s)) throw new ValueError(`could not convert string to float: ${JSON.stringify(value)}`);
  return Number(s);
}
export const NORMAL:Trafo = [1,0,0,1,0,0];
export function parseSvgPoints(s:string):Point[] {
  s=s.replace(/ +/g,' ').replace(/-/g,',-').replace(/e,-/g,'e-').replace(/, ,/g,',').replace(/ /g,',');
  let parts=s.replace(/,,/g,',').split(',');
  if (!parts[0]) parts=parts.slice(1);
  const out:Point[]=[];
  for (let i=0;i<parts.length;i+=2) try {out.push([pyFloat(parts[i]),pyFloat(parts[i+1])]);} catch {}
  return out;
}
export function parseSvgCoords(s:string):number[]|null {
  s=asciiStrip(s).replace(/,/g,' ').replace(/-/g,' -').replace(/e -/g,'e-');
  s=asciiStrip(s).replace(/ +/g,' ');
  if (!s) return null;
  const parts:string[]=[];
  for (const p of s.split(' ')) {
    const split=p.split('.');
    if (split.length>2) parts.push(split.slice(0,2).join('.'),...split.slice(2).map(v=>'.'+v));
    else parts.push(p);
  }
  return parts.map(pyFloat);
}

export function parseSvgColor(s:string,alpha=1,current=''):any[] {
  let out=clone(SVG_COLORS.black); out[2]=alpha;
  if (s==='currentColor' && current) s=current;
  if (!s) throw new ValueError('empty SVG color');
  if (s[0]==='#') {
    if (s.includes('icc-color')) {
      const vals=s.split('icc-color(')[1].replace(/\)/g,'').split(',');
      if(vals.length===5) try{return ['CMYK',vals.slice(1).map(pyFloat),alpha,''];}catch{}
    } else if (s.includes('device-cmyk')) {
      const vals=s.split('device-cmyk(')[1].replace(/\)/g,'').split(',');
      if([3,4].includes(vals.length)) try {const cv=vals.slice(1).map(pyFloat);if(cv.length===3){cv.push(0);return ['CMYK',cv,alpha,''];}}catch{}
    }
    s=s.split(' ')[0];
    try {
      const b=Buffer.from(s,'utf8');
      const vals=b.length===4?[b.subarray(1,2).toString().repeat(2),b.subarray(2,3).toString().repeat(2),b.subarray(3,4).toString().repeat(2)]:[b.subarray(1,3).toString(),b.subarray(3,5).toString(),b.subarray(5).toString()];
      const rgb=vals.map(v=>{v=asciiStrip(v).replace(/^([+-])[ \t\n\r\v\f]+/,'$1');if(!/^[+-]?(?:0[xX])?[0-9a-fA-F]+$/.test(v))throw new Error();return parseInt(v,16)/255;});
      out=['RGB',rgb,alpha,''];
    }catch{}
  } else if(s.startsWith('rgb(')) {
    const vals=s.slice(4).split(')')[0].split(',');
    if(vals.length===3) out=['RGB',vals.map(v=>{v=asciiStrip(v);const pct=v.includes('%');let n=pyFloat(v.replace(/%/g,''));n=Math.min(pct?100:255,Math.max(0,n));return n/(pct?100:255);}),alpha,''];
  } else if(s in SVG_COLORS) {out=clone(SVG_COLORS[s]);out[2]=alpha;}
  return out;
}

// A small, non-executing Python 2 expression interpreter reproduces the legacy
// transform parser, including classic integer division and octal literals.
type Num = number | bigint;
type Ast = any[];
function tokenize(src:string):string[] {
  src=src.replace(/\r\n?/g,'\n');if(!src.endsWith('\n'))src+='\n';
  const result:string[]=[];
  let i=0,level=0,atbol=true;
  while(i<src.length) {
    if(atbol){atbol=false;let col=0;while(i<src.length&&' \t\f'.includes(src[i])){col=src[i]===' '?col+1:src[i]==='\t'?(Math.floor(col/8)+1)*8:0;i++;}if(i>=src.length)break;if(src[i]!=='#'&&src[i]!=='\n'&&level===0&&col!==0)throw new Error('unexpected indent');}
    const c=src[i];
    if(/[ \t\f]/.test(c)){i++;continue;}
    if(c==='\n'){i++;atbol=true;if(level===0)result.push('\n');continue;}
    if(c==='#'){while(i<src.length&&src[i]!=='\n')i++;continue;}
    const sub=src.slice(i);
    const number=/^(?:0[xX][0-9a-fA-F]+[lL]?|0[oO][0-7]+[lL]?|0[bB][01]+[lL]?|(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?[lLjJ]?)/.exec(sub);
    if(number){result.push(number[0]);i+=number[0].length;continue;}
    const name=/^[a-zA-Z_][a-zA-Z_0-9]*/.exec(sub);
    if(name){result.push(name[0]);i+=name[0].length;continue;}
    if('(),=+-*/'.includes(c) && !['**','//','==','+=','-=','*=','/='].includes(src.slice(i,i+2))) {if(c==='(')level++;if(c===')')level--;result.push(c);i++;continue;}
    throw new Error('invalid syntax');
  }
  return result;
}
class ExprParser {
  i=0;
  constructor(public tokens:string[]){}
  peek(){return this.tokens[this.i]??'';}
  take(){return this.tokens[this.i++];}
  expect(s:string){if(this.take()!==s)throw new Error('invalid syntax');}
  file():[string[],Ast][]{const statements:[string[],Ast][]=[];while(this.peek()){if(this.peek()==='\n'){this.take();continue;}const lists=[this.list()];while(this.peek()==='='){this.take();lists.push(this.list());}const targets=lists.slice(0,-1).map(v=>{if(v[0]!=='name')throw new Error('invalid assignment');return v[1];});statements.push([targets,lists.at(-1)!]);this.expect('\n');}return statements;}
  list():Ast {const first=this.expr();if(this.peek()!==',')return first;const args=[first];while(this.peek()===','){this.take();if(!this.peek()||!/^([A-Za-z_0-9.(+-])/.test(this.peek()))break;args.push(this.expr());}return ['tuple',args];}
  expr():Ast {let a=this.term();while(this.peek()==='+'||this.peek()==='-'){a=['bin',this.take(),a,this.term()];}return a;}
  term():Ast {let a=this.factor();while(this.peek()==='*'||this.peek()==='/'){a=['bin',this.take(),a,this.factor()];}return a;}
  factor():Ast {if(this.peek()==='+'||this.peek()==='-')return ['unary',this.take(),this.factor()];let a=this.atom();while(this.peek()==='('){this.take();const args:Ast[]=[];while(this.peek()!==')'){args.push(this.expr());if(this.peek()===',')this.take();else break;}this.expect(')');a=['call',a,args];}return a;}
  atom():Ast {const tok=this.take();if(tok==='('){if(this.peek()===')'){this.take();return ['tuple',[]];}const a=this.list();this.expect(')');return a;}if(/^[a-zA-Z_]/.test(tok??''))return ['name',tok];if(!tok)throw new Error();if(/[jJ]$/.test(tok))return ['complex',Number(tok.slice(0,-1))];let n=tok.replace(/[lL]$/,'');if(/^0[0-9]+$/.test(n)){if(/[89]/.test(n))throw new Error();n='0o'+n.slice(1);}if(/^(?:0[xX]|0[oO]|0[bB])/.test(n)||!/[.eE]/.test(n))return ['num',BigInt(n)];return ['num',Number(n)];}
}
function real(value:any):number {if(typeof value!=='number'&&typeof value!=='bigint')throw new Error('a float is required');const n=Number(value);if(typeof value==='bigint'&&!Number.isFinite(n))throw new Error('integer too large to convert to float');return n;}
const funcs:Record<string,(...args:any[])=>any>={
  trafo_matrix:(...args)=>{if(args.length!==6)throw new Error();return args as Trafo;},
  trafo_translate:(...a)=>{if(a.length<1||a.length>2)throw new Error();return [1,0,0,1,a[0],a[1]??0];},
  trafo_scale:(...a)=>{if(a.length<1||a.length>2)throw new Error();return [a[0],0,0,a[1]??a[0],0,0];},
  trafo_rotate:(...a)=>{if(a.length<1||a.length>3)throw new Error();const angle=real(a[0]);if(Math.abs(angle)===Infinity)throw new Error('math domain error');return geom.trafo_rotate_grad(angle,real(a[1]??0),real(a[2]??0));},
  trafo_skewX:(...a)=>{if(a.length>1)throw new Error();const angle=real(a[0]??0);if(Math.abs(angle)===Infinity)throw new Error('math domain error');return [1,0,Math.tan(Math.PI*angle/180),1,0,0];},
  trafo_skewY:(...a)=>{if(a.length>1)throw new Error();const angle=real(a[0]??0);if(Math.abs(angle)===Infinity)throw new Error('math domain error');return [1,Math.tan(Math.PI*angle/180),0,1,0,0];},
};
function binOp(op:string,l:any,r:any):any {
  if(l?.complex||r?.complex){const a=l?.complex?l:{complex:true,re:real(l),im:0},b=r?.complex?r:{complex:true,re:real(r),im:0};if(op==='+')return {complex:true,re:a.re+b.re,im:a.im+b.im};if(op==='-')return {complex:true,re:a.re-b.re,im:a.im-b.im};if(op==='*')return {complex:true,re:a.re*b.re-a.im*b.im,im:a.re*b.im+a.im*b.re};const den=b.re*b.re+b.im*b.im;if(!den)throw new Error();return {complex:true,re:(a.re*b.re+a.im*b.im)/den,im:(a.im*b.re-a.re*b.im)/den};}
  if(typeof l==='bigint'&&typeof r==='bigint') {if(op==='+')return l+r;if(op==='-')return l-r;if(op==='*')return l*r;if(!r)throw new Error();const d=l/r;return l%r!==0n&&((l<0n)!==(r<0n))?d-1n:d;}
  l=real(l);r=real(r);if(op==='+')return l+r;if(op==='-')return l-r;if(op==='*')return l*r;if(!r)throw new Error();return l/r;
}
function evalAst(a:Ast,vars:Record<string,any>):any {
  if(a[0]==='num')return a[1];
  if(a[0]==='complex')return {complex:true,re:0,im:a[1]};
  if(a[0]==='tuple')return a[1].map((v:Ast)=>evalAst(v,vars));
  if(a[0]==='name'){if(a[1] in vars)return vars[a[1]];if(!(a[1] in funcs))throw new Error('unknown name');return funcs[a[1]];}
  if(a[0]==='unary'){const v=evalAst(a[2],vars);if(v?.complex)return a[1]==='-'?{complex:true,re:-v.re,im:-v.im}:v;if(typeof v!=='bigint'&&typeof v!=='number')throw new Error();return a[1]==='-'?-v:v;}
  if(a[0]==='call'){const f=evalAst(a[1],vars);return f(...a[2].map((v:Ast)=>evalAst(v,vars)));}
  const spine:Ast[]=[];while(a[0]==='bin'){spine.push(a);a=a[2];}let value=evalAst(a,vars);for(const b of spine.reverse())value=binOp(b[1],value,evalAst(b[3],vars));return value;
}
export function getSvgTrafo(s:string):Trafo {
  let trafo:Trafo=[...NORMAL];
  for(let tr of s.split(') ').reverse()) {
    tr=(tr+')').replace(/, /g,',').replace(/ /g,',').replace(/\)\)/g,')');
    let mat:any;
    try {const p=new ExprParser(tokenize('tr=trafo_'+tr));const statements=p.file(),vars:Record<string,any>={};for(const [targets,value] of statements){const v=evalAst(value,vars);for(const target of targets)vars[target]=v;}mat=vars.tr;}catch{continue;}
    // Cairo validates the result outside the source evaluation's catch block.
    if(!Array.isArray(mat)||mat.length!==6)throw new Error('invalid Cairo matrix');
    trafo=geom.multiply_trafo(trafo,mat.map(real) as Trafo);
  }
  return trafo;
}

const add=(a:Point,b:Point):Point=>[a[0]+b[0],a[1]+b[1]];
const sub=(a:Point,b:Point):Point=>[a[0]-b[0],a[1]-b[1]];
const mult=(a:Point,k:number):Point=>[a[0]*k,a[1]*k];
const base=(p:any):Point=>p.length===2?[...p] as Point:[...p[p.length-1]] as Point;
export function parseSvgPath(pathcmds:string):Path[] {
  pathcmds=pathcmds.replace(/ +/g,' ');
  const cmds:[string,number[]|null][]=[];
  let last='',lastIndex=0;
  for(let i=0;i<pathcmds.length;i++)if('MmZzLlHhVvCcSsQqTtAa'.includes(pathcmds[i])){if(last)cmds.push([last,parseSvgCoords(pathcmds.slice(lastIndex+1,i))]);last=pathcmds[i];lastIndex=i;}
  cmds.push([last,parseSvgCoords(pathcmds.slice(lastIndex+1))]);
  const paths:Path[]=[];let path:any=null,cpoint:any=[],lastCmd='M',lastQuad:Point|null=null;
  for(const [cmd,coords] of cmds){
    if(!cmd)throw new ValueError('invalid path data');
    const vals=coords??[];const rel=cmd===cmd.toLowerCase();const key=cmd.toLowerCase();
    const point=(i:number):Point=>{if(i+1>=vals.length)throw new Error();return [vals[i],vals[i+1]];};
    const cubic=(p1:Point,p2:Point,p3:Point)=>{path[1].push([p1,p2,p3,0]);cpoint=[p1,p2,p3];};
    if(key==='m'){if(path)paths.push(path);path=[[],[],0];for(let i=0;i<vals.length;i+=2){let p=point(i);if(cpoint.length&&rel)p=add(base(cpoint),p);if(!path[0].length)path[0]=p;else path[1].push(p);cpoint=p;}}
    else if(key==='z'){const p=base(cpoint);if(!geom.is_equal_points(p,path[0],8))path[1].push([...path[0]]);path[2]=1;cpoint=[...path[0]];}
    else if(key==='l'){for(let i=0;i<vals.length;i+=2){let p=point(i);if(rel)p=add(base(cpoint),p);path[1].push(p);cpoint=p;}}
    else if(key==='h'||key==='v'){for(const val of vals){const [x,y]=base(cpoint);cpoint=key==='h'?[rel?val+x:val,y]:[x,rel?val+y:val];path[1].push(cpoint);}}
    else if(key==='c'){for(let i=0;i<vals.length;i+=6){const p=base(cpoint),ps=[point(i),point(i+2),point(i+4)].map(v=>rel?add(p,v):v);cubic(ps[0],ps[1],ps[2]);}}
    else if(key==='s'){for(let i=0;i<vals.length;i+=4){let q=cpoint,p=cpoint;if(cpoint.length>2){q=cpoint[1];p=cpoint[2];}const p1=sub(add(p,p),q);let p2=point(i),p3=point(i+2);if(rel){p2=add(base(cpoint),p2);p3=add(base(cpoint),p3);}cubic(p1,p2,p3);}}
    else if(key==='q'||key==='t'){
      if(key==='t'&&(!'QqTt'.includes(lastCmd)||lastQuad===null))lastQuad=base(cpoint);
      for(let i=0;i<vals.length;i+=key==='q'?4:2){const p=base(cpoint);let q:Point,p3:Point;if(key==='q'){q=point(i);p3=point(i+2);if(rel){q=add(p,q);p3=add(p,p3);}}else {q=sub(mult(p,2),lastQuad!);p3=point(i);if(rel)p3=add(p,p3);}const p1=add(mult(p,1/3),mult(q,2/3)),p2=add(mult(p3,1/3),mult(q,2/3));cubic(p1,p2,p3);lastQuad=q;}
    } else if(key==='a'){
      for(let i=0;i<vals.length;i+=7){if(i+6>=vals.length)throw new Error();cpoint=base(cpoint);let [rx,ry,xrot,large,sweep,x,y]=vals.slice(i,i+7);rx=Math.abs(rx);ry=Math.abs(ry);if(rel){x+=cpoint[0];y+=cpoint[1];}if(cpoint[0]===x&&cpoint[1]===y)continue;if(!rx||!ry){path[1].push([x,y]);continue;}let rev=false;let vector:Point[]=[[...cpoint] as Point,[x,y]];if(sweep){vector=[[x,y],[...cpoint] as Point];rev=true;}cpoint=[x,y];let dir=geom.trafo_rotate_grad(-xrot),r:number;if(rx>ry){dir=geom.multiply_trafo(dir,[1,0,0,rx/ry,0,0]);r=rx;}else{dir=geom.multiply_trafo(dir,[ry/rx,0,0,1,0,0]);r=ry;}vector=geom.apply_trafo_to_points(vector,dir) as Point[];const len=geom.distance(vector[0],vector[1]);if(len>2*r)r=len/2;const mp=geom.midpoint(vector[0],vector[1]);const pv=geom.apply_trafo_to_points(vector,geom.trafo_rotate(Math.PI/2,mp[0],mp[1])) as Point[];const k=Math.sqrt(r*r-len*len/4);const center=geom.midpoint(mp,pv[large?1:0],2*k/len);const a1=geom.get_point_angle(vector[0],center),a2=geom.get_point_angle(vector[1],center),da=a2-a1;let start=a1,end=a2;if(large?(-Math.PI>=da||da<=Math.PI):(-Math.PI<=da||da>=Math.PI)){start=a2;end=a1;rev=!rev;}let pth=geom.get_circle_paths(start,end,0)[0];if(rev)pth=geom.reverse_path(pth);let points:any=pth[1];for(const p of points)if(p.length===3)p.push(0);points=geom.apply_trafo_to_points(points,[1,0,0,1,-.5,-.5]);points=geom.apply_trafo_to_points(points,[2*r,0,0,2*r,0,0]);points=geom.apply_trafo_to_points(points,[1,0,0,1,center[0],center[1]]);points=geom.apply_trafo_to_points(points,geom.invert_trafo(dir));path[1].push(...points);}
    }
    lastCmd=cmd;
  }
  if(path)paths.push(path);return paths;
}
