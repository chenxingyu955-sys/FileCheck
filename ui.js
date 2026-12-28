'use strict';
const el = id => document.getElementById(id);
const selected = {source: null, target: null};
let report, filtered, shown;

function clearReport() {
  report = null;
  filtered = [];
  el('rows').replaceChildren();
  el('results').hidden = el('badge').hidden = el('export').disabled = true;
  el('summary').textContent = '选择源文件夹后开始检查，或试用示例查看报告。';
  el('status').textContent = '';
}

function updateFolders() {
  for (const side of ['source', 'target']) {
    const source = side === 'source';
    const current = selected[side];
    el(side+'Name').textContent = current?.name || (source ? '选择源文件夹' : '选择目标文件夹');
    el(side+'Note').textContent = current
      ? (source ? '源目录' : '目标目录') + ' · ' + current.items.length + ' 项' + (current.partial ? ' · 兼容模式，未含空目录' : '')
      : (source ? '要迁移的文件和子目录' : '可选 · 对比已有文件');
  }
  el('run').disabled = !selected.source;
  clearReport();
}
function failure(error) {
  if (error.name === 'AbortError') return;
  el('status').textContent = '无法完成目录读取，未生成新报告。请检查权限后重新选择。' + error.message;
}
async function choose(side) {
  if (!window.showDirectoryPicker) {
    const picker = el('files');
    picker.value = '';
    picker.onchange = () => {
      if (!picker.files.length) return;
      try {
        selected[side] = {name:picker.files[0].webkitRelativePath.split('/')[0],
          items:FileCheck.fromFiles(picker.files), partial:true};
        updateFolders();
      } catch (error) { failure(error); }
    };
    picker.click();
    return;
  }
  try {
    const handle = await window.showDirectoryPicker({mode:'read'});
    document.querySelector('.setup').inert = true;
    el('demo').disabled = true;
    selected[side] = null;
    updateFolders();
    const progress = n => el('status').textContent = '读取目录中，已发现 ' + n + ' 项…';
    progress(0);
    const items = await FileCheck.walk(handle, progress);
    selected[side] = {name:handle.name, items};
    updateFolders();
  } catch (error) { failure(error); }
  finally {
    document.querySelector('.setup').inert = false;
    el('demo').disabled = false;
  }
}
function renderMore() {
  const nodes = document.createDocumentFragment();
  for (const item of filtered.slice(shown, shown + 100)) {
    const row = document.createElement('div');
    row.className = 'row';
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = item.type;
    const path = document.createElement('div');
    path.className = 'path';
    path.textContent = item.path;
    if (item.other) {
      const other = document.createElement('small');
      other.textContent = (item.type === '目标冲突' ? '目标 · ' : '源内 · ') + item.other;
      path.append(other);
    }
    const advice = document.createElement('p');
    advice.textContent = item.advice;
    row.append(tag, path, advice);
    nodes.append(row);
    shown++;
  }
  el('rows').append(nodes);
  el('more').hidden = shown >= filtered.length;
}
function applyFilters() {
  const q = el('query').value.toLowerCase();
  const t = el('filter').value;
  filtered = report.findings.filter(f => (!t || f.type === t) &&
    (f.path.toLowerCase().includes(q) || f.other.toLowerCase().includes(q)));
  shown = 0;
  el('rows').replaceChildren();
  if (!filtered.length) el('rows').textContent = '没有符合条件的记录。';
  renderMore();
}
function run(demo = false) {
  const {source, target} = selected;
  const profile = el('profile').value;
  const prefix = profile === 'windows' ? el('prefix').value : '';
  const findings = FileCheck.inspect(source.items, target?.items, profile, prefix);
  report = {demo, profile, prefix, source: source.name, target:target?.name || null,
    sourceCount:source.items.length, targetCount:target?.items.length ?? null,
    partial:!!(source.partial || target?.partial), findings};
  el('summary').textContent = '源目录 ' + report.sourceCount + ' 项，' +
    (target ? '目标目录 ' + report.targetCount + ' 项。' : '未比对目标目录。') +
    (findings.length ? '发现 ' + findings.length + ' 条风险。' : '在可见条目中未发现所选规则覆盖的风险。') +
    (profile === 'windows' && !prefix.trim() ? '路径长度仅按相对路径估算。' : '');
  el('badge').hidden = !demo;
  el('results').hidden = !findings.length;
  el('export').disabled = false;
  el('query').value = '';
  el('filter').replaceChildren(new Option('全部风险', ''));
  for (const t of new Set(findings.map(f => f.type))) el('filter').add(new Option(t,t));
  applyFilters();
}
function reset() {
  selected.source = selected.target = null;
  el('profile').value = 'windows';
  el('prefixLabel').hidden = false;
  el('prefix').value = el('files').value = '';
  updateFolders();
}
for (const side of ['source','target']) el(side).onclick = () => {
  if (selected.source?.demo) reset();
  choose(side);
};
el('run').onclick = () => run(!!selected.source?.demo);
el('demo').onclick = () => {
  reset();
  const make = paths => paths.map(path => ({path,kind:'file'}));
  selected.source = {demo:true,name:'示例 · 移动硬盘',items:make(['旅行.jpg','IMG_0182.JPG','img_0182.jpg','预算:草案.xlsx','CON.txt','视频.mp4'])};
  selected.target = {demo:true,name:'示例 · 家庭 NAS',items:make(['旅行.jpg','清单.csv'])};
  updateFolders();
  run(true);
};
el('help').onclick = () => el('instructions').showModal();
el('reset').onclick = reset;
el('profile').onchange = () => {
  el('prefixLabel').hidden = el('profile').value !== 'windows';
  clearReport();
};
el('prefix').oninput = clearReport;
el('more').onclick = renderMore;
el('filter').onchange = el('query').oninput = applyFilters;
el('export').onclick = () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(report,null,2)], {type:'application/json'}));
  link.download = report.demo ? 'FileCheck-example.json' : 'FileCheck.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
};
reset();
