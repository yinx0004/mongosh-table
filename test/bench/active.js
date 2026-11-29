// Keep K operations running on HOST: K concurrent sleep commands (a test
// command: the server needs --setParameter enableTestCommands=1) with no lock,
// each on its own connection, reissued as soon as one ends. They cost no CPU
// and take no locks, so only the $currentOp side of the benchmark sees them.
const k = +process.env.K, host = process.env.HOST;
const m = new Mongo('mongodb://' + host + '/?directConnection=true&maxConnecting=10&maxPoolSize=' + (k + 2) + '&appName=bench-active');
m.getDB('admin').runCommand({ ping: 1 });
const mc = m._serviceProvider.mongoClient;
async function one() {
  while (true) {
    try { await mc.db('admin').command({ sleep: 1, secs: 600, lock: 'none' }); } catch (e) { await new Promise(function (r) { setTimeout(r, 1000); }); }
  }
}
for (let i = 0; i < k; i++) one();
print('active ' + k);
while (true) sleep(60000);
