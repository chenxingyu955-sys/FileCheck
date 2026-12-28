// The UI and Node tests share this path-only scanner. No filesystem writes.
const FileCheck = (() => {
  const forbidden = /[<>:"|?*\\\x00-\x1f]/u;
  const reserved = /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]) *(\.|$)/i;
  const utf8 = new TextEncoder();
  const key = path => path.normalize('NFC').toUpperCase();
  const basename = path => path.slice(path.lastIndexOf('/') + 1);

  function inspect(source, target = [], profile = 'windows', prefix = '') {
    const found = [];
    const seen = new Map();
    const existing = new Map();
    const emit = (type, path, advice, other = '') => found.push({type, path, advice, other});
    for (const item of target) {
      const id = key(item.path);
      if (!existing.has(id)) existing.set(id, []);
      existing.get(id).push(item);
    }
    const root = prefix.trim().replace(/[\\/]+$/, '');
    for (const {path, kind} of source) {
      const name = basename(path);
      if (profile === 'windows') {
        if (forbidden.test(name)) emit('非法字符', path, '替换 Windows 不允许的字符。');
        if (reserved.test(name)) emit('保留名称', path, '更改主文件名，仅修改扩展名无效。');
        if (/[ .]$/.test(name)) emit('结尾异常', path, '去掉名称末尾的空格或句点。');
        if (name.length > 255) emit('名称过长', path, '缩短名称至 255 个 UTF-16 代码单元以内。');
        const length = path.length + (root ? root.length + 1 : 0);
        if (length >= 260) emit('长路径风险', path, '路径长度 ' + length + '，旧版 Windows 应用可能无法打开。');
      } else if (utf8.encode(name).length > 255) {
        emit('名称过长', path, '名称超过 255 个 UTF-8 字节，请按目标卷限制缩短。');
      }
      const id = key(path);
      if (seen.has(id)) emit('源内重名', path, '大小写或 Unicode 规范化后可能重名，请先区分名称。', seen.get(id));
      else seen.set(id, path);
      for (const match of existing.get(id) || []) {
        if (kind === 'directory' && match.kind === kind && path === match.path) continue;
        emit('目标冲突', path, kind === match.kind ? '目标中有同名或近似名称，请核实后再合并。' : '文件和目录同名，请先改名或调整位置。', match.path);
      }
    }
    return found;
  }

  // FileList paths share one selected root. Reconstruct visible parent directories.
  function fromFiles(files) {
    const result = [];
    const dirs = new Set();
    for (const file of files) {
      const [, ...parts] = file.webkitRelativePath.split('/');
      const path = parts.join('/');
      if (!path) throw new Error('浏览器未提供相对路径，请改用桌面版 Chrome 或 Edge。');
      for (let i = 1; i < parts.length; i++) {
        const dir = parts.slice(0, i).join('/');
        if (!dirs.has(dir)) {
          result.push({path: dir, kind: 'directory'});
          dirs.add(dir);
        }
      }
      result.push({path, kind: 'file'});
    }
    return result;
  }
  async function walk(handle, onProgress = () => {}) {
    const items = [];
    const queue = [[handle, '']];
    while (queue.length) {
      const [dir, prefix] = queue.pop();
      for await (const entry of dir.values()) {
        const path = prefix + entry.name;
        items.push({path, kind: entry.kind});
        if (entry.kind === 'directory') queue.push([entry, path + '/']);
        if (items.length % 500 === 0) onProgress(items.length);
      }
    }
    return items;
  }
  return {inspect, fromFiles, walk};
})();
if (typeof module !== 'undefined') module.exports = FileCheck;
