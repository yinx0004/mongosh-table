// Shared helpers for test/*.js. Scripts load it from the repo root:
//   load('test/lib.js')
// Works in mongosh and in the legacy mongo shell (no globalThis / process there).
var G = typeof globalThis !== 'undefined' ? globalThis : Function('return this')();
var LEGACY = typeof process === 'undefined';
var T = { fails: 0 };

// Environment variable, or '' when the shell cannot read it
// (the legacy shell only has _getEnv from 4.4 on).
function envVar(name) {
  if (!LEGACY) return process.env[name] || '';
  return typeof _getEnv === 'function' ? (_getEnv(name) || '') : '';
}
var ENV_READABLE = !LEGACY || typeof _getEnv === 'function';
var SHELL = LEGACY ? 'mongo ' + version() : 'mongosh ' + version();

// Run fn with print() captured, echo the output, then check that every
// expected string appears in it.
function run(label, fn, expects) {
  var lines = [];
  var realPrint = G.print;
  print('\n### ' + label);
  G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  var err = null;
  try { fn(); } catch (e) { err = e; } finally { G.print = realPrint; }
  var out = lines.join('\n');
  print(out);
  if (err) { T.fails++; print('!!FAIL ' + label + ': ' + err + (err && err.stack ? '\n' + err.stack : '')); return; }
  (expects || []).forEach(function (s) {
    if (out.indexOf(s) < 0) { T.fails++; print('!!FAIL ' + label + ': missing ' + JSON.stringify(s)); }
  });
}

// Time zone names need Intl, which the legacy shell lacks: there t() throws a
// clear message instead.
function runIanaTz(label, fn, expectsWithIntl) {
  if (typeof Intl !== 'undefined') return run(label, fn, expectsWithIntl);
  run(label, function () {
    try { fn(); print('no error thrown'); } catch (e) { print(e.message); }
  }, ["mongotab: 老的 mongo shell 不支持时区名 'Asia/Shanghai'"]);
}

