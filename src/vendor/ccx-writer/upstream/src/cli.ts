#!/usr/bin/env node
import { convert, type ConvertOptions } from './index.js';
import { parsePageDimension, type PageUnit } from './page-size.js';
import { ValueError } from './errors.js';

export function main(args=process.argv.slice(2)):number {
  const help='用法: ccx-writer IN.svg OUT.cdr|OUT.cmx [--pack | --no-pack] [--cmx16] [--uc2-compat] [--preserve-svg]\n'+
    '       [--page-width 宽度 --page-height 高度 [--page-unit mm|cm|in|pt]]\n'+
    '页面尺寸默认单位为 mm；只改变页面，图形尺寸和距页面左上角的位置保持不变。\n';
  if(args.includes('--help')||args.includes('-h')){process.stdout.write(help);return 0;}
  const options:ConvertOptions={},paths:string[]=[];let explicitPack=false,literal=false;
  let pageWidth:number|undefined,pageHeight:number|undefined,pageUnit:PageUnit|undefined;
  try{
  for(let i=0;i<args.length;i++){
    const arg=args[i];
    if(!literal&&arg==='--'){literal=true;continue;}
    if(!literal&&(arg==='--pack'||arg==='--no-pack')){
      const value=arg==='--pack';if(explicitPack&&options.pack!==value){process.stderr.write(help);return 2;}
      options.pack=value;explicitPack=true;
    }else if(!literal&&arg==='--cmx16')options.bits=16;
    else if(!literal&&arg==='--uc2-compat')options.uc2Compat=true;
    else if(!literal&&arg==='--preserve-svg')options.preserveSvg=true;
    else if(!literal&&/^--page-(?:width|height|unit)(?:=|$)/.test(arg)){
      const equal=arg.indexOf('='),flag=equal<0?arg:arg.slice(0,equal);
      const value=equal<0?args[++i]:arg.slice(equal+1);
      if(value===undefined)throw new ValueError(`${flag} 需要一个值`);
      if(flag==='--page-width')pageWidth=parsePageDimension(value);
      else if(flag==='--page-height')pageHeight=parsePageDimension(value);
      else pageUnit=value as PageUnit;
    }
    else if(!literal&&arg.startsWith('-')){process.stderr.write(help);return 2;}
    else paths.push(arg);
  }
  if(paths.length!==2){process.stderr.write(help);return 2;}
  if(pageWidth!==undefined||pageHeight!==undefined||pageUnit!==undefined){
    if(pageWidth===undefined||pageHeight===undefined)throw new ValueError('--page-width 和 --page-height 必须同时提供');
    options.pageSize={width:pageWidth,height:pageHeight,unit:pageUnit};
  }
  convert(paths[0],paths[1],options);return 0;
  }
  catch(error){
    const e=error instanceof Error?error:new Error(String(error));
    if(e.name==='NotImplementedError'){process.stderr.write(`不支持:${e.message}\n`);return 3;}
    if(e.name==='ValueError'){process.stderr.write(`${e.message}\n`);return 2;}
    process.stderr.write(`转换失败:${e.name}: ${e.message}\n`);return 1;
  }
}
process.exitCode=main();
