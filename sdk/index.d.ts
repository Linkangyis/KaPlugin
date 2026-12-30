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