// Print the summary and exit non-zero if anything failed.
// mt.vars({group}) 的表 → [{name, value, default, changed}]：按表头找列，去掉两边的空格
function vgTable(out) {
  var lines = out.split('\n'), head = null, rows = [];
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i];
    if (!/^\| /.test(l)) continue;
    var cells = l.split('|').slice(1, -1).map(function (c) { return c.trim(); });
    if (!head) { head = cells; continue; }
    var r = {};
    for (var j = 0; j < head.length; j++) r[head[j]] = cells[j];
    rows.push(r);
  }
  return rows;
}
// 每一行：已知的默认值不是 —（except 里的除外）；没标 changed 的值等于默认值；changed 的正好是 changedNames
function vgCheck(rows, names, except, changedNames) {
  var by = {}, bad = [];
  rows.forEach(function (r) { by[r.name] = r; });
  names.forEach(function (n) { if (!by[n]) bad.push('missing ' + n); });
  rows.forEach(function (r) {
    var isCh = r.changed === 'true', want = changedNames.indexOf(r.name) >= 0;
    if (except.indexOf(r.name) < 0 && r['default'] === '—') bad.push(r.name + ' default —');
    if (isCh !== want) bad.push(r.name + (isCh ? ' changed' : ' not changed'));
    if (!isCh && r['default'] !== '—' && r.value !== r['default']) bad.push(r.name + ' ' + r.value + ' != ' + r['default']);
  });
  return bad;
}
// 每个命令适用的部署（mt.cmds() 的 runsOn 列）和它在这台上的实际行为对得上：不适用的被拒绝，
// 适用的不被拒绝。kind 是当前连的：'standalone'（auth.sh）、'rs'（run.sh）、'mongos'（shard.sh）。
// 在库 mttopo 里建一个小集合给要集合名的命令用。lang：跑完以后恢复成哪种语言。
var TOPO_OK = { all: ['standalone', 'rs', 'mongos'], 'all*': ['standalone', 'rs', 'mongos'], mongod: ['standalone', 'rs'], 'replica set': ['rs'], mongos: ['mongos'] };
function topoCheck(kind, lang) {
  var cap = function (fn) {
    var lines = [], realPrint = G.print;
    G.print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
    try { fn(); } catch (e) { lines.push('THROWN ' + e); } finally { G.print = realPrint; }
    return lines.join('\n');
  };
  var d = db.getSiblingDB('mttopo');
  if (!d.c.findOne()) { d.c.insertOne({ _id: 1, a: 1, s: 'x' }); d.c.createIndex({ a: 1 }); }
  mt.config({ lang: 'en' });
  // mt.cmds() 的表：按分隔行里 + 的位置切列（command、cost、runsOn 三列都是 ASCII）
  var labels = {}, lines = cap(function () { mt.cmds(); }).split('\n'), cuts = null, head = null;
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i];
    if (/^\+-/.test(l)) { cuts = []; for (var p = 0; p < l.length; p++) if (l[p] === '+') cuts.push(p); continue; }
    if (!cuts || !/^\| /.test(l)) continue;
    var cells = []; for (var c = 0; c + 1 < cuts.length && c < 3; c++) cells.push(l.slice(cuts[c] + 1, cuts[c + 1]).trim());
    if (cells[0] === 'command') { head = cells; continue; }
    var k = /^mt\.(\w+)/.exec(cells[0]);
    if (k && head && head[2] === 'runsOn') labels[k[1]] = cells[2];
  }
  var calls = {
    ps: [], cursors: [], slow: [], top: [], latency: ['mttopo', { quick: true }], locks: [], waits: [], conflicts: ['mttopo.c'], hot: ['mttopo.c'],
    txns: [], repl: [], rsconf: [], elections: [], concern: [], flow: [], initialSync: [], shards: [], balancer: [], vars: [], engine: [], qstats: [],
    cmdstats: [], digest: ['mttopo.c'], bigops: ['mttopo.c'], profile: ['mttopo'], dbs: [], colls: ['mttopo'], frag: ['mttopo'], desc: ['mttopo.c'],
    bigdocs: ['mttopo.c'], idx: ['mttopo.c'], planCache: ['mttopo.c'], explain: [d.c.find({ a: 1 })], explainLog: [1], logQuery: [1], builds: [],
    unusedIdx: ['mttopo'], dupIdx: ['mttopo'], conns: [], users: ['mttopo'], pool: [], oplog: [], status: [], host: [], mem: [], check: [{ quick: true }],
    cache: ['mttopo'], ttl: ['mttopo'], log: []
  };
  // 拒绝时只打印一行 mongotab: mt.xxx() ...（别的提示里也可能提到 mongos）
  var REFUSED = /(^|\n)mongotab: mt\.\w+\(\) (must run on .*; this is a mongos|only works on a replica set; this is a standalone server|needs a mongos)/;
  var bad = [], n = 0;
  Object.keys(labels).forEach(function (k) {
    var ok = TOPO_OK[labels[k]];
    if (!ok) { bad.push(k + ': unknown label ' + JSON.stringify(labels[k])); return; }
    if (!calls[k]) { bad.push(k + ': no test call'); return; }
    var args = calls[k].slice(), last = args[args.length - 1];
    if (last && typeof last === 'object' && !last.hasNext && last.constructor === Object) last.showCmd = false; else args.push({ showCmd: false, interval: 0 });
    var out = cap(function () { mt[k].apply(mt, args); }), refused = REFUSED.test(out), want = ok.indexOf(kind) < 0;
    n++;
    if (refused !== want) bad.push(k + ' (' + labels[k] + ') on ' + kind + ': ' + (refused ? 'refused' : 'not refused') + ': ' + out.split('\n').slice(0, 2).join(' / ').slice(0, 200));
    // mongos 上的拒绝提示分得清 mongod 和副本集
    if (refused && kind === 'mongos' && labels[k] === 'mongod' && !/must run on a mongod \(a replica set member or a standalone\)/.test(out)) bad.push(k + ': mongod message: ' + out.slice(0, 200));
    if (refused && kind === 'mongos' && labels[k] === 'replica set' && !/must run on a replica set member/.test(out)) bad.push(k + ': replica set message: ' + out.slice(0, 200));
  });
  mt.config({ lang: lang || 'zh' });
  print(bad.length ? bad.join('\n') : 'topology labels match on ' + kind + ' (' + n + ' commands)');
  if (n < 49) print('only ' + n + ' commands labelled');
}
function finish() {
  print('\n### RESULT ' + (T.fails ? T.fails + ' FAILED' : 'ALL OK'));
  if (T.fails) quit(1);
}
