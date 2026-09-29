import {createIcons,MousePointer2,Move,RotateCw,Maximize2,RectangleHorizontal,Hexagon,CircleDot,Puzzle,Grid2X2,CircleHelp,Play,Pause,Layers2,Diamond,X} from 'lucide';
const icons={MousePointer2,Move,RotateCw,Maximize2,RectangleHorizontal,Hexagon,CircleDot,Puzzle,Grid2X2,CircleHelp,Play,Pause,Layers2,Diamond,X};
function put(selector:string,name:string){document.querySelectorAll<HTMLElement>(selector).forEach(node=>{if(node.dataset.uiIcon===name&&node.querySelector('svg'))return;node.dataset.uiIcon=name;node.innerHTML=`<i data-lucide="${name}" aria-hidden="true"></i>`;});}
function paint(){createIcons({icons,attrs:{'stroke-width':1.5,width:16,height:16}});document.querySelectorAll('svg[data-lucide]').forEach(svg=>svg.removeAttribute('data-lucide'));}
export function installEditorIcons(){
  for(const [tool,name]of Object.entries({select:'mouse-pointer-2',translate:'move',rotate:'rotate-cw',scale:'maximize-2'}))put(`.tool-rail [data-tool="${tool}"]`,name);
  for(const [action,name]of Object.entries({'add-rectangle':'rectangle-horizontal','draw-polygon':'hexagon','add-hole':'circle-dot','connect-pair':'puzzle',pack:'grid-2-x2',help:'circle-help'}))put(`.tool-rail [data-action="${action}"]`,name);
  put('#dialog-x,#output-close','x');paint();
}
export function updateTreeIcons(){put('.part-kind','layers-2');put('.document-file-icon','diamond');paint();}
export function updatePlayIcon(playing:boolean){const button=document.getElementById('play-button');if(button){button.innerHTML=`<i data-lucide="${playing?'pause':'play'}" aria-hidden="true"></i><span>${playing?'暂停':'播放'}</span>`;paint();}}
