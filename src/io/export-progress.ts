export interface ExportActivity {
  id:number; projectId:string; projectName:string; title:string; startedAt:number;
  message:string; ratio?:number;
}
const active=new Map<number,ExportActivity>(),listeners=new Set<(jobs:ExportActivity[])=>void>();
let nextId=0;
const snapshot=()=>[...active.values()].map(job=>({...job}));
const notify=()=>{for(const listener of listeners)try{listener(snapshot());}catch{/* Observers cannot interrupt file generation or saving. */}};
export function subscribeExportActivity(listener:(jobs:ExportActivity[])=>void){listeners.add(listener);try{listener(snapshot());}catch{}return ()=>{listeners.delete(listener);};}
/** A ratio describes the current named stage. Undefined means work without a measurable count. */
export function beginExportProgress(project:{id:string;name:string},title:string){
  const id=++nextId;
  active.set(id,{id,projectId:project.id,projectName:project.name,title,startedAt:performance.now(),message:'准备导出…'});notify();
  return {
    update(message:string,ratio?:number){const job=active.get(id);if(!job)return;job.message=message;job.ratio=typeof ratio==='number'&&Number.isFinite(ratio)?Math.max(0,Math.min(1,ratio)):undefined;notify();},
    finish(){if(active.delete(id))notify();}
  };
}
