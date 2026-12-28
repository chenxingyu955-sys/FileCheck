import * as fs from 'node:fs/promises';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';

const privateDir='.filecheck-v2';
const idOf=s=>createHash('sha256').update(s).digest('hex');
const norm=s=>s.normalize('NFC').toLowerCase();
const folderSize=1024*1024;
function check(ok,why){if(!ok) throw new Error(why)}
async function info(file){
  try{return await fs.lstat(file)}
  catch(e){if(e.code==='ENOENT')return null;throw e}
}
function inside(parent,child){
  const p=path.relative(parent,child);
  return !p||(!p.startsWith('..'+path.sep)&&p!=='..'&&!path.isAbsolute(p));
}
function local(root,rel){
  check(typeof rel==='string'&&rel.length&&!path.isAbsolute(rel),'Invalid relative path');
  const segments=rel.split('/');
  check(segments.every(s=>s&&s!=='.'&&s!=='..'&&!/[\\:\0]/.test(s)),'Unsupported path: '+rel);
  const result=path.join(root,...segments);
  check(inside(root,result)&&result!==root,'Out of scope');
  return result;
}
async function directory(root,rel='',create=false){
  let dir=root;
  for(const part of ['',...(rel?rel.split('/'):[])]){
    if(part) dir=local(dir,part);
    let s=await info(dir);
    if(!s&&create){await fs.mkdir(dir);s=await info(dir)}
    check(s?.isDirectory()&&!s.isSymbolicLink(),'Missing or unsafe folder: '+dir);
  }
  return dir;
}
async function filePath(root,rel,create=false){
  await directory(root,rel.split('/').slice(0,-1).join('/'),create);
  return local(root,rel);
}
function regular(s){return s?.isFile()&&!s.isSymbolicLink()}
function same(a,b){return regular(a)&&regular(b)&&a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs}
function tick(ctx,msg){ctx.signal?.throwIfAborted();ctx.progress?.(msg)}
async function digest(file,ctx={},expected){
  const start=await fs.lstat(file);
  check(regular(start)&&(!expected||same(start,expected)),'Changed or unsafe file: '+file);
  const hash=createHash('sha256');
  const fh=await fs.open(file,'r');
  try {
    check(same(start,await fh.stat()),'File changed before reading');
    const buf=Buffer.allocUnsafe(folderSize);
    for(;;){
      ctx.signal?.throwIfAborted();
      const {bytesRead}=await fh.read(buf,0,buf.length,null);
      if(!bytesRead) break;
      hash.update(buf.subarray(0,bytesRead));
    }
    check(same(start,await fh.stat())&&same(start,await fs.lstat(file)),'File changed while reading');
    return hash.digest('hex');
  } finally {await fh.close()}
}
async function walk(root,ctx){
  const files=[],empty=[],dirs=[],skipped=[],queue=[''];
  while(queue.length){
    const rel=queue.pop();
    tick(ctx,rel||root);
    try{
      const dir=await directory(root,rel);
      const entries=await fs.readdir(dir,{withFileTypes:true});
      if(!entries.length&&rel)empty.push(rel);
      for(const e of entries){
        if(norm(e.name)===privateDir)continue;
        const p=rel?rel+'/'+e.name:e.name;
        tick(ctx,p);
        try{
          const s=await fs.lstat(local(root,p));
          if(s.isDirectory()){dirs.push(p);queue.push(p)}
          else if(regular(s))files.push({p,size:s.size,stat:s});
          else skipped.push({p,error:'Link or special file'});
        }catch(err){skipped.push({p,error:err.message})}
      }
    }catch(err){ctx.signal?.throwIfAborted();if(!rel)throw err;skipped.push({p:rel,error:err.message})}
  }
  files.sort((a,b)=>a.p.localeCompare(b.p));
  return {files,empty,dirs,skipped};
}
function groups(items,key){
  const m=new Map();
  for(const item of items){
    const k=key(item);
    if(!m.has(k))m.set(k,[]);
    m.get(k).push(item);
  }
  return [...m.values()];
}
const brief=f=>({p:f.p,size:f.size});
async function location(root){
  check(path.isAbsolute(root),'Use an absolute folder path');
  const canonical=await fs.realpath(root);
  check(!canonical.split(path.sep).some(part=>norm(part)===privateDir),'Reserved storage folder');
  await directory(canonical);
  check(canonical!==path.parse(canonical).root,'Select a folder below the drive root');
  return canonical;
}
export async function workspace(source,target){
  const src=await location(source),dst=target?await location(target):null;
  if(dst){
    // Native file IDs can exceed the 53 bits of precision in a JS Number.
    const a=await fs.stat(src,{bigint:true}),b=await fs.stat(dst,{bigint:true});
    check(!inside(src,dst)&&!inside(dst,src)&&!(a.ino&&a.dev===b.dev&&a.ino===b.ino),'Choose separate source and target folders');
  }
  return {src,dst};
}
export async function analyze({src},ctx={}){
  const {files,dirs,empty,skipped}=await walk(src,ctx);
  const candidates=new Map(),duplicate=[],similar=[];
  let bytes=0,savings=0;
  for(const file of files)bytes+=file.size;
  const usage=groups(files,f=>f.p.includes('/')?f.p.split('/')[0]:'/').map(g=>({
    p:g[0].p.includes('/')?g[0].p.split('/')[0]:'/',size:g.reduce((sum,f)=>sum+f.size,0),count:g.length
  })).sort((a,b)=>b.size-a.size);
  for(const batch of groups(files.filter(f=>f.size>0),f=>f.size)){
    if(batch.length<2)continue;
    for(const file of batch){
      tick(ctx,file.p);
      try{file.hash=await digest(await filePath(src,file.p),ctx,file.stat)}
      catch(e){ctx.signal?.throwIfAborted();skipped.push({p:file.p,error:e.message})}
    }
    for(const group of groups(batch.filter(f=>f.hash),f=>f.hash)){
      if(group.length<2)continue;
      const keep=group[0];
      for(const item of group.slice(1)){
        const id=randomUUID();
        const linked=keep.stat.nlink>1||item.stat.nlink>1;
        duplicate.push({...brief(item),keep:keep.p,id:linked?null:id});
        if(!linked){candidates.set(id,{item,keep});savings+=item.size}
      }
    }
  }
  for(const batch of groups(files,f=>{
    const {name,ext}=path.posix.parse(norm(f.p));
    return name.replace(/(?:[\s_-]*(?:copy|副本|拷贝|\(\d+\)|（\d+）))+$/giu,'')+ext;
  })){
    const first=batch[0];
    for(const file of batch.slice(1)){
      if(first.hash&&first.hash===file.hash)continue;
      similar.push({...brief(file),keep:first.p});
    }
  }
  const largest=files.map(brief).sort((a,b)=>b.size-a.size);
  return {candidates,view:{mode:'analysis',bytes,count:files.length,folders:dirs.length,savings,usage,duplicate,similar,empty:empty.map(p=>({p})),skipped,largest}};
}

