import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {analyze,plan,execute,workspace,quarantine,trashList,restore} from './core.mjs';
import {createHub} from './server.mjs';
const MiB=1024**2;
const put=(dir,p,data)=>fs.writeFile(path.join(dir,p),data);
const read=(dir,p)=>fs.readFile(path.join(dir,p),'utf8');
async function setup(t){
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'fc2-test-'));
  const [source,target,home]=['源','备份','state'].map(x=>path.join(temp,x));
  await Promise.all([source,target,home].map(x=>fs.mkdir(x)));
  t.after(async()=>{if(path.dirname(temp)===os.tmpdir()&&path.basename(temp).startsWith('fc2-test-'))await fs.rm(temp,{recursive:true,force:true})});
  return {...await workspace(source,target),source,target,home,canClean:true};
}
test('reject overlapping roots in either direction',async t=>{
  const {src}=await setup(t);
  const child=path.join(src,'copy');await fs.mkdir(child);
  for(const [a,b] of [[src,src],[src,child],[child,src]])await assert.rejects(workspace(a,b));
});
test('group by bytes, name variants, direct usage and empty folders',async t=>{
  const r=await setup(t);await fs.mkdir(path.join(r.src,'empty'));
  await put(r.src,'a.txt','hello');await put(r.src,'a (1).txt','other');await put(r.src,'b.txt','hello');
  const {view}=await analyze(r);
  assert.equal(view.bytes,15);assert.equal(view.savings,5);assert.equal(view.similar.length,1);
  assert.equal(view.duplicate.length,1);assert.equal(view.empty[0].p,'empty');assert.equal(view.usage[0].size,15);
});
test('hard links never enter the cleanable selection',async t=>{
  const r=await setup(t);
  await put(r.src,'a','test');await fs.link(path.join(r.src,'a'),path.join(r.src,'b'));
  const scan=await analyze(r);assert.equal(scan.candidates.size,0);assert.equal(scan.view.savings,0);
});
test('restore respects occupancy and survives a server restart',async t=>{
  const r=await setup(t);
  await put(r.src,'a','test');await put(r.src,'b','test');
  const scan=await analyze(r),duplicate=scan.view.duplicate[0];
  await quarantine(r,scan,[duplicate.id]);
  assert.equal(await read(r.src,duplicate.keep),'test');
  const rec=(await trashList(r))[0];
  await put(r.src,rec.p,'new');
  await assert.rejects(restore(r,rec.id));assert.equal(await read(r.src,rec.p),'new');
  await fs.rename(path.join(r.src,rec.p),path.join(r.src,'other'));
  await restore(r,rec.id);assert.equal(await read(r.src,rec.p),'test');assert.deepEqual(await trashList(r),[]);
  await assert.rejects(restore(r,'../a'));
});
test('damaged metadata does not hide other recovery entries',async t=>{
  const r=await setup(t);await put(r.src,'a','same');await put(r.src,'b','same');
  const scan=await analyze(r),copy=scan.view.duplicate[0];
  await quarantine(r,scan,[copy.id]);
  const damaged=path.join(r.src,'.filecheck-v2','trash','11111111-1111-1111-1111-111111111111');
  await fs.mkdir(damaged);await put(damaged,'record.json','{');
  const skipped=[];
  const records=await trashList(r,skipped);
  assert.equal(skipped.length,1);assert.equal(records.length,1);
  await restore(r,records[0].id);assert.equal(await read(r.src,copy.p),'same');
});
test('a cancelled scan cannot publish a new empty file',async t=>{
  const r=await setup(t);await put(r.src,'zero','');
  const batch=await plan(r);
  const c=new AbortController();
  await assert.rejects(execute(r,batch,false,{signal:c.signal,progress(){c.abort()}}));
  await assert.rejects(fs.stat(path.join(r.dst,'zero')));
});
test('changed retained copy blocks quarantine',async t=>{
  const r=await setup(t);await put(r.src,'a','test');await put(r.src,'b','test');
  const scan=await analyze(r),row=scan.view.duplicate[0];
  await put(r.src,row.keep,'x');
  await assert.rejects(quarantine(r,scan,[row.id]));assert.equal(await read(r.src,row.p),'test');
});
test('incremental plan compares content and preserves target-only data',async t=>{
  const r=await setup(t);
  await fs.mkdir(path.join(r.src,'empty'));
  await put(r.src,'changed','abc');await put(r.dst,'changed','xyz');
  await put(r.dst,'extra','stay');await put(r.src,'new','copy');await put(r.src,'zero','');
  const batch=await plan(r);assert.equal(batch.view.updates,1);assert.equal(batch.view.extra.length,1);
  const first=await execute(r,batch,false);
  assert.equal(first.items.length,2);assert.equal(first.skipped.length,1);
  assert.equal(await read(r.dst,'changed'),'xyz');assert.equal(await read(r.dst,'zero'),'');
  assert.equal((await fs.stat(path.join(r.dst,'empty'))).isDirectory(),true);
  const second=await execute(r,await plan(r),true);
  assert.equal(second.unchanged,2);assert.equal(second.items.length,1);
  assert.equal(await read(r.dst,'changed'),'abc');assert.equal(await read(r.dst,second.items[0].archive),'xyz');
  assert.equal((await plan(r)).todo.length,0);assert.equal(await read(r.dst,'extra'),'stay');
});
test('abort halfway and resume only byte-verified complete chunks',async t=>{
  const r=await setup(t);
  const big=Buffer.alloc(3*MiB+13,55);await put(r.src,'large',big);
  const c=new AbortController();
  await assert.rejects(execute(r,await plan(r),true,{signal:c.signal,chunk(pos){if(pos===2*MiB)c.abort()}}));
  await assert.rejects(fs.stat(path.join(r.dst,'large')));
  const result=await execute(r,await plan(r),true);
  assert.equal(result.reused,2*MiB);assert.deepEqual(await fs.readFile(path.join(r.dst,'large')),big);
});
test('replace corrupt partial chunks before publishing',async t=>{
  const r=await setup(t);const data=Buffer.alloc(2*MiB+1,22);await put(r.src,'x',data);
  const c=new AbortController();
  await assert.rejects(execute(r,await plan(r),false,{signal:c.signal,chunk(){c.abort()}}));
  const dir=path.join(r.dst,'.filecheck-v2','parts');await put(dir,(await fs.readdir(dir))[0],Buffer.alloc(MiB));
  const result=await execute(r,await plan(r),false);
  assert.equal(result.reused,0);assert.deepEqual(await fs.readFile(path.join(r.dst,'x')),data);
});
test('post-preview source and target races are skipped',async t=>{
  const r=await setup(t);for(const p of ['a','b','c'])await put(r.src,p,'test');
  await put(r.dst,'b','old');const batch=await plan(r);
  await put(r.dst,'a','occupied');await put(r.dst,'b','changed');await put(r.src,'c','longer');
  const result=await execute(r,batch,true);assert.equal(result.skipped.length,3);
  assert.equal(await read(r.dst,'a'),'occupied');assert.equal(await read(r.dst,'b'),'changed');
  await assert.rejects(fs.stat(path.join(r.dst,'c')));
});
test('directory links are neither scanned nor followed for writing',async t=>{
  const r=await setup(t);
  await fs.mkdir(path.join(r.src,'sub'));await put(r.src,'sub/x','safe');
  const preview=await plan(r);
  await fs.symlink(r.home,path.join(r.dst,'sub'),process.platform==='win32'?'junction':'dir');
  const result=await execute(r,preview,false);
  assert.equal(result.items.length,0);assert.equal((await fs.readdir(r.home)).length,0);
  assert.ok((await plan(r)).view.skipped.length>0);
});
test('API requires a valid key and refuses foreign origins',async t=>{
  const r=await setup(t);const hub=await createHub(r);
  try{
    const call=headers=>fetch(hub.url+'api',{method:'POST',headers,body:JSON.stringify({op:'state'})});
    assert.equal((await call({})).status,401);
    const auth={Authorization:'Bearer '+hub.key};
    assert.equal((await call({...auth,Origin:'http://example.invalid'})).status,403);
    assert.equal((await call(auth)).status,200);
    assert.equal((await fetch(hub.url+'server.mjs')).status,404);
  }finally{await hub.close()}
});
test('daily run claims once per local date and persists across restarts',async t=>{
  const r=await setup(t);await put(r.src,'a','daily');
  const hub=await createHub(r);
  const day=new Date(2035,1,10,10,0);
  try{
    await hub.action({op:'schedule',enabled:true,hour:'09:00',update:false});
    await hub.due(new Date(2035,1,10,8,59));assert.equal(hub.state().schedule.runs.length,0);
    await hub.due(day);await hub.due(day);assert.equal(hub.state().schedule.runs.length,1);
    assert.equal(await read(r.dst,'a'),'daily');
  }finally{await hub.close()}
  const next=await createHub(r);
  try{
    await next.due(day);assert.equal(next.state().schedule.runs.length,1);
    await next.due(new Date(2035,1,11,10,0));assert.equal(next.state().schedule.runs.length,2);
  }finally{await next.close()}
});
test('read-only source policy and stale revision checks',async t=>{
  const r=await setup(t);const hub=await createHub({...r,canClean:false});
  try{
    await assert.rejects(hub.action({op:'move',revision:0,ids:[]}));
    await assert.rejects(hub.action({op:'backup',revision:101}));
    await assert.rejects(hub.action({op:'schedule',hour:'24:01'}));
    await assert.rejects(createHub({...r,external:true}));
  }finally{await hub.close()}
});
