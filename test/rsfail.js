// MongoTab test of the mt.rsconf() failure simulation on a real five-member
// replica set. Run with test/rsfail.sh, which sets MT_PHASE and MT_HOSTS
// (m1 to m5) and stops members between phases.
load('test/lib.js');
load('mongotab.js');

print('### env server=' + db.version() + ' shell=' + SHELL + ' (rsfail: ' + MT_PHASE + ')');
mt.config({ lang: 'zh', tz: 'UTC' });
function capOut(fn) {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { fn(); } finally { G.print = realPrint; }
  return lines.join('\n');
}
// 表格的列宽随内容变：比较时把连续空格当成一个
function has(out, list) {
  var sp = function (x) { return x.replace(/ +/g, ' '); }, o2 = sp(out), miss = list.filter(function (x) { return o2.indexOf(sp(x)) < 0; });
  return miss.length ? 'missing ' + JSON.stringify(miss) + '\n' + out : 'ok';
}
var H = MT_HOSTS, sim = function (o) { return capOut(function () { mt.rsconf(Object.assign({ showCmd: false, maxCol: 200, width: 400 }, o || {})); }); };
// 一行场景：名字开头的那一行
function rowOf(out, name) { return out.split('\n').filter(function (l) { return l.indexOf('| ' + name + ' ') === 0; })[0] || 'no row ' + name; }
// mongosh 把写关注错误当异常抛出，老 shell 放在返回值里
function majWrite(ms) {
  try {
    var r = db.getSiblingDB('mtrsfail').runCommand({ insert: 't', documents: [{ at: new Date() }], writeConcern: { w: 'majority', wtimeout: ms } });
    return r.writeConcernError ? 'WriteConcernFailed' : r.ok ? 'acknowledged' : 'error ' + r.codeName;
  } catch (e) { return /WriteConcern|waiting for replication timed out/.test(String(e && (e.name + ' ' + e.message))) ? 'WriteConcernFailed' : 'error ' + e; }
}

if (MT_PHASE === 'all') {
  run('rsfail: all up', function () {
    var out = sim({ failures: 1 });
    print(has(out, ['electionMajority: 3 / 4', 'writeMajority: 3 / 3', 'electable: 配置 2（' + H[0] + '、' + H[1] + '），现在 2（' + H[0] + '、' + H[1] + '）',
      'tolerance: 配置：选举 1（Quorum 1、Electability 1）、majority 写入 0、数据副本 2；现在：同配置']));
    print(/DELAYED（要等 \S+-m4:27017，5s） \| 3（\+延迟 1） \| 1 \/ 0 \/ 2 \|/.test(rowOf(out, '现在')) ? 'now delayed' : rowOf(out, '现在'));
    print(/UNAVAILABLE（确认 2 \/ 3）/.test(rowOf(out, H[1] + ' 不可用')) ? 'm2 down unavailable' : out);
    print(/DELAYED/.test(rowOf(out, H[2] + '（仲裁） 不可用')) ? 'arbiter down delayed' : out);
  }, ['ok', 'now delayed', 'm2 down unavailable', 'arbiter down delayed']);
  // DELAYED：写入要等延迟成员（5 秒），但能完成
  run('rsfail: all up, majority write', function () { print(majWrite(30000)); }, ['acknowledged']);
}

if (MT_PHASE === 'm2') {
  run('rsfail: m2 down', function () {
    print(has(sim(), ['electable: 配置 2（' + H[0] + '、' + H[1] + '），现在 1（' + H[0] + '）',
      '现在：选举 0（Quorum 0、Electability 0）、majority 写入 UNAVAILABLE（确认 2 / 3）、数据副本 1']));
  }, ['ok']);
  // UNAVAILABLE 和实际一致：等满 wtimeout 也等不到确认
  run('rsfail: m2 down, majority write', function () { print(majWrite(8000)); }, ['WriteConcernFailed']);
}

if (MT_PHASE === 'm2m4') {
  run('rsfail: m2 and m4 down', function () {
    var out = sim();
    print(has(out, ['seenFrom: ' + H[0] + ' (SECONDARY)', '现在：选举 UNAVAILABLE（能投票的 2 个，要 3）、majority 写入 UNAVAILABLE（没有主节点）']));
    print(rs.status().members.some(function (m) { return m.stateStr === 'PRIMARY'; }) ? 'a primary' : 'no primary');
  }, ['ok', 'no primary']);
}

if (MT_PHASE === 'm1') {
  run('rsfail: m1 down, simulated', function () {
    var r = rowOf(sim({ failures: 1 }), H[0] + ' 不可用').replace(/ +/g, ' ');
    print(r.indexOf('| OK（3，要 3） | ' + H[1] + ' |') > 0 ? 'm2 electable' : r);
  }, ['m2 electable']);
}

if (MT_PHASE === 'm1-after') {
  run('rsfail: m1 down, real', function () {
    var p = rs.status().members.filter(function (m) { return m.stateStr === 'PRIMARY'; })[0];
    print(p ? 'primary ' + (p.name === H[1] ? 'm2' : p.name) : 'no primary');
  }, ['primary m2']);
}

finish();
