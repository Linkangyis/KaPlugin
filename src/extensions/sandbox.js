// Injected only into QuickJS. The host supplies JSON snapshots and accepts typed operations.
globalThis.module = {exports:{}}
globalThis.exports = module.exports
globalThis.__run = (() => {
  const commands = new Map(), hooks = new Map(), subscriptions = new Set()
  let extension, request, actions, state
  const disposable = fn => {const d={dispose:()=>{fn();subscriptions.delete(d)}};subscriptions.add(d);return d}
  const send = (kind,payload) => actions.push({kind,payload})
  const add = (name, fn, priority=0) => {
    const list=hooks.get(name)||[], item={fn,priority}
    list.push(item);list.sort((a,b)=>b.priority-a.priority);hooks.set(name,list)
    return disposable(()=>{const at=list.indexOf(item);if(at>=0)list.splice(at,1)})
  }
  const makeEdit = commands => {
    const run=(name,args={},as)=>commands.push({name:name.startsWith('kap_')?name:'kap_'+name,args,as})
    const domain=prefix=>new Proxy({},{get(_,key){return (args,as)=>run(prefix+'_'+key.replace(/[A-Z]/g,s=>'_'+s.toLowerCase()),args,as)}})
    return {run,parts:{...{},createRectangle:(p,as)=>run('part_create',{...p,shape:'rectangle'},as),
      createCircle:(p,as)=>run('part_create',{...p,shape:'circle'},as),createPolygon:(p,as)=>run('part_create',{...p,shape:'polygon'},as),
      update:p=>run('part_update',p),delete:p=>run('part_delete',p)},
      modules:domain('module'),joints:domain('joint'),folders:domain('folder'),materials:domain('material'),steps:domain('step'),stocks:domain('stock')}
  }
  const ctx={
    subscriptions,commands:{register(id,fn){if(commands.has(id))throw Error('重复命令 '+id);commands.set(id,fn);return disposable(()=>commands.delete(id))},
      execute(id,args){if(!commands.has(id))throw Error('未注册扩展命令 '+id);return commands.get(id)(args)}},
    hooks:{on:add},selection:{get:()=>request.selection,set:partIds=>send('selection',partIds),onDidChange:fn=>add('onDidChangeSelection',fn)},
    projects:{active:()=>{if(!request.project)throw Error('没有工程或未授予读取权限');return request.project},onDidChange:fn=>add('onDidChangeProject',fn)},
    workspace:{async edit(label,options,fn){const commands=[];await fn(makeEdit(commands));send('edit',{label,options,commands})}},
    storage:{get:(k,d)=>Object.hasOwn(state,k)?state[k]:d,set(k,v){state[k]=v;send('storage',{key:k,value:v})}},
    settings:{get:(k,d)=>request.settings[k]??d},
    window:{message:text=>send('message',String(text)),showView:id=>send('view',id),postMessage:(id,value)=>send('post',{id,value}),status:(id,text)=>send('status',{id,text})},
    canvas:{draw:shapes=>send('draw',shapes),clear:()=>send('draw',[]),getCamera:()=>request.camera},
    tasks:{progress:(message,ratio)=>globalThis.__report(JSON.stringify({message,ratio}))},
    log:{info:text=>send('log',String(text)),error:text=>send('error',String(text))}
  }
  globalThis.console={log:ctx.log.info,error:ctx.log.error,warn:ctx.log.info}
  return async input=>{
    request=JSON.parse(input);actions=[];state=request.storage
    let result
    if(request.type==='start'){
      extension=module.exports.default||module.exports
      if(typeof extension.activate!=='function')throw Error('缺少 activate(ctx)')
      await extension.activate(ctx);result={hooks:[...hooks.keys()],commands:[...commands.keys()]}
    }else if(request.type==='stop'){
      await extension?.deactivate?.()
      for(const d of subscriptions)d.dispose()
    }else if(request.type==='hook'){
      for(const entry of hooks.get(request.name)||[]){
        const value=await entry.fn(request.payload)
        if(value===false||value?.cancel){result=value;break}
      }
    }else result=await ctx.commands.execute(request.name,request.payload)
    return JSON.stringify({result,actions})
  }
})()
