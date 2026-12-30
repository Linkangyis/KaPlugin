# Extension API 1.0.0 参考

[返回开发指南](README.md) · [清单结构](../../sdk/extension.schema.json)

## 清单贡献点

- `commands`
- `menus`
- `keybindings`
- `views`
- `configuration`
- `canvas2D`
- `viewport3D`
- `materials`
- `templates`
- `mechanisms`
- `stocks`
- `layout`
- `validators`
- `importers`
- `exporters`
- `productionPackage`
- `tutorial`
- `timeline`
- `mcp`

## 挂载位置

- `menubar.file`
- `menubar.edit`
- `menubar.parts`
- `menubar.modules`
- `menubar.mechanics`
- `menubar.resources`
- `menubar.view`
- `menubar.production`
- `menubar.export`
- `menubar.extensions`
- `menubar.help`
- `context.viewport3d`
- `context.canvas2d`
- `context.parts`
- `context.folder`
- `context.module`
- `context.resources`
- `context.project`
- `context.timeline`
- `context.properties`
- `context.mechanics`
- `context.production`
- `context.texture`
- `toolbar.top`
- `toolbar.left`
- `toolbar.viewport`
- `statusBar`
- `timeline`
- `left`
- `right`
- `bottom`
- `tab`
- `dialog`

## 权限

- `project.read`
- `project.write`
- `selection.write`
- `ui.contribute`
- `ui.webview`
- `canvas.draw`
- `storage`
- `mcp`
- `production.inspect`
- `production.write`
- `native.execute`
- `files.import`

## 事件

- `onDidStart`
- `onWillCommand`
- `onDidCommand`
- `onWillOpenProject`
- `onDidOpenProject`
- `onWillSaveProject`
- `onDidSaveProject`
- `onWillCloseProject`
- `onDidCloseProject`
- `onDidSwitchProject`
- `onDidChangeProject`
- `onDidChangeSelection`
- `onDidChangeView`
- `onDidChangeTime`
- `onDidChangeMechanism`
- `onWillPhysics`
- `onDidPhysics`
- `onWillPreflight`
- `onDidPreflight`
- `onWillExport`
- `onDidExport`
- `onDidChangeConfiguration`
- `onDidChangeExtensions`
- `onDidChangeTool`
- `onDidReceiveMessage`

## TypeScript 定义

```typescript
export interface Board {id:string;name:string;code:string;outline:number[][];holes:number[][][];position:number[];rotation:number[];thickness:number;locked:boolean;moduleId:string|null;stockId?:string|null;materialId:string;visible:boolean}
export interface Project {id:string;name:string;revision:number;parts:Board[];assets:{id:string;name:string;mime:string}[];modules:object[];joints:object[];materials:object[];settings:object;manufacturing?:object;physics?:object;mechanics?:object;steps:object[];cameras:object[];layout?:object;extensions?:object;stocks?:object[]}
export type MaybePromise<T>=T|Promise<T>
export type Callback=(event:any)=>MaybePromise<unknown>
export interface Disposable {dispose():void}
export interface BoardOptions {name?:string;code?:string;materialId?:string;stockId?:string;position?:number[];rotation?:number[];thickness?:number}
export interface Edit {
 run(command:string,args:object,alias?:string):void
 parts:{
  createRectangle(data:BoardOptions&{width:number;height:number},alias?:string):void
  createCircle(data:BoardOptions&{radius:number;segments?:number},alias?:string):void
  createPolygon(data:BoardOptions&{outline:number[][];holes?:number[][][]},alias?:string):void
  update(data:{partId:string;changes:object}):void
  delete(data:{partId:string}):void
 }
 modules:Entity;folders:Entity;materials:Entity;joints:Entity;steps:Entity;stocks:Entity
}
export type Entity=Record<string,(args:object,alias?:string)=>void>
export type Hook='onDidStart'|'onWillCommand'|'onDidCommand'|'onWillOpenProject'|'onDidOpenProject'|'onWillSaveProject'|'onDidSaveProject'|'onWillCloseProject'|'onDidCloseProject'|'onDidSwitchProject'|'onDidChangeProject'|'onDidChangeSelection'|'onDidChangeView'|'onDidChangeTime'|'onDidChangeMechanism'|'onWillPhysics'|'onDidPhysics'|'onWillPreflight'|'onDidPreflight'|'onWillExport'|'onDidExport'|'onDidChangeConfiguration'|'onDidChangeExtensions'|'onDidChangeTool'|'onDidReceiveMessage'
export interface Context{
 subscriptions:Set<Disposable>
 commands:{register(id:string,fn:Callback):Disposable;execute(id:string,args?:object):MaybePromise<unknown>}
 hooks:{on(name:Hook,fn:Callback,priority?:number):Disposable}
 projects:{active():Readonly<Project>;onDidChange(fn:Callback):Disposable}
 workspace:{edit(label:string,options:{expectedRevision:number;parameters?:Record<string,unknown>},callback:(edit:Edit)=>MaybePromise<void>):Promise<void>}
 selection:{get():string[];set(partIds:string[]):void;onDidChange(fn:Callback):Disposable}
 storage:{get<T>(key:string,fallback:T):T;set(key:string,value:unknown):void}
 settings:{get<T>(key:string,fallback:T):T}
 window:{message(text:string):void;showView(id:string):void;postMessage(id:string,value:unknown):void;status(id:string,text:string):void}
 canvas:{getCamera():unknown;clear():void;draw(shapes:{points:number[][];color?:string;radius?:number;text?:string}[]):void}
 tasks:{progress(message:string,ratio?:number):void}
 log:{info(text:string):void;error(text:string):void}
}
export interface Definition {activate(ctx:Context):MaybePromise<void>;deactivate?():MaybePromise<void>}
export function defineExtension(definition:Definition):Definition

```
