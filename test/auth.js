// MongoTab test against a mongod started with --auth. Run with test/auth.sh,
// which logs in as ops (root).
load('test/lib.js');
load('mongotab.js');

print('### env server=' + db.version() + ' shell=' + SHELL + ' (--auth)');
mt.config({ lang: 'zh', tz: 'UTC' });
function capOut(fn) {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { fn(); } finally { G.print = realPrint; }
  return lines.join('\n');
}
var admin = db.getSiblingDB('admin');
db.getSiblingDB('mtusr').createUser({ user: 'app', pwd: 'apppw', roles: ['readWrite'] });

run('auth: mt.users as root', function () {
  var out = capOut(function () { mt.users({ showCmd: false }); });
  print(/authorization: enabled/.test(out) && /currentUser: ops@admin/.test(out) ? 'header' : out);
  print(/\| ops +\| admin \| root +\|/.test(out) && /\| app +\| mtusr \| readWrite \|/.test(out) ? 'users' : out);
  print(/注意：能给自己授予任何权限的用户：ops@admin/.test(out) && !/没开认证/.test(out) ? 'notes' : out);
}, ['header', 'users', 'notes']);

// 只有 readWrite 的用户：没有 viewUser，打印一行说明
run('auth: mt.users without viewUser', function () {
  var c = new Mongo(MT_HOST), d = c.getDB('mtusr');   // MT_HOST：test/auth.sh 传进来
  d.auth('app', 'apppw');
  var saved = db;
  db = d;   // eslint-disable-line no-global-assign
  try { mt.users(); } finally { db = saved; }   // eslint-disable-line no-global-assign
}, ['mongotab: 没有查看用户的权限（usersInfo）']);

// mt.colls({file})：没有 readAnyDatabase / backup 时 6.0 起的 $listCatalog 不能用，改为逐个集合查 $collStats（clusterMonitor 就够），写明
run('auth: mt.colls file without readAnyDatabase', function () {
  var ud = db.getSiblingDB('mtusr');
  ud.c.insertOne({ a: 1 });
  var f = ud.c.aggregate([{ $collStats: { storageStats: {} } }]).toArray()[0].storageStats.wiredTiger.uri.replace(/^statistics:table:/, '') + '.wt';
  admin.createUser({ user: 'mon', pwd: 'monpw', roles: ['clusterMonitor', { role: 'read', db: 'mtusr' }] });
  var c = new Mongo(MT_HOST), d = c.getDB('admin');
  d.auth('mon', 'monpw');
  var saved = db, out;
  db = d.getSiblingDB('test');   // eslint-disable-line no-global-assign
  try { out = capOut(function () { mt.colls({ file: f }); }); } finally { db = saved; }   // eslint-disable-line no-global-assign
  var v = db.version().split('.').map(Number);
  print(new RegExp('\\| ' + f.replace(/[.-]/g, '\\$&') + ' +\\| mtusr\\.c +\\| collection +\\|').test(out) ? 'found' : out);
  print(v[0] < 6 || /注意：\$listCatalog 用不了（没有权限：要 readAnyDatabase 或 backup 角色），改为逐个集合查 \$collStats/.test(out) && /-- every db: each collection/.test(out) ? 'fallback' : out);
}, ['found', 'fallback']);

// mt.cmds() 里的 runsOn 和实际行为对得上（test/lib.js 的 topoCheck）
run('topology labels: standalone', function () { topoCheck('standalone', 'zh'); }, ['topology labels match on standalone']);
finish();
