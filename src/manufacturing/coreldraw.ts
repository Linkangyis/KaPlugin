import type {CutLayout,Project} from '../core/types';
import {EditorError} from '../core/types';
import {checkedSheetManufacturing,offsetProfile,placementPoint} from './model';

/** The user-supplied writer emits Corel's CDRX exchange container, not a modern CDR document. */
export const CDR_FORMAT={supported:true,native:false,container:'RIFF/CDRX',encoding:'32-bit CMX/CCX',writer:'ccx-writer-ts 0.2.0',units:'mm',cutLayer:'CUT',containsRegistration:false,containsLabels:false} as const;

/** Only actual cutting contours enter the converter: no print labels or registration marks. */
export function sheetCorelSVG(project:Project,layout:CutLayout,sheet:number):string {
 const m=checkedSheetManufacturing(project,layout,sheet),paths:string[]=[];
 for(const placed of layout.placements.filter(p=>p.sheet===sheet)){
  const part=project.parts.find(p=>p.id===placed.partId);
  if(!part)throw new EditorError('INVALID_REFERENCE','CDR 刀线引用了不存在的零件',{partId:placed.partId});
  const rings=offsetProfile(part,m.process==='laser'?m.kerf/2:0);
  paths.push(`<path d="${rings.map(ring=>'M'+ring.map(point=>placementPoint(part,placed,point).map(n=>+n.toFixed(4)).join(',')).join('L')+'Z').join(' ')}"/>`);
 }
 return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${m.sheetWidth}mm" height="${m.sheetHeight}mm" viewBox="0 0 ${m.sheetWidth} ${m.sheetHeight}"><g id="CUT" inkscape:groupmode="layer" inkscape:label="CUT" fill="none" stroke="#ff0000" stroke-width="0.01">${paths.join('')}</g></svg>`;
}

export async function sheetCDR(project:Project,layout:CutLayout,sheet:number):Promise<Uint8Array<ArrayBuffer>> {
 const m=checkedSheetManufacturing(project,layout,sheet);
 try{
  const source=sheetCorelSVG(project,layout,sheet),{convertSvg}=await import('../vendor/ccx-writer/browser');
  const output=convertSvg(source,{pack:true,pageSize:{width:m.sheetWidth,height:m.sheetHeight,unit:'mm'}}),bytes=new Uint8Array(output);
  const view=new DataView(bytes.buffer),ascii=(start:number,end:number)=>String.fromCharCode(...bytes.subarray(start,end));
  if(bytes.length<12||ascii(0,4)!=='RIFF'||ascii(8,12)!=='CDRX'||view.getUint32(4,true)+8!==bytes.length)throw new Error('转换器没有返回完整的 CDRX 文件');
  return bytes;
 }catch(error){throw new EditorError('CDR_EXPORT_FAILED',`第 ${sheet+1} 板 CDR 转换失败：${error instanceof Error?error.message:String(error)}`,{sheet,format:CDR_FORMAT});}
}
