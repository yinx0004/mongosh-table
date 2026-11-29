// The ways mt.conns() can enumerate connections, run against HOST, grouped by
// appName like mt.conns({groupBy: 'app'}):
//   old  what mt.conns() does now: every $currentOp record (with
//        clientMetadata) comes back to the shell, which groups them
//   A    two $currentOp: idle connections grouped on the server, then the
//        operations that are running, all of them, back to the shell
//   B    one $currentOp + $facet: distribution, active connections and the
//        read / write / long counts all on the server, plus at most 1000
//        running operations (small fields) for display
//   C    one $currentOp with only the needed fields projected; the shell groups
// Every aggregate has allowDiskUse: false. Runs variant V ITER times (and for
// at least MINMS ms), printing one JSON line per run: {v, i, start, end, ms,
// bytes, docs}. bytes is the BSON size of the replies, i.e. what came back.
const host = process.env.HOST, V = process.env.V, ITER = +process.env.ITER || 10, MINMS = +process.env.MINMS || 0;
const a = new Mongo('mongodb://' + host + '/?directConnection=true&appName=bench-runner').getDB('admin');
const ver = a.runCommand({ buildInfo: 1 }).versionArray, hasFirstN = ver[0] > 5 || (ver[0] === 5 && ver[1] >= 2);

function agg(pipe) {
  let r = a.runCommand({ aggregate: 1, pipeline: pipe, cursor: {}, allowDiskUse: false, maxTimeMS: 120000 });
  if (!r.ok) throw new Error(r.codeName + ': ' + r.errmsg);
  let bytes = bsonsize(r), docs = r.cursor.firstBatch, id = r.cursor.id;
  while (id && String(id) !== '0') {
    const g = a.runCommand({ getMore: id, collection: '$cmd.aggregate' });
    if (!g.ok) throw new Error(g.codeName + ': ' + g.errmsg);
    bytes += bsonsize(g);
    docs = docs.concat(g.cursor.nextBatch);
    id = g.cursor.id;
  }
  return { docs: docs, bytes: bytes };
}
const COP_IDLE = { $currentOp: { allUsers: true, idleConnections: true, idleSessions: true, truncateOps: true } };
const COP_ACTIVE = { $currentOp: { allUsers: true, idleSessions: false, truncateOps: true } };
const HAS_CLIENT = { $match: { $or: [{ client: { $exists: true } }, { client_s: { $exists: true } }] } };
// host: [v6]:port -> inside the brackets; one colon -> before it; otherwise as it is
const HOST = { $let: { vars: { c: { $ifNull: ['$client', '$client_s'] } }, in: { $cond: [{ $eq: [{ $substrBytes: ['$$c', 0, 1] }, '['] },
  { $substrBytes: ['$$c', 1, { $subtract: [{ $indexOfBytes: ['$$c', ']'] }, 1] }] },
  { $cond: [{ $eq: [{ $size: { $split: ['$$c', ':'] } }, 2] }, { $arrayElemAt: [{ $split: ['$$c', ':'] }, 0] }, '$$c'] }] } } };
