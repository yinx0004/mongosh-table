// Fill the oplog of the server this shell is connected to (run inside the
// server's container by test/bench/oplog.sh; works in mongo and mongosh).
//   MODE = 'fill': MB megabytes of updates to bench.items (1000 documents;
//          half the updates go to _id 0-9), each $set of a 16 KB string cut
//          from a random pool at a random offset, so the collection stays
//          small and the oplog wraps.
//   MODE = 'big':  N inserts of SIZE MB documents into bench.big.
// Variables come in with --eval before this file.
var abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', parts = [];
for (var i = 0; i < 1 << 16; i++) parts.push(abc.charAt(Math.floor(Math.random() * 64)));
var chunk = parts.join(''), pool = '';
for (var j = 0; j < 16; j++) pool += chunk.split('').reverse().join('').slice(j * 7) + chunk.slice(0, j * 7);   // 1 MB, not one repeated block
var b = db.getSiblingDB('bench');
if (MODE === 'fill') {
  var c = b.items, d = [], pad = 16384, batch = 500, target = MB * 1048576, done = 0, t0 = Date.now();
  c.drop();
  for (var k = 0; k < 1000; k++) d.push({ _id: k, n: 0 });
  c.insertMany(d);
  while (done < target) {
    var bulk = c.initializeUnorderedBulkOp();
    for (var u = 0; u < batch; u++) {
      var id = Math.random() < 0.5 ? Math.floor(Math.random() * 10) : Math.floor(Math.random() * 1000);
      var off = Math.floor(Math.random() * (pool.length - pad));
      bulk.find({ _id: id }).updateOne({ $set: { pad: pool.substr(off, pad) }, $inc: { n: 1 } });
    }
    bulk.execute();
    done += batch * pad;
    if (done % (256 * 1048576) < batch * pad) print('filled ' + Math.round(done / 1048576) + ' MB, ' + Math.round((Date.now() - t0) / 1000) + ' s');
  }
} else if (MODE === 'big') {
  var big = '';
  for (var m = 0; m < SIZE; m++) big += pool;
  for (var n = 0; n < N; n++) b.big.insertOne({ _id: 'big' + n, pad: big });
  print('inserted ' + N + ' x ' + SIZE + ' MB');
}
var st = db.getSiblingDB('local').oplog.rs.stats();
print('oplog size ' + Math.round(st.size / 1048576) + ' MB, maxSize ' + Math.round(st.maxSize / 1048576) + ' MB, count ' + st.count);
