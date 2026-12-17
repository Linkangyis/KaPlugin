import {hostRequest,nativeHost} from '../bridge/desktop';
import {logDiagnostic} from '../diagnostics/client-log';
import {setWindowState} from './window-controls';
import icon from '../../assets/branding/kaplugin-icon.ico?url';
import './native-panels.css';

export type PanelKind='paths'|'tools'|'help'|'diagnostics'|'graph'|'report'|'layout'|'preview'|'tutorial'|'image'|'form'|'small-form'|'video'|'mechanics'|'confirm';
type Bounds={x:number;y:number;width:number;height:number};
type Placement=Partial<Bounds>&{title?:string;restore?:boolean};
type PanelEvent={id:string;event:'state'|'close'|'failed';state:{maximized:boolean;minimized:boolean};bounds?:Bounds};
declare global {
  interface Window {
    kapHostPanelInfo?:()=>Promise<{executablePath:string;customFrame:boolean}>;
    kapHostPanelCommand?:(id:string,command:string,placement:Placement)=>Promise<void>;
  }
}
interface Panel {
  view:Window;
  doc:Document;
  dialog:HTMLDialogElement;
  focus:()=>void;
  release:()=>void;
  cancel:()=>void;
  title:(text:string)=>void;
}
const panels=new Map<PanelKind,Panel>(),layouts=new Map<PanelKind,Bounds>();
let writes=Promise.resolve(),enabled=false;
export function desktopPanelsEnabled(){return enabled;}
export function panelDocument(kind:PanelKind){return panels.get(kind)?.doc;}
export function focusPanel(kind:PanelKind){
  const panel=panels.get(kind);
  if(!panel||panel.view.closed)return false;
  panel.focus();return true;
}
export function panelElement(id:string){
  for(const doc of openPanelDocuments()){
    const element=doc.getElementById(id);
    if(element)return element;
  }
  return null;
}
function openPanelDocuments(){
  return Array.from(panels.values()).filter(panel=>!panel.view.closed).map(panel=>panel.doc);
}
function warn(event:string,cause:unknown){
  logDiagnostic({category:'window',event,level:'warn',message:cause instanceof Error?cause.message:String(cause)});
}
export async function initializeNativePanels(){
  if(!nativeHost()||!window.kapHostWindowCommand||!window.kapHostPanelInfo)return;
  try{
    const info=await window.kapHostPanelInfo();
    nativeHost()!.executablePath=info.executablePath;
    enabled=info.customFrame&&!!window.kapHostPanelCommand;
    if(!enabled)return;
    const result=await hostRequest<{windows:(Bounds&{kind:PanelKind})[]}>('/__kap/windows');
    for(const bounds of result.windows)layouts.set(bounds.kind,bounds);
  }catch(error){warn('layout-read',error);}
}
function remember(kind:PanelKind,{x,y,width,height}:Bounds){
  if(width<200||height<100)return;
  const last=layouts.get(kind);
  if(last&&last.x===x&&last.y===y&&last.width===width&&last.height===height)return;
  layouts.set(kind,{x,y,width,height});
  writes=writes.then(()=>hostRequest('/__kap/windows',{
    method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,x,y,width,height})
  })).then(()=>{},cause=>warn('layout-save',cause));
}
export function flushNativePanels(){return writes;}
export function closeNativePanels(){
  for(const panel of [...panels.values()])panel.release();
}
export function releasePanel(dialog:HTMLDialogElement){
  for(const panel of panels.values())if(panel.dialog===dialog)panel.release();
}
function styles(doc:Document){
  const base=doc.createElement('base');base.href=document.baseURI;doc.head.append(base);
  for(const node of document.head.querySelectorAll<HTMLLinkElement|HTMLStyleElement>('link[rel="stylesheet"],style')){
    const copy=doc.importNode(node,true);
    if(node.tagName==='LINK')(copy as HTMLLinkElement).href=(node as HTMLLinkElement).href;
    doc.head.append(copy);
  }
  doc.documentElement.lang='zh-CN';doc.documentElement.className='kap-panel-window desktop-host';
}
function panelType(dialog:HTMLDialogElement):PanelKind{
  if(dialog.classList.contains('save-confirmation'))return 'confirm';
  if(dialog.classList.contains('image-export-dialog'))return 'image';
  if(dialog.classList.contains('mechanics-dialog'))return 'mechanics';
  if(dialog.dataset.panelKind==='form'&&dialog.querySelectorAll('input,select,textarea').length<=2)return 'small-form';
  return (dialog.dataset.panelKind as PanelKind)||'form';
}
function defaultSize(kind:PanelKind,dialog:HTMLDialogElement){
  const width=Number.parseInt(dialog.style.width)||(
    kind==='mechanics'?960:kind==='image'?655:kind==='confirm'?540:480
  );
  const rows=dialog.querySelectorAll('input,select,textarea').length;
  const height=kind==='paths'?680:kind==='tools'?505:kind==='confirm'?195:kind==='small-form'?195:
    kind==='form'?Math.min(620,135+Math.ceil(rows/2)*60):kind==='video'?575:
    kind==='diagnostics'?610:kind==='help'?650:kind==='mechanics'||kind==='image'?800:740;
  return {width,height};
}
function createCaption(doc:Document,send:(command:string)=>void,cancel:()=>void){
  const bar=doc.createElement('nav');
  bar.className='menu-bar panel-caption';
  bar.innerHTML='<div class="window-drag"><img alt="" width="17" height="17" draggable="false"><span></span></div><div class="native-controls"><button type="button" data-window="minimize" aria-label="最小化"></button><button type="button" data-window="maximize" aria-label="最大化"></button><button type="button" data-window="close" aria-label="关闭"></button></div><div class="panel-resize-top"></div>';
  bar.querySelector('img')!.src=icon;
  setWindowState(undefined,bar);
  const drag=bar.querySelector<HTMLElement>('.window-drag')!;
  // Wait for movement so Windows' move loop doesn't consume a double-click.
  let origin:{x:number;y:number}|undefined;
  drag.onpointerdown=e=>{
    if(e.button===0){origin={x:e.screenX,y:e.screenY};drag.setPointerCapture(e.pointerId);}
  };
  drag.onpointermove=e=>{
    if(!origin||!(e.buttons&1)||Math.hypot(e.screenX-origin.x,e.screenY-origin.y)<3)return;
    origin=undefined;drag.releasePointerCapture(e.pointerId);send('drag');
  };
  drag.onpointerup=drag.onpointercancel=drag.onlostpointercapture=()=>{origin=undefined;};
  drag.ondblclick=()=>send('maximize');
  drag.oncontextmenu=e=>{e.preventDefault();send('menu');};
  bar.querySelector<HTMLElement>('.panel-resize-top')!.onpointerdown=e=>{
    if(e.button===0){e.preventDefault();send('resize-top');}
  };
  for(const button of bar.querySelectorAll<HTMLButtonElement>('button')){
    button.onclick=()=>button.dataset.window==='close'?cancel():send(button.dataset.window!);
  }
  doc.body.append(bar);
  return bar;
}