const DRV = { $concat: [{ $ifNull: ['$clientMetadata.driver.name', ''] }, ' ', { $ifNull: ['$clientMetadata.driver.version', ''] }] };
// an operation counts as active unless it is a driver heartbeat long-poll (hello / isMaster with maxAwaitTimeMS)
const ACTIVE = { $cond: [{ $and: [{ $eq: ['$active', true] }, { $not: [{ $gt: ['$command.maxAwaitTimeMS', null] }] }] }, 1, 0] };
const CMD = { $let: { vars: { k: { $objectToArray: { $ifNull: ['$command', {}] } } }, in: { $cond: [{ $gt: [{ $size: '$$k' }, 0] }, { $arrayElemAt: ['$$k.k', 0] }, ''] } } };
const READS = ['find', 'aggregate', 'count', 'distinct', 'getMore'], WRITES = ['insert', 'update', 'delete', 'findAndModify'];
// per connection, then per app; lists capped at 20 with a total. Up to 5.1 one
// $group with $addToSet; from 5.2 $facet branches whose lists use $firstN, so
// their memory is bounded (hosts / drivers grouped straight from the records).
// distFacets gives the branches, to sit in a $facet of their own or in B's.
function perConnApp(withActive) {
  const perConn = { _id: { $ifNull: ['$connectionId', { $ifNull: ['$client', '$client_s'] }] }, host: { $first: HOST }, app: { $first: { $ifNull: ['$appName', ''] } }, drv: { $first: DRV } };
  if (withActive) perConn.act = { $max: ACTIVE };
  const perApp = { _id: '$app', conns: { $sum: 1 } };
  if (withActive) perApp.active = { $sum: '$act' };
  return [perConn, perApp];
}
function distStages(withActive) {   // up to 5.1
  const pc = perConnApp(withActive), perApp = pc[1];
  perApp.hosts = { $addToSet: '$host' }; perApp.drivers = { $addToSet: '$drv' };
  return [{ $group: pc[0] }, { $group: perApp },
    { $project: { conns: 1, active: 1, nHosts: { $size: '$hosts' }, hosts: { $slice: ['$hosts', 20] }, nDrivers: { $size: '$drivers' }, drivers: { $slice: ['$drivers', 20] } } }];
}
function distFacets(withActive) {
  if (!hasFirstN) return { dist: [HAS_CLIENT].concat(distStages(withActive)) };
  const pc = perConnApp(withActive), APP = { $ifNull: ['$appName', ''] };
  return {
    g: [HAS_CLIENT, { $group: pc[0] }, { $group: pc[1] }],
    h: [HAS_CLIENT, { $group: { _id: { app: APP, host: HOST } } }, { $group: { _id: '$_id.app', n: { $sum: 1 }, list: { $firstN: { input: '$_id.host', n: 20 } } } }],
    d: [HAS_CLIENT, { $group: { _id: { app: APP, drv: DRV } } }, { $group: { _id: '$_id.app', n: { $sum: 1 }, list: { $firstN: { input: '$_id.drv', n: 20 } } } }]
  };
}
function groupInShell(docs) {   // what mt.conns() does with the records today, roughly
  const by = {}, seen = {};
  docs.forEach(function (op) {
    const cl = op.client || op.client_s;
    if (!cl) return;
    const app = op.appName || '', g = by[app] || (by[app] = { conns: 0, active: 0, hosts: {}, drivers: {} });
    const id = op.connectionId != null ? 'id:' + op.connectionId : 'cl:' + cl;
    if (!seen[id]) { seen[id] = true; g.conns++; }
    g.hosts[String(cl).replace(/:\d+$/, '')] = true;
    const d = op.clientMetadata && op.clientMetadata.driver || op.drv;
    if (d) g.drivers[(d.name || '') + ' ' + (d.version || '')] = true;
    if (op.active) g.active++;
  });
  return by;
}
const RUN = {
  old: function () { const r = agg([COP_IDLE]); groupInShell(r.docs); return r; },
  A: function () {
    const q1 = agg(hasFirstN ? [COP_IDLE, { $facet: distFacets(false) }] : [COP_IDLE, HAS_CLIENT].concat(distStages(false))), q2 = agg([COP_ACTIVE, { $match: { active: true } }]);
    groupInShell(q2.docs);
    return { docs: q1.docs.concat(q2.docs), bytes: q1.bytes + q2.bytes };
  },
  B: function () {
    return agg([COP_IDLE, { $facet: Object.assign(distFacets(true), {
      ops: [{ $match: { active: true } }, { $project: { app: { $ifNull: ['$appName', ''] }, op: 1, secs_running: 1, cmd: CMD } },
        { $group: { _id: '$app', ops: { $sum: 1 },
          reads: { $sum: { $cond: [{ $or: [{ $in: ['$op', ['query', 'getmore']] }, { $in: ['$cmd', READS] }] }, 1, 0] } },
          writes: { $sum: { $cond: [{ $or: [{ $in: ['$op', ['insert', 'update', 'remove']] }, { $in: ['$cmd', WRITES] }] }, 1, 0] } },
          long: { $sum: { $cond: [{ $gte: ['$secs_running', 10] }, 1, 0] } } } }],
      sample: [{ $match: { active: true } }, { $project: { _id: 0, connectionId: 1, client: 1, appName: 1, op: 1, secs_running: 1, cmd: CMD } }, { $limit: 1000 }]
    }) }]);
  },
  C: function () {
    const r = agg([COP_IDLE, { $project: { _id: 0, connectionId: 1, client: 1, client_s: 1, appName: 1, drv: '$clientMetadata.driver', active: 1, op: 1, secs_running: 1,
      cmd: CMD, awaitMs: '$command.maxAwaitTimeMS' } }]);
    groupInShell(r.docs);
    return r;
  }
};
const t00 = Date.now();
for (let i = 0; i < ITER || Date.now() - t00 < MINMS; i++) {
  const start = Date.now(), r = RUN[V](), end = Date.now();
  print(JSON.stringify({ v: V, i: i, start: start, end: end, ms: end - start, bytes: r.bytes, docs: r.docs.length }));
}
