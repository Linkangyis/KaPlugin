// SVG-to-SK2 frontend port of UniConvertor / ccx_writer. AGPL-3.0-or-later.
import {DOMParser} from '@xmldom/xmldom';
import * as geom from './geometry.js';
import type {Path, Point, Trafo, BBox} from './geometry.js';
import type {Curve, Group, Layer, ShapeNode, Style, SvgDocument} from './types.js';
import {asciiStrip, byteSlice, clone, pyFloat, NORMAL, getSvgTrafo, parseSvgColor, parseSvgPath, parseSvgPoints} from './svg-utils.js';
import {parseCompatDashArray} from './py2dash.js';
import {NotImplementedError, ValueError} from './errors.js';
import {XmlParseError} from './xml-error.js';

export {parseSvgPath, parseSvgColor, parseSvgPoints, getSvgTrafo} from './svg-utils.js';
export interface SvgOptions {uc2_compat?:boolean; svg_dpi?:number; preserveSvg?:boolean;}
interface XmlNode {tag:string;attrs:Record<string,string>;children:XmlNode[];text?:string;}
const SVG_STYLE:Record<string,string>={opacity:'1',fill:'black','fill-rule':'nonzero','fill-opacity':'1',stroke:'none','stroke-width':'1','stroke-linecap':'butt','stroke-linejoin':'miter','stroke-miterlimit':'4','stroke-dasharray':'none','stroke-dashoffset':'0','stroke-opacity':'1','font-family':'Sans','font-style':'normal','font-weight':'normal','font-size':'12','text-align':'start','text-anchor':'start'};
const CM=72/2.54,MM=CM/10;
const units=(val:string)=>['px','pc','pt','mm','cm','in','ft','m'].find(u=>val.endsWith(u))??'px';
function runtimeError(name:string,message:string):never {const error=new Error(message);error.name=name;throw error;}
function check<T>(map:Record<string,T>,key:string):T {if(!(key in map))runtimeError('KeyError',key);return map[key];}

function readXml(svg:string):{root:XmlNode;ids:Map<string,XmlNode>} {
  const invalidXmlCharacter=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/u;
  if(invalidXmlCharacter.test(svg))throw new XmlParseError('not well-formed (invalid token)');
  // Expat expands internal general entities, but never resolves external ones.
  // xmldom intentionally does not read a DTD, so reproduce that input step here.
  const declarations=new Map<string,string>();
  const doctype=/<!DOCTYPE\s[^>\[]*(?:\[([\s\S]*?)\]\s*)?>/.exec(svg);
  if(doctype?.[1]){
    const declaration=/<!ENTITY\s+([A-Za-z_:][\w:.-]*)\s+(?:"([^"]*)"|'([^']*)'|(?:SYSTEM|PUBLIC)\s+(?:"[^"]*"|'[^']*')(?:\s+(?:"[^"]*"|'[^']*'))?)\s*>/g;
    for(const match of doctype[1].matchAll(declaration))if(!declarations.has(match[1]))declarations.set(match[1],match[2]??match[3]??'');
    let expansionSize=0;
    const expand=(s:string,stack:string[]=[]):string=>s.replace(/&([A-Za-z_:][\w:.-]*);/g,(raw,name:string)=>{
      if(!declarations.has(name))return raw;
      if(stack.includes(name))throw new XmlParseError('recursive entity reference');
      const value=expand(declarations.get(name)!,stack.concat(name));expansionSize+=value.length;
      if(expansionSize>16*1024*1024)throw new XmlParseError('XML entity expansion limit exceeded');
      return value;
    });
    const expression=/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE\s[^>\[]*(?:\[[\s\S]*?\]\s*)?>/g;
    let pos=0,expanded='';for(const match of svg.matchAll(expression)){expanded+=expand(svg.slice(pos,match.index))+(match[0].startsWith('<!DOCTYPE')?'':match[0]);pos=match.index!+match[0].length;}svg=expanded+expand(svg.slice(pos));
  }
  const errors:string[]=[];
  const dom=new DOMParser({errorHandler:{warning:(message:string)=>errors.push(message),error:(message:string)=>errors.push(message),fatalError:(message:string)=>errors.push(message)}}).parseFromString(svg,'image/svg+xml');
  if(errors.length||!dom.documentElement)throw new XmlParseError(errors[0]??'Invalid SVG XML');
  for(let node=dom.firstChild;node;node=node.nextSibling)if(node.nodeType===3&&asciiStrip(node.nodeValue??''))throw new XmlParseError('junk after document element');
  const ids=new Map<string,XmlNode>();
  const read=(n:any):XmlNode=>{
    if(n.nodeType===3||n.nodeType===4){if(invalidXmlCharacter.test(n.nodeValue))throw new XmlParseError('reference to invalid character number');return {tag:'',attrs:{},children:[],text:n.nodeValue};}
    const a:Record<string,string>={};for(let i=0;i<(n.attributes?.length??0);i++){const at=n.attributes.item(i);if(invalidXmlCharacter.test(at.value))throw new XmlParseError('reference to invalid character number');a[at.name]=asciiStrip(at.value);}
    const node:XmlNode={tag:n.tagName.startsWith('svg:')?n.tagName.slice(4):n.tagName,attrs:a,children:[]};
    if('id' in a)ids.set(a.id,node);
    for(let c=n.firstChild;c;c=c.nextSibling)if([1,3,4].includes(c.nodeType))node.children.push(read(c));
    return node;
  };
  return {root:read(dom.documentElement),ids};
}

