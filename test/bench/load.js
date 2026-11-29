// Application load on HOST: WORKERS (8) concurrent workers, each looping over
// findOne by a random _id (90%) and a small update (10%) on bench.items
// (10000 documents, seeded by test/bench/conns.sh). Prints one JSON line per
// second: {s: epoch second, n: requests finished, h: latency histogram}, with
// bucket k counting latencies up to 0.1 ms * 1.25^k, so any window of seconds
// can be merged exactly for P99 and throughput.
const host = process.env.HOST, W = +process.env.WORKERS || 8, B = 64;
const m = new Mongo('mongodb://' + host + '/?directConnection=true&maxPoolSize=' + (W + 4) + '&appName=bench-load');
m.getDB('admin').runCommand({ ping: 1 });
const coll = m._serviceProvider.mongoClient.db('bench').collection('items');
const now = function () { return Number(process.hrtime.bigint()) / 1e6; };
let cur = null;
function rec(ms) {
  const s = Math.floor(Date.now() / 1000);
  if (!cur || cur.s !== s) {
    if (cur) process.stdout.write(JSON.stringify(cur) + '\n');
    cur = { s: s, n: 0, h: new Array(B).fill(0) };
  }
  cur.n++;
  cur.h[Math.max(0, Math.min(B - 1, Math.ceil(Math.log(Math.max(ms, 0.1) / 0.1) / Math.log(1.25))))]++;
}
async function worker() {
  while (true) {
    const id = Math.floor(Math.random() * 10000), t = now();
    try {
      if (Math.random() < 0.1) await coll.updateOne({ _id: id }, { $inc: { n: 1 } });
      else await coll.findOne({ _id: id });
    } catch (e) { }
    rec(now() - t);
  }
}
for (let i = 0; i < W; i++) worker();
while (true) sleep(60000);
