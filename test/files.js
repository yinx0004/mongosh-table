// MongoTab test of data file names against the files really on disk. Run with
// test/files.sh, which sets MT_NODE (m1: primary, default layout; m2:
// secondary, --directoryperdb --wiredTigerDirectoryForIndexes), MT_FILES (the
// .wt files under this node's dbPath, relative to it, space separated) and
// MT_OTHER (the same for the other node).
load('test/lib.js');
load('mongotab.js');

print('### env server=' + db.version() + ' shell=' + SHELL + ' (files: ' + MT_NODE + ')');
mt.config({ lang: 'zh', tz: 'UTC' });
function capOut(fn) {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { fn(); } finally { G.print = realPrint; }
  return lines.join('\n');
}
if (MT_NODE === 'm2') {
  db.getMongo().setReadPref('secondaryPreferred');
  if (typeof rs.secondaryOk === 'function') rs.secondaryOk(); else rs.slaveOk();
}
var v = db.version().split('.').map(Number), cat60 = v[0] >= 6, dpd = MT_NODE === 'm2';
var mine = MT_FILES.split(' ').filter(Boolean), other = MT_OTHER.split(' ').filter(Boolean);
// mt.idx() 的数据文件一节：kind、name、file 三列
var idxRows = function () {
  var out = capOut(function () { mt.idx('shop.orders', { showCmd: false }); }), rows = [], sec = out.split('── 数据文件')[1] || '';
  sec.split('\n').forEach(function (l) { var m = /^\| (collection|index) +\| (\S*) +\| (\S+) +\|$/.exec(l); if (m) rows.push({ kind: m[1], name: m[2], file: m[3] }); });
  return { out: out, rows: rows };
};
var ix = idxRows();

run('files: mt.idx on disk', function () {
  var r = ix.rows;
  print(r.length === 3 && r[0].kind === 'collection' && r[1].name === '_id_' && r[2].name === 'a_1' ? 'three files' : ix.out);
  print(r.every(function (x) { return mine.indexOf(x.file) >= 0; }) ? 'on this disk' : JSON.stringify(r) + '\n' + mine.join(' '));
  print(r.every(function (x) { return other.indexOf(x.file) < 0; }) ? 'not on the other' : JSON.stringify(r));
  print(r.every(function (x) { return dpd ? /^shop\/(collection|index)\/\d+--?\d+\.wt$/.test(x.file) : /^(collection|index)-\d+--?\d+\.wt$/.test(x.file); }) ? 'layout' : JSON.stringify(r));
}, ['three files', 'on this disk', 'not on the other', 'layout']);

run('files: mt.colls file', function () {
  var r = ix.rows, base = r[2].file.replace(/^.*\//, '');
  // 完整路径、在目录里 ls 出的文件名（directoryPerDB 时没有目录）、贴整个 ls
  var out = capOut(function () { mt.colls({ file: ['/data/db/' + r[0].file, base] }); });
  print(out.indexOf(cat60 ? '$listCatalog' : '$collStats') >= 0 ? 'path' : out);
  print(new RegExp('\\| /data/db/' + r[0].file.replace(/[./-]/g, '\\$&') + ' +\\| shop\\.orders +\\| collection +\\|').test(out) ? 'full path' : out);
  print(new RegExp('\\| ' + base.replace(/[.-]/g, '\\$&') + ' +\\| shop\\.orders +\\| index +\\| a_1 +\\|').test(out) ? 'base name' : out);
  var all = capOut(function () { mt.colls({ file: MT_FILES, showCmd: false, table: true }); });
  var shop = (all.match(/\| shop\.(orders|users) +\|/g) || []).length;
  print(shop === 5 ? 'whole ls' : shop + '\n' + all);
}, ['path', 'full path', 'base name', 'whole ls']);

// 另一个节点上的文件：这里没有，提示连到那个节点
run('files: other node', function () {
  var f = other.filter(function (x) { return /(^|\/)collection[-/]/.test(x); }).filter(function (x) { return mine.indexOf(x) < 0; })[0];
  var out = capOut(function () { mt.colls({ file: f, showCmd: false }); });
  print(/\| 没找到 +\|/.test(out) && /别的节点上的文件/.test(out) && /当前是 \S+:27017）/.test(out) ? 'not here' : f + '\n' + out);
}, ['not here']);
finish();