async function manifest(root,id){
  check(/^[a-f0-9-]{36}$/.test(id),'Invalid record');
  const record=await filePath(root,privateDir+'/trash/'+id+'/record.json');
  const stat=await fs.lstat(record);
  check(regular(stat)&&stat.size<=1024*1024,'Invalid metadata');
  const meta=JSON.parse(await fs.readFile(record,'utf8'));
  check(typeof meta?.p==='string'&&Number.isSafeInteger(meta.at)&&Number.isSafeInteger(meta.size)&&
        meta.size>=0&&typeof meta.hash==='string'&&/^[0-9a-f]{64}$/.test(meta.hash),'Invalid record');
  check(!meta.p.split('/').some(p=>norm(p)===privateDir),'Invalid restore location');
  local(root,meta.p);
  return meta;
}
export async function trashList({src},skipped=[],ctx={}){
  const base=privateDir+'/trash';
  if(!(await info(local(src,privateDir))))return [];
  await directory(src,privateDir);
  if(!(await info(local(src,base))))return [];
  const records=[];
  for(const id of await fs.readdir(await directory(src,base))){
    tick(ctx,id);
    try{
      const meta=await manifest(src,id);
      const data=await info(local(src,base+'/'+id+'/data'));
      if(!data)continue; // Already restored.
      check(regular(data)&&data.size===meta.size,'Invalid recovery data');
      records.push({id,p:meta.p,at:meta.at,size:meta.size});
    }catch(e){skipped.push({p:base+'/'+id,error:e.message})}
  }
  return records.sort((a,b)=>b.at-a.at);
}
export async function quarantine({src},analysis,ids,ctx={}){
  check(Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length&&ids.every(id=>analysis?.candidates.has(id)),'Refresh the duplicate scan');
  const moved=[];
  for(const id of ids){
    const {item,keep}=analysis.candidates.get(id);
    tick(ctx,item.p);
    const from=await filePath(src,item.p),retained=await filePath(src,keep.p);
    check(await digest(from,ctx,item.stat)===item.hash&&await digest(retained,ctx,keep.stat)===item.hash,'Duplicate changed');
    const base=await directory(src,privateDir+'/trash',true);
    const bucket=path.join(base,randomUUID());
    await fs.mkdir(bucket);
    await fs.writeFile(path.join(bucket,'record.json'),JSON.stringify({p:item.p,at:Date.now(),size:item.size,hash:item.hash}),{flag:'wx'});
    check(same(item.stat,await fs.lstat(from))&&same(keep.stat,await fs.lstat(retained)),'Recheck before moving');
    await fs.rename(from,path.join(bucket,'data'));
    moved.push(brief(item));
  }
  return {mode:'moved',items:moved};
}
async function publishNew(tmp,to){
  // The destination must not be replaced if another writer wins the race.
  try{await fs.link(tmp,to)}
  catch(e){
    if(!['ENOTSUP','EOPNOTSUPP','ENOSYS','EPERM','EXDEV'].includes(e.code))throw e;
    await fs.copyFile(tmp,to,fs.constants.COPYFILE_EXCL);
    check(await digest(tmp)===await digest(to),'Destination verification failed');
  }
  await fs.unlink(tmp);
}
export async function restore({src},id,ctx={}){
  const rec=await manifest(src,id);
  const data=await filePath(src,privateDir+'/trash/'+id+'/data');
  check(await digest(data,ctx)===rec.hash,'Quarantined data changed');
  const to=await filePath(src,rec.p,true);
  await publishNew(data,to);
  return {mode:'restored',items:[brief(rec)]};
}

