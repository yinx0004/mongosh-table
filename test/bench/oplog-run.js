// One measurement against a filled oplog (test/bench/oplog.sh), in a fresh
// shell so VmHWM (peak RSS of this shell process) belongs to this run only.
// Prints one JSON line: wall ms, server-side scannedObjects and open cursors
// before / after, client VmHWM after loading mongotab.js and after the run,
// and the note lines MongoTab printed. Works in mongo and mongosh.
//   CASE = 'el':  mt.elections({history: true, hours: HOURS[, maxTimeMS: MTO]})
//   CASE = 'hot': mt.hot({history: true, seconds: SECS}), SECS reaching back to FROM (epoch s) + 5 s
//   CASE = 'raw': for comparison, the same oplog range as 'hot' read without
//                 a projection, one batch at a time (nothing kept), counting bytes
load('/w/mongotab.js');
function hwm() {
  var s = null;
  try { s = typeof require === 'function' ? require('fs').readFileSync('/proc/self/status', 'utf8') : cat('/proc/self/status'); } catch (e) { return null; }
  var x = /VmHWM:\s+(\d+)/.exec(s);
  return x ? Math.round(+x[1] / 1024) : null;
}
function srv() {
  var s = db.adminCommand({ serverStatus: 1 }), qe = (s.metrics || {}).queryExecutor || {}, cur = ((s.metrics || {}).cursor || {}).open || {};
  return { scanned: +(qe.scannedObjects || 0), open: +(cur.total || 0) };
}
var bs = typeof Object.bsonsize === 'function' ? Object.bsonsize : bsonsize;
var lines = [], realPrint = print, r = { case: CASE };
if (typeof FROM !== 'undefined') var SECS = Math.ceil(Date.now() / 1000 - FROM) + 5;
print = function () { lines.push(Array.prototype.slice.call(arguments).join(' ')); };
var s0 = srv(), m0 = hwm(), t0 = Date.now();
if (CASE === 'el') {
  var eo = { history: true, hours: HOURS };
  if (typeof MTO !== 'undefined') eo.maxTimeMS = MTO;
  r.opts = eo;
  mt.elections(eo);
} else if (CASE === 'hot') {
  r.opts = { history: true, seconds: SECS };
  mt.hot(r.opts);
} else if (CASE === 'raw') {
  var now = db.adminCommand({ hello: 1 }).localTime || db.adminCommand({ isMaster: 1 }).localTime;
  var from = Timestamp(Math.floor(now.getTime() / 1000) - SECS, 0), loc = db.getSiblingDB('local');
  var res = loc.runCommand({ find: 'oplog.rs', filter: { ts: { $gte: from } }, oplogReplay: true, batchSize: 1000 }), n = 0, bytes = 0, maxDoc = 0;
  for (;;) {
    var bt = res.cursor.firstBatch || res.cursor.nextBatch || [];
    for (var i = 0; i < bt.length; i++) { var z = bs(bt[i]); n++; bytes += z; if (z > maxDoc) maxDoc = z; }
    if (!+res.cursor.id) break;
    res = loc.runCommand({ getMore: res.cursor.id, collection: 'oplog.rs', batchSize: 1000 });
  }
  r.opts = { seconds: SECS };
  r.entries = n; r.MB = Math.round(bytes / 1048576); r.maxDocMB = Math.round(maxDoc / 104857.6) / 10;
}
r.ms = Date.now() - t0;
var s1 = srv();
r.scanned = s1.scanned - s0.scanned; r.cursorsBefore = s0.open; r.cursorsAfter = s1.open;
r.hwmLoadedMB = m0; r.hwmAfterMB = hwm();
r.notes = lines.join('\n').split('\n').filter(function (l) { return /maxTimeMS|oplogEntries|events|注：|Note|只读到|超时|time limit/i.test(l); }).slice(0, 8);
print = realPrint;
print(JSON.stringify(r));
