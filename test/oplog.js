// MongoTab test of the truncation section of mt.oplog() on a real replica set
// whose oplog grows past its 50 MB limit. Run with test/oplog.sh, which sets
// MT_PHASE, writes and stops members between phases.
load('test/lib.js');
load('mongotab.js');

print('### env server=' + db.version() + ' shell=' + SHELL + ' (oplog: ' + MT_PHASE + ')');
mt.config({ lang: 'zh', tz: 'UTC' });
function capOut(fn) {
  var lines = [], realPrint = G.print;
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  try { fn(); } finally { G.print = realPrint; }
  return lines.join('\n');
}
function has(out, list, not) {
  var miss = list.filter(function (x) { return out.indexOf(x) < 0; }), bad = (not || []).filter(function (x) { return out.indexOf(x) >= 0; });
  return miss.length || bad.length ? 'missing ' + JSON.stringify(miss) + ' unexpected ' + JSON.stringify(bad) + '\n' + out : 'ok';
}
var v = db.version().split('.').map(Number), v40 = v[0] >= 4;
var op = function () { return capOut(function () { mt.oplog({ showCmd: false }); }); };
var fillOf = function (out) { var x = /fill: ([\d.]+)%/.exec(out); return x ? Number(x[1]) : null; };

if (MT_PHASE === 'healthy') {
  // 截断过（至少一次），没超出上限，没有提示
  run('oplog: healthy', function () {
    var out = op();
    print(has(out, ['── oplog 截断 ──', 'commitPoint: ', 'startup.oplogSizeMB: 50'], ['注意：', 'truncations: 0 次']));
    print(fillOf(out) <= 110 ? 'ok fill' : out);
  }, ['ok', 'ok fill']);
}

if (MT_PHASE === 'stuck') {
  // 4.0 起提交点卡住时不截断：超出上限，说是提交点；3.6 照样截断
  run('oplog: commit point stuck', function () {
    var out = op();
    if (v40) {
      print(fillOf(out) > 110 ? 'ok over' : out);
      print(has(out, ['注意：oplog 是配置上限的 ', '；提交点落后最新一条 ', '：4.0 起 oplog 不删提交点之后的条目'], ['稳定 checkpoint 落后', 'oplogMinRetentionHours =']));
    } else {
      print(fillOf(out) <= 110 ? 'ok over' : out);
      print(has(out, ['commitPoint: '], ['配置上限的']));
    }
  }, ['ok over', 'ok']);
}

if (MT_PHASE === 'retention') {
  // 4.4 起：提交点是新的，设了 minRetentionHours 1
  run('oplog: min retention', function () {
    var out = op();
    print(fillOf(out) > 110 ? 'ok over' : out);
    print(has(out, ['minRetentionHours: 1', '注意：oplog 是配置上限的 ', '；设了 oplogMinRetentionHours = 1：不到 1 小时的条目不删'], ['提交点落后最新一条']));
  }, ['ok over', 'ok']);
}

finish();
