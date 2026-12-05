// Run by test/shard.sh after test/shard-down.js, once the config server is
// stopped too: mt.check() on mongos should say so without reading the config
// servers, and finish within a bounded time.
load('test/lib.js');
load('mongotab.js');

print('### env server=' + db.version() + ' shell=' + SHELL + ' (mongos, sh3 and the config server stopped)');
mt.config({ lang: 'zh', tz: 'UTC' });
function capOut(fn) {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { fn(); } finally { G.print = realPrint; }
  return lines.join('\n');
}
// 复制集监视器要过一会儿才发现配置服务器连不上
var out = '';
for (var i = 0; i < 90; i++) {
  out = capOut(function () { mt.pool({ showCmd: false }); });
  if (/\| \S+-cfg:27017 \| cfg +\| unreachable /.test(out)) break;
  sleep(1000);
}
run('config down: mt.pool', function () { print(/\| \S+-cfg:27017 \| cfg +\| unreachable /.test(out) ? 'cfg unreachable' : out); }, ['cfg unreachable']);
// 不读 listShards、config.mongos、balancerStatus（实测这时要等满 maxTimeMS）；8.0.4 上 mongos 的 $currentOp 这时也要等满 maxTimeMS（10 秒），
// 所以整个检查限 25 秒
run('config down: mt.check', function () {
  var t0 = Date.now(), o = capOut(function () { mt.check({ showCmd: false, maxCol: 0 }); }), ms = Date.now() - t0;
  print(/\| 配置服务器 +\| CRIT +\| cfg：0\/1 个成员连得上，没有主节点，\d+(s|m \d+s) 前通信过 /.test(o) ? 'cfg crit' : o);
  print(/\| 分片 +\| CRIT +\| 3 个分片：sh3 都连不上（没读到 listShards，分片取自 connPoolStats） /.test(o) ? 'shards from pool' : o);
  print(/\| 其他 mongos +\| UNKNOWN +\| 没查：配置服务器的成员都连不上 /.test(o) ? 'routers skipped' : o);
  print(/\| 均衡器 +\| UNKNOWN +\| 没查：配置服务器的成员都连不上 /.test(o) ? 'balancer skipped' : o);
  print(/\| 近 24 小时的迁移 +\| UNKNOWN +\| 没查：配置服务器的成员都连不上 /.test(o) && /\| 元数据规模 +\| UNKNOWN +\| 没查：/.test(o) ? 'config db skipped' : o);
  print(/检查不完整/.test(o) ? 'incomplete' : o);
  print(ms < 25000 ? 'bounded' : 'took ' + ms + ' ms\n' + o);
}, ['cfg crit', 'shards from pool', 'routers skipped', 'balancer skipped', 'config db skipped', 'incomplete', 'bounded']);
run('config down: mt.status', function () {
  var o = capOut(function () { mt.status({ showCmd: false, interval: 0 }); });
  var m = /\n +sharding\.configLag: (\S+)\n/.exec(o);
  print(m && m[1] !== '0s' ? 'config lag' : o);
}, ['config lag']);

finish();
