import fs from 'node:fs';
const path = 'src/main.ts';
let s = fs.readFileSync(path, 'utf8');
s = s.replace(
  "import './editor/style.css';",
  "import './editor/style.css';\nimport {createLocalToolsPanel,LOCAL_TOOLS_DIALOG_WIDTH,type LocalToolsPanel,type LocalToolsConnection} from './editor/local-tools-panel';",
);
s = s.replace(
  '<button data-action="help" id="connection-status">',
  '<button data-action="local-tools" id="connection-status">',
);
s = s.replace(
  'let pendingAskCancel:(()=>void)|null=null;',
  "let pendingAskCancel:(()=>void)|null=null;let desktopBridge:DesktopBridge|null=null;let localToolsPanel:LocalToolsPanel|null=null;let bridgeConnection:LocalToolsConnection='connecting';let bridgeDetail='';",
);
const start = s.indexOf('function showOutput(');
const end = s.indexOf("\n$('output-close')", start);
if (start < 0 || end < 0) {
  throw new Error('showOutput missing');
}
s =
  s.slice(0, start) +
  `function showOutput(title:string,content:string|HTMLElement,width=1050){menus.closeAll();if(localToolsPanel&&content!==localToolsPanel.element){localToolsPanel.dispose();localToolsPanel=null;}$('output-title').textContent=title;const body=$('output-body');body.classList.toggle('local-tools-body',content instanceof HTMLElement&&content.classList.contains('kap-local-tools'));if(typeof content==='string')body.innerHTML=content;else body.replaceChildren(content);const dialog=$('output-dialog') as HTMLDialogElement;dialog.style.width=width+'px';showFloatingDialog(dialog);}\nfunction localToolsState(){const host=nativeHost();return {mode:host?'desktop' as const:'browser' as const,connection:bridgeConnection,detail:bridgeDetail,toolCount:service.catalog.length,executablePath:(host as any)?.executablePath||'D:/XListCom/KaPluginUserApp/KaPluginEditor.exe',exportDir:host?.exportDir};}` +
  s.slice(end);
const marker = "  if(name==='help'){";
s = s.replace(
  marker,
  `  if(name==='local-tools'){localToolsPanel?.dispose();localToolsPanel=createLocalToolsPanel({state:localToolsState(),onReconnect:async()=>{if(!desktopBridge)throw new Error('请打开桌面客户端');await desktopBridge.reconnect();}});showOutput('本地工具连接与配置',localToolsPanel.element,LOCAL_TOOLS_DIALOG_WIDTH);return;}\n` +
    marker,
);
s = s.replace(
  "$('connection-status').textContent=text;document.documentElement.classList.toggle('ai-busy',!!busy);",
  "$('connection-status').textContent=text;bridgeDetail=text;bridgeConnection=busy?'busy':text.includes('断开')?'offline':text.includes('连接中')?'connecting':'ready';localToolsPanel?.update(localToolsState());document.documentElement.classList.toggle('ai-busy',!!busy);",
);
s = s.replace('await bridge.start();', 'desktopBridge=bridge;await bridge.start();');
s = s.replace(
  "$('selection-status').textContent=",
  "$('tool-label').textContent=({select:'选择工具',translate:'移动工具',rotate:'旋转工具',scale:'缩放工具'})[state.view.tool];$('selection-status').textContent=",
);
fs.writeFileSync(path, s);
fs.appendFileSync(
  'src/editor/style.css',
  `\n#output-body.local-tools-body{padding:16px}.help-copy h2{font-size:15px;font-weight:600;line-height:1.6}.help-copy h3{font-size:12px;font-weight:600;margin-top:18px}.help-copy p,.help-copy li{font-size:12px;line-height:1.6;color:#a4a4a4}.help-copy pre{font:11px/1.6 Consolas,'Courier New',monospace!important;padding:10px!important}#connection-status{font-size:10px}.ai-busy .workspace,.ai-busy .options-bar,.ai-busy .timeline,.ai-busy .document-tabs,.ai-busy .document-bar>button{pointer-events:none}\n`,
);
