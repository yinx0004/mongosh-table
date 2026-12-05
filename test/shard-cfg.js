// Run by test/shard.sh directly against the config server (a one-node replica
// set): mt.check() there shows the sharding section for a config server. With
// PHASE = 'lock', a migration is stalled (its recipient is fsyncLocked) and
// holds the collection's distributed lock (3.6-6.0).
load('test/lib.js');
load('mongotab.js');

var phase = typeof PHASE === 'string' ? PHASE : 'healthy';
print('### env server=' + db.version() + ' shell=' + SHELL + ' (config server, ' + phase + ')');
mt.config({ lang: 'zh', tz: 'UTC' });
function capOut(fn) {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { fn(); } finally { G.print = realPrint; }
  return lines.join('\n');
}
var v7 = /^([7-9]|\d\d)\./.test(db.version());
if (phase === 'lock') {
  run('config server: held lock', function () {
    var o = capOut(function () { mt.check({ showCmd: false, maxCol: 0, domain: 'sharding' }); });
    print(/\| 分布式锁 +\| OK +\| 1 个持有中，最久 \d+s shop\.orders +\| /.test(o) ? 'held' : o);
  }, ['held']);
} else {
  run('config server: mt.check', function () {
    var o = capOut(function () { mt.check({ showCmd: false, maxCol: 0 }); });
    print(/role: PRIMARY \(cfg\)/.test(o) && o.indexOf('配置服务器：分片集群一节只看这个副本集') >= 0 ? 'head' : o);
    print(/\| 配置服务器成员数 +\| WARN +\| 1 个成员 /.test(o) ? 'members' : o);
    print(/\| 配置服务器提交点 +\| OK +\| 提交点落后最新写入 \d+s /.test(o) ? 'commit' : o);
    // shard.js 的 mt.balancer aborted 在 6.0 起留下一条 aborted 的迁移
    print(/\| 近 24 小时的迁移 +\| (OK +\| \d+ 次|WARN +\| \d+ 次，失败 1 次：aborted) /.test(o) ? 'migrations' : o);
    print(/\| 元数据规模 +\| INFO +\| chunks \d+（[^）]+）；collections \d+；changelog .+ \/ 200\.0 MB /.test(o) ? 'meta' : o);
    print((v7 ? /\| 分布式锁 +\| SKIP +\| 7\.0 起/ : /\| 分布式锁 +\| OK +\| 没有持有中的 /).test(o) ? 'locks' : o);
    // mongos 才有的项不出现；逐个集合的检查写明没有用户集合，不是“0/0 个、OK”
    print(!/\| (分片|其他 mongos|均衡器|路由表刷新) /.test(o) ? 'no mongos rows' : o);
    print(/\| TTL 超期 +\| SKIP +\| 配置服务器上没有用户集合 /.test(o) && !/0\/0/.test(o) ? 'no user colls' : o);
  }, ['head', 'members', 'commit', 'migrations', 'meta', 'locks', 'no mongos rows', 'no user colls']);
}
finish();