export async function plan({src,dst},ctx={}){
  check(dst,'Choose a backup target');
  const left=await walk(src,ctx),right=await walk(dst,ctx);
  const skipped=left.skipped.map(x=>({...x,side:'source'})).concat(right.skipped.map(x=>({...x,side:'target'})));
  const todo=[],items=[],folders=[];
  const names=new Map(),seen=new Set();
  const all=right.dirs.concat(right.files.map(f=>f.p));
  const blocked=new Set();
  for(const p of all){
    if(names.has(norm(p)))blocked.add(norm(p));
    names.set(norm(p),p);
  }
  const lookup=new Map(right.files.map(f=>[f.p,f]));
  for(const p of left.dirs.concat(left.files.map(f=>f.p))){
    const key=norm(p);
    if(seen.has(key)||(names.has(key)&&names.get(key)!==p))blocked.add(key);
    seen.add(key);
  }
  const conflict=p=>p.split('/').some((_,i,parts)=>blocked.has(norm(parts.slice(0,i+1).join('/'))));
  for(const dir of left.dirs){
    if(lookup.has(dir))blocked.add(norm(dir));
    if(conflict(dir))skipped.push({p:dir,error:'Folder or case collision'});
    else if(!names.has(norm(dir)))folders.push(dir);
  }
  let unchanged=0,bytes=0;
  for(const file of left.files){
    const {p}=file;
    tick(ctx,p);
    if(conflict(p)||(names.has(norm(p))&&!lookup.has(p))){skipped.push({p,error:'Name collision'});continue}
    try{
      const previous=lookup.get(p);
      const hash=await digest(await filePath(src,p),ctx,file.stat);
      const old=previous?await digest(await filePath(dst,p),ctx,previous.stat):null;
      if(hash===old){unchanged++;continue}
      todo.push({file,previous,hash,old});
      items.push({...brief(file),kind:previous?'update':'new'});
      bytes+=file.size;
    }catch(e){ctx.signal?.throwIfAborted();skipped.push({p,error:e.message})}
  }
  const extra=right.files.filter(f=>!seen.has(norm(f.p))).map(brief);
  return {todo,folders,view:{mode:'plan',unchanged,bytes,items,folders:folders.length,extra,skipped,updates:todo.filter(t=>t.previous).length}};
}
async function copyPart(source,partial,task,ctx){
  const s=await info(partial);
  check(!s||(regular(s)&&s.nlink===1),'Unsafe partial file');
  const input=await fs.open(source,'r');
  let output;
  try{
    check(same(task.file.stat,await input.stat()),'Source changed, scan again');
    output=await fs.open(partial,s?'r+':'wx+');
    const file=await output.stat();
    check(regular(file)&&file.nlink===1&&(!s||same(s,file)),'Partial file changed');
    const buf=Buffer.allocUnsafe(folderSize),prior=Buffer.allocUnsafe(folderSize);
    let pos=0,reused=0,matching=true;
    while(pos<task.file.size){
      tick(ctx,task.file.p);
      const {bytesRead:n}=await input.read(buf,0,Math.min(buf.length,task.file.size-pos),pos);
      check(n>0,'Unexpected end of source');
      if(matching&&pos+n<=file.size){
        const old=await output.read(prior,0,n,pos);
        matching=old.bytesRead===n&&buf.subarray(0,n).equals(prior.subarray(0,n));
      }else matching=false;
      if(matching)reused+=n;
      else{
        let offset=0;
        while(offset<n){
          const {bytesWritten}=await output.write(buf,offset,n-offset,pos+offset);
          check(bytesWritten>0,'Write failed');offset+=bytesWritten;
        }
      }
      pos+=n;ctx.chunk?.(pos,task.file.size,reused);
    }
    await output.truncate(pos);await output.sync();
    check(same(task.file.stat,await input.stat()),'Source changed during copy');
    return reused;
  }finally{await input.close();await output?.close()}
}
export async function execute({src,dst},preview,update,ctx={}){
  check(preview?.todo&&dst,'Run a preview first');
  const result={mode:'completed',items:[],skipped:[...preview.view.skipped],reused:0,unchanged:preview.view.unchanged,folders:0};
  for(const p of preview.folders){
    tick(ctx,p);
    try{await directory(src,p);await directory(dst,p,true);result.folders++}
    catch(e){result.skipped.push({p,error:e.message})}
  }
  for(const task of preview.todo){
    const {file,previous,hash,old}=task;
    const {p}=file;
    tick(ctx,p);
    if(previous&&!update){result.skipped.push({p,error:'Updates disabled'});continue}
    try{
      const from=await filePath(src,p),to=await filePath(dst,p,true);
      const partial=await filePath(dst,privateDir+'/parts/'+idOf(p+'|'+hash)+'.part',true);
      const reused=await copyPart(from,partial,task,ctx);
      check(await digest(partial,ctx)===hash,'Partial verification failed');
      check(same(file.stat,await fs.lstat(from)),'Source changed');
      await fs.utimes(partial,file.stat.atime,file.stat.mtime);
      let archive;
      await filePath(dst,p);
      if(previous){
        check(await digest(to,ctx,previous.stat)===old,'Target changed');
        archive=privateDir+'/versions/'+Date.now()+'-'+randomUUID().slice(0,8)+'/'+p;
        const saved=await filePath(dst,archive,true);
        await fs.copyFile(to,saved,fs.constants.COPYFILE_EXCL);
        check(await digest(saved,ctx)===old&&same(previous.stat,await fs.lstat(to)),'Version copy failed or target changed');
        ctx.signal?.throwIfAborted();
        await fs.rename(partial,to);
      }else {
        ctx.signal?.throwIfAborted();
        await publishNew(partial,to);
      }
      result.reused+=reused;
      result.items.push({...brief(file),kind:previous?'updated':'copied',archive});
    }catch(e){ctx.signal?.throwIfAborted();result.skipped.push({p,error:e.message})}
  }
  return result;
}