/** Only the editor has a host bridge. Move the real controls to a fresh
 * same-origin WebView2 document so callbacks, draft values and previews survive. */
export function showNativePanel(dialog:HTMLDialogElement){
  if(!enabled)return false;
  const kind=panelType(dialog),existing=panels.get(kind);
  const header=dialog.querySelector<HTMLElement>(':scope > header,:scope > form > header');
  const title=header?.querySelector('strong,b')?.textContent?.trim()||'KaPlugin Editor';
  if(existing?.dialog===dialog&&!existing.view.closed){
    existing.title(title);existing.focus();if(!dialog.open)dialog.show();return true;
  }
  existing?.cancel();
  if(existing?.dialog.open)return false;
  existing?.release();
  const id='kap-'+crypto.randomUUID();
  const command=(action:string,placement:Placement={})=>window.kapHostPanelCommand!(id,action,placement);
  const send=(action:string,placement?:Placement)=>{void command(action,placement).catch(error=>warn('panel-'+action,error));};
  const parent=dialog.parentNode,next=dialog.nextSibling;
  let view:Window|null=null;
  try{
    view=window.open('about:blank#'+id,'_blank','popup');
    if(!view||view.closed){send('dispose');return false;}
    const popup=view,doc=popup.document;
    styles(doc);
    const openerFocus=document.activeElement;
    const focus=openerFocus&&dialog.contains(openerFocus)?openerFocus as HTMLElement:undefined;
    let closed=false;
    const release=()=>{
      if(closed)return;
      closed=true;
      panels.delete(kind);
      dialog.removeEventListener('close',onDialogClose);
      popup.removeEventListener('pagehide',onExit);
      window.removeEventListener('kap-host-panel',onHost);
      if(dialog.parentNode===doc.body&&parent)parent.insertBefore(dialog,next?.parentNode===parent?next:null);
      send('dispose');
    };
    const cancel=()=>{
      if(!closed&&dialog.open&&dialog.dispatchEvent(new Event('cancel',{cancelable:true}))&&dialog.open)dialog.close();
    };
    const onExit=()=>{if(!closed){cancel();release();}};
    const onDialogClose=()=>{if(!dialog.open)release();};
    const fallback=(error:unknown)=>{
      if(closed)return;
      warn('panel-fallback',error);
      release();
      if(!dialog.open)dialog.show();
      window.dispatchEvent(new Event('resize'));
    };
    const caption=createCaption(doc,send,cancel);
    const setTitle=(value:string)=>{
      doc.title=value;caption.querySelector('span')!.textContent=value;
    };
    const onHost=(event:Event)=>{
      const detail=(event as CustomEvent<PanelEvent>).detail;
      if(detail?.id!==id||closed)return;
      if(detail.event==='failed')return fallback('WebView2 初始化失败');
      if(detail.event==='close')return cancel();
      setWindowState(detail.state,caption);
      caption.classList.toggle('is-maximized',detail.state.maximized);
      if(detail.bounds)remember(kind,detail.bounds);
    };
    window.addEventListener('kap-host-panel',onHost);
    popup.addEventListener('pagehide',onExit);
    doc.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!event.isComposing&&!event.defaultPrevented){event.preventDefault();cancel();}
    });
    dialog.addEventListener('close',onDialogClose);
    panels.set(kind,{view:popup,doc,dialog,release,cancel,focus:()=>send('focus'),title:value=>{setTitle(value);send('title',{title:value});}});
    setTitle(title);
    doc.body.append(dialog);
    if(!dialog.open)dialog.show();
    focus?.focus();
    const saved=layouts.get(kind);
    void command('show',{title,restore:!!saved,...(saved??defaultSize(kind,dialog))}).catch(fallback);
    return true;
  }catch(error){
    warn('popup-fallback',error);
    releasePanel(dialog);
    send('dispose');
    if(view&&!view.closed)view.close();
    if(dialog.ownerDocument!==document&&parent)parent.appendChild(dialog);
    return false;
  }
}
