// Native port of ccx_writer.svgprep. Copyright (C) 2026 SharkFoto.
// AGPL-3.0-or-later; ElementTree's ASCII serialization is preserved.
import { readFileSync, writeFileSync } from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { ValueError } from './errors.js';
import { decodeSvgBytes } from './svg-encoding.js';

const SVG='http://www.w3.org/2000/svg', XL='http://www.w3.org/1999/xlink';
const q=(tag:string)=>`{${SVG}}${tag}`;
interface Element {tag:string; attrs:Map<string,string>; children:Element[]; text:string; tail:string;}
export type PreparationStats = [uses:number, dropped:number, styles:number, paths:number, empty:number];
const expanded=(n:globalThis.Element|Attr)=>n.namespaceURI?`{${n.namespaceURI}}${n.localName}`:n.nodeName;
function parse(source:string):Element {
  const errors:string[]=[];
  const doc=new DOMParser({errorHandler:{warning:m=>errors.push(String(m)),error:m=>errors.push(String(m)),fatalError:m=>errors.push(String(m))}}).parseFromString(source,'application/xml');
  if(errors.length||!doc.documentElement)throw new ValueError(`invalid XML: ${errors[0]??'missing root element'}`);
  function convert(node:globalThis.Element):Element {
    const el:Element={tag:expanded(node),attrs:new Map(),children:[],text:'',tail:''};
    for(let i=0;i<node.attributes.length;i++){const a=node.attributes.item(i)!;if(a.namespaceURI!=='http://www.w3.org/2000/xmlns/')el.attrs.set(expanded(a),a.value);}
    for(let child=node.firstChild;child;child=child.nextSibling){
      if(child.nodeType===1)el.children.push(convert(child as globalThis.Element));
      else if(child.nodeType===3||child.nodeType===4){const last=el.children.at(-1);if(last)last.tail+=child.nodeValue??'';else el.text+=child.nodeValue??'';}
    }
    return el;
  }
  return convert(doc.documentElement);
}
function* iter(root:Element):Generator<Element>{yield root;for(const c of root.children)yield* iter(c);}
function parents(root:Element):Map<Element,Element>{const result=new Map<Element,Element>();for(const p of iter(root))for(const c of p.children)result.set(c,p);return result;}
function clone(e:Element):Element{return {...e,attrs:new Map(e.attrs),children:e.children.map(clone)};}
function remove(p:Element,e:Element){const i=p.children.indexOf(e);if(i>=0)p.children.splice(i,1);}
const textEscape=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const attrEscape=(s:string)=>textEscape(s).replace(/"/g,'&quot;').replace(/\r/g,'&#13;').replace(/\n/g,'&#10;').replace(/\t/g,'&#09;');
function serialize(root:Element):string {
  const namespaces=new Map<string,string>(),names=new Map<string,string>();
  const register=(name:string)=>{
    if(names.has(name))return;
    if(name.startsWith('{')){
      const end=name.lastIndexOf('}'),uri=name.slice(1,end),local=name.slice(end+1);
      let prefix=namespaces.get(uri);
      if(prefix===undefined){prefix=uri===SVG?'':uri===XL?'xlink':uri==='http://www.w3.org/XML/1998/namespace'?'xml':`ns${namespaces.size}`;if(prefix!=='xml')namespaces.set(uri,prefix);}
      names.set(name,prefix?`${prefix}:${local}`:local);
    }else names.set(name,name);
  };
  for(const e of iter(root)){register(e.tag);for(const key of e.attrs.keys())register(key);}
  function write(e:Element,isRoot=false):string {
    let s='<'+names.get(e.tag);
    if(isRoot)for(const [uri,prefix]of [...namespaces].sort((a,b)=>a[1]<b[1]?-1:a[1]>b[1]?1:0))s+=` xmlns${prefix?':'+prefix:''}="${attrEscape(uri)}"`;
    for(const [k,v]of e.attrs)s+=` ${names.get(k)}="${attrEscape(v)}"`;
    if(e.text||e.children.length)s+='>'+textEscape(e.text)+e.children.map(c=>write(c)).join('')+`</${names.get(e.tag)}>`;
    else s+=' />';
    return s+textEscape(e.tail);
  }
  return [...write(root,true)].map(c=>c.codePointAt(0)!>127?`&#${c.codePointAt(0)};`:c).join('');
}
function pyFloat(s:string):number {
  const value=s.trim();if(!/^[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|inf(?:inity)?|nan)$/i.test(value))throw new ValueError(`could not convert string to float: '${s}'`);
  if(/^[+-]?inf/i.test(value))return value.startsWith('-')?-Infinity:Infinity;return Number(value);
}
function general(x:number):string {
  if(Number.isNaN(x))return 'nan';if(!Number.isFinite(x))return x<0?'-inf':'inf';if(Object.is(x,-0))return '-0';
  const [mantissa,exp]=x.toExponential(5).split('e'),exponent=Number(exp);
  if(exponent<-4||exponent>=6)return mantissa.replace(/\.?0+$/,'')+'e'+(exponent<0?'-':'+')+Math.abs(exponent).toString().padStart(2,'0');
  return x.toFixed(Math.max(0,5-exponent)).replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
}
function flattenTree(root:Element):[number,number] {
  const ids=new Map<string,Element>();for(const e of iter(root)){const id=e.attrs.get('id');if(id)ids.set(id,e);}
  let count=0;
  for(let pass=0;pass<6;pass++){
    const parent=parents(root),uses=[...iter(root)].filter(e=>e.tag===q('use'));if(!uses.length)break;
    for(const u of uses){
      const p=parent.get(u);if(!p)continue;
      const ref=(u.attrs.get(`{${XL}}href`)||u.attrs.get('href')||'').replace(/^#+/,'');
      const target=ids.get(ref),index=p.children.indexOf(u);remove(p,u);if(!target)continue;
      const g:Element={tag:q('g'),attrs:new Map(),children:[],text:'',tail:''};
      const tf=u.attrs.get('transform')?[u.attrs.get('transform')!]:[];
      const x=pyFloat(u.attrs.get('x')||'0'),y=pyFloat(u.attrs.get('y')||'0');if(x||y)tf.push(`translate(${general(x)} ${general(y)})`);
      if(tf.length)g.attrs.set('transform',tf.join(' '));
      for(const key of ['style','fill','stroke','fill-opacity','stroke-width'])if(u.attrs.has(key))g.attrs.set(key,u.attrs.get(key)!);
      g.children=([q('symbol'),q('g')].includes(target.tag)?target.children:[target]).map(clone);
      p.children.splice(index,0,g);count++;
    }
  }
  const parent=parents(root),drop=[...iter(root)].filter(e=>[q('symbol'),q('clipPath'),q('mask')].includes(e.tag));
  for(const e of drop){const p=parent.get(e);if(p)remove(p,e);}
  for(const e of iter(root)){e.attrs.delete('clip-path');e.attrs.delete('mask');const st=e.attrs.get('style');if(st&&(st.includes('clip-path')||st.includes('mask')))e.attrs.set('style',st.replace(/(clip-path|mask)\s*:[^;]*;?/g,''));}
  return [count,drop.length];
}
function roundEven(n:number):number{const low=Math.floor(n),fraction=n-low;return fraction>0.5?low+1:fraction<0.5?low:low%2===0?low:low+1;}
export function fixD(d:string):string {
  let value=d.trim(),prev:string|undefined;
  while(prev!==value){prev=value;value=value.replace(/[Mm]\s*[-+.\deE]+[\s,]+[-+.\deE]+\s*(?=[Mm]|$)/g,'').trim();}
  return value;
}
function normalizeTree(root:Element):[number,number,number] {
  const parent=parents(root);let styles=0,paths=0,empty=0;
  for(const e of [...iter(root)]){
    const st=e.attrs.get('style');e.attrs.delete('style');
    if(st){styles++;for(const decl of st.split(';')){const i=decl.indexOf(':');if(i>=0){const k=decl.slice(0,i).trim(),v=decl.slice(i+1).trim();if(k&&v)e.attrs.set(k,v);}}}
    for(const key of ['fill','stroke','stop-color']){const val=e.attrs.get(key);if(val&&val.includes('rgb('))e.attrs.set(key,val.replace(/rgb\(\s*([^)]*)\)/g,(_,body:string)=>{
      const vals=body.split(',').slice(0,3).map(s=>s.trim());if(vals.length!==3)throw new TypeError('not enough arguments for format string');
      return '#'+vals.map(v=>{const x=v.endsWith('%')?pyFloat(v.slice(0,-1))*2.55:pyFloat(v);if(!Number.isFinite(x))throw new ValueError('cannot convert float NaN or infinity to integer');return Math.max(0,Math.min(255,roundEven(x))).toString(16).padStart(2,'0');}).join('');
    }));}
    if(e.tag===q('path')&&e.attrs.has('d')){
      const d=fixD(e.attrs.get('d')!);if(d!==e.attrs.get('d'))paths++;
      if(!/[LlCcQqAaHhVvSsTtZz]/.test(d)){const p=parent.get(e);if(p){remove(p,e);empty++;}continue;}
      e.attrs.set('d',d);
    }
  }
  return [styles,paths,empty];
}
export function flatten(src:string,dst:string):[number,number]{const tree=parse(decodeSvgBytes(readFileSync(src))),stats=flattenTree(tree);writeFileSync(dst,serialize(tree));return stats;}
export function normalize(src:string,dst:string):[number,number,number]{const tree=parse(decodeSvgBytes(readFileSync(src))),stats=normalizeTree(tree);writeFileSync(dst,serialize(tree));return stats;}
export function prepareSvg(source:string):{svg:string;stats:PreparationStats}{
  const tree=parse(source),flat=flattenTree(tree);
  // Python serializes and reparses between passes, including attribute whitespace.
  const normalized=parse(serialize(tree)),rest=normalizeTree(normalized);
  return {svg:serialize(normalized),stats:[...flat,...rest]};
}
export function prepare(src:string,dst:string):PreparationStats {const {svg,stats}=prepareSvg(decodeSvgBytes(readFileSync(src)));writeFileSync(dst,svg);return stats;}
