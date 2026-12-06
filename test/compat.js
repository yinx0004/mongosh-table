// MongoTab compatibility test. Run with test/run.sh, or directly against a
// single-node replica set from the repo root:
//   mongosh "mongodb://localhost:27017/test?directConnection=true" test/compat.js
// Exits non-zero if any case throws or misses an expected piece of output.
load('test/lib.js');
load('mongotab.js');

print('### env server=' + db.version() + ' shell=' + SHELL);
mt.config({ lang: 'zh', tz: 'UTC' });
// 抓下一段输出（不打印），用来检查“没有出现什么”
function capOut(fn) {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { fn(); } finally { G.print = realPrint; }
  return lines.join('\n');
}

var tdb = db.getSiblingDB('mtest');
var c = tdb.orders;
c.drop();
c.insertMany([
  {
    _id: 1, orderNo: 'SO1', customer: { name: '张三', vip: true },
    amount: NumberDecimal('1299.50'), qty: NumberInt(2), big: NumberLong('9007199254740993'),
    dbl: 3.14, createdAt: ISODate('2024-01-01T08:30:00.123Z'), remark: null, coupon: '',
    tags: ['a', 'b'], items: [{ sku: 'A', n: 1 }, { sku: 'B', n: 2 }],
    ts: Timestamp(1700000000, 3), uid: UUID('3b241101-e2bb-4255-8caf-4136c566a962'),
    bin: BinData(0, 'AAECAwQFBgcICQ=='), re: /ab+c/i, mk: MinKey(), Mk: MaxKey(),
    oid: ObjectId('65a1b2c3d4e5f60718293a4b'), note: 'line1\nline2\tx'
  },
  { _id: 2, orderNo: 'SO2', customer: { name: 'Alice' }, amount: 88.0, remark: '', coupon: 'VIP10', createdAt: new Date('2024-01-01T09:00:00Z') },
  { _id: 3, orderNo: 'SO3', customer: { name: 'Bob' }, amount: 5, qty: 1 }
]);
c.createIndex({ orderNo: 1 }, { unique: true });
c.createIndex({ 'customer.name': 1, createdAt: -1 });

run('pick columns', function () { t(c.find(), 'orderNo,customer,amount,qty,remark,coupon'); }, [
  '| orderNo | customer.name | customer.vip | amount  | qty      | remark   | coupon   |',
  '| SO1     | 张三          | true         | 1299.50 |        2 | NULL     |          |',
  '| SO2     | Alice         | (无字段)     |      88 | (无字段) |          | VIP10    |',
  '3 rows in set'
]);
run('BSON types (vertical)', function () { g(c.findOne({ _id: 1 })); }, [
  'customer.name: 张三', 'big: 9007199254740993', 'createdAt: 2024-01-01 08:30:00.123',
  'ts: 2023-11-14 22:13:20 (1700000000:3)', 'uid: 3b241101-e2bb-4255-8caf-4136c566a962',
  'bin: Binary(0, AAECAwQFBgcICQ==, 10 bytes)', 're: /ab+c/i', 'mk: MinKey', 'Mk: MaxKey',
  'oid: 65a1b2c3d4e5f60718293a4b', 'note: line1\\nline2\\tx', 'tags: [a, b]',
  '── items (2) ──', 'sku: B'
]);
run('wide table', function () { t(c.find({}, { items: 0, tags: 0 }), { table: true, maxCol: 20 }); }, [
  '2024-01-01 08:30:...', 'Binary(0, AAECAwQ...'
]);
run('exclude columns', function () { g(c.find({ _id: 1 }), { exclude: 'items,customer.*,tags' }); }, ['orderNo: SO1', '1 row in set']);
run('sort/limit chain', function () { t(c.find().sort({ _id: -1 }).limit(2), 'orderNo,amount'); }, ['| SO3     |      5 |', '2 rows in set']);
run('limit hint t', function () { t(c.find(), { cols: 'orderNo', limit: 1 }); }, ['用 t(x, {limit: 200}) 看更多']);
run('limit hint g', function () { g(c.find(), { cols: 'orderNo', limit: 1 }); }, ['用 g(x, {limit: 200}) 看更多']);
run('toArray', function () { t(c.find().toArray(), 'orderNo,createdAt'); }, ['| SO3     | (无字段)                |']);
run('aggregate cursor', function () {
  t(c.aggregate([{ $group: { _id: '$coupon', n: { $sum: 1 }, total: { $sum: '$amount' } } }, { $sort: { total: -1 } }]));
}, ['|       | 1 | 1299.50 |', '| VIP10 | 1 |      88 |', '| NULL  | 1 |       5 |']);
run('tz +08:00', function () { t(c.find(), { cols: 'orderNo,createdAt', tz: '+08:00' }); }, ['2024-01-01 16:30:00.123']);
runIanaTz('tz IANA', function () { t(c.find(), { cols: 'orderNo,createdAt', tz: 'Asia/Shanghai' }); }, ['2024-01-01 17:00:00']);
run('csv', function () { mt.csv(c.find(), 'orderNo,customer.name,remark,coupon,qty,amount'); }, [
  'orderNo,customer.name,remark,coupon,qty,amount', 'SO1,张三,NULL,,2,1299.50', 'SO2,Alice,,VIP10,(无字段),88'
]);
run('getIndexes', function () { t(c.getIndexes()); }, ['orderNo_1', 'customer.name_1_createdAt_-1']);
run('listDatabases', function () { t(db.adminCommand({ listDatabases: 1 }).databases); }, ['| mtest ']);
run('currentOp', function () { t(db.currentOp({ active: true }).inprog, 'opid,secs_running,op,ns,client,desc'); }, ['| opid ']);
run('rs.status members', function () { t(rs.status().members, 'name,stateStr,health,optimeDate'); }, ['PRIMARY']);
run('rs.status subtable', function () { t(rs.status(), 'set,myState,members.name,members.stateStr'); }, ['set: rs0', '── members (1) ──', 'PRIMARY']);
run('rs.conf members', function () { t(rs.conf().members); }, ['| host ', 'votes']);
run('serverStatus', function () { t(db.serverStatus(), 'connections,opcounters'); }, ['connections.current: ', 'opcounters.insert: ']);
run('$collStats', function () { t(c.aggregate([{ $collStats: { count: {} } }])); }, ['mtest.orders']);
run('getCollectionInfos', function () { t(tdb.getCollectionInfos(), 'name,type,options'); }, ['| orders | collection | {}      |']);
run('explain', function () { g(c.find({ orderNo: 'SO1' }).explain(), { depth: 1 }); }, ['queryPlanner.winningPlan: ']);
run('empty result', function () { t(c.find({ _id: 999 })); }, ['Empty set']);
run('primitives', function () { t([1, 'a', null]); g({ a: 1 }); }, ['| value |', '| NULL  |', 'a: 1']);
run('lang en', function () { mt.config({ lang: 'en' }); t(c.find(), { cols: 'orderNo,qty', limit: 2 }); mt.config({ lang: 'zh' }); }, [
  '| SO2     | (missing) |', 'use t(x, {limit: 200}) to see more'
]);
run('missingText', function () { t(c.find(), { cols: 'orderNo,qty', missingText: '-' }); }, ['| SO2     |   - |']);
run('config', function () { mt.config(); }, ['"limit":50']);
run('help', function () { mt.help(); }, ['mt.csv(x, ...)', '  选项（每次调用时传', "tz ('UTC')", 'limit (50)', 'showCmd (true)', "mt.help('ps')", '显示约定：']);
// ── DBA 命令 ──
run('mt.cmds', function () { mt.cmds(); }, ['── 运行状态 ──', '── 慢查询和执行计划 ──', '── 存储和索引 ──', '── 复制 ──',
  '| mt.ps({secs, ns, all, sort}) | L2              | 全部   | SHOW PROCESSLIST ', '| mt.status({interval})        | L1              | 全部*  |',
  '| mt.repl({interval})           | L2                                    | 副本集 |', '| mt.shards(\'db\')               | L3 (\'db\' L2)                          | mongos |', 'runsOn 是能连到哪里执行', '| mt.hot(\'ns\', {history})      | L2 (history L3) |', '| mt.explain(cursor)               | L2 (analyze L4) |',
  '| mt.logQuery(n | line)            | L0              |', 'cost 是开销等级（静态的，按命令执行的东西定）：L0 纯客户端处理', 'mt.config({showCmd: false})', "mt.help('ps') 看某个命令的详细用法"]);
// 每个命令都有中英文的详细帮助
var ALL_CMDS = ['host', 'latency', 'desc', 'planCache', 'check', 'ps', 'slow', 'top', 'locks', 'txns', 'repl', 'dbs', 'colls', 'frag', 'idx', 'unusedIdx', 'dupIdx', 'builds',
  'explain', 'explainLog', 'logQuery', 'conns', 'oplog', 'status', 'cache', 'ttl', 'log', 'vars', 'engine', 'qstats', 'rsconf', 'profile', 'shards', 'balancer', 'pool', 'users', 'mem', 'cursors', 'flow', 'initialSync', 'concern', 'elections', 'conflicts', 'cmdstats', 'hot', 'bigops', 'bigdocs', 'digest', 'waits'];
run('mt.help each command', function () {
  var bad = [];
  ['zh', 'en'].forEach(function (lang) {
    mt.config({ lang: lang });
    ALL_CMDS.forEach(function (k) {
      var o = capOut(function () { mt.help(k); });
      if (o.indexOf('mt.' + k + '() — ') !== 0 || o.indexOf('MySQL: ') < 0 || !/(用法：|Usage:)\n  mt\./.test(o)) bad.push(lang + ':' + k);
      // 每个命令都有开销等级：默认的一行，加了选项会变的再各一行
      if (!/\n(开销：|Cost:)\n  (默认|default) +L[0-4] \S.* — \S/.test(o)) bad.push(lang + ':' + k + ' cost');
      // 每个命令都写了适用的部署
      if (!/\n(适用：\n  (全部|mongod|副本集|mongos)：|Runs on:\n  (all|mongod|replica set|mongos): )\S/.test(o)) bad.push(lang + ':' + k + ' runs on');
      if (typeof mt[k] !== 'function') bad.push('no mt.' + k);
    });
  });
  mt.config({ lang: 'zh' });
  print(bad.length ? 'bad: ' + bad.join(' ') : 'all ' + ALL_CMDS.length + ' ok');
}, ['all 49 ok']);
run('mt.help one', function () { mt.help('mt.slow()'); mt.cmds('ps'); mt.help('elections'); }, ['mt.slow() — 慢查询（profiler）    MySQL: mysql.slow_log', '用法：', '选项：', '输出：', '说明：', '另见：mt.explainLog()',
  '开销：\n  默认  L2 有界的诊断读取 — 读 system.profile，读够 limit 条就停\n',
  '  默认                       L2 有界的诊断读取 — rs.status、rs.conf、serverStatus、getLog\n  {history: true}            L3 开销较高，有上限 — 再扫最近 hours 小时（默认 24）的 oplog，带 maxTimeMS\n  {history: true, hours: 0}  L4 可能大范围扫描 — 扫整个 oplog\n',
  'mt.ps() — 正在执行的操作', 'opid          操作 ID']);
run('mt.help unknown', function () { mt.help('nope'); }, ["没有叫 nope 的命令。可以看：'host'、'mem'、'vars'"]);
run('mt.ps', function () { mt.ps(); }, ["-- db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}, {$sort: {secs_running: -1}}, {$limit: 21}])，去掉 $currentOp 自己、内部线程和驱动心跳的长轮询"]);
run('mt.ps slow query', function () {
  for (var i = 0; i < 20 && !db.currentOp({ ns: 'mtslow.slow' }).inprog.length; i++) sleep(500);
  mt.ps({ ns: 'mtslow.slow' });
}, ['| mtslow.slow |', '$where']);
run('mt.ps secs filter', function () { mt.ps({ secs: 100000 }); }, ['Empty set']);
run('mt.ps all', function () { mt.ps({ all: true, cols: 'opid,secs,op,client' }); }, ['| opid ']);
// mt.ps 排序：取出某一列的数字，检查顺序
function psCol(col, opts) {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { mt.ps(Object.assign({ all: true, cols: col, table: true, showCmd: false, limit: 0 }, opts)); } finally { G.print = realPrint; }
  var v = [];
  lines.join('\n').split('\n').forEach(function (l) { var m = /^\|\s*(\d+)\s*\|$/.exec(l); if (m) v.push(Number(m[1])); });
  return v;
}
function orderOk(v, dir) {
  for (var i = 1; i < v.length; i++) if ((v[i] - v[i - 1]) * dir < 0) return false;
  return v.length > 1;
}
run('mt.ps sort desc', function () { var v = psCol('secs', {}); print(orderOk(v, -1) ? 'order ok' : 'order bad ' + v); }, ['order ok']);
run('mt.ps sort asc', function () { var v = psCol('secs', { sort: 'asc' }); print(orderOk(v, 1) ? 'order ok' : 'order bad ' + v); }, ['order ok']);
run('mt.ps sort opid', function () { var v = psCol('opid', { sort: 'opid' }); print(orderOk(v, 1) ? 'order ok' : 'order bad ' + v); }, ['order ok']);
run('mt.ps sort doc', function () { var v = psCol('opid', { sort: { opid: -1 } }); print(orderOk(v, -1) ? 'order ok' : 'order bad ' + v); }, ['order ok']);
run('mt.ps bad sort', function () { mt.ps({ sort: 'x' }); }, ["mongotab: mt.ps() 的 sort 可以是 'desc'"]);
// 条数在服务端截断（多取一条看还有没有）；按服务端排不了的列排时全部取回来，知道总数
// 默认最多列 20 个（多取一条），这一次给了 limit 就按它；不跟 mt.config() 的 limit
run('mt.ps limit 50', function () { mt.ps({ limit: 50 }); }, ['{$sort: {secs_running: -1}}, {$limit: 51}]']);
run('mt.ps ignores config limit', function () { mt.config({ limit: 5 }); try { mt.ps(); } finally { mt.config({ limit: 50 }); } }, ['{$sort: {secs_running: -1}}, {$limit: 21}]']);
run('mt.ps more', function () { mt.ps({ all: true, limit: 1, cols: 'opid' }); }, ['{$limit: 2}]', '1 row in set', '只列了前 1 个，还有更多：{limit: 0} 全部列出']);
run('mt.ps sort client-side', function () { mt.ps({ all: true, sort: { client: 1 }, limit: 1, cols: 'opid' }); }, ["{$currentOp: {allUsers: true, idleConnections: true}}, {$limit: 10001}])，去掉 $currentOp 自己", '1 row in set  (共 ']);
run('mt.ps filters on server', function () { mt.ps({ secs: 5, ns: 'mtslow' }); }, ['{$match: {active: true, secs_running: {$gte: 5}, $or: [{ns: mtslow}, {ns: {$regex: ^mtslow\\.}}]}}']);
// mt.builds：打开让建索引停在中途的 fail point（4.4 起和之前名字不同），写入 mtbuild.go，
// run.sh 起的 builder 就会开始建 {a: 1, b: 1}；看完关掉 fail point，等它建完
var BUILD_FPS = ['hangAfterIndexBuildDumpsInsertsFromBulk', 'hangAfterStartingIndexBuild'];
// 不存在的 fail point：老 shell 返回 {ok: 0}，mongosh 抛异常
var buildFp = BUILD_FPS.filter(function (f) { try { return db.adminCommand({ configureFailPoint: f, mode: 'alwaysOn' }).ok; } catch (e) { return false; } });
var bdb = db.getSiblingDB('mtbuild');
bdb.go.insertOne({ go: 1 });
var building = function () {
  return db.adminCommand({ currentOp: 1, $all: true }).inprog.some(function (op) { return /index build/i.test(op.msg || ''); });
};
for (var bi = 0; bi < 60 && !building(); bi++) sleep(250);
run('mt.builds', function () { mt.builds({ table: true }); }, ["-- db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: false, idleSessions: false, truncateOps: true}}, {$match: {$or: [{msg: {$regex: index build, $options: i}}, {command.createIndexes: {$exists: true}}]}}, {$limit: 10001}])", '| mtbuild.c ', '| a_1_b_1 ', '{a: 1, b: 1}', '| phase ']);
buildFp.forEach(function (f) { db.adminCommand({ configureFailPoint: f, mode: 'off' }); });
// 建完的标准：索引已出现、建索引线程已结束、客户端的 createIndexes 也已返回（8.0 上它会多等一会儿提交）
var createPending = function () {
  return db.adminCommand({ currentOp: 1, $all: true }).inprog.some(function (op) { return op.command && op.command.createIndexes && /^mtbuild\./.test(op.ns || ''); });
};
var built = function () { return bdb.c.getIndexes().some(function (ix) { return ix.name === 'a_1_b_1'; }) && !building() && !createPending(); };
for (bi = 0; bi < 60 && !built(); bi++) sleep(250);
run('mt.builds none', function () { mt.builds(); }, ['没有正在建的索引']);
run('mt.ps ns filter', function () { mt.ps({ ns: 'nosuchdb' }); }, ['Empty set']);
// mt.slow：在单独的库里开 profiler（slowms 0 记下所有操作），用完关掉
var pdb = db.getSiblingDB('mtprof');
pdb.dropDatabase();
pdb.c.insert({ a: 1 });
pdb.runCommand({ profile: 1, slowms: 0 });
pdb.c.find({ a: 1 }).toArray();
pdb.c.find({ $where: 'sleep(50) || true' }).toArray();   // 更慢、更晚的一条
run('mt.slow', function () { mt.slow('mtprof', { table: true }); }, ['-- db.getSiblingDB(\'mtprof\').system.profile.find({}).sort({$natural: -1})', 'level: 1', 'slowms: 0', '| mtprof.c ', '| ts ']);
run('mt.slow ns filter', function () { mt.slow(pdb, { ns: 'c', cols: 'ns,op,docsExamined,command', showCmd: false }); }, ['| mtprof.c | query ', '{find: c, filter: {a: 1}']);
run('mt.slow sort desc', function () { mt.slow('mtprof', { limit: 1, cols: 'command' }); }, ['$where', '只列了前 1 条，还有更多：{limit: 0} 全部列出，{count: true} 算出总数']);
// 写操作：匹配、修改、插入、删除、索引键的增删都列出；每行只有这条操作有的字段，竖排时不出现空行（如写操作没有 nreturned）
run('mt.slow writes', function () {
  var wd = db.getSiblingDB('mtprofw'); wd.dropDatabase(); wd.c.insertOne({ a: 1, t: [] }); wd.c.createIndex({ t: 1 });
  wd.runCommand({ profile: 2 });
  wd.c.updateOne({ a: 1 }, { $inc: { n: 1 }, $push: { t: 5 } }); wd.c.insertOne({ a: 2 }); wd.c.deleteOne({ a: 2 });
  // 一条超时失败的 update：服务端不记扫描数、修改数，要列出错误（4.0 起 errName，3.6 只有错误码）
  try { wd.runCommand({ update: 'c', updates: [{ q: { $where: 'sleep(300) || true' }, u: { $set: { f: 1 } } }], maxTimeMS: 100 }); } catch (e) {}
  wd.runCommand({ profile: 0 });
  var out = capOut(function () { mt.slow('mtprofw', { vertical: true, showCmd: false, cols: 'op,error,nreturned,nMatched,nModified,ninserted,ndeleted,keysInserted,keysDeleted,app' }); });
  var rec = out.split(/\*+ \d+\. row \*+/), by = {};
  rec.forEach(function (r) { var m = /op: (\w+)/.exec(r); if (m && !by[m[1]] && !/error:/.test(r)) by[m[1]] = r; });   // 失败的那条另外看
  print(/nMatched: 1/.test(by.update || '') && /nModified: 1/.test(by.update || '') && /keysInserted: 1/.test(by.update || '') ? 'update counts' : out);
  print(/ninserted: 1/.test(by.insert || '') && /ndeleted: 1/.test(by.remove || '') && /keysDeleted: \d/.test(by.remove || '') ? 'insert / delete counts' : out);
  print(!/nreturned:/.test((by.update || '') + (by.insert || '') + (by.remove || '')) && !/: *\n/.test(out + '\n') ? 'no blank fields' : out);
  print(/app: \S/.test(out) ? 'app' : out);
  var failed = capOut(function () { mt.slow('mtprofw', { vertical: true, showCmd: false, sort: 'ms', limit: 1, cols: 'op,error,keysExamined,nMatched' }); });
  print(/op: update\n\s*error: (MaxTimeMSExpired|code 50): operation exceeded time limit/.test(failed) && !/keysExamined|nMatched/.test(failed) ? 'failed update error' : failed);
  wd.dropDatabase();
}, ['update counts', 'insert / delete counts', 'no blank fields', 'app', 'failed update error']);
// 总数只在 {count: true} 时算（平时多取一条看还有没有更多）
run('mt.slow count', function () { mt.slow('mtprof', { limit: 1, cols: 'command', count: true, showCmd: false }); }, ['(共 2 行，只显示前 1 行)']);
run('mt.slow sort asc', function () { mt.slow('mtprof', { sort: 'asc', limit: 1, cols: 'command' }); }, ['.sort({$natural: 1})', '{find: c, filter: {a: 1}']);
run('mt.slow sort ms', function () { mt.slow('mtprof', { sort: 'ms', limit: 1, cols: 'ms,command' }); }, ['.sort({millis: -1, ts: -1})', '$where']);
run('mt.slow sort doc', function () { mt.slow('mtprof', { sort: { millis: 1 }, limit: 1, cols: 'command' }); }, ['.sort({millis: 1})', '{find: c, filter: {a: 1}']);
run('mt.slow bad sort', function () { mt.slow('mtprof', { sort: 'x' }); }, ["mongotab: mt.slow() 的 sort 可以是 'desc'"]);
// mt.explain(行号)：对上一次 mt.slow() 列出的行做 explain
run('mt.explainLog slow row', function () { mt.slow('mtprof', { sort: 'asc', limit: 1, showCmd: false, cols: '#,command' }); mt.explainLog(1); }, [
  '| 1 | {find: c, filter: {a: 1}}', '慢日志里记录的执行情况', 'planSummary: COLLSCAN', 'docsExamined: 1', 'durationMillis: ',
  "-- db.getSiblingDB('mtprof').runCommand({explain: {find: c, filter: {a: 1}}", 'COLLSCAN'
]);
run('mt.logQuery slow row', function () { mt.slow('mtprof', { sort: 'asc', limit: 1, showCmd: false, cols: '#' }); mt.logQuery(1); }, [
  '// 慢日志：', 'COLLSCAN', "db.getSiblingDB('mtprof').c.find({a: 1})"
]);
run('mt.explainLog no row', function () { mt.explainLog(99); }, ['mongotab: 没有第 99 行']);
// explain 时去掉的字段列出来（$db 不算，它决定在哪个库上执行）
run('mt.explainLog dropped', function () {
  mt.explainLog({ find: 'orders', filter: { qty: 2 }, lsid: { id: 1 }, readConcern: { level: 'majority' }, $db: 'mtest', $readPreference: { mode: 'primary' } }, { showCmd: false });
}, ['explain 时去掉了 lsid、readConcern、$readPreference：会话、事务、读写关注和分片路由用的字段']);
// mt.log 的 Slow query 行（4.4 起是 JSON，带命令；之前是纯文本）。slowms 现在是 0，所有操作都会记日志
var V44 = (function () { var v = db.version().split('.').map(Number); return v[0] > 4 || (v[0] === 4 && v[1] >= 4); })();
tdb.orders.find({ 'customer.name': 'Zed' }).toArray();
// 4.4 起日志是 JSON，之前是文本，两种都能 explain
run('mt.explainLog log row', function () { mt.log(/Zed/, { n: 1, cols: '#,msg' }); mt.explainLog(1); },
  // 4.4 之前 getLog 每行只留前 512 个字符（4.2 是 1024 个），行尾的耗时可能被截掉
  ['| 1 | ', '慢日志里记录的执行情况', 'planSummary: IXSCAN', "-- db.getSiblingDB('mtest').runCommand({explain: {find: orders, filter: {customer.name: Zed}", 'IXSCAN']
    .concat(V44 ? ['durationMillis: '] : []));
run('mt.slow ms filter', function () { mt.slow('mtprof', { ms: 100000000 }); }, ['.find({millis: {$gte: 100000000}})', 'Empty set']);
// mt.profile：mtprof 开着 level 1、slowms 0
// 4.4 之前 mt.profile() 先看有没有占着库写锁的操作和多文档事务。test/run.sh 的 writer 用 mongosh 时一直在做可重试写入，
// 它们在 $currentOp 里也带 transaction（只有 txnNumber，没有 autocommit: false），不能当成事务，这几个测试照常读出 level
run('mt.profile', function () {
  var out = capOut(function () { mt.profile('mtprof'); });
  print(out);
  print(/\| mtprof \|\s+1 \|/.test(out) ? 'level 1' : 'no level row');
}, ["-- db.getSiblingDB('mtprof'): db.getProfilingStatus()", 'slowms: 0', 'sampleRate: 1', '| db ', '| level |', '| docs ', ' / 1.0 MB', '| oldest ',
  'level 1', '注意：slowms 是 0：所有操作都算慢操作']);
// level 2、system.profile 很小很快写满：两条提示
run('mt.profile notes', function () {
  var p2 = db.getSiblingDB('mtprof2'); p2.dropDatabase(); p2.c.insertOne({ a: 1 });
  p2.createCollection('system.profile', { capped: true, size: 8192 });
  p2.runCommand({ profile: 2 });
  for (var i = 0; i < 100; i++) p2.c.find({ a: i }).toArray();
  var out = capOut(function () { mt.profile('mtprof2', { showCmd: false }); });
  p2.runCommand({ profile: 0 }); p2.dropDatabase();
  print(/level 2 的库（mtprof2）/.test(out) ? 'level2 note' : out);
  print(/system\.profile 已经满了、只存了不到 1 小时（mtprof2/.test(out) ? 'short note' : out);
}, ['level2 note', 'short note']);
pdb.runCommand({ profile: 0, slowms: 100 });
pdb.dropDatabase();
run('mt.slow profiler off', function () { mt.slow('mtnoprof'); }, ['level: 0', 'Empty set', '没有开 profiler']);
run('mt.profile all', function () {
  var out = capOut(function () { mt.profile(); });
  print(/slowms: 100/.test(out) && !/slowms 是 0/.test(out) ? 'slowms 100, no note' : out);
  print(/\| admin /.test(out) && /\| local /.test(out) ? 'all dbs' : out);
}, ['slowms 100, no note', 'all dbs']);
run('mt.top totals', function () { mt.top({ interval: 0, ns: 'mtest' }); }, ['-- db.adminCommand({top: 1})，启动以来累计', '| mtest.orders ', '| totalMs |']);
// mt.latency：采样时 run.sh 起的写入循环会往 mtlock.c 写；累计模式下 mtest.orders 有读
run('mt.latency', function () { mt.latency({ table: true }); }, ['-- db.serverStatus().opLatencies; every user db', '间隔 1 秒采样两次', 'writes.avgMs: ', 'writes.ops/s: ', '| mtlock.c ', '| writeOps ']);
run('mt.latency totals', function () { mt.latency('mtest', { interval: 0, table: true }); }, ['启动以来累计', 'reads.ops: ', '| mtest.orders ', '| readOps ']);
// quick：只看整台，不探集合，也不列集合表
run('mt.latency quick', function () {
  var out = capOut(function () { mt.latency({ quick: true }); });
  print(/^-- db\.serverStatus\(\)\.opLatencies，间隔 1 秒采样两次/.test(out) && !/collStats/.test(out) ? 'server only cmd' : out);
  print(/writes\.ops\/s: /.test(out) && !/\| ns /.test(out) && !/readOps/.test(out) ? 'no collection table' : out);
}, ['server only cmd', 'no collection table']);
run('mt.latency quick totals', function () { mt.latency({ quick: true, interval: 0, showCmd: false }); }, ['reads.ops: ', 'commands.ops: ']);
run('mt.top', function () { mt.top(); }, ['-- db.adminCommand({top: 1})，间隔 1 秒采样两次']);
// mt.locks：fsyncLock 期间，run.sh 起的写入循环会排队等全局锁
run('mt.locks none', function () { mt.locks(); }, ['-- db.adminCommand({lockInfo: 1})', '没有在等锁的操作']);
run('mt.locks', function () {
  db.fsyncLock();
  try {
    for (var i = 0; i < 40 && !db.currentOp({ waitingForLock: true, ns: 'mtlock.c' }).inprog.length; i++) sleep(250);
    mt.locks({ table: true });
  } finally { db.fsyncUnlock(); }
}, ['| HOLD ', 'fsyncLockWorker', '| WAIT ', '| mtlock.c ']);
run('mt.locks all', function () { mt.locks({ all: true }); }, ['-- db.adminCommand({lockInfo: 1})']);
// mt.waits：真实的（空闲时、fsyncLock 让 run.sh 的写入循环等全局锁），各种情况用 _samples / _ops 直接给两次 serverStatus 和 $currentOp
run('mt.waits', function () {
  var v = db.version().split('.').map(Number), v42 = v[0] > 4 || v[0] === 4 && v[1] >= 2, v70 = v[0] >= 7;
  var out = capOut(function () { mt.waits(); });
  print(out.indexOf('-- db.serverStatus(): locks, wiredTiger, queues, flowControl, metrics.operation; ' + "db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: false, idleSessions: false, truncateOps: true}}, {$match: {$and: [{active: true}, {$or: [{waitingForLock: true}, {waitingForFlowControl: true}, {$and: [{$or: [{client: {$exists: true}}, {client_s: {$exists: true}}]}, " +
    '{command.currentOp: {$exists: false}}, {command.pipeline.0.$currentOp: {$exists: false}}, {$nor: [{command.maxAwaitTimeMS: {$exists: true}, $or: [{command.hello: {$exists: true}}, ' +
    "{command.isMaster: {$exists: true}}, {command.ismaster: {$exists: true}}]}]}]}]}]}}, {$limit: 10001}])，间隔 1 秒采样两次") === 0 ? 'ok cmd' : out);
  print(/\n *activeOps: \d+\n *waitingForLock: \d+\n/.test(out) && /\n *lockQueue: readers \d+, writers \d+\n/.test(out) && /\n *cacheUsed: \d+\.\d%\n/.test(out) &&
    /waitingForFlowControl: \d+/.test(out) === v42 ? 'ok head' : out);
  print(/\| lock +\| Global +\| +[\d.]+ \| +[\d.]+ \|/.test(out) && /\| lock +\| Database +\|/.test(out) && /\| lock +\| Collection +\|/.test(out) &&
    /\| ticket +\| read +\|.*\| +\d+ \/ \d+ +\|/.test(out) && /\| ticket +\| write +\|/.test(out) && /\| writeConflict \| writeConflicts +\|/.test(out) &&
    /\| cache +\| appEvict +\|/.test(out) && /\| cache +\| waitForCache +\|/.test(out) && /\| disk +\| appRead +\|/.test(out) && /\| flowControl +\| acquire +\|/.test(out) === v42 ? 'ok rows' : out);
  print(out.indexOf('注意：waitMs/s 是这段时间里所有线程等的时间加起来 ÷ 秒数') >= 0 && out.indexOf('注意：各行口径不同') >= 0 && out.indexOf('注意：细看：锁 mt.locks()') >= 0 &&
    (out.indexOf('注意：7.0 之前没有票据排队的次数和时间') >= 0) === !v70 ? 'ok notes' : out);
  var tot = capOut(function () { mt.waits({ interval: 0, showCmd: false }); });
  print(/\| kind +\| item +\| waits +\| waitMs +\|/.test(tot) && tot.indexOf('注意：{interval: 0}：上面是启动以来的累计值') >= 0 && tot.indexOf('waitMs/s 是') < 0 ? 'ok totals' : tot);
  // run.sh 的写入循环每 200 ms 写一次 mtlock.c：fsyncLock 期间它在等全局锁，一直在等的线程每秒约 1000 ms
  db.fsyncLock();
  var lk;
  try {
    for (var i = 0; i < 40 && !db.currentOp({ waitingForLock: true, ns: 'mtlock.c' }).inprog.length; i++) sleep(250);
    lk = capOut(function () { mt.waits({ showCmd: false }); });
  } finally { db.fsyncUnlock(); }
  var gm = /\| lock +\| Global +\| +[\d.]+ \| +([\d.]+) \|/.exec(lk);
  print(/\n *waitingForLock: [1-9]\d*\n/.test(lk) && /lockQueue: readers \d+, writers [1-9]\d*/.test(lk) && gm && Number(gm[1]) >= 500 ? 'ok lock wait' : lk);
}, ['ok cmd', 'ok head', 'ok rows', 'ok notes', 'ok totals', 'ok lock wait']);
run('mt.waits injected', function () {
  var t0 = new Date(), ss = function (k, x) {
    var d = { host: 'h:1', pid: 1, uptime: 100 + k, localTime: new Date(t0.getTime() + k * 1000), globalLock: { currentQueue: { readers: 1, writers: 3 } },
      metrics: { operation: { writeConflicts: 5 + 20 * k } }, locks: { Global: { acquireWaitCount: { w: 10 + 20 * k, W: 2 * k }, timeAcquiringMicros: { w: 1e6 + 2e6 * k, W: 5e5 * k } },
        Mutex: { acquireCount: { r: 50 } }, oplog: { acquireWaitCount: { w: 3 }, timeAcquiringMicros: { w: 900 } } },
      flowControl: { isLagged: true, targetRateLimit: 300, timeAcquiringMicros: 4e5 * k },
      wiredTiger: { cache: { 'maximum bytes configured': 1000, 'bytes currently in the cache': 960, 'tracked dirty bytes in the cache': 250, 'pages evicted by application threads': 300 * k,
        'operations timed out waiting for space in cache': 2 * k, 'application threads page read from disk to cache count': 1000 * k, 'application threads page read from disk to cache time (usecs)': 5e4 * k },
        'thread-yield': { 'application thread time evicting (usecs)': 1.5e5 * k, 'application thread time waiting for cache (usecs)': 9e5 * k },
        lock: { 'schema lock application thread wait time (usecs)': 2e4 * k, 'dhandle lock application thread time waiting (usecs)': 0 },
        concurrentTransactions: { write: { out: 5, available: 0, totalTickets: 5, addedToQueue: 100 + 50 * k, totalTimeQueuedMicros: 2e6 * k, queueLength: 7 },
          read: { out: 1, available: 4, totalTickets: 5, addedToQueue: 0, totalTimeQueuedMicros: 0, queueLength: 0 } } } };
    return x ? x(d) : d;
  };
  // 4.4 起驱动心跳的长轮询（带 maxAwaitTimeMS 的 hello / isMaster）也是 active 的操作，不算进 activeOps；$currentOp 自己也不算
  var hb = function (c, cmd) { return { client: c, active: true, command: Object.assign(cmd, { maxAwaitTimeMS: NumberLong(10000), topologyVersion: { counter: NumberLong(0) } }) }; };
  var ops = [{ client: '10.0.0.1:5000', waitingForLock: true, command: { insert: 'c' } }, { client: '10.0.0.2:5000', waitingForFlowControl: true, command: { update: 'c' } }, { desc: 'ReplWriterWorker', waitingForLock: true },
    hb('10.0.0.3:5000', { hello: 1 }), hb('10.0.0.4:5000', { isMaster: 1 }), hb('10.0.0.5:5000', { ismaster: 1 }), { client: '10.0.0.6:5000', active: true, command: { hello: 1 } },
    { client: '10.0.0.7:5000', active: true, command: { aggregate: 1, pipeline: [{ $currentOp: {} }] } }];
  var cols = ['kind', 'item', 'waits/s', 'waitMs/s', 'avgMs', 'now'];
  var out = capOut(function () { mt.waits({ showCmd: false, table: true, cols: cols, _samples: [ss(0), ss(1)], _ops: ops }); });
  print(/(^|\n) *activeOps: 3\n *waitingForLock: 2\n *waitingForFlowControl: 1\n *lockQueue: readers 1, writers 3\n *cacheUsed: 96\.0%\n *cacheDirty: 25\.0%\n/.test(out) ? 'ok head' : out);
  print(/\| lock +\| Global +\| +22 \| +2500 \| 113\.6 \| +\|/.test(out) && /\| lock +\| Database +\| +0 \| +0 \| +\| +\|/.test(out) && !/\| (Mutex|oplog) /.test(out) ? 'ok locks' : out);
  print(/\| ticket +\| write +\| +50 \| +2000 \| +40 \| 5 \/ 5, queue 7 +\|/.test(out) && /\| ticket +\| read +\| +0 \| +0 \| +\| 1 \/ 5 +\|/.test(out) ? 'ok tickets' : out);
  print(/\| flowControl +\| acquire +\| +\| +400 \| +\| isLagged, 300\/s +\|/.test(out) && /\| writeConflict \| writeConflicts +\| +20 \| +\|/.test(out) ? 'ok flow conflicts' : out);
  print(/\| cache +\| appEvict +\| +300 \| +150 \| +0\.5 \|/.test(out) && /\| cache +\| waitForCache +\| +\| +900 \|/.test(out) && /\| cache +\| timedOutForCache +\| +2 \|/.test(out) &&
    /\| disk +\| appRead +\| +1000 \| +50 \| +0\.05 \|/.test(out) && !/appWrite/.test(out) && /\| wtLock +\| schema +\| +\| +20 \|/.test(out) && !/dhandle/.test(out) ? 'ok cache disk' : out);
  print(['注意：avgMs = waitMs ÷ waits，是按这段时间的增量估算的', '注意：write 票据现在全用完了', '注意：flow control 正在限流（isLagged）', '注意：缓存用了 96.0%', '注意：脏数据占缓存的 25.0%', '注意：有操作等缓存空间等到了超时'].every(function (x) { return out.indexOf(x) >= 0; }) &&
    out.indexOf('7.0 之前没有票据') < 0 ? 'ok notes' : out);
  // 8.0：票据在 queues.execution，normalPriority 和 exempt 相加；驱逐的时间在 cache 里，页数是尝试 - 失败
  var v8 = function (k) {
    return ss(k, function (d) {
      delete d.wiredTiger.concurrentTransactions; delete d.wiredTiger['thread-yield']['application thread time evicting (usecs)']; delete d.wiredTiger.cache['pages evicted by application threads'];
      // 次数用排完队的 removedFromQueue（时间在排完队时才记），不用开始排队的 addedToQueue
      var grp = function (n, us, ql) { return { addedToQueue: n * k, removedFromQueue: (n - n / 5) * k, totalTimeQueuedMicros: us * k, queueLength: ql }; };
      d.queues = { execution: { write: { out: 3, available: 7, totalTickets: 10, normalPriority: grp(10, 1e5, 2), exempt: grp(5, 5e4, 1) }, read: { out: 0, available: 10, totalTickets: 10, normalPriority: grp(0, 0, 0), exempt: grp(0, 0, 0) } } };
      Object.assign(d.wiredTiger.cache, { 'application thread time evicting (usecs)': 8e4 * k, 'page evict attempts by application threads': 100 * k, 'page evict failures by application threads': 20 * k });
      return d;
    });
  };
  var e8 = capOut(function () { mt.waits({ showCmd: false, table: true, cols: cols, _samples: [v8(0), v8(1)], _ops: [] }); });
  print(/\| ticket +\| write +\| +12 \| +150 \| +12\.5 \| 3 \/ 10, queue 3 \|/.test(e8) && /\| cache +\| appEvict +\| +80 \| +80 \| +1 \|/.test(e8) && e8.indexOf('票据现在全用完了') < 0 ? 'ok 8.0' : e8);
  // 7.0 之前：票据只有现在用了几个；没有 flow control（4.2 之前）
  var old = function (k) { return ss(k, function (d) { d.wiredTiger.concurrentTransactions = { write: { out: 2, available: 126, totalTickets: 128 }, read: { out: 0, available: 128, totalTickets: 128 } }; delete d.flowControl; return d; }); };
  var eo = capOut(function () { mt.waits({ showCmd: false, table: true, cols: cols, _samples: [old(0), old(1)], _ops: ops }); });
  print(/\| ticket +\| write +\| +\| +\| +\| 2 \/ 128 \|/.test(eo) && !/flowControl|waitingForFlowControl/.test(eo) && eo.indexOf('注意：7.0 之前没有票据排队的次数和时间') >= 0 ? 'ok old' : eo);
  // 只取一次：累计值，没有 /s
  var tot = capOut(function () { mt.waits({ showCmd: false, table: true, _samples: [ss(1)], _ops: [] }); });
  print(/\| kind +\| item +\| waits \| waitMs \| avgMs \| now/.test(tot) && /\| lock +\| Global +\| +32 \| +3500 \| 109\.4 \|/.test(tot) && /\| lock +\| oplog +\| +3 \| +1 \|/.test(tot) && tot.indexOf('avgMs = waitMs') < 0 ? 'ok totals' : tot);
}, ['ok head', 'ok locks', 'ok tickets', 'ok flow conflicts', 'ok cache disk', 'ok notes', 'ok 8.0', 'ok old', 'ok totals']);
// mt.txns：4.0 起才有事务；开一个不提交的事务
var TXN = (function () { var v = db.version().split('.'); return Number(v[0]) >= 4; })();
if (TXN) {
  var xdb = db.getSiblingDB('mtx'); xdb.c.drop(); xdb.createCollection('c');
  var sess = db.getMongo().startSession();
  sess.startTransaction();
  sess.getDatabase('mtx').c.insertOne({ a: 1 });
  run('mt.txns', function () { mt.txns({ table: true }); }, [
    "-- db.serverStatus().transactions，间隔 1 秒采样两次，带 /s 的是每秒的量; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: false, idleSessions: true, truncateOps: true}}, {$match: {transaction: {$exists: true}}}, {$limit: 10001}])",
    'open: 1\n', 'inactive: 1\n', 'started/s: ', 'committed/s: ', 'aborted/s: ', 'lifetimeLimit: 1m 0s\n', 'lockTimeout: 5 ms\n', '| lsid ', '| idle ', '| openSecs ',
    '; getParameter: transactionLifetimeLimitSeconds, maxTransactionLockRequestTimeoutMillis'
  ]);
  // 表头的计数：interval: 0 是启动以来的累计；prepared 4.2 起才有
  run('mt.txns counts', function () {
    var out = capOut(function () { mt.txns({ interval: 0, showCmd: false }); }), hasPrep = 'currentPrepared' in db.serverStatus().transactions;
    print(/\n? *started: \d+\n *committed: \d+\n *aborted: \d+\n/.test(out) && !/\/s:/.test(out) ? 'ok totals' : out);
    print(/prepared: 0/.test(out) === hasPrep ? 'ok prepared' : out);
  }, ['ok totals', 'ok prepared']);
  run('mt.txns secs filter', function () { mt.txns({ secs: 100000 }); }, ['Empty set']);
  run('mt.txns sort asc', function () { mt.txns({ sort: 'asc', cols: 'state,openSecs' }); }, ['| idle  ']);
  // 退回 currentOp 命令时带上同样的过滤条件，服务端真的按它过滤（聚合用 _curRun 报 FailedToParse，currentOp 命令照常发给服务器）
  run('currentOp fallback filters on the server', function () {
    var sent = [];
    var fb = function (d, cmd) {
      sent.push(cmd);
      if (cmd.aggregate) return { ok: 0, code: 9, codeName: 'FailedToParse', errmsg: "Unrecognized option 'idleSessions' in $currentOp stage." };
      return d.runCommand(cmd);
    };
    var out = capOut(function () { mt.txns({ interval: 0, showCmd: false, table: true, _curRun: fb }); });
    var fc = sent[1] || {};
    print(sent.length === 2 && fc.currentOp === 1 && fc.$all === true && JSON.stringify(fc.$and) === '[{"transaction":{"$exists":true}}]' ? 'ok cmd' : JSON.stringify(sent));
    print(/\| idle +\|/.test(out) && /1 row in set/.test(out) ? 'ok rows' : out);
  }, ['ok cmd', 'ok rows']);
  sess.abortTransaction();
}
run('mt.txns bad sort', function () { mt.txns({ sort: 'x' }); }, ["mongotab: mt.txns() 的 sort 可以是 'desc'"]);
run('mt.txns none', function () { mt.txns(); }, ['没有未提交的事务']);
// curOps：maxEntries 截断（首批就超、续批才超、正好等于上限）和关游标；只在版本不支持时退回 currentOp 命令，
// 超时和其他错误不重新枚举；mt.check 截断时有发现照常报、没发现是 UNKNOWN（_curRun 直接给 $currentOp 的结果）
run('currentOp bounds', function () {
  var op = function (i) { return { opid: i, active: true, secs_running: i, op: 'query', ns: 'x.y', client: '10.0.0.1:5000', command: { find: 'y' } }; };
  var fake = function (batches, rec) {
    var i = 0;
    return function (d, cmd) {
      rec.push(Object.keys(cmd)[0]);
      if (cmd.killCursors) { rec.killed = String(cmd.cursors[0]); return { ok: 1 }; }
      var b = batches[i] || [], first = i === 0;
      i++;
      var cur = { id: i < batches.length ? 7 : 0, ns: 'admin.$cmd.aggregate' };
      cur[first ? 'firstBatch' : 'nextBatch'] = b;
      return { ok: 1, cursor: cur };
    };
  };
  var ps = function (batches, max, rec) { return capOut(function () { mt.ps({ all: true, limit: 0, showCmd: false, table: true, cols: 'opid', maxEntries: max, _curRun: fake(batches, rec) }); }); };
  var r1 = [], o1 = ps([[op(1), op(2), op(3), op(4), op(5)]], 3, r1);
  print(/3 rows in set/.test(o1) && o1.indexOf('注意：$currentOp 只读到前 3 条（到了 maxEntries 3') >= 0 && r1.join() === 'aggregate' ? 'ok first batch' : r1.join() + '\n' + o1);
  var r2 = [], o2 = ps([[op(1), op(2)], [op(3), op(4)], [op(5)]], 3, r2);
  print(/3 rows in set/.test(o2) && o2.indexOf('只读到前 3 条') >= 0 && r2.join() === 'aggregate,getMore,killCursors' && r2.killed === '7' ? 'ok getMore' : r2.join() + ' ' + r2.killed + '\n' + o2);
  var r3 = [], o3 = ps([[op(1), op(2)], [op(3)]], 3, r3);
  print(/3 rows in set/.test(o3) && o3.indexOf('只读到前') < 0 && r3.join() === 'aggregate,getMore' ? 'ok exact' : r3.join() + '\n' + o3);
  var r4 = [], o4 = ps([[op(1), op(2), op(3), op(4)]], 0, r4);
  print(/4 rows in set/.test(o4) && o4.indexOf('只读到前') < 0 ? 'ok no cap' : o4);
  var er = function (err) {
    var rec = [], out = capOut(function () { mt.ps({ all: true, limit: 0, showCmd: false, _curRun: function (d, cmd) { rec.push(Object.keys(cmd)[0]); return err; } }); });
    return rec.join() + '|' + out;
  };
  var tmo = er({ ok: 0, code: 50, codeName: 'MaxTimeMSExpired', errmsg: 'operation exceeded time limit' });
  print(tmo.indexOf('aggregate|') === 0 && tmo.indexOf('mongotab: $currentOp 没在') >= 0 ? 'ok timeout no fallback' : tmo);
  var oth = er({ ok: 0, code: 6, codeName: 'HostUnreachable', errmsg: 'boom' });
  print(oth.indexOf('aggregate|') === 0 && oth.indexOf('mongotab: $currentOp 执行失败：HostUnreachable: boom') >= 0 ? 'ok error no fallback' : oth);
  var fpr = [], fpo = capOut(function () {
    mt.ps({ all: true, limit: 0, showCmd: false, table: true, cols: 'opid', maxEntries: 2, _curRun: function (d, cmd) {
      fpr.push(cmd);
      return cmd.aggregate ? { ok: 0, code: 9, codeName: 'FailedToParse', errmsg: "Unrecognized option 'idleSessions' in $currentOp stage." } : { ok: 1, inprog: [op(1), op(2), op(3)] };
    } });
  });
  print(fpr.length === 2 && fpr[1].currentOp === 1 && fpr[1].$all === true && Array.isArray(fpr[1].$and) && /2 rows in set/.test(fpo) && fpo.indexOf('只读到前 2 条') >= 0 ? 'ok fallback + max' : JSON.stringify(fpr) + '\n' + fpo);
  var tx = { active: false, lsid: { id: 'l1' }, client: '10.0.0.2:5000', transaction: { parameters: { txnNumber: 1, autocommit: false }, timeOpenMicros: 4e7 } };
  var lo = { opid: 9, active: true, secs_running: 700, op: 'query', ns: 'x.y', client: '10.0.0.9:5000', command: { find: 'y' } };
  var ck = capOut(function () { mt.check({ quick: true, domain: 'concurrency,transactions', showCmd: false, maxEntries: 1, _curRun: fake([[lo, tx]], []) }); });
  print(/长时间运行的操作 +\| CRIT/.test(ck) && /长事务 +\| UNKNOWN +\| \$currentOp 只读到前 1 条/.test(ck) && /等锁的操作 +\| UNKNOWN/.test(ck) ? 'ok check partial' : ck);
}, ['ok first batch', 'ok getMore', 'ok exact', 'ok no cap', 'ok timeout no fallback', 'ok error no fallback', 'ok fallback + max', 'ok check partial']);
run('mt.frag', function () { mt.frag('mtest'); }, ["-- db.getSiblingDB('mtest').getCollectionInfos()", '| orders ', '| disk ', '| reusable ', '| indexDisk ', '合计可回收 ']);
run('mt.frag db handle', function () { mt.frag(tdb, { cols: 'name,disk', showCmd: false }); }, ['| orders ']);
run('mt.cache', function () { mt.cache(); }, ['-- db.serverStatus().wiredTiger.cache', 'used: ', '| ns ', '| dataCached ', '| indexCached ', '| mtest.orders ', '以上集合在缓存里合计 ']);
run('mt.cache db', function () { mt.cache('mtest', { cols: 'ns,cached' }); }, ['| mtest.orders ']);
// 逐个集合查的命令：maxColls / budgetMs 到了就停；打开的文件和连接到了上限的 80% 也停（_maxOpenFiles 只给测试用，把上限调低）
run('mt.cache maxColls', function () { mt.cache({ maxColls: 1, showCmd: false }); }, ['只查了前 1/', ' 个集合（maxColls 1）：可以调大 maxColls / budgetMs']);
run('mt.colls open files', function () { mt.colls('mtest', { _maxOpenFiles: 10, showCmd: false }); }, ['只查了前 0/', '（打开的文件和连接 ', ' 已接近上限 10 的 80%）', 'Too many open files']);
run('mt.latency maxColls', function () { mt.latency({ interval: 0, maxColls: 1, showCmd: false }); }, ['只查了前 1/']);
run('mt.config maxColls', function () {
  mt.config({ maxColls: 1 });
  try { mt.dupIdx({ showCmd: false }); mt.ttl({ showCmd: false }); } finally { mt.config({ maxColls: 1000 }); }
}, ['只查了前 1/']);
run('mt.colls maxColls 0', function () { mt.colls('mtest', { maxColls: 0, showCmd: false }); }, ['| orders ']);
// budgetMs 从开始列集合算起，列集合的 getMore 之间也看（_listBatch 每批几条，_now 是测试时钟，每次加 400 ms）。
// 用完了就停，关掉列集合的游标，集合总数写成 N+；mt.check() 列集合时就用完了也不能写 OK
run('mt.colls budget covers listing', function () {
  var d = db.getSiblingDB('mtenum'), oc = function () { return String(db.serverStatus().metrics.cursor.open.total); };   // NumberLong：按字符串比
  for (var i = 0; i < 30; i++) d.getCollection('c' + (i < 10 ? '0' : '') + i).insertOne({ x: i });
  var clk = function (step) { var t = 0; return function () { t += step; return t; }; };
  try {
    var before = oc(), out = capOut(function () { mt.colls('mtenum', { budgetMs: 1000, _listBatch: 5, _now: clk(400), showCmd: false }); });
    print(out.indexOf('只查了前 0/10+ 个集合（budgetMs 1000）') >= 0 && out.indexOf('列集合时用完了 budgetMs（1000 ms）：mtenum 没列全，集合总数只算了列出来的（写成 N+）') >= 0 ? 'cut' : out);
    print(oc() === before ? 'cursor closed' : 'open cursors ' + before + ' -> ' + oc());
    var full = capOut(function () { mt.colls('mtenum', { _listBatch: 5, showCmd: false, limit: 50 }); });
    print(/30 rows in set/.test(full) && full.indexOf('没列全') < 0 ? 'full listing in batches' : full);
    var ck = capOut(function () { mt.check({ domain: 'collections', budgetMs: 1, _now: clk(1000), table: true }); });
    print(/冗余索引 +\| UNKNOWN +\| 列集合时用完了 budgetMs，/.test(ck) && ck.indexOf('（逐个集合的检查：0/0+ 个集合）') >= 0 ? 'check unknown' : ck);
  } finally { d.dropDatabase(); }
}, ['cut', 'cursor closed', 'full listing in batches', 'check unknown']);
run('mt.log', function () { mt.log({ cols: 'time,sev,comp,ctx,msg' }); }, ["-- db.adminCommand({getLog: 'global'})", '| time ', '| sev ', '| comp ', '(共 ', '只显示最后 20 行)']);
run('mt.log n', function () { mt.log(3, { cols: 'sev,msg', table: true }); }, ['3 rows in set', '只显示最后 3 行)']);
run('mt.log grep', function () { mt.log('connection accepted', { n: 2, cols: 'comp,msg', table: true }); }, ['| NETWORK ', 'onnection accepted']);
run('mt.log regex', function () { mt.log(/connection ACCEPTED/i, { n: 1, cols: 'msg', table: true }); }, ['onnection accepted', '1 row in set']);
run('mt.log sev', function () { mt.log({ sev: 'E', n: 5, cols: 'sev,msg' }); }, ["-- db.adminCommand({getLog: 'global'})"]);
run('mt.log startup', function () { mt.log({ startup: true, n: 50, cols: 'msg', maxCol: 0, table: true }); }, ["getLog: 'startupWarnings'", 'Access control']);
run('mt.log bad sev', function () { mt.log({ sev: 'x' }); }, ["mongotab: mt.log() 的 sev 可以是 'F'"]);
// mt.ttl：先停掉 TTL 线程，再放一条 2 天前的文档（过期时间 1 小时），它就会一直超期。
// 放在单独的库里：建时间序列集合会顺带建 system.views，影响 mt.colls('mtest')
db.adminCommand({ setParameter: 1, ttlMonitorEnabled: false });
var tt = db.getSiblingDB('mtttl'); tt.dropDatabase();
var ev = tt.events;
ev.createIndex({ at: 1 }, { expireAfterSeconds: 3600 });
ev.insertOne({ at: new Date(Date.now() - 2 * 86400000) });
var VER = db.version().split('.').map(Number);
if (VER[0] >= 5) tt.createCollection('ts', { timeseries: { timeField: 't' }, expireAfterSeconds: 86400 });
if (VER[0] >= 6) tt.createCollection('cl', { clusteredIndex: { key: { _id: 1 }, unique: true }, expireAfterSeconds: 7200 });
run('mt.ttl', function () { mt.ttl('mtttl', { table: true }); }, [
  "-- db.getSiblingDB('mtttl'): getCollectionInfos()", 'ttlMonitorEnabled: false', 'ttlMonitorSleepSecs: 60',
  '| mtttl.events ', '| at_1 ', '| at ', '|               3600 | 1h 0m '
].concat(VER[0] >= 5 ? ['| mtttl.ts ', '(timeseries)'] : []).concat(VER[0] >= 6 ? ['| mtttl.cl ', '(clustered)'] : []));
run('mt.ttl overdue', function () {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { mt.ttl(tt, { detail: true, cols: 'ns,overdueSecs', showCmd: false }); } finally { G.print = realPrint; }
  var m = /\| mtttl\.events \|\s+(\d+) \|/.exec(lines.join('\n'));
  var secs = m ? Number(m[1]) : -1;
  print(secs > 2 * 86400 - 3600 - 600 && secs < 2 * 86400 - 3600 + 600 ? 'overdue ok' : 'overdue bad ' + secs);
}, ['overdue ok']);
run('mt.ttl all dbs', function () { mt.ttl({ cols: 'ns,index' }); }, ['| mtttl.events ']);
// 默认不取最早的一条：没有 oldest / overdueSecs 两列，提示用 detail
run('mt.ttl default', function () {
  var out = capOut(function () { mt.ttl('mtttl', { showCmd: false, table: true }); });
  print(!/oldest|overdueSecs/.test(out.split('注意')[0]) && /注意：默认不查各 TTL 索引最早的一条；要看 oldest、overdueSecs 用 mt\.ttl\(\{detail: true\}\)/.test(out) ? 'no oldest by default' : out);
}, ['no oldest by default']);
// detail：multikey 的 TTL 索引要读完整个日期范围才能排序，不查（profiler 里不能有对它的 find）；partial 的合进过滤条件照样查；
// hidden 的（4.4 起）不能 hint，也不查
run('mt.ttl detail safety', function () {
  var mk = tt.mk, pa = tt.pa, now = Date.now();
  mk.createIndex({ at: 1 }, { expireAfterSeconds: 3600 });
  mk.insertMany([{ at: [new Date(now - 3 * 86400000), new Date(now)] }, { at: new Date(now - 86400000) }]);
  pa.createIndex({ at: 1 }, { expireAfterSeconds: 3600, partialFilterExpression: { k: 1 } });
  pa.insertMany([{ at: new Date(now - 5 * 86400000), k: 2 }, { at: new Date(now - 2 * 86400000), k: 1 }]);
  var hid = VER[0] > 4 || (VER[0] === 4 && VER[1] >= 4);
  if (hid) { tt.hd.createIndex({ at: 1 }, { expireAfterSeconds: 3600 }); tt.hd.insertOne({ at: new Date(now - 86400000) }); tt.runCommand({ collMod: 'hd', index: { name: 'at_1', hidden: true } }); }
  tt.setProfilingLevel(2);
  var out = capOut(function () { mt.ttl('mtttl', { detail: true, showCmd: false, width: 300, table: true }); });
  tt.setProfilingLevel(0);
  var finds = tt.system.profile.find({ ns: 'mtttl.mk', op: 'query' }).count();
  print(/注意：这些 TTL 索引没取最早的一条（会读太多）：[^\n]*mtttl\.mk\.at_1 \(multikey，要读完整个日期范围\)/.test(out) && finds === 0 ? 'multikey skipped, no find' : out + '\nfinds on mk: ' + finds);
  // partial：只看 k: 1 的那条（2 天前），超期约 2 天 − 1 小时
  var row = (out.split('\n').filter(function (l) { return l.indexOf('| mtttl.pa ') === 0; })[0] || '').split('|').map(function (x) { return x.trim(); });
  var od = Number(row[row.length - 3]);
  print(od > 2 * 86400 - 3600 - 600 && od < 2 * 86400 - 3600 + 600 ? 'partial queried' : out);
  print(!hid || /mtttl\.hd\.at_1 \(hidden，不能 hint\)/.test(out) ? 'hidden skipped' : out);
  tt.system.profile.drop();
}, ['multikey skipped, no find', 'partial queried', 'hidden skipped']);
db.adminCommand({ setParameter: 1, ttlMonitorEnabled: true });
tt.dropDatabase();
run('mt.ttl none', function () { mt.ttl('nottl'); }, ['Empty set', '没有 TTL 索引']);
// 索引体检：单独的库 mtidx。a_1 ⊂ a_1_b_1 ⊂ a_1_b_1_c_1 是冗余；u_1 是唯一索引、p_1 只被部分索引覆盖、
// d_-1 方向不同，都不算冗余。a_1_b_1_c_1 用过一次，其余都没用过
var ixd = db.getSiblingDB('mtidx'); ixd.dropDatabase();
var ic = ixd.c;
ic.insertOne({ a: 1, b: 1, c: 1, u: 1, v: 1, p: 1, q: 1, d: 1, e: 1 });
[[{ a: 1 }], [{ a: 1, b: 1 }], [{ a: 1, b: 1, c: 1 }], [{ u: 1 }, { unique: true }], [{ u: 1, v: 1 }],
  [{ p: 1, q: 1 }, { partialFilterExpression: { p: { $gt: 0 } } }], [{ p: 1 }], [{ d: -1 }], [{ d: 1, e: 1 }]]
  .forEach(function (x) { ic.createIndex(x[0], x[1] || {}); });
ic.find({ a: 1, b: 1, c: 1 }).hint('a_1_b_1_c_1').toArray();
// 取出表格里 mtidx.c 那几行的索引名
function idxNames(fn) {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { fn(); } finally { G.print = realPrint; }
  var names = [];
  lines.join('\n').split('\n').forEach(function (l) { var m = /^\| mtidx\.c \| (\S+) /.exec(l); if (m) names.push(m[1]); });
  return names.sort().join(',');
}
run('mt.dupIdx', function () { mt.dupIdx('mtidx', { table: true }); }, [
  "-- db.getSiblingDB('mtidx'): each collection getIndexes()", '| coveredBy ', '| a_1     | {a: 1}       |', '| a_1_b_1 '
]);
run('mt.dupIdx rows', function () {
  var got = idxNames(function () { mt.dupIdx('mtidx', { cols: 'ns,index', showCmd: false }); });
  print(got === 'a_1,a_1_b_1' ? 'dup ok' : 'dup bad ' + got);
}, ['dup ok']);
// 刚建的索引计数开始（since）不到 7 天：默认不列，{days: 0} 才列出来
var hideOk = Number(db.version().split('.')[0]) > 4 || db.version().indexOf('4.4') === 0;
run('mt.unusedIdx', function () { mt.unusedIdx(ixd, { table: true, days: 0 }); }, [
  "-- db.getSiblingDB('mtidx'): each collection", 'accesses.ops = 0', 'node: ', 'uptime: ', '| u_1 ', 'unique',
  '计数只是本节点 ', hideOk ? "先 db.集合.hideIndex('名字') 观察一段时间，再 dropIndex" : '再 dropIndex（4.4 起可以先 hideIndex 观察）'
]);
run('mt.unusedIdx young', function () { mt.unusedIdx(ixd, { table: true }); }, [
  'accesses.since ≥ 7 days ago', 'Empty set', '没有没被用过的索引', '另有 8 个索引计数开始不到 7 天（since 太近），没列出；{days: 0} 全部列出'
]);
run('mt.unusedIdx rows', function () {
  var got = idxNames(function () { mt.unusedIdx('mtidx', { cols: 'ns,index', showCmd: false, days: 0 }); });
  print(got === 'a_1,a_1_b_1,d_-1,d_1_e_1,p_1,p_1_q_1,u_1,u_1_v_1' ? 'unused ok' : 'unused bad ' + got);
}, ['unused ok']);
// 分片键：在分片的 mongod 上从 config.cache.collections 读，这里假造一条；以分片键开头的索引标 shardKey
run('mt.unusedIdx shard key', function () {
  var cc = db.getSiblingDB('config').getCollection('cache.collections');
  cc.insertOne({ _id: 'mtidx.c', key: { p: 1 }, unique: false });
  var out;
  try { out = capOut(function () { mt.unusedIdx('mtidx', { cols: 'index,options', days: 0, showCmd: false }); }); } finally { cc.deleteOne({ _id: 'mtidx.c' }); }
  var flagged = out.split('\n').filter(function (l) { return /shardKey/.test(l); }).map(function (l) { return l.split('|')[1].trim(); }).sort().join(',');
  print(flagged === 'p_1,p_1_q_1' ? 'shard key ok' : 'shard key bad ' + flagged + '\n' + out);
}, ['shard key ok']);
run('mt.dupIdx all dbs', function () { mt.dupIdx({ cols: 'ns,index' }); }, ['| mtidx.c ']);
run('mt.unusedIdx all dbs', function () { mt.unusedIdx({ cols: 'ns,index', days: 0 }); }, ['| mtidx.c ']);
run('mt.dupIdx none', function () { mt.dupIdx('mtest'); }, ['Empty set', '没有冗余索引']);
ixd.dropDatabase();
// mt.explain：mtest.orders 上有 customer.name_1_createdAt_-1 索引；amount / qty 上没有索引
run('mt.explain index', function () { mt.explain(c.find({ 'customer.name': 'Alice' }), { table: true, analyze: true }); }, [
  "-- db.getSiblingDB('mtest').runCommand({explain: {find: orders, filter: {customer.name: Alice}", "verbosity: 'executionStats'})", 'engine: classic', 'totalKeysExamined: 1', 'nReturned: 1', 'IXSCAN', '| customer.name_1_createdAt_-1 ', 'FETCH'
]);
run('mt.explain collscan sort', function () { mt.explain(c.find({ amount: { $gt: 1 } }).sort({ qty: -1 }), { table: true, analyze: true }); }, [
  'SORT', 'COLLSCAN', '全表扫描', '内存排序', '注意：', 'docsExaminedPerReturned: '
]);
// 默认只看计划，不执行：没有 executionTimeMillis / nReturned 这些执行统计
run('mt.explain default plan only', function () {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { mt.explain(c.find({ 'customer.name': 'Bob' })); } finally { G.print = realPrint; }
  var outText = lines.join('\n');
  print(outText);
  print(/executionTimeMillis|nReturned:|totalDocsExamined/.test(outText) ? 'has stats' : 'no stats');
}, ["runCommand({explain: {find: orders, filter: {customer.name: Bob}", "verbosity: 'queryPlanner'})", 'IXSCAN', 'no stats']);
run('mt.explain analyze false', function () { mt.explain(c.find({ 'customer.name': 'Bob' }), { analyze: false }); }, ["verbosity: 'queryPlanner'})", 'IXSCAN']);
run('mt.explain aggregate', function () {
  mt.explain(c.explain('executionStats').aggregate([{ $match: { qty: { $gte: 1 } } }, { $group: { _id: '$qty', n: { $sum: 1 } } }]), { table: true });
}, ['engine: ', 'COLLSCAN', '全表扫描']);
// 慢日志里的命令：去掉 mongos / 驱动加的字段
run('mt.explainLog command doc', function () {
  mt.explainLog({ find: 'orders', filter: { 'customer.name': 'Alice' }, sort: { createdAt: -1 }, limit: 5,
    projection: { $sortKey: { $meta: 'sortKey' } }, shardVersion: [new Date(0), ObjectId()],
    lsid: { id: UUID('3b241101-e2bb-4255-8caf-4136c566a962') }, $db: 'mtest' }, { table: true, analyze: true });
}, ["-- db.getSiblingDB('mtest').runCommand({explain: {find: orders, filter: {customer.name: Alice}, sort: {createdAt: -1}, limit: 5}, verbosity: 'executionStats'})", 'IXSCAN', 'nReturned: 1']);
// 4.4 起的 JSON 日志行：{$date: ...} 要换回日期，否则查不到
run('mt.explainLog json log line', function () {
  mt.explainLog('{"t":{"$date":"2026-01-01T00:00:00.000+00:00"},"s":"I","c":"COMMAND","id":51803,"ctx":"conn1","msg":"Slow query",' +
    '"attr":{"type":"command","ns":"mtest.orders","command":{"find":"orders","filter":{"createdAt":{"$gte":{"$date":"2024-01-01T00:00:00.000Z"}}},"$db":"mtest"},' +
    '"planSummary":"COLLSCAN","keysExamined":0,"docsExamined":3,"nreturned":2,"numYields":0,"reslen":321,"remote":"10.0.0.1:5555",' +
    '"storage":{"data":{"bytesRead":{"$numberLong":"2048"},"timeReadingMicros":1500}},"durationMillis":321}}', { analyze: true });
}, ['慢日志里记录的执行情况', 'time: 2026-01-01 00:00:00', 'durationMillis: 321', 'planSummary: COLLSCAN', 'docsExaminedPerReturned: 1.5',
  'bytesRead: 2.0 KB', 'readMs: 1.5', 'client: 10.0.0.1:5555', "db.getSiblingDB('mtest')", 'COLLSCAN', 'nReturned: 2']);
// 慢日志里的计划和现在一样时不提示
run('mt.explainLog json same plan', function () {
  var o = capOut(function () {
    mt.explainLog('{"t":{"$date":"2026-01-01T00:00:00.000+00:00"},"msg":"Slow query","attr":{"ns":"mtest.orders","command":{"find":"orders","filter":{"qty":2},"$db":"mtest"},"planSummary":"COLLSCAN","durationMillis":5}}');
  });
  print(o.indexOf('慢日志里用的是') < 0 ? 'no plan note' : 'plan note');
}, ['no plan note']);
// 4.4 之前的文本日志行：shell 写法，字段名不带引号（带点）、Timestamp / ObjectId / BinData(十六进制) / 超大整数
run('mt.explainLog text log line', function () {
  mt.explainLog('2026-11-21T15:46:55.624+0000 I COMMAND  [conn2166] command mtest.orders appName: "order-service" command: find { find: "orders", ' +
    'filter: { customer.name: "Alice", amount: { $in: [ 88, 5 ] } }, projection: { $sortKey: { $meta: "sortKey" } }, sort: { createdAt: -1 }, limit: 20, ' +
    "shardVersion: [ Timestamp(0, 0), ObjectId('000000000000000000000000') ], $clusterTime: { clusterTime: Timestamp(1795276015, 2), " +
    'signature: { hash: BinData(0, D9414CF6101A9BBBE43BC15ACE884BFEDC177A72), keyId: 7710591826859655200 } }, ' +
    '$client: { application: { name: "order-service" }, mongos: { host: "h:3067", client: "[fdbd::410]:59008" } }, $db: "mtest" } ' +
    'planSummary: COLLSCAN keysExamined:0 docsExamined:1005163 hasSortStage:1 nreturned:1 465ms', { analyze: true });
}, ["-- db.getSiblingDB('mtest').runCommand({explain: {find: orders, filter: {customer.name: Alice, amount: {$in: [88, 5]}}, sort: {createdAt: -1}, limit: 20}, verbosity: 'executionStats'})",
  'IXSCAN', 'nReturned: 1',
  '慢日志里记录的执行情况', 'time: 2026-11-21 15:46:55.624', 'durationMillis: 465', 'planSummary: COLLSCAN', 'keysExamined: 0', 'docsExamined: 1005163',
  'nreturned: 1', 'docsExaminedPerReturned: 1005163', 'hasSortStage: true', 'appName: order-service', 'client: [fdbd::410]:59008',
  '注意：慢日志里用的是 COLLSCAN，现在的计划是 IXSCAN { customer.name: 1, createdAt: -1 }']);
run('mt.explainLog text log date', function () {
  mt.explainLog('2026 I COMMAND  [conn1] command mtest.orders command: find { find: "orders", filter: { createdAt: { $gte: new Date(1704067200000) } }, $db: "mtest" } planSummary: COLLSCAN 3ms', { analyze: true });
}, ['nReturned: 2']);
run('mt.explainLog text log update', function () {
  mt.explainLog('2026 I WRITE    [conn5] update mtest.orders command: { q: { orderNo: "SO2" }, u: { $set: { explained: true } }, multi: false, upsert: false } planSummary: IXSCAN 3ms');
  print('written: ' + c.find({ explained: true }).count());
}, ["runCommand({explain: {update: orders, updates: [{q: {orderNo: SO2}", 'UPDATE', 'written: 0']);
run('mt.explainLog shell-style command', function () { mt.explainLog('{ find: "orders", filter: { qty: 2 } }', { db: 'mtest', analyze: true }); }, ["db.getSiblingDB('mtest')", 'COLLSCAN', 'nReturned: 1']);
run('mt.explainLog command only', function () {
  var o = capOut(function () { mt.explainLog({ find: 'orders', filter: { qty: 2 } }, { db: 'mtest' }); });
  print(o.indexOf('慢日志里记录') < 0 ? 'no record' : 'has record');
}, ['no record']);
run('mt.explainLog display text', function () { mt.explainLog('{find: s02orders, filter: {status: shipped}}'); }, ['mongotab: 解析不了这段文字']);
run('mt.explainLog insert', function () { mt.explainLog({ insert: 'orders', documents: [{ a: 1 }] }); }, ['mongotab: insert 命令不能 explain']);
run('mt.explain bad input', function () { mt.explain(); mt.explain(1); mt.explainLog({ a: 1 }); mt.explainLog(); }, [
  'mongotab: mt.explain() 只接受游标或 explain 的结果；慢日志里的行号、日志行、命令请用 mt.explainLog(...)', 'mongotab: a 命令不能 explain',
  'mongotab: mt.explainLog() / mt.logQuery() 需要慢日志里的东西']);
// ─── explain 的只读保证。测试实例不开认证，这个连接有写权限：只读只靠 MongoTab 自己的校验，不靠权限。
// 带 $out / $merge 的命令（任何位置）、日志里被截断的命令、认不出的游标一律不发给服务端：服务端的 explain 计数不变，
// 目标集合不出现，已有的不被替换。4.0 上 executionStats 对 $out 真的会写（实测 4.0.28），所以每个版本都要拦住
var exd = db.getSiblingDB('mtexp'); exd.dropDatabase();
(function () { var docs = []; for (var i = 0; i < 200; i++) docs.push({ i: i, v: 0, at: new Date(Date.now() - 86400000) }); exd.s.insertMany(docs); })();
exd.keepx.insertOne({ keep: 1 });
var exNum = function (v) { return v != null && v.toNumber ? v.toNumber() : Number(v); };
var exSent = function () { var x = db.serverStatus().metrics.commands.explain; return x ? exNum(x.total) : 0; };
var exMade = function () { return exd.getCollectionNames().filter(function (n) { return /^(out|merge)/.test(n); }).join(',') || 'none'; };
run('explain read-only: $out / $merge never sent', function () {
  var pipes = [
    [{ $match: {} }, { $out: 'out1' }],
    [{ $match: {} }, { $merge: { into: 'merge1' } }],
    [{ $lookup: { from: 's', pipeline: [{ $merge: { into: 'merge2' } }], as: 'x' } }],
    [{ $facet: { a: [{ $match: {} }, { $out: 'out2' }] } }],
    [{ $unionWith: { coll: 's', pipeline: [{ $out: 'out3' }] } }],
    [{ $match: {} }, { $out: 'keepx' }]
  ];
  var n0 = exSent(), res = [];
  pipes.forEach(function (p) {
    var o = capOut(function () { mt.explainLog({ aggregate: 's', pipeline: p, cursor: {}, $db: 'mtexp' }, { analyze: true, ignorePressure: true }); });
    res.push(/不做 explain，不发给服务端/.test(o) ? 'refused' : o);
  });
  // 4.0 的文本慢日志行：实测 explainLog 会让它写出整个结果的那一种
  var o2 = capOut(function () {
    mt.explainLog('2026-12-01T01:00:00.000+0000 I COMMAND  [conn9] command mtexp.s appName: "x" command: aggregate { aggregate: "s", pipeline: [ { $match: {} }, { $out: "out4" } ], cursor: {}, $db: "mtexp" } planSummary: COLLSCAN 5ms', { analyze: true });
  });
  res.push(/命令里有 \$out/.test(o2) ? 'refused' : o2);
  print(res.join(','));
  var kept = exd.keepx.find().toArray();
  print('explain sent: ' + (exSent() - n0) + ', created: ' + exMade() + ', keepx kept: ' + (kept.length === 1 && kept[0].keep === 1));
}, ['refused,refused,refused,refused,refused,refused,refused', 'explain sent: 0, created: none, keepx kept: true']);
// mongosh 的聚合游标有 explain()；shell 在 aggregate() 时已经执行过（写出 outc，是用户自己的操作），mt.explain 不能再写一次
run('explain read-only: aggregate cursor with $out', function () {
  var cur = exd.s.aggregate([{ $match: { i: 0 } }, { $out: 'outc' }]);
  exd.outc.drop();
  if (typeof cur.explain !== 'function') { print('refused'); print('created: none'); return; }   // 老 shell 的聚合游标没有 explain
  var n0 = exSent(), o = capOut(function () { mt.explain(cur, { analyze: true }); });
  print(/命令里有 \$out/.test(o) ? 'refused' : o);
  print('created: ' + exMade() + (exSent() - n0 ? ', explain sent' : ''));
}, ['refused', 'created: none']);
run('explain read-only: truncated log commands', function () {
  var n0 = exSent(), r = [];
  r.push(capOut(function () {   // 4.4 起 JSON 日志：attr.truncated
    mt.explainLog('{"t":{"$date":"2026-01-01T00:00:00.000+00:00"},"msg":"Slow query","attr":{"type":"command","ns":"mtexp.s","command":{"find":"s","filter":{"i":{"$in":[1,2]}},"$db":"mtexp"},' +
      '"truncated":{"command":{"filter":{"i":{"$in":{"2":{"type":"int","size":4}}}}}},"size":{"command":40000},"durationMillis":5}}');
  }));
  r.push(capOut(function () {   // 4.4 之前的文本日志：超过 maxLogSizeKB 只打头尾
    mt.explainLog('2026-12-01T01:15:32.948+0000 I COMMAND  [conn2] warning: log line attempted (184kB) over max size (10kB), printing beginning and end ... command mtexp.s appName: "x" command: find { find: "s", filter: { i: { $in: [ 1, 2 ] } } }');
  }));
  r.push(capOut(function () { mt.explainLog({ op: 'query', ns: 'mtexp.s', command: { $truncated: '{ find: "s", filter: { i: { $in: [ 1, 2, ...', comment: 'x' } }); }));   // profile
  print(r.map(function (x) { return /被截断了/.test(x) ? 'refused' : x; }).join(','));
  print('explain sent: ' + (exSent() - n0));
}, ['refused,refused,refused', 'explain sent: 0']);
run('explain read-only: unknown cursor', function () {
  mt.explain({ explain: function () { throw new Error('cursor.explain() must not be called'); } });
}, ['mongotab: 认不出这个游标的命令']);
// update、delete、findAndModify 在 analyze 时由服务端执行 explain：数据不能变（每个版本都核对）
run('explain read-only: writes under analyze', function () {
  var n = exd.s.count(), v0 = exd.s.find({ v: 0 }).count();
  [{ update: 's', updates: [{ q: {}, u: { $set: { v: 1 } }, multi: true }] },
    { delete: 's', deletes: [{ q: {}, limit: 0 }] },
    { findAndModify: 's', query: { i: 1 }, update: { $set: { v: 2 } } },
    { findAndModify: 's', query: { i: 2 }, remove: true }].forEach(function (c0) {
    capOut(function () { mt.explainLog(Object.assign({}, c0, { $db: 'mtexp' }), { analyze: true }); });
  });
  print('unchanged: ' + (exd.s.count() === n && exd.s.find({ v: 0 }).count() === v0));
}, ['unchanged: true']);
// 服务端实际收到的 maxTimeMS（profiler 里记下的 explain 命令）：这次的选项 > mt.config()；mt.ttl({detail}) 内部的 explain 也一样
run('explain maxTimeMS sent', function () {
  exd.s.createIndex({ at: 1 }, { expireAfterSeconds: 31536000 });
  exd.setProfilingLevel(2);
  try {
    capOut(function () { mt.explainLog({ find: 's', filter: { i: 1 }, $db: 'mtexp' }, { maxTimeMS: 1234 }); });
    capOut(function () { mt.explain(exd.s.find({ i: 2 }), { maxTimeMS: 2345 }); });
    mt.config({ maxTimeMS: 3456 });
    try { capOut(function () { mt.explainLog({ find: 's', filter: { i: 3 }, $db: 'mtexp' }); }); } finally { mt.config({ maxTimeMS: 10000 }); }
    capOut(function () { mt.ttl('mtexp', { detail: true, maxTimeMS: 4567 }); });
  } finally { exd.setProfilingLevel(0); }
  var got = exd.system.profile.find({ 'command.explain': { $exists: true } }).toArray().map(function (p) { return exNum(p.command.maxTimeMS); });
  print('maxTimeMS sent: ' + got.join(','));
}, ['maxTimeMS sent: 1234,2345,3456,4567']);
// 被 maxTimeMS 截停：3.6 / 4.0 / 8.0 返回 ok: 1 + executionSuccess: false，要标 PARTIAL、不给 docsExaminedPerReturned；4.2 / 4.4 报超时
run('explain maxTimeMS stops the run', function () {
  var t0 = Date.now(), slow = { $where: 'sleep(20) || true' };
  var a = capOut(function () { mt.explainLog({ find: 's', filter: slow, $db: 'mtexp' }, { analyze: true, maxTimeMS: 50, showCmd: false }); });
  var b = capOut(function () { mt.explain(exd.s.find(slow), { analyze: true, maxTimeMS: 50, showCmd: false }); });
  var ms = Date.now() - t0;
  var ok = function (x) { return (/execution: PARTIAL/.test(x) && /PARTIAL：执行在中途停下了/.test(x) && !/docsExaminedPerReturned/.test(x)) || /没在 50 ms 内返回/.test(x) ? 'stopped' : x; };
  print(ok(a) + ',' + ok(b) + (ms < 3000 ? ', fast' : ', took ' + ms + ' ms'));
}, ['stopped,stopped, fast']);
exd.dropDatabase();
// mt.logQuery：把慢日志转成 mongosh 语句（不执行），类型照原样
run('mt.logQuery text line', function () {
  mt.logQuery('2026-11-21T15:46:55.624+0000 I COMMAND  [conn2166] command mtest.orders appName: "order-service" command: find { find: "orders", ' +
    'filter: { customer.name: "Alice", amount: { $in: [ 88, 5 ] }, createdAt: { $gte: new Date(1704067200000) }, oid: ObjectId(\'65a1b2c3d4e5f60718293a4b\'), big: 9007199254740993 }, ' +
    'projection: { $sortKey: { $meta: "sortKey" } }, sort: { createdAt: -1 }, skip: 0, limit: 20, shardVersion: [ Timestamp(0, 0), ObjectId(\'000000000000000000000000\') ], $db: "mtest" } ' +
    'planSummary: COLLSCAN keysExamined:0 docsExamined:1005163 nreturned:1 465ms');
}, ['// 慢日志：2026-11-21 15:46:55.624，465ms，COLLSCAN，docsExamined 1005163，nreturned 1，order-service',
  "db.getSiblingDB('mtest').orders.find({'customer.name': 'Alice', amount: {$in: [88, 5]}, createdAt: {$gte: ISODate('2024-01-01T00:00:00.000Z')}, " +
  "oid: ObjectId('65a1b2c3d4e5f60718293a4b'), big: NumberLong('9007199254740993')}).sort({createdAt: -1}).limit(20)"]);
run('mt.logQuery runs', function () {
  // 生成的语句真的能执行：Alice 的 amount 是 88
  var o = capOut(function () { mt.logQuery({ find: 'orders', filter: { 'customer.name': 'Alice', amount: { $in: [88, 5] } }, sort: { createdAt: -1 } }, { db: 'mtest' }); });
  var code = o.split('\n').filter(function (l) { return l.indexOf('db.') === 0; })[0];
  var r;
  if (typeof require === 'function') {
    // mongosh：new Function 里的代码不会被自动 await；写进文件再 load()，和在 shell 里粘贴执行一样
    require('fs').writeFileSync('/tmp/mt-logquery.js', 'globalThis.__mtq = ' + code + '.toArray();');
    load('/tmp/mt-logquery.js');
    r = G.__mtq;
  } else {
    r = (new Function('db', 'return ' + code + '.toArray();'))(db);
  }
  print('rows: ' + r.length + ' ' + (r[0] && r[0].orderNo));
}, ['rows: 1 SO2']);
// 写操作默认给只看计划的 explain（执行它不改数据），原语句注释掉；{raw: true} 才给可以直接执行的
run('mt.logQuery update', function () {
  var line = '2026 I WRITE    [conn5] update mtest.orders command: { q: { orderNo: "SO2" }, u: { $set: { x: 1 } }, multi: true, upsert: false } planSummary: IXSCAN 3ms';
  var out = capOut(function () { mt.logQuery(line); });
  print(out);
  var ex = out.split('\n').filter(function (l) { return /^db\.getSiblingDB\('mtest'\)\.runCommand\(\{explain: /.test(l); })[0];
  var before = tdb.orders.find({ orderNo: 'SO2', x: 1 }).count();
  var r = ex ? eval(ex) : null;   // eslint-disable-line no-eval
  print(r && r.ok === 1 && r.queryPlanner && tdb.orders.find({ orderNo: 'SO2', x: 1 }).count() === before ? 'explain ran, nothing changed' : 'explain line: ' + ex + ' ' + JSON.stringify(r));
  mt.logQuery(line, { raw: true });
}, ['// 注意：原语句是写操作，执行会修改数据。下面是只看执行计划、不执行的 explain', "verbosity: 'queryPlanner'})",
  "// db.getSiblingDB('mtest').orders.updateMany({orderNo: 'SO2'}, {$set: {x: 1}})", 'explain ran, nothing changed',
  '// 注意：这是写操作，执行会修改数据', "\ndb.getSiblingDB('mtest').orders.updateMany({orderNo: 'SO2'}, {$set: {x: 1}})"]);
run('mt.logQuery others', function () {
  mt.logQuery({ aggregate: 'orders', pipeline: [{ $match: { qty: 2 } }, { $group: { _id: '$qty', n: { $sum: 1 } } }], cursor: {}, allowDiskUse: true, $db: 'mtest' });
  mt.logQuery({ count: 'orders', query: { qty: 2 }, $db: 'mtest' });
  mt.logQuery({ distinct: 'orders', key: 'qty', query: {}, $db: 'mtest' });
  mt.logQuery({ delete: 'orders', deletes: [{ q: { qty: 9 }, limit: 1 }], $db: 'mtest' });
  mt.logQuery({ find: 'stats', filter: { a: 'it\'s' }, $db: 'mtest' });
}, ["db.getSiblingDB('mtest').orders.aggregate([{$match: {qty: 2}}, {$group: {_id: '$qty', n: {$sum: 1}}}], {allowDiskUse: true})",
  "db.getSiblingDB('mtest').orders.count({qty: 2})", "db.getSiblingDB('mtest').orders.distinct('qty', {})",
  "db.getSiblingDB('mtest').orders.deleteOne({qty: 9})", "db.getSiblingDB('mtest').getCollection('stats').find({a: 'it\\'s'})"]);

run('mt.repl', function () { mt.repl(); }, ['-- rs.status(); local.oplog.rs first / last; db.serverStatus().metrics.repl', 'set: rs0', '| name ', '| PRIMARY ', '| lagSecs |', '1 row in set',
  '── 复制链路（连的这个节点） ──', 'state: PRIMARY', 'majorityLagSecs: ', 'oplogWindow: ', '注意：这是主节点：拉取、回放、buffer 在从节点上']);
// 单节点：没有成员从这里同步，表头不写 margin
run('mt.repl no margin', function () { print(/\n +margin: /.test(capOut(function () { mt.repl({ showCmd: false }); })) ? 'has margin' : 'no margin'); }, ['no margin']);
// 从节点上的复制链路：测试只有一个节点，用 _status / _samples 直接给 rs.status() 和两次 serverStatus
run('mt.repl pipeline', function () {
  var now = new Date(), t = Math.floor(now.getTime() / 1000), T = function (s0) { return Timestamp(s0, 1); };
  var st = function (lag, src) {
    return { set: 'rs0', date: now, optimes: { appliedOpTime: { ts: T(t - lag) }, lastCommittedOpTime: { ts: T(t - lag - 2) } }, members: [
      { name: 'p:27017', state: 1, stateStr: 'PRIMARY', health: 1, optimeDate: now },
      { name: 's:27017', state: 2, stateStr: 'SECONDARY', health: 1, self: true, optimeDate: new Date(now.getTime() - lag * 1000), syncSourceHost: src }] };
  };
  var ss = function (secs, net, applied, buf) {
    return { host: 's:27017', pid: 7, uptime: 1000 + secs, uptimeMillis: NumberLong(String((1000 + secs) * 1000)), localTime: new Date(now.getTime() + secs * 1000), opcounters: {},
      metrics: { repl: { network: { ops: NumberLong(String(net)), bytes: NumberLong(String(net * 600)), getmores: { num: NumberLong(String(net / 10)), totalMillis: NumberLong(String(net / 5)) } },
        apply: { batchSize: NumberLong(String(applied)), batches: { num: NumberLong(String(applied / 10)), totalMillis: NumberLong(String(applied / 100)) } },
        buffer: { count: NumberLong(String(buf)), sizeBytes: NumberLong(String(buf * 600)), maxSizeBytes: NumberLong('268435456') } } } };
  };
  var rp = function (lag, src, s1, s2) { return capOut(function () { mt.repl({ showCmd: false, _status: st(lag, src), _samples: [s1, s2] }); }); };
  var slow = rp(5, 'p:27017', ss(0, 1000, 1000, 100), ss(1, 2000, 1200, 900));   // 拉了 1000、只回放 200，buffer 涨 800
  print(/\n +fetchedOps\/s: 1000\n/.test(slow) && /\n +appliedOps\/s: 200\n/.test(slow) && /\n +buffer: 900 ops, 527\.3 KB \/ 256\.0 MB \(0\.2%\)\n/.test(slow) &&
    /\n +bufferGrowth\/s: 800\n/.test(slow) && !/majorityLagSecs/.test(slow) && slow.indexOf('注意：回放跟不上拉取：buffer 每秒多 800 条。瓶颈可能在这个节点的回放') >= 0 ? 'ok apply slow' : slow);
  var stall = rp(20, 'p:27017', ss(0, 1000, 1000, 5), ss(1, 1000, 1000, 5));
  print(stall.indexOf('注意：回放停住了：buffer 里有 5 条') >= 0 && stall.indexOf('拉取跟不上') < 0 ? 'ok stalled' : stall);
  var fetch = rp(30, 'p:27017', ss(0, 1000, 1000, 0), ss(1, 1100, 1100, 0));
  print(fetch.indexOf('注意：这个节点落后 30s，buffer 却是空的：拉取跟不上，瓶颈可能在拉取这一侧（网络、同步源 p:27017 的负载）') >= 0 ? 'ok fetch slow' : fetch);
  var nosrc = rp(0, '', ss(0, 1000, 1000, 0), ss(1, 1000, 1000, 0));
  print(nosrc.indexOf('注意：这个节点没有同步源') >= 0 ? 'ok no source' : nosrc);
}, ['ok apply slow', 'ok stalled', 'ok fetch slow', 'ok no source']);
// 延迟趋势和余量：_status / _status2 两次 rs.status()（隔 10 秒），_first 两次 oplog 最早一条，_members 给延迟成员的配置。
// 这个节点 p 是主节点；余量只算同步源是 p 的成员，8.0 有 optimeWritten 时按它算
function rpTrend(over, first2, extra) {
  var t0 = 1700000000, d0 = new Date(t0 * 1000), d1 = new Date((t0 + 10) * 1000);
  var mem = function (name, id, state, lagSecs, at, x) {
    return Object.assign({ _id: id, name: name, state: state, stateStr: state === 1 ? 'PRIMARY' : state === 2 ? 'SECONDARY' : state === 3 ? 'RECOVERING' : 'ARBITER', health: 1, uptime: 1000,
      optimeDate: new Date((at - lagSecs) * 1000), optime: { ts: Timestamp(at - lagSecs, 1), t: NumberLong('1') }, syncSourceHost: state === 1 ? '' : 'p:27017',
      lastHeartbeatRecv: new Date(at * 1000), lastHeartbeat: new Date(at * 1000) }, x || {});
  };
  var one = function (at, k) {
    var ms = [mem('p:27017', 0, 1, 0, at, { self: true, lastHeartbeatRecv: undefined, lastHeartbeat: undefined }),
      mem('catch:27017', 1, 2, k ? 60 : 100, at), mem('fall:27017', 2, 2, k ? 8 : 5, at), mem('ok:27017', 3, 2, 0, at),
      mem('dly:27017', 4, 2, k ? 3650 : 3700, at), mem('moved:27017', 5, 2, 3, at, { syncSourceHost: k ? 'ok:27017' : 'p:27017' }),
      mem('nohb:27017', 6, 2, k ? 9 : 3, at, k ? { lastHeartbeatRecv: new Date(t0 * 1000), lastHeartbeat: new Date(t0 * 1000) } : {}),
      mem('w80:27017', 7, 2, 20, at, { optimeWritten: { ts: Timestamp(at - 2, 1), t: NumberLong('1') } }),
      mem('chain:27017', 8, 2, 1, at, { syncSourceHost: 'ok:27017' })];
    return { set: 'rs0', date: new Date(at * 1000), term: NumberLong('1'), optimes: {}, members: ms };
  };
  var s1 = one(t0, 0), s2 = one(t0 + 10, 1);
  if (over) over(s1, s2);
  return capOut(function () { mt.rsconf; mt.repl(Object.assign({ showCmd: false, width: 400, _status: s1, _status2: s2, _first: [t0 - 7200, first2 != null ? first2 : t0 - 7200], _members: [{ _id: 4, secondaryDelaySecs: 3600 }] }, extra || {})); });
}
function rpRow(out, name) { return (out.split('\n').filter(function (l) { return l.indexOf('| ' + name + ' ') === 0; })[0] || 'no row').replace(/ +/g, ' '); }
run('mt.repl trend', function () {
  var out = rpTrend();
  print(/\| CATCHING_UP \| ~15s \|/.test(rpRow(out, 'catch:27017')) && /\| -4 \| CATCHING_UP/.test(rpRow(out, 'catch:27017')) ? 'catching up' : rpRow(out, 'catch:27017'));
  print(/\| 0\.3 \| FALLING_BEHIND \|/.test(rpRow(out, 'fall:27017')) ? 'falling behind' : rpRow(out, 'fall:27017'));
  print(/\| 0 \| STABLE \|/.test(rpRow(out, 'ok:27017')) ? 'stable' : rpRow(out, 'ok:27017'));
  // 延迟成员按超出配置延迟的部分算：3700 → 3650，配置 1h，超出 100 → 50，每秒追回 5 秒
  print(/\| 1h 0m \| 50 \| -5 \| CATCHING_UP \| ~10s \|/.test(rpRow(out, 'dly:27017')) ? 'delayed excess' : rpRow(out, 'dly:27017'));
  print(/\| UNKNOWN \|/.test(rpRow(out, 'moved:27017')) && /\| UNKNOWN \|/.test(rpRow(out, 'nohb:27017')) ? 'unknown: source, heartbeat' : out);
  print(/\| PRIMARY .*\| +\| +\| +\|/.test(rpRow(out, 'p:27017')) || !/CATCHING|FALLING|STABLE|UNKNOWN/.test(rpRow(out, 'p:27017')) ? 'primary no trend' : rpRow(out, 'p:27017'));
  print(out.indexOf('注意：catchUpIn 是按这段时间的速度估算的') >= 0 && out.indexOf('注意：trend 是 UNKNOWN 的成员') >= 0 && out.indexOf('注意：延迟只精确到秒：lagChange/s 按这 10 秒算') >= 0 ? 'notes' : out);
}, ['catching up', 'falling behind', 'stable', 'delayed excess', 'unknown: source, heartbeat', 'primary no trend', 'notes']);
// 余量：按实际同步源算，8.0 的 optimeWritten 优先。延迟和余量的变化方向可以不一样：fall 的延迟变大（5 → 8），
// 但它往前走了 7 秒、oplog 起点没动，余量反而变大；起点往后移 20 秒时余量才变小
run('mt.repl margin', function () {
  var out = rpTrend();
  print(/\| 2h 0m \(applied\) \|/.test(rpRow(out, 'fall:27017')) ? 'applied margin' : rpRow(out, 'fall:27017'));
  print(/\| 2h 0m \(written\) \|/.test(rpRow(out, 'w80:27017')) ? 'written margin' : rpRow(out, 'w80:27017'));
  print(!/applied|written/.test(rpRow(out, 'chain:27017')) ? 'chained: no margin' : rpRow(out, 'chain:27017'));
  print(/\n *margin: 59m 20s（dly:27017；算了 6 个从这个节点同步的成员，2 个的同步源在别的节点）\n/.test(out) ? 'header coverage' : out);
  print(out.indexOf('注意：这些成员的同步源不是这个节点，余量要到同步源上执行 mt.repl() 看：moved:27017 ← ok:27017、chain:27017 ← ok:27017') >= 0 ? 'elsewhere note' : out);
  print(/FALLING_BEHIND \| +\| 0\.7 \|$/.test(rpRow(out, 'fall:27017')) ? 'lag up, margin up' : rpRow(out, 'fall:27017'));
  print(/FALLING_BEHIND \| +\| -1\.3 \|$/.test(rpRow(rpTrend(null, 1700000000 - 7180), 'fall:27017')) ? 'start moves, margin down' : rpRow(rpTrend(null, 1700000000 - 7180), 'fall:27017'));
}, ['applied margin', 'written margin', 'chained: no margin', 'header coverage', 'elsewhere note', 'lag up, margin up', 'start moves, margin down']);
// 余量提示（_last 给出 oplog 最新一条，窗口 2h 0m 10s）。延迟成员分开看：设定的延迟占窗口多少（容量），超出设定的部分（excessLag）；
// 原来按原始延迟判断，dly 设定 1h、只超出 50 秒，也会被说成“只能重新初始同步”
run('mt.repl margin notes', function () {
  var t0 = 1700000000, L = { _last: t0 + 10 }, lines = function (out) { return out.split('\n').filter(function (l) { return /余量只剩|是延迟成员，设定延迟|比设定的延迟/.test(l); }); };
  var at = function (x, lag, written) { var p = t0 + 10 - lag; x.optimeDate = new Date(p * 1000); x.optime = { ts: Timestamp(p, 1), t: NumberLong('1') }; if (written) x.optimeWritten = { ts: Timestamp(p, 1), t: NumberLong('1') }; };
  var base = rpTrend(null, null, L);
  print(/\n *margin: 59m 20s（dly:27017；/.test(base) && !lines(base).length && base.indexOf('重新初始同步') < 0 ? 'delayed within its delay: no note' : base);
  var cap = rpTrend(null, null, Object.assign({ _members: [{ _id: 4, secondaryDelaySecs: 3650 }] }, L));
  print(rsHas(cap, ['注意：dly:27017 是延迟成员，设定延迟 1h 0m，占了这个节点 oplog 窗口（2h 0m）的 50.6%：这是 oplog 大小和延迟设置的容量问题，不是复制异常'])
    + (lines(cap).length === 1 ? '' : ' / ' + lines(cap).join(' | ')));
  var ex = rpTrend(null, null, Object.assign({ _members: [{ _id: 4, secondaryDelaySecs: 3500 }] }, L));
  print(rsHas(ex, ['注意：延迟成员 dly:27017 比设定的延迟（58m 20s）多落后了 2m 30s，余量只剩 59m 20s，不到 oplog 窗口（2h 0m）的一半：多出来的这部分是复制没跟上，继续落后的话可能掉出同步源的窗口，那样就要重新初始同步；余量按它回放到的位置算，它写进 oplog 的位置可能更新，所以是保守估算'])
    + (lines(ex).length === 1 && ex.indexOf('是延迟成员，设定延迟') < 0 ? '' : ' / ' + lines(ex).join(' | ')));
  var far = rpTrend(function (s1, s2) { at(s2.members[2], 4000); at(s2.members[7], 4000, true); }, null, L);
  var wl = lines(far).filter(function (l) { return l.indexOf('w80:27017 的余量') >= 0; })[0] || '';
  print(rsHas(far, ['注意：fall:27017 的余量只剩 53m 30s，不到 oplog 窗口（2h 0m）的一半：继续落后的话可能掉出同步源的窗口，那样就要重新初始同步（它的同步源是这个节点，按这个节点的 oplog 算）；余量按它回放到的位置算，它写进 oplog 的位置可能更新，所以是保守估算'])
    + (/w80:27017 的余量只剩 53m 30s，.*按这个节点的 oplog 算）$/.test(wl) ? '' : ' / written: ' + wl));
  // 不采样时只在需要时读 rs.conf()；读不到就不知道是不是延迟成员，照样提示并写明
  var nocfg = rpTrend(null, null, { _status2: undefined, _members: undefined, _first: [t0 - 7200], _last: t0 });
  print(rsHas(nocfg, ['注意：dly:27017 的余量只剩 58m 20s，不到 oplog 窗口（2h 0m）的一半：继续落后的话可能掉出同步源的窗口，那样就要重新初始同步（它的同步源是这个节点，按这个节点的 oplog 算）；rs.conf() 没读到，不知道它是不是延迟成员：是的话，落后里有一部分是设定的延迟；余量按它回放到的位置算']));
}, ['delayed within its delay: no note', 'ok', 'ok', 'ok', 'ok']);
run('mt.repl trend edge cases', function () {
  var idle = rpTrend(function (s1, s2) { s2.members[0].optimeDate = s1.members[0].optimeDate; });
  print(idle.indexOf('注意：主节点这段时间没有新写入') >= 0 ? 'primary idle' : idle);
  var term = rpTrend(function (s1, s2) { s2.term = NumberLong('2'); });
  print(term.indexOf('注意：采样期间 term 变了') >= 0 && !/CATCHING_UP|FALLING_BEHIND/.test(term) ? 'term changed' : term);
  var back = rpTrend(function (s1, s2) { s2.members[1].optimeDate = new Date((1700000000 - 200) * 1000); });
  print(/\| UNKNOWN \|/.test(rpRow(back, 'catch:27017')) ? 'went back' : rpRow(back, 'catch:27017'));
  var stale = rpTrend(function (s1, s2) { s2.members[3].state = 3; s2.members[3].stateStr = 'RECOVERING'; s2.members[3].infoMessage = 'could not find member to sync from'; s2.members[3].lastHeartbeatMessage = 'error RS102 too stale to catch up'; });
  print(stale.indexOf('注意：服务端说这些成员的数据太旧了（too stale），要重新初始同步：ok:27017: ') >= 0 ? 'too stale' : stale);
}, ['primary idle', 'term changed', 'went back', 'too stale']);
// mt.initialSync 的磁盘和趋势：_is 给两次 replSetGetStatus({initialSync: 1})（这个节点在 STARTUP2），_disk 两次 dbStats local，
// _buf 两次 temp_oplog_buffer 的 collStats。默认 interval 0 不采样；给了才算速度
function isSt(at, x, over) {
  var GB = 1073741824, is = Object.assign({ failedInitialSyncAttempts: 0, maxFailedInitialSyncAttempts: 10, initialSyncStart: new Date(1700000000000), initialSyncAttempts: [],
    approxTotalDataSize: 100 * GB, approxTotalBytesCopied: x.copied * GB, remainingInitialSyncEstimatedMillis: x.rem != null ? x.rem : 1800000, appliedOps: x.applied || 0,
    initialSyncOplogStart: Timestamp(1700000000, 1), databases: { databasesCloned: 0, databasesToClone: 1, shop: { collections: 1, clonedCollections: 0, start: new Date(1700000000000),
      'shop.orders': { documentsToCopy: 1000, documentsCopied: x.docs || 0, indexes: 1, fetchedBatches: 1, start: new Date(1700000000000) } } } }, over || {});
  return { ok: 1, date: new Date(at * 1000), members: [{ _id: 1, name: 'n:27017', self: true, state: 5, stateStr: 'STARTUP2', syncSourceHost: 'p:27017' }], initialSyncStatus: is };
}
function isRun(o) { return capOut(function () { mt.initialSync(Object.assign({ showCmd: false, width: 300 }, o)); }); }
var isGB = 1073741824, isDisk = function (usedGB, totalGB) { return { ok: 1, fsUsedSize: usedGB * isGB, fsTotalSize: (totalGB || 1000) * isGB }; };
var isBuf = function (n, mb) { return { ok: 1, count: n, size: mb * 1048576, storageSize: mb * 262144 }; };
run('mt.initialSync disk risk', function () {
  // 10 秒：磁盘 900 GB → 901 GB（每秒约 100 MB），剩 99 GB 约 16 分钟，服务端估计还要 30 分钟
  var out = isRun({ interval: 10, _is: [isSt(1700000100, { copied: 10 }), isSt(1700000110, { copied: 11, rem: 1800000 })], _disk: [isDisk(900), isDisk(901)], _buf: [isBuf(10, 100), isBuf(20, 200)] });
  print(rsHas(out, ['disk: 已用 900.0 GB / 1000.0 GB（90.0%），local 所在的文件系统', 'diskGrowth/s: 102.4 MB', 'bufferGrowth/s: 10.0 MB', 'copied/s: 102.4 MB', 'diskRunway: ~16m',
    'progress: progressing', 'oplogBuffer: 10 ops, 100.0 MB（磁盘上 25.0 MB）', '注意：这个文件系统已经用了 90.0%（工具阈值 90%）',
    '注意：按这段时间的增长速度，磁盘大约 16m', '比服务端估计的同步完成时间（30m 0s）早', '注意：diskGrowth 是整个文件系统的增长']));
  var none = isRun({ _is: [isSt(1700000100, { copied: 10 })], _disk: [isDisk(500)], _buf: [isBuf(1, 1)] });   // 默认不采样
  print(/disk: 已用 500\.0 GB/.test(none) && !/diskGrowth|progress:/.test(none) ? 'no sampling by default' : none);
}, ['ok', 'no sampling by default']);
run('mt.initialSync progress', function () {
  var still = isRun({ interval: 10, _is: [isSt(1700000100, { copied: 10 }), isSt(1700000110, { copied: 10 })], _disk: [isDisk(100), isDisk(100)], _buf: [isBuf(5, 1), isBuf(5, 1)] });
  print(rsHas(still, ['progress: NO_PROGRESS_OBSERVED', '注意：NO_PROGRESS_OBSERVED：这 10 秒里没看到进展']));
  var phase = isRun({ interval: 10, _is: [isSt(1700000100, { copied: 10 }), isSt(1700000110, { copied: 10 }, { initialSyncOplogEnd: Timestamp(1700000105, 1) })], _disk: [isDisk(100), isDisk(100)] });
  print(rsHas(phase, ['progress: PHASE_CHANGED', '注意：采样期间换了阶段']) + (/NO_PROGRESS/.test(phase) ? ' but judged' : ''));
  var retry = isRun({ interval: 10, _is: [isSt(1700000100, { copied: 10 }), isSt(1700000110, { copied: 1 }, { failedInitialSyncAttempts: 1 })], _disk: [isDisk(100), isDisk(100)] });
  print(rsHas(retry, ['注意：采样期间初始同步重新开始了']) + (/copied\/s|progress:/.test(retry) ? ' but rates' : ''));
  var fs = isRun({ interval: 10, _is: [isSt(1700000100, { copied: 10 }), isSt(1700000110, { copied: 11 })], _disk: [isDisk(100, 1000), isDisk(101, 2000)] });
  print(rsHas(fs, ['注意：采样期间文件系统的总大小变了']) + (/diskGrowth/.test(fs) ? ' but growth' : ''));
}, ['ok', 'ok', 'ok', 'ok']);
// 4.0：没有字节数和服务端的完成时间，按文档数算速度；磁盘不到 1 小时就提示（工具阈值）
run('mt.initialSync 4.0 style', function () {
  var old = function (at, docs) { var x = isSt(at, { copied: 0, docs: docs }); ['approxTotalDataSize', 'approxTotalBytesCopied', 'remainingInitialSyncEstimatedMillis'].forEach(function (k) { delete x.initialSyncStatus[k]; }); return x; };
  var out = isRun({ interval: 10, _is: [old(1700000100, 100), old(1700000110, 300)], _disk: [isDisk(990), isDisk(991)] });
  print(rsHas(out, ['copiedDocs/s: 20', 'diskRunway: ~1m', '注意：按这段时间的增长速度，磁盘大约 1m']) + (/比服务端估计/.test(out) ? ' but eta' : ''));
}, ['ok']);
// dbStats 没有权限：不显示磁盘，其他照常；开了 directoryPerDB 时说明磁盘只是 local 所在的文件系统
run('mt.initialSync disk degrade', function () {
  var no = isRun({ interval: 10, _is: [isSt(1700000100, { copied: 10 }), isSt(1700000110, { copied: 11 })], _disk: [{ ok: 0, codeName: 'Unauthorized' }, null] });
  print(!/disk|diskGrowth/.test(no) && /copied\/s: 102\.4 MB/.test(no) ? 'no disk, rest ok' : no);
  var dirs = isRun({ _is: [isSt(1700000100, { copied: 10 })], _disk: [isDisk(100)], _cmdline: { ok: 1, parsed: { storage: { directoryPerDB: true } } } });
  print(dirs.indexOf('注意：开了 directoryPerDB 或 directoryForIndexes') >= 0 ? 'dirs note' : dirs);
}, ['no disk, rest ok', 'dirs note']);
// mt.ttl interval：只多取一次 metrics.ttl；_ttl 给两次，_ttlParams 给 getParameter，_rows 给 TTL 索引的行（不遍历集合）
run('mt.ttl interval', function () {
  var tl = function (t2, x) { return capOut(function () { mt.ttl(Object.assign({ showCmd: false, interval: 60, _ttlParams: { ok: 1, ttlMonitorEnabled: true, ttlMonitorSleepSecs: 60 },
    _ttl: [{ passes: NumberLong('10'), deletedDocuments: NumberLong('1000') }, t2], _rows: [] }, x || {})); }); };
  var out = tl({ passes: NumberLong('11'), deletedDocuments: NumberLong('1600') });
  print(/\n *deleted\/s: 10\n/.test(out) && /\n *passes\+: 1\n/.test(out) && !/没观察到 TTL 删除|interval（/.test(out) ? 'rate' : out);
  var zero = tl({ passes: NumberLong('10'), deletedDocuments: NumberLong('1000') });
  print(/\n *deleted\/s: 0\n/.test(zero) && zero.indexOf('注意：这 60 秒里没观察到 TTL 删除：不代表没有过期的数据，也不代表 TTL 线程卡住了') >= 0 ? 'zero, with caveat' : zero);
  var reset = tl({ passes: NumberLong('1'), deletedDocuments: NumberLong('5') });
  print(!/deleted\/s/.test(reset) && reset.indexOf('注意：采样期间 TTL 的计数变小了') >= 0 ? 'reset' : reset);
  var short = tl({ passes: NumberLong('10'), deletedDocuments: NumberLong('1001'), subPasses: NumberLong('3') }, { interval: 10 });
  print(short.indexOf('注意：interval（10 秒）比 ttlMonitorSleepSecs（60 秒）短') >= 0 && /\n *deleted\/s: 0\.1\n/.test(short) ? 'short interval note' : short);
}, ['rate', 'zero, with caveat', 'reset', 'short interval note']);
// mt.pool interval：_cps 给两次 connPoolStats（隔 10 秒）。acquired / slowWaits 来自同一个取连接等待直方图，slowWait% 用增量算
function cpsHost(created, buckets, extra) {
  var h = { '[0ms, 50ms)': { count: NumberLong(String(buckets[0])) }, '[50ms, 100ms)': { count: NumberLong(String(buckets[1])) }, '[100ms, 150ms)': { count: NumberLong(String(buckets[2])) },
    '[1000ms, inf)': { count: NumberLong(String(buckets[3])) }, totalCount: NumberLong(String(buckets[0] + buckets[1] + buckets[2] + buckets[3])) };
  return Object.assign({ inUse: 2, available: 3, leased: 0, created: NumberLong(String(created)), refreshing: 0, refreshed: NumberLong('0'), wasNeverUsed: NumberLong('1'), acquisitionWaitTimes: h }, extra || {});
}
function cps(hosts) {
  var tot = { created: 0, b: [0, 0, 0, 0] }, hs = {};
  Object.keys(hosts).forEach(function (k) { hs[k] = cpsHost(hosts[k][0], hosts[k][1]); tot.created += hosts[k][0]; hosts[k][1].forEach(function (n, i) { tot.b[i] += n; }); });
  var all = cpsHost(tot.created, tot.b);
  return { totalInUse: 4, totalAvailable: 6, totalLeased: 0, totalCreated: NumberLong(String(tot.created)), totalRefreshing: 0, totalRefreshed: NumberLong('0'), totalWasNeverUsed: NumberLong('2'),
    acquisitionWaitTimes: all.acquisitionWaitTimes, hosts: hs, pools: {}, replicaSets: {}, ok: 1 };
}
run('mt.pool interval', function () {
  var pl = function (a1, a2) { return capOut(function () { mt.pool({ interval: 10, showCmd: false, width: 300, _cps: [a1, a2] }); }); };
  var row = function (out, h) { return (out.split('\n').filter(function (l) { return l.indexOf('| ' + h + ' ') === 0; })[0] || 'no row ' + h).replace(/ +/g, ' '); };
  // a：10 秒里借出 100 次，其中 10 次 ≥ 100 ms；b：没有借出（slowWait% 写 —）；c 采样期间消失，d 新出现；e 计数变小（重建）
  var out = pl(cps({ 'a:27017': [10, [100, 50, 5, 0]], 'b:27017': [3, [20, 0, 0, 0]], 'c:27017': [1, [1, 0, 0, 0]], 'e:27017': [50, [500, 0, 0, 0]] }),
    cps({ 'a:27017': [30, [180, 60, 13, 2]], 'b:27017': [3, [20, 0, 0, 0]], 'd:27017': [2, [5, 0, 0, 0]], 'e:27017': [1, [3, 0, 0, 0]] }));
  print(/\| 2 \| 0 \| 10 \| 1 \| 10\.0% \| 0 \|/.test(row(out, 'a:27017')) ? 'a rates' : row(out, 'a:27017'));
  print(/\| 0 \| 0 \| 0 \| 0 \| — \|/.test(row(out, 'b:27017')) ? 'b no checkouts' : row(out, 'b:27017'));
  print(/— \| — \|/.test(row(out, 'c:27017')) && /— \| — \|/.test(row(out, 'd:27017')) && /— \| — \|/.test(row(out, 'e:27017')) ? 'changed and reset' : out);
  print(out.indexOf('注意：这 10 秒里取连接等了 100 ms 以上有 10 次，占取连接次数的 ') >= 0 && out.indexOf('（a:27017）') >= 0 &&
    /\n *acquired\/s: 10\n/.test(out) && /\n *slowWait%: 10\.0%\n/.test(out) && out.indexOf('注意：采样期间新出现或消失的连接池：d:27017、c:27017') >= 0 && out.indexOf('注意：采样期间计数变小（连接池重建或节点重启）：e:27017') >= 0 ? 'notes' : out);
  print(!/\| created \||\| slowWaits \|/.test(out) && /\| created\/s \|/.test(out) ? 'rates replace totals' : out);
  // 4.0：没有直方图，只有 created/s
  var old = function (c) { var x = cps({ 'a:27017': [c, [0, 0, 0, 0]] }); delete x.acquisitionWaitTimes; delete x.hosts['a:27017'].acquisitionWaitTimes; delete x.hosts['a:27017'].refreshed; delete x.totalRefreshed; return x; };
  var o40 = pl(old(5), old(25));
  print(/\| created\/s \|/.test(o40) && !/acquired\/s|slowWait%/.test(o40) && /\| 2 \|$/.test(row(o40, 'a:27017').replace(/\| *$/, '|').trim()) || /\| 2 \|/.test(row(o40, 'a:27017')) ? 'old version' : o40);
}, ['a rates', 'b no checkouts', 'changed and reset', 'notes', 'rates replace totals', 'old version']);
run('mt.dbs', function () { mt.dbs(); }, ['| name ', '| disk ', '| mtest ', '合计 ']);
run('mt.colls', function () { mt.colls('mtest'); }, ['| orders | ', '| name   | count | avgDoc | logical | disk ']);
// avgDoc = 逻辑大小 / 条数，和 $collStats 的 avgObjSize 一致
run('mt.colls avgDoc', function () {
  var st = tdb.orders.aggregate([{ $collStats: { storageStats: {} } }]).toArray()[0].storageStats;
  var out = capOut(function () { mt.colls('mtest', { cols: 'name,avgDoc', showCmd: false, table: true }); });
  var want = st.size / st.count < 1024 ? Math.round(st.size / st.count) + ' B' : (st.size / st.count / 1024).toFixed(1) + ' KB';
  print(new RegExp('\\| orders\\s+\\|\\s+' + want.replace('.', '\\.') + ' \\|').test(out) ? 'avgDoc right' : want + '\n' + out);
}, ['avgDoc right']);
run('mt.colls db handle', function () { mt.colls(tdb, { cols: 'name,count', showCmd: false }); }, ['| orders |     3 |']);
run('mt.idx', function () { mt.idx('orders'.length ? 'mtest.orders' : ''); }, ['| _id_ ', '{_id: 1}', '| disk ', '| orderNo_1 ', 'unique']);
run('mt.idx coll object', function () { mt.idx(c, 'name,key,options'); }, ['| customer.name_1_createdAt_-1 | {customer.name: 1, createdAt: -1} |']);
run('mt.idx missing', function () { mt.idx('nope_no_such'); }, ['mongotab: 集合 test.nope_no_such 不存在']);
// 数据文件：mt.idx() 的一节和 $collStats 的 uri 对得上；mt.colls({file}) 反过来找。6.0 起走 $listCatalog，之前逐个集合查
var ordFiles = (function () {
  var st = c.aggregate([{ $collStats: { storageStats: {} } }]).toArray()[0].storageStats, f = function (u) { return u.replace(/^statistics:table:/, '') + '.wt'; };
  return { coll: f(st.wiredTiger.uri), id: f(st.indexDetails._id_.uri), no: f(st.indexDetails.orderNo_1.uri) };
})();
var CAT60 = VER[0] >= 6;
run('mt.idx data files', function () {
  var out = capOut(function () { mt.idx(c, { showCmd: false }); });
  print(out.indexOf('── 数据文件（dbPath 下，是这个节点上的：同一个集合在别的成员上文件名不一样） ──') >= 0 ? 'title' : out);
  print(new RegExp('\\| collection \\|\\s+\\| ' + ordFiles.coll.replace(/[.-]/g, '\\$&') + ' +\\|').test(out) ? 'collection file' : ordFiles.coll + '\n' + out);
  print(new RegExp('\\| index +\\| orderNo_1 +\\| ' + ordFiles.no.replace(/[.-]/g, '\\$&') + ' +\\|').test(out) ? 'index file' : out);
  // 选列只管上面的索引表
  var o2 = capOut(function () { mt.idx(c, 'name,key'); });
  print(/\| name +\| key +\|\n/.test(o2) && o2.indexOf(ordFiles.no) > 0 ? 'cols only first table' : o2);
}, ['title', 'collection file', 'index file', 'cols only first table']);
run('mt.colls file', function () {
  // 贴进来的 ls -l 片段：大小、日期跳过；完整路径、在目录里的 ls 都认；内部文件直接说明
  var paste = '-rw------- 1 mongodb mongodb 36864 Dec  6 10:00 ' + ordFiles.coll + '\n/data/db/' + ordFiles.id + ', ' + ordFiles.no.replace(/\.wt$/, '') + ' WiredTiger.wt WiredTigerLog.0000000001 collection-99999-1.wt';
  var out = capOut(function () { mt.colls({ file: paste }); });
  print(out.indexOf(CAT60 ? "-- db.getSiblingDB('admin').aggregate([{$listCatalog: {}}, {$match: ident / idxIdent}])" : '-- every db: each collection aggregate([{$collStats: {storageStats: {}}}])') >= 0 ? 'path' : out);
  print(new RegExp('\\| ' + ordFiles.coll.replace(/[.-]/g, '\\$&') + ' +\\| mtest\\.orders +\\| collection +\\|').test(out) ? 'collection' : out);
  print(new RegExp('\\| /data/db/' + ordFiles.id.replace(/[.-]/g, '\\$&') + ' +\\| mtest\\.orders +\\| index +\\| _id_ ').test(out) ? 'full path' : out);
  print(/\| orderNo_1 +\|/.test(out) ? 'no .wt' : out);
  print(/\| WiredTiger\.wt +\| +\| internal +\| +\| WiredTiger 的元数据/.test(out) && /\| WiredTigerLog\.0000000001 +\| +\| internal +\| +\| 日志（journal）文件/.test(out) ? 'internal' : out);
  print(/\| collection-99999-1\.wt +\| +\| +\| +\| 没找到 +\|/.test(out) && /注意：没找到的 1 个可能是：别的节点上的文件/.test(out) && /刚删掉的集合/.test(out) ? 'missing' : out);
  print(/注意：跳过了 \d+ 个不像数据文件名的：-rw------- 1 mongodb mongodb 36864 …/.test(out) ? 'skipped' : out);
}, ['path', 'collection', 'full path', 'no .wt', 'internal', 'missing', 'skipped']);
// 只给一个库：别的库里的文件找不到；只有内部文件时不发命令
run('mt.colls file in db', function () {
  var out = capOut(function () { mt.colls('admin', { file: ordFiles.coll, showCmd: false }); });
  print(/\| 没找到 +\|/.test(out) ? 'other db' : out);
  var o2 = capOut(function () { mt.colls({ file: ['sizeStorer.wt', '_mdb_catalog.wt', 'internal-41-123.wt'] }); });
  print(!/^-- /m.test(o2) && /各集合的文档数和数据量/.test(o2) && /MongoDB 目录/.test(o2) && /内部临时表/.test(o2) ? 'no command' : o2);
}, ['other db', 'no command']);
// 逐个集合查（6.0 之前）：maxColls 到了就停，写明；只查一个库
run('mt.colls file limits', function () {
  if (CAT60) { print('cut'); print('one db'); return; }
  var out = capOut(function () { mt.colls({ file: 'collection-99999-1.wt', maxColls: 1, showCmd: false }); });
  print(/只查了前 1\//.test(out) && /没查完所有集合/.test(out) ? 'cut' : out);
  var o2 = capOut(function () { mt.colls('mtest', { file: ordFiles.coll }); });
  print(/^-- db\.getSiblingDB\('mtest'\): each collection/m.test(o2) && !/只查了前/.test(o2) && /\| mtest\.orders +\|/.test(o2) ? 'one db' : o2);
}, ['cut', 'one db']);
run('mt.colls file bad', function () { mt.colls({ file: '' }); }, ["mongotab: mt.colls({file}) 需要文件名，例如 mt.colls({file: 'collection-7-3934045586231029179.wt'})；也可以是数组，或直接贴 ls 的输出"]);
run('mt.colls file en', function () {
  mt.config({ lang: 'en' });
  try { mt.colls({ file: 'collection-99999-1.wt', showCmd: false }); } finally { mt.config({ lang: 'zh' }); }
}, ['| not found |', 'Note: 1 not found. They may be: files of another node', 'collections dropped recently (the file stays on disk until ']);
run('mt.conns', function () { mt.conns(); }, ['current: ', '| client ', '| conns |', 'limit: ', '（没设 maxIncomingConnections，由打开文件数上限决定）\n', 'used%: ',
  '-- db.serverStatus().connections; getCmdLineOpts: net; hostInfo: maxOpenFiles; ', '注意：没设 maxIncomingConnections 时，上限由 mongod 进程的打开文件数上限（ulimit -n）决定']);
// mt.conns 分组：真实的（这个 shell 自己的连接有 appName 和 clientMetadata）；读 / 写 / 长操作的分法用 _ops 直接给 $currentOp 的结果
run('mt.conns groupBy', function () {
  var app = capOut(function () { mt.conns({ groupBy: 'app', showCmd: false, table: true }); });
  print(/\| app +\| conns \| active \| reads \| writes \| long \| clients \| drivers +\|/.test(app) && /\| +[1-9]\d* \| +\d+ \| +\d+ \| +\d+ \| +\d+ \| +[1-9]\d* \| \S/.test(app) ? 'ok app' : app);
  var drv = capOut(function () { mt.conns({ groupBy: 'driver', showCmd: false, table: true }); });
  print(/\| driver +\| conns \| active \| reads \| writes \| long \| apps +\|/.test(drv) && /注意：active \/ reads \/ writes \/ long 只数这一刻正在执行的操作/.test(drv) ? 'ok driver' : drv);
  var bad = capOut(function () { try { mt.conns({ groupBy: 'ip' }); } catch (e) { print(e.message); } });
  print(bad.indexOf("groupBy 可以是 'client'（默认，按客户端 IP）、'app'（appName）、'driver'（驱动名和版本），不是 ip") >= 0 ? 'ok bad groupBy' : bad);
}, ['ok app', 'ok driver', 'ok bad groupBy']);
run('mt.conns injected', function () {
  var md = function (app, drv, ver) { var x = { driver: { name: drv, version: ver } }; if (app) x.application = { name: app }; return x; };
  var op = function (id, cl, app, extra) { return Object.assign({ connectionId: id, client: cl, appName: app, clientMetadata: md(app, app === 'old' ? 'MongoDB Internal Client' : 'nodejs', app === 'old' ? '4.4.30' : '6.12.0'), active: false }, extra || {}); };
  var ops = [
    op(1, '10.0.0.1:5001', 'api', { active: true, op: 'query', secs_running: 1, command: { find: 'o', filter: {} } }),
    op(2, '10.0.0.1:5002', 'api', { active: true, op: 'insert', secs_running: 0, command: { insert: 'o' } }),
    op(3, '10.0.0.2:5003', 'api', { active: true, op: 'command', secs_running: 30, command: { findAndModify: 'o', query: {} } }),
    op(3, '10.0.0.2:5003', 'api', { active: false }),                                                                          // 同一个连接的第二条（事务）
    op(4, '10.0.0.2:5004', 'api', { active: true, op: 'command', secs_running: 9, command: { hello: 1, maxAwaitTimeMS: 10000 } }),   // 心跳长轮询
    op(5, '10.0.0.3:5005', 'report', { active: true, op: 'command', secs_running: 12, command: { aggregate: 'o', pipeline: [{ $match: {} }, { $out: 'x' }] } }),
    op(6, '10.0.0.3:5006', 'report', { active: true, op: 'getmore', secs_running: 2, command: { getMore: 1, collection: 'o' } }),
    op(7, '10.0.0.3:5007', 'report', { active: true, op: 'command', secs_running: 11, command: { aggregate: 'o', pipeline: [{ $group: { _id: 1 } }] } }),
    op(8, '10.0.0.4:5008', 'old', { active: true, op: 'command', secs_running: 40, command: { createIndexes: 'o' } }),
    op(9, '10.0.0.4:5009', 'old', { active: true, op: 'command', command: { aggregate: 1, pipeline: [{ $currentOp: {} }] } }),            // 别的监控工具的 $currentOp
    { connectionId: 10, client: '10.0.0.5:5010', active: false },                                                                // 没有 appName、没有 clientMetadata
    { desc: 'ReplWriterWorker', active: true, op: 'none' }                                                                       // 内部线程
  ];
  var cn = function (o) { return capOut(function () { mt.conns(Object.assign({ showCmd: false, table: true, _ops: ops, _conns: { current: 10, available: 90, totalCreated: 50 } }, o)); }); };
  var c = cn({});
  print(/(^|\n) *current: 10\n *available: 90\n *totalCreated: 50\n/.test(c) ? 'ok head' : c);
  print(/\| 10\.0\.0\.1 \| +2 \| +2 \| +1 \| +1 \| +0 \| api +\|/.test(c) && /\| 10\.0\.0\.2 \| +2 \| +1 \| +0 \| +1 \| +1 \| api +\|/.test(c) &&
    /\| 10\.0\.0\.3 \| +3 \| +3 \| +2 \| +1 \| +2 \| report +\|/.test(c) && /\| 10\.0\.0\.4 \| +2 \| +1 \| +0 \| +0 \| +1 \| old +\|/.test(c) && /\| 10\.0\.0\.5 \| +1 \| +0 \| +0 \| +0 \| +0 \| +\|/.test(c) &&
    !/ReplWriterWorker/.test(c) && /5 rows in set/.test(c) ? 'ok client' : c);
  var a = cn({ groupBy: 'app' });
  print(/\| api +\| +4 \| +3 \| +1 \| +2 \| +1 \| +2 \| nodejs 6\.12\.0 +\|/.test(a) && /\| report +\| +3 \| +3 \| +2 \| +1 \| +2 \| +1 \| nodejs 6\.12\.0 +\|/.test(a) &&
    /\| old +\| +2 \| +1 \| +0 \| +0 \| +1 \| +1 \| MongoDB Internal Client 4\.4\.30 \|/.test(a) && /\| （没有 appName） \| +1 \| +0 \|/.test(a) ? 'ok app' : a);
  var d = cn({ groupBy: 'driver', longSecs: 10 });
  print(/\| nodejs 6\.12\.0 +\| +7 \| +6 \| +3 \| +3 \| +3 \| api, report \|/.test(d) && /\| MongoDB Internal Client 4\.4\.30 \| +2 \| +1 \| +0 \| +0 \| +1 \| old +\|/.test(d) &&
    /\| （没有 clientMetadata） +\| +1 \|/.test(d) ? 'ok driver' : d);
  var l = cn({ groupBy: 'app', longSecs: 1 });
  print(/\| api +\| +4 \| +3 \| +1 \| +2 \| +2 \|/.test(l) && /long 是已经运行 1 秒以上的（longSecs）/.test(l) ? 'ok longSecs' : l);
}, ['ok head', 'ok client', 'ok app', 'ok driver', 'ok longSecs']);
// mongos：4.0 起用 localOps，表头有 scope；3.6 不执行 $currentOp，只有表头和说明（_mongos 注入 mongos 的版本）
run('mt.conns mongos injected', function () {
  var cn = function (o) { return capOut(function () { mt.conns(Object.assign({ table: true, _conns: { current: 3, available: 97 } }, o)); }); };
  var c = cn({ _mongos: '4.0.28', _ops: [{ client: '10.0.0.5:5000', connectionId: 1, appName: 'order-api' }] });
  print(/^-- db\.serverStatus\(\)\.connections; .*\$currentOp: \{allUsers: true, idleConnections: true, localOps: true\}/.test(c) && /\n *scope: 这个 mongos 的入站连接（\$currentOp 加 localOps）\n/.test(c) && /\| 10\.0\.0\.5 +\| +1 \|/.test(c) ? 'ok 4.0' : c);
  c = cn({ _mongos: '3.6.23', _ops: [{ client: '10.0.0.5:5000', connectionId: 1 }] });
  print(!/\$currentOp/.test(c.split('\n')[0]) && /注意：3\.6 的 mongos 不支持 \$currentOp 的 localOps/.test(c) && !/\| client /.test(c) && /\n *scope: /.test(c) ? 'ok 3.6' : c);
  c = cn({ _ops: [] });
  print(!/scope:|localOps/.test(c) ? 'ok mongod unchanged' : c);
}, ['ok 4.0', 'ok 3.6', 'ok mongod unchanged']);
// 枚举前的保护：enumLimit（{all: true} 绕过）、压力保护（{all: true} 不绕过，ignorePressure 绕过）；取结果只拿到一部分时写明
run('mt.conns guards injected', function () {
  var ops = [{ client: '10.0.0.5:5000', connectionId: 1, appName: 'order-api' }];
  var cn = function (cur, o) { return capOut(function () { mt.conns(Object.assign({ table: true, showCmd: false, _ops: ops, _conns: { current: cur, available: 100000 - cur } }, o)); }); };
  var listed = function (c) { return /\| 10\.0\.0\.5 +\| +1 \|/.test(c); };
  print(listed(cn(9999)) && !listed(cn(10000)) && !listed(cn(12000)) && listed(cn(12000, { all: true })) ? 'ok threshold' : cn(10000));
  print(/注意：当前连接数 12000 ≥ 10000（enumLimit），没有枚举连接，所以没有列出客户端分布/.test(cn(12000)) && /(^|\n) *current: 12000\n/.test(cn(12000)) ? 'ok skip note, header kept' : cn(12000));
  print(!listed(cn(6000, { enumLimit: 5000 })) && /≥ 5000（enumLimit）/.test(cn(6000, { enumLimit: 5000 })) && listed(cn(6000, { enumLimit: 7000 })) ? 'ok enumLimit option' : cn(6000, { enumLimit: 5000 }));
  mt.config({ enumLimit: 5000 });
  try { print(!listed(cn(6000)) && listed(cn(6000, { enumLimit: 7000 })) ? 'ok enumLimit config' : cn(6000)); } finally { mt.config({ enumLimit: 10000 }); }
  // mt.conns() 包了一层：友好的错误打印出来，不抛出；mt.config() 直接抛出
  var badOut = function (v) { return capOut(function () { mt.conns({ enumLimit: v, _ops: ops, _conns: { current: 1, available: 9 } }); }); };
  var bad = [0, -1, 1.5, '10'].filter(function (v) { var c2 = badOut(v); return !/mongotab: enumLimit 必须是正整数/.test(c2) || listed(c2); });
  var badCfg = ''; try { mt.config({ enumLimit: 0 }); } catch (x) { badCfg = x.message; }
  print(!bad.length && /enumLimit 必须是正整数（默认 10000），不是 0；要不受这个限制，用 \{all: true\}/.test(badCfg) && /不是 '10'/.test(badOut('10')) && /不是 1\.5/.test(badOut(1.5)) ? 'ok enumLimit invalid' : 'bad: ' + JSON.stringify(bad) + ' ' + badCfg + '\n' + badOut('10'));
  // 压力保护：maxIncomingConnections 6000、current 5950，没到 enumLimit 但连接数用掉了 99.2%
  var hi = { current: 5950, available: 50 }, pg = function (o) { return capOut(function () { mt.conns(Object.assign({ table: true, showCmd: false, _ops: ops, _conns: hi, _pressure: { connections: hi } }, o)); }); };
  var c = pg();
  print(!listed(c) && /\npressureGuard: conns 5950 \/ 6000 \(99\.2%\)（CRIT ≥ 95%）\n/.test(c) && /\n +executed: 只显示表头，不枚举连接\n/.test(c) && /(^|\n) *current: 5950\n/.test(c) ? 'ok pressure' : c);
  print(!listed(pg({ all: true })) && listed(pg({ ignorePressure: true })) ? 'ok all does not skip pressure' : pg({ all: true }));
  // 只拿到一部分
  c = capOut(function () { mt.conns({ table: true, showCmd: false, _ops: ops, _conns: { current: 3, available: 97 }, _partial: { why: 'budget', ms: 5, n: 1 } }); });
  print(listed(c) && /注意：取 \$currentOp 的结果用完了 budgetMs（5 ms），只统计了前 1 条记录；游标已经关掉/.test(c) ? 'ok partial budget' : c);
  c = capOut(function () { mt.conns({ table: true, showCmd: false, _ops: ops, _conns: { current: 3, available: 97 }, _partial: { why: 'getMore', err: 'CursorNotFound', n: 1 } }); });
  print(/注意：取 \$currentOp 的后续结果失败（CursorNotFound），只统计了前 1 条记录/.test(c) ? 'ok partial getMore' : c);
}, ['ok threshold', 'ok skip note, header kept', 'ok enumLimit option', 'ok enumLimit config', 'ok enumLimit invalid', 'ok pressure', 'ok all does not skip pressure', 'ok partial budget', 'ok partial getMore']);
// 真实的：压力保护用表头取到的 serverStatus；budgetMs 用完时关掉游标（一批一条，测试用的时钟每次加 10 ms）
run('mt.conns guards', function () {
  var c = capOut(function () { mt.conns({ thresholds: { conns: [0, 0] }, showCmd: false }); });
  print(/\npressureGuard: conns \d+ \/ \d+ /.test(c) && /executed: 只显示表头，不枚举连接/.test(c) && !/\| client /.test(c) ? 'ok pressure' : c);
  c = capOut(function () { mt.conns({ thresholds: { conns: [0, 0] }, ignorePressure: true, showCmd: false }); });
  print(/\| client /.test(c) ? 'ok ignorePressure' : c);
  // 3.6 不认识 $currentOp 的 idleSessions，走的是 currentOp 命令，没有游标：预算和游标清理不适用
  if (Number(db.version().split('.')[0]) < 4) { print('ok budget'); print('ok cursor closed'); return; }
  var keep = new Mongo(db.getMongo().host || /^mongodb:\/\/([^/?]+)/.exec(db.getMongo().getURI())[1]);
  keep.getDB('admin').runCommand({ ping: 1 });
  var open0 = db.serverStatus().metrics.cursor.open.total, t = 0;
  c = capOut(function () { mt.conns({ showCmd: false, _curBatch: 1, budgetMs: 5, _now: function () { t += 10; return t; } }); });
  var open1 = db.serverStatus().metrics.cursor.open.total;
  print(/注意：取 \$currentOp 的结果用完了 budgetMs（5 ms），只统计了前 1 条记录；游标已经关掉/.test(c) ? 'ok budget' : c);
  print(String(open1) === String(open0) ? 'ok cursor closed' : 'open before ' + open0 + ', after ' + open1);
}, ['ok pressure', 'ok ignorePressure', 'ok budget', 'ok cursor closed']);
// 连接上限：current + available；来源、打开文件数、被拒的连接、override、建连接限速，都用注入的结果
run('mt.conns limits injected', function () {
  var cn = function (o) { return capOut(function () { mt.conns(Object.assign({ showCmd: false, table: true, _ops: [] }, o)); }); };
  var c = cn({ _conns: { current: 85, available: 15, totalCreated: 900, rejected: 3 }, _cmdline: { net: { maxIncomingConnections: 100 } } });
  print(/\n *limit: 100（maxIncomingConnections）\n *used%: 85\n *rejected: 3\n/.test(c) && !/maxOpenFiles|没设 maxIncomingConnections/.test(c) &&
    /注意：连接数用了 85\.0%（≥ 80%）：到上限后新连接会被拒绝/.test(c) && /注意：启动以来有 3 个连接因为到了上限被拒绝/.test(c) ? 'ok set, high, rejected' : c);
  c = cn({ _conns: { current: 85, available: 15 }, _cmdline: { net: { maxIncomingConnections: 100 } }, thresholds: { conns: [90, 95] } });
  print(!/连接数用了/.test(c) && !/rejected/.test(c) ? 'ok thresholds, no rejected field' : c);
  c = cn({ _conns: { current: 4, available: 16380 }, _cmdline: { net: { maxIncomingConnections: 1000000, maxIncomingConnectionsOverride: ['10.0.0.0/8', '127.0.0.1/32'], reservedAdminThreads: 2 } }, _hostInfo: { extra: { maxOpenFiles: 20480 } } });
  print(/\n *limit: 16384（maxIncomingConnections 设的是 1000000，被打开文件数上限压住了）\n *used%: 0\n *maxOpenFiles: 20480\n *maxIncomingConnectionsOverride: 10\.0\.0\.0\/8, 127\.0\.0\.1\/32\n *reservedAdminThreads: 2\n/.test(c) &&
    /注意：没设 maxIncomingConnections 时/.test(c) ? 'ok capped, override' : c);
  c = cn({ _conns: { current: 4, available: 196 } });
  print(/\n *limit: 200（没设 maxIncomingConnections，由打开文件数上限决定）\n *used%: 2\n/.test(c) && !/maxOpenFiles/.test(c) ? 'ok not set, no hostInfo' : c);
  // 建连接限速：serverStatus 里有它的计数才读参数，打开了才显示
  var rl = { current: 4, available: 196, queuedForEstablishment: 2, establishmentRateLimit: { rejected: 7, exempted: 0 } };
  c = cn({ _conns: rl, _params: { ingressConnectionEstablishmentRateLimiterEnabled: true, ingressConnectionEstablishmentRatePerSec: 20, ingressConnectionEstablishmentBurstCapacitySecs: 1.7976931348623157e308, ingressConnectionEstablishmentMaxQueueDepth: 100 } });
  print(/\n *ingressRateLimit: 每秒 20 个，突发 不限，排队上限 100\n *queuedForEstablishment: 2\n *rateLimitRejected: 7\n/.test(c) ? 'ok rate limiter' : c);
  c = cn({ _conns: rl, _params: { ingressConnectionEstablishmentRateLimiterEnabled: false, ingressConnectionEstablishmentRatePerSec: 2147483647 } });
  print(!/ingressRateLimit|queuedForEstablishment/.test(c) ? 'ok limiter off' : c);
}, ['ok set, high, rejected', 'ok thresholds, no rejected field', 'ok capped, override', 'ok not set, no hostInfo', 'ok rate limiter', 'ok limiter off']);
run('mt.oplog', function () { mt.oplog(); }, ['-- rs.printReplicationInfo(); rs.status(); db.serverStatus()', 'maxLogical: ', 'usedLogical: ', 'fill: ', 'disk: ', 'firstEvent: ', 'window: ',
  'oplog 还没写满（用了 ', '不到 1 小时，估不出写满后能覆盖多久', '── oplog 截断 ──', 'commitPoint: ', 'majorityReadConcern: 开', 'truncations: ', ' 次，共 ', 'fs: 已用 ', 'startup.oplogSizeMB: ']
  .concat(VER[0] >= 4 ? ['stableCheckpoint: '] : []));
// 官方版本上 otherParams 为空：名字带 oplog 的参数都在 OPLOG_PARAMS 里（新版本加了参数时这里会失败，补进名单）；
// 也没有改过默认值的截断参数（params），所以不提示
run('mt.oplog: official build', function () {
  var out = capOut(function () { mt.oplog({ showCmd: false }); });
  print(!/otherParams|params\.|注意：/.test(out) ? 'ok official' : out);
}, ['ok official']);
// 截断部分的判断，注入各命令的结果。t0 = 2026-12-05 07:15:15 UTC；cs 是 local.oplog.rs 的 collStats
var otT0 = 1796454915, otGB = 1073741824;
function otSim(x) {
  var base = {
    ver: '4.0.13', first: Timestamp(otT0 - 170 * 86400, 1), last: Timestamp(otT0, 1),
    cs: { size: 537.6 * otGB, maxSize: 147000 * 1048576, storageSize: 177.1 * otGB },
    status: { ok: 1, optimes: { lastCommittedOpTime: { ts: Timestamp(otT0, 1), t: 1 } }, lastStableCheckpointTimestamp: Timestamp(otT0 - 40, 1) },
    ss: { ok: 1, uptime: 109440, storageEngine: { supportsCommittedReads: true }, oplogTruncation: { truncateCount: 12, totalTimeTruncatingMicros: 3200000 } },
    dbStats: { ok: 1, fsUsedSize: 210 * otGB, fsTotalSize: 500 * otGB },
    cmdline: { ok: 1, parsed: { replication: { oplogSizeMB: 147000 } } },
    params: { ok: 1, bgSyncOplogFetcherBatchSize: 13981010, minOplogTruncationPoints: 10 }
  };
  return capOut(function () { mt.oplog({ showCmd: false, _trunc: Object.assign(base, x || {}) }); });
}
function otHas(out, list, not) {
  var miss = list.filter(function (x) { return out.indexOf(x) < 0; }), bad = (not || []).filter(function (x) { return out.indexOf(x) >= 0; });
  return miss.length || bad.length ? 'missing ' + JSON.stringify(miss) + ' unexpected ' + JSON.stringify(bad) + '\n' + out : 'ok';
}
run('mt.oplog: truncation diagnosis', function () {
  // 定制版本：提交点、checkpoint 都是新的，没有 oplogTruncation，带官方没有的参数
  print(otHas(otSim({ ss: { ok: 1, uptime: 109440, storageEngine: { supportsCommittedReads: true } },
    params: { ok: 1, bgSyncOplogFetcherBatchSize: 13981010, cappedOplogByDiskSpaceOnly: true, maxPctOplogStorageDiskSpace: 0.7, minOplogTruncationPoints: 10 } }), [
    'fill: 374.5%', 'commitPoint: 2026-12-05 07:15:15（落后最新一条 0s）', 'stableCheckpoint: 2026-12-05 07:14:35（落后最新一条 40s）', 'majorityReadConcern: 开',
    'truncations: （这个版本的 serverStatus 没有 oplogTruncation）', 'fs: 已用 210.0 GB / 500.0 GB（42.0%）；oplog 在磁盘上 177.1 GB（占 35.4%）', 'startup.oplogSizeMB: 147000',
    'otherParams.cappedOplogByDiskSpaceOnly: true', 'otherParams.maxPctOplogStorageDiskSpace: 0.7',
    '注意：oplog 是配置上限的 3.7 倍；官方版本里会挡住截断的原因都不成立：提交点、稳定 checkpoint 都是新的，也没设 oplogMinRetentionHours；这个版本的 serverStatus 没有 oplogTruncation（官方 3.6～8.0 都有），截断的逻辑可能改过',
    '注意：otherParams 里的参数不在官方 3.6～8.0 的参数名单里'], ['bgSyncOplogFetcherBatchSize', 'params.minOplogTruncationPoints', '截断要等再写满']));
  // 提交点卡在 170 天前
  print(otHas(otSim({ status: { ok: 1, optimes: { lastCommittedOpTime: { ts: Timestamp(otT0 - 169 * 86400, 1), t: 1 } }, lastStableCheckpointTimestamp: Timestamp(otT0 - 169 * 86400, 1) } }), [
    'truncations: 12 次，共 3s（启动以来，已运行 1d 6h 24m）', '注意：oplog 是配置上限的 3.7 倍；提交点落后最新一条 169d 0h 0m：4.0 起 oplog 不删提交点之后的条目'], ['otherParams', '稳定 checkpoint 落后']));
  // 只有 checkpoint 卡住
  print(otHas(otSim({ status: { ok: 1, optimes: { lastCommittedOpTime: { ts: Timestamp(otT0, 1), t: 1 } }, lastStableCheckpointTimestamp: Timestamp(otT0 - 169 * 86400, 1) } }), [
    '；稳定 checkpoint 落后最新一条 169d 0h 0m：4.0 起 oplog 不删它之后的条目']));
  // 3.6 不会因为提交点超出上限：不说是提交点
  print(otHas(otSim({ ver: '3.6.23', status: { ok: 1, optimes: { lastCommittedOpTime: { ts: Timestamp(otT0 - 169 * 86400, 1), t: 1 } } } }), [
    '官方版本里会挡住截断的原因都不成立', '；截断要等再写满一个截断点（上限的 1/100～1/10）才触发'], ['提交点落后', 'stableCheckpoint']));
  // 4.4 起的最短保留时间：窗口 170 小时，保留 200 小时
  print(otHas(otSim({ ver: '4.4.30', first: Timestamp(otT0 - 170 * 3600, 1), ss: { ok: 1, uptime: 600, storageEngine: { supportsCommittedReads: true }, oplogTruncation: { truncateCount: 0, totalTimeTruncatingMicros: 0, oplogMinRetentionHours: 200 } } }), [
    'minRetentionHours: 200', 'truncations: 0 次，共 0 ms', '注意：oplog 是配置上限的 3.7 倍；设了 oplogMinRetentionHours = 200：不到 200 小时的条目不删']));
  // 没超出上限，但提交点落后 2 小时
  print(otHas(otSim({ cs: { size: 50 * otGB, maxSize: 147000 * 1048576, storageSize: 20 * otGB }, status: { ok: 1, optimes: { lastCommittedOpTime: { ts: Timestamp(otT0 - 7200, 1), t: 1 } }, lastStableCheckpointTimestamp: Timestamp(otT0 - 7200, 1) } }), [
    '注意：提交点落后最新一条 2h 0m：oplog 不删它之后的条目，写入继续下去会超出配置的上限'], ['配置上限的']));
  // 读不到：rs.status() 没权限、getParameter 失败；超出上限时说判断不了
  print(otHas(otSim({ status: { ok: 0, code: 13, codeName: 'Unauthorized', errmsg: 'not authorized' }, params: { ok: 0, code: 59, codeName: 'CommandNotFound', errmsg: 'no such command' } }), [
    'commitPoint: （读不到：没有 replSetGetStatus 的权限）', 'params: （读不到：getParameter 失败：CommandNotFound）', '；读不到 rs.status()，判断不了是什么挡住了截断'], ['stableCheckpoint']));
  // 改过的截断参数、用 replSetResizeOplog 改过的上限、没设 oplogSizeMB、Timestamp(0, 0) 的 checkpoint
  print(otHas(otSim({ params: { ok: 1, minOplogTruncationPoints: NumberLong(20), oplogTruncationPointSizeMB: 0 }, cmdline: { ok: 1, parsed: { replication: { oplogSizeMB: 1000 } } },
    status: { ok: 1, optimes: { lastCommittedOpTime: { ts: Timestamp(otT0, 1), t: 1 } }, lastStableRecoveryTimestamp: Timestamp(0, 0) } }), [
    'params.minOplogTruncationPoints: 20', 'startup.oplogSizeMB: 1000（现在的上限是 143.6 GB：用 replSetResizeOplog 改过）', 'stableCheckpoint: 还没有'], ['oplogTruncationPointSizeMB']));
  print(otHas(otSim({ cmdline: { ok: 1, parsed: {} } }), ['startup.oplogSizeMB: （没设：默认是磁盘可用空间的 5%，990 MB～50 GB）']));
}, ['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok']);
// Some servers (6.0.28 on GitHub's x86 runners) return hostInfo without `extra`, so maxOpenFiles is only expected when it is there.
var hostExtra = db.adminCommand({ hostInfo: 1 }).extra || {};
run('mt.host', function () { mt.host(); }, ['-- db.hostInfo()', 'host.hostname: ', 'host.platform: 容器（', 'mongod 是 1 号进程', 'host.cpuCores: ', 'host.memory: ', 'os.type: Linux',
  'mongod.version: ' + db.version(), 'mongod.edition: ', 'mongod.storageEngine: wiredTiger', 'mongod.uptime: ', 'startup.argv: mongod', 'startup.replSet: rs0'].concat(hostExtra.maxOpenFiles != null ? ['os.maxOpenFiles: '] : []));
run('mt.host cols', function () { mt.host('mongod.version'); }, ['mongod.version: ' + db.version()]);
// mt.vars：运行参数；4.2 起有 runtime 一列（能不能在运行时改）
var hasDetails = false;   // 4.2 起；不支持时 mongosh 会抛错，老 shell 返回 ok: 0
try { hasDetails = !!db.adminCommand({ getParameter: { allParameters: true, showDetails: true } }).ok; } catch (e) { }
run('mt.vars filter', function () { mt.vars('ttlMonitor'); }, hasDetails
  ? ['-- db.adminCommand({getParameter: {allParameters: true, showDetails: true}})', '| name ', '| value ', '| runtime |', '| ttlMonitorEnabled ', '| ttlMonitorSleepSecs ']
  : ["-- db.adminCommand({getParameter: '*'})", '| name ', '| value |', '| ttlMonitorEnabled ', '| ttlMonitorSleepSecs ']);
run('mt.vars no runtime column before 4.4', function () {
  var out = capOut(function () { mt.vars('ttlMonitorEnabled'); });
  print(/\| runtime \|/.test(out) === hasDetails ? 'runtime column right' : out);
  print(/\| ttlMonitorEnabled\s+\| true\s+\|/.test(out) ? 'value right' : out);
}, ['runtime column right', 'value right']);
run('mt.vars wildcard and regex', function () { mt.vars('featureCompat*', { showCmd: false }); mt.vars(/^ttlMonitorSleep/); }, [
  '| featureCompatibilityVersion | {version: ' + db.version().split('.').slice(0, 2).join('.') + '}', '| ttlMonitorSleepSecs ', '1 row in set'
]);
run('mt.vars limit', function () { mt.vars({ limit: 2, showCmd: false }); }, ['2 rows in set  (共 ']);
run('mt.vars none', function () { mt.vars('noSuchParameterX'); }, ['没有名字里含 noSuchParameterX 的参数']);
// {group: 'limits' / 'replication' / 'storage' / 'sharding' / 'security'}：单节点副本集（不是分片集群）。每组该有的行都在，
// 已知的默认值不是 —，值等于默认值；changed 只有 run.sh 的 --bind_ip_all（4.2 起记成 net.bindIp: '*'，之前是 net.bindIpAll: true）
run('mt.vars groups', function () {
  var v = db.version().split('.').map(Number), ge = function (a, b) { return v[0] > a || v[0] === a && v[1] >= b; };
  var grp = function (g) { return capOut(function () { mt.vars({ group: g, showCmd: false }); }); };
  var out = grp('limits'), rows = vgTable(out);
  var names = ['maxIndexBuildMemoryUsageMegabytes', 'maxSessions', ge(4, 4) ? 'internalQueryMaxBlockingSortMemoryUsageBytes' : 'internalQueryExecMaxBlockingSortBytes']
    .concat(ge(4, 2) ? ['internalDocumentSourceGroupMaxMemoryBytes'] : []).concat(ge(4, 4) ? ['maxNumActiveUserIndexBuilds'] : []).concat(ge(6, 0) ? ['allowDiskUseByDefault'] : []);
  var bad = vgCheck(rows, names, [], []);
  print(!bad.length && rows.length === names.length && /注意：default 是 3\.6～8\.0 各版本最新补丁的官方镜像上实测的/.test(out) ? 'ok limits' : bad.join('; ') + '\n' + out);
  out = grp('replication'); rows = vgTable(out);
  names = ['chainingAllowed', 'replWriterThreadCount', 'replBatchLimitOperations'].concat(ge(4, 0) ? ['replBatchLimitBytes'] : [])
    .concat(ge(4, 2) ? ['enableFlowControl', 'flowControlTargetLagSeconds'] : []).concat(ge(4, 4) ? ['initialSyncTransientErrorRetryPeriodSeconds', 'oplogFetcherUsesExhaust'] : [])
    .concat(ge(5, 0) ? ['maxNumSyncSourceChangesPerHour'] : []);
  bad = vgCheck(rows, names, [], []);
  print(!bad.length && rows.length === names.length ? 'ok replication' : bad.join('; ') + '\n' + out);
  out = grp('storage'); rows = vgTable(out);
  names = ['storage.wiredTiger.engineConfig.cacheSizeGB', 'syncdelay', 'journalCommitInterval', 'wiredTigerConcurrentReadTransactions', 'wiredTigerConcurrentWriteTransactions', 'wiredTigerEngineRuntimeConfig']
    .concat(ge(5, 0) ? ['minSnapshotHistoryWindowInSeconds'] : []).concat(ge(6, 0) ? ['wiredTigerEvictionDirtyTargetGB', 'wiredTigerEvictionDirtyMaxGB'] : [])
    .concat(ge(7, 0) ? ['storageEngineConcurrencyAdjustmentAlgorithm'] : []);
  // 6.0 的读写票据数各补丁不同，没写默认值；wiredTigerEngineRuntimeConfig 前面的测试（mt.engine、mt.mem）设过，不看它
  var six = v[0] === 6 && v[1] === 0 ? ['wiredTigerConcurrentReadTransactions', 'wiredTigerConcurrentWriteTransactions'] : [];
  bad = vgCheck(rows.filter(function (r) { return r.name !== 'wiredTigerEngineRuntimeConfig'; }), names.filter(function (n) { return n !== 'wiredTigerEngineRuntimeConfig'; }), six, []);
  print(!bad.length && rows.length === names.length && /\| storage\.wiredTiger\.engineConfig\.cacheSizeGB +\| 没设 +\| 没设 +\|/.test(out) ? 'ok storage' : bad.join('; ') + '\n' + out);
  out = grp('sharding');
  print(/这里（mongod）没有 sharding 这一组的参数：不是分片集群/.test(out) && !/\| name /.test(out) ? 'ok sharding' : out);
  out = grp('security'); rows = vgTable(out);
  names = ['security.authorization', 'security.keyFile', 'net.bindIp', 'net.bindIpAll', 'authenticationMechanisms', 'scramIterationCount', 'enableLocalhostAuthBypass', ge(4, 2) ? 'tlsMode' : 'sslMode', 'clusterAuthMode']
    .concat(ge(4, 0) ? ['scramSHA256IterationCount'] : []);
  bad = vgCheck(rows, names, [], [ge(4, 2) ? 'net.bindIp' : 'net.bindIpAll']);
  print(!bad.length && rows.length === names.length && /\| security\.authorization +\| 没设 +\| 没设 +\|/.test(out) && !/\| sslMode /.test(out) === ge(4, 2) &&
    /注意：changed 是和默认值不一样的/.test(out) && /注意：这里只列配置的事实，不推断安全状态/.test(out) ? 'ok security' : bad.join('; ') + '\n' + out);
  // changed 的正向用例：运行时改 syncdelay，看完改回来
  var a = db.getSiblingDB('admin');
  a.runCommand({ setParameter: 1, syncdelay: 61 });
  out = grp('storage');
  a.runCommand({ setParameter: 1, syncdelay: 60 });
  print(/\| syncdelay +\| 61 +\| 60 +\| true +\|/.test(out) ? 'ok changed' : out);
  // 过滤、不认识的组
  out = capOut(function () { mt.vars('repl', { group: 'replication', showCmd: false }); });
  print(/\| replWriterThreadCount /.test(out) && !/chainingAllowed/.test(out) ? 'ok filter' : out);
  out = capOut(function () { try { mt.vars({ group: 'nope' }); } catch (e) { print(e.message); } });
  print(/group 可以是 'timeouts'、'limits'、'replication'、'storage'、'sharding'、'security'，不是 nope/.test(out) ? 'ok bad group' : out);
  out = capOut(function () { mt.vars({ group: 'storage', cols: 'name,source', showCmd: false }); });
  print(/\| syncdelay +\| getParameter +\|/.test(out) && /\| storage\.wiredTiger\.engineConfig\.cacheSizeGB \| getCmdLineOpts +\|/.test(out) ? 'ok source column' : out);
}, ['ok limits', 'ok replication', 'ok storage', 'ok sharding', 'ok security', 'ok changed', 'ok filter', 'ok bad group', 'ok source column']);
// {group: 'timeouts'}：整理好的超时参数，默认值 3.6～8.0 一样；取不到的行不列（事务 4.0 起，写关注 4.4 起，关机 6.0 起，defaultMaxTimeMS 8.0 起）
run('mt.vars timeouts', function () {
  var v = db.version().split('.').map(Number), ge = function (a, b) { return v[0] > a || v[0] === a && v[1] >= b; };
  var out = capOut(function () { mt.vars({ group: 'timeouts' }); });
  print(/^-- db\.adminCommand\(\{getParameter: .*\}\); rs\.conf\(\)\.settings/.test(out) && /\n\| layer +\| name +\| value +\| default +\| meaning +\|\n/.test(out) ? 'ok head' : out);
  print(/\| 游标 +\| cursorTimeoutMillis +\| 600000 \(10m 0s\) +\| 600000 +\| 空闲游标多久后被回收/.test(out) &&
    /\| 会话 +\| localLogicalSessionTimeoutMinutes +\| 30 \(30m 0s\) +\| 30 +\|/.test(out) ? 'ok cursor session' : out);
  print(/\| 选举 +\| electionTimeoutMillis +\| 10000 \(10s\) +\| 10000 +\|/.test(out) && /\| 选举 +\| heartbeatTimeoutSecs +\| 10 \(10s\) +\|/.test(out) &&
    /\| 选举 +\| catchUpTimeoutMillis +\| -1 +\| -1 +\|/.test(out) && /\| 选举 +\| catchUpTakeoverDelayMillis +\| 30000 \(30s\) +\|/.test(out) ? 'ok election' : out);
  print(/\| 事务 +\| transactionLifetimeLimitSeconds +\| 60 \(1m 0s\) +\| 60 +\|/.test(out) === ge(4, 0) && /\| 事务 +\| maxTransactionLockRequestTimeoutMillis +\| 5 +\| 5 +\|/.test(out) === ge(4, 0) ? 'ok txn' : out);
  print(/\| 写关注 +\| defaultWriteConcern\.wtimeout +\| (0|没设) +\| 0 +\|/.test(out) === ge(4, 4) ? 'ok write concern' : out);
  print(/\| 查询 +\| defaultMaxTimeMS\.readOperations +\| 0 +\| 0 +\|/.test(out) === ge(8, 0) && (!ge(6, 0) || /\| 关机 +\| shutdownTimeoutMillisForSignaledShutdown +\| 15000 \(15s\) +\|/.test(out)) ? 'ok query shutdown' : out);
  print(!/ShardingTaskExecutorPool|mongosShutdown|changed/.test(out) && /注意：客户端自己的超时在服务端看不到：connectTimeoutMS、socketTimeoutMS/.test(out) ? 'ok not sharded, no changes' : out);
  // 第一个参数照样过滤，也认层的名字
  out = capOut(function () { mt.vars('txn', { group: 'timeouts', showCmd: false }); });
  print(ge(4, 0) ? /\| 事务 +\| transactionLifetimeLimitSeconds /.test(out) && !/cursorTimeoutMillis/.test(out) ? 'ok filter' : out : /没有名字里含 txn 的参数/.test(out) ? 'ok filter' : out);
  // 和默认值不一样的标出来
  var a = db.getSiblingDB('admin'), old = a.runCommand({ getParameter: 1, cursorTimeoutMillis: 1 }).cursorTimeoutMillis;
  a.runCommand({ setParameter: 1, cursorTimeoutMillis: 1000 });
  try { out = capOut(function () { mt.vars('cursorTimeout', { group: 'timeouts', showCmd: false }); }); } finally { a.runCommand({ setParameter: 1, cursorTimeoutMillis: old }); }
  print(/\| 游标 +\| cursorTimeoutMillis +\| 1000 \(1s\) +\| 600000 +\| true +\|/.test(out) && /注意：changed 是和默认值不一样的/.test(out) ? 'ok changed' : out);
}, ['ok head', 'ok cursor session', 'ok election', 'ok txn', 'ok write concern', 'ok query shutdown', 'ok not sharded, no changes', 'ok filter', 'ok changed']);
run('mt.vars bad group', function () { mt.vars({ group: 'x' }); }, ["mongotab: group 可以是 'timeouts'、'limits'、'replication'、'storage'、'sharding'、'security'，不是 x"]);
// mt.engine：WiredTiger 的状态；4.4 起有 updates 和 history store，8.0 起检查点没有 running
var v8 = Number(db.version().split('.')[0]) >= 8;
run('mt.engine', function () { mt.engine(); }, [
  '-- db.serverStatus().wiredTiger，间隔 1 秒采样两次，带 /s 的是每秒的量', 'cache.max: ', 'cache.used: ', '%)', 'cache.dirty: ', 'cache.read/s: ',
  'cache.evicted/s: ', 'cache.appEvicted/s: 0', 'cache.aggressive: ', 'checkpoint.count: ', 'checkpoint.lastMs: ', 'tickets.read: ', 'tickets.write: ',
  'journal.syncs/s: ', 'disk.written/s: ', 'handles.data: ', 'handles.files: '
].concat(hideOk ? ['cache.updates: ', 'historyStore.disk: '] : []).concat(v8 ? [] : ['checkpoint.running: ']));
run('mt.engine versions', function () {
  var out = capOut(function () { mt.engine({ interval: 0 }); });
  print(/cache\.updates:/.test(out) === hideOk && /historyStore\.disk:/.test(out) === hideOk ? 'updates/history store right' : out);
  print(/checkpoint\.running:/.test(out) === !v8 ? 'running right' : out);
  print(/\/s:/.test(out) ? out : 'totals, no /s');
}, ['updates/history store right', 'running right', 'totals, no /s', ]);
// mt.engine 的阈值来源：官方镜像什么都没设是 VERSION_DEFAULT；运行时 setParameter 设了 dirty 是 CONFIGURED，updates（4.4 起）跟着是它的一半；
// 启动配置字符串、字节数、读不到、认不出来用 _cmdline / _params 注入
run('mt.engine thresholds', function () {
  var a = db.getSiblingDB('admin'), num = function (v) { return v != null && v.toNumber ? v.toNumber() : Number(v); };
  var base = capOut(function () { mt.engine({ interval: 0, cols: 'thresholds', showCmd: false }); });
  print(/(^|\n) *thresholds\.used: 95% VERSION_DEFAULT\n/.test(base) && /(^|\n) *thresholds\.dirty: 20% VERSION_DEFAULT\n/.test(base) &&
    /(^|\n) *thresholds\.checkpoint: 60s TOOL_THRESHOLD\n/.test(base) && (!hideOk || /(^|\n) *thresholds\.updates: 10% VERSION_DEFAULT，eviction_dirty_trigger 的一半\n/.test(base)) &&
    /注意：VERSION_DEFAULT 是没读到显式配置时/.test(base) ? 'version default' : base);
  a.runCommand({ setParameter: 1, wiredTigerEngineRuntimeConfig: 'eviction_dirty_trigger=30' });
  var rt = capOut(function () { mt.engine({ interval: 0, cols: 'thresholds', showCmd: false }); });
  a.runCommand({ setParameter: 1, wiredTigerEngineRuntimeConfig: 'eviction_dirty_trigger=20' });
  print(/(^|\n) *thresholds\.dirty: 30% CONFIGURED（运行时 setParameter）\n/.test(rt) && (!hideOk || /(^|\n) *thresholds\.updates: 15% CONFIGURED（运行时 setParameter），eviction_dirty_trigger 的一半\n/.test(rt)) &&
    /注意：CONFIGURED 是读到的配置，不保证就是现在生效的值[^\n]*；现在的 wiredTigerEngineRuntimeConfig 不是空的/.test(rt) ? 'runtime' : rt);
  var cmax = num(db.serverStatus().wiredTiger.cache['maximum bytes configured']), pct = Math.round(1073741824 * 100 / cmax * 10) / 10;
  var opts = function (cs, p) { return { interval: 0, cols: 'thresholds', showCmd: false, _cmdline: { storage: { wiredTiger: { engineConfig: { configString: cs } } } }, _params: p }; };
  var st = capOut(function () { mt.engine(opts('cache_size=2G,eviction_trigger=90,eviction_dirty_trigger=1GB', { ok: 1, wiredTigerEngineRuntimeConfig: '', wiredTigerEvictionDirtyMaxGB: 0 })); });
  print(/(^|\n) *thresholds\.used: 90% CONFIGURED（启动配置字符串）\n/.test(st) && new RegExp('(^|\\n) *thresholds\\.dirty: ' + pct + '% CONFIGURED（启动配置字符串）\\n').test(st) ? 'startup, bytes' : pct + '\n' + st);
  var nr = capOut(function () { mt.engine(opts('', { ok: 0, errmsg: 'not authorized' })); });
  print(/(^|\n) *thresholds\.used: 95% TOOL_THRESHOLD\n/.test(nr) && /注意：TOOL_THRESHOLD 是 MongoTab 自己的判断线，不一定是 WiredTiger 的实际阈值：读不到 getParameter/.test(nr) ? 'unreadable' : nr);
  var bad = capOut(function () { mt.engine(opts('eviction_trigger=lots', { ok: 1, wiredTigerEngineRuntimeConfig: '', wiredTigerEvictionDirtyMaxGB: 0 })); });
  print(/(^|\n) *thresholds\.used: 95% TOOL_THRESHOLD（配置值认不出来）\n/.test(bad) && /(^|\n) *thresholds\.dirty: 20% VERSION_DEFAULT\n/.test(bad) ? 'unparsed' : bad);
  if (Number(db.version().split('.')[0]) >= 6) {   // 6.0 起 wiredTigerEvictionDirtyMaxGB；和启动配置字符串都设了、值不同：都列出来，不说哪个生效
    var cf = capOut(function () { mt.engine(opts('eviction_dirty_trigger=25', { ok: 1, wiredTigerEngineRuntimeConfig: '', wiredTigerEvictionDirtyMaxGB: 1 })); });
    print(new RegExp('(^|\\n) *thresholds\\.dirty: CONFIGURED：25%（启动配置字符串），' + pct + '%（wiredTigerEvictionDirtyMaxGB），两处都设了，没核实哪个生效\\n').test(cf) ? 'conflict' : cf);
  } else print('conflict');
}, ['version default', 'runtime', 'startup, bytes', 'unreadable', 'unparsed', 'conflict']);
// mt.qstats：查询效率计数；全表扫描 4.4 起，排序落盘和计划缓存 7.0 起，maxTimeMS 8.0 起
var vmaj = Number(db.version().split('.')[0]), v44 = hideOk;
run('mt.qstats', function () { mt.qstats(); }, [
  '-- db.serverStatus().metrics，间隔 1 秒采样两次，带 /s 的是每秒的量', 'read.keysExamined/s: ', 'read.docsExamined/s: ', 'read.returned/s: ',
  'scans.inMemorySorts/s: ', 'write.inserted/s: ', 'write.conflicts/s: ', 'cursors.open: ', 'cursors.timedOut/s: '
].concat(v44 ? ['scans.collScans/s: ', 'scans.collScansNonTailable/s: '] : []).concat(vmaj >= 7 ? ['scans.sortSpills/s: ', 'planCache.hits/s: '] : [])
  .concat(vmaj >= 8 ? ['killed.maxTimeMS/s: '] : []));
run('mt.qstats totals', function () {
  var qd = db.getSiblingDB('mtqs'); qd.dropDatabase(); qd.t.insertMany([{ a: 1 }, { a: 2 }, { a: 3 }, { a: 4 }]);
  var before = db.serverStatus().metrics.queryExecutor.scannedObjects;
  qd.t.find({ a: 3 }).toArray();   // 没有索引：扫 4 条返回 1 条
  var out = capOut(function () { mt.qstats({ interval: 0, showCmd: false }); });
  print(/\/s:/.test(out) ? out : 'totals, no /s');
  print(/read\.docsPerReturned: [\d.]+/.test(out) ? 'has ratio' : out);
  print(/scans\.collScans:/.test(out) === v44 ? 'collScans right' : out);
  print(/killed\.maxTimeMS:/.test(out) === (vmaj >= 8) ? 'maxTimeMS right' : out);
  var m1 = /read\.docsExamined: (\d+)/.exec(out);
  print(m1 && Number(m1[1]) >= Number(before) + 4 ? 'docsExamined counted' : out);
  qd.dropDatabase();
}, ['totals, no /s', 'has ratio', 'collScans right', 'maxTimeMS right', 'docsExamined counted']);
run('mt.qstats cols', function () {
  var out = capOut(function () { mt.qstats('read'); });
  print(/read\.returned\/s:/.test(out) && !/write\./.test(out) && !/cursors\./.test(out) ? 'only read' : out);
}, ['only read']);
// mt.cmdstats：serverStatus().metrics.commands 每种命令的次数、失败数。listIndexes 一个不存在的集合在 3.6～8.0 上都算 failed
run('mt.cmdstats totals', function () {
  var li = function () { var x = db.serverStatus().metrics.commands.listIndexes; return x ? Number(x.failed.toNumber ? x.failed.toNumber() : x.failed) : 0; }, f0 = li();
  for (var i = 0; i < 3; i++) { try { db.getSiblingDB('mtcsNone').runCommand({ listIndexes: 'nope' }); } catch (e) { /* mongosh 2 会抛 */ } }
  var out = capOut(function () { mt.cmdstats({ interval: 0, command: 'LISTINDEXES', showCmd: false }); });
  print(/\| command +\| category +\| ops +\| failed +\| failed% +\| share% \|/.test(out) ? 'ok totals cols' : out);
  var r = /\| listIndexes +\| METADATA +\| +(\d+) \| +(\d+) \| +([\d.]+) \| +([\d.]+) \|/.exec(out);
  print(r && Number(r[2]) >= f0 + 3 && Math.abs(Number(r[3]) - Math.round(r[2] / r[1] * 1000) / 10) < 0.01 ? 'ok failed counted' : out);
  print(out.split('\n').filter(function (l) { return /^\| \S/.test(l) && !/^\| command /.test(l); }).length === 1 ? 'ok only listIndexes' : out);
}, ['ok totals cols', 'ok failed counted', 'ok only listIndexes']);
run('mt.cmdstats sampled', function () {
  var out = capOut(function () { mt.cmdstats(); });
  print(out.indexOf('-- db.serverStatus().metrics.commands，间隔 1 秒采样两次，带 /s 的是每秒的量') === 0 ? 'ok cmd line' : out);
  print(/\| command +\| category +\| ops\/s +\| failed\/s +\| failed% +\| share% \|/.test(out) ? 'ok rate cols' : out);
  print(/\| serverStatus +\| MONITOR +\| +[\d.]+ \|/.test(out) ? 'ok own serverStatus' : out);   // 采样自己的那次 serverStatus
  var g = capOut(function () { mt.cmdstats({ interval: 0, groupBy: 'category', showCmd: false }); });
  print(/\| category +\| commands +\| ops +\| failed +\| failed% +\| share% +\| top /.test(g) && /\| MONITOR +\| +\d+ \| +\d+ \|.*serverStatus/.test(g) ? 'ok group' : g);
  var w = capOut(function () { mt.cmdstats({ interval: 0, category: ['read', 'MONITOR'], showCmd: false }); });
  print(w.split('\n').every(function (l) { return !/^\| \S/.test(l) || /^\| command /.test(l) || /\| (READ|MONITOR) /.test(l); }) && /\| find +\| READ /.test(w) ? 'ok category filter' : w);
}, ['ok cmd line', 'ok rate cols', 'ok own serverStatus', 'ok group', 'ok category filter']);
// 用 _samples 直接给两次 serverStatus：不认识的命令、<UNKNOWN>、计数变小、重启、各种参数
run('mt.cmdstats injected', function () {
  var L = function (n) { return NumberLong(String(n)); }, t1 = new Date(), t0 = new Date(t1.getTime() - 10000);
  var s0 = { host: 'h1', pid: 7, uptime: 100, uptimeMillis: L(100000), localTime: t0, metrics: { commands: {
    find: { failed: L(0), total: L(100) }, insert: { failed: L(5), total: L(50) },
    update: { arrayFilters: L(0), failed: L(0), pipeline: L(0), total: L(30) }, '<UNKNOWN>': L(2) } } };
  var s1 = { host: 'h1', pid: 7, uptime: 110, uptimeMillis: L(110000), localTime: t1, metrics: { commands: {
    find: { failed: L(10), total: L(200) }, insert: { failed: L(4), total: L(40) },
    update: { arrayFilters: L(3), failed: L(0), pipeline: L(0), total: L(30) },
    aggregate: { failed: L(5), total: L(10) }, fooBarNew: { failed: L(0), total: L(20) }, '<UNKNOWN>': L(12) } } };
  var cs = function (o) { return capOut(function () { mt.cmdstats(Object.assign({ _samples: [s0, s1], showCmd: false }, o)); }); };
  var out = cs({});
  print(/\| find +\| READ +\| +10 \| +1 \| +10 \| +71\.4 \|/.test(out) ? 'ok rate' : out);
  print(/\| fooBarNew +\| OTHER +\| +2 \|/.test(out) && /\| <UNKNOWN> +\| OTHER +\| +1 \| +\| +\| +7\.1 \|/.test(out) ? 'ok unknown kept' : out);
  print(!/\| update /.test(out) && !/\| insert /.test(out) ? 'ok idle and down left out' : out);
  print(out.indexOf('注意：这些命令两次采样之间计数变小了，不能相减，没有算进来：insert') >= 0 ? 'ok down note' : out);
  var rows = out.split('\n').filter(function (l) { return /^\| \S/.test(l) && !/^\| command /.test(l); }).map(function (l) { return l.split('|')[1].trim(); });
  print(rows.join(',') === 'find,fooBarNew,<UNKNOWN>,aggregate' ? 'ok ops order' : rows.join(','));
  var f = cs({ sort: 'failed%' }).split('\n').filter(function (l) { return /^\| \S/.test(l) && !/^\| command /.test(l); }).map(function (l) { return l.split('|')[1].trim(); });
  print(f[0] === 'aggregate' && f[1] === 'find' ? 'ok failed% order' : f.join(','));
  print(/\| update +\| WRITE +\| +0 \| +0 \| +\|/.test(cs({ all: true })) ? 'ok all' : cs({ all: true }));
  var g = cs({ groupBy: 'category' });
  print(/\| OTHER +\| +2 \| +3 \| +0 \| +0 \| +21\.4 \| fooBarNew, <UNKNOWN> \|/.test(g) && /\| AGGREGATION +\| +1 \| +1 \| +0\.5 \| +50 \|/.test(g) ? 'ok group' : g);
  print(/no matching|没有符合条件的命令在采样期间执行过/.test(cs({ category: 'ddl' })) ? 'ok none' : cs({ category: 'ddl' }));
  print(/\| aggregate /.test(cs({ command: /^agg/ })) && cs({ command: ['FIND', 'aggregate'] }).split('\n').filter(function (l) { return /^\| (find|aggregate) /.test(l); }).length === 2 ? 'ok command filter' : 'command filter bad');
  var rs = Object.assign({}, s1, { uptime: 3, uptimeMillis: L(3000) });
  var r = cs({ _samples: [s0, rs] });
  print(r.indexOf('注意：两次采样之间 h1 重启过：计数器不能相减，下面是第二次取到的启动以来的累计值') >= 0 && /\| find +\| READ +\| +200 \| +10 \| +5 \|/.test(r) && /\| insert +\| WRITE +\| +40 \|/.test(r) ? 'ok restart totals' : r);
  var errs = [{ sort: 'x' }, { category: 'nope' }, { groupBy: 'ns' }, { _samples: [{ metrics: {} }] }].map(cs);   // 出错时打印一行 mongotab: ...
  print(/sort 可以是/.test(errs[0]) && /没有类别 NOPE/.test(errs[1]) && /groupBy 只能是 'category'/.test(errs[2]) && /没有 metrics\.commands/.test(errs[3]) ? 'ok errors' : errs.join(' / '));
}, ['ok rate', 'ok unknown kept', 'ok idle and down left out', 'ok down note', 'ok ops order', 'ok failed% order', 'ok all', 'ok group', 'ok none', 'ok command filter', 'ok restart totals', 'ok errors']);
// mt.hot：各集合的写入（top，新库，次数是确定的）；同时在改同一个文档的写操作单线程造不出来，用 _ops 直接给 $currentOp 的结果
run('mt.hot totals', function () {
  var hd = db.getSiblingDB('mthot'); hd.dropDatabase();
  for (var i = 0; i < 3; i++) hd.c.insertOne({ _id: i, n: 0 });
  hd.c.updateOne({ _id: 0 }, { $inc: { n: 1 } }); hd.c.updateOne({ _id: 1 }, { $inc: { n: 1 } }); hd.c.deleteOne({ _id: 2 });
  var out = capOut(function () { mt.hot('mthot', { interval: 0 }); });
  print(out.indexOf("-- db.adminCommand({top: 1})，启动以来累计; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: false, idleSessions: false, truncateOps: true}}, {$match: {active: true}}, {$limit: 10001}])") === 0 ? 'ok cmd line' : out);
  print(/── 各集合的写入（top） ──\n\+.*\n\| ns +\| inserts \| updates \| deletes \| writeMs \|/.test(out) && /\| mthot\.c +\| +3 \| +2 \| +1 \| +[\d.]+ \|/.test(out) ? 'ok top counts' : out);
  print(out.indexOf('── 这一刻同时在改同一个文档的写操作 ──\n没有两个以上的写操作在改同一个文档') >= 0 && out.indexOf('── 这一刻同一种写法的并发写操作 ──\n没有两个以上的写操作用同一种写法') >= 0 &&
    out.indexOf('注意：只看这一刻正在执行的写操作') >= 0 ? 'ok none now' : out);
  var s1 = capOut(function () { mt.hot('mthot', { showCmd: false }); });
  print(/── 各集合的写入（top） ──\n采样期间没有写入/.test(s1) ? 'ok sampled none' : s1);
  hd.dropDatabase();
}, ['ok cmd line', 'ok top counts', 'ok none now', 'ok sampled none']);
run('mt.hot injected', function () {
  var up = function (id, secs, wc, app, wait) { var x = { op: 'update', ns: 'hotx.c', command: { q: { _id: id }, u: { $inc: { n: 1 } }, multi: false, upsert: false }, secs_running: NumberLong(String(secs)), waitingForLock: !!wait }; if (wc != null) x.writeConflicts = NumberLong(String(wc)); if (app) x.appName = app; return x; };
  var ops = [up(1, 5, 10, 'a1'), up(1, 3, 20, 'a1', true), up(2, 1, null, null),
    { op: 'command', ns: 'hotx.$cmd', command: { findAndModify: 'c', query: { _id: 1, s: 'a' }, update: { $set: { s: 'x' } }, $db: 'hotx' }, secs_running: 1, appName: 'a2' },   // 3.6 的 ns 是 库.$cmd
    { op: 'remove', ns: 'hotx.c', command: { q: { s: 'x' }, limit: 0 }, secs_running: 2 }, { op: 'remove', ns: 'hotx.c', command: { q: { s: 'y' }, limit: 0 }, secs_running: 4 },
    { op: 'insert', ns: 'hotx.c', command: { insert: 'c', documents: [{ a: 1 }] } }, { op: 'insert', ns: 'hotx.c', command: { insert: 'c', documents: [{ a: 2 }] } },
    { op: 'query', ns: 'hotx.c', command: { find: 'c', filter: { _id: 1 } } }, { op: 'query', ns: 'hotx.c', command: { find: 'c', filter: { _id: 1 } } },
    { op: 'update', ns: 'hotx.c', command: { $truncated: '{ q: { _id: 1 } ...' } }, Object.assign(up(1, 9, 0, 'z'), { ns: 'hoty.c' })];   // 别的库，ns 过滤掉
  var out = capOut(function () { mt.hot('hotx', { interval: 0, showCmd: false, _ops: ops }); });
  print(/\| ns +\| _id \| ops \| shapes \| maxSecs \| waitingForLock \| writeConflicts \| apps +\|/.test(out) && /\| hotx\.c \| 1 +\| +3 \| +2 \| +5 \| +1 \| +30 \| a1, a2 \|/.test(out) ? 'ok same doc' : out);
  print(/\| hotx\.c \| update \| \{_id: \?\} \| +3 \| +2 \| +5 \| +1 \| +30 \| a1 +\|/.test(out) && /\| hotx\.c \| delete \| \{s: \?\} +\| +2 \| +0 \| +4 \| +0 \| +\| +\|/.test(out) ? 'ok same shape' : out);
  print(!/insert|query|hoty|\| shard /.test(out.replace(/── .* ──/g, '')) ? 'ok reads, inserts, other db left out' : out);
  print(out.indexOf('注意：1 个写操作的命令太长被截断了，看不出改的是哪个文档，没有算进来') >= 0 && out.indexOf('注意：只看这一刻') < 0 ? 'ok truncated note' : out);
  // 经 mongos：键带上分片，不同分片上的同一个 _id 不算同一个文档
  var sh = [Object.assign(up(7, 2, 1), { shard: 'sh1' }), Object.assign(up(7, 1, 1), { shard: 'sh1' }), Object.assign(up(7, 1, 1), { shard: 'sh2' })];
  var so = capOut(function () { mt.hot('hotx', { interval: 0, showCmd: false, _ops: sh }); });
  print(/\| shard \| ns +\| _id \| ops \|/.test(so) && /\| sh1 +\| hotx\.c \| 7 +\| +2 \|/.test(so) && !/\| sh2 /.test(so) ? 'ok per shard' : so);
}, ['ok same doc', 'ok same shape', 'ok reads, inserts, other db left out', 'ok truncated note', 'ok per shard']);
// mt.hot({history: true})：读 oplog。真实的：新库里一个文档更新 20 次；事务、prepare、大事务等用 _oplog 直接给 oplog 条目
run('mt.hot history', function () {
  // 库名带随机数：drop 掉的库的写入还在 oplog 里，30 秒内重跑时会算进来
  var hn = 'mthist' + Math.floor(Math.random() * 1e6), hd = db.getSiblingDB(hn);
  for (var i = 0; i < 5; i++) hd.c.insertOne({ _id: i, n: 0 });
  for (var j = 0; j < 20; j++) hd.c.updateOne({ _id: 3 }, { $inc: { n: 1 } });
  hd.c.updateOne({ _id: 1 }, { $inc: { n: 1 } });
  var out = capOut(function () { mt.hot(hn, { history: true, interval: 0 }); });
  var hc = V44 ? '; local.oplog.rs.find({ts: {$gte: now - 30s}}).limit(50000)' : '; local.oplog.rs.find().sort({$natural: -1})（从新往旧读到 now - 30s 为止，最多 50000 条）';
  print(out.indexOf(hc) >= 0 && out.indexOf('── 最近 30 秒 oplog 里被更新得最多的文档 ──') >= 0 ? 'ok title' : out);
  print(/\n +events: 21\n/.test(out) && /\n +documents: 2\n/.test(out) && /\n +maxPerDoc: 20\n/.test(out) && /\n +top1%: 95\.2\n/.test(out) ? 'ok head' : out);
  print(new RegExp('\\| ' + hn + '\\.c \\| 3 +\\| +20 \\| +95\\.2 \\|').test(out) && new RegExp('\\| ' + hn + '\\.c \\| 1 +\\| +1 \\| +4\\.8 \\|').test(out) ? 'ok rows' : out);
  print(out.indexOf('注意：读 oplog 在主节点上也有开销') >= 0 && out.indexOf('写入都很快时很难碰上，下面看最近一段时间的 oplog') >= 0 ? 'ok notes' : out);
  var w = capOut(function () { mt.hot(hn, { history: true, interval: 0, op: 'write', showCmd: false }); });
  print(new RegExp('\\| ' + hn + '\\.c \\| 3 +\\| +21 \\| .*\\| u 20, i 1 \\|').test(w) && /\n +events: 26\n/.test(w) ? 'ok write' : w);
  var bad = capOut(function () { mt.hot({ history: true, op: 'x', interval: 0 }); });
  print(/op 可以是 'update'（默认）、'insert'、'delete'、'write'，不是 x/.test(bad) ? 'ok bad op' : bad);
  hd.dropDatabase();
}, ['ok title', 'ok head', 'ok rows', 'ok notes', 'ok write', 'ok bad op']);
run('mt.hot history injected', function () {
  var now = new Date(), t0 = Math.floor(now.getTime() / 1000) - 20, n = 0;
  var T = function () { n++; return Timestamp(t0, n); }, L = function (k) { return { id: UUID('3b241101-e2bb-4255-8caf-4136c566a96' + k) }; };
  var u = function (id, ns) { return { op: 'u', ns: ns || 'shop.inv', o2: { _id: id }, o: {} }; };
  var x = function (e) { e.ts = T(); return e; }, c = function (k, o) { return x({ op: 'c', ns: 'admin.$cmd', lsid: L(k), txnNumber: NumberLong('1'), o: o }); };
  var log = [x(u('A')), x(u('A')), x(u('A')), x(u('B')), x({ op: 'i', ns: 'shop.inv', o: { _id: 'C' } }), x({ op: 'd', ns: 'shop.inv', o: { _id: 'B' } }),
    x({ op: 'n', ns: '', o: { msg: 'periodic noop' } }), x({ op: 'c', ns: 'shop.$cmd', o: { create: 'x' } }), x(u('A', 'other.c')),
    c(1, { applyOps: [u('A'), { op: 'i', ns: 'shop.inv', o: { _id: 'D' } }] }),                        // 普通事务
    c(2, { applyOps: [u('A')], partialTxn: true }), c(2, { applyOps: [u('B')], count: NumberLong('2') }),  // 拆成两条的大事务
    c(3, { applyOps: [u('A')], prepare: true }), c(3, { commitTransaction: 1 }),                          // 跨分片事务，提交了
    c(4, { applyOps: [u('A')], prepare: true }), c(4, { abortTransaction: 1 }),                           // 回滚了
    c(5, { applyOps: [u('A'), u('B')], prepare: true }),                                                  // 没看到提交
    Object.assign(c(6, { applyOps: [u('A'), u('B')] }), { multiOpType: 1 }),                              // 8.0 的批量写入，不是事务
    x({ op: 'u', ns: 'shop.inv', o2: {}, o: {} })];                                                       // 看不出是哪个文档
  // _tail: false 正着读（4.4 起），true 从新往旧读（3.6～4.2）
  var hh = function (opt) { return capOut(function () { mt.hot('shop', Object.assign({ history: true, interval: 0, showCmd: false, _ops: [], _oplog: log, _now: now, _tail: false }, opt)); }); };
  var out = hh({});
  print(/\n +seconds: 30\n *oplogEntries: 19\n +events: 10\n +events\/s: 0\.33\n +documents: 2\n +top1%: 70\n/.test(out) && /\n +maxPerDoc: 7\n/.test(out) ? 'ok head' : out);
  print(/\| shop\.inv \| A +\| +7 \| +70 \| +0\.23 \|/.test(out) && /\| shop\.inv \| B +\| +3 \| +30 \| +0\.1 \|/.test(out) && !/\| other\.c /.test(out) ? 'ok rows' : out);
  print(out.indexOf('注意：其中 4 次写入来自 3 个事务（applyOps 展开）') >= 0 && out.indexOf('注意：2 次写入属于还没看到提交的事务') >= 0 &&
    out.indexOf('注意：1 条 oplog 看不出改的是哪个文档，没有算进来') >= 0 && out.indexOf('主节点') < 0 ? 'ok txn notes' : out);
  var w = hh({ op: 'write' });
  print(/\n +events: 13\n/.test(w) && /\| shop\.inv \| B +\| +4 \| .*\| u 3, d 1 \|/.test(w) && /\| shop\.inv \| D +\| +1 \| .*\| i 1 +\|/.test(w) ? 'ok write' : w);
  var ev = hh({ maxEvents: 3 }), en = hh({ maxEntries: 2 });
  print(/\n +events: 3\n/.test(ev) && ev.indexOf('注意：写入数到了 maxEvents（3）就停了') >= 0 ? 'ok maxEvents' : ev);
  print(/\n *oplogEntries: 2\n +events: 2\n/.test(en) && en.indexOf('注意：读到 maxEntries（2 条）就停了，只覆盖了') >= 0 ? 'ok maxEntries' : en);
  // 从新往旧读：没超过上限时和正着读一样；超过时留下最新的 2 条（8.0 的批量写入和看不出文档的那条），覆盖从它们到现在
  var ta = hh({ _tail: true }), tc = hh({ _tail: true, maxEntries: 2 });
  print(/\n +seconds: 30\n *oplogEntries: 19\n +events: 10\n/.test(ta) && ta.indexOf('注意') === out.indexOf('注意') ? 'ok tail same' : ta);
  print(/\n +seconds: 20\n *oplogEntries: 2\n +events: 2\n/.test(tc) && tc.indexOf('注意：区间里超过 maxEntries（2 条），只统计了最新的 2 条，覆盖最近 20s') >= 0 &&
    tc.indexOf('就停了') < 0 ? 'ok tail newest' : tc);
}, ['ok head', 'ok rows', 'ok txn notes', 'ok write', 'ok maxEvents', 'ok maxEntries', 'ok tail same', 'ok tail newest']);
// 从新往旧读 oplog（3.6～4.2 的默认，_tail 在每个版本上都测）：投影生效，不把大文档传回来；读到上限时留下最新的；游标关掉
// 也确认服务端的行为：3.6～4.2 上带 oplogReplay 的 find 不按投影返回，4.4 起正常
run('mt.hot history newest first', function () {
  var hn = 'mthtail' + Math.floor(Math.random() * 1e6), hd = db.getSiblingDB(hn), big = new Array(1024 * 1024 + 1).join('y');
  for (var i = 0; i < 8; i++) hd.c.insertOne({ _id: i, b: big });   // oplog 里 8 MB
  for (var j = 0; j < 20; j++) hd.c.updateOne({ _id: 3 }, { $inc: { n: 1 } });
  var num = function (v) { return typeof v === 'number' ? v : v && typeof v.toNumber === 'function' ? v.toNumber() : Number(v); };   // NumberLong / Long
  var sent = function (f) { var b0 = num(db.serverStatus().network.bytesOut), r = f(); return [r, num(db.serverStatus().network.bytesOut) - b0]; };
  var oc = function () { return String(db.serverStatus().metrics.cursor.open.total); }, c0 = oc();
  var t = sent(function () { return capOut(function () { mt.hot(hn, { history: true, interval: 0, _tail: true }); }); }), out = t[0];
  print(out.indexOf('local.oplog.rs.find().sort({$natural: -1})（从新往旧读到 now - 30s 为止，最多 50000 条）') >= 0 ? 'ok cmd' : out);
  print(/\n +events: 20\n/.test(out) && new RegExp('\\| ' + hn + '\\.c \\| 3 +\\| +20 \\|').test(out) ? 'ok counts' : out);
  print(t[1] < 4 * 1048576 ? 'ok projected' : 'sent ' + t[1] + ' bytes');
  var cut = capOut(function () { mt.hot(hn, { history: true, interval: 0, _tail: true, maxEntries: 5, showCmd: false }); });
  print(/\n *oplogEntries: 5\n/.test(cut) && cut.indexOf('注意：区间里超过 maxEntries（5 条），只统计了最新的 5 条') >= 0 ? 'ok newest' : cut);
  print(oc() === c0 ? 'ok cursor closed' : 'open cursors ' + c0 + ' -> ' + oc());
  var fw = sent(function () { return capOut(function () { mt.hot(hn, { history: true, interval: 0, _tail: false, showCmd: false }); }); });
  print(/\n +events: 20\n/.test(fw[0]) && (V44 ? fw[1] < 4 * 1048576 : fw[1] > 8 * 1048576) ? 'ok forward' : 'forward sent ' + fw[1] + ' bytes, V44 ' + V44);
  hd.dropDatabase();
}, ['ok cmd', 'ok counts', 'ok projected', 'ok newest', 'ok cursor closed', 'ok forward']);
// mt.bigops：profiler / 慢日志里返回多的读（真实的，库名带随机数），各种情况用 _recs / _oplog 直接给记录；写的部分 4.4 起
run('mt.bigops profile', function () {
  var bn = 'mtbg' + Math.floor(Math.random() * 1000), bd = db.getSiblingDB(bn), big = new Array(200 * 1024 + 1).join('x');
  for (var i = 0; i < 12; i++) bd.docs.insertOne({ _id: i, cat: i % 2, b: big });
  bd.runCommand({ profile: 1, slowms: 0 });
  bd.docs.find({ cat: 1 }).toArray();                     // 6 条，1.2 MB
  bd.docs.find({}).batchSize(4).toArray();                // find + getMore，各 800 KB
  for (var j = 0; j < 10; j++) bd.docs.findOne({ _id: j });
  bd.runCommand({ profile: 0, slowms: 100 });
  var out = capOut(function () { mt.bigops(bn); });
  print(out.indexOf('-- each db: system.profile.find().sort({$natural: -1}).limit(...)') === 0 && out.indexOf('── 最近 10 分钟记录下来的大读（单条 1.0 MB 以上） ──') >= 0 ? 'ok title' : out);
  print(new RegExp('\\| ' + bn + '\\.docs \\| find +\\| \\{cat: \\?\\} \\| 1\\.2 MB \\| response \\| +\\d+ \\| +6 \\| +200\\.\\d KB \\|').test(out) ? 'ok single' : out);
  print(/\| \{\} +\| response \| (find, getMore|getMore, find) \| +4 \| .*\| 2\.3 MB \|/.test(out) && /\| \{_id: \?\} \| response \| find +\| +10 \| 200\.\d KB \| .*\| 2\.0 MB \|/.test(out) ? 'ok sum' : out);
  print(out.indexOf('注意：来源：profiler（' + bn) >= 0 && out.indexOf('只记录慢操作') >= 0 ? 'ok notes' : out);
  if (hideOk) {   // 4.4 之前 getLog 每行只有前 512 个字符，reslen 可能被截掉
    bd.runCommand({ profile: 0, slowms: 0 }); bd.docs.find({ cat: 0 }).toArray(); bd.runCommand({ profile: 0, slowms: 100 });
    var lg = capOut(function () { mt.bigops(bn + '.docs', { source: 'log', showCmd: false }); });
    print(/\| find +\| \{cat: \?\} \| 1\.2 MB \| response \|/.test(lg) && lg.indexOf('注意：来源：慢日志') >= 0 ? 'ok log' : lg);
  } else print('ok log');
  bd.dropDatabase();
}, ['ok title', 'ok single', 'ok sum', 'ok notes', 'ok log']);
run('mt.bigops injected', function () {
  var now = new Date(), MB = 1048576, rec = function (cmd, reslen, nret, disk, orig) {
    var r = { ts: now, ns: 'shop.o', op: 'query', command: cmd, responseLength: reslen, nreturned: nret, millis: 5, appName: 'rpt' };
    if (disk) r.storage = { data: { bytesRead: disk } };
    if (orig) r.originatingCommand = orig;
    return r;
  };
  var recs = [rec({ find: 'o', filter: { st: 'x' } }, 3 * MB, 300, 5 * MB), rec({ getMore: 1, collection: 'o' }, 2 * MB, 200, 0, { find: 'o', filter: { st: 'y' } }),
    rec({ aggregate: 'o', pipeline: [{ $match: { day: 1 } }], cursor: {} }, 0.4 * MB, 4), rec({ aggregate: 'o', pipeline: [{ $match: { day: 2 } }], cursor: {} }, 0.4 * MB, 4),
    rec({ aggregate: 'o', pipeline: [{ $match: { day: 3 } }], cursor: {} }, 0.4 * MB, 4), rec({ find: 'o', filter: { a: 1 } }, 1000, 1)];
  var out = capOut(function () { mt.bigops({ showCmd: false, _recs: recs }); });
  print(/\| shop\.o \| find +\| \{st: \?\} +\| 5\.0 MB \| diskRead +\| +5 \| +300 \| +\| rpt \|/.test(out) && /\| shop\.o \| find +\| \{st: \?\} +\| 3\.0 MB \| response +\| +5 \| +300 \| +10\.2 KB \| rpt \|/.test(out) &&
    /\| shop\.o \| getMore \| \{st: \?\} +\| 2\.0 MB \| response +\| +5 \| +200 \| +10\.2 KB \| rpt \|/.test(out) ? 'ok singles' : out);
  print(/\| shop\.o \| \{day: \?\} \| response +\| aggregate +\| +3 \| 409\.6 KB \| 409\.6 KB \| 1\.2 MB \|/.test(out) && /\| shop\.o \| \{st: \?\} +\| response +\| find, getMore \| +2 \| +2\.5 MB \|/.test(out) &&
    /\| shop\.o \| \{st: \?\} +\| diskRead +\| find +\| +1 \|/.test(out) && !/\{a: \?\}/.test(out) ? 'ok sums' : out);
  var hi = capOut(function () { mt.bigops({ showCmd: false, _recs: recs, minMB: 4 }); });
  print(/没有合计 4\.0 MB 以上的/.test(hi) === false && /\| diskRead \|/.test(hi) && !/\| response \|/.test(hi.split('── 按集合')[0]) ? 'ok minMB' : hi);
  var t0 = Math.floor(now.getTime() / 1000) - 10, k = 0, e = function (op, ns, id, key, size, txn) { k++; return { ts: Timestamp(t0, k), op: op, ns: ns, id: id, k: key, txn: !!txn, size: size }; };
  var log = [e('i', 'shop.w', 1, null, 2 * MB), e('u', 'shop.w', 1, '_id', 3 * MB), e('u', 'shop.w', 1, '$v', 40), e('u', 'shop.w', 2, '$v', 1.5 * MB), e('d', 'shop.w', 1, null, 20),
    Object.assign(e('c', 'admin.$cmd', null, null, 5 * MB), { items: [{ op: 'i', ns: 'shop.w', id: 5, k: null, size: 1.2 * MB }, { op: 'u', ns: 'shop.w', id: 6, k: '$v', size: 30 }] }),   // 事务 / 批量插入
    e('i', 'other.c', 9, null, 6 * MB), e('n', '', null, null, 30)];
  var w = capOut(function () { mt.bigops('shop', { showCmd: false, _recs: [], history: true, _oplog: log, _now: now }); });
  print(/\n *oplogEntries: 8\n +writes: 6\n +bytes: 7\.7 MB\n/.test(w) ? 'ok write head' : w);
  print(/\| shop\.w \| 1 +\| replacementDoc +\| 3\.0 MB \|/.test(w) && /\| shop\.w \| 1 +\| insertDoc +\| 2\.0 MB \|/.test(w) && /\| shop\.w \| 2 +\| oplogUpdatePayload \| 1\.5 MB \|/.test(w) && /\| shop\.w \| 5 +\| insertDoc +\| 1\.2 MB \|/.test(w) && !/other\.c/.test(w) ? 'ok write rows' : w);
  print(w.indexOf('注意：oplogUpdatePayload 是 oplog 里 update 的修改内容，不是写盘的量') >= 0 && w.indexOf('注意：其中 2 次写入在 applyOps 里') >= 0 ? 'ok write notes' : w);
}, ['ok singles', 'ok sums', 'ok minMB', 'ok write head', 'ok write rows', 'ok write notes']);
run('mt.bigops history', function () {
  var bn = 'mtbw' + Math.floor(Math.random() * 1000), bd = db.getSiblingDB(bn), big = new Array(1100 * 1024 + 1).join('y');
  bd.w.insertOne({ _id: 1, b: big }); bd.w.replaceOne({ _id: 1 }, { _id: 1, b: big, v: 2 }); bd.w.updateOne({ _id: 1 }, { $set: { v: 3 } });
  var out = capOut(function () { mt.bigops(bn, { history: true, showCmd: false }); });
  if (hideOk) print(new RegExp('\\| ' + bn + '\\.w \\| 1 +\\| replacementDoc \\| 1\\.1 MB \\|').test(out) && new RegExp('\\| ' + bn + '\\.w \\| 1 +\\| insertDoc +\\| 1\\.1 MB \\|').test(out) && /\n +writes: 3\n/.test(out) ? 'ok oplog sizes' : out);
  else print(out.indexOf('4.4 起才能在服务端算 oplog 条目的大小') >= 0 ? 'ok oplog sizes' : out);
  bd.dropDatabase();
}, ['ok oplog sizes']);
// mt.digest：profiler / 慢日志里最近的记录按集合 + 操作 + 写法汇总（真实的，库名带随机数）；耗时、错误、计划、sampleRate 用 _recs / _lines 直接给记录
run('mt.digest profile', function () {
  var dn = 'mtdg' + Math.floor(Math.random() * 1000), dd = db.getSiblingDB(dn), docs = [];
  for (var i = 0; i < 50; i++) docs.push({ _id: i, a: i, b: 'x' + i, s: i % 2, n: i });
  dd.c.insertMany(docs); dd.c.createIndex({ a: 1 });
  dd.runCommand({ profile: 1, slowms: 0 });
  for (var j = 0; j < 6; j++) dd.c.find({ a: j }).toArray();
  for (var k = 0; k < 3; k++) dd.c.find({ b: 'x' + k }).toArray();
  dd.c.find({ s: 1 }).sort({ n: -1 }).toArray();
  dd.c.find({}).batchSize(10).toArray();                                   // find + getMore
  for (var u = 0; u < 4; u++) dd.c.updateOne({ _id: u }, { $set: { z: u } });
  dd.c.aggregate([{ $match: { a: { $gte: 10 } } }, { $group: { _id: '$s', n: { $sum: 1 } } }]).toArray();
  dd.runCommand({ profile: 0, slowms: 100 });
  var cols = ['op', 'shape', 'sort', 'stages', 'count', 'getMores', 'avgDocs', 'avgReturned', 'docsPerReturned', 'plan'], o = { table: true, cols: cols };
  var out = capOut(function () { mt.digest(dn, o); });
  print(out.indexOf('-- each db: system.profile.find().sort({$natural: -1}).limit(...)') === 0 && /\n *records: \d+\n +groups: \d+\n *totalMs: \d+\n/.test(out) &&
    out.indexOf('── 最近 60 分钟记下来的操作，按集合、操作和写法汇总 ──') >= 0 ? 'ok head' : out);
  print(/\| find +\| \{a: \?\} +\| +\| +\| +6 \| +\| +1 \| +1 \| +1 \| IXSCAN \{ a: 1 \} +\|/.test(out) ? 'ok index' : out);
  print(/\| find +\| \{b: \?\} +\| +\| +\| +3 \| +\| +50 \| +1 \| +50 \| COLLSCAN +\|/.test(out) ? 'ok collscan' : out);
  print(/\| find +\| \{s: \?\} +\| \{n: -1\} \| +\| +1 \|/.test(out) && /\| aggregate \| \{a: \{\$gte: \?\}\} \| +\| \$match, \$group \| +1 \|/.test(out) ? 'ok sort stages' : out);
  print(/\| find +\| \{\} +\| +\| +\| +\d+ \| +[1-9]\d* \|/.test(out) && /\| update +\| \{_id: \?\} +\| +\| +\| +4 \| +\| +1 \|/.test(out) ? 'ok getMore update' : out);
  print(out.indexOf('注意：来源：profiler（' + dn + ' (level 0, slowms 100)') >= 0 && out.indexOf('注意：只统计 profiler / 慢日志记下来的操作：慢于 slowms（现在是 100 毫秒）的') >= 0 ? 'ok notes' : out);
  var up = capOut(function () { mt.digest(dn, { op: 'update', showCmd: false, table: true, cols: ['op', 'count'] }); });
  print(/(^|\n) *records: 4\n +groups: 1\n/.test(up) && /\| update \| +4 \|/.test(up) && !/\| find/.test(up) ? 'ok op' : up);
  var bc = capOut(function () { mt.digest(dn, { sort: 'count', showCmd: false, table: true, cols: ['op', 'shape', 'count'], limit: 1 }); });
  print(/\| op +\| shape +\| count \|\n\+[-+]+\n\| find \| \{a: \?\} \| +6 \|/.test(bc) ? 'ok sort' : bc);
  var bad = capOut(function () { try { mt.digest({ sort: 'ms' }); } catch (e) { print(e.message); } });
  print(bad.indexOf("sort 可以是 'totalMs'（默认，合计耗时最多的在前）") >= 0 ? 'ok bad sort' : bad);
  if (hideOk) {   // 4.4 起是 JSON 日志，不截断
    // 上面开 profiler 时 slowms 是 0，那 6 条也进了慢日志，加上这 2 条
    dd.runCommand({ profile: 0, slowms: 0 }); dd.c.find({ a: 7 }).toArray(); dd.c.find({ a: 8 }).toArray(); dd.runCommand({ profile: 0, slowms: 100 });
    var lg = capOut(function () { mt.digest(dn + '.c', { source: 'log', showCmd: false, table: true, cols: cols }); });
    print(/\| find +\| \{a: \?\} +\| +\| +\| +8 \| +\| +1 \| +1 \| +1 \| IXSCAN \{ a: 1 \} +\|/.test(lg) && lg.indexOf('注意：来源：慢日志') >= 0 ? 'ok log' : lg);
  } else {        // 4.4 之前 getLog 截断长的行（3.6、4.0 是 512 个字符，4.2 是 1024 个），截断的行单独计数
    var big = []; for (var v = 0; v < 300; v++) big.push('value' + v);
    dd.runCommand({ profile: 0, slowms: 0 }); dd.c.find({ b: { $in: big } }).toArray(); dd.runCommand({ profile: 0, slowms: 100 });
    var lt = capOut(function () { mt.digest(dn + '.c', { source: 'log', showCmd: false }); });
    print(/注意：[1-9]\d* 行慢日志被 getLog 截断了（4\.4 之前每行只留前 512 个字符，4\.2 是 1024 个/.test(lt) ? 'ok log' : lt);
  }
  dd.dropDatabase();
}, ['ok head', 'ok index', 'ok collscan', 'ok sort stages', 'ok getMore update', 'ok notes', 'ok op', 'ok sort', 'ok bad sort', 'ok log']);
run('mt.digest injected', function () {
  var now = new Date(), rec = function (ms, cmd, extra) {
    return Object.assign({ ts: now, ns: 'shop.o', op: 'query', command: cmd, millis: ms, keysExamined: 1, docsExamined: 10, nreturned: 2, planSummary: 'IXSCAN { st: 1 }', appName: 'web' }, extra || {});
  };
  var recs = [];
  for (var i = 1; i <= 20; i++) recs.push(rec(i, { find: 'o', filter: { st: 'x' + i } }, i > 15 ? { planSummary: 'COLLSCAN' } : {}));
  recs.push(rec(5, { getMore: 1, collection: 'o' }, { op: 'getmore', originatingCommand: { find: 'o', filter: { st: 'y' } } }));
  recs.push(rec(5, { getMore: 2, collection: 'o' }, { op: 'getmore', originatingCommand: { find: 'o', filter: { st: 'y' } } }));
  recs.push(rec(50, { find: 'o', filter: { st: 'z' }, sort: { t: -1 } }));
  recs.push(rec(30, { q: { _id: 1 }, u: { $set: { a: 1 } } }, { op: 'update', nreturned: null, writeConflicts: 3, ok: 0, errName: 'WriteConflict', errMsg: 'x', planSummary: 'IDHACK' }));
  recs.push(rec(99, { find: 'system.profile', filter: {} }, { ns: 'shop.system.profile' }));
  var cols = ['op', 'shape', 'sort', 'count', 'getMores', 'share%', 'totalMs', 'avgMs', 'p95Ms', 'maxMs', 'avgDocs', 'avgReturned', 'docsPerReturned', 'writeConflicts', 'errors', 'plan'];
  var out = capOut(function () { mt.digest({ showCmd: false, table: true, cols: cols, _recs: recs, _prof: { slowms: 100, sampleRate: 0.5 } }); });
  print(/(^|\n) *records: 24\n +groups: 3\n *totalMs: 300\n/.test(out) ? 'ok head' : out);
  print(/\| find +\| \{st: \?\} +\| +\| +22 \| +2 \| +73\.3 \| +220 \| +10 \| +19 \| +20 \| +10 \| +2 \| +5 \| +\| +\| IXSCAN \{ st: 1 \}, COLLSCAN \|/.test(out) ? 'ok find' : out);
  print(/\| find +\| \{st: \?\} +\| \{t: -1\} \| +1 \| +\| +16\.7 \| +50 \|/.test(out) && /\| update \| \{_id: \?\} +\| +\| +1 \| +\| +10 \| +30 \| .*\| +3 \| WriteConflict 1 \| IDHACK +\|/.test(out) ? 'ok sort update' : out);
  print(/^\| find +\| \{st: \?\} +\| +\| +22 \|/.test(out.split('\n').filter(function (l) { return /^\| (find|update)/.test(l); })[0]) && !/system\.profile/.test(out) ? 'ok order' : out);
  print(out.indexOf('注意：有的写法用了不止一个计划') >= 0 && out.indexOf('慢于 slowms（现在是 100 毫秒）的') >= 0 && out.indexOf('注意：sampleRate 是 0.5：慢操作只记了大约这个比例') >= 0 ? 'ok notes' : out);
  var t0 = now.toISOString().replace('Z', '+0000'), pre = t0 + ' I COMMAND  [conn9] command shop.o appName: "web" command: find { find: "o", filter: { st: "q" }, $db: "shop" } ';
  var lines = [pre + 'planSummary: COLLSCAN keysExamined:0 docsExamined:100 cursorExhausted:1 numYields:0 nreturned:1 reslen:200 locks:{} protocol:op_msg 40ms',
    (pre + 'planSummary: COLLSCAN keysExamined:0 docsExamined:100 locks:{ Global: { acquireCount: { r: 1 } } } ' + new Array(400).join('x')).slice(0, 511),
    JSON.stringify({ t: { $date: now.toISOString() }, s: 'I', c: 'COMMAND', id: 51803, ctx: 'conn9', msg: 'Slow query', attr: { type: 'command', ns: 'shop.o', appName: 'web',
      command: { find: 'o', filter: { st: 'r' }, $db: 'shop' }, planSummary: 'COLLSCAN', keysExamined: 0, docsExamined: 100, nreturned: 1, reslen: 200, durationMillis: 60 } }),
    t0 + ' I NETWORK  [conn9] end connection 127.0.0.1:5000'];
  var lg = capOut(function () { mt.digest({ showCmd: false, table: true, cols: ['op', 'shape', 'count', 'totalMs', 'avgDocs', 'docsPerReturned', 'plan', 'app'], _lines: lines }); });
  print(/\| find \| \{st: \?\} \| +2 \| +100 \| +100 \| +100 \| COLLSCAN \| web \|/.test(lg) && /(^|\n) *records: 2\n/.test(lg) ? 'ok log rows' : lg);
  print(lg.indexOf('注意：1 行慢日志被 getLog 截断了') >= 0 && lg.indexOf('慢于 slowms（现在是 ? 毫秒）的') >= 0 ? 'ok log notes' : lg);
  var none = capOut(function () { mt.digest({ showCmd: false, _recs: [] }); });
  print(none.indexOf('最近 60 分钟没有记下来的操作') >= 0 ? 'ok none' : none);
}, ['ok head', 'ok find', 'ok sort update', 'ok order', 'ok notes', 'ok log rows', 'ok log notes', 'ok none']);
// mt.digest 放大倍数：读按返回条数、写按匹配条数（delete、findAndModify(remove) 按删掉的条数），Σ ÷ Σ，返回 0 条的也算；
// 字段缺的不当 0；upsert 插入的不算；count 没有返回条数不算。sortStage% 只算 find、aggregate、findAndModify
run('mt.digest ratios', function () {
  var now = new Date(), rec = function (ms, op, cmd, x) { return Object.assign({ ts: now, ns: 'shop.o', op: op, command: cmd, millis: ms }, x); };
  var recs = [
    rec(100, 'query', { find: 'o', filter: { a: 1 } }, { keysExamined: 10, docsExamined: 10, nreturned: 2, hasSortStage: true }),
    rec(90, 'query', { find: 'o', filter: { a: 2 } }, { keysExamined: 20, docsExamined: 20, nreturned: 0 }),
    rec(80, 'query', { find: 'o', filter: { a: 3 } }, { keysExamined: 5, nreturned: 5 }),                 // 没有 docsExamined：只进 keys 的比例
    rec(70, 'query', { find: 'o', filter: { z: 1 } }, { keysExamined: 4, docsExamined: 4, nreturned: 0 }),
    rec(60, 'update', { q: { b: 1 }, u: { $set: { c: 1 } } }, { keysExamined: 8, docsExamined: 8, nMatched: 4, nModified: 4 }),
    rec(55, 'update', { q: { b: 2 }, u: { $set: { c: 1 } }, upsert: true }, { keysExamined: 0, docsExamined: 0, nMatched: 0, nModified: 0, upsert: true }),
    rec(50, 'remove', { q: { d: 1 }, limit: 0 }, { keysExamined: 6, docsExamined: 6, ndeleted: 2 }),
    rec(40, 'command', { findAndModify: 'o', query: { k: 1 }, sort: { t: 1 }, remove: true }, { keysExamined: 20, docsExamined: 20, ndeleted: 1, hasSortStage: true }),
    rec(30, 'command', { findAndModify: 'o', query: { k: 1 }, sort: { t: 1 }, update: { $set: { y: 1 } } }, { keysExamined: 3, docsExamined: 3, nMatched: 1, nModified: 1 }),
    rec(20, 'command', { count: 'o', query: { e: 1 } }, { keysExamined: 5, docsExamined: 0 })
  ];
  var cols = ['op', 'shape', 'count', 'keysPerReturned', 'docsPerReturned', 'keysPerMatched', 'docsPerMatched', 'zeroResultOps', 'sortStage%'];
  var out = capOut(function () { mt.digest({ showCmd: false, table: true, cols: cols, _recs: recs }); });
  print(/\| find +\| \{a: \?\} +\| +3 \| +5 \| +15 \| +\| +\| +1 \| +33\.3 \|/.test(out) ? 'ok read' : out);
  print(/\| find +\| \{z: \?\} +\| +1 \| +— \| +— \| +\| +\| +1 \| +0 \|/.test(out) ? 'ok zero total' : out);
  print(/\| update +\| \{b: \?\} +\| +2 \| +\| +\| +2 \| +2 \| +\| +\|/.test(out) && /\| delete +\| \{d: \?\} +\| +1 \| +\| +\| +3 \| +3 \| +\| +\|/.test(out) ? 'ok write' : out);
  print(/\| findAndModify\(remove\) \| \{k: \?\} +\| +1 \| +\| +\| +20 \| +20 \| +\| +100 \|/.test(out) && /\| findAndModify +\| \{k: \?\} +\| +1 \| +\| +\| +3 \| +3 \| +\| +0 \|/.test(out) ? 'ok findAndModify' : out);
  print(/\| count +\| \{e: \?\} +\| +1 \| +\| +\| +\| +\| +\| +\|/.test(out) ? 'ok count' : out);
  print(out.indexOf('注意：放大倍数是 Σ扫描 ÷ Σ分母') >= 0 && out.indexOf('注意：sortStage% 是计划里有阻塞排序（SORT）阶段的样本比例') >= 0 ? 'ok notes' : out);
  var fm = capOut(function () { mt.digest({ op: 'findAndModify', showCmd: false, table: true, cols: ['op', 'count'], _recs: recs }); });
  print(/(^|\n) *records: 2\n/.test(fm) && /findAndModify\(remove\)/.test(fm) ? 'ok op filter' : fm);
}, ['ok read', 'ok zero total', 'ok write', 'ok findAndModify', 'ok count', 'ok notes', 'ok op filter']);
// mt.rsconf：测试用的单节点副本集，一个成员、一票：没有可选的列，也没有提示
run('mt.rsconf', function () { mt.rsconf(); }, [
  '-- rs.conf(); rs.status(); db.adminCommand({getDefaultRWConcern: 1})', 'set: rs0', 'version: ', 'protocolVersion: 1', 'chainingAllowed: true',
  'electionTimeoutMillis: 10000', '| id | host ', '| state   | priority | votes |', '| PRIMARY |        1 |     1 |', '1 row in set'
]);
// mt.elections：测试用的单节点副本集，一个成员一票。最近一次选举和按原因分的次数 4.0 后期版本起才有，3.6 打印一行说明；
// 换主记录只有建好时的那一次，是现在的主节点（有换主的样子在 test/elect.js）
run('mt.elections', function () {
  var hasEm = !!db.serverStatus().electionMetrics, me = rs.status().members.filter(function (x) { return x.self; })[0].name;
  var out = capOut(function () { mt.elections(); });
  print(/set: rs0/.test(out) && /state: PRIMARY/.test(out) && /voters: 1 个有投票权，选主要 1 票/.test(out) ? 'head' : out);
  print(hasEm ? (/── 最近一次选举（这个主节点当选）──/.test(out) && /\| cause +\| called \| successful \|/.test(out) ? 'metrics' : out) :
    (/这个版本没有选举的原因和统计/.test(out) ? 'metrics' : out));
  print(out.indexOf('换主记录用 mt.elections({history: true}) 看') >= 0 ? 'history hint' : out);
  var h = capOut(function () { mt.elections({ history: true, showCmd: false }); });
  print(h.split('\n').some(function (l) { return / 1 \| /.test(l) && l.indexOf(' ' + me + ' | status ') > 0 && /（至今）/.test(l); }) ? 'history' : h);
  print(h.indexOf('换主记录用') < 0 && !/24 小时内换了/.test(h) && h.indexOf('注意：oplog 从') < 0 ? 'no notes' : h);
  // 默认只扫最近 24 小时：命令带 ts 下限；hours: 0 是整个 oplog；范围里没有换主时说明
  var c24 = capOut(function () { mt.elections({ history: true }); }), all = capOut(function () { mt.elections({ history: true, hours: 0 }); });
  print(/find\(\{ts: \{\$gte: Timestamp\(\d+, 0\)\}, op: 'n'/.test(c24) && /── 最近 24 小时的换主（oplog 里成功当选的记录，新的在前）──/.test(c24) ? 'hours 24' : c24);
  print(/find\(\{op: 'n'/.test(all) && /── 换主（整个 oplog 里成功当选的记录，新的在前）──/.test(all) && / 1 \| /.test(all) ? 'hours 0' : all);
  var none = capOut(function () { mt.elections({ history: true, hours: 0.0001, showCmd: false }); });   // 最近 0.36 秒
  print(/这段时间 oplog 里没有换主的记录/.test(none) ? 'none in range' : none);
}, ['head', 'metrics', 'history hint', 'history', 'no notes', 'hours 24', 'hours 0', 'none in range']);
// 刚换主的一小会儿 rs.status 里可能有两个 PRIMARY（旧主节点的心跳还没更新）：自己是主节点时以自己为准，否则取最近当选的
run('mt.elections two primaries', function () {
  var st = rs.status(), self = st.members.filter(function (x) { return x.self; })[0], old = new Date(Date.now() - 3600000);
  st.members.push({ _id: 98, name: 'stale-pri:27017', health: 1, state: 1, stateStr: 'PRIMARY', electionDate: old });
  var a = capOut(function () { mt.elections({ _status: st, showCmd: false }); });
  print(a.indexOf('primary: ' + self.name) >= 0 ? 'self wins' : a);
  var st2 = rs.status(), me2 = st2.members.filter(function (x) { return x.self; })[0];
  me2.state = 2; me2.stateStr = 'SECONDARY';
  st2.members.push({ _id: 97, name: 'new-pri:27017', health: 1, state: 1, stateStr: 'PRIMARY', electionDate: new Date() });
  st2.members.push({ _id: 98, name: 'stale-pri:27017', health: 1, state: 1, stateStr: 'PRIMARY', electionDate: old });
  var b = capOut(function () { mt.elections({ _status: st2, showCmd: false }); });
  print(b.indexOf('primary: new-pri:27017') >= 0 ? 'newest wins' : b);
}, ['self wins', 'newest wins']);
run('mt.shards not mongos', function () { mt.shards(); }, ['mt.shards() 要连 mongos（分片集群的路由）']);   // 分片集群的测试在 test/shard.js
run('mt.balancer not mongos', function () { mt.balancer(); }, ['mt.balancer() 要连 mongos（分片集群的路由）']);
// 用户和自定义角色（这里没开认证；开了认证的情况在 test/auth.js）。测完删掉
(function () {
  var a = db.getSiblingDB('admin'), d = db.getSiblingDB('mtusr');
  var tryIt = function (fn) { try { fn(); return true; } catch (e) { return false; } };
  d.createRole({ role: 'reporter', privileges: [{ resource: { db: 'mtusr', collection: 'orders' }, actions: ['find'] }], roles: [{ role: 'read', db: 'mtusr' }] });
  a.createRole({ role: 'mtmon', privileges: [{ resource: { cluster: true }, actions: ['serverStatus'] }], roles: ['clusterMonitor'] });
  // mechanisms 4.0 起才有：只给 SHA-1
  if (!tryIt(function () { d.createUser({ user: 'app', pwd: 'x', roles: ['readWrite', 'reporter'], mechanisms: ['SCRAM-SHA-1'] }); })) d.createUser({ user: 'app', pwd: 'x', roles: ['readWrite', 'reporter'] });
  d.createUser({ user: 'nobody', pwd: 'x', roles: [] });
  a.createUser({ user: 'mtops', pwd: 'x', roles: ['root'] });
  a.createUser({ user: 'mtmon', pwd: 'x', roles: ['mtmon', { role: 'read', db: 'mtusr' }] });
})();
run('mt.users', function () {
  var out = capOut(function () { mt.users(); });
  print(/-- db\.adminCommand\(\{usersInfo: \{forAllDBs: true\}\}\)/.test(out) && /authorization: disabled/.test(out) ? 'header' : out);
  print(/\| mtmon +\| admin \| mtmon, read@mtusr +\|/.test(out) && /\| mtops +\| admin \| root +\|/.test(out) &&
    /\| app +\| mtusr \| readWrite, reporter \|/.test(out) && /\| nobody +\| mtusr \| +\|/.test(out) ? 'users' : out);
  print(/\| mechanisms +\|/.test(out) === (vmaj >= 4) ? 'mechanisms column right' : out);
  print(/\| mtmon +\| admin \| clusterMonitor \| cluster: serverStatus +\| +1 \|/.test(out) &&
    /\| reporter +\| mtusr \| read +\| mtusr\.orders: find +\| +1 \|/.test(out) ? 'roles' : out);
  print(/注意：没开认证/.test(out) ? 'no auth note' : out);
  print(/注意：能给自己授予任何权限的用户：[^\n]*mtops@admin/.test(out) ? 'power note' : out);
  print(/注意：没有任何角色的用户：nobody@mtusr/.test(out) ? 'no roles note' : out);
  print(/注意：只能用 SCRAM-SHA-1 登录的用户：app@mtusr/.test(out) === (vmaj >= 4) ? 'sha1 note right' : out);
}, ['header', 'users', 'mechanisms column right', 'roles', 'no auth note', 'power note', 'no roles note', 'sha1 note right']);
run('mt.users one db', function () {
  var out = capOut(function () { mt.users(db.getSiblingDB('mtusr'), { showCmd: false }); });
  print(/users: 2\n/.test(out) && /customRoles: 1\n/.test(out) && !/mtops/.test(out) && !/能给自己授予/.test(out) ? 'mtusr only' : out);
}, ['mtusr only']);
(function () {
  var a = db.getSiblingDB('admin'), d = db.getSiblingDB('mtusr');
  d.runCommand({ dropAllUsersFromDatabase: 1 }); d.runCommand({ dropAllRolesFromDatabase: 1 }); a.dropUser('mtops'); a.dropUser('mtmon'); a.dropRole('mtmon');
})();
// 单节点副本集通常没有连出去的连接：要么是空表的提示，要么是表；不该有提示
// mt.pool() 的连接池参数：只在分片集群里显示，只显示当前值；-1 写成未设上限 / 同上，taskExecutorPoolSize 0 = CPU 核数；名字去掉前缀
run('mt.pool params injected', function () {
  var pl = function (o) { return capOut(function () { mt.pool(Object.assign({ showCmd: false }, o)); }); };
  var c = pl({ _sharded: true, _poolParams: { ShardingTaskExecutorPoolMinSize: 1, ShardingTaskExecutorPoolMaxSize: -1, ShardingTaskExecutorPoolMaxConnecting: 2, ShardingTaskExecutorPoolHostTimeoutMS: 300000,
    ShardingTaskExecutorPoolRefreshRequirementMS: 60000, ShardingTaskExecutorPoolRefreshTimeoutMS: 20000, taskExecutorPoolSize: 0, someOtherParam: 5 } });
  print(/\n── 连到其他节点的连接池设置（ShardingTaskExecutorPool\*）──\n *MinSize: 1\n *MaxSize: -1（未设上限）\n *MaxConnecting: 2\n *HostTimeoutMS: 300000 \(5m 0s\)\n *RefreshRequirementMS: 60000 \(1m 0s\)\n *RefreshTimeoutMS: 20000 \(20s\)\n *taskExecutorPoolSize: 0（= CPU 核数）\n/.test(c) &&
    !/ShardingTaskExecutorPoolMinSize:|someOtherParam|used%|default/.test(c) && /注意：ShardingTaskExecutorPool\* 是 mongos（和分片上的 mongod）连到各分片、配置服务器的连接池设置，按“每个连接池、每个主机”生效/.test(c) ? 'ok 3.6 style' : c);
  c = pl({ _sharded: true, _poolParams: { ShardingTaskExecutorPoolMinSize: 1, ShardingTaskExecutorPoolMaxSize: 32767, ShardingTaskExecutorPoolMaxSizeForConfigServers: -1, ShardingTaskExecutorPoolMinSizeForConfigServers: -1 } });
  print(/\n *MaxSize: 32767\n *MaxSizeForConfigServers: -1（同上）\n *MinSizeForConfigServers: -1（同上）\n/.test(c) && !/\n *taskExecutorPoolSize:/.test(c) ? 'ok 8.0 style' : c);
  c = pl({ _sharded: false, _poolParams: { ShardingTaskExecutorPoolMinSize: 1 } });
  print(!/连接池设置|ShardingTaskExecutorPool/.test(c) ? 'ok not sharded' : c);
}, ['ok 3.6 style', 'ok 8.0 style', 'ok not sharded']);
// 普通副本集：用 getCmdLineOpts 判断不是分片集群，不显示连接池参数
run('mt.pool not sharded', function () {
  var c = capOut(function () { mt.pool(); });
  print(/^-- db\.adminCommand\(\{connPoolStats: 1\}\); getCmdLineOpts: sharding\.clusterRole\n/.test(c) && !/getParameter|连接池设置|ShardingTaskExecutorPool/.test(c) ? 'ok' : c);
}, ['ok']);
run('mt.pool', function () {
  var out = capOut(function () { mt.pool(); });
  print(/^-- db\.adminCommand\(\{connPoolStats: 1\}\); getCmdLineOpts: sharding\.clusterRole\n +inUse: \d+\n/.test(out) ? 'header' : out);
  print(/没有连出去的连接|\| host +\|/.test(out) ? 'rows or none' : out);
  print(/注意：/.test(out) ? out : 'no notes');
  print(/slowWaits: \d+/.test(out) === (vmaj >= 7) ? 'slowWaits right' : out);
  out = capOut(function () { mt.pool({ all: true, showCmd: false }); });
  print(/── 各连接池 ──/.test(out) ? 'per pool' : out);
}, ['header', 'rows or none', 'no notes', 'slowWaits right', 'per pool']);
// mt.mem：常驻内存分成几部分，各部分的比例加起来是 100%；测试机内存很空，不该有提示
run('mt.mem', function () {
  var out = capOut(function () { mt.mem(); });
  print(/^-- db\.serverStatus\(\{tcmalloc: 1\}\)[^\n]*\n +memory: [\d.]+ [KMGT]?B\n/.test(out) ? 'header' : out);
  print(/resident: [\d.]+ [KMG]?B \([\d.]+%\)/.test(out) && /cacheMax: [\d.]+ [KMG]?B \([\d.]+%\)/.test(out) && /connections: \d+/.test(out) ? 'resident, cacheMax' : out);
  print(/── 常驻内存的去向 ──/.test(out) && /\| WiredTiger cache +\| +[\d.]+ [KMG]?B \| +[\d.]+% \| 占上限 [\d.]+%，脏数据 [\d.]+% +\|/.test(out) ? 'cache row' : out);
  print(/\| other in use +\|[^\n]*\| 连接 \d+ 个/.test(out) && /\| tcmalloc free +\|[^\n]*\| 页堆 [\d.]+ [KMG]?B，各级缓存 /.test(out) ? 'tcmalloc rows' : out);
  var sum = 0, re = /\| (WiredTiger cache|other in use|tcmalloc free|outside tcmalloc) +\|[^|]+\| +([\d.]+)% \|/g, mm;
  while ((mm = re.exec(out))) sum += Number(mm[2]);
  print(sum > 99 && sum < 101 || (sum > 0 && sum <= 100.1 && !/outside tcmalloc/.test(out)) ? 'shares add up' : sum + '\n' + out);
  print(/注意：/.test(out) ? out : 'no notes');
}, ['header', 'resident, cacheMax', 'cache row', 'tcmalloc rows', 'shares add up', 'no notes']);
// 容器限制 − 常驻内存：看得到限制（memLimitMB 比 memSizeMB 小）才写，两者相等时不写（3.6 / 4.0 看不到容器的限制）
run('mt.mem limit minus resident', function () {
  var res = db.serverStatus().mem.resident, num = function (v) { return v != null && v.toNumber ? v.toNumber() : Number(v); };
  var lim = num(res) + 1024, out = capOut(function () { mt.mem({ showCmd: false, _host: { memSizeMB: 64000, memLimitMB: lim } }); });
  print(/(^|\n) *limitMinusResident: (1(\.\d+)? GB|10\d\d(\.\d+)? MB)（容器限制 [\d.]+ [GM]B − 常驻 [\d.]+ [KMG]B）\n/.test(out) && /注意：limitMinusResident 不是系统实际可用的内存/.test(out) ? 'limit shown' : out);
  var eq = capOut(function () { mt.mem({ showCmd: false, _host: { memSizeMB: 64000, memLimitMB: 64000 } }); });
  print(!/limitMinusResident/.test(eq) && !/memLimit:/.test(eq) ? 'no limit, no line' : eq);
}, ['limit shown', 'no limit, no line']);
// 把缓存上限临时调到可用内存的 90%，看提示；测完调回来
run('mt.mem big cache', function () {
  var a = db.getSiblingDB('admin'), num = function (v) { return v != null && v.toNumber ? v.toNumber() : Number(v); };
  var max = num(a.runCommand({ serverStatus: 1 }).wiredTiger.cache['maximum bytes configured']), sy = a.runCommand({ hostInfo: 1 }).system;
  var avail = Math.min(num(sy.memSizeMB), sy.memLimitMB != null ? num(sy.memLimitMB) : Infinity);
  a.runCommand({ setParameter: 1, wiredTigerEngineRuntimeConfig: 'cache_size=' + Math.round(avail * 0.9) + 'M' });
  var out = capOut(function () { mt.mem({ showCmd: false }); });
  a.runCommand({ setParameter: 1, wiredTigerEngineRuntimeConfig: 'cache_size=' + Math.round(max / 1048576) + 'M' });
  print(/注意：缓存上限占可用内存的 (89|90)\.\d%/.test(out) ? 'big cache note' : out);
  print(num(a.runCommand({ serverStatus: 1 }).wiredTiger.cache['maximum bytes configured']) === max ? 'restored' : 'not restored');
}, ['big cache note', 'restored']);
// mt.cursors：开三个没读完的游标（一个 noCursorTimeout，一个带 comment 的聚合）；4.2 起逐个列出，之前只有计数
var cur42 = vmaj > 4 || (vmaj === 4 && Number(db.version().split('.')[1]) >= 2), curs = [];
(function () {
  var d = db.getSiblingDB('mtcur'), docs = [];
  d.dropDatabase();
  for (var i = 0; i < 50; i++) docs.push({ _id: i, a: i % 5 });
  d.t.insertMany(docs);
  curs.push(d.t.find({ a: { $gte: 0 } }).batchSize(2));
  curs.push((d.t.find().noCursorTimeout ? d.t.find().noCursorTimeout() : d.t.find().addOption(16)).batchSize(2));
  curs.push(d.t.aggregate([{ $match: { a: 1 } }], { cursor: { batchSize: 1 }, comment: 'mtcur report' }));
  curs.forEach(function (c) { c.next(); });
})();
run('mt.cursors', function () {
  var out = capOut(function () { mt.cursors({ ns: 'mtcur', width: 400, maxCol: 0 }); });
  print(/^-- db\.serverStatus\(\)\.metrics\.cursor[^\n]*\n +open: \d+\n +noTimeout: [1-9]\d*\n +pinned: \d+\n +timedOut: \d+\n/.test(out) && /cursorTimeout: 10m 0s\n *sessionTimeout: 30m 0s/.test(out) ? 'header' : out);
  print(/totalOpened: \d+/.test(out) === (vmaj >= 5) ? 'totalOpened right' : out);
  print(/\n *getMore\/s: [\d.]+\n/.test(out) && /opened\/s: [\d.]+/.test(out) === (vmaj >= 5) ? 'ok getMore rate' : out);
  if (cur42) {
    print((out.match(/\| \d+ +\| mtcur\.t +\| +\d+ \| +\d+ \| +\d+ \| +\d+ \|/g) || []).length === 3 && /3 rows in set/.test(out) ? 'three cursors' : out);
    print(/\| noTimeout +\| COLLSCAN \| \{find: t, filter: \{\}\} +\|/.test(out) ? 'noTimeout row' : out);
    print(/\{comment: mtcur report, aggregate: t, pipeline: \[\{\$match: \{a: 1\}\}\]\} +\|/.test(out) ? 'aggregate with comment' : out);
  } else {
    print(/4\.2 之前 \$currentOp 列不出空闲的游标/.test(out) ? 'three cursors\nnoTimeout row\naggregate with comment' : out);
  }
  print(/注意：有 [1-9]\d* 个 noCursorTimeout 的游标/.test(out) ? 'noTimeout note' : out);
}, ['header', 'totalOpened right', 'ok getMore rate', 'three cursors', 'noTimeout row', 'aggregate with comment', 'noTimeout note']);
run('mt.cursors filters', function () {
  var o1 = capOut(function () { mt.cursors({ ns: 'mtcur.other', showCmd: false }); });
  var o2 = capOut(function () { mt.cursors({ ns: 'mtcur', secs: 3600, showCmd: false }); });
  var o3 = capOut(function () { mt.cursors({ ns: 'mtcur.t', showCmd: false }); });
  print(!cur42 || /没有空闲的游标/.test(o1) && /没有空闲的游标/.test(o2) && /mtcur\.t/.test(o3) ? 'filters' : o1 + o2 + o3);
}, ['filters']);
// 空闲超时：把 cursorTimeoutMillis 临时调成 1 秒，开一个游标，等过检查线程（默认 4 秒一次），测完调回来。
// 4.4 之前会被回收，有提示；4.4 起会话里的游标不按它回收，游标还在
run('mt.cursors timed out', function () {
  var a = db.getSiblingDB('admin'), old = a.runCommand({ getParameter: 1, cursorTimeoutMillis: 1 }).cursorTimeoutMillis;
  var reaps = vmaj < 4 || (vmaj === 4 && Number(db.version().split('.')[1]) < 4);
  a.runCommand({ setParameter: 1, cursorTimeoutMillis: 1000 });
  var c = db.getSiblingDB('mtcur').t.find({ a: 4 }).batchSize(2);
  c.next();
  sleep(9000);
  var out = capOut(function () { mt.cursors({ ns: 'mtcur', width: 400, maxCol: 0, showCmd: false }); });
  a.runCommand({ setParameter: 1, cursorTimeoutMillis: old });
  print(/cursorTimeout: 1s/.test(out) && /注意：启动以来有 [1-9]\d* 个游标空闲超过 1s 被回收了/.test(out) === reaps ? 'timed out note right' : out);
  print(!cur42 || /filter: \{a: 4\}/.test(out) === !reaps ? 'session cursor right' : out);
  print(String(a.runCommand({ getParameter: 1, cursorTimeoutMillis: 1 }).cursorTimeoutMillis) === String(old) ? 'restored' : 'not restored');
  db.getSiblingDB('mtcur').dropDatabase();
}, ['timed out note right', 'session cursor right', 'restored']);
// mt.flow：单节点副本集上 flow control 开着、不限流；4.2 之前打印一行（限流时的样子在 test/flow.js）
run('mt.flow', function () {
  var out = capOut(function () { mt.flow({ interval: 0 }); });
  if (cur42) {
    print(/state: PRIMARY\n/.test(out) && /enabled: true\n/.test(out) && /isLagged: false\n/.test(out) && /targetLag: 10s\n/.test(out) && /laggedCount: 0\n/.test(out) ? 'header' : out);
    print(/── 各成员落后主节点 ──/.test(out) && /\| PRIMARY \| +1 \| +0 \| \* +\|/.test(out) && !/注意：/.test(out) ? 'one member, no notes' : out);
  } else print(/flow control 4\.2 起才有/.test(out) ? 'header\none member, no notes' : out);
}, ['header', 'one member, no notes']);
// mt.initialSync：单节点副本集不在初始同步（同步中的样子在 test/isync.js）
run('mt.initialSync', function () { mt.initialSync(); }, [
  '-- db.adminCommand({replSetGetStatus: 1, initialSync: 1}).initialSyncStatus', 'state: PRIMARY', 'sinceStartup: completed 0, failedAttempts 0, failures 0', '这个节点没有在初始同步']);
// mt.concern：单节点副本集、没打开写关注计数（PSA、计数和显式设置的样子在 test/concern.js）
run('mt.concern', function () {
  var out = capOut(function () { mt.concern(); });
  var v44c = vmaj > 4 || (vmaj === 4 && Number(db.version().split('.')[1]) >= 4);
  print((vmaj >= 5 ? /defaultWriteConcern: \{w: majority, wtimeout: 0\} \(implicit\)\n/.test(out) && /defaultReadConcern: \{level: local\} \(implicit\)\n/.test(out) :
    /defaultWriteConcern: \{w: 1, wtimeout: 0\} \(getLastErrorDefaults\)\n/.test(out)) ? 'defaults' : out);
  print(/writeConcern: 没设，用服务端的默认值\n/.test(out) && /readPreference: primary\n/.test(out) ? 'this connection' : out);
  print((v44c ? /写关注没有计数：要在启动时加 --setParameter reportOpWriteConcernCountersInServerStatus=true/.test(out) : /4\.4 之前没有写关注的计数/.test(out)) ? 'no write counts' : out);
  print(/── 读关注的使用次数（启动以来） ──\n\+/.test(out) && !/注意：/.test(out) ? 'read counts, no notes' : out);
}, ['defaults', 'this connection', 'no write counts', 'read counts, no notes']);
run('mt.rsconf versions', function () {
  var conf = rs.conf(), out = capOut(function () { mt.rsconf({ showCmd: false }); });
  print(/term: \d+/.test(out) === (conf.term != null) ? 'term right' : out);
  print(/majorityJournalDefault: true/.test(out) === (conf.writeConcernMajorityJournalDefault === true) ? 'journal right' : out);
  print(/defaultWriteConcern: \{w: majority, wtimeout: 0\} \(implicit\)/.test(out) === (vmaj >= 5) ? 'rwc right' : out);
  print(/\| (arbiter|hidden|delay|tags) /.test(out) || /注意：/.test(out) ? out : 'no optional columns, no notes');
}, ['term right', 'journal right', 'rwc right', 'no optional columns, no notes']);
// mt.rsconf 的提示按 electionMajority / writeMajority 算：writeMajority = min(投票多数, 有投票权的数据节点数)。
// 用 _members 换成各种拓扑的配置（只用来算表和提示）
function rsNotes(members) {
  var out = capOut(function () { mt.rsconf({ showCmd: false, _members: members }); });
  return out.split('\n').filter(function (l) { return /Majority: |注意：|Note: /.test(l); }).map(function (l) { return l.trim(); }).join('\n');
}
function rsD(i, x) { return Object.assign({ _id: i, host: 'd' + i + ':27017', priority: 1, votes: 1 }, x || {}); }
function rsA(i) { return { _id: i, host: 'a' + i + ':27017', arbiterOnly: true, priority: 0, votes: 1 }; }
var rsDl = { priority: 0, hidden: true, secondaryDelaySecs: 3600 };
run('mt.rsconf PSS', function () { print(rsNotes([rsD(0), rsD(1), rsD(2)])); }, ['electionMajority: 2 / 3\nwriteMajority: 2 / 3']);
run('mt.rsconf PSA', function () { print(rsNotes([rsD(0), rsD(1), rsA(2)])); }, [
  'writeMajority: 2 / 2\n注意：有仲裁节点，有投票权的数据节点只有 2 个，w: \'majority\' 的写入要 2 个确认：任何一个数据节点挂掉或者跟不上，majority 写入就等不到确认']);
// 有仲裁节点时写入能容忍的比选举少：写在表头的 tolerance 里，不再单独提示
run('mt.rsconf PSSSA', function () {
  var out = capOut(function () { mt.rsconf({ showCmd: false, _members: [rsD(0), rsD(1), rsD(2), rsD(3), rsA(4)] }); });
  print(/tolerance: 配置：选举还能挂 2 个（按票数 2、按候选人 3），majority 写入还能挂 1 个，数据副本还能挂 3 个；现在：同配置\n/.test(out) && !/注意/.test(out) ? 'tolerance, no notes' : out);
}, ['tolerance, no notes']);
run('mt.rsconf delayed always', function () { print(rsNotes([rsD(0), rsD(1), rsD(2, rsDl), rsA(3)])); }, [
  '注意：有投票权的成员是偶数个（4 个）', '注意：有仲裁节点，有投票权的数据节点只有 3 个，w: \'majority\' 的写入要 3 个确认',
  '注意：延迟成员有投票权（d2:27017）：w: \'majority\' 的写入要 3 个有投票权的数据节点确认，不延迟的只有 2 个，所以每次都要等延迟成员，至少多等 1h 0m']);
run('mt.rsconf delayed later', function () { print(rsNotes([rsD(0), rsD(1), rsD(2), rsD(3), rsD(4, { priority: 0, slaveDelay: 600 })])); }, [
  'writeMajority: 3 / 5\n注意：延迟成员有投票权（d4:27017）：不延迟的数据节点挂掉 2 个后，w: \'majority\' 的写入就要等延迟成员，至少多等 10m 0s']);
run('mt.rsconf non-voting', function () { var x = rsNotes([rsD(0), rsD(1), rsD(2), rsD(3, { votes: 0, priority: 0, secondaryDelaySecs: 60 })]); print(/注意/.test(x) ? x : x + '\nno notes'); }, ['electionMajority: 2 / 3\nwriteMajority: 2 / 3\nno notes']);
run('mt.rsconf en', function () {
  mt.config({ lang: 'en' });
  try { print(rsNotes([rsD(0), rsD(1), rsD(2), rsD(3), rsA(4)])); print(rsNotes([rsD(0), rsD(1), rsD(2), rsD(3, rsDl)])); } finally { mt.config({ lang: 'zh' }); }
}, ["Note: delayed members can vote (d3:27017): once 1 non-delayed data-bearing member is down, w: 'majority' writes wait for a delayed member, at least 1h 0m longer"]);
run('mt.rsconf sim en', function () {
  mt.config({ lang: 'en' });
  try { mt.rsconf({ showCmd: false, _members: [rsD(0), rsD(1), rsA(2)], failures: 1 }); } finally { mt.config({ lang: 'zh' }); }
}, ['tolerance: configured: election can lose 1 (by votes 1, by candidates 1), majority writes can lose 0, data copies can lose 1; now: same as configured',
  '── each member unavailable on its own (failures: 1) ──', '| d0:27017 unavailable ', 'UNAVAILABLE (acks 1 / 2)', '| a2:27017 (arbiter) unavailable ']);
// mt.rsconf 故障模拟：_members 给配置，_status 给 rs.status()（不给时当作都正常），_settings 给 settings，_rwc 给默认读写关注。
// 每一格的期望值按设计文档的规则手算
function rsSim(o) { return capOut(function () { mt.rsconf(Object.assign({ showCmd: false }, o)); }); }
// 真实的 rs.status() 里总有自己那一项（self: true，带 configVersion，3.6～8.0 实测）：这里当作连在第一个 PRIMARY 上，没有 PRIMARY 时连在第一个成员上
function rsSt(ms, st, extra) {
  var r = Object.assign({ ok: 1, members: ms.map(function (x, k) {
    var s = st[k] || (x.arbiterOnly ? 'ARBITER' : k === 0 ? 'PRIMARY' : 'SECONDARY');
    return { _id: x._id, name: x.host, health: s === 'DOWN' ? 0 : 1, stateStr: s === 'DOWN' ? '(not reachable/healthy)' : s, configVersion: 1 };
  }) }, extra || {});
  var me = r.members.filter(function (x) { return x.stateStr === 'PRIMARY'; })[0] || r.members[0];
  if (me) me.self = true;
  return r;
}
// 表格的列宽随内容变：比较时把连续空格当成一个
function rsHas(out, list) {
  var sp = function (x) { return x.replace(/ +/g, ' '); }, o2 = sp(out), miss = list.filter(function (x) { return o2.indexOf(sp(x)) < 0; });
  return miss.length ? 'missing ' + JSON.stringify(miss) + '\n' + out : 'ok';
}
var rsPSS = [rsD(0), rsD(1), rsD(2)], rsPSA = [rsD(0), rsD(1), rsA(2)];
run('mt.rsconf sim PSS', function () {
  print(rsHas(rsSim({ _members: rsPSS }), ['electable: 配置：3（d0:27017、d1:27017、d2:27017）；现在：同配置',
    'tolerance: 配置：选举还能挂 1 个（按票数 1、按候选人 2），majority 写入还能挂 1 个，数据副本还能挂 2 个；现在：同配置']));
}, ['ok']);
run('mt.rsconf sim PSA failures', function () {
  var out = rsSim({ _members: rsPSA, failures: 1 });
  print(rsHas(out, ['tolerance: 配置：选举还能挂 1 个（按票数 1、按候选人 1），majority 写入还能挂 0 个，数据副本还能挂 1 个；现在：同配置', '── 每个成员单独不可用（failures: 1） ──',
    '| 现在                    | OK（3，要 2） | d0:27017、d1:27017 | OK                        | 2      | 1 / 0 / 1 |',
    '| d0:27017 不可用         | OK（2，要 2） | d1:27017           | UNAVAILABLE（确认 1 / 2） | 1      | 0 / — / 0 |',
    '| d1:27017 不可用         | OK（2，要 2） | d0:27017           | UNAVAILABLE（确认 1 / 2） | 1      | 0 / — / 0 |',
    '| a2:27017（仲裁） 不可用 | OK（2，要 2） | d0:27017、d1:27017 | OK                        | 2      | 0 / 0 / 1 |',
    '注意：tolerance 是这个场景下还能再坏几个', '注意：OK 是按配置和票数算的']));
}, ['ok']);
// 现在就不满足时写 UNAVAILABLE 和原因，不写 0
run('mt.rsconf sim PSA secondary down', function () {
  print(rsHas(rsSim({ _members: rsPSA, _status: rsSt(rsPSA, [null, 'DOWN']) }), ['electable: 配置：2（d0:27017、d1:27017）；现在：1（d0:27017）',
    '现在：选举还能挂 0 个（按票数 0、按候选人 0），majority 写入 UNAVAILABLE（确认 1 / 2），数据副本还能挂 0 个']));
}, ['ok']);
// rs.conf() 和 rs.status() 不是同一版配置（两次读取之间 reconfig 了），或者确认不了：现在的选举、majority 写入和场景模拟都写 UNKNOWN，不按计数对照
run('mt.rsconf config version mismatch', function () {
  var st = rsSt(rsPSA, []); st.members[0].configVersion = 2;
  var out = rsSim({ _members: rsPSA, _status: st, failures: 1 });
  var rows = out.split('\n').filter(function (l) { return /^\| (现在|.* 不可用) /.test(l); });
  print(rsHas(out, ['注意：rs.status() 里这个成员的配置版本是 2，rs.conf() 的是 1：两次读取之间配置变了', 'tolerance: 配置：选举还能挂 1 个']) &&
    /现在：选举 UNKNOWN，majority 写入 UNKNOWN/.test(out) && rows.length === 4 && rows.every(function (l) { return /UNKNOWN/.test(l); }) ? 'unknown' : out);
  st = rsSt(rsPSA, []); delete st.members[0].configVersion;
  out = rsSim({ _members: rsPSA, _status: st });
  print(/rs\.status\(\) 里这个成员的配置版本是 \?，rs\.conf\(\) 的是 1/.test(out) ? 'unconfirmed' : out);
  st = rsSt(rsPSA, []); st.members.forEach(function (x) { delete x.self; });
  out = rsSim({ _members: rsPSA, _status: st });
  print(/配置版本是 \?/.test(out) ? 'no self' : out);
}, ['unknown', 'unconfirmed', 'no self']);
run('mt.rsconf sim one electable of 7', function () {
  var ms = [rsD(0)]; for (var i = 1; i < 7; i++) ms.push(rsD(i, { priority: 0 }));
  print(rsHas(rsSim({ _members: ms }), ['tolerance: 配置：选举还能挂 0 个（按票数 3、按候选人 0），majority 写入还能挂 0 个，数据副本还能挂 6 个']));
}, ['ok']);
// 例一：PSA + 有投票权的延迟成员 + votes 0；DELAYED 和 rsDelayAlways 来自同一个函数，严重的排在前面
run('mt.rsconf sim example 1', function () {
  var ms = [rsD(1, { priority: 2 }), rsD(2), rsA(3), rsD(4, { priority: 0, hidden: true, secondaryDelaySecs: 30 }), rsD(5, { priority: 0, votes: 0 })];
  var out = rsSim({ _members: ms, failures: 1 }), rows = out.split('\n').filter(function (l) { return /^\| (现在|.* 不可用) /.test(l); });
  print(rsHas(out, ['| 现在                    | OK（4，要 3） | d1:27017、d2:27017 | DELAYED（要等 d4:27017，30s） | 3（+延迟 1） | 1 / 0 / 2 |',
    '| d1:27017 不可用          | OK（3，要 3） | d2:27017           | UNAVAILABLE（确认 2 / 3）     | 2（+延迟 1） | 0 / — / 1 |',
    '| d4:27017（延迟） 不可用  | OK（3，要 3） | d1:27017、d2:27017 | UNAVAILABLE（确认 2 / 3）     | 3            | 0 / — / 2 |',
    '| a3:27017（仲裁） 不可用  | OK（3，要 3） | d1:27017、d2:27017 | DELAYED（要等 d4:27017，30s） | 3（+延迟 1） | 0 / 0 / 2 |',
    '| d5:27017（votes 0） 不可用 | OK（4，要 3） | d1:27017、d2:27017 | DELAYED（要等 d4:27017，30s） | 2（+延迟 1） | 1 / 0 / 1 |',
    '注意：延迟成员有投票权（d4:27017）：w: \'majority\' 的写入要 3 个有投票权的数据节点确认，不延迟的只有 2 个，所以每次都要等延迟成员，至少多等 30s']));
  print(rows.map(function (l) { return /UNAVAILABLE/.test(l) ? 'U' : /DELAYED/.test(l) ? 'D' : 'O'; }).join(''));
}, ['ok', 'DUUUDD']);
// 例三：一个机房 3 个成员，另一个 1 个，还有一个没有 dc 标签
run('mt.rsconf sim domain', function () {
  var ms = [rsD(1, { tags: { dc: '1' } }), rsD(2, { tags: { dc: '1' } }), rsD(3, { tags: { dc: '1' } }), rsD(4, { tags: { dc: '2' } }), rsD(5)];
  var out = rsSim({ _members: ms, domain: 'dc', maxCol: 80 });
  print(rsHas(out, ['── 每个故障域整体不可用（domain: dc） ──', '| 1 不可用（d1:27017、d2:27017、d3:27017） | UNAVAILABLE（2，要 3） | d4:27017、d5:27017 | UNAVAILABLE（没有主节点） | 2      | — / — / 1 |',
    '| 2 不可用（d4:27017）', '| d5:27017（没有 dc 标签） 不可用 | OK（4，要 3）', '注意：d5:27017 没有 dc 标签，各自单独算一个故障域']));
  print(capOut(function () { mt.rsconf({ _members: [rsD(0, { tags: { rack: 'r1' } }), rsD(1)], domain: 'dc' }); }));
}, ['ok', 'mongotab: 没有成员有 dc 标签；配置里的标签键：rack']);
// P-S-S-S，d3 已经坏了：现在 Quorum 容忍 0，移出配置以后回到 1
run('mt.rsconf sim remove', function () {
  var ms = [rsD(0), rsD(1), rsD(2), rsD(3)];
  print(rsHas(rsSim({ _members: ms, _status: rsSt(ms, [null, null, null, 'DOWN']), remove: 'd3:27017' }), ['electionMajority: 3 / 4 → 2 / 3', 'writeMajority: 3 / 4 → 2 / 3',
    '| 现在             | OK（3，要 3） | d0:27017、d1:27017、d2:27017 | OK            | 3      | 0 / 0 / 2 |',
    '| 移除 d3:27017 后 | OK（3，要 2） | d0:27017、d1:27017、d2:27017 | OK            | 3      | 1 / 1 / 2 |', '注意：结果配置合法；一次 reconfig 就行']));
}, ['ok']);
run('mt.rsconf sim remove invalid', function () {
  print(rsHas(rsSim({ _members: [rsD(0), rsA(1)], remove: 'd0:27017' }), ['INVALID（只剩仲裁节点）', '注意：d0:27017 是现在的主节点：先 rs.stepDown()，再移除']));
  print(rsHas(rsSim({ _members: [rsD(0), rsD(1, { priority: 0 }), rsD(2, { priority: 0 })], remove: 0 }), ['INVALID（不剩 priority > 0 的成员）']));
  print(rsHas(rsSim({ _members: rsPSS, remove: [0, 1, 2] }), ['注意：移除后的配置 MongoDB 不会接受：一个成员都不剩']));
}, ['ok\nok\nok']);
// 4.4 起（rs.status() 有 votingMembersCount）一次 reconfig 只能改变一个投票成员
run('mt.rsconf sim remove two voters', function () {
  var ms = [rsD(0), rsD(1), rsD(2), rsD(3), rsD(4)];
  print(rsHas(rsSim({ _members: ms, _status: rsSt(ms, [], { votingMembersCount: 5, majorityVoteCount: 3, writeMajorityCount: 3 }), remove: ['d0:27017', 'd1:27017'] }),
    ['注意：移除了 2 个投票成员：4.4 起一次 reconfig 只能改变一个投票成员，要分 2 次', '注意：d0:27017 是现在的主节点']));
}, ['ok']);
// 自定义写关注（3.6～8.0 实测）：标签键没了 reconfig 被拒；值不够能改，但写入会失败
run('mt.rsconf sim remove write concern modes', function () {
  var ms = [rsD(0), rsD(1, { priority: 0, votes: 0, tags: { dc: '1' } }), rsD(2, { priority: 0, votes: 0, tags: { dc: '2' } }), rsD(3)], st = { getLastErrorModes: { twoDC: { dc: 2 } } };
  var short = rsSim({ _members: ms, _settings: st, remove: 'd2:27017' });
  print(rsHas(short, ['注意：写关注模式 twoDC 要 2 个不同的 dc 标签值，移除后只剩 1 个：配置能改，但用这个模式的写入会失败']));
  print(short.split('有投票权的成员是偶数个').length - 1);   // 现在已经是偶数个：只提示一次
  print(rsHas(rsSim({ _members: ms, _settings: st, remove: [1, 2] }), ['注意：移除后的配置 MongoDB 不会接受：写关注模式 twoDC 用到的标签 dc 一个成员都没有了']));
}, ['ok\n1\nok']);
// 5.0 起没设过集群默认写关注：PSA 去掉仲裁节点会改变隐含默认写关注，reconfig 被拒（8.0.4 实测）
run('mt.rsconf sim remove implicit write concern', function () {
  print(rsHas(rsSim({ _members: rsPSA, _rwc: { ok: 1, defaultWriteConcernSource: 'implicit' }, remove: 'a2:27017' }),
    ['注意：移除后隐含的默认写关注会从 {w: 1} 变成 {w: majority}：5.0 起这样的 reconfig 会被拒绝']));
  print(/隐含的默认写关注/.test(rsSim({ _members: rsPSA, _rwc: { ok: 1, defaultWriteConcern: { w: 1 }, defaultWriteConcernSource: 'global' }, remove: 'a2:27017' })) ? 'set: no note' : 'cwwc set, no note');
}, ['ok', 'cwwc set, no note']);
// rs.status() 取不到：现在是 UNKNOWN，场景按配置算
run('mt.rsconf sim no status', function () {
  print(rsHas(rsSim({ _members: rsPSS, _status: { ok: 0, codeName: 'Unauthorized' }, failures: 1 }), ['现在：UNKNOWN', '；现在：UNKNOWN',
    '| 配置（rs.status() 取不到） | OK（3，要 2）', '注意：rs.status() 取不到（Unauthorized）：现在的状态不明，场景按配置算']));
}, ['ok']);
// 不在 rs.status() 里 / 配置版本不同 / 认不出的状态：只把有关的项写成范围或 UNKNOWN，并点名
run('mt.rsconf sim unknown member', function () {
  var miss = rsSt(rsPSS, []); miss.members.pop();
  print(rsHas(rsSim({ _members: rsPSS, _status: miss, failures: 1 }), ['现在：2（d0:27017、d1:27017）（可能还有 d2:27017）',
    '现在：选举还能挂 0～1 个（按票数 0～1、按候选人 1～2），majority 写入还能挂 0～1 个，数据副本还能挂 1～2 个', '| 现在                        | OK（2～3，要 2）',
    '| d0:27017 不可用             | UNKNOWN（1～2，要 2） | d1:27017（可能还有 d2:27017）           | UNKNOWN（d2:27017 的能力不明）', '| d2:27017（状态不明） 不可用 | OK（2，要 2）',
    '注意：d2:27017 拿不准']));
  var ver = rsSt(rsPSS, []); ver.members[2].configVersion = 7;
  var odd = rsSt(rsPSS, [null, null, 'STARTUP']);
  print(/注意：d2:27017 拿不准/.test(rsSim({ _members: rsPSS, _status: ver })) && /注意：d2:27017 拿不准/.test(rsSim({ _members: rsPSS, _status: odd })) ? 'version, state' : 'missed');
}, ['ok', 'version, state']);
// RECOVERING 能投票，能不能确认写入要看原因（UNKNOWN）；STARTUP2 能投票、不能确认写入；两者都不算候选人和副本
run('mt.rsconf sim RECOVERING STARTUP2', function () {
  print(rsHas(rsSim({ _members: rsPSS, _status: rsSt(rsPSS, [null, 'RECOVERING']), failures: 1 }), ['现在：选举还能挂 1 个（按票数 1、按候选人 1），majority 写入还能挂 0～1 个，数据副本还能挂 1 个',
    '| d0:27017 不可用 | OK（2，要 2） | d2:27017', 'UNKNOWN（d1:27017 的能力不明）', '| d1:27017 不可用 | OK（2，要 2） | d0:27017、d2:27017 | OK ']));
  print(rsHas(rsSim({ _members: rsPSS, _status: rsSt(rsPSS, [null, null, 'STARTUP2']) }), ['现在：选举还能挂 1 个（按票数 1、按候选人 1），majority 写入还能挂 0 个，数据副本还能挂 1 个']));
}, ['ok\nok']);
// 5.0 起新加的成员初始同步完成前不投票：rs.status() 的投票成员数少几个、STARTUP2 的投票成员正好几个时按新加算；
// 已有成员重新同步时数目对得上，照样投票；对不上就分不出来，写 UNKNOWN
run('mt.rsconf sim newlyAdded', function () {
  var ms = [rsD(0), rsD(1), rsD(2), rsD(3, { priority: 0 })], st2 = [null, null, null, 'STARTUP2'];
  print(rsHas(rsSim({ _members: ms, _status: rsSt(ms, st2, { votingMembersCount: 3, majorityVoteCount: 2, writeMajorityCount: 2 }) }), ['注意：d3:27017 是新加的成员，初始同步完成前不投票',
    '现在：选举还能挂 1 个（按票数 1、按候选人 2），majority 写入还能挂 1 个，数据副本还能挂 2 个']));
  var re = rsSim({ _members: ms, _status: rsSt(ms, st2, { votingMembersCount: 4, majorityVoteCount: 3, writeMajorityCount: 3 }) });
  print(!/新加的成员/.test(re) && re.indexOf('现在：选举还能挂 1 个（按票数 1、按候选人 2），majority 写入还能挂 0 个，数据副本还能挂 2 个') >= 0 ? 'resync votes' : re);
  var m5 = [rsD(0), rsD(1), rsD(2), rsD(3, { priority: 0 }), rsD(4, { priority: 0 })];
  print(rsHas(rsSim({ _members: m5, _status: rsSt(m5, [null, null, null, 'STARTUP2', 'STARTUP2'], { votingMembersCount: 4, majorityVoteCount: 3, writeMajorityCount: 3 }) }),
    ['注意：rs.status() 的投票成员数是 4，配置里是 5，分不出是哪个新加的成员还没同步完', '现在：选举 UNKNOWN，majority 写入 UNKNOWN，数据副本还能挂 2 个']));
}, ['ok', 'resync votes', 'ok']);
// 没有 votingMembersCount：3.6～4.2 本来就没有，按配置算（结论不变）；4.4 起应该有，没有或者不知道服务端版本时认不出新加的成员，写 UNKNOWN。
// 计数对不上（差的数目和 STARTUP2 的投票成员数不一样）也是 UNKNOWN
run('mt.rsconf votes without votingMembersCount', function () {
  var ms = [rsD(0), rsD(1), rsD(2), rsD(3, { priority: 0 })], st2 = [null, null, null, 'STARTUP2'], sim = function (v) { return rsSim({ _members: ms, _status: rsSt(ms, st2), _ver: v }); };
  var same = '现在：选举还能挂 1 个（按票数 1、按候选人 2），majority 写入还能挂 0 个，数据副本还能挂 2 个';
  ['4.0.28', '4.2.24'].forEach(function (v) { var out = sim(v); print(out.indexOf(same) >= 0 && !/UNKNOWN|votingMembersCount/.test(out) ? v + ' unchanged' : out); });
  print(rsHas(sim('4.4.30'), ['注意：服务端是 4.4.30，rs.status() 却没有 votingMembersCount（4.4 起应该有）：看不出新加的成员是不是还在初始同步、暂时不投票，现在的选举和 majority 写入写 UNKNOWN',
    '现在：选举 UNKNOWN，majority 写入 UNKNOWN']));
  print(rsHas(sim(''), ['注意：不知道服务端版本，rs.status() 里也没有 votingMembersCount：', '现在：选举 UNKNOWN，majority 写入 UNKNOWN']));
  print(rsHas(rsSim({ _members: ms, _status: rsSt(ms, st2, { votingMembersCount: 2, majorityVoteCount: 2, writeMajorityCount: 2 }) }), ['注意：rs.status() 的投票成员数是 2，配置里是 4，分不出', '现在：选举 UNKNOWN']));
  var m5 = [rsD(0), rsD(1), rsD(2), rsD(3), rsD(4)];
  print(rsHas(rsSim({ _members: m5, _status: rsSt(m5, []), _ver: '4.4.30', remove: ['d0:27017', 'd1:27017'] }), ['注意：移除了 2 个投票成员：4.4 起一次 reconfig 只能改变一个投票成员，要分 2 次']));
}, ['4.0.28 unchanged', '4.2.24 unchanged', 'ok', 'ok', 'ok', 'ok']);
// 地址很长（IPv6）时只写个数；现在和配置一样时写“同配置”，不重复一遍
run('mt.rsconf sim long hosts', function () {
  var v6 = function (i) { return rsD(i, { host: '[fdbd:dccd:cde2:2002:8b5b:628a:24c8:080' + i + ']:6001', priority: 2 }); };
  var out = rsSim({ _members: [v6(0), v6(1), v6(2)], failures: 1, maxCol: 200, width: 400 });
  print(rsHas(out, ['electable: 配置：3；现在：同配置', 'tolerance: 配置：选举还能挂 1 个（按票数 1、按候选人 2），majority 写入还能挂 1 个，数据副本还能挂 2 个；现在：同配置', '| 3 个 ']));
}, ['ok']);
run('mt.rsconf sim unavailable', function () {
  print(rsHas(rsSim({ _members: rsPSS, unavailable: [1, 2] }), ['── 这些成员不可用（unavailable） ──',
    '| d1:27017、d2:27017 不可用 | UNAVAILABLE（1，要 2） | d0:27017                     | UNAVAILABLE（没有主节点） | 1      | — / — / 0 |']));
}, ['ok']);
run('mt.rsconf sim errors', function () {
  mt.rsconf({ _members: rsPSS, failures: 2 });
  mt.rsconf({ _members: rsPSS, failures: 1, remove: 'd0:27017' });
  mt.rsconf({ _members: rsPSS, unavailable: 'nope:1' });
}, ['mongotab: failures 只能是 1', 'mongotab: 故障模拟一次只能用一个选项（failures、unavailable、remove、domain），给了 failures、remove：请分开跑',
  'mongotab: 找不到成员 nope:1；现有成员：d0:27017 (_id 0)、d1:27017 (_id 1)、d2:27017 (_id 2)']);
// 服务端的多数派计数（4.4 起）和这里算的对照：测试用的单节点副本集上应该一致
run('mt.rsconf sim server counts', function () {
  var out = rsSim({ failures: 1 });
  print(/rs\.status\(\) 的 majorityVoteCount/.test(out) ? out : /── 每个成员单独不可用（failures: 1） ──/.test(out) ? 'counts agree' : out);
}, ['counts agree']);
run('mt.engine cols', function () {
  var out = capOut(function () { mt.engine({ cols: 'checkpoint', interval: 0, showCmd: false }); });
  print(/checkpoint\.count:/.test(out) && !/cache\./.test(out) ? 'only checkpoint' : out);
  var out2 = capOut(function () { mt.engine('cache,checkpoint'); });   // 字符串就是 cols
  print(/cache\.used:/.test(out2) && /checkpoint\.count:/.test(out2) && !/tickets\./.test(out2) ? 'string cols' : out2);
}, ['only checkpoint', 'string cols']);
run('mt.host all', function () { mt.host({ all: true, cols: 'parsed' }); }, ['parsed.replication.']);
run('mt.status', function () { mt.status(); }, ['role: PRIMARY (rs0)', 'ops/s.insert: ', 'connections.current: ']);
run('mt.status totals', function () { mt.status({ interval: 0, cols: 'opcounters' }); }, ['opcounters.insert: ']);
run('mt.status en', function () { mt.config({ lang: 'en' }); mt.idx(); mt.config({ lang: 'zh' }); }, ["mongotab: mt.idx() needs a collection"]);

// mt.check：单独的库里放一对冗余索引；停掉 TTL 线程、fsyncLock 时对应的项要报出来
var ckd = db.getSiblingDB('mtcheck'); ckd.dropDatabase();
ckd.c.insertOne({ a: 1, b: 1 }); ckd.c.createIndex({ a: 1 }); ckd.c.createIndex({ a: 1, b: 1 });
run('mt.check', function () { mt.check({ table: true }); }, [
  '-- serverStatus, currentOp', 'role: PRIMARY (rs0)', 'uptime: ', '| check ', '| 启动警告 ', '| 写入被锁（fsyncLock） | OK ', '| FCV 版本 ', '| 副本集成员 ', '| 复制延迟 ',
  '| oplog 窗口 ', '| 缓存使用率 ', '| 连接数 ', '| 磁盘空间（数据目录） ', '| 冗余索引 ', '| WARN   | 1 个，共 ', '| 没被用过的索引 ', 'INFO', '| 可回收的磁盘空间 '
]);
// 磁盘空间：阈值调到 0 时一定是 CRIT（值是 dbStats 的 fsUsedSize / fsTotalSize）
// 按领域分组：_rows 直接给结果，检验领域状态（最坏的；UNKNOWN、SKIP 另写数量和原因）、下一步（只读命令，按 CHECK_NEXT，L1 / L2 在前，
// 压力大时 L3 注明等缓解后）、结论（有 UNKNOWN 或没执行的 SKIP 时写检查不完整）
run('mt.check domains', function () {
  var rows = [
    { key: 'fsync', status: 'CRIT', value: '已锁', advice: '确认不是备份等有意加的锁后：db.fsyncUnlock()' }, { key: 'queue', status: 'WARN', value: 'writers 6', advice: 'mt.locks()' },
    { key: 'tickets', status: 'OK', value: 'x' }, { key: 'conns', status: 'SKIP', value: '不适用' }, { key: 'txns', status: 'OK', value: 'x' },
    { key: 'cacheUsed', status: 'OK', value: 'x' }, { key: 'lag', status: 'WARN', value: '30s', advice: 'mt.repl()' }, { key: 'oplog', status: 'UNKNOWN', value: 'not authorized' },
    { key: 'startup', status: 'INFO', value: 'x' }, { key: 'fcv', status: 'OK', value: 'x' },
    { key: 'dupIdx', status: 'WARN', value: '1 个', advice: 'mt.dupIdx()' }, { key: 'frag', status: 'SKIP', value: 'quick: true，没查', notRun: true }
  ];
  var out = capOut(function () { mt.check({ quick: true, showCmd: false, _rows: rows }); });
  print(/\| domain +\| check +\| status +\|/.test(out) && /\| 并发 +\| 写入被锁（fsyncLock） \| CRIT +\|/.test(out) && /\| +\| 等锁队列 +\| WARN +\|/.test(out) ? 'ok table' : out);
  var dom = out.split('── 按领域 ──')[1] || '';
  print(/\| 并发 +\| CRIT +\| CRIT 1，WARN 1，OK 1 +\|/.test(dom) && /\| 连接 +\| SKIP +\| SKIP 1 +\| SKIP 1：不适用 +\|/.test(dom) &&
    /\| 复制 +\| WARN +\| WARN 1，UNKNOWN 1 +\| UNKNOWN 1：oplog 窗口（not authorized） +\|/.test(dom) && /\| 实例配置 +\| INFO +\| INFO 1，OK 1 +\|/.test(dom) &&
    /\| 集合 +\| WARN +\| WARN 1，SKIP 1 +\| SKIP 1：quick: true，没查；集合遍历：没做 +\|/.test(dom) ? 'ok domains' : dom);
  var nx = out.split('── 下一步（只读的诊断命令，不会自动执行）──')[1] || '';
  print(/\n  1\. 并发（CRIT）：mt\.ps\(\)，mt\.locks\(\)，mt\.waits\(\)\n  2\. 复制（WARN）：mt\.repl\(\)，mt\.flow\(\)\n  3\. 集合（WARN）：mt\.dupIdx\(\)\n/.test(nx) && !/fsyncUnlock|setParameter/.test(nx) ? 'ok next' : nx);
  print(/检查不完整：2 项没查（UNKNOWN 1），不能据此说没有问题/.test(out) && !/没有发现问题/.test(out) && /CRIT 1，WARN 3，UNKNOWN 1，OK 4，INFO 1，SKIP 2/.test(out) ? 'ok conclusion' : out);
  // 压力大（票据 CRIT）时 L3 的命令注明等缓解后再执行
  out = capOut(function () { mt.check({ quick: true, showCmd: false, _rows: [{ key: 'tickets', status: 'CRIT', value: 'x' }, { key: 'dupIdx', status: 'WARN', value: 'x' }] }); });
  print(/  2\. 集合（WARN）：mt\.dupIdx\(\)（L3，等压力缓解后再执行）\n/.test(out) ? 'ok pressure L3' : out);
  // 建索引推荐 mt.builds()；TTL 超期推荐 mt.ttl({detail: true})（overdueSecs 只有 detail 才有），它是 L3，压力大时同样注明
  out = capOut(function () { mt.check({ quick: true, showCmd: false, _rows: [{ key: 'tickets', status: 'CRIT', value: 'x' }, { key: 'builds', status: 'WARN', value: 'x' }, { key: 'ttlOverdue', status: 'WARN', value: 'x' }] }); });
  print(/  1\. 并发（CRIT）：[^\n]*mt\.builds\(\)/.test(out) && !/mt\.builds\(\)（L3/.test(out) && /  2\. 集合（WARN）：mt\.ttl\(\{detail: true\}\)（L3，等压力缓解后再执行）\n/.test(out) ? 'ok builds ttl next' : out);
  // 全部 OK（不适用的 SKIP 不算没查）：没有发现问题
  out = capOut(function () { mt.check({ quick: true, showCmd: false, _rows: [{ key: 'fsync', status: 'OK', value: 'x' }, { key: 'members', status: 'SKIP', value: '不是副本集' }] }); });
  print(/\n没有发现问题\n/.test(out) && !/下一步|检查不完整/.test(out) ? 'ok all ok' : out);
  // domain + issues：主表按两者过滤，领域和计数按选中的领域、过滤之前算
  out = capOut(function () { mt.check({ quick: true, showCmd: false, issues: true, domain: 'concurrency,replication', _rows: rows }); });
  print(/\| 写入被锁（fsyncLock） \| CRIT/.test(out) && !/\| 读写并发票据 /.test(out) && !/冗余索引/.test(out) && /\| 并发 +\| CRIT +\| CRIT 1，WARN 1，OK 1 +\|/.test(out) &&
    !/\| 集合 +\|/.test(out) && /\nCRIT 1，WARN 2，UNKNOWN 1，OK 1[ \n]/.test(out) ? 'ok domain issues' : out);
  // {group: false}：原来的平铺表，没有 domain 列、按原来的顺序
  out = capOut(function () { mt.check({ quick: true, showCmd: false, group: false, _rows: rows }); });
  print(!/\| domain /.test(out) && !/按领域/.test(out) && /\| 写入被锁（fsyncLock） \| CRIT[^\n]*\n\| 等锁队列 /.test(out) ? 'ok group false' : out);
}, ['ok table', 'ok domains', 'ok next', 'ok conclusion', 'ok pressure L3', 'ok builds ttl next', 'ok all ok', 'ok domain issues', 'ok group false']);
// 名字不对的领域在发任何请求之前报错；不含 collections 时不遍历集合（看服务端的命令计数）；选了 collections 也绕不过压力保护
run('mt.check domain requests', function () {
  var ms = function () { var c = db.serverStatus().metrics.commands, n = function (k) { var v = c[k] ? c[k].total : 0; return v != null && v.toNumber ? v.toNumber() : Number(v); }; return { li: n('listIndexes'), lc: n('listCollections'), rs: n('replSetGetStatus'), gl: n('getLog') }; };
  var b = ms(), out = capOut(function () { try { mt.check({ domain: 'nope' }); } catch (e) { print(e.message); } }), a = ms();
  print(/domain 可以是 'sharding'、'concurrency'、'connections'、'transactions'、'storage'、'replication'、'config'、'collections'（逗号隔开可以选几个），不是 nope/.test(out) && a.rs === b.rs && a.gl === b.gl ? 'ok bad domain' : JSON.stringify([b, a]) + out);
  b = ms(); out = capOut(function () { mt.check({ domain: 'concurrency', showCmd: false }); }); a = ms();
  print(a.li === b.li && a.lc === b.lc && a.rs > b.rs && /\| 并发 /.test(out) && !/\| 集合 /.test(out) ? 'ok no scan' : JSON.stringify([b, a]) + out);
  b = ms(); out = capOut(function () { mt.check({ domain: 'collections', showCmd: false }); }); a = ms();
  print(a.li > b.li ? 'ok scan' : JSON.stringify([b, a]) + out);
  b = ms(); out = capOut(function () { mt.check({ domain: 'collections', showCmd: false, thresholds: { conns: [0, 0] } }); }); a = ms();
  print(a.li === b.li && /\| 集合 +\| TTL 超期 +\| SKIP +\| 服务器压力大（连接数 是 CRIT），没查/.test(out) && /检查不完整：4 项没查/.test(out) ? 'ok pressure' : JSON.stringify([b, a]) + out);
}, ['ok bad domain', 'ok no scan', 'ok scan', 'ok pressure']);
run('mt.check disk', function () {
  var out = capOut(function () { mt.check({ quick: true, thresholds: { disk: [0, 0] }, table: true }); });
  print(/\| 磁盘空间（数据目录） +\| CRIT +\| [\d.]+% \([\d.]+ [KMGT]?B \/ [\d.]+ [KMGT]?B\) +\| mt\.dbs\(\) +\|/.test(out) && out.indexOf('改过的阈值：disk 0 / 0%') >= 0 ? 'ok disk crit' : out);
  print(out.indexOf('没有检查索引、TTL 和可回收的磁盘空间') >= 0 ? 'ok quick note' : out);
}, ['ok disk crit', 'ok quick note']);
run('mt.check problems', function () {
  db.adminCommand({ setParameter: 1, ttlMonitorEnabled: false });
  db.fsyncLock();
  try { mt.check({ quick: true, issues: true, table: true }); } finally { db.fsyncUnlock(); db.adminCommand({ setParameter: 1, ttlMonitorEnabled: true }); }
}, ['| 写入被锁（fsyncLock） | CRIT ', '| TTL 线程 ', '| WARN   | 已停止 ', 'quick: true']);
run('mt.check issues only', function () {
  var o = capOut(function () { mt.check({ issues: true, quick: true }); });
  print(/\| OK\s/.test(o.split('── 按领域 ──')[0]) ? 'has ok' : 'no ok rows');   // 主表里没有 OK 的行（按领域那张表照样列出所有领域）
}, ['no ok rows']);
// 逐个集合的检查只遍历一次，超过 maxColls / budgetMs 就停下，没查到的算 UNKNOWN
run('mt.check maxColls', function () { mt.check({ maxColls: 1, table: true }); }, [
  'per collection (maxColls 1, budgetMs 30000)', '| 冗余索引 ', 'UNKNOWN | 只查了前 1/', ' 个集合（maxColls 1）', "调大 maxColls / budgetMs", '（逐个集合的检查：1/'
]);
run('mt.check budgetMs', function () {
  var out = capOut(function () { mt.check({ budgetMs: 1, table: true }); });
  // 预算从开始列集合算起：1 ms 可能在列集合时就用完了，那时一个集合也没查，只有“没列全”的说明
  print(/只查了前 \d+\/\d+\+? 个集合（budgetMs 1）/.test(out) || /UNKNOWN \| 列集合时用完了 budgetMs/.test(out) ? 'budget hit' : out);
}, ['budget hit']);
// 要读票据的命令都带 maxTimeMS，读票据用完时不会一直等。maxTimeAlwaysTimeOut 让带 maxTimeMS 的命令立刻超时，相当于一直拿不到票据
function timeoutAll(fn) {
  db.adminCommand({ configureFailPoint: 'maxTimeAlwaysTimeOut', mode: 'alwaysOn' });
  try { fn(); } finally { db.adminCommand({ configureFailPoint: 'maxTimeAlwaysTimeOut', mode: 'off' }); }
}
run('timeout mt.dbs', function () { timeoutAll(function () { mt.dbs(); }); }, ['mongotab: listDatabases 没在 10000 ms 内返回（maxTimeMS）：服务器可能很忙，或者读票据用完了']);
run('timeout maxTimeMS 0', function () { timeoutAll(function () { mt.dbs({ maxTimeMS: 0 }); }); }, ['| mtcheck ']);
run('timeout mt.colls', function () { timeoutAll(function () { mt.colls('mtcheck'); }); }, ['mongotab: listCollections 没在 10000 ms 内返回']);
run('timeout mt.oplog', function () { timeoutAll(function () { mt.oplog(); }); }, ['mongotab: find local.oplog.rs 没在 10000 ms 内返回']);
run('timeout mt.users', function () { timeoutAll(function () { mt.users(); }); }, [' 没在 10000 ms 内返回（maxTimeMS）']);
// $currentOp 超时不退回 currentOp 命令再枚举一遍：报出来，不出表（$currentOp 不用读票据，4.4～8.0 实测；超时多半是服务器忙）
run('timeout mt.ps', function () {
  var out = capOut(function () { timeoutAll(function () { mt.ps({ all: true, limit: 1, cols: 'opid' }); }); });
  print(out.indexOf('mongotab: $currentOp 没在 10000 ms 内返回（maxTimeMS）：服务器可能很忙。没有退回 currentOp 命令') >= 0 && !/row in set/.test(out) ? 'ok no fallback' : out);
}, ['ok no fallback']);
// mt.conns() 的 $currentOp 超时：不退回 currentOp 命令（要枚举全部连接，代价差不多），表头照常、后面写原因
run('timeout mt.conns', function () {
  var out = capOut(function () { timeoutAll(function () { mt.conns({ showCmd: false }); }); });
  print(/(^|\n) *current: \d+\n/.test(out) && /\$currentOp 没在 10000 ms 内返回（maxTimeMS）/.test(out) && !/\| client /.test(out) ? 'ok header and reason' : out);
}, ['ok header and reason']);
// mt.conflicts：一个开着的事务改了一条文档，事务外再改同一条（maxTimeMS 300）：一直冲突、重试，最后超时失败。
// profiler（slowms 0）和慢日志里都有这一条，带 writeConflicts 和 MaxTimeMSExpired
run('mt.conflicts quick', function () { mt.conflicts({ quick: true, interval: 0, showCmd: false }); }, ['conflicts: ', 'updated: ', '── 执行中、发生过写冲突的操作 ──']);
if (vmaj >= 4) {
  var cfd = db.getSiblingDB('mtcf'); cfd.dropDatabase(); cfd.c.insertOne({ _id: 1, n: 0 }); cfd.d.insertOne({ _id: 1, n: 0 }); cfd.runCommand({ profile: 1, slowms: 0 });
  var cfs = db.getMongo().startSession();
  cfs.startTransaction();
  cfs.getDatabase('mtcf').getCollection('c').updateOne({ _id: 1 }, { $inc: { n: 1 } });
  cfs.getDatabase('mtcf').getCollection('d').updateOne({ _id: 1 }, { $inc: { n: 1 } });
  try { cfd.runCommand({ update: 'c', updates: [{ q: { _id: 1 }, u: { $inc: { n: 10 } } }], maxTimeMS: 300 }); } catch (e) {}
  try { cfd.runCommand({ findAndModify: 'd', query: { _id: 1 }, update: { $inc: { n: 10 } }, maxTimeMS: 300 }); } catch (e) {}   // 操作类型要分开：findAndModify
  cfs.abortTransaction(); cfs.endSession();
  cfd.runCommand({ profile: 0, slowms: 100 });
  run('mt.conflicts profile', function () { mt.conflicts('mtcf.c', { interval: 0, minutes: 5, table: true }); }, [
    "each db: system.profile.find().sort({$natural: -1})", '── 最近 5 分钟有写冲突的操作（按集合、操作和写法） ──', '| mtcf.c | update | {_id: ?} |   1 |', '| MaxTimeMSExpired 1 |', '| 1 (',
    '冲突集中在：集合 mtcf.c（100%），写法 update {_id: ?}（100%），_id 1 100%', '注意：来源：profiler（mtcf', 'failed 是有冲突、最后也失败了的条数'
  ]);
  run('mt.conflicts log', function () { mt.conflicts('mtcf.c', { interval: 0, source: 'log', showCmd: false, table: true }); }, [
    '| mtcf.c | update | {_id: ?} |   1 |', '| MaxTimeMSExpired 1 |', '注意：来源：慢日志（getLog 只有最近的'
  ]);
  run('mt.conflicts findAndModify', function () { mt.conflicts('mtcf.d', { interval: 0, minutes: 5, showCmd: false, table: true }); }, [
    '| mtcf.d | findAndModify | {_id: ?} |   1 |', '冲突集中在：集合 mtcf.d（100%），写法 findAndModify {_id: ?}（100%），_id 1 100%'
  ]);
  run('mt.conflicts none', function () { mt.conflicts('mtcf.nosuch', { interval: 0, showCmd: false }); }, ['最近 10 分钟记录下来的操作里没有写冲突']);
  run('mt.conflicts en', function () { mt.config({ lang: 'en' }); try { mt.conflicts('mtcf.c', { interval: 0, showCmd: false, table: true }); } finally { mt.config({ lang: 'zh' }); } }, [
    'operations with write conflicts in the last 10 minutes', 'conflicts are concentrated in: collection mtcf.c (100%)'
  ]);
  cfd.dropDatabase();
}
// 4.4 之前 mt.check() 不查 profiler（profile 命令要拿库锁），这一项是 SKIP
var ckProf44 = vmaj > 4 || (vmaj === 4 && Number(db.version().split('.')[1]) >= 4);
run('timeout mt.check quick', function () { timeoutAll(function () { mt.check({ quick: true, table: true }); }); }, [
  '| oplog 窗口 ', '| UNKNOWN | find local.oplog.rs 超过 maxTimeMS（10000 ms）', '| profiler ',
  ckProf44 ? '| UNKNOWN | 没查：前面的 find local.oplog.rs 已经超过 maxTimeMS（10000 ms）' : '| SKIP    | 4.4 之前查 profile 要拿库锁，可能让写入排队',
  '服务器可能很忙或读票据用完了：mt.ps()、mt.status()'
]);
run('timeout mt.explainLog', function () { timeoutAll(function () { mt.explainLog({ find: 'orders', filter: { qty: 2 }, $db: 'mtest' }); }); }, ['mongotab: explain 没在 10000 ms 内返回（maxTimeMS）']);
// 4.4 之前 profile 命令要拿库锁：库上有占着写锁的操作或没提交的事务时，mt.profile() / mt.slow() 不查这个库，mt.check() 不查这一项。
// 用一个没提交的事务（4.0 起）占着 mtxn；4.4 起照常查
if (vmaj >= 4) {
  run('profile: open transaction', function () {
    var xd = db.getSiblingDB('mtxn'); xd.dropDatabase(); xd.c.insertOne({ a: 1 });
    var ses = db.getMongo().startSession(), sc = ses.getDatabase('mtxn').getCollection('c');
    ses.startTransaction();
    sc.insertOne({ b: 1 });
    try {
      var p = capOut(function () { mt.profile('mtxn', { showCmd: false }); }), sl = capOut(function () { mt.slow('mtxn', { showCmd: false }); });
      var ck = capOut(function () { mt.check({ quick: true, table: true }); });
      if (ckProf44) print(!/没查 level|profiler 的设置没查/.test(p + sl) && /\| mtxn \|\s+0 \|/.test(p) && /\| profiler .*\| OK /.test(ck) ? 'read as usual' : p + '\n' + sl + '\n' + ck);
      else print(/注意：这些库没查 level：mtxn: 没提交的事务（开了 \d+s）/.test(p) && /注意：profiler 的设置没查（没提交的事务（开了 \d+s））/.test(sl) &&
        /\| profiler .*\| SKIP .*4\.4 之前查 profile 要拿库锁/.test(ck) ? 'not read' : p + '\n' + sl + '\n' + ck);
    } finally { ses.abortTransaction(); ses.endSession(); }
    xd.dropDatabase();
  }, [ckProf44 ? 'read as usual' : 'not read']);
}
// 4.4 之前：$currentOp 只取到一部分时（getMore 失败、预算用完）也不查 profile，没看到的部分里可能就有占着写锁的操作；4.4 起照常查
run('profile: partial currentOp', function () {
  var p = capOut(function () { mt.profile('mtest', { showCmd: false, _pgOps: { inprog: [], partial: { why: 'getMore', n: 7 } } }); });
  if (ckProf44) print(!/没查 level/.test(p) ? 'read as usual' : p);
  else print(/注意：这些库没查 level：mtest: 正在执行的操作只取到前 7 条（\$currentOp 没读完），不知道库上有没有占着写锁的操作/.test(p) ? 'not read' : p);
}, [ckProf44 ? 'read as usual' : 'not read']);
run('timeout mt.check', function () { timeoutAll(function () { mt.check({ table: true }); }); }, ['| 冗余索引 ', '没查：前面的 find local.oplog.rs', '（有命令超过 maxTimeMS，跳过了逐个集合的检查）']);
run('timeout en', function () { mt.config({ lang: 'en' }); try { timeoutAll(function () { mt.dbs(); }); } finally { mt.config({ lang: 'zh' }); } }, [
  'mongotab: listDatabases did not return within 10000 ms (maxTimeMS): the server may be busy or out of read tickets; mt.ps() and mt.status() need no ticket and still work'
]);
// 缓存、票据、等锁队列、连接数有 CRIT 时，默认跳过逐个集合的检查；{ignorePressure: true}（旧的名字 deep）照样做。用阈值把连接数调成 CRIT
run('mt.check under pressure', function () {
  var out = capOut(function () { mt.check({ thresholds: { conns: [0, 0] }, table: true }); });
  print(/（服务器压力大：连接数 是 CRIT，跳过了逐个集合的检查；mt\.check\(\{ignorePressure: true\}\) 照样做）/.test(out) && /\| 冗余索引 +\| SKIP +\| 服务器压力大（连接数 是 CRIT），没查/.test(out) ? 'skipped' : out);
  out = capOut(function () { mt.check({ thresholds: { conns: [0, 0] }, ignorePressure: true, table: true }); });
  print(/（逐个集合的检查：\d+\/\d+ 个集合）/.test(out) && /冗余索引/.test(out) ? 'ignorePressure runs it' : out);
  out = capOut(function () { mt.check({ thresholds: { conns: [0, 0] }, deep: true, table: true }); });
  print(/（逐个集合的检查：\d+\/\d+ 个集合）/.test(out) && /冗余索引/.test(out) ? 'deep runs it' : out);
}, ['skipped', 'ignorePressure runs it', 'deep runs it']);
// 压力保护：实际执行的是 L3 / L4 的路径时先看一次 serverStatus。用阈值把连接数调成 CRIT（真实的 serverStatus）
var pgo = function (x) { return Object.assign({ thresholds: { conns: [0, 0] } }, x || {}); };
var PG_HEAD = /(^|\n)pressureGuard: conns \d+ \/ \d+ \([\d.]+%\)（CRIT ≥ 0%）\n/;
run('pressure guard stops', function () {
  var out = capOut(function () { mt.frag('mtest', pgo()); });
  print(PG_HEAD.test(out) && /\n +requested: L3 逐个集合的存储统计\n +executed: 没有执行\n( +unknown: .*\n)? +override: 加 \{ignorePressure: true\} 照样执行：只跳过压力保护/.test(out) &&
    !/\| orders /.test(out) && !/getCollectionInfos/.test(out) ? 'stopped' : out);
  out = capOut(function () { mt.frag('mtest', pgo({ ignorePressure: true, showCmd: false })); });
  print(PG_HEAD.test(out) && /executed: 按 \{ignorePressure: true\} 照样执行/.test(out) && !/override:/.test(out) && /\| orders /.test(out) ? 'ignorePressure runs it' : out);
  var calls = {
    colls: function () { mt.colls('mtest', pgo()); }, desc: function () { mt.desc(c, pgo()); }, bigdocs: function () { mt.bigdocs(c, pgo()); },
    cache: function () { mt.cache(pgo()); }, unusedIdx: function () { mt.unusedIdx('mtest', pgo()); }, dupIdx: function () { mt.dupIdx('mtest', pgo()); },
    ttl: function () { mt.ttl('mtest', pgo()); }
  };
  var bad = Object.keys(calls).filter(function (k) { var o2 = capOut(calls[k]); return !PG_HEAD.test(o2) || !/executed: 没有执行/.test(o2) || /\n\+-/.test(o2) || /\n-- /.test(o2); });
  print(bad.length ? 'not stopped: ' + bad.join(', ') : 'all stopped');
}, ['stopped', 'ignorePressure runs it', 'all stopped']);
run('pressure guard falls back', function () {
  var out = capOut(function () { mt.hot(pgo({ history: true, limit: 1 })); });
  print(PG_HEAD.test(out) && /requested: \{history: true\} L3 再读最近 seconds 秒的 oplog/.test(out) && /executed: L2 top 两次、\$currentOp/.test(out) &&
    /-- db\.adminCommand\(\{top: 1\}\)/.test(out) && !/oplog\.rs/.test(out) && !/oplog 里被更新得最多/.test(out) ? 'hot: no oplog' : out);
  out = capOut(function () { mt.bigops(pgo({ history: true })); });
  print(/requested: \{history: true\} L3 /.test(out) && /executed: L2 system\.profile/.test(out) && !/oplog\.rs/.test(out) ? 'bigops: no oplog' : out);
  out = capOut(function () { mt.elections(pgo({ history: true, hours: 0 })); });
  print(/requested: \{history: true, hours: 0\} L4 扫整个 oplog/.test(out) && /executed: L2 rs\.status/.test(out) && !/oplog\.rs/.test(out) ? 'elections: no scan' : out);
  out = capOut(function () { mt.elections(pgo({ history: true })); });
  print(/requested: \{history: true\} L3 再扫最近 hours 小时/.test(out) ? 'elections: L3' : out);
  out = capOut(function () { mt.latency(pgo({ interval: 0 })); });
  print(/requested: L3 serverStatus 两次/.test(out) && /executed: \{quick: true\} L1 只看整台/.test(out) && /-- db\.serverStatus\(\)\.opLatencies，/.test(out) && !/\| mtest\.orders /.test(out) ? 'latency: quick' : out);
  out = capOut(function () { mt.explain(c.find({ 'customer.name': 'Alice' }), pgo({ analyze: true })); });
  print(/requested: \{analyze: true\} L4 真的执行一遍查询/.test(out) && /executed: L2 只取计划/.test(out) && /runCommand\(\{explain: \{find: orders, .*verbosity: 'queryPlanner'\}\)/.test(out) && !/nReturned/.test(out) ? 'explain: plan only' : out);
  out = capOut(function () { mt.explainLog({ find: 'orders', filter: { 'customer.name': 'Alice' }, $db: 'mtest' }, pgo({ analyze: true })); });
  print(/executed: L2 只取计划/.test(out) && /verbosity: 'queryPlanner'/.test(out) ? 'explainLog: plan only' : out);
  // 不是 L3 / L4 的路径不看压力
  out = capOut(function () { mt.hot(pgo({ limit: 1 })); mt.latency(pgo({ quick: true, interval: 0 })); mt.explain(c.find({ 'customer.name': 'Alice' }), pgo()); });
  print(!/pressureGuard/.test(out) ? 'light paths unguarded' : out);
}, ['hot: no oplog', 'bigops: no oplog', 'elections: no scan', 'elections: L3', 'latency: quick', 'explain: plan only', 'explainLog: plan only', 'light paths unguarded']);
run('pressure guard injected', function () {
  var cache = function (used) { return { wiredTiger: { cache: { 'maximum bytes configured': 1000, 'bytes currently in the cache': used, 'tracked dirty bytes in the cache': 0 } } }; };
  // 8.0：票据在 queues.execution；锁队列的单位是个数
  var v8 = { queues: { execution: { read: { out: 0, totalTickets: 10 }, write: { out: 10, totalTickets: 10 } } }, globalLock: { currentQueue: { readers: 0, writers: 60 } }, connections: { current: 5, available: 95 } };
  var out = capOut(function () { mt.frag('mtest', { _pressure: v8, showCmd: false }); });
  print(/^pressureGuard: tickets read 0\/10, write 10\/10（CRIT ≥ 95%）、queue readers 0, writers 60（CRIT ≥ 50）\n/.test(out) && /\n +unknown: cacheUsed、cacheDirty（拿不到，没算）\n/.test(out) ? 'ok 8.0' : out);
  // 7.0 之前：wiredTiger.concurrentTransactions；缓存 96%
  var old = cache(960);
  old.wiredTiger.concurrentTransactions = { read: { out: 1, totalTickets: 128 }, write: { out: 2, totalTickets: 128 } };
  out = capOut(function () { mt.frag('mtest', { _pressure: old, showCmd: false }); });
  print(/^pressureGuard: cacheUsed 96\.0%（CRIT ≥ 95%）\n/.test(out) && /\n +unknown: queue、conns（拿不到，没算）\n/.test(out) ? 'ok old' : out);
  // 拿不到 serverStatus（没权限、超时、网络错误）：UNKNOWN，不说成 CRIT，但和 CRIT 一样处理——不能降级的不执行，能降级的降级；ignorePressure 照样执行
  var noSS = function () { throw new Error('not authorized on admin to execute command { serverStatus: 1 }'); };
  out = capOut(function () { mt.frag('mtest', { _pressure: noSS, showCmd: false }); });
  print(/^pressureGuard: UNKNOWN：serverStatus 失败（not authorized on admin to execute command \{ serverStatus: 1 \}），看不出实例的压力，按 CRIT 一样处理\n/.test(out) &&
    /\n +executed: 没有执行\n/.test(out) && !/unknown: /.test(out) && !/\| orders /.test(out) ? 'ok no check stops' : out);
  out = capOut(function () { mt.latency({ _pressure: noSS, interval: 0, showCmd: false }); });
  print(/^pressureGuard: UNKNOWN：serverStatus 失败/.test(out) && /executed: \{quick: true\} L1 只看整台/.test(out) ? 'ok no check degrades' : out);
  out = capOut(function () { mt.frag('mtest', { _pressure: noSS, ignorePressure: true, showCmd: false }); });
  print(/executed: 按 \{ignorePressure: true\} 照样执行/.test(out) && /\| orders /.test(out) ? 'ok no check forced' : out);
  // 五项一项都拿不到：同样是 UNKNOWN
  out = capOut(function () { mt.frag('mtest', { _pressure: { ok: 1 }, showCmd: false }); });
  print(/^pressureGuard: UNKNOWN：serverStatus 里缓存、票据、锁队列、连接数一项都没有/.test(out) && /executed: 没有执行/.test(out) ? 'ok no fields' : out);
  // 五项都拿到、没有 CRIT：什么都不多打；阈值能调
  var full = function (used) { var d = cache(used); d.wiredTiger.concurrentTransactions = { read: { out: 1, totalTickets: 128 }, write: { out: 0, totalTickets: 128 } }; d.globalLock = { currentQueue: { readers: 0, writers: 0 } }; d.connections = { current: 5, available: 95 }; d.process = 'mongod'; return d; };
  out = capOut(function () { mt.frag('mtest', { _pressure: full(500), showCmd: false }); mt.frag('mtest', { _pressure: full(960), thresholds: { cacheUsed: [97, 99] }, showCmd: false }); });
  print(!/pressureGuard|压力保护/.test(out) && /\| orders /.test(out) ? 'ok quiet' : out);
  // 放行但有本应有却拿不到的项：写明只查了哪几项，照样执行
  out = capOut(function () { mt.frag('mtest', { _pressure: cache(500), showCmd: false }); });
  print(/^pressureGuard: 没到 CRIT：cacheUsed 50\.0%、cacheDirty 0\.0%\n +unknown: tickets、queue、conns（拿不到，没算）：只查了其余几项，不代表实例的压力没问题\n/.test(out) &&
    !/scope: /.test(out) && /\| orders /.test(out) ? 'ok pass unknown' : out);
  // mongos：缓存、票据（8.0 之前还有锁队列）不适用，写在 scope 里，不算 unknown；放行也写明只看了这个 mongos
  var ms = function (ver, cur, q) { var d = { process: 'mongos', version: ver, connections: { current: cur, available: 100 - cur } }; if (q) d.globalLock = { currentQueue: { readers: 0, writers: 0 } }; return d; };
  var SC = '只看了这个 mongos 自己，没看各分片，而这个命令会经 mongos 发到各分片；mongos 上没有 ';
  out = capOut(function () { mt.frag('mtest', { _pressure: ms('4.0.28', 5), showCmd: false }); });
  print(/^pressureGuard: 没到 CRIT：conns 5 \/ 100 \(5\.0%\)\n/.test(out) && out.indexOf('\n        scope: ' + SC + 'cacheUsed、cacheDirty、tickets、queue（queue 8.0 起才有），这几项不适用\n') > 0 &&
    !/unknown: /.test(out) && /\| orders /.test(out) ? 'ok mongos 4.0 pass' : out);
  out = capOut(function () { mt.frag('mtest', { _pressure: ms('8.0.4', 5, true), showCmd: false }); });
  print(/^pressureGuard: 没到 CRIT：queue readers 0, writers 0、conns 5 \/ 100 \(5\.0%\)\n/.test(out) && out.indexOf(SC + 'cacheUsed、cacheDirty、tickets，这几项不适用\n') > 0 && !/unknown: /.test(out) ? 'ok mongos 8.0 pass' : out);
  out = capOut(function () { mt.frag('mtest', { _pressure: ms('8.0.4', 5), showCmd: false }); });
  print(/\n +unknown: queue（拿不到，没算）：只查了其余几项/.test(out) ? 'ok mongos 8.0 no queue' : out);
  out = capOut(function () { mt.frag('mtest', { _pressure: ms('4.0.28', 99), showCmd: false }); });
  print(/^pressureGuard: conns 99 \/ 100 \(99\.0%\)（CRIT ≥ 95%）\n/.test(out) && /executed: 没有执行/.test(out) && !/unknown: /.test(out) && out.indexOf('scope: ' + SC + 'cacheUsed') > 0 ? 'ok mongos crit' : out);
  // mt.conns() 加 localOps 看的就是这个 mongos：放行时不写 scope
  out = capOut(function () { mt.conns({ _pressure: ms('4.0.28', 5), showCmd: false, limit: 1 }); });
  print(!/pressureGuard|scope: 只看了/.test(out) ? 'ok conns local' : out);
  // 不是 WiredTiger 的引擎（mmapv1）：缓存、票据不适用；放行不打，拦下时写在 scope 里
  var mm = function (cur) { return { process: 'mongod', storageEngine: { name: 'mmapv1' }, globalLock: { currentQueue: { readers: 0, writers: 0 } }, connections: { current: cur, available: 100 - cur } }; };
  out = capOut(function () { mt.frag('mtest', { _pressure: mm(5), showCmd: false }); });
  print(!/pressureGuard/.test(out) && /\| orders /.test(out) ? 'ok engine quiet' : out);
  out = capOut(function () { mt.frag('mtest', { _pressure: mm(99), showCmd: false }); });
  print(/\n +scope: 存储引擎是 mmapv1，没有 cacheUsed、cacheDirty、tickets，这几项不适用\n/.test(out) && !/unknown: /.test(out) ? 'ok engine crit' : out);
  // desc / bigdocs 原有的 force 不绕过压力保护
  out = capOut(function () { mt.bigdocs(c, { _pressure: cache(960), force: true }); });
  print(/executed: 没有执行/.test(out) ? 'ok force is not ignorePressure' : out);
}, ['ok 8.0', 'ok old', 'ok no check stops', 'ok no check degrades', 'ok no check forced', 'ok no fields', 'ok quiet', 'ok pass unknown', 'ok mongos 4.0 pass', 'ok mongos 8.0 pass',
  'ok mongos 8.0 no queue', 'ok mongos crit', 'ok conns local', 'ok engine quiet', 'ok engine crit', 'ok force is not ignorePressure']);
// mt.check() 自己的压力几项：serverStatus 里没有时是 UNKNOWN（以前锁队列、连接数按 0 算 OK，票据整行没有）；
// 不是 WiredTiger 时缓存、票据是 SKIP；适用的几项全是 UNKNOWN 时看不出压力，和压力保护一样跳过逐个集合的检查
run('mt.check missing pressure fields', function () {
  var drop = function (ks) { return function (s) { ks.forEach(function (k) { var p = k.split('.'); if (p.length === 2) { if (s[p[0]]) delete s[p[0]][p[1]]; } else delete s[k]; }); return s; }; };
  var row = function (out, name, st, val) { return new RegExp('\\| ' + name + ' +\\| ' + st + ' +\\| ' + val + ' +\\|').test(out); };
  var out = capOut(function () { mt.check({ group: false, quick: true, showCmd: false, domain: 'concurrency,connections,storage', _ssMod: drop(['globalLock', 'connections', 'wiredTiger.concurrentTransactions', 'queues']) }); });
  print(row(out, '读写并发票据', 'UNKNOWN', 'serverStatus 里没有 tickets') && row(out, '等锁队列', 'UNKNOWN', 'serverStatus 里没有 globalLock\\.currentQueue') &&
    row(out, '连接数', 'UNKNOWN', 'serverStatus 里没有 connections') && row(out, '缓存使用率', 'OK', '[\\d.]+%.*') ? 'unknown, not OK' : out);
  out = capOut(function () { mt.check({ group: false, quick: true, showCmd: false, domain: 'concurrency,storage', _ssMod: function (s) { delete s.wiredTiger; delete s.queues; s.storageEngine = { name: 'mmapv1' }; return s; } }); });
  print(row(out, '缓存使用率', 'SKIP', '不是 WiredTiger') && row(out, '读写并发票据', 'SKIP', '不是 WiredTiger') && row(out, '等锁队列', 'OK', 'readers 0, writers 0') ? 'engine skip' : out);
  out = capOut(function () { mt.check({ showCmd: false, maxCol: 0, domain: 'collections,concurrency,connections,storage', _ssMod: drop(['globalLock', 'connections', 'wiredTiger', 'queues']) }); });
  print(/看不出服务器的压力（缓存使用率、缓存脏数据、读写并发票据、等锁队列、连接数 都是 UNKNOWN），没查/.test(out) && /跳过了逐个集合的检查/.test(out) && /检查不完整/.test(out) ? 'all unknown skips walk' : out);
}, ['unknown, not OK', 'engine skip', 'all unknown skips walk']);
run('mt.help pressure line', function () {
  var out = capOut(function () { mt.help('frag'); mt.help('hot'); });
  var ps = capOut(function () { mt.help('ps'); });
  print(/\n  压力大时 +有 CRIT 时不执行；\{ignorePressure: true\} 照样执行\n/.test(out) && /\n  压力大时 +\{history: true\} 时有 CRIT 就不读 oplog/.test(out) &&
    /\n  ignorePressure +true：服务器压力大时也照样执行/.test(out) && !/压力大时/.test(ps) ? 'ok' : out + ps);
}, ['ok']);
run('mt.check no limit', function () {
  var out = capOut(function () { mt.check({ maxColls: 0, budgetMs: 0, table: true }); });
  var m = /（逐个集合的检查：(\d+)\/(\d+) 个集合）/.exec(out);
  print(m && m[1] === m[2] && !/只查了前/.test(out) ? 'all scanned' : out);
}, ['all scanned']);
// 阈值：这一次改、本会话改；值不对时报错，不跑检查
run('mt.check thresholds', function () {
  var dflt = capOut(function () { mt.check({ quick: true, table: true }); });
  var out = capOut(function () { mt.check({ quick: true, table: true, thresholds: { queue: [0, 0], oplog: [0, 0], longOps: [7200, 7200], txns: 90 } }); });
  // 测试实例刚建，oplog 还没写满、时间太短估不出，是 INFO（不看阈值）；等锁队列默认 OK，阈值改成 0 就 CRIT
  print(/oplog 窗口\s*\|\s*INFO\s*\|[^|\n]*还没写满（用了 [\d.]+%），时间太短估不出/.test(dflt) && /oplog 窗口\s*\|\s*INFO/.test(out) ? 'oplog not full' : dflt + out);
  print(/等锁队列\s*\|\s*OK/.test(dflt) && /等锁队列\s*\|\s*CRIT/.test(out) ? 'queue follows' : dflt + out);
  print(/没有超过 60 秒的/.test(dflt) && /没有超过 2 小时的/.test(out) && /开了 90 秒以上/.test(out) ? 'texts follow' : dflt + out);
  print(/改过的阈值/.test(dflt) ? 'default lists changes' : 'default lists none');
  print(out.split('\n').filter(function (l) { return /^改过的阈值/.test(l); }).join('\n'));
}, ['oplog not full', 'queue follows', 'texts follow', 'default lists none',
  '改过的阈值：oplog 0 / 0 小时，queue 0 / 0 个，longOps 7200 / 7200 秒，txns 90 秒']);
run('mt.check bad thresholds', function () {
  var out = capOut(function () {
    mt.check({ thresholds: { lag: 5 } });
    mt.check({ thresholds: { nope: 1 } });
    mt.check({ thresholds: { txns: [1, 2] } });
    mt.check({ thresholds: { lag: [60, 10] } });
    mt.check({ thresholds: { oplog: [3, 24] } });
    mt.check({ thresholds: { conns: [90, 101] } });
    mt.check({ thresholds: { lag: ['10', 60] } });
    mt.check({ thresholds: { lag: [-1, 60] } });
    mt.check({ thresholds: [1] });
  });
  print(out);
  print(/serverStatus|\| check/.test(out) ? 'ran anyway' : 'nothing ran');
}, ['mongotab: lag 要写成 [WARN, CRIT]，如 [10, 60]', 'mongotab: 没有叫 nope 的阈值，可以用：lag、oplog、', 'mongotab: txns 只有 WARN 一档，写一个数，如 30',
  'mongotab: lag 的 WARN 不能大于 CRIT', 'mongotab: oplog 越低越坏，WARN 要大于等于 CRIT', 'mongotab: conns 是百分比，不能超过 100',
  'mongotab: lag 的值要是 ≥ 0 的数字', 'mongotab: thresholds 要写成对象', 'nothing ran']);
run('mt.config checkThresholds', function () {
  mt.config({ checkThresholds: { lag: [30, 300], txns: 120 } });
  mt.config({ checkThresholds: { lag: null, queue: [0, 0] } });   // 按键合并，null 恢复默认
  mt.config();
  try { mt.config({ checkThresholds: { x: 1 } }); } catch (e) { print(e.message); }
  try { mt.check({ quick: true, issues: true, table: true, showCmd: false }); mt.help('check'); } finally { mt.config({ checkThresholds: null }); }
  mt.config();
}, ['"checkThresholds":{"txns":[120],"queue":[0,0]}', 'mongotab: 没有叫 x 的阈值', '| 等锁队列 ', '| CRIT ', '改过的阈值：queue 0 / 0 个，txns 120 秒',
  '阈值（WARN / CRIT；只有一个数的只报 WARN）：', 'queue       0 / 0 个（默认 5 / 50 个）', 'lag         10 / 60 秒', 'oplog 窗口（越低越坏）', '"checkThresholds":null']);
// 查不全时不能显示 OK：用 failCommand 让 aggregate / listDatabases 真的失败（4.0 起才有 failCommand）
var failCmd = function (cmds) {
  try { return db.adminCommand({ configureFailPoint: 'failCommand', mode: 'alwaysOn', data: { failCommands: cmds, errorCode: 2 } }).ok; } catch (e) { return false; }
};
var failOff = function () { try { db.adminCommand({ configureFailPoint: 'failCommand', mode: 'off' }); } catch (e) { } };
var hasFailCmd = failCmd(['mtNoSuchCommand']); failOff();
if (hasFailCmd) {
  run('mt.check aggregate fails', function () {
    failCmd(['aggregate']);
    var out;
    try { out = capOut(function () { mt.check({ table: true }); }); } finally { failOff(); }
    print(/可回收的磁盘空间\s*\|\s*UNKNOWN\s*\|\s*查了 0\/\d+ 个集合，\d+ 个失败/.test(out) ? 'frag unknown' : out);
    print(/可回收的磁盘空间\s*\|\s*OK/.test(out) ? 'frag ok' : 'frag not ok');
    print(/UNKNOWN \d/.test(out) ? 'summary has unknown' : 'summary missing unknown');
  }, ['frag unknown', 'frag not ok', 'summary has unknown']);
  run('mt.check listDatabases fails', function () {
    failCmd(['listDatabases']);
    var out;
    try { out = capOut(function () { mt.check({ issues: true, table: true }); }); } finally { failOff(); }
    // 4.4 之前 profiler 这一项是 SKIP（不列库也不查），{issues: true} 不显示
    (ckProf44 ? ['profiler'] : []).concat(['TTL 超期', '冗余索引', '可回收的磁盘空间']).forEach(function (k) {
      print(new RegExp(k + '\\s*\\|\\s*UNKNOWN').test(out) ? k + ' unknown' : k + ' wrong: ' + out);
    });
  }, (ckProf44 ? ['profiler unknown'] : []).concat(['TTL 超期 unknown', '冗余索引 unknown', '可回收的磁盘空间 unknown']));
  run('mt.frag aggregate fails', function () {
    failCmd(['aggregate']);
    try { mt.frag('mtest', { showCmd: false }); } finally { failOff(); }
  }, ['合计可回收 ']);
} else print('skip failCommand cases: not supported on ' + db.version());
ckd.dropDatabase();
// mt.desc：字段结构；mt.planCache：计划缓存（有两个候选索引的查询才会被缓存）
var dsc = db.getSiblingDB('mtdesc'); dsc.dropDatabase();
dsc.o.insertMany([{ a: 1, s: 'x', n: null, sub: { k: 1 }, arr: [{ q: 1 }], tags: ['t'] }, { a: NumberLong('2'), s: 'y', n: 5, sub: { k: 2, j: true }, arr: [{ q: 2 }] },
  { a: 3, s: 'z', when: new Date(0) }]);
dsc.o.createIndex({ s: 1 }); dsc.o.createIndex({ s: 1, a: 1 });
for (var pi = 0; pi < 3; pi++) dsc.o.find({ s: 'x', a: 1 }).toArray();
run('mt.desc', function () { mt.desc(dsc.o, { table: true }); }, [
  "aggregate([{$sample: {size: 1000}}])", 'ns: mtdesc.o', 'type: collection', 'count: 3', 'avgDoc: ', 'sampled: 3', 'sampledAvg: ', 'sampledBytes: ', 'indexes: _id_, s_1, s_1_a_1',
  '| field ', '| a     | number 67%, long 33% ', '| s     | string ', '| n     | null 50%, number 50% |        |   66.7% |', '| sub.k | number ', '| sub.j | bool ',
  '| arr   | array<object> ', '| arr.q | number ', '| tags  | array<string> ', '[t]', '| when  | date ', '| maxLen |'
]);
run('mt.desc order', function () {
  // 抽样顺序随机，字段顺序要稳定：按在父文档里的平均位置排（when 在第 3 条里排第 4，和 n 一样，按名字排在 n 后面）
  var o = capOut(function () { mt.desc(dsc.o, { cols: 'field', showCmd: false, table: true }); });
  var f = o.split('\n').map(function (l) { var mm = /^\| (\S+)\s+\|$/.exec(l); return mm ? mm[1] : null; }).filter(function (x) { return x && x !== 'field'; });
  print(f.join(','));
}, ['_id,a,s,n,when,sub,sub.k,sub.j,arr,arr.q,tags']);
run('mt.desc depth', function () { mt.desc('mtdesc.o', { depth: 1, cols: 'field', showCmd: false }); }, ['| sub   |']);
// 视图：只有逐条处理的阶段时取前 N 条；管道里（包括它依赖的视图里）有 $group 等时不执行，{force: true} 才抽样
dsc.createView('v1', 'o', [{ $match: { a: { $gte: 1 } } }, { $project: { s: 1 } }]);
dsc.createView('v2', 'o', [{ $group: { _id: '$s', n: { $sum: 1 } } }]);
dsc.createView('v3', 'v2', [{ $match: { n: 1 } }]);
run('mt.desc view', function () { mt.desc(dsc.v1, { table: true }); }, ['aggregate([{$limit: 1000}])', 'type: view (o)', 'sampled: 3', '取的是前 3 条，不是随机抽样']);
run('mt.desc view blocking', function () { mt.desc(dsc.v3); }, ['视图的管道里有 $group：要先读完 o 的全部数据', "mt.desc('o')"]);
run('mt.desc view force', function () { mt.desc(dsc.v2, { force: true, table: true }); }, ['aggregate([{$sample: {size: 1000}}])', 'sampled: 3']);
if (VER[0] >= 5) {
  dsc.createCollection('ts', { timeseries: { timeField: 't' } });
  dsc.ts.insertMany([{ t: new Date(), v: 1 }, { t: new Date(), v: 2 }]);
  run('mt.desc timeseries', function () { mt.desc(dsc.ts, { table: true }); }, ['aggregate([{$limit: 1000}])', 'type: timeseries', '取的是前 2 条']);
}
// 要抽的超过集合的 5% 时 $sample 会扫全表：集合超过 10 万条时不执行
var big = []; for (var bi = 0; bi < 100001; bi++) big.push({ i: bi });
dsc.big.insertMany(big, { ordered: false }); big = null;
run('mt.desc big sample', function () { mt.desc(dsc.big, { sample: 6000 }); }, ['要抽 6000 条，不少于集合 100001 条的 5%：这时 $sample 会扫描全表（', '）再随机排序。少抽一些，如 {sample: 5000}']);
run('mt.desc big sample ok', function () { mt.desc(dsc.big, { sample: 100, showCmd: false, table: true }); }, ['sampled: 100']);
// 抽样保护（#136）：统计不全时取前 N 条（不当成 0）；看不到类型、viewOn 链读不全时不抽；经 mongos 时按每个分片看；
// 提示里写的是 force；ignorePressure 不改变抽样方式（_infos 代替 listCollections，_csDocs 代替 $collStats 的结果）
run('mt.desc sampling guard', function () {
  var d1 = function (o) { return capOut(function () { mt.desc(dsc.o, Object.assign({ table: true }, o)); }); };
  var a = d1({ _csDocs: [{ storageStats: {} }] });
  print(a.indexOf('aggregate([{$limit: 1000}])') >= 0 && a.indexOf('取的是前 3 条，不是随机抽样：拿不到集合的条数和大小') >= 0 && !/\n +count: /.test(a) ? 'ok no stats' : a);
  var z = d1({ _csDocs: [{ storageStats: { count: 0, size: 0 } }] });
  print(z.indexOf('aggregate([{$sample: {size: 1000}}])') >= 0 ? 'ok empty is known' : z);
  var nt = d1({ _infos: function () { return null; } });
  print(nt.indexOf('mongotab: 看不到 mtdesc.o 的类型（listCollections 失败）') >= 0 && nt.indexOf('{force: true}') >= 0 ? 'ok no type' : nt);
  var nf = d1({ _infos: function () { return null; }, force: true });
  print(nf.indexOf('aggregate([{$sample: {size: 1000}}])') >= 0 ? 'ok no type force' : nf);
  var view = function (on) { return [{ name: 'x', type: 'view', options: { viewOn: on, pipeline: [{ $match: {} }] } }]; };
  var br = d1({ _infos: function (nm) { return nm === 'o' ? view('gone') : null; } });
  print(br.indexOf('mongotab: 视图 mtdesc.o 依赖的视图读不全（viewOn 链在 gone 断了') >= 0 ? 'ok chain broken' : br);
  var lp = d1({ _infos: function (nm) { return view(nm); } });
  print(lp.indexOf('mongotab: 视图 mtdesc.o 依赖的视图读不全') >= 0 ? 'ok chain too deep' : lp);
  var sh = function (sz2) { return [{ shard: 'sh1', storageStats: { count: 200000, size: 10 * 1048576 } }, { shard: 'sh2', storageStats: { count: 3000, size: sz2 } }]; };
  var bs = d1({ _csDocs: sh(80 * 1048576) });
  print(bs.indexOf('mongotab: 要抽 1000 条：经 mongos 时每个分片都按 1000 条抽，分片 sh2 只有 3000 条（80.0 MB）') >= 0 && bs.indexOf('如 {sample: 149}') >= 0 ? 'ok per shard' : bs);
  var ok2 = d1({ _csDocs: sh(189000) });
  print(ok2.indexOf('aggregate([{$sample: {size: 1000}}])') >= 0 ? 'ok small shard' : ok2);
  var ip = capOut(function () { mt.desc(dsc.v3, { ignorePressure: true }); });
  print(ip.indexOf('视图的管道里有 $group') >= 0 && ip.indexOf('确定要做就加 {force: true}') >= 0 && ip.indexOf('ignorePressure') < 0 ? 'ok force wording' : ip);
  var bd = capOut(function () { mt.bigdocs(dsc.o, { _csDocs: [{ storageStats: {} }], showCmd: false }); });
  print(bd.indexOf('取的是前 3 条，不是随机抽样：拿不到集合的条数和大小') >= 0 && bd.indexOf('只看了前 3 条：这里没有大文档不代表整个集合没有') >= 0 ? 'ok bigdocs first' : bd);
}, ['ok no stats', 'ok empty is known', 'ok no type', 'ok no type force', 'ok chain broken', 'ok chain too deep', 'ok per shard', 'ok small shard', 'ok force wording', 'ok bigdocs first']);
// 读到 maxBytes 就停（文档很大时抽样也可能读出几个 GB）：每条约 40 B，上限 1000 字节，读到二十多条就停
run('mt.desc maxBytes', function () {
  var out = capOut(function () { mt.desc(dsc.big, { sample: 100, maxBytes: 1000, showCmd: false, table: true }); });
  var m2 = /sampled: (\d+)/.exec(out);
  print(m2 && Number(m2[1]) > 0 && Number(m2[1]) < 100 && /注意：读到 \d+ B 就停了（maxBytes），只分析了 \d+ 条，不是 100 条/.test(out) ? 'capped' : out);
}, ['capped']);
run('mt.planCache', function () { mt.planCache('mtdesc.o', { table: true }); }, ['| shape ', '| plan ', '{s: x, a: 1}', 'IXSCAN']);
run('mt.planCache hash none', function () { mt.planCache(dsc.o, { hash: 'NOPE' }); }, ['Empty set']);
// mt.desc 的 maxLen：抽到的最长的数组；没有数组的集合不显示这一列
run('mt.desc maxLen', function () {
  dsc.arrs.insertMany([{ x: [1, 2, 3, 4, 5] }, { x: [1] }, { y: 1 }]);
  var a = capOut(function () { mt.desc(dsc.arrs, { showCmd: false, table: true }); }), b = capOut(function () { mt.desc(dsc.big, { sample: 5, showCmd: false, table: true }); });
  var o0 = capOut(function () { mt.desc(dsc.o, { showCmd: false, table: true }); });
  print(/\| x +\| array<number> \| +5 \|/.test(a) && /\| arr +\| array<object> +\| +1 \|/.test(o0) && /\| s +\| string +\| +\|/.test(o0) ? 'ok longest' : a + '\n' + o0);
  print(b.indexOf('maxLen') < 0 ? 'ok no arrays' : b);
}, ['ok longest', 'ok no arrays']);
// mt.bigdocs：29 条 1 KB 和 1 条 9 MB 的文档，要抽的比集合多时 $sample 全部取回（集合小，没有拦），结果是确定的
run('mt.bigdocs', function () {
  var bn = 'mtbd' + Math.floor(Math.random() * 1000), bd = db.getSiblingDB(bn), kb = new Array(1001).join('k');
  for (var i = 0; i < 29; i++) bd.c.insertOne({ _id: i, s: kb });
  bd.c.insertOne({ _id: 'big', s: new Array(9 * 1048576 + 1).join('B') });
  var out = capOut(function () { mt.bigdocs(bn + '.c'); });
  var v44 = hideOk;
  print(out.indexOf("-- db.getSiblingDB('" + bn + "').getCollection('c').aggregate([{$sample: {size: 200}}" + (v44 ? ", {$project: {_id: 1, size: {$bsonSize: '$$ROOT'}}}])" : '])，4.4 之前没有 $bsonSize')) === 0 ? 'ok cmd' : out);
  print(/\n +count: 30\n/.test(out) && /\n +sampled: 30\n/.test(out) && /\n +sampleMax: 9\.0 MB\n/.test(out) && /\n +p50: (1\.0 KB|10\d\d B)\n/.test(out) && /\n +p95: (1\.0 KB|10\d\d B)\n/.test(out) ? 'ok head' : out);
  print(/\| 0–16 KB +\| +29 \| +96\.7 \|/.test(out) && /\| 8–16 MB +\| +1 \| +3\.3 \|/.test(out) && /\| 1–8 MB +\| +0 \| +0 \|/.test(out) ? 'ok dist' : out);
  print(/\| big +\| 9\.0 MB \| 超过 8 MB，离 16 MB 的上限不远了 \|/.test(out) && out.indexOf('注意：sampleMax、p95 只是抽到的这些里的') >= 0 ? 'ok top' : out);
  var mk = capOut(function () { mt.bigdocs(bn + '.c', { minKB: 512, showCmd: false }); });
  print(mk.indexOf('── 抽到的 512.0 KB 以上的文档 ──') >= 0 && /\| big \| 9\.0 MB \|/.test(mk) && !/\| 3 +\| 1\.0 KB/.test(mk) ? 'ok minKB' : mk);
  var bc = capOut(function () { mt.bigdocs(bn + '.c', { maxBytes: 100 * 1024, showCmd: false }); });
  print(/\n +sampled: 1\n/.test(bc) && bc.indexOf('注意：按平均大小只抽了 1 条（要的是 200 条）') >= 0 ? 'ok byCap' : bc);
  // 视图取前几条（按插入顺序）：第一条就是 9 MB，到了 maxBytes 就停
  bd.vb.insertOne({ _id: 'first', s: new Array(2 * 1048576 + 1).join('B') }); for (var j = 0; j < 5; j++) bd.vb.insertOne({ _id: j });
  bd.createView('v', 'vb', []);
  var vv = capOut(function () { mt.bigdocs(bn + '.v', { maxBytes: 1048576, showCmd: false }); });
  print(/\n +sampled: 1\n/.test(vv) && vv.indexOf('注意：取的是前 1 条，不是随机抽样') >= 0 && vv.indexOf('注意：抽到的加起来 2.0 MB，到了 maxBytes（1.0 MB）就停了，只有 1 条，不是 200 条') >= 0 ? 'ok capped' : vv);
  print(/集合 .*\.nope 不存在/.test(capOut(function () { mt.bigdocs(bn + '.nope'); })) ? 'ok missing' : 'missing?');
  // $sample 偏向大文档：抽到的平均比全集合的平均大很多时提示（用 _sizes 直接给抽到的大小）
  var bi = capOut(function () { mt.bigdocs(bn + '.c', { showCmd: false, _sizes: [1048576, 1048576, 1024, 1024] }); });
  print(/注意：抽到的平均（512\.5 KB）是全集合平均（\d+\.\d KB）的 \d+(\.\d)? 倍：\$sample 偏向大文档/.test(bi) ? 'ok biased' : bi);
  print(out.indexOf('偏向大文档') < 0 ? 'ok not biased' : out);
  bd.dropDatabase();
}, ['ok cmd', 'ok head', 'ok dist', 'ok top', 'ok minKB', 'ok byCap', 'ok capped', 'ok missing', 'ok biased', 'ok not biased']);
run('mt.desc missing', function () { mt.desc('nope_no_such'); }, ['mongotab: 集合 test.nope_no_such 不存在']);
dsc.dropDatabase();
// 输出安全（#135）：showCmd 里的名字是 JS 字面量，复制出去求值得到的正是原来的名字；数据里的控制字符写成转义
run('showCmd: names as JS literals, control chars escaped', function () {
  var nm = "q'u\"o\\te\x1bx";
  tdb.getCollection(nm).insertOne({ a: 1 });
  var out = capOut(function () { mt.idx('mtest.' + nm); });
  var lit = /getCollection\(('(?:[^'\\]|\\.)*')\)/.exec(out);
  print(out.indexOf('\x1b') < 0 && lit && eval(lit[1]) === nm ? 'ok literal' : JSON.stringify(out));
  tdb.getCollection(nm).drop();
  var ex = capOut(function () { mt.explainLog({ find: 'orders', filter: { remark: 'x\x1b[2J' } }, { db: 'mtest' }); });
  print(ex.indexOf('\x1b') < 0 && ex.indexOf('x\\u001b[2J') >= 0 ? 'ok cmd line' : JSON.stringify(ex));
}, ['ok literal', 'ok cmd line']);
run('reload', function () { load('mongotab.js'); t([{ ok: 1 }]); }, ['MongoTab ' + mt.version, '| ok |']);

// mt.check() 在 mongos 上：_mongos 注入 serverStatus、connPoolStats、listShards、config.mongos、balancerStatus、getLog、$currentOp，
// 不连真实的 mongos（真实的见 test/shard.sh）。行取 [status, value, advice]
var msT0 = new Date(Date.UTC(2026, 11, 5, 8, 0, 0)), msSec = Math.floor(msT0.getTime() / 1000);
function msRs(set, n, down, prim) {   // n 个成员，前 down 个连不上；prim = false 时没有主节点
  var hs = [];
  for (var i = 0; i < n; i++) hs.push({ addr: set + '-' + i + ':27017', ok: i >= down, ismaster: prim !== false && i === down });
  return { hosts: hs };
}
function msBase() {
  return {
    ss: { ok: 1, host: 'mongos1:27017', version: '4.0.28', process: 'mongos', uptime: 86400, localTime: msT0,
      connections: { current: 10, available: 990 },
      sharding: { configsvrConnectionString: 'cfg/cfg-0:27017,cfg-1:27017,cfg-2:27017', lastSeenConfigServerOpTime: { ts: Timestamp(msSec - 3, 1), t: 1 } },
      shardingStatistics: { catalogCache: { numActiveFullRefreshes: 0, numActiveIncrementalRefreshes: 0, countStaleConfigErrors: 7, countFailedRefreshes: 0, totalRefreshWaitTimeMicros: 2600000 } } },
    pool: { ok: 1, replicaSets: { cfg: msRs('cfg', 3, 0), sh1: msRs('sh1', 3, 0), sh2: msRs('sh2', 3, 0) } },
    listShards: [{ _id: 'sh1', host: 'sh1/sh1-0:27017,sh1-1:27017,sh1-2:27017' }, { _id: 'sh2', host: 'sh2/sh2-0:27017,sh2-1:27017,sh2-2:27017' }],
    mongos: [{ _id: 'mongos1:27017', ping: new Date(msT0.getTime() - 5000), mongoVersion: '4.0.28' }, { _id: 'mongos2:27017', ping: new Date(msT0.getTime() - 8000), mongoVersion: '4.0.28' }],
    balancer: { ok: 1, mode: 'full', inBalancerRound: false },
    log: [],
    ops: { inprog: [] },
    changelog: { docs: [], capped: false },
    cs_chunks: { ok: 1, count: 10, size: 2372 }, cs_collections: { ok: 1, count: 2 },
    cs_changelog: { ok: 1, count: 21, size: 7350, maxSize: 209715200 },
    locks: [], lockpings: []
  };
}
function msSim(x, opts) {
  x = x || {};
  var m = Object.assign(msBase(), x);
  if (x.ssX) m.ss = Object.assign(msBase().ss, x.ssX);
  delete m.ssX;
  return capOut(function () { mt.check(Object.assign({ showCmd: false, maxCol: 0 }, opts || {}, { _mongos: m })); });
}
function msRow(out, name) {
  var l = out.split('\n').filter(function (x) { return x.indexOf('| ' + name + ' ') >= 0; })[0];
  if (!l) return 'no row ' + name;
  var c = l.split('|').slice(1, -1).map(function (v) { return v.trim(); });
  return c.slice(-3).join(' | ').replace(/\s+$/, '');
}
function msWant(out, want, not) {
  var bad = [];
  Object.keys(want).forEach(function (k) { var r = msRow(out, k); if (r !== want[k]) bad.push(k + ': got ' + JSON.stringify(r) + ' want ' + JSON.stringify(want[k])); });
  (not || []).forEach(function (x) { if (out.indexOf(x) >= 0) bad.push('unexpected ' + x); });
  return bad.length ? bad.join('\n') + '\n' + out : 'ok';
}
var msTmo = function () { return new Error('operation exceeded time limit'); };
mt.config({ lang: 'zh' });   // 前面有的测试留下了 en
run('mt.check on mongos: healthy', function () {
  var out = msSim();
  print(msWant(out, {
    '配置服务器': 'OK | cfg：3/3 个成员连得上，有主节点，3s 前通信过 |',
    '分片': 'OK | 2 个分片，都有主节点 |',
    '路由表刷新': 'OK | 启动以来 StaleConfig 7 次，失败 0 次，等了 3s |',
    '其他 mongos': 'OK | 2 个在 ping |',
    '均衡器': 'OK | full |',
    '配置服务器成员数': 'OK | 3 个成员 |',
    '近 24 小时的迁移': 'OK | 没有迁移 |',
    '元数据规模': 'INFO | chunks 10（2.3 KB）；collections 2；changelog 7.2 KB / 200.0 MB |',
    '分布式锁': 'OK | 没有持有中的 |',
    '长时间运行的操作': 'OK | 没有超过 60 秒的 |',
    '连接数': 'OK | 10 / 1000 (1.0%) | mt.conns()',
    '长事务': 'SKIP | 4.2 起才能经 mongos 开事务 |',
    '启动警告': 'OK | 没有 |'
  }, ['| FCV 版本', '| 缓存使用率', '| 磁盘空间', '| TTL 线程', '| oplog', '| 副本集成员', '集合遍历', '检查不完整']));
  print(/role: mongos/.test(out) ? 'role' : out);
  print(out.indexOf('mongos 上只看这个 mongos 自己') >= 0 ? 'scope' : out);
  print(/没有发现问题\nOK 11，INFO 1，SKIP 1$/.test(out) ? 'summary' : out);
}, ['ok', 'role', 'scope', 'summary']);
run('mt.check on mongos: shards', function () {
  var pool = { ok: 1, replicaSets: { cfg: msRs('cfg', 3, 0), sh1: msRs('sh1', 2, 2), sh2: msRs('sh2', 3, 1, false), sh3: msRs('sh3', 3, 1) } };
  var ls = ['sh1', 'sh2', 'sh3', 'sh4'].map(function (n) { return { _id: n, host: n + '/' + n + '-0:27017' }; });
  var out = msSim({ pool: pool, listShards: ls });
  print(msWant(out, { '分片': 'CRIT | 4 个分片：sh1 都连不上；sh2 没有主节点；sh3 有 1/3 个成员连不上；sh4 没有监视信息 | mt.pool()；到这个分片上看 mt.repl()' }));
  print(out.indexOf('分片集群（CRIT）：mt.pool()，mt.shards()') >= 0 ? 'next' : out);
  // 只有一个成员连不上：WARN；有没监视的：UNKNOWN，且写“检查不完整”
  out = msSim({ pool: { ok: 1, replicaSets: { cfg: msRs('cfg', 3, 0), sh1: msRs('sh1', 3, 1), sh2: msRs('sh2', 3, 0) } } });
  print(msRow(out, '分片'));
  out = msSim({ pool: { ok: 1, replicaSets: { cfg: msRs('cfg', 3, 0), sh1: msRs('sh1', 3, 0) } } });
  print(msRow(out, '分片'));
  print(/检查不完整：1 项没查/.test(out) ? 'incomplete' : out);
}, ['ok', 'next', 'WARN | 2 个分片：sh1 有 1/3 个成员连不上 | mt.pool()；到这个分片上看 mt.repl()', 'UNKNOWN | 2 个分片：sh2 没有监视信息 | mt.pool()', 'incomplete']);
run('mt.check on mongos: config servers down', function () {
  // 配置服务器的成员都连不上：不读 listShards、config.mongos、balancerStatus（给的是会出错的值，读了就会露出来），分片取自 connPoolStats
  var out = msSim({ ssX: { sharding: { configsvrConnectionString: 'cfg/cfg-0:27017', lastSeenConfigServerOpTime: { ts: Timestamp(msSec - 50, 1), t: 1 } } },
    pool: { ok: 1, replicaSets: { cfg: msRs('cfg', 3, 3), sh1: msRs('sh1', 3, 0), sh2: msRs('sh2', 3, 0) } },
    listShards: new Error('listShards was read'), mongos: new Error('config.mongos was read'), balancer: new Error('balancerStatus was read'),
    changelog: new Error('changelog was read'), cs_chunks: new Error('collStats was read'), locks: new Error('config.locks was read') });
  print(msWant(out, {
    '配置服务器': 'CRIT | cfg：0/3 个成员连得上，没有主节点，50s 前通信过 | mt.pool()；到配置服务器上看 mt.repl()',
    '近 24 小时的迁移': 'UNKNOWN | 没查：配置服务器的成员都连不上 |',
    '元数据规模': 'UNKNOWN | 没查：配置服务器的成员都连不上 |',
    '分布式锁': 'UNKNOWN | 没查：配置服务器的成员都连不上 |',
    '分片': 'OK | 2 个分片，都有主节点（没读到 listShards，分片取自 connPoolStats） |',
    '其他 mongos': 'UNKNOWN | 没查：配置服务器的成员都连不上 |',
    '均衡器': 'UNKNOWN | 没查：配置服务器的成员都连不上 |'
  }, ['was read']));
  print(out.indexOf('分片集群（CRIT）：mt.pool()，mt.log()') >= 0 ? 'next' : out);
}, ['ok', 'next']);
run('mt.check on mongos: config lag and members', function () {
  var lag = function (sec, opts) { return msRow(msSim({ ssX: { sharding: { configsvrConnectionString: 'cfg/cfg-0:27017', lastSeenConfigServerOpTime: { ts: Timestamp(msSec - sec, 1), t: 1 } } } }, opts), '配置服务器'); };
  print(lag(45));
  print(lag(150));
  print(lag(15, { thresholds: { cfgLag: [10, 20] } }));
  // 时钟差：配置服务器的时间比本机快，不写成负数
  print(lag(-5));
  print(msRow(msSim({ pool: { ok: 1, replicaSets: { cfg: msRs('cfg', 3, 1), sh1: msRs('sh1', 3, 0), sh2: msRs('sh2', 3, 0) } } }), '配置服务器'));
  print(msRow(msSim({ pool: { ok: 1, replicaSets: { cfg: msRs('cfg', 3, 0, false), sh1: msRs('sh1', 3, 0), sh2: msRs('sh2', 3, 0) } } }), '配置服务器'));
  print(msRow(msSim({ ssX: { sharding: {} } }), '配置服务器'));
}, ['WARN | cfg：3/3 个成员连得上，有主节点，45s 前通信过 | mt.pool()；到配置服务器上看 mt.repl()',
  'CRIT | cfg：3/3 个成员连得上，有主节点，2m 30s 前通信过 |', 'WARN | cfg：3/3 个成员连得上，有主节点，15s 前通信过 |', 'OK | cfg：3/3 个成员连得上，有主节点，0s 前通信过 |',
  'WARN | cfg：2/3 个成员连得上，有主节点，3s 前通信过 |', 'CRIT | cfg：3/3 个成员连得上，没有主节点，3s 前通信过 |',
  'UNKNOWN | serverStatus 里没有 sharding.configsvrConnectionString |']);
run('mt.check on mongos: listShards timeout', function () {
  // listShards 超时：分片取自 connPoolStats，后面读配置服务器的两项不再等
  var out = msSim({ listShards: msTmo(), mongos: new Error('config.mongos was read'), balancer: new Error('balancerStatus was read'),
    changelog: new Error('changelog was read'), cs_chunks: new Error('collStats was read'), locks: new Error('config.locks was read') });
  print(msWant(out, {
    '分片': 'OK | 2 个分片，都有主节点（没读到 listShards，分片取自 connPoolStats） |',
    '其他 mongos': 'UNKNOWN | 没查：前面的 listShards 已经超过 maxTimeMS（10000 ms） | 服务器可能很忙或读票据用完了：mt.ps()、mt.status()'
  }, ['was read']));
}, ['ok']);
run('mt.check on mongos: other mongos and balancer', function () {
  var ago = function (sec) { return new Date(msT0.getTime() - sec * 1000); };
  print(msRow(msSim({ mongos: [{ _id: 'mongos1:27017', ping: ago(5), mongoVersion: '4.0.28' }, { _id: 'mongos2:27017', ping: ago(8), mongoVersion: '4.2.24' },
    { _id: 'mongos3:27017', ping: ago(300), mongoVersion: '4.0.28' }, { _id: 'old:27017', ping: ago(3 * 86400), mongoVersion: '3.6.23' }] }), '其他 mongos'));
  print(msRow(msSim({ mongos: [{ _id: 'mongos1:27017', ping: ago(5), mongoVersion: '4.0.28' }, { _id: 'old:27017', ping: ago(3 * 86400), mongoVersion: '3.6.23' }] }), '其他 mongos'));
  print(msRow(msSim({ mongos: [{ _id: 'mongos1:27017', ping: ago(5), mongoVersion: '4.0.28' }, { _id: 'mongos2:27017', ping: ago(6), mongoVersion: '4.2.24' }] }), '其他 mongos'));
  print(msRow(msSim({ mongos: [] }), '其他 mongos'));
  print(msRow(msSim({ balancer: { ok: 1, mode: 'off', inBalancerRound: true } }), '均衡器'));
  var out = msSim({ mongos: [{ _id: 'mongos1:27017', ping: ago(5), mongoVersion: '4.0.28' }, { _id: 'mongos3:27017', ping: ago(300), mongoVersion: '4.0.28' }] });
  // 没有合适的只读命令时不写下一步，但也不说没有问题
  print(/分片集群（WARN）/.test(out) || /没有发现问题/.test(out) ? 'bad next:\n' + out : 'no next line');
}, ['WARN | 2 个在 ping；1 个超过 1 分钟没 ping：mongos3:27017 5m 0s；1 个超过 24 小时没 ping（多半已下线）；版本不一致：4.0.28、4.2.24 | 到那台机器上看 mongos 进程和日志',
  'INFO | 1 个在 ping；1 个超过 24 小时没 ping（多半已下线） |', 'WARN | 2 个在 ping；版本不一致：4.0.28、4.2.24 | 确认是不是升级做到一半',
  'UNKNOWN | config.mongos 是空的 |', 'INFO | off，在一轮均衡里 | 确认不是有意关的后：sh.startBalancer()', 'no next line']);
run('mt.check on mongos: refreshes, versions, ops', function () {
  print(msRow(msSim({ ssX: { shardingStatistics: { catalogCache: { numActiveFullRefreshes: 1, numActiveIncrementalRefreshes: 0, countStaleConfigErrors: 11, countFailedRefreshes: 18, totalRefreshWaitTimeMicros: 90000000 } } } }), '路由表刷新'));
  // 3.6 的 mongos 没有 localOps：不查 $currentOp（给的 ops 会出错，读了就会露出来）
  var out = msSim({ ssX: { version: '3.6.23' }, ops: new Error('currentOp was run') });
  print(msRow(out, '长时间运行的操作'));
  print(out.indexOf('currentOp was run') < 0 ? 'no currentOp' : out);
  var txn = { client: '10.0.0.5:50000', active: false, type: 'idleSession', lsid: { id: 'a' }, transaction: { timeOpenMicros: 120000000, parameters: { txnNumber: 1 } } };
  var slow = { client: '10.0.0.6:50000', active: true, secs_running: 700, command: { find: 'orders' } };
  out = msSim({ ssX: { version: '4.2.24' }, ops: { inprog: [txn, slow] } });
  print(msRow(out, '长事务'));
  print(msRow(out, '长时间运行的操作'));
  print(msRow(msSim({ ssX: { version: '8.0.4' }, ops: msTmo() }), '长事务'));
  // 只选分片集群这个领域；mongod 上选它没有行
  out = msSim({}, { domain: 'sharding' });
  print(out.indexOf('连接数') < 0 && out.indexOf('配置服务器') >= 0 ? 'domain' : out);
  print(capOut(function () { mt.check({ showCmd: false, domain: 'sharding' }); }).indexOf('没有要显示的项') >= 0 ? 'mongod none' : 'mongod has rows');
}, ['INFO | 正在刷新 1 个；启动以来 StaleConfig 11 次，失败 18 次，等了 1m 30s | mt.status() 看每秒的量', 'SKIP | mongos 3.6 的 $currentOp 不支持 localOps |', 'no currentOp',
  'WARN | 1 个开了 30 秒以上，最长 2m 0s | mt.txns({secs: 30})', 'CRIT | 1 个超过 60 秒，最长 11m 40s | mt.ps({secs: 60})',
  'UNKNOWN | $currentOp 超过 maxTimeMS（10000 ms） |', 'domain', 'mongod none']);
run('mt.check on mongos: config members, migrations, metadata, locks', function () {
  var ago = function (sec) { return new Date(msT0.getTime() - sec * 1000); };
  // 监视器里配置服务器只有一个成员
  print(msRow(msSim({ pool: { ok: 1, replicaSets: { cfg: msRs('cfg', 1, 0), sh1: msRs('sh1', 3, 0), sh2: msRs('sh2', 3, 0) } } }), '配置服务器成员数'));
  // 迁移：moveChunk.from 的 note、moveChunk.error；结果按从新到旧，报最新的一条错误
  var mv = function (sec, what, d) { return { time: ago(sec), what: what, ns: 'shop.orders', details: d }; };
  var docs = [mv(60, 'moveChunk.from', { note: 'aborted', errmsg: 'Data transfer error: ExceededTimeLimit: operation exceeded time limit while waiting for the recipient' }),
    mv(120, 'moveChunk.error', { errmsg: 'chunk too big to move' }), mv(150, 'moveChunk.commit', {}), mv(180, 'moveChunk.from', { note: 'success' }), mv(200, 'split', {})];
  print(msRow(msSim({ changelog: { docs: docs, capped: false } }), '近 24 小时的迁移'));
  print(msRow(msSim({ changelog: { docs: [mv(3600, 'moveChunk.from', { note: 'success' })], capped: true } }), '近 24 小时的迁移'));
  print(msRow(msSim({ changelog: msTmo() }), '近 24 小时的迁移'));
  // 锁：最久的一把，持有者的 ping 很久没更新；阈值可改；7.0 起不查
  var lk = function (id, sec, proc, why) { return { _id: id, state: 2, process: proc, when: ago(sec), why: why }; };
  var locks = [lk('shop.orders', 1500, 'ConfigServer', 'Migrating chunk(s) in collection shop.orders'), lk('crm', 1000, 'sh1', 'movePrimary'), lk('shop.events', 950, 'sh3', 'split')];
  var pings = [{ _id: 'ConfigServer', ping: ago(10) }, { _id: 'sh1', ping: ago(2000) }];   // sh3 不在 lockpings 里：不算很久没 ping
  print(msRow(msSim({ locks: locks, lockpings: pings }), '分布式锁'));
  print(msRow(msSim({ locks: [lk('shop', 4000, 'sh2', 'dropCollection')], lockpings: [] }), '分布式锁'));
  print(msRow(msSim({ locks: locks, lockpings: pings }, { thresholds: { distLock: [3600, 7200] } }), '分布式锁'));
  print(msRow(msSim({ ssX: { version: '7.0.2' }, locks: new Error('config.locks was read') }), '分布式锁'));
  print(msRow(msSim({ cs_changelog: new Error('collStats failed') }), '元数据规模'));
  // 8.0 的 config shard：配置服务器也是分片
  print(msRow(msSim({ listShards: [{ _id: 'config', host: 'cfg/cfg-0:27017,cfg-1:27017,cfg-2:27017' }, { _id: 'sh1', host: 'sh1/sh1-0:27017' }] }), '分片'));
}, ['INFO | 2 个分片，都有主节点；config 是配置服务器兼做的分片（config shard），它的负载会影响元数据的读写 |', 'WARN | 1 个成员 | 至少要 3 个能投票的成员，否则挂一个就没有主节点',
  'WARN | 3 次，失败 2 次：aborted: Data transfer error: ExceededTimeLimit: operatio... | mt.balancer() 看每一次迁移和报错',
  'INFO | 最近 1h 0m：1 次；只读了最近 20000 条 changelog |', 'UNKNOWN | find config.changelog 超过 maxTimeMS（10000 ms） |',
  'WARN | 3 个持有中，最久 25m 0s shop.orders；sh1 很久没 ping | 还在跑就等它做完；持有者很久没 ping 的看它的日志',
  'CRIT | 1 个持有中，最久 1h 6m shop |',
  'OK | 3 个持有中，最久 25m 0s shop.orders |',
  'SKIP | 7.0 起 DDL 锁不在 config.locks 里 |', 'UNKNOWN | collStats failed |']);
// 直连配置服务器：_cfg 注入 serverStatus、副本集配置和状态、config 库的读取；只看分片集群这个领域
function cfgSim(x, opts) {
  var ss = { ok: 1, host: 'cfg-0:27017', version: '4.0.28', process: 'mongod', uptime: 86400, localTime: msT0, connections: { current: 10, available: 990 },
    repl: { setName: 'cfg', ismaster: true, secondary: false } };
  var m = Object.assign({ ss: ss, rsConf: { ok: 1, config: { _id: 'cfg', configsvr: true, members: [0, 1, 2].map(function (i) { return { _id: i, host: 'cfg-' + i + ':27017' }; }) } },
    rsStatus: { ok: 1, optimes: { appliedOpTime: { ts: Timestamp(msSec - 1, 1), t: 1 }, lastCommittedOpTime: { ts: Timestamp(msSec - 2, 1), t: 1 } } } }, msBase(), x || {});
  m.ss = Object.assign({}, ss, (x || {}).ssX || {});
  delete m.ssX; delete m.pool; delete m.listShards; delete m.mongos; delete m.balancer;
  Object.keys(m).forEach(function (k) { if (m[k] === undefined) delete m[k]; });   // undefined：不注入，读真的
  return capOut(function () { mt.check(Object.assign({ showCmd: false, maxCol: 0, domain: 'sharding' }, opts || {}, { _cfg: m })); });
}
run('mt.check on a config server', function () {
  var out = cfgSim();
  print(msWant(out, {
    '配置服务器成员数': 'OK | 3 个成员 |', '配置服务器提交点': 'OK | 提交点落后最新写入 1s |', '近 24 小时的迁移': 'OK | 没有迁移 |',
    '元数据规模': 'INFO | chunks 10（2.3 KB）；collections 2；changelog 7.2 KB / 200.0 MB |', '分布式锁': 'OK | 没有持有中的 |'
  }, ['| 分片 ', '| 其他 mongos', '| 均衡器', '| 路由表刷新']));
  print(out.indexOf('配置服务器：分片集群一节只看这个副本集') >= 0 ? 'scope' : out);
  // 一个成员能投票、两个不能；提交点落后 45 秒 / 3 分钟
  var conf = { ok: 1, config: { _id: 'cfg', configsvr: true, members: [{ _id: 0, host: 'a:1' }, { _id: 1, host: 'b:1', votes: 0, priority: 0 }, { _id: 2, host: 'c:1', votes: 0, priority: 0 }] } };
  out = cfgSim({ rsConf: conf, rsStatus: { ok: 1, optimes: { appliedOpTime: { ts: Timestamp(msSec, 1), t: 1 }, lastCommittedOpTime: { ts: Timestamp(msSec - 45, 1), t: 1 } } } });
  print(msRow(out, '配置服务器成员数'));
  print(msRow(out, '配置服务器提交点'));
  print(msRow(cfgSim({ rsStatus: { ok: 1, optimes: { appliedOpTime: { ts: Timestamp(msSec, 1), t: 1 }, lastCommittedOpTime: { ts: Timestamp(msSec - 180, 1), t: 1 } } } }), '配置服务器提交点'));
  // 从节点：提交点和 config 库都不在这里看（给的是会出错的值，读了就会露出来）
  out = cfgSim({ ssX: { repl: { setName: 'cfg', ismaster: false, secondary: true } }, rsStatus: new Error('replSetGetStatus was read'),
    changelog: new Error('changelog was read'), cs_chunks: new Error('collStats was read'), locks: new Error('config.locks was read') });
  print(msWant(out, { '配置服务器提交点': 'SKIP | 只在主节点上算 |', '近 24 小时的迁移': 'SKIP | 在主节点上看 |', '分布式锁': 'SKIP | 在主节点上看 |' }, ['was read']));
  // 读 changelog 超时：后面的 collStats、config.locks 不再等
  out = cfgSim({ changelog: msTmo(), cs_chunks: new Error('collStats was read'), locks: new Error('config.locks was read') });
  print(msWant(out, { '元数据规模': 'UNKNOWN | 没查：前面的 find config.changelog 已经超过 maxTimeMS（10000 ms） | 服务器可能很忙或读票据用完了：mt.ps()、mt.status()' }, ['was read']));
  // 读不到副本集配置
  print(msRow(cfgSim({ rsConf: new Error('not authorized on admin to execute command { replSetGetConfig: 1 }') }), '配置服务器成员数'));
}, ['ok', 'scope', 'WARN | 3 个成员，1 个能投票 | 至少要 3 个能投票的成员', 'WARN | 提交点落后最新写入 45s | 多数派确认不了写入：mt.repl() 看各成员',
  'CRIT | 提交点落后最新写入 3m 0s |', 'UNKNOWN | not authorized on admin to execute command { replSetGetConfig: 1 } |']);
// changelog 从新往旧读：在测试库的 config.changelog（capped）里放 24 小时以前和以内的记录，读到以前的就停、关掉游标
run('mt.check on a config server: changelog read', function () {
  var cdb = db.getSiblingDB('config'), now = new Date(), docs = [];
  cdb.changelog.drop();
  cdb.createCollection('changelog', { capped: true, size: 10 * 1024 * 1024 });
  for (var i = 0; i < 3000; i++) docs.push({ time: new Date(now.getTime() - (200000 - i * 10) * 1000), what: 'split', ns: 'x.y', details: {} });
  for (var j = 0; j < 1500; j++) docs.push({ time: new Date(now.getTime() - (1500 - j) * 1000), what: j % 500 === 0 ? 'moveChunk.from' : 'split', ns: 'x.y', details: { note: j === 1000 ? 'aborted' : 'success', errmsg: j === 1000 ? 'boom' : undefined } });
  cdb.changelog.insertMany(docs);
  // 4.2 起看 config.changelog 上的空闲游标；之前没有 idleCursors，看打开的游标总数没有变多（后台的测试客户端也在开关游标）
  var idle = function () { return db.getSiblingDB('admin').aggregate([{ $currentOp: { idleCursors: true } }, { $match: { type: 'idleCursor', ns: 'config.changelog' } }]).toArray().length; };
  var newer = /^(4\.[2-9]|[5-9]\.)/.test(db.version()), open0 = db.serverStatus().metrics.cursor.open.total;
  var out = cfgSim({ ssX: { localTime: now }, changelog: undefined });
  print(msRow(out, '近 24 小时的迁移'));
  print((newer ? idle() === 0 : db.serverStatus().metrics.cursor.open.total <= open0) ? 'cursor closed' : 'cursor left open');
  cdb.changelog.drop();
}, ['WARN | 3 次，失败 1 次：aborted: boom | mt.balancer() 看每一次迁移和报错', 'cursor closed']);
run('mt.status: sharding', function () {
  var cc = function (stale, full, inc, failed, waitUs, act) { return { numActiveFullRefreshes: act || 0, numActiveIncrementalRefreshes: 0, countStaleConfigErrors: stale, countFullRefreshesStarted: full, countIncrementalRefreshesStarted: inc, countFailedRefreshes: failed, totalRefreshWaitTimeMicros: waitUs }; };
  var nh = function (fa, ft, aa) { return { find: { allShards: fa, manyShards: 0, oneShard: ft - fa, unsharded: 0 }, insert: { allShards: 0, manyShards: 0, oneShard: 0, unsharded: 0 }, aggregate: { allShards: 0, manyShards: 0, oneShard: 0, unsharded: aa } }; };
  var ssOf = function (sec, st) { return Object.assign({ ok: 1, host: 'mongos1:27017', version: '4.0.28', process: 'mongos', pid: 7, uptime: 100 + sec, localTime: new Date(msT0.getTime() + sec * 1000),
    opcounters: {}, connections: { current: 3, available: 997 }, sharding: { configsvrConnectionString: 'cfg/cfg-0:27017', lastSeenConfigServerOpTime: { ts: Timestamp(msSec + sec - 4, 1), t: 1 } } }, st); };
  var s1 = ssOf(0, { shardingStatistics: { catalogCache: cc(7, 6, 4, 0, 1000000), numHostsTargeted: nh(0, 10, 0) } });
  var s2 = ssOf(10, { shardingStatistics: { catalogCache: cc(27, 8, 7, 1, 3000000, 1), numHostsTargeted: nh(3, 34, 2) } });
  print(capOut(function () { mt.status({ showCmd: false, _samples: [s1, s2] }); }));
  print('---');
  print(capOut(function () { mt.status({ showCmd: false, interval: 0, _samples: [s1] }); }));
}, ['sharding.configLag: 4s', 'sharding.staleConfig/s: 2', 'sharding.refreshes/s: 0.5', 'sharding.failedRefreshes/s: 0.1', 'sharding.refreshWaitMs/s: 200',
  'sharding.activeRefreshes: 1', 'sharding.allShards: find 3/24, aggregate 0/2', 'sharding.staleConfig: 7', 'sharding.refreshes: 10', 'sharding.refreshWait: 1s', 'sharding.allShards: find 0/10']);

// mt.cmds() 里的 runsOn 和实际行为对得上（test/lib.js 的 topoCheck）
run('topology labels: rs', function () { topoCheck('rs', 'zh'); }, ['topology labels match on rs']);
finish();
