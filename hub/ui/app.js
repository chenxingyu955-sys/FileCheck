const $=id=>document.getElementById(id);
const node=(tag,cls='',text='')=>{
  const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;
};
const btn=(text,handler,cls='')=>{
  const b=node('button',cls,text);b.onclick=handler;return b;
};
const memory={get:k=>localStorage.getItem('fc2-'+k),put:(k,v)=>localStorage.setItem('fc2-'+k,v)};
let key=location.hash.slice(1)||sessionStorage.getItem('fc-key')||'';
history.replaceState(null,'',location.pathname);
let en=memory.get('language')==='en',dark=memory.get('theme')==='dark';
let state=null,report=null,rev=-1,page='analyze',tab='duplicate',selected=new Set(),query='',limit=100,threshold=100,polling=false;
const t=(cn,english)=>en?english:cn;
const sizes=['B','KB','MB','GB','TB','PB'];
function size(n){
  let i=0;while(n>=1024&&i<sizes.length-1){n/=1024;i++}
  return Number(n.toFixed(i?2:0))+' '+sizes[i];
}
function labels(){
  return {analyze:t('空间分析','Storage'),plan:t('增量备份','Backup'),schedule:t('定时任务','Schedule'),
    trash:t('回收站','Recovery'),duplicate:t('重复文件','Duplicates'),largest:t('大文件','Large files'),empty:t('空文件夹','Empty folders'),
    similar:t('相似名称','Similar names'),skipped:t('未处理','Skipped'),backup:t('执行备份','Back up'),scheduled:t('每日备份','Daily backup'),
    move:t('移入回收站','Quarantine'),restore:t('恢复','Restore'),items:t('文件','Files'),extra:t('仅目标有','Target only'),
    new:t('新增','New'),update:t('需更新','Changed'),updated:t('已更新','Updated'),copied:t('已复制','Copied'),
    moved:t('已移入回收站','Quarantined'),restored:t('已恢复','Restored'),completed:t('备份完成','Backup complete')};
}
async function request(op,data={}){
  const res=await fetch('/api',{method:'POST',headers:{'Authorization':'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({op,...data})});
  const value=await res.json();
  if(!res.ok){
    if(res.status===401){$('auth').hidden=false;$('workspace').hidden=true;state=null;}
    throw Error(value.error);
  }
  return value;
}
function error(e){$('error').hidden=!e;$('error').textContent=e?.message||''}
function resetTable(){query='';limit=100;selected.clear()}
async function act(op,data={}){
  try{
    error(null);
    state=await request(op,{revision:rev,...data});
    render();
    await sync();
  }catch(e){error(e)}
}
async function sync(){
  if(polling)return;
  polling=true;
  try{
    const old=state;
    state=await request('state');
    if(!old){
      en=memory.get('language')?en:state.lang==='en';
      dark=memory.get('theme')?dark:!!state.dark;
      sessionStorage.setItem('fc-key',key);
      $('auth').hidden=true;$('workspace').hidden=false;error(null);
    }
    if(!state.task&&rev!==state.revision){
      const result=await request('report');
      report=result.report;rev=result.revision;
      tab=report?.mode==='analysis'?'duplicate':'items';
      resetTable();
      if(report&&page!=='schedule')page=report.mode==='analysis'?'analyze':['trash','moved','restored'].includes(report.mode)?'trash':'plan';
      render();
    } else if(!old||old.task!==state.task)render();
    else progress();
  }catch(e){error(e)}finally{polling=false}
}
function progress(){
  const status=$('status');
  status.replaceChildren();
  status.hidden=!state.task&&!state.problem;
  if(state.task){
    const p=node('progress');
    const transfer=state.transfer;
    if(transfer?.size){p.max=transfer.size;p.value=transfer.pos}
    status.append(node('div','',(labels()[state.task]||state.task)+' · '+state.progress),p);
  }else if(state.problem){
    status.textContent=state.problem==='cancelled'?t('已停止。已完成的操作会保留，重新预览后可继续。','Stopped. Completed changes remain. Preview again to resume.'):state.problem;
  }
}
function panel(cls=''){
  const n=node('div','panel '+cls);$('content').append(n);return n;
}
function blank(title,detail){
  const n=panel('empty');
  n.innerHTML='<svg aria-hidden="true" viewBox="0 0 112 76"><rect x="4" y="5" width="74" height="54" rx="7" fill="#0a7569"/><path d="M8 12h28l9 9h41v35H8Z" fill="#b3eadd"/><path d="M4 32q0-7 6-7h75q6 0 4 7l-6 31q-1 6-7 6H14q-6 0-7-6Z" fill="#34ab94"/><circle cx="80" cy="48" r="16" fill="#d1f2eb" stroke="#34586d" stroke-width="5"/><path d="m92 60 13 12" stroke="#34586d" stroke-width="7" stroke-linecap="round"/></svg>';
  n.append(node('h2','',title),node('p','',detail));
}
function chart(){
  const n=panel('chart'),parts=report.usage.slice(0,5);
  if(report.usage.length>5)parts.push({p:t('其他','Other'),size:report.usage.slice(5).reduce((a,x)=>a+x.size,0)});
  const colors=['#009982','#4586bd','#dfa144','#8766bd','#c9737c','#8b9fae'];
  let deg=0;
  const stops=[],donut=node('div','donut'),hole=node('div','hole'),legend=node('div','legend');
  parts.forEach((item,i)=>{
    const pct=report.bytes?item.size/report.bytes*100:0;
    stops.push(colors[i]+' '+deg+'% '+(deg+pct)+'%');deg+=pct;
    const dot=node('span','dot'),track=node('div','track'),fill=node('div','fill');
    dot.style.background=fill.style.background=colors[i];fill.style.width=pct+'%';track.append(fill);
    const label=node('span','ellipsis',item.p==='/'?t('根目录文件','Root files'):item.p);
    label.title=label.textContent+' · '+pct.toFixed(1)+'%';
    legend.append(dot,label,track,node('span','end',size(item.size)));
  });
  if(report.bytes)donut.style.background='conic-gradient('+stops.join(',')+')';
  hole.append(node('b','',size(report.bytes)),t('文件总大小','Total size'));donut.append(hole);
  const stats=node('div','stats');
  stats.append(node('b','',report.count.toLocaleString()),node('p','',t('文件 · ','Files · ')+report.folders+t(' 个文件夹',' folders')),
    node('b','',size(report.savings)),node('p','',t('可隔离的重复文件','Identical copies')));
  n.append(donut,legend,stats);
}
function checkbox(text,initial=false){
  const label=node('label'),box=node('input');box.type='checkbox';box.checked=initial;label.append(box,text);return {label,box};
}
function table(host,headers,rows){
  const grid=node('table'),head=node('tr'),body=node('tbody');
  headers.forEach(([text,width])=>{const th=node('th','',text);if(width)th.style.width=width;head.append(th)});
  grid.createTHead().append(head);
  for(const fields of rows){
    const tr=node('tr');
    for(const field of fields){const cell=node('td');cell.append(field??'');tr.append(cell)}
    body.append(tr);
  }
  grid.append(body);host.append(grid);
  if(!rows.length)host.append(node('p','empty',t('没有符合条件的记录。','No matching items.')));
}
function records(tabs){
  const n=panel(),nav=node('div','tabs'),bar=node('div','toolbar'),container=node('div');
  if(!tabs.includes(tab))tab=tabs[0];
  for(const id of tabs){
    const b=btn(labels()[id]+' '+report[id].length,()=>{tab=id;resetTable();render()},id===tab?'active':'');
    nav.append(b);
  }
  if(tabs.length>1)n.append(nav);
  n.append(bar,container);
  const search=node('input');search.type='search';search.placeholder=t('搜索相对路径','Search paths');search.value=query;
  search.oninput=()=>{query=search.value;limit=100;draw()};bar.append(search);
  if(tab==='largest'){
    const f=node('select');
    for(const level of [0,1,10,100,500,1024])f.add(new Option(level?'≥ '+level+' MB':t('所有文件','All files'),level,false,level===threshold));
    f.onchange=()=>{threshold=Number(f.value);limit=100;draw()};bar.append(f);
  }
  let move;
  if(tab==='duplicate'){
    const caption=node('div','caption');
    if(state.canClean){
      move=btn('',()=>{
        if(confirm(t('将勾选的重复副本移入源目录的 FileCheck 回收站？保留文件不动。隔离不会释放磁盘空间。','Move checked copies into FileCheck recovery in the source folder? Originals remain. This does not free disk space.')))
          act('move',{ids:[...selected]});
      },'warn');
      caption.append(move);
    }else caption.textContent=t('当前源目录只读','Read-only source');
    bar.append(caption);
    container.before(node('p','',t('仅列出可比对的非空副本。硬链接只展示，不允许移动。','Only nonempty copies are listed. Hard links cannot be moved.')));
  }
  if(tab==='similar')container.before(node('p','warning',t('根据名称、扩展名及副本后缀分组，不代表内容相同。','Name and extension matches only. Contents may differ.')));
  const update=()=>{if(move){move.disabled=!selected.size;move.textContent=labels().move+' ('+selected.size+')'}};
  function draw(){
    container.replaceChildren();selected.clear();update();
    const matches=report[tab].filter(x=>(tab!=='largest'||x.size>=threshold*1024*1024)&&(x.p+' '+(x.keep||'')).toLowerCase().includes(query.toLowerCase()));
    const display=matches.slice(0,limit);
    const headers=[[t('相对路径','Relative path')]];
    if(!['empty','skipped'].includes(tab))headers.push([t('大小','Size'),'18%']);
    if(tab==='duplicate'||tab==='similar')headers.push([tab==='duplicate'?t('保留文件','Keep'):t('相似文件','Similar file')]);
    if(tab==='skipped')headers.push([t('原因','Reason')]);
    if(tab==='items')headers.push([t('状态','Status')]);
    if(tab==='duplicate'&&move)headers.unshift([t('选取','Pick'),'12%']);
    const rows=display.map(x=>{
      const row=[x.p];
      if(tab==='duplicate'&&move){
        const check=checkbox('');
        check.box.disabled=!x.id;check.box.setAttribute('aria-label',x.p);
        check.box.onchange=()=>{if(check.box.checked)selected.add(x.id);else selected.delete(x.id);update()};row.unshift(check.label);
      }
      if(!['empty','skipped'].includes(tab))row.push(size(x.size));
      if(tab==='duplicate'||tab==='similar')row.push(x.keep);
      if(tab==='skipped')row.push(x.error);
      if(tab==='items'){
        if(report.mode==='trash'){
          const cell=node('div','caption');cell.append(new Date(x.at).toLocaleString());
          if(state.canClean)cell.append(btn(labels().restore,()=>{
            if(confirm(t('恢复到原路径？已占用时跳过。','Restore to the original path? Existing files will be kept.')+'\n'+x.p))act('restore',{id:x.id});
          }));
          row.push(cell);
        }else row.push((labels()[x.kind]||labels()[report.mode])+(x.archive?'\n'+x.archive:''));
      }
      return row;
    });
    table(container,headers,rows);
    if(matches.length>limit)container.append(btn(t('显示更多','Show more')+' · '+limit+' / '+matches.length,()=>{limit+=100;draw()},'more'));
  }
  draw();
}

function backup(){
  if(!state.target){blank(t('还没有目标目录','No target selected'),t('在桌面端选择目标目录后重新打开工作台，或为服务器配置备份目录。','Select a target and reopen the workspace or configure a server target.'));return}
  if(!['plan','completed'].includes(report?.mode)){
    blank(t('先查看需要复制的内容','Preview changes first'),t('按文件内容比较差异，保留目标独有文件。未完成的片段会在重新执行时核对并复用。','Compare contents, keep target-only files and reuse verified partial copies on the next run.'));return;
  }
  const n=panel(),preview=report.mode==='plan';
  n.append(node('h2','',preview?
    t('待处理 ','Pending ')+report.items.length+' · '+size(report.bytes)+' · '+report.folders+t(' 个新目录',' new folders'):
    labels().completed+' · '+report.items.length+t(' 个文件',' files')+' · '+report.folders+t(' 个目录',' folders')),
    node('p','',t('一致 ','Identical ')+report.unchanged+'  ·  '+labels().skipped+' '+report.skipped.length+'  ·  '+
      (preview?t('目标独有文件将保留。','Target-only files stay in place.'):t('已复用片段 ','Resumed ')+size(report.reused))));
  if(preview){
    const controls=node('div','controls');
    const version=checkbox(t('允许更新已有文件，先归档旧版','Update existing files after saving old versions'));
    const copy=btn('',()=>{
      const updates=version.box.checked?report.updates:0;
      const count=report.items.length-report.updates+updates;
      if(confirm(t('备份全部预览范围（含筛选隐藏项），文件数 ','Back up all previewed files including filtered rows. Files ')+count+
        t('，其中更新 ',' · Updates ')+updates+t('。不删除目标独有文件。继续？',' · Keep target-only files. Continue?')))act('backup',{update:version.box.checked});
    },'primary');
    function refresh(){const count=report.items.length-(version.box.checked?0:report.updates);copy.textContent=labels().backup+' ('+count+')';copy.disabled=!(count+report.folders)}
    if(report.updates)controls.append(version.label);
    version.box.onchange=refresh;refresh();controls.append(copy);n.append(controls);
    if(report.updates)n.append(node('p','line',t('旧版保存在目标目录 .filecheck-v2/versions 中，请预留空间。','Old versions use space under .filecheck-v2/versions in the target.')));
  }
  records(preview?['items','extra','skipped']:['items','skipped']);
}
function schedule(){
  const n=panel(),s=state.schedule;
  n.append(node('h2','',labels().scheduled));
  const controls=node('div','controls');
  const enabled=checkbox(t('启用每日备份','Enable daily backup'),s.enabled);
  const time=node('input');time.type='time';time.value=s.hour;time.setAttribute('aria-label',t('时间','Time'));
  const update=checkbox(t('允许归档后更新已有文件','Archive and update existing files'),s.update);
  const save=btn(t('保存计划','Save schedule'),async()=>{
    if(enabled.box.checked&&!confirm(t('在服务运行期间每天自动写入目标目录。','Write to the target daily while the service runs.')+
      (update.box.checked?t(' 已有文件将先归档再更新。',' Existing files will be archived and replaced.'):'')+'\n'+state.target))return;
    await act('schedule',{enabled:enabled.box.checked,hour:time.value,update:update.box.checked});
  },'primary');
  save.disabled=!state.target;
  controls.append(enabled.label,time,update.label,save);
  n.append(controls,node('p','line',t('使用服务器本地时间。保持工作台服务开启，停机期间错过的当日任务会在重启后补跑一次。','Uses server local time. Keep the service running. A missed run from today is started after restart.')));
  if(!state.target)n.append(node('p','warning',t('请先配置目标目录。','Configure a target first.')));
  const history=panel();
  history.append(node('h2','line',t('最近 30 次操作','Last 30 operations')));
  table(history,[[t('时间','Time')],[t('操作','Action')],[t('结果','Result')]],s.runs.map(r=>[
    new Date(r.started).toLocaleString(),labels()[r.kind],r.problem||t('文件 ','Files ')+r.files+' · '+labels().skipped+' '+r.skipped
  ]));
}
function render(){
  if(!state)return;
  const lang=labels();
  document.documentElement.lang=en?'en':'zh-CN';
  document.documentElement.classList.toggle('dark',dark);
  $('theme').textContent=dark?t('浅色','Light'):t('深色','Dark');
  $('lang').textContent=t('English','简体中文');
  $('nav').replaceChildren(...['analyze','plan','schedule','trash'].map(id=>btn(lang[id],()=>{
    page=id;resetTable();
    if(id==='trash'&&!state.task)act('trash');else render();
  },page===id?'active':'')));
  $('title').textContent=lang[page];
  $('hint').textContent={
    analyze:t('按一级目录统计文件大小，使用 SHA-256 核对重复内容。','Review folder sizes and verify matching files with SHA-256.'),
    plan:t('单向复制源目录的新增内容，按需更新已有文件。','Copy new files from the source and optionally update existing files.'),
    schedule:t('为当前目录组合设置每日备份，查看执行记录。','Schedule daily backups for this folder pair and review activity.'),
    trash:t('这里保留已隔离的副本，恢复时不会覆盖已有文件。','Recover quarantined copies without overwriting files.')
  }[page];
  const go=$('go');
  go.hidden=!state.task&&page==='schedule';
  go.disabled=!state.task&&page==='plan'&&!state.target;
  go.textContent=state.task?t('停止任务','Stop task'):page==='analyze'?t('开始分析','Analyze'):page==='plan'?t('预览备份','Preview backup'):t('刷新','Refresh');
  go.onclick=()=>act(state.task?'cancel':page);
  $('route').replaceChildren(t('源目录','Source'),node('b','',state.source));
  if(state.target)$('route').append(node('span','','→'),node('b','',state.target));
  $('content').replaceChildren();progress();
  if(state.task)blank(lang[state.task],t('请保持服务运行。','Keep the service running.'));
  else if(page==='analyze'){
    if(report?.mode==='analysis'){chart();records(['duplicate','largest','similar','empty','skipped'])}
    else blank(t('查看哪些文件占用了空间','Find what takes up space'),t('首次分析只读取文件。扫描完成后，可查看重复副本、大文件、相似名称和空目录。','Start a read-only scan for duplicates, large files, similar names and empty folders.'));
  }else if(page==='plan')backup();
  else if(page==='schedule')schedule();
  else if(['trash','moved','restored'].includes(report?.mode)){
    if(report.mode!=='trash')panel().append(node('h2','',lang[report.mode]+' · '+report.items.length));
    records(report.skipped?.length?['items','skipped']:['items']);
  }else blank(lang.trash,t('点击刷新以载入记录。','Refresh to load recovery records.'));
  $('footer').textContent=t('仅统计可访问的普通文件，跳过链接和 .filecheck-v2。回收站仍占用磁盘空间。','Accessible regular files only. Links and .filecheck-v2 are excluded. Quarantine still uses disk space.');
}
$('theme').onclick=()=>{dark=!dark;memory.put('theme',dark?'dark':'light');document.documentElement.classList.toggle('dark',dark);$('theme').textContent=dark?t('浅色','Light'):t('深色','Dark')};
$('lang').onclick=()=>{en=!en;memory.put('language',en?'en':'zh');render()};
$('auth').onsubmit=e=>{e.preventDefault();key=$('key').value;$('key').value='';sync()};
if(key)sync();else $('auth').hidden=false;
setInterval(()=>{if(state)sync()},1200);
