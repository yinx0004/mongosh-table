// Checks the timeout boundaries that docs/{zh,en}/commands.md states, against
// the server this shell is connected to (test/bench/bounds.sh). Writes only to
// the database mtbounds. HOST comes in with --eval. Works in mongo and mongosh.
var b = db.getSiblingDB('mtbounds'), adm = db.getSiblingDB('admin');
function rec(k, v) { print(k + ': ' + v); }
function errOf(r) { return r.ok ? null : (r.codeName || 'code ' + r.code); }
// mongosh throws on ok: 0, the old shell returns it (and mongosh does not catch a return inside try)
function run(d, c) { var res; try { res = d.runCommand(c); } catch (x) { res = { ok: 0, codeName: x.codeName, code: x.code }; } return res; }
b.dropDatabase();
var docs = [];
for (var i = 0; i < 40; i++) docs.push({ _id: i });
b.w.insertMany(docs);
rec('server', db.version());

// 1. find's maxTimeMS covers its getMores: 100 ms of work per document, 2 per batch, 1500 ms
var r = run(b, { find: 'w', filter: { $where: 'sleep(100); return true;' }, batchSize: 2, maxTimeMS: 1500 }), n = 0, e = errOf(r), t0 = Date.now();
if (!e) {
  n = r.cursor.firstBatch.length;
  while (+r.cursor.id) { var g = run(b, { getMore: r.cursor.id, collection: 'w', batchSize: 2 }); e = errOf(g); if (e) break; n += g.cursor.nextBatch.length; r = g; }
}
rec('1. find maxTimeMS 1500, 100 ms per document, 2 per batch', 'read ' + n + ' of 40 documents in ' + (Date.now() - t0) + ' ms, then ' + (e || 'no error'));

// 2. ... but only the time spent executing: 1500 ms idle between getMores of a fast find with maxTimeMS 1000
r = run(b, { find: 'w', batchSize: 10, maxTimeMS: 1000 }); n = r.cursor.firstBatch.length; e = null;
while (+r.cursor.id) { sleep(1500); g = run(b, { getMore: r.cursor.id, collection: 'w', batchSize: 10 }); e = errOf(g); if (e) break; n += g.cursor.nextBatch.length; r = g; }
rec('2. find maxTimeMS 1000, 1500 ms idle between getMores', 'read ' + n + ' of 40 documents, ' + (e || 'no error'));

// 3. getMore itself cannot carry maxTimeMS (not an awaitData cursor)
r = run(b, { find: 'w', batchSize: 2 });
g = run(b, { getMore: r.cursor.id, collection: 'w', batchSize: 2, maxTimeMS: 1000 });
rec('3. getMore with maxTimeMS', errOf(g) || 'accepted');
b.runCommand({ killCursors: 'w', cursors: [r.cursor.id] });

// 4. listCollections builds its whole result in the first command: a collection made between batches is not in it
for (var c = 0; c < 10; c++) b.createCollection('c' + c);
r = b.runCommand({ listCollections: 1, nameOnly: true, cursor: { batchSize: 1 } });
var names = r.cursor.firstBatch.map(function (x) { return x.name; });
b.createCollection('late');
while (+r.cursor.id) { r = run(b, { getMore: r.cursor.id, collection: '$cmd.listCollections', batchSize: 1 }); names = names.concat(r.cursor.nextBatch.map(function (x) { return x.name; })); }
rec('4. listCollections, batchSize 1, collection "late" created after the first batch', names.length + ' names, late ' + (names.indexOf('late') >= 0 ? 'listed' : 'not listed') + ' (now ' + b.getCollectionNames().length + ' collections)');

// 5. $currentOp too: connections opened between batches are not in it
r = adm.runCommand({ aggregate: 1, pipeline: [{ $currentOp: { allUsers: true, idleConnections: true } }, { $project: { appName: 1 } }], cursor: { batchSize: 1 } });
var ops = r.cursor.firstBatch.slice(), late = [];
for (var k = 0; k < 3; k++) { var cn = new Mongo('mongodb://' + HOST + '/?directConnection=true&appName=mtbounds-late'); cn.getDB('admin').runCommand({ ping: 1 }); late.push(cn); }
while (+r.cursor.id) { r = run(adm, { getMore: r.cursor.id, collection: '$cmd.aggregate', batchSize: 1 }); ops = ops.concat(r.cursor.nextBatch); }
var inCur = ops.filter(function (x) { return x.appName === 'mtbounds-late'; }).length;
var now = adm.aggregate([{ $currentOp: { allUsers: true, idleConnections: true } }, { $match: { appName: 'mtbounds-late' } }]).toArray().length;
rec('5. $currentOp, batchSize 1, 3 connections opened after the first batch', ops.length + ' entries, ' + inCur + ' of them the new connections (a new $currentOp sees ' + now + ')');
b.dropDatabase();
