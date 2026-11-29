// Hold N idle connections to HOST: APPS clients (appName app0, app1, ...) with
// minPoolSize = maxPoolSize = N / APPS each. The driver opens a pool's
// connections a couple at a time, so more apps fill up faster. Runs until the
// container is stopped. Run with mongosh --nodb (test/bench/conns.sh does).
const n = +process.env.N, apps = +process.env.APPS || 20, host = process.env.HOST;
const per = Math.max(1, Math.ceil(n / apps)), keep = [];
for (let i = 0; i < apps; i++) {
  const c = new Mongo('mongodb://' + host + '/?directConnection=true&maxConnecting=10&minPoolSize=' + per + '&maxPoolSize=' + per + '&appName=app' + i);
  c.getDB('admin').runCommand({ ping: 1 });
  keep.push(c);
}
print('holding ' + apps + ' x ' + per);
while (true) sleep(60000);
