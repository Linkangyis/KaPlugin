// Derived from ccx_writer.svg_translators (AGPL-3.0-or-later).
// This parser never executes input as JavaScript or Python.
import { NotImplementedError } from './errors.js';
import { py2Names } from './py2names.js';

type Tok = { kind: string; text: string; extra?: string };
type Expr = { kind: string; tok?: Tok; name?: string; op?: string; left?: Expr; right?: Expr };
class SyntaxFailure extends Error {}
class SubsetFailure extends Error {}
class EvalFailure extends Error {}
const keywords = new Set('and as assert break class continue def del elif else except exec finally for from global if import in is lambda not or pass print raise return try while with yield'.split(' '));
const binary = new Set('* / // % ** << >> & | ^ < > == != <> <= >= = and or in is if else'.split(' '));
const unary = new Set(['+', '-', '~', 'not']);
const badInside = new Set('assert break class continue def del elif except exec finally from global import pass print raise return try while with as ; @ += -= *= /= //= %= &= |= ^= <<= >>= **='.split(' '));
const badSeparator = new Set([...binary].filter(x => !['*', '**', 'in'].includes(x)).concat(','));
const isOp = (t: Tok | undefined, xs: string[]) => !!t && t.kind === 'op' && xs.includes(t.text);
const match = (t: Tok, set: Set<string>) => ['op', 'name'].includes(t.kind) && set.has(t.text);
const opener = (t: Tok) => isOp(t, ['(', '[', '{']);
const closer = (t: Tok) => isOp(t, [')', ']', '}']);
const operand = (t: Tok) => ['num', 'str'].includes(t.kind) || t.kind === 'name' && !keywords.has(t.text);
function unsupported(s: string, reason: string): never {
  throw new NotImplementedError(`stroke-dasharray=${JSON.stringify(s)}:原版会把它当 Python 2 代码 exec 求值,${reason};移植版不执行代码,无法给出与原版一致的结果`);
}
function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  const at = (n: number) => src[n] ?? '\0';
  const inChars = (n: number, chars: string) => chars.includes(at(n));
  const stringEnd = (q: number): number => {
    const quote = src[q], triple = src.slice(q + 1, q + 3) === quote.repeat(2);
    let k = q + (triple ? 3 : 1);
    while (k < src.length) {
      if (src[k] === '\\') { k += 2; continue; }
      if (triple ? src.slice(k, k + 3) === quote.repeat(3) : src[k] === quote) return k + (triple ? 3 : 1);
      if (!triple && src[k] === '\n') throw new SyntaxFailure();
      k++;
    }
    throw new SyntaxFailure();
  };
  while (i < src.length) {
    const c = src[i];
    if (' \t\f'.includes(c)) { i++; continue; }
    if (c === '\n') { toks.push({kind:'nl',text:c}); i++; continue; }
    if (c === '#') {
      const end = src.indexOf('\n', i);
      if (end < 0) { toks.push({kind:'comment_eof',text:src.slice(i)}); break; }
      i = end; continue;
    }
    if (c === '\\') { if (at(i + 1) !== '\n') throw new SyntaxFailure(); i += 2; continue; }
    if (/[a-zA-Z_]/.test(c)) {
      let j = i;
      if ('bBuU'.includes(c)) { j++; if (inChars(j, 'rR')) j++; }
      else if ('rR'.includes(c)) j++;
      if (j > i && inChars(j, '\"\'')) { const end = stringEnd(j); toks.push({kind:'str',text:src.slice(i,end)}); i=end; }
      else { j=i+1; while (/[a-zA-Z0-9_]/.test(at(j))) j++; toks.push({kind:'name',text:src.slice(i,j)}); i=j; }
      continue;
    }
    if ('\"\''.includes(c)) { const end=stringEnd(i); toks.push({kind:'str',text:src.slice(i,end)}); i=end; continue; }
    if (/[0-9]/.test(c) || c === '.' && /[0-9]/.test(at(i+1))) {
      let j=i, kind='int', next='';
      if (c === '.') next='fraction';
      else if (c === '0') {
        j++;
        if (at(j)==='.') next='fraction';
        else if (inChars(j,'jJ')) next='imag';
        else if (inChars(j,'xXoObB')) {
          const prefix=at(j).toLowerCase(); j++;
          const chars=prefix==='x'?'0123456789abcdefABCDEF':prefix==='o'?'01234567':'01';
          if (!inChars(j,chars)) throw new SyntaxFailure();
          while(inChars(j,chars)) j++;
          kind=prefix==='x'?'hex':prefix==='o'?'oct':'bin';
        } else {
          while(inChars(j,'01234567')) j++;
          let invalid=false;
          while(inChars(j,'0123456789')) { invalid=true; j++; }
          if(at(j)==='.') next='fraction';
          else if(inChars(j,'eE')) next='exponent';
          else if(inChars(j,'jJ')) next='imag';
          else if(invalid) throw new SyntaxFailure();
          else kind='oldoct';
        }
        if(!next && inChars(j,'lL')) j++;
      } else {
        while(inChars(j,'0123456789')) j++;
        if(inChars(j,'lL')) j++;
        else if(at(j)==='.') next='fraction';
        else if(inChars(j,'eE')) next='exponent';
        else if(inChars(j,'jJ')) next='imag';
      }
      if(next==='fraction') {
        kind='float'; j++; while(inChars(j,'0123456789')) j++;
        next=inChars(j,'eE')?'exponent':inChars(j,'jJ')?'imag':'';
      }
      if(next==='exponent') {
        kind='float'; j++; if(inChars(j,'+-')) j++;
        if(!inChars(j,'0123456789')) throw new SyntaxFailure();
        while(inChars(j,'0123456789')) j++;
        next=inChars(j,'jJ')?'imag':'';
      }
      if(next==='imag') { kind='imag'; j++; }
      toks.push({kind:'num',text:src.slice(i,j),extra:kind}); i=j; continue;
    }
    const three=src.slice(i,i+3), two=src.slice(i,i+2);
    if(['<<=','>>=','**=','//='].includes(three)) { toks.push({kind:'op',text:three}); i+=3; }
    else if(['==','!=','<>','<=','<<','>=','>>','+=','-=','*=','**','/=','//','|=','%=','&=','^='].includes(two)) { toks.push({kind:'op',text:two}); i+=2; }
    else if('()[]{}:,;+-*/|&<>=.%`^~@'.includes(c)) { toks.push({kind:'op',text:c}); i++; }
    else throw new SyntaxFailure();
  }
  return toks;
}
class Parser {
  pos=0; depth=0; toks: Tok[];
  constructor(toks:Tok[]) { this.toks=toks.filter(t=>t.kind!=='nl'); }
  peek() { return this.toks[this.pos]; }
  op(...xs:string[]) { return isOp(this.peek(),xs); }
  take() { return this.toks[this.pos++]; }
  enter() { if(++this.depth>40) throw new SubsetFailure(); }
  parse():Expr[] {
    const items:Expr[]=[];
    if(this.peek()) { items.push(this.arith()); while(this.op(',')) {this.take(); if(!this.peek()) break; items.push(this.arith());} }
    if(this.peek()) throw new SubsetFailure(); return items;
  }
  arith():Expr { return this.chain(()=>this.term(),['+','-']); }
  term():Expr { return this.chain(()=>this.factor(),['*','/','//','%']); }
  chain(next:()=>Expr,ops:string[]):Expr {
    let left=next(), count=0;
    while(this.op(...ops)) {if(++count>200) throw new SubsetFailure(); const op=this.take().text; left={kind:'bin',op,left,right:next()};}
    return left;
  }
  factor():Expr {
    if(this.op('+','-','~')) { const op=this.take().text; this.enter(); const right=this.factor(); this.depth--; return {kind:'unary',op,right}; }
    const tok=this.peek(); if(!tok) throw new SubsetFailure();
    if(tok.kind==='num') {this.take(); return {kind:'num',tok};}
    if(tok.kind==='name'&&!keywords.has(tok.text)) {
      this.take();
      if(this.op('(')) { this.take(); this.enter(); if(!this.op(')')) {this.arith(); while(this.op(',')) {this.take(); if(this.op(')')) break; this.arith();}} if(!this.op(')')) throw new SubsetFailure(); this.take(); this.depth--; }
      return {kind:'name',name:tok.text};
    }
    if(this.op('(')) {this.take();this.enter();const node=this.arith();if(!this.op(')'))throw new SubsetFailure();this.take();this.depth--;return node;}
    throw new SubsetFailure();
  }
}
function certainSyntaxError(toks:Tok[]):boolean {
  const stack=['[']; let early=false, prev:Tok|undefined={kind:'op',text:'['};
  const seq=toks.slice(); if(seq.at(-1)?.kind!=='comment_eof') seq.push({kind:'op',text:']',extra:'END'});
  for(const tok of seq) {
    if(tok.kind==='comment_eof') return !!stack.length;
    if(tok.kind==='nl') {if(early) prev=undefined;continue;}
    if(!early) {
      if(match(tok,badInside)) return true;
      if(prev) {
        if(operand(tok)&&(operand(prev)||closer(prev))&&!(prev.kind==='str'&&tok.kind==='str')) return true;
        if((match(prev,binary)||match(prev,unary))&&(closer(tok)||isOp(tok,[',']))) return true;
        if((opener(prev)||isOp(prev,[',']))&&match(tok,badSeparator)) return true;
      }
    }
    if(opener(tok)) stack.push(tok.text);
    else if(closer(tok)) {if(stack.at(-1)!==({')':'(',']':'[','}':'{'} as Record<string,string>)[tok.text]) return true;stack.pop();if(!stack.length&&tok.extra!=='END')early=true;}
    prev=tok;
  }
  return !!stack.length;
}
function floorDiv(a:bigint,b:bigint):bigint { if(!b) throw new EvalFailure(); const q=a/b,r=a%b; return r!==0n&&(a<0n)!==(b<0n)?q-1n:q; }
function bin(op:string,a:number|bigint,b:number|bigint):number|bigint {
  if(typeof a==='bigint'&&typeof b==='bigint') {
    if(op==='+') return a+b; if(op==='-')return a-b;if(op==='*')return a*b;
    const q=floorDiv(a,b);return op==='%'?a-q*b:q;
  }
  const x=Number(a),y=Number(b);
  if(typeof a==='bigint'&&!Number.isFinite(x)||typeof b==='bigint'&&!Number.isFinite(y))throw new EvalFailure();
  if(op==='+')return x+y;if(op==='-')return x-y;if(op==='*')return x*y;
  if(y===0)throw new EvalFailure();if(op==='/')return x/y;
  let mod=x%y;
  let div=(x-mod)/y;
  if(mod!==0) {if((y<0)!==(mod<0)){mod+=y;div-=1;}}
  else mod=y<0?-0:0;
  if(op==='%')return mod;
  if(div!==0) {const f=Math.floor(div);return div-f>0.5?f+1:f;}
  return x/y<0?-0:0;
}
function evaluate(node:Expr,s:string):number|bigint {
  if(node.kind==='num') {
    const t=node.tok!;
    if(t.extra==='imag')unsupported(s,`其中 ${t.text} 是复数字面量`);
    if(t.extra==='float')return Number(t.text);
    const d=t.text.replace(/[lL]$/,''); return BigInt(t.extra==='oldoct'?'0o'+d:d);
  }
  if(node.kind==='name') {if(py2Names.has(node.name!))unsupported(s,`名字 ${node.name} 在原版 exec 命名空间里查得到`);throw new EvalFailure();}
  if(node.kind==='unary') {const x=evaluate(node.right!,s);if(node.op==='-')return -x;if(node.op==='+')return x;if(typeof x!=='bigint')throw new EvalFailure();return ~x;}
  const spine:Expr[]=[];
  while(node.kind==='bin'){spine.push(node);node=node.left!;}
  let value=evaluate(node,s);
  for(const n of spine.reverse())value=bin(n.op!,value,evaluate(n.right!,s));
  return value;
}
export function parseCompatDashArray(s:string):number[] {
  if(s.includes('\0'))return [];
  let toks:Tok[];
  try {toks=tokenize(s.replace(/\r\n?/g,'\n'));}catch(e){if(e instanceof SyntaxFailure)return [];throw e;}
  let items:Expr[];
  try{items=new Parser(toks).parse();}catch(e){if(!(e instanceof SubsetFailure))throw e;if(certainSyntaxError(toks))return [];unsupported(s,'且它可能是合法的 Python 2 表达式');}
  try{return items.map(n=>{const x=evaluate(n,s);const result=Number(x);if(typeof x==='bigint'&&!Number.isFinite(result))throw new EvalFailure();return result;});}catch(e){if(e instanceof EvalFailure)return [];throw e;}
}
