// Run by test/shard.sh after test/shard.js, once the sh3 container is stopped:
// mt.pool() on mongos should show sh3 as unreachable, with notes.
load('test/lib.js');
load('mongotab.js');

print('### env server=' + db.version() + ' shell=' + SHELL + ' (mongos, sh3 stopped)');
mt.config({ lang: 'zh', tz: 'UTC' });
function capOut(fn) {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { fn(); } finally { G.print = realPrint; }
  return lines.join('\n');
}
// 复制集监视器要过一会儿（几秒到几十秒）才发现 sh3 连不上；先让 mongos 去连一下 sh3
var out = '';
for (var i = 0; i < 90; i++) {
  try { db.getSiblingDB('admin').runCommand({ listDatabases: 1, nameOnly: true }); } catch (e) { }
  out = capOut(function () { mt.pool({ showCmd: false }); });
  if (/\| unreachable /.test(out)) break;
  sleep(1000);
}
run('sh3 down: mt.pool', function () {
  print(/\| \S+-sh3:27017 \| sh3 +\| unreachable \|/.test(out) ? 'sh3 unreachable' : out);
  print(/\| \S+-sh1:27017 \| sh1 +\| PRIMARY +\|/.test(out) ? 'sh1 still primary' : out);
  print(/注意：复制集监视器连不上 \S+-sh3:27017/.test(out) ? 'down note' : out);
  print(/注意：副本集 sh3 没有主节点/.test(out) ? 'no primary note' : out);
}, ['sh3 unreachable', 'sh1 still primary', 'down note', 'no primary note']);

// mt.check()：sh3 连不上是 CRIT，下一步是 mt.pool()、mt.shards()
run('sh3 down: mt.check', function () {
  var out = capOut(function () { mt.check({ showCmd: false, maxCol: 0 }); });
  print(/\| 分片 +\| CRIT +\| 3 个分片：sh3 都连不上 /.test(out) ? 'shards crit' : out);
  print(/\| 配置服务器 +\| OK /.test(out) ? 'cfg ok' : out);
  // 6.0 起 shard.js 的 mt.balancer aborted 留下一条 aborted 的迁移，迁移那一项是 WARN，下一步多一个 mt.balancer()
  print(/分片集群（CRIT）：mt\.pool\(\)，(mt\.balancer\(\)，)?mt\.shards\(\)\n/.test(out) ? 'next' : out);
}, ['shards crit', 'cfg ok', 'next']);

finish();
