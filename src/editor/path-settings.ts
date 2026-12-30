import {createElement, FolderOpen, RotateCcw, HardDrive, FileOutput, Database, Settings2, Info} from 'lucide';
import {applicationPaths,choosePaths,loadPaths,type Paths,type PathKey} from '../bridge/application-paths';
import {installFloatingDialog,showFloatingDialog} from './floating-dialogs';
import {focusPanel} from './native-panels';
import './path-settings.css';

type Entry=[PathKey,string,string];
const common:Entry[]=[
  ['executable','MCP 启动程序','用于复制给 AI 客户端的配置。留空使用当前程序。'],
  ['export','默认导出','未单独设置的导出类型都使用此目录。'],
  ['project','工程文件','打开、另存和自动导出工程时的默认目录。'],
  ['import','素材导入','用于导入 SVG、图片图层、纹理和法线贴图。']
];
const outputs:Entry[]=[
  ['production','生产资源包','整套生产包 ZIP，包内仍按板材分类。'],
  ['drawing','刀线与单板','AI、CDR、DXF、SVG 和校准图。'],
  ['document','说明书与清单','装配说明书 PDF、HTML 和物料清单 CSV。'],
  ['image','预览图片','PNG、JPEG 和 WebP。'],
  ['video','视频','装配和机构动画 MP4。'],
  ['model','三维模型','三维模型 GLB。']
];
const storage:Entry[]=[
  ['extensions','扩展安装','本地扩展包目录。切换后重启，原目录的包保留。'],
  ['extensionCache','扩展缓存','独立转换程序的临时文件。'],
  ['extensionDev','扩展开发','开发模式扫描该目录中的 .kaext 文件。'],
  ['workspace','自动恢复','应用后复制恢复数据和窗口布局，保留旧数据库。'],
  ['logs','诊断日志','新日志写入此目录，旧日志保留在原处。'],
  ['profile','WebView2 数据','下次启动使用该目录。已有缓存留在原处。']
];
let opened:HTMLDialogElement|undefined;
const svg=(icon:typeof FolderOpen)=>{const el=createElement(icon);el.setAttribute('aria-hidden','true');return el;};
export function showPathSettings(updated:()=>void){
  if(opened){if(!focusPanel('paths'))opened.focus();return;}
  const dialog=document.createElement('dialog');
  opened=dialog;dialog.className='path-settings settings-shell';dialog.dataset.panelKind='paths';dialog.style.width='760px';
  dialog.innerHTML=`<header><b>应用配置</b><button type="button" aria-label="关闭">×</button></header>
    <div class="paths-tabs settings-tabs"><strong>路径</strong><span>当前电脑 · 所有工程</span></div>
    <div class="paths-layout settings-layout"><nav aria-label="路径分类"></nav><div class="paths-content settings-content"></div></div>
    <footer><div role="status" aria-live="polite"></div><button type="button" data-reset-all>全部恢复默认</button><button type="button" data-cancel>取消</button><button type="button" data-save class="primary">应用</button></footer>`;
  const find=<T extends HTMLElement=HTMLElement>(selector:string)=>dialog.querySelector<T>(selector)!;
  const tabs=find('nav'),body=find('.paths-content'),status=find('[role=status]');
  const save=find<HTMLButtonElement>('[data-save]'),reset=find<HTMLButtonElement>('[data-reset-all]');
  const inputs=new Map<PathKey,HTMLInputElement>();
  let loading=true,disposed=false,selected=0;
  const panels:HTMLElement[]=[];
  const entries=[...common,...outputs,...storage];
  const feedback=(text:string,error=false)=>{status.textContent=text;status.title=text;status.classList.toggle('error',error);};
  const close=()=>{
    if(disposed||loading)return;
    disposed=true;opened=undefined;
    dialog.close();dispose();dialog.remove();
  };
  dialog.oncancel=e=>{e.preventDefault();close();};
  find('header button').onclick=find('[data-cancel]').onclick=close;
  document.body.append(dialog);
  const dispose=installFloatingDialog(dialog);
  const show=(index:number)=>{
    selected=index;
    panels.forEach((panel,i)=>{panel.hidden=i!==index;tabs.children[i].classList.toggle('active',i===index);tabs.children[i].setAttribute('aria-pressed',String(i===index));});
    body.scrollTop=0;
  };
  const busy=(value:boolean)=>{
    loading=value;
    for(const el of dialog.querySelectorAll<HTMLInputElement|HTMLButtonElement>('input,button'))el.disabled=value;
  };
  const collect=()=>Object.fromEntries([...inputs].map(([name,input])=>[name,input.value.trim()])) as Paths;
  const refresh=()=>{
    const settings=applicationPaths()!;
    const paths=collect();
    for(const [key,input] of inputs){
      input.placeholder=settings.defaults[key]||(key==='import'?'使用系统最近位置':paths.export||settings.defaults.export);
      input.title=paths[key]||input.placeholder;
      input.removeAttribute('aria-invalid');
      input.closest('.path-field')!.classList.toggle('has-value',!!paths[key]);
    }
    const changed=entries.some(([key])=>paths[key]!==settings.overrides[key]);
    save.disabled=loading||(!changed&&!settings.offline&&!settings.warning);
    reset.disabled=loading||(!settings.offline&&!entries.some(([key])=>!!paths[key]));
    const nextProfile=paths.profile||settings.defaults.profile;
    const workspace=paths.workspace||settings.defaults.workspace;
    if(!changed&&settings.warning)feedback(settings.warning,true);
    else if(nextProfile.toLowerCase()!==settings.activeProfile.toLowerCase())feedback('WebView2 数据目录将在重启后生效');
    else if(workspace.toLowerCase()!==settings.effective.workspace.toLowerCase())feedback('应用时会复制当前工作区，保留原件');
    else feedback(changed?'有未应用的更改':settings.warning||'');
  };
  const fill=()=>{
    const settings=applicationPaths()!;
    for(const [key,input] of inputs)input.value=settings.overrides[key];
    find('[data-current=program]').textContent=settings.defaults.executable;
    find('[data-current=db]').textContent=settings.database;
    find('[data-current=profile]').textContent=settings.activeProfile;
    find('[data-current=config]').textContent=settings.dataDir+'\\settings.sqlite3';
    find('[data-current=static]').textContent=settings.staticDir;
    refresh();
  };
  function section(title:string,icon:typeof FolderOpen,description:string,fields:Entry[]){
    const index=panels.length,tab=document.createElement('button'),panel=document.createElement('section');
    tab.type='button';tab.dataset.category=String(index);tab.append(svg(icon),title);tab.onclick=()=>show(index);
    tabs.append(tab);body.append(panel);panels.push(panel);
    const h=document.createElement('h3'),p=document.createElement('p');
    h.textContent=title;p.textContent=description;panel.append(h,p);
    for(const [key,label,hint] of fields){
      const row=document.createElement('div');row.className='path-field';
      row.innerHTML=`<label for="path-${key}">${label}</label>
        <div class="path-controls"><input id="path-${key}" name="${key}" type="text" autocomplete="off" spellcheck="false">
        <button type="button" data-browse="${key}" aria-label="浏览${label}" title="浏览"></button>
        <button type="button" data-reset="${key}" aria-label="重置${label}" title="恢复默认"></button></div>
        <small>${hint}</small>`;
      const input=row.querySelector('input')!,browse=row.querySelector<HTMLButtonElement>('[data-browse]')!,undo=row.querySelector<HTMLButtonElement>('[data-reset]')!;
      inputs.set(key,input);panel.append(row);
      browse.append(svg(FolderOpen));undo.append(svg(RotateCcw));
      input.oninput=refresh;
      input.onblur=()=>{
        if(input.value.trim()&&!/^[A-Za-z]:[\\/]/.test(input.value.trim())){
          input.setAttribute('aria-invalid','true');
          feedback(label+'需要本机绝对路径，例如 D:\\KaPlugin',true);
        }
      };
      undo.onclick=()=>{input.value='';refresh();input.focus();};
      browse.onclick=async()=>{
        busy(true);
        let error='';
        try{
          const initial=input.value.trim()||(key==='import'?'':input.placeholder);
          const [path]=await choosePaths({initial,kind:key==='executable'?'executable':'directory',panel:dialog.ownerDocument.location.hash.slice(1)});
          if(path)input.value=path;
        }catch(e){error=(e as Error).message;}
        finally{busy(false);refresh();if(error)feedback(error,true);}
      };
    }
    return panel;
  }
  section('常用路径',HardDrive,'留空使用默认位置。已保存的工程继续写回原文件。',common);
  section('分类导出',FileOutput,'留空跟随默认导出目录。手动选择路径或 MCP 指定文件时优先使用指定位置。',outputs);
  section('本地数据',Database,'请使用本机可写目录。自动恢复和诊断日志会在应用后切换。',storage);
  const info=section('当前环境',Info,'这些位置由正在运行的程序和启动参数决定。',[]);
  for(const [key,label] of [['program','当前运行程序'],['db','工作区数据库'],['config','路径配置数据库'],['profile','当前 WebView2 数据'],['static','内置资源目录']]){
    const row=document.createElement('div');row.className='path-readout';
    row.innerHTML='<label>'+label+'</label><code data-current="'+key+'"></code>';info.append(row);
  }
  find('.paths-tabs strong').prepend(svg(Settings2));
  reset.onclick=()=>{for(const input of inputs.values())input.value='';refresh();};
  save.onclick=async()=>{
    if(loading)return;
    const previous=applicationPaths()!;
    const values=collect();
    const invalid=entries.find(([key])=>values[key]&&!/^[A-Za-z]:[\\/]/.test(values[key]));
    if(invalid){
      const [key,label]=invalid;
      show([common,outputs,storage].findIndex(group=>group.some(([name])=>name===key)));
      const input=inputs.get(key)!;
      input.setAttribute('aria-invalid','true');input.focus();
      feedback(label+'需要本机绝对路径，例如 D:\\KaPlugin',true);return;
    }
    busy(true);feedback('正在验证并保存路径…');
    try{
      const settings=await loadPaths(values);
      busy(false);fill();updated();
      feedback(settings.effective.profile!==settings.activeProfile?'已应用，WebView2 重启后切换':settings.effective.executable!==previous.effective.executable?'已应用，请将新配置复制到 AI 客户端':'已应用');
    }catch(e){
      busy(false);refresh();
      const message=(e as Error).message;
      const key=entries.find(([key,label])=>message.includes(label)||!!values[key]&&message.includes(values[key]))?.[0];
      if(key){
        const index=[common,outputs,storage].findIndex(group=>group.some(([name])=>name===key));
        if(index>=0&&index!==selected)show(index);
        const invalid=inputs.get(key)!;
        invalid.setAttribute('aria-invalid','true');invalid.focus();
      }
      feedback(message,true);
      if(message.includes('配置已被更新'))await loadPaths().then(()=>{fill();feedback('配置已从本机重新读取，请核对后再修改。',true);}).catch(()=>{});
    }
  };
  dialog.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target instanceof HTMLInputElement){e.preventDefault();save.click();}});
  show(applicationPaths()?.offline?2:0);busy(true);showFloatingDialog(dialog);
  if(applicationPaths()){busy(false);fill();}
  else{loading=false;find('[data-cancel]').removeAttribute('disabled');find('header button').removeAttribute('disabled');feedback('请打开已更新的桌面客户端后配置本机路径。',true);}
}
