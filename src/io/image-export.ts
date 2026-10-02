import {EditorError,type Project} from '../core/types';
import {SnapshotRenderer} from '../render/snapshot';
import {imageRenderProject,type planImage} from './image-plan';

/** The same rendering/encoding path is used by saved files and explicit MCP previews. */
export async function renderImage(project:Project,plan:ReturnType<typeof planImage>,progress:(message:string,ratio?:number)=>void=()=>{}){
  let canvas:HTMLCanvasElement|undefined;
  const renderer=new SnapshotRenderer(imageRenderProject(project,plan.metadata.partIds));
  try{
    progress(`正在渲染 ${plan.width} × ${plan.height}…`,.15);
    canvas=await renderer.render(plan);
    progress(`正在编码 ${plan.format.toUpperCase()}…`,.8);
    const image=await new Promise<Blob>((resolve,reject)=>canvas!.toBlob(blob=>blob?resolve(blob):reject(new EditorError('IMAGE_ENCODE_FAILED','图片编码失败，请降低分辨率后重试')),plan.mimeType,plan.quality));
    if(image.type!==plan.mimeType)throw new EditorError('IMAGE_FORMAT_UNSUPPORTED','当前浏览器不支持所选图片格式，请改用 PNG');
    return image;
  }finally{if(canvas)canvas.width=canvas.height=1;renderer.dispose();}
}
