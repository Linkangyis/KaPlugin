import {cancelPhysicsChecks,subscribePhysicsActivity,type PhysicsActivity} from '../physics/check';
import './physics-panel.css';
export function mountPhysicsProgress(){
 const panel=document.createElement('section');panel.className='physics-progress';panel.hidden=true;panel.setAttribute('aria-label','物理计算进度');
 panel.innerHTML='<div><b>物理稳定性检查</b><button type="button" data-cancel-physics>取消计算</button></div><p class="physics-progress-project"></p><progress max="1" value="0"></progress><p class="physics-progress-message" role="status"></p><small></small>';
 document.body.append(panel);let current:PhysicsActivity|undefined,timer:ReturnType<typeof setInterval>|undefined;
 const tick=()=>{if(current){const elapsed=(performance.now()-current.startedAt)/1000;panel.querySelector('small')!.textContent=`已用时 ${elapsed.toFixed(1)} 秒${current.progress.colliderCount===undefined?'':` · ${current.progress.colliderCount} 个碰撞体`} · 原设计保持不变`;}};
 panel.querySelector('button')!.onclick=()=>{if(current)cancelPhysicsChecks(current.projectId);};
 const unsubscribe=subscribePhysicsActivity(jobs=>{current=jobs[0];panel.hidden=!current;if(!current){clearInterval(timer);timer=undefined;return;}
   panel.querySelector('.physics-progress-project')!.textContent=current.projectName;panel.querySelector('progress')!.value=current.progress.ratio;panel.querySelector('.physics-progress-message')!.textContent=current.progress.message;
   tick();if(!timer)timer=setInterval(tick,100);
 });
 return ()=>{clearInterval(timer);unsubscribe();panel.remove();};
}
