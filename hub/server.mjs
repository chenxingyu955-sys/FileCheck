import http from 'node:http';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {workspace,analyze,plan,execute,trashList,quarantine,restore} from './core.mjs';

const ui=new URL('./ui/',import.meta.url);
const assets={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css']};
const defaults={enabled:false,hour:'02:00',update:false,last:'',runs:[]};
export async function createHub(options){
  const roots=await workspace(options.source,options.target);
  const key=options.key||randomBytes(32).toString('hex');
  if((options.external&&!options.key)||key.length<24)throw Error('Set FILECHECK_KEY to at least 24 characters');
  const host=options.external?'0.0.0.0':'127.0.0.1';
  const home=path.resolve(options.home);
  await fs.mkdir(home,{recursive:true});
  const scope=createHash('sha256').update(JSON.stringify(roots)).digest('hex');
  const settings=path.join(home,scope+'.json');
  let schedule={...defaults,runs:[]};
  try{schedule=JSON.parse(await fs.readFile(settings,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
  const dateKey=t=>[t.getFullYear(),t.getMonth()+1,t.getDate()].join('-');
  let task=null,report=null,prepared=null,revision=0,problem='',progress='',control=null,transfer=null;
  let saving=false;
  async function save(next){
    if(saving)throw Error('Settings busy');
    saving=true;
    try{
      const temp=settings+'.'+randomUUID();
      await fs.writeFile(temp,JSON.stringify(next),{flag:'wx',mode:0o600});
      await fs.rename(temp,settings);
      schedule=next;
    }finally{saving=false}
  }
  function state(){
    return {source:roots.src,target:roots.dst,canClean:!!options.canClean,task,revision,progress,transfer,problem,schedule,lang:options.lang,dark:options.dark};
  }
  function run(kind,fn){
    if(task||saving)throw Error('A task is already running');
    task=kind;problem='';progress='';transfer=null;control=new AbortController();
    const ctx={signal:control.signal,progress:p=>{progress=p},chunk:(pos,size,reused)=>{transfer={pos,size,reused}}};
    const work=(async()=>{
      const started=Date.now();
      try{
        const value=await fn(ctx);
        report=value.view??value;
        prepared=value.view?value:null;
      }catch(e){
        problem=ctx.signal.aborted?'cancelled':e.message;
        prepared=null;report=null;
      }finally{
        revision++;
        try{
          const summary={started,kind,problem,files:report?.items?.length??report?.count??0,skipped:report?.skipped?.length??0};
          await save({...schedule,runs:[summary,...schedule.runs].slice(0,30)});
        }catch(e){problem=problem||e.message}
        progress='';transfer=null;task=null;control=null;
      }
    })();
    return work;
  }
  async function due(now=new Date()){
    if(!schedule.enabled||!roots.dst||task||saving||schedule.last===dateKey(now))return;
    if(now.getHours()*60+now.getMinutes()<Number(schedule.hour.slice(0,2))*60+Number(schedule.hour.slice(3)))return;
    // A persisted run claim avoids starting the same job again after a restart.
    await save({...schedule,last:dateKey(now)});
    await run('scheduled',async ctx=>execute(roots,await plan(roots,ctx),schedule.update,ctx));
  }
  async function action(input){
    const {op}=input;
    if(op==='state')return state();
    if(op==='report')return {report,revision};
    if(op==='cancel'){control?.abort();return state()}
    if(task||saving)throw Error('Task in progress');
    if(op==='schedule'){
      if(!roots.dst||!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.hour))throw Error('Invalid time or target');
      const now=new Date();
      const passed=now.getHours()*60+now.getMinutes()>=Number(input.hour.slice(0,2))*60+Number(input.hour.slice(3));
      await save({...schedule,enabled:input.enabled===true,hour:input.hour,update:input.update===true,
        last:passed?dateKey(now):schedule.last});
    } else if(op==='analyze')run(op,ctx=>analyze(roots,ctx));
    else if(op==='plan')run(op,ctx=>plan(roots,ctx));
    else if(op==='trash')run(op,async ctx=>{
      const skipped=[];
      return {mode:'trash',items:await trashList(roots,skipped,ctx),skipped};
    });
    else {
      if(input.revision!==revision)throw Error('Refresh stale preview');
      if(op==='backup'&&prepared?.todo)run(op,ctx=>execute(roots,prepared,input.update===true,ctx));
      else if(op==='move'&&options.canClean&&prepared?.candidates)
        run(op,ctx=>quarantine(roots,prepared,input.ids,ctx));
      else if(op==='restore'&&options.canClean&&report?.mode==='trash'&&report.items.some(x=>x.id===input.id))
        run(op,ctx=>restore(roots,input.id,ctx));
      else throw Error('Unsupported action');
    }
    return state();
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'");
    function send(code,obj){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj))}
    try{
      if(req.method==='GET'&&Object.hasOwn(assets,req.url)){
        const [file,mime]=assets[req.url];
        const buf=await fs.readFile(new URL(file,ui));
        res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'});res.end(buf);return;
      }
      if(req.method!=='POST'||req.url!=='/api')return send(404,{error:'Not found'});
      if(req.headers.authorization!=='Bearer '+key)return send(401,{error:'Invalid access key'});
      if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin mismatch'});
      let body='';
      for await(const part of req){body+=part;if(body.length>1024*1024)throw Error('Request too large')}
      send(200,await action(JSON.parse(body)));
    }catch(e){send(400,{error:e.message})}
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(options.port??0,host,ok));
  const timer=setInterval(()=>due().catch(e=>{problem=e.message}),15000);
  const url='http://127.0.0.1:'+server.address().port+'/';
  return {url,key,action,due,state,async close(){
    clearInterval(timer);control?.abort();
    await new Promise(resolve=>server.close(resolve));
    while(task||saving)await new Promise(resolve=>setTimeout(resolve,25));
  }};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const env=process.env;
  try {
    const local=env.FILECHECK_DESKTOP==='1';
    const hub=await createHub({source:env.FILECHECK_SOURCE||'/source',target:env.FILECHECK_TARGET||undefined,
      home:env.FILECHECK_HOME||'/state',external:!local,port:local?0:8080,key:local?null:env.FILECHECK_KEY,
      canClean:env.FILECHECK_CLEAN==='1',lang:env.FILECHECK_LANG||'zh',dark:env.FILECHECK_DARK==='1'});
    console.log(local?hub.url+'#'+hub.key:'FileCheck is listening on container port 8080');
    async function stop(){await hub.close();process.exit(0)}
    process.once('SIGTERM',stop);process.once('SIGINT',stop);
    if(local){
      process.stdin.resume();
      process.stdin.once('end',stop);
      process.stdin.once('data',stop);
    }
  }catch(e){console.error(e.message);process.exitCode=1}
}
