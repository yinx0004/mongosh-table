// See test/storm.sh. Runs in the legacy mongo shell and in mongosh.
var N = typeof NCONN === 'number' ? NCONN : 1000, MT = typeof MTFILE === 'string' ? MTFILE : 'mongotab.js';
load(MT);
mt.config({ lang: 'en', showCmd: false });
var adm = db.getSiblingDB('admin'), mongosh = typeof process !== 'undefined';
var t = db.getSiblingDB('stormt'); t.dropDatabase(); t.c.insertOne({ _id: 0 });
var txn = Number(db.version().split('.')[0]) >= 4, s = null;   // 3.6 没有事务
if (txn) { s = db.getMongo().startSession(); s.startTransaction(); s.getDatabase('stormt').c.insertOne({ _id: 1 }); }
var conns = [];
for (var i = 0; i < N; i++) {
  var m = new Mongo(mongosh ? 'mongodb://localhost:27017/?directConnection=true' : 'localhost:27017');
  m.getDB('admin').runCommand({ ping: 1 });
  conns.push(m);
}
var sOut = function () { return Number(adm.runCommand({ serverStatus: 1 }).network.bytesOut); };
var a0 = sOut(), a1 = sOut(), ssCost = a1 - a0;   // what one serverStatus reply costs
print('server ' + db.version() + ', mongotab ' + mt.version + ' (' + MT + '), connections.current ' + adm.serverStatus().connections.current);
function measure(label, fn) {
  var lines = [], real = print;
  print = function () { lines.push(Array.prototype.join.call(arguments, ' ')); };
  var b0 = sOut(), t0 = Date.now();
  try { fn(); } catch (e) { lines.push('ERROR ' + e.message); } finally { print = real; }
  var ms = Date.now() - t0, b1 = sOut(), out = lines.join('\n');
  var rows = (/(\d+) rows? in set/.exec(out) || [])[1];
  print(label + ': ' + Math.max(0, b1 - b0 - ssCost) + ' bytes, ' + ms + ' ms' + (rows ? ', ' + rows + ' rows' : '') +
    (/only the first \d+ entries|returned only the first/.test(out) ? ', PARTIAL' : '') + (/ERROR|failed|did not return/.test(out) ? ', ' + out.split('\n').filter(function (l) { return /ERROR|failed|did not return/.test(l); })[0] : ''));
  return out;
}
var tx = measure('mt.txns()', function () { mt.txns({ interval: 0 }); });
measure('mt.locks()', function () { mt.locks(); });
measure('mt.builds()', function () { mt.builds(); });
var ck = measure('mt.check() concurrency,transactions', function () { mt.check({ quick: true, domain: 'concurrency,transactions', thresholds: { txns: [0] } }); });
measure('mt.waits()', function () { mt.waits({ interval: 0 }); });
measure('mt.ps({all: true, limit: 0})', function () { mt.ps({ all: true, limit: 0 }); });
measure('mt.conns() (unchanged, for scale)', function () { mt.conns(); });
if (txn) print('idle transaction in mt.txns(): ' + (/\| idle +\|/.test(tx) || /state: idle/.test(tx) ? 'yes' : 'NO'));
if (txn) print('idle transaction in mt.check() txns: ' + (/Long transactions? +\| WARN/.test(ck) || /transactions +\| WARN/i.test(ck) ? 'yes' : 'NO'));
if (txn) s.abortTransaction();
