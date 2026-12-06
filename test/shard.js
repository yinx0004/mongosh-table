// MongoTab test on a sharded cluster, through mongos. Run with test/shard.sh,
// which sets up the cluster described there.
load('test/lib.js');
load('mongotab.js');

print('### env server=' + db.version() + ' shell=' + SHELL + ' (mongos)');
mt.config({ lang: 'zh', tz: 'UTC' });
function capOut(fn) {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { fn(); } finally { G.print = realPrint; }
  return lines.join('\n');
}
var vmaj = Number(db.version().split('.')[0]);
var hasDist = false;   // 6.0.3 起；不支持时 mongosh 会抛错，老 shell 返回 ok: 0
try { hasDist = !!db.adminCommand({ aggregate: 1, pipeline: [{ $shardedDataDistribution: {} }], cursor: {} }).ok; } catch (e) { }

run('mt.shards', function () { mt.shards(); }, [
  '-- listShards, balancerStatus', 'balancer: off', 'shards: 3', 'shardedCollections: 2',
  '── 分片 ──', '| shard | host ', '| draining |', '| zones |', '| chunks |', '| primaryFor |',
  '| sh1   | sh1/', '| sh2   | sh2/', '| EU ', '| sh3   | sh3/', '| true ', '| shop ', '| crm ',
  '── 分片的集合 ──', '| shop.orders | {customerId: 1} |', '| shop.events | {_id: hashed}   |',
  '注意：均衡器关着', '注意：sh3 正在排空'
]);
run('mt.shards distribution', function () {
  var out = capOut(function () { mt.shards({ showCmd: false }); });
  // shop.orders：按 100 / 200 / 300 切成 4 块，两块移到了 sh2
  print(/\| shop\.orders \| \{customerId: 1\} \|(?: +\|)?\s+4 \| sh1 2[^|]*sh2 2/.test(out) ? 'orders 4 chunks, 2 / 2' : out);
  print(/\| size /.test(out) === hasDist ? 'size column right' : out);
  // 分片表里各分片的块数加起来，等于集合表里的总块数。哈希分片的初始块有几个、放在哪个分片因版本而异，不检查具体数字
  var bySh = 0, byColl = 0, re1 = /\| sh\d +\| [^|]+\|[^|]*\|[^|]*\|\s+(\d+) \|/g, re2 = /\| shop\.\w+ +\| [^|]+\|(?: *(?:true)? *\|)?\s+(\d+) \|/g, mm;
  while ((mm = re1.exec(out))) bySh += Number(mm[1]);
  while ((mm = re2.exec(out))) byColl += Number(mm[1]);
  print(bySh > 0 && bySh === byColl ? 'chunk totals match' : 'shards ' + bySh + ' colls ' + byColl + '\n' + out);
}, ['orders 4 chunks, 2 / 2', 'size column right', 'chunk totals match']);
// 倾斜：sh3 在排空，只算 sh1、sh2（2 / 3）；6.0.3 起有数据量和文档数两行，之前只有块数一行和说明。
// shop.events 在 shard.sh 里 sh.disableBalancing 了：集合表的 noBalance 列
run('mt.shards skew', function () {
  var out = capOut(function () { mt.shards({ showCmd: false }); });
  print(/(^|\n) *skew\.chunks: max\/min [\d.]+，max\/avg [\d.]+（2 \/ 3 个分片）/.test(out) ? 'chunks skew' : out);
  if (hasDist) print(/(^|\n) *skew\.size: max\/min [\d.]+，max\/avg [\d.]+（2 \/ 3 个分片）/.test(out) && /(^|\n) *skew\.docs: max\/min [\d.∞]+，max\/avg [\d.]+（2 \/ 3 个分片）/.test(out) &&
    /\| sizeSkew \|/.test(out) && /6\.0\.3 起均衡器按数据量均衡/.test(out) ? 'size skew' : out);
  else print(!/skew\.size/.test(out) && /\| chunkSkew \|/.test(out) && /这个版本没有 \$shardedDataDistribution/.test(out) ? 'size skew' : out);
  print(/注意：skew 只算没在排空的分片（2 \/ 3 个）/.test(out) && /注意：skew 是数据分布：/.test(out) ? 'skew notes' : out);
  print(/\| shop\.events +\| \{_id: hashed\} +\| true +\|/.test(out) && /\| noBalance \|/.test(out) ? 'noBalance column' : out);
  print(/(^|\n) *balancer: off\n/.test(out) && /(^|\n) *inRound: false\n/.test(out) ? 'balancer state' : out);
}, ['chunks skew', 'size skew', 'skew notes', 'noBalance column', 'balancer state']);
// 压力保护：mongos 上没有缓存和票据（8.0 之前也没有锁队列），这些不适用，写在 scope 里，不算 unknown；只看一个库（L2）的不拦
var mongosScope = function () {
  var v = db.version().split('.').map(Number);
  return '只看了这个 mongos 自己，没看各分片，而这个命令会经 mongos 发到各分片；mongos 上没有 cacheUsed、cacheDirty、tickets' + (v[0] >= 8 ? '' : '、queue（queue 8.0 起才有）') + '，这几项不适用\n';
};
run('mt.shards pressure guard', function () {
  var out = capOut(function () { mt.shards({ thresholds: { conns: [0, 0] } }); });
  print(/^pressureGuard: conns \d+ \/ \d+ \([\d.]+%\)（CRIT ≥ 0%）\n/.test(out) && /\n +executed: 没有执行\n/.test(out) && !/unknown: /.test(out) &&
    out.indexOf('scope: ' + mongosScope()) > 0 && !/listShards/.test(out) ? 'stopped on mongos' : out);
  out = capOut(function () { mt.shards('crm', { thresholds: { conns: [0, 0] }, showCmd: false }); });
  print(!/pressureGuard/.test(out) ? 'one db unguarded' : out);
}, ['stopped on mongos', 'one db unguarded']);
// 健康的 mongos 上放行也写明只看了这个 mongos（各分片没看）；mt.conns() 看的就是这个 mongos，不写
run('mongos: pressure scope when allowed', function () {
  var out = capOut(function () { mt.colls('shop', { showCmd: false }); });
  print(/^pressureGuard: 没到 CRIT：(queue readers \d+, writers \d+、)?conns \d+ \/ \d+ \([\d.]+%\)\n/.test(out) && out.indexOf('scope: ' + mongosScope()) > 0 &&
    !/unknown: /.test(out) && /orders/.test(out) ? 'colls scope' : out);
  out = capOut(function () { mt.conns({ showCmd: false, limit: 1 }); });
  print(!/pressureGuard/.test(out) ? 'conns quiet' : out);
}, ['colls scope', 'conns quiet']);
// mt.vars({group: 'timeouts'}) 在 mongos 上：分片连接池两行，关机是 mongos 的那个参数，没有选举一层
run('mt.vars timeouts on mongos', function () {
  var out = capOut(function () { mt.vars({ group: 'timeouts', showCmd: false }); });
  var v = db.version().split('.').map(Number);
  print(/\| 分片 +\| ShardingTaskExecutorPoolHostTimeoutMS +\| 300000 \(5m 0s\) +\| 300000 +\|/.test(out) && /\| 分片 +\| ShardingTaskExecutorPoolRefreshTimeoutMS +\| 20000 \(20s\) +\|/.test(out) &&
    !/\| 选举 /.test(out) && !/\| shutdownTimeoutMillisForSignaledShutdown /.test(out) && (v[0] < 6 || /\| 关机 +\| mongosShutdownTimeoutMillisForSignaledShutdown +\|/.test(out)) ? 'ok mongos' : out);
}, ['ok mongos']);
// mt.vars({group: 'sharding'})：mongos 上只有连接池两行，迁移的参数在分片上、均衡器的在配置服务器上；直接连 sh1 看分片上的那几行
run('mt.vars sharding group', function () {
  var v = db.version().split('.').map(Number), ge = function (a, b) { return v[0] > a || v[0] === a && v[1] >= b; };
  var out = capOut(function () { mt.vars({ group: 'sharding', showCmd: false }); }), rows = vgTable(out);
  var bad = vgCheck(rows, ['ShardingTaskExecutorPoolMaxSize', 'ShardingTaskExecutorPoolMinSize'], [], []);
  print(!bad.length && rows.length === 2 && /注意：迁移和清理孤儿文档的参数在分片的主节点上看/.test(out) ? 'ok mongos' : bad.join('; ') + '\n' + out);
  var sh1 = db.adminCommand({ listShards: 1 }).shards.filter(function (x) { return x._id === 'sh1'; })[0].host.replace(/^[^/]*\//, '');
  var saved = db;
  db = new Mongo(sh1).getDB('test');   // eslint-disable-line no-global-assign
  try { out = capOut(function () { mt.vars({ group: 'sharding', showCmd: false }); }); } finally { db = saved; }   // eslint-disable-line no-global-assign
  rows = vgTable(out);
  var names = ['ShardingTaskExecutorPoolMaxSize', 'ShardingTaskExecutorPoolMinSize', 'migrateCloneInsertionBatchSize', 'migrateCloneInsertionBatchDelayMS',
    'orphanCleanupDelaySecs', 'rangeDeleterBatchSize', 'rangeDeleterBatchDelayMS'].concat(ge(5, 0) ? ['chunkMigrationConcurrency'] : []);
  bad = vgCheck(rows, names, [], []);
  print(!bad.length && rows.length === names.length && !rows.some(function (r) { return r.name === 'balancerMigrationsThrottlingMs'; }) ? 'ok shard' : bad.join('; ') + '\n' + out);
  out = capOut(function () { mt.vars({ group: 'replication', showCmd: false }); });
  print(/这里（mongos）没有 replication 这一组的参数：在 mongod 上看/.test(out) ? 'ok replication on mongos' : out);
}, ['ok mongos', 'ok shard', 'ok replication on mongos']);
// mt.conns：mongos 上看的是连到这个 mongos 的客户端（$currentOp 加 localOps，4.0 起），不是分片上的连接（来源是 mongos 自己和配置服务器）。
// 测试用的 shell 在单独的客户端容器里，连到 mongos 的连接都来自这个容器：表里的每一行都应该是它的地址。3.6 的 mongos 不支持 localOps，只有表头和说明
var CONN_EXPECT = vmaj < 4 ? ['ok 3.6'] : ['ok apps', 'ok only this client', 'ok localOps', 'ok scope'];
run('mt.conns on mongos', function () {
  if (vmaj < 4) {
    var o36 = capOut(function () { mt.conns(); });
    print(/注意：3\.6 的 mongos 不支持 \$currentOp 的 localOps/.test(o36) && /(^|\n) *scope: 这个 mongos 的入站连接/.test(o36) && !/\| client /.test(o36) && !/\$currentOp/.test(o36.split('\n')[0]) ? 'ok 3.6' : o36);
    return;
  }
  var g = db.getMongo(), hp = g.host || /^mongodb:\/\/([^/?]+)/.exec(g.getURI())[1];
  var open = function (app) { var c = new Mongo('mongodb://' + hp + '/?appName=' + app); c.getDB('admin').runCommand({ ping: 1 }); return c; };
  var keep = [open('order-api'), open('report')];   // 留着不关：空闲连接
  var me = String(db.adminCommand({ whatsmyuri: 1 }).you).replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  var oa = capOut(function () { mt.conns({ groupBy: 'app', showCmd: false }); });
  var oc = capOut(function () { mt.conns(); });
  var hosts = [], re = /\n\| ([^ |]+) +\| +\d+ \|/g, mm;
  while ((mm = re.exec(oc))) if (mm[1] !== 'client') hosts.push(mm[1]);
  print(/\n\| order-api +\| +\d+ \|/.test(oa) && /\n\| report +\| +\d+ \|/.test(oa) ? 'ok apps' : oa);
  print(hosts.length > 0 && hosts.every(function (h) { return h === me; }) ? 'ok only this client' : 'me=' + me + '\n' + oc);
  print(/\$currentOp: \{allUsers: true, idleConnections: true, localOps: true\}/.test(oc) ? 'ok localOps' : oc);
  print(/(^|\n) *scope: 这个 mongos 的入站连接（\$currentOp 加 localOps）\n/.test(oc) ? 'ok scope' : oc);
  keep.length = 0;
}, CONN_EXPECT);
// mt.pool() 在 mongos 上：表头下面有连接池参数一小节和作用范围的说明
run('mt.pool params on mongos', function () {
  var c = capOut(function () { mt.pool(); });
  print(/^-- db\.adminCommand\(\{connPoolStats: 1\}\); getParameter: ShardingTaskExecutorPool\*, taskExecutorPoolSize\n/.test(c) && /\n── 连到其他节点的连接池设置（ShardingTaskExecutorPool\*）──\n *MinSize: \d+\n *MaxSize: /.test(c) &&
    /\n *HostTimeoutMS: \d+ \(/.test(c) && /注意：ShardingTaskExecutorPool\* 是 mongos/.test(c) ? 'ok' : c);
}, ['ok']);
run('mt.shards one db', function () {
  var out = capOut(function () { mt.shards('crm', { showCmd: false }); });
  print(/没有分片的集合/.test(out) && !/shop\.orders/.test(out) ? 'crm has none' : out);
  // 只看一个库时，块在服务端按这个库的集合过滤，分片表的块数也只算这个库的：crm 没有分片的集合，都是 0
  var n0 = 0, re0 = /\| sh\d +\| [^|]+\|[^|]*\|[^|]*\|\s+(\d+) \|/g, m0, rowsSeen = 0;
  while ((m0 = re0.exec(out))) { n0 += Number(m0[1]); rowsSeen++; }
  print(rowsSeen === 3 && n0 === 0 ? 'crm chunks 0' : 'crm chunks ' + n0 + ' rows ' + rowsSeen + '\n' + out);
  out = capOut(function () { mt.shards(db.getSiblingDB('shop'), { showCmd: false }); });
  print(/shop\.orders/.test(out) && /shop\.events/.test(out) ? 'shop by handle' : out);
}, ['crm has none', 'crm chunks 0', 'shop by handle']);

// 迁移记录：shard.sh 把 shop.orders 的两块从 sh1 迁到了 sh2（哈希分片建集合时有的版本也会迁，不检查条数）
run('mt.balancer', function () {
  var out = capOut(function () { mt.balancer({ n: 0 }); });
  print(/-- balancerStatus; config\.settings/.test(out) && /balancer: off/.test(out) && /migrations: \d+ \(success \d+\)/.test(out) ? 'header' : out);
  print(/── 最近 24 小时的迁移 ──/.test(out) ? 'title' : out);
  ['200 → 300', '300 → MaxKey'].forEach(function (r) {
    print(new RegExp('\\| shop\\.orders \\| sh1 +\\| sh2 \\| ' + r + ' +\\| +1000 \\| [^|]+\\| +\\d+ \\| success \\|').test(out) ? r + ' success' : r + ': ' + out);
  });
  print(/注意：均衡器关着/.test(out) && !/没有成功/.test(out) ? 'notes' : out);
  // 三件事分开：mode、这一刻在不在一轮均衡里、config.migrations 的记录数；noBalance 的集合单独一节
  print(/(^|\n) *balancer: off\n/.test(out) && /(^|\n) *inRound: false\n/.test(out) && /(^|\n) *migrationRecords: 0\n/.test(out) && /(^|\n) *noBalance: 1\n/.test(out) ? 'state lines' : out);
  print(/── 不参与自动均衡的集合（noBalance）──\n[\s\S]*\| shop\.events \| \{_id: hashed\} \|/.test(out) && /注意：noBalance 的集合均衡器不会自动搬它们的块/.test(out) ? 'noBalance section' : out);
}, ['header', 'title', '200 → 300 success', '300 → MaxKey success', 'notes', 'state lines', 'noBalance section']);
run('mt.balancer filters', function () {
  var out = capOut(function () { mt.balancer('crm', { showCmd: false }); });
  print(/migrations: 0/.test(out) && /最近 24 小时没有迁移/.test(out) ? 'crm none' : out);
  out = capOut(function () { mt.balancer('shop.orders', { n: 1, hours: 2, showCmd: false }); });
  print(/── 最近 2 小时的迁移 ──/.test(out) && /1 row in set/.test(out) && /300 → MaxKey/.test(out) && !/shop\.events/.test(out) ? 'one newest row' : out);
}, ['crm none', 'one newest row']);
// 迁到正在排空的 sh3：7.0 起源分片先开始迁移再中止，记一条 aborted；之前的版本直接拒绝，不留记录
run('mt.balancer aborted', function () {
  try { db.adminCommand({ moveChunk: 'shop.orders', find: { customerId: 150 }, to: 'sh3' }); } catch (e) { }
  var out = capOut(function () { mt.balancer('shop.orders', { showCmd: false }); });
  var ab = /\| shop\.orders \| sh1 +\| sh3 \| 100 → 200 +\|[^\n]*\| aborted \|/.test(out);
  print(ab === (vmaj >= 7) ? 'aborted row right' : out);
  print(/注意：1 次迁移没有成功/.test(out) === ab ? 'aborted note right' : out);
}, ['aborted row right', 'aborted note right']);
// 同一毫秒的 commit 和 from（3.6 上常见）：不管服务端按什么顺序返回，都要配上文档数和字节数。
// 直接写几条 changelog：和实际一样按 start、commit、from 的顺序插入，时间都一样
run('mt.balancer same time', function () {
  var cl = db.getSiblingDB('config').changelog, t = new Date(), dt = { min: { k: 1 }, max: { k: 2 }, from: 'sh1', to: 'sh2' };
  cl.insertOne({ _id: 'mttie-start', time: t, what: 'moveChunk.start', ns: 'mttie.c', details: dt });
  cl.insertOne({ _id: 'mttie-commit', time: t, what: 'moveChunk.commit', ns: 'mttie.c', details: Object.assign({ counts: { cloned: 7, clonedBytes: 700 } }, dt) });
  cl.insertOne({ _id: 'mttie-from', time: t, what: 'moveChunk.from', ns: 'mttie.c', details: Object.assign({ note: 'success' }, dt) });
  var out = capOut(function () { mt.balancer('mttie.c', { showCmd: false }); });   // changelog 是固定集合，删不掉；只有这里按 ns 看它
  print(/\| mttie\.c \| sh1 +\| sh2 \| 1 → 2 +\| +7 \| 700 B \| +0 \| success \|/.test(out) ? 'paired' : out);
}, ['paired']);
// changelog 只有 _id 索引：按 time 查要扫整个集合。先写 5000 条 3 小时前的记录，再写一次刚做完的迁移，
// 看最近 1 小时：从新往旧读，读到 3 小时前的第一条就停，配置服务器上扫的文档数远少于 5000（原来按 time 倒序要扫整个集合）
run('mt.balancer newest first', function () {
  var cl = db.getSiblingDB('config').changelog, old = new Date(Date.now() - 3 * 3600000), now = new Date(), fill = [];
  for (var i = 0; i < 5000; i++) fill.push({ _id: 'mtfill-' + i, time: old, what: 'mtfill', ns: 'mtfill.c', details: {} });
  cl.insertMany(fill);
  var dt = { min: { k: 1 }, max: { k: 2 }, from: 'sh1', to: 'sh2' };
  cl.insertOne({ _id: 'mtscan-start', time: now, what: 'moveChunk.start', ns: 'mtscan.c', details: dt });
  cl.insertOne({ _id: 'mtscan-from', time: now, what: 'moveChunk.from', ns: 'mtscan.c', details: Object.assign({ note: 'success' }, dt) });
  var cfgHost = db.adminCommand({ getShardMap: 1 }).map.config.replace(/^[^/]*\//, '').split(',')[0];
  var cs = new Mongo(cfgHost).getDB('admin'), scanned = function () {
    var v = cs.runCommand({ serverStatus: 1 }).metrics.queryExecutor.scannedObjects;
    return typeof v === 'number' ? v : v.toNumber ? v.toNumber() : Number(v);
  };
  var before = scanned(), out = capOut(function () { mt.balancer('mtscan.c', { hours: 1, showCmd: false }); }), n = scanned() - before;
  print(/\| mtscan\.c \| sh1 +\| sh2 \| 1 → 2 +\|[^\n]*\| success \|/.test(out) ? 'row' : out);
  print(n < 2500 ? 'scan bounded' : 'scannedObjects ' + n);
}, ['row', 'scan bounded']);
// 经 mongos 看不到各分片打开了多少文件：逐个集合查的命令照常出结果，表下写明打开文件数保护不可用
run('mongos: mt.colls open file guard off', function () { mt.colls('shop', { showCmd: false }); }, [
  '| orders ', '打开文件数保护不可用（serverStatus 里没有 WiredTiger 打开的文件数：连的是 mongos，或者存储引擎不是 WiredTiger）']);
// 数据文件：经 mongos 时每个分片一份（各分片主节点上的），带 shard 列；文件 → 集合要直连 mongod
run('mongos: mt.idx data files', function () {
  var out = capOut(function () { mt.idx('shop.orders', { showCmd: false }); });
  var sec = out.split('── 数据文件（各分片主节点 dbPath 下的：分片的其他成员上文件名不一样） ──')[1] || '';
  print(/\| shard +\| kind +\| name +\| file +\|/.test(sec) ? 'shard column' : out);
  print(['sh1', 'sh2'].every(function (s) { return new RegExp('\\| ' + s + ' +\\| collection +\\| +\\| collection-\\d+--?\\d+\\.wt +\\|').test(sec) && new RegExp('\\| ' + s + ' +\\| index +\\| _id_ +\\| index-').test(sec); }) ? 'per shard' : out);
}, ['shard column', 'per shard']);
run('mongos: mt.colls file', function () { mt.colls({ file: 'collection-7-123.wt' }); }, ['mongotab: mt.colls({file}) 要直连文件所在的 mongod：文件名每个节点不一样，当前连的是 mongos']);
run('mongos: mt.elections', function () { mt.elections(); }, ['mt.elections() 要连到副本集成员上执行，当前连的是 mongos']);
run('mongos: mt.balancer help', function () { mt.help('balancer'); }, ['mt.balancer() — ', 'MySQL: sh.status() migration results']);

// 经 mongos 时其他命令：能用的照常输出，只能连 mongod 的打印一行说明
run('mongos: mt.status', function () { mt.status({ interval: 0, cols: 'role' }); }, ['role: mongos']);
// mt.cmdstats 在 mongos 上也能用：是 mongos 自己收到的命令
run('mongos: mt.cmdstats', function () {
  db.getSiblingDB('shop').orders.find({ customerId: 1 }).toArray();
  var out = capOut(function () { mt.cmdstats({ interval: 0, category: 'read' }); });
  print(out.indexOf('-- db.serverStatus().metrics.commands') === 0 && /\| find +\| READ +\| +\d+ \| +\d+ \| +[\d.]+ \|/.test(out) ? 'ok find on mongos' : out);
  var g = capOut(function () { mt.cmdstats({ groupBy: 'category', showCmd: false }); });
  print(/\| category +\| commands +\| ops\/s /.test(g) && /\| MONITOR /.test(g) ? 'ok sampled group' : g);
}, ['ok find on mongos', 'ok sampled group']);
// mt.hot 经 mongos：没有 top，只看执行中的写入
run('mongos: mt.hot', function () { mt.hot({ interval: 0 }); }, [
  "-- db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: false, idleSessions: false, truncateOps: true}}, {$match: {active: true}}, {$limit: 10001}])",
  '注意：各集合的写入速率要连 mongod 看（mongos 上没有 top 命令），这里只看执行中的写入', '── 这一刻同时在改同一个文档的写操作 ──'
]);
run('mongos: mt.hot history', function () { mt.hot({ history: true, interval: 0, showCmd: false }); }, [
  '── 最近 30 秒 oplog 里被更新得最多的文档 ──', '经 mongos 看不了 oplog：连各分片的成员（最好是从节点）执行 mt.hot({history: true})'
]);
run('mongos: mt.vars', function () { mt.vars('ttlMonitor'); }, ['-- db.adminCommand({getParameter: ']);
run('mongos: mt.users', function () { mt.users(); }, ['-- db.adminCommand({usersInfo: {forAllDBs: true}})', 'authorization: disabled', '── 用户 ──', '注意：没开认证']);
// mongos 上没有 WiredTiger 缓存：没有 cacheMax 和缓存那一行，tcmalloc 的几行照常
run('mongos: mt.mem', function () {
  var out = capOut(function () { mt.mem(); });
  print(/resident: /.test(out) && !/cacheMax/.test(out) && !/WiredTiger cache/.test(out) && /\| other in use +\|/.test(out) && /\| tcmalloc free +\|/.test(out) ? 'no cache, tcmalloc rows' : out);
  print(/注意：/.test(out) ? out : 'no notes');
}, ['no cache, tcmalloc rows', 'no notes']);
// 经 mongos 开一个跨两个分片的游标：列出 sh1、sh2 上各一个空闲游标，command 里没有 mongos 加的内部字段
run('mongos: mt.cursors', function () {
  var c = db.getSiblingDB('shop').orders.find({ customerId: { $gte: 0 } }).batchSize(2);
  c.next();
  var out = capOut(function () { mt.cursors({ ns: 'shop.orders', width: 400, maxCol: 0 }); });
  var v42 = /^(3\.|4\.0)/.test(db.version());
  if (v42) print(/4\.2 之前/.test(out) ? 'one per shard\nclean command' : out);
  else {
    print(/\| shop\.orders \| sh1 +\|/.test(out) && /\| shop\.orders \| sh2 +\|/.test(out) ? 'one per shard' : out);
    print(/\{find: orders, filter: \{customerId: \{\$gte: 0\}\}\} +\|/.test(out) && !/shardVersion|clientOperationKey|provenance/.test(out) ? 'clean command' : out);
  }
  c.close();
}, ['one per shard', 'clean command']);
run('mongos: mongod-only commands', function () {
  ['engine', 'qstats', 'profile', 'rsconf', 'flow', 'initialSync', 'bigops', 'digest', 'waits'].forEach(function (k) {
    var out = capOut(function () { mt[k]({ interval: 0 }); });
    print(/当前连的是 mongos/.test(out) ? k + ': mongos message' : k + ': ' + out);
  });
}, ['engine: mongos message', 'qstats: mongos message', 'profile: mongos message', 'rsconf: mongos message', 'flow: mongos message', 'initialSync: mongos message', 'bigops: mongos message', 'digest: mongos message', 'waits: mongos message']);
// mongos 连出去的连接池：各分片和配置服务器都在表里（sh3 没连接也会从复制集监视器列出来），都是主节点；除了连接池参数的作用范围，没有别的提示
run('mongos: mt.pool', function () {
  db.getSiblingDB('shop').orders.find({ customerId: { $gt: 0 } }).itcount();
  var out = capOut(function () { mt.pool({ showCmd: false }); });
  print(/inUse: \d+/.test(out) && /created: \d+/.test(out) ? 'header' : out);
  ['cfg', 'sh1', 'sh2', 'sh3'].forEach(function (s) {
    print(new RegExp('\\| \\S+-' + s + ':27017 \\| ' + s + ' +\\| PRIMARY \\|').test(out) ? s + ' primary' : s + ': ' + out);
  });
  print(/\| slowWaits \|/.test(out) === (vmaj >= 7) ? 'slowWaits right' : out);
  print(out.split('\n').filter(function (l) { return /^注意：/.test(l) && !/^注意：ShardingTaskExecutorPool\* 是 mongos/.test(l); }).length ? out : 'no notes');
  out = capOut(function () { mt.pool({ all: true, showCmd: false }); });
  print(/── 各连接池 ──/.test(out) && /\| NetworkInterface\w+-TaskExecutorPool-\d+ /.test(out) ? 'per pool' : out);
}, ['header', 'cfg primary', 'sh1 primary', 'sh2 primary', 'sh3 primary', 'slowWaits right', 'no notes', 'per pool']);
// 抽样保护经 mongos（#136）：$collStats 每个分片一条，按每个分片判断；分片都小时照常 $sample，count 是各分片的和
run('mongos: mt.desc samples per shard', function () {
  var out = capOut(function () { mt.desc('shop.orders', { table: true }); });
  var sum = 0, shards = db.getSiblingDB('shop').orders.aggregate([{ $collStats: { storageStats: {} } }]).toArray();
  shards.forEach(function (x) { sum += Number(x.storageStats.count); });
  print(shards.length >= 2 && out.indexOf('aggregate([{$sample: {size: 1000}}])') >= 0 && new RegExp('\\n +count: ' + sum + '\\n').test(out) ? 'ok per-shard stats' : shards.length + ' ' + sum + '\n' + out);
}, ['ok per-shard stats']);
run('mongos: mt.shards help', function () { mt.help('shards'); }, ['mt.shards() — ', 'MySQL: sh.status()']);
// mt.check() 在 mongos 上：只看这个 mongos 和它看到的集群；均衡器是 shard.sh 关掉的；mongod 才有的项不出现
run('mongos: mt.check', function () {
  var out = capOut(function () { mt.check({ showCmd: false, maxCol: 0 }); });
  print(/role: mongos/.test(out) && out.indexOf('mongos 上只看这个 mongos 自己') >= 0 ? 'head' : out);
  print(/\| 配置服务器 +\| OK +\| cfg：1\/1 个成员连得上，有主节点，\d+s 前通信过 /.test(out) ? 'cfg ok' : out);
  print(/\| 分片 +\| OK +\| 3 个分片，都有主节点 /.test(out) ? 'shards ok' : out);
  print(/\| 其他 mongos +\| OK +\| 1 个在 ping /.test(out) ? 'routers ok' : out);
  print(/\| 均衡器 +\| INFO +\| off /.test(out) ? 'balancer off' : out);
  // 配置服务器只有一个成员；shard.sh 和前面的测试迁移过块；7.0 起没有 config.locks
  var v7 = /^([7-9]|\d\d)\./.test(db.version());
  print(/\| 配置服务器成员数 +\| WARN +\| 1 个成员 /.test(out) ? 'cfg members' : out);
  // 前面的 mt.balancer aborted 往排空中的 sh3 迁块：6.0 起记一条 aborted（6.0、8.0.4 实测），这一项是 WARN
  print(/\| 近 24 小时的迁移 +\| (OK +\| \d+ 次|WARN +\| \d+ 次，失败 1 次：aborted) /.test(out) ? 'migrations' : out);
  print(/\| 元数据规模 +\| INFO +\| chunks \d+（/.test(out) ? 'meta' : out);
  print((v7 ? /\| 分布式锁 +\| SKIP +\| 7\.0 起/ : /\| 分布式锁 +\| OK +\| 没有持有中的 /).test(out) ? 'locks' : out);
  print(/\| 长时间运行的操作 +\| (OK|SKIP) /.test(out) && /\| 连接数 +\| OK /.test(out) ? 'ops conns' : out);
  print(!/\| (FCV 版本|缓存使用率|磁盘空间|副本集成员|TTL 线程|profiler) /.test(out) ? 'no mongod rows' : out);
  out = capOut(function () { mt.status({ showCmd: false, interval: 0 }); });
  // numHostsTargeted 4.0 起才有，3.6 没有 allShards 这一行
  var v36 = db.version().indexOf('3.6') === 0;
  print(/\n +sharding\.configLag: \d+s\n/.test(out) && /\n +sharding\.staleConfig: \d+\n/.test(out) && /\n +sharding\.allShards: /.test(out) !== v36 ? 'status sharding' : out);
}, ['head', 'cfg ok', 'shards ok', 'routers ok', 'balancer off', 'cfg members', 'migrations', 'meta', 'locks', 'ops conns', 'no mongod rows', 'status sharding']);

// mt.cmds() 里的 runsOn 和实际行为对得上（test/lib.js 的 topoCheck）
run('topology labels: mongos', function () { topoCheck('mongos', 'zh'); }, ['topology labels match on mongos']);
finish();