class SvgTranslator {
  root:XmlNode;ids:Map<string,XmlNode>;options:SvgOptions;
  dpi:number;mapping:Record<string,number>;doc:SvgDocument;layer:Layer;
  trafo:Trafo=[...NORMAL];userSpace:number[]=[];
  classes:Record<string,Record<string,string>>={};currentColor='';styleOpts:Record<string,any>={};layerCount=0;depth=0;
  constructor(svg:string,options:SvgOptions){
    const {root,ids}=readXml(svg);this.root=root;this.ids=ids;this.options=options;
    let svgDpi=options.svg_dpi??0;if(!svgDpi&&'width' in root.attrs&&!['px','pc'].includes(units(root.attrs.width)))svgDpi=90;
    this.dpi=svgDpi?svgDpi/72:1;this.mapping={px:1/this.dpi,pt:1,pc:15/this.dpi,mm:MM,cm:CM,in:72,m:100*CM};
    this.doc={layers:[],width:0,height:0,metadata:[]};this.layer=this.newLayer();this.doc.layers=[this.layer];
  }
  newLayer(name=''):Layer {this.layerCount++;return {name:name||`Layer ${this.layerCount}`,children:[]};}
  size(s:string):number|null {if(!s)return null;const u=units(s);return pyFloat(s.split(u).join(''))*check(this.mapping,u)*this.dpi;}
  attrSize(node:XmlNode,key:string,fallback=0):number {return key in node.attrs?this.size(node.attrs[key]) as number:fallback;}
  translate():SvgDocument {
    const named=this.root.children.find(n=>n.tag==='sodipodi:namedview');
    const documentUnits=named?(named.attrs['inkscape:document-units']??'px'):units(this.root.attrs.width??'');
    if(!['px','pc','pt','mm','cm','m','in','ft'].includes(documentUnits))runtimeError('KeyError',documentUnits);
    this.page();
    for(const node of this.root.children)this.object(this.layer,node,this.trafo,this.levelStyle(this.root,SVG_STYLE));
    if(this.doc.layers.length>1&&!this.layer.children.length)this.doc.layers=this.doc.layers.filter(l=>l!==this.layer);
    for(const layer of this.doc.layers)for(const node of layer.children)this.update(node);
    return this.doc;
  }
  page(){
    const a=this.root.attrs;let w=0,h=0;let box:number[]=[];
    if('viewBox' in a){const v=a.viewBox.replace(/,/g,' ').replace(/  /g,' ');box=v.split(/[ \t\n\r\v\f]+/).filter(Boolean).map(s=>this.size(s) as number);}
    if('width' in a){if(!a.width)runtimeError('IndexError','string index out of range');if(!a.width.endsWith('%'))w=this.size(a.width) as number;else if(box.length)w=box[2];if('height' in a&&!a.height)runtimeError('IndexError','string index out of range');if('height' in a&&!a.height.endsWith('%'))h=this.size(a.height) as number;else if(box.length)h=box[3];}
    else if(box.length){w=box[2];h=box[3];}
    if(!w)w=this.size('210mm')!;if(!h)h=this.size('297mm')!;
    this.doc.width=w/this.dpi;this.doc.height=h/this.dpi;
    this.trafo=[1/this.dpi,0,0,1/this.dpi,0,0];this.userSpace=[0,0,w,h];
    this.trafo=geom.multiply_trafo([1,0,0,-1,-w/2,h/2],this.trafo);
    if(box.length){if(box.length<4)runtimeError('IndexError','list index out of range');if(!box[2]||!box[3])runtimeError('ZeroDivisionError','float division by zero');let xx=w/box[2],yy=h/box[3];if(a['xml:space']==='preserve')xx=yy=Math.min(xx,yy);let tr:Trafo=[xx,0,0,yy,0,0];tr=geom.multiply_trafo([1,0,0,1,-box[0],-box[1]],tr);this.trafo=geom.multiply_trafo(tr,this.trafo);this.userSpace=box;}
  }
  levelTrafo(node:XmlNode,trafo:Trafo):Trafo {let tr:Trafo=[...NORMAL];if(node.tag==='use'){if('x' in node.attrs)tr[4]+=pyFloat(node.attrs.x);if('y' in node.attrs)tr[5]+=pyFloat(node.attrs.y);}if('transform' in node.attrs)tr=geom.multiply_trafo(tr,getSvgTrafo(node.attrs.transform));return geom.multiply_trafo(tr,trafo);}
  levelStyle(node:XmlNode,input:Record<string,string>):Record<string,string>{
    const a=node.attrs;if('color' in a&&a.color!=='inherit')this.currentColor=a.color;
    const style={...input};for(const key of Object.keys(SVG_STYLE))if(key in a&&a[key]!=='inherit')style[key]=a[key];
    const apply=(key:string,value:string)=>{if(key==='opacity'&&key in input)style[key]=Number((pyFloat(value)*pyFloat(input[key])).toPrecision(12)).toString();else style[key]=value;};
    if('class' in a)for(const name of a.class.split(' '))if(name in this.classes)for(const [key,value] of Object.entries(this.classes[name]))apply(key,value);
    if('style' in a)for(const item of a.style.split(';')){const vals=item.split(':');if(vals.length===2)apply(asciiStrip(vals[0]),asciiStrip(vals[1]));}
    return style;
  }
  dasharray(s:string):number[]{const tokens=s.trim().split(/[\s,]+/).filter(Boolean);if(!tokens.length||['none','inherit'].includes(tokens[0]))return [];let vals:number[]=[];for(const t of tokens){if(t.endsWith('%'))return [];try{const n=this.size(t);if(n===null||n<0||!Number.isFinite(n))return [];vals.push(n);}catch{return [];}}if(!vals.some(Boolean))return [];if(vals.length%2)vals=vals.concat(vals);return vals.filter((_,i)=>i%2).some(Boolean)?vals:[];}
  defId(value:string):string{if(value.length>3&&value.slice(0,3)==='url'){const val=byteSlice(value,5).split(')')[0];return this.ids.has(val)?val:'';}if(value.startsWith('#')&&this.ids.has(value.slice(1)))return value.slice(1);return '';}
  sk2Style(node:XmlNode,input:Record<string,string>):Style {
    const out:Style=[[],[],[],[]],style=this.levelStyle(node,input);this.styleOpts={};
    if(style.display==='none'||['hidden','collapse'].includes(style.visibility))return out;
    if(style.fill!=='none'){
      const rule=check({nonzero:0,evenodd:1},style['fill-rule']),fill=style.fill.replace(/"/g,''),alpha=pyFloat(style['fill-opacity'])*pyFloat(style.opacity),id=this.defId(fill);
      if(id){out[0]=this.parseDef(this.ids.get(id)!);if(out[0].length){out[0][0]=rule;if(out[0][1]===1)for(const stop of out[0][2][2])stop[1][2]*=alpha;}if('grad-trafo' in this.styleOpts)this.styleOpts['fill-grad-trafo']=[...this.styleOpts['grad-trafo']];}
      else out[0]=[rule,0,parseSvgColor(fill,alpha,this.currentColor)];
    }
    if(style.stroke!=='none'){
      const stroke=style.stroke.replace(/"/g,'');let width=this.size(style['stroke-width']);if(!this.options.uc2_compat&&width===null)width=this.size('1');if(this.options.uc2_compat){if(width===null)throw new Error('invalid stroke width');width/=this.dpi;}
      const cap=check({butt:1,round:2,square:3},style['stroke-linecap']),join=check({miter:0,round:1,bevel:2},style['stroke-linejoin']),limit=pyFloat(style['stroke-miterlimit']),alpha=pyFloat(style['stroke-opacity'])*pyFloat(style.opacity);
      let dash:number[]=[];if(style['stroke-dasharray']!=='none'){dash=this.options.uc2_compat?parseCompatDashArray(style['stroke-dasharray']):this.dasharray(style['stroke-dasharray']);if(!this.options.uc2_compat&&!width)dash=[];}if(dash.length){if(!width)throw new Error('division by zero');dash=dash.map(n=>n/width!);}
      const id=this.defId(stroke);
      if(id){const fill=this.parseDef(this.ids.get(id)!);if(fill.length){fill[0]=0;if(fill[1]===1)for(const stop of fill[2][2])stop[1][2]*=alpha;this.styleOpts['stroke-fill']=fill;this.styleOpts['stroke-fill-color']=fill[2][2][0][1];out[1]=[0,width,parseSvgColor('black'),dash,cap,join,limit,0,1,[]];if('grad-trafo' in this.styleOpts)this.styleOpts['stroke-grad-trafo']=[...this.styleOpts['grad-trafo']];}}
      else out[1]=[0,width,parseSvgColor(stroke,alpha,this.currentColor),dash,cap,join,limit,0,1,[]];
    }
    return out;
  }
  stops(nodes:XmlNode[]):any[]{const result:any[]=[];for(const node of nodes){if(node.tag!=='stop')continue;const a=node.attrs;let offset=pyFloat(a.offset.endsWith('%')?a.offset.slice(0,-1):a.offset);if(a.offset.endsWith('%'))offset/=100;let alpha='stop-opacity' in a?pyFloat(a['stop-opacity']):1,color=a['stop-color']??'black';if('style' in a){const style:Record<string,string>={};for(const item of a.style.split(';')){const vals=item.split(':');if(vals.length===2)style[asciiStrip(vals[0])]=asciiStrip(vals[1]);}if('stop-opacity' in style)alpha=pyFloat(style['stop-opacity']);if('stop-color' in style)color=asciiStrip(style['stop-color']);}result.push([offset,parseSvgColor(color,alpha,this.currentColor)]);}return result;}
  parseDef(node:XmlNode):any[]{
    const a=node.attrs;if('color' in a&&a.color!=='inherit')this.currentColor=a.color;
    if(!['linearGradient','radialGradient'].includes(node.tag))return [];
    let stops:any[]=[];
    if('xlink:href' in a){const id=byteSlice(a['xlink:href'],1);if(this.ids.has(id)){stops=this.parseDef(this.ids.get(id)!)[2][2];if(!stops.length)return [];}}
    else if(node.children.length){stops=this.stops(node.children);if(!stops.length)return [];}else return [];
    let vector:Point[];
    if(node.tag==='linearGradient')vector=[[this.attrSize(node,'x1'),this.attrSize(node,'y1')],[this.attrSize(node,'x2',this.userSpace[2]),this.attrSize(node,'y2')]];
    else {const cx=this.attrSize(node,'cx',this.userSpace[2]/2+this.userSpace[0]),cy=this.attrSize(node,'cy',this.userSpace[3]/2+this.userSpace[1]),r=this.attrSize(node,'r',this.userSpace[2]/2+this.userSpace[0]);vector=[[cx,cy],[cx+r,cy]];}
    if('gradientTransform' in a)this.styleOpts['grad-trafo']=getSvgTrafo(a.gradientTransform);
    const extend=({pad:1,reflect:3,repeat:2} as Record<string,number>)[a.spreadMethod]??1;
    return [0,1,[node.tag==='linearGradient'?0:1,vector,stops,extend]];
  }
  css(node:XmlNode){const items=node.children.filter(n=>n.text!==undefined).map(n=>asciiStrip(n.text!)).filter(Boolean).join(' ');if(!items.includes('.'))return;for(const item of items.split('.').slice(1)){if(!item.includes('{'))continue;const sections=item.split('{');if(sections.length!==2)throw new Error();const [name,body]=sections;const style:Record<string,string>={};for(const decl of body.replace(/}/g,'').split(';')){const vals=decl.split(':');if(vals.length===2)style[asciiStrip(vals[0])]=asciiStrip(vals[1]);}this.classes[asciiStrip(name)]=style;}}
  curve(paths:Path[],trafo:Trafo,style:Style,strokeTrafo:Trafo|null=null):Curve{return {kind:'curve',paths,trafo,style,strokeTrafo,bbox:[0,0,0,0]};}
  group(container=false):Group {return {kind:'group',children:[],bbox:[0,0,0,0],...(container?{container:true}:{})};}
  clip(node:XmlNode):Group|null {
    if(node.tag!=='clipPath'||!node.children.length)return null;
    const group=this.group(true),style=this.levelStyle(this.root,SVG_STYLE);for(const child of node.children)this.object(group,child,[...NORMAL],style);if(!group.children.length)return null;
    const paths:Path[][]=[];for(const child of group.children){this.update(child);if(child.kind!=='curve')throw new Error('group cannot convert to curve');paths.push(geom.apply_trafo_to_paths(child.paths,child.trafo));}
    if(paths.length>1)throw new NotImplementedError('<clipPath> 含多个子对象不支持:需要 libgeom.fuse_paths 合并剪裁路径;路径布尔运算不支持:原 libgeom/shaping.py(依赖 cairo 光栅判点 + 交点求解),ccx_writer 未移植');
    if(!paths[0].length)return null;group.children=[this.curve(paths[0],[...NORMAL],[[],[],[],[]])];return group;
  }
  getClip(node:XmlNode):Group|null {if(!('clip-path' in node.attrs))return null;const id=asciiStrip(byteSlice(node.attrs['clip-path'],5,-1));return this.ids.has(id)?this.clip(this.ids.get(id)!):null;}
  append(parent:Layer|Group,node:XmlNode,obj:Curve,trafo:Trafo,style:Style){
    obj.strokeTrafo=[...trafo];
    if(style[1].length&&'stroke-fill' in this.styleOpts)throw new NotImplementedError('渐变/图案描边转轮廓不支持:需要 libgeom.stroke_to_curve(原 libgeom/contour.py + shaping.py 布尔运算),ccx_writer 未移植');
    const container=this.getClip(node);if(container){(container.children[0] as Curve).trafo=[...trafo];container.children.push(obj);parent.children.push(container);}else parent.children.push(obj);
  }
  object(parent:Layer|Group,node:XmlNode,trafo:Trafo,style:Record<string,string>){
    if(node.attrs.display==='none')return;
    if(this.depth++>1000){this.depth--;throw new ValueError('SVG reference recursion limit');}
    try {
      const a=node.attrs;
      if(node.tag==='defs'){for(const child of node.children)if(child.tag==='style')this.css(child);return;}
      if(['sodipodi:namedview','sodipodi:guide','linearGradient','radialGradient','pattern','clipPath'].includes(node.tag))return;
      if(node.tag==='style'){this.css(node);return;}
      if(node.tag==='text')throw new NotImplementedError('文字需在上游先转曲线(如 inkscape --export-text-to-path);ccx_writer 不带 pango');
      if(node.tag==='image')throw new NotImplementedError('位图不支持:CMX v1 写出器不写位图');
      if(node.tag==='use'){const tr=this.levelTrafo(node,trafo),st=this.levelStyle(node,style);if('xlink:href' in a){const id=byteSlice(a['xlink:href'],1);if(this.ids.has(id))this.object(parent,this.ids.get(id)!,tr,st);}return;}
      if(node.tag==='g'){
        const tr=this.levelTrafo(node,trafo),st=this.levelStyle(node,style);
        if(a['inkscape:groupmode']==='layer'){const name=a['inkscape:label']??`Layer ${this.doc.layers.length}`;if(!this.layer.children.length)this.doc.layers=this.doc.layers.filter(l=>l!==this.layer);this.layer=this.newLayer(name);this.doc.layers.push(this.layer);for(const child of node.children)this.object(this.layer,child,tr,st);this.layer=this.newLayer();this.doc.layers.push(this.layer);return;}
        if(!('inkscape:groupmode' in a)&&'clip-path' in a){const c=this.getClip(node);if(c){(c.children[0] as Curve).trafo=[...tr];for(const child of node.children)this.object(c,child,tr,st);if(c.children.length>1){parent.children.push(c);return;}}}
        if(!node.children.length)return;const group=this.group();for(const child of node.children)this.object(group,child,tr,st);if(group.children.length)parent.children.push(group.children.length===1?group.children[0]:group);return;
      }
      if(!['rect','circle','ellipse','line','polyline','polygon','path'].includes(node.tag)){if(node.children.length){const group=this.group(),tr=this.levelTrafo(node,trafo),st=this.levelStyle(node,style);for(const child of node.children)this.object(group,child,tr,st);if(group.children.length)parent.children.push(group);}return;}
      const st=this.sk2Style(node,style);let tr=this.levelTrafo(node,trafo),obj:Curve;
      if(node.tag==='rect'){
        const x=this.attrSize(node,'x'),y=this.attrSize(node,'y');let w=this.attrSize(node,'width'),h=this.attrSize(node,'height');if(!w||!h)return;
        let rx='rx' in a?this.size(a.rx):null,ry='ry' in a?this.size(a.ry):null;if(rx===null&&ry!==null)rx=ry;else if(ry===null&&rx!==null)ry=rx;if(!rx||!ry)rx=ry=null;
        let corners=[0,0,0,0];if(rx!==null){rx=Math.abs(rx);ry=Math.abs(ry!);if(rx>w/2)rx=w/2;if(ry>h/2)ry=h/2;if(!ry)throw new Error();const coeff=rx/ry;w=w/coeff;let tmp:Trafo=[1,0,0,1,-x,-y];tmp=geom.multiply_trafo(tmp,[coeff,0,0,1,0,0]);tmp=geom.multiply_trafo(tmp,[1,0,0,1,x,y]);tr=geom.multiply_trafo(tmp,tr);corners=new Array(4).fill(2*ry/Math.min(w,h));}
        obj=this.curve(geom.get_rect_paths([x,y],w,h,corners),tr,st);
      } else if(node.tag==='circle'||node.tag==='ellipse'||(node.tag==='path'&&a['sodipodi:type']==='arc')){
        const arc=node.tag==='path',prefix=arc?'sodipodi:':'';const cx=this.attrSize(node,prefix+'cx'),cy=this.attrSize(node,prefix+'cy'),rx=this.attrSize(node,node.tag==='circle'?'r':prefix+'rx'),ry=node.tag==='circle'?rx:this.attrSize(node,prefix+'ry');if(!arc&&(!rx||!ry))return;
        const angle1=arc&&'sodipodi:start' in a?pyFloat(a['sodipodi:start']):0,angle2=arc&&'sodipodi:end' in a?pyFloat(a['sodipodi:end']):0,kind=arc?(a['sodipodi:open']==='true'?0:2):1;
        obj=this.curve(geom.get_circle_paths(angle1,angle2,kind),geom.multiply_trafo([2*rx,0,0,2*ry,cx-rx,cy-ry],tr),st);
        if(this.options.preserveSvg&&!arc)obj.ellipse={center:[cx,cy],radii:[rx,ry],trafo:[...tr]};
      } else if(node.tag==='line')obj=this.curve([[[this.attrSize(node,'x1'),this.attrSize(node,'y1')],[[this.attrSize(node,'x2'),this.attrSize(node,'y2')]],0]],tr,st);
      else if(node.tag==='polyline'||node.tag==='polygon'){if(!('points' in a))return;const pts=parseSvgPoints(a.points);if(pts.length<(node.tag==='polygon'?3:2))return;if(node.tag==='polygon')pts.push([...pts[0]]);obj=this.curve([[pts[0],pts.slice(1),node.tag==='polygon'?1:0]],tr,st);}
      else {if(!('d' in a))return;const paths=parseSvgPath(a.d);if(!paths.length)return;obj=this.curve(paths,tr,st);}
      this.append(parent,node,obj,tr,st);
    }catch(e){if(e instanceof NotImplementedError)throw e;/* Python translator skips malformed objects. */}
    finally {this.depth--;}
  }
  update(node:ShapeNode){
    if(node.kind==='curve'){const path=geom.create_cpath(node.paths);geom.apply_trafo(path,node.trafo);node.bbox=geom.get_cpath_bbox(path);}
    else {for(const child of node.children)this.update(child);if(node.children.length){node.bbox=[...node.children[0].bbox] as BBox;if(!node.container)for(const child of node.children.slice(1))node.bbox=geom.sum_bbox(node.bbox,child.bbox);}}
  }
}

export function parseSvg(svg:string, options:SvgOptions={}):SvgDocument {return new SvgTranslator(svg,options).translate();}
