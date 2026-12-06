// MongoTab read-only audit, part 1: run every mt command once, from a client
// container of its own. test/run.sh turns on logging of every command first
// (command log verbosity 1), then test/audit-check.js reads the server log and
// checks that everything this client sent is read-only. The "audit client" line
// is this client's address as the server sees it, which test/run.sh passes on.
// Errors are fine here (some commands only work on a mongos, for example): only
// what reaches the server matters. The data in mtaudit comes from test/run.sh,
// on another connection.
load('test/lib.js');
load('mongotab.js');

print('audit client: ' + db.adminCommand({ whatsmyuri: 1 }).you);
print('### env server=' + db.version() + ' shell=' + SHELL + ' (read-only audit: commands)');
mt.config({ lang: 'zh', tz: 'UTC' });
var ad = db.getSiblingDB('mtaudit');
var calls = [
  ['t(cursor)', function () { t(ad.c.find({ a: { $gte: 1 } }).sort({ a: 1 })); }],
  ['g(cursor)', function () { g(ad.c.find().limit(2)); }],
  ['t(aggregate)', function () { t(ad.c.aggregate([{ $group: { _id: '$b', n: { $sum: 1 } } }])); }],
  ['mt.ps()', function () { mt.ps(); }],
  ['mt.ps({all: true})', function () { mt.ps({ all: true, sort: { client: 1 } }); }],
  ['mt.ps({secs, ns})', function () { mt.ps({ secs: 1, ns: 'mtaudit' }); }],
  ['mt.cursors()', function () { mt.cursors(); }],
  ['mt.locks()', function () { mt.locks(); }],
  ['mt.locks({all: true})', function () { mt.locks({ all: true }); }],
  ['mt.txns()', function () { mt.txns(); }],
  ['mt.waits()', function () { mt.waits(); }],
  ['mt.waits({all: true, interval: 0})', function () { mt.waits({ all: true, interval: 0 }); }],
  ['mt.conflicts()', function () { mt.conflicts({ interval: 1 }); }],
  ['mt.conflicts({quick: true})', function () { mt.conflicts({ quick: true }); }],
  ['mt.conflicts({source: log})', function () { mt.conflicts('mtaudit', { source: 'log', interval: 0 }); }],
  ['mt.hot()', function () { mt.hot({ interval: 1 }); }],
  ["mt.hot('mtaudit')", function () { mt.hot('mtaudit', { interval: 0 }); }],
  ['mt.hot({history: true})', function () { mt.hot({ history: true, interval: 0, op: 'write' }); }],
  ['mt.bigops()', function () { mt.bigops(); }],
  ['mt.bigops({history: true})', function () { mt.bigops('mtaudit', { history: true, source: 'log' }); }],
  ['mt.digest()', function () { mt.digest(); }],
  ['mt.digest({source: log})', function () { mt.digest('mtaudit', { source: 'log', sort: 'count' }); }],
  ['mt.conns()', function () { mt.conns(); }],
  ["mt.conns({groupBy: 'app'})", function () { mt.conns({ groupBy: 'app' }); }],
  ["mt.conns({groupBy: 'driver'})", function () { mt.conns({ groupBy: 'driver' }); }],
  ['mt.builds()', function () { mt.builds(); }],
  ['mt.status()', function () { mt.status({ interval: 1 }); }],
  ['mt.engine()', function () { mt.engine({ interval: 1 }); }],
  ['mt.qstats()', function () { mt.qstats({ interval: 1 }); }],
  ['mt.cmdstats()', function () { mt.cmdstats({ interval: 1 }); }],
  ["mt.cmdstats({groupBy: 'category'})", function () { mt.cmdstats({ groupBy: 'category', interval: 0 }); }],
  ['mt.top()', function () { mt.top({ interval: 1 }); }],
  ['mt.latency()', function () { mt.latency({ interval: 1 }); }],
  ["mt.latency('mtaudit')", function () { mt.latency('mtaudit', { interval: 0 }); }],
  ['mt.latency({quick: true})', function () { mt.latency({ quick: true, interval: 1 }); }],
  ['mt.flow()', function () { mt.flow({ interval: 1 }); }],
  ['mt.repl()', function () { mt.repl(); }],
  ['mt.repl({interval: 5})', function () { mt.repl({ interval: 5 }); }],
  ['mt.rsconf()', function () { mt.rsconf(); }],
  ['mt.rsconf({failures: 1})', function () { mt.rsconf({ failures: 1 }); }],
  ['mt.rsconf({unavailable})', function () { mt.rsconf({ unavailable: rs.conf().members[0].host }); }],
  ['mt.rsconf({remove})', function () { mt.rsconf({ remove: rs.conf().members[0]._id }); }],
  ["mt.rsconf({domain: 'dc'})", function () { mt.rsconf({ domain: 'dc' }); }],
  ['mt.elections()', function () { mt.elections(); }],
  ['mt.elections({history: true})', function () { mt.elections({ history: true, hours: 0 }); }],
  ['mt.concern()', function () { mt.concern(); }],
  ['mt.initialSync()', function () { mt.initialSync(); }],
  ['mt.initialSync({interval: 1})', function () { mt.initialSync({ interval: 1 }); }],
  ['mt.oplog()', function () { mt.oplog(); }],
  ['mt.shards()', function () { mt.shards(); }],
  ['mt.balancer()', function () { mt.balancer(); }],
  ['mt.pool()', function () { mt.pool({ all: true }); }],
  ['mt.pool({interval: 1})', function () { mt.pool({ all: true, interval: 1 }); }],
  ['mt.users()', function () { mt.users(); }],
  ['mt.host()', function () { mt.host({ all: true }); }],
  ['mt.mem()', function () { mt.mem(); }],
  ['mt.cache()', function () { mt.cache(); }],
  ['mt.vars()', function () { mt.vars(); }],
  ["mt.vars('ttl')", function () { mt.vars('ttl'); }],
  ["mt.vars({group: 'timeouts'})", function () { mt.vars({ group: 'timeouts' }); }],
  ["mt.vars({group: limits / replication / storage / sharding / security})", function () { ['limits', 'replication', 'storage', 'sharding', 'security'].forEach(function (g) { mt.vars({ group: g }); }); }],
  ['mt.conns({all: true})', function () { mt.conns({ all: true }); }],
  // budgetMs 用完：getMore 一次以后停下，发 killCursors 关掉游标
  ['mt.conns budget', function () { var t = 0; mt.conns({ _curBatch: 1, budgetMs: 5, _now: function () { t += 10; return t; } }); }],
  ['mt.log()', function () { mt.log(); }],
  ['mt.log({startup: true})', function () { mt.log({ startup: true }); }],
  ['mt.profile()', function () { mt.profile(); }],
  ["mt.profile('mtaudit')", function () { mt.profile('mtaudit'); }],
  ["mt.slow('mtaudit')", function () { mt.slow('mtaudit', { limit: 5 }); }],
  ["mt.slow('mtaudit', {count: true})", function () { mt.slow('mtaudit', { count: true, sort: 'ms' }); }],
  ['mt.explainLog(1)', function () { mt.slow('mtaudit', { limit: 5 }); mt.explainLog(1); }],
  ['mt.logQuery(1)', function () { mt.logQuery(1); }],
  ['mt.explainLog(update)', function () { mt.explainLog({ update: 'c', updates: [{ q: { a: 1 }, u: { $set: { z: 1 } } }], $db: 'mtaudit' }); }],
  ['mt.explainLog(delete)', function () { mt.explainLog({ delete: 'c', deletes: [{ q: { a: 2 }, limit: 1 }], $db: 'mtaudit' }); }],
  ['mt.explain(cursor)', function () { mt.explain(ad.c.find({ a: 1 })); }],
  ['mt.explain(cursor, analyze)', function () { mt.explain(ad.c.find({ a: 1 }), { analyze: true }); }],
  // 带 $out / $merge 的要在客户端就拒绝：audit-check.js 发现服务端收到这种 explain 就算失败
  ['mt.explainLog($out, analyze)', function () { mt.explainLog({ aggregate: 'c', pipeline: [{ $match: {} }, { $out: 'auditx' }], cursor: {}, $db: 'mtaudit' }, { analyze: true, ignorePressure: true }); }],
  ['mt.explainLog(nested $merge)', function () { mt.explainLog({ aggregate: 'c', pipeline: [{ $lookup: { from: 'c', pipeline: [{ $merge: { into: 'auditx' } }], as: 'x' } }], cursor: {}, $db: 'mtaudit' }, { analyze: true }); }],
  ['mt.explainLog(findAndModify, analyze)', function () { mt.explainLog({ findAndModify: 'c', query: { a: 1 }, update: { $set: { z: 1 } }, $db: 'mtaudit' }, { analyze: true }); }],
  ['mt.dbs()', function () { mt.dbs(); }],
  ["mt.colls('mtaudit')", function () { mt.colls('mtaudit'); }],
  ["mt.frag('mtaudit')", function () { mt.frag('mtaudit'); }],
  ['mt.desc(coll)', function () { mt.desc(ad.c); }],
  ['mt.desc(view)', function () { mt.desc(ad.v); }],
  ['mt.bigdocs(coll)', function () { mt.bigdocs(ad.c); }],
  ['mt.bigdocs(view)', function () { mt.bigdocs(ad.v); }],
  ['mt.idx(coll)', function () { mt.idx(ad.c); }],
  ['mt.colls({file})', function () { mt.colls({ file: 'collection-99999-1.wt WiredTiger.wt' }); }],
  ['mt.planCache(coll)', function () { mt.planCache(ad.c); }],
  ['mt.unusedIdx()', function () { mt.unusedIdx(); }],
  ["mt.unusedIdx('mtaudit')", function () { mt.unusedIdx('mtaudit', { days: 0 }); }],
  ['mt.dupIdx()', function () { mt.dupIdx(); }],
  ['mt.ttl()', function () { mt.ttl(); }],
  ['mt.ttl({detail: true, interval: 1})', function () { mt.ttl({ detail: true, interval: 1 }); }],
  ['mt.check()', function () { mt.check(); }],
  ['mt.check({quick: true})', function () { mt.check({ quick: true }); }],
  ["mt.check({domain: 'concurrency,replication'})", function () { mt.check({ domain: 'concurrency,replication' }); }],
  ["mt.check({domain: 'collections', group: false})", function () { mt.check({ domain: 'collections', group: false }); }],
  ['mt.check({deep: true})', function () { mt.check({ deep: true }); }],
  ['mt.check({ignorePressure: true})', function () { mt.check({ ignorePressure: true }); }],
  // 压力保护：用阈值把连接数调成 CRIT，走不执行 / 降级的路径
  ['mt.frag under pressure', function () { mt.frag('mtaudit', { thresholds: { conns: [0, 0] } }); }],
  ['mt.hot({history: true}) under pressure', function () { mt.hot({ history: true, thresholds: { conns: [0, 0] } }); }],
  ['mt.help()', function () { mt.help(); mt.help('ps'); mt.cmds(); mt.config(); }]
];
var errs = 0;
calls.forEach(function (c) {
  var realPrint = G.print;
  G.print = function () {};
  try { c[1](); } catch (e) { G.print = realPrint; errs++; print('  ' + c[0] + ' threw: ' + String(e.message || e).slice(0, 120)); } finally { G.print = realPrint; }
});
print('ran ' + calls.length + ' calls (' + errs + ' threw)');
