const test = require('node:test');
const assert = require('node:assert/strict');
const {inspect, fromFiles, walk} = require('./scan');
const file = path => ({path, kind:'file'});
const dir = path => ({path, kind:'directory'});
const types = (...args) => inspect(...args).map(item => item.type);

test('Windows device names, punctuation and endings', () => {
  assert.deepEqual(types(['con.xlsx','Lpt¹.log','COM9','PRN .csv','ab?.txt','a:b','note.','a '].map(file)),
    ['保留名称','保留名称','保留名称','保留名称','非法字符','非法字符','结尾异常','结尾异常']);
  assert.deepEqual(types(['COM10','lpt10.xls','auxiliary','CONSOLE','file.txt'].map(file)), []);
});
test('Windows path includes optional destination root', () => {
  const items = [file('abc/'+'a'.repeat(250))];
  assert.deepEqual(types(items, [], 'windows', 'D:\\a\\'), []);
  assert.deepEqual(types(items, [], 'windows', 'D:\\ab\\'), ['长路径风险']);
});
test('NAS limit counts bytes, not characters', () => {
  assert.deepEqual(types([file('中'.repeat(85)),file('中'.repeat(86)),file('con')], [], 'nas'),['名称过长']);
});
test('case, composed characters and independent parent directories', () => {
  const src = ['a/Foo','a/foo','b/foo','é','e\u0301'].map(file);
  assert.deepEqual(inspect(src).map(f=>f.other),['a/Foo','é']);
});
test('matching folders can merge, files and type mismatches need review', () => {
  const source = [dir('a'),file('a/b'),dir('c'),file('d')];
  const target = [dir('a'),file('a/B'),file('c'),dir('d')];
  assert.deepEqual(inspect(source,target).map(item=>item.path),['a/b','c','d']);
});
test('folder input removes the selected root and creates parents once', () => {
  assert.deepEqual(fromFiles(['root/a/b','root/a/c'].map(webkitRelativePath=>({webkitRelativePath}))),
    [dir('a'),file('a/b'),file('a/c')]);
});
test('directory handles include empty folders and do not read file bytes', async () => {
  const root = {values:()=>[{name:'empty',kind:'directory',values:()=>[]},
    {name:'x',kind:'file',getFile:()=>assert.fail('read contents')}]};
  assert.deepEqual(await walk(root),[dir('empty'),file('x')]);
});
test('unreadable folder aborts instead of returning a clean result', async () => {
  await assert.rejects(walk({values(){throw Error('denied');}}), /denied/);
});
