// What serverStatus().metrics.commands counts as failed. Run with test/cmdfail.sh,
// which starts a one-node replica set (writes, write concern) and a mongod with
// --auth (Unauthorized). Each case reads metrics.commands right before and right
// after one runCommand and prints how much <command>.total and .failed went up.
// This tests MongoDB, not MongoTab: it backs the failed / failed% notes of
// mt.cmdstats() and docs/en/cmdstats-failed.md.
var AUTH = typeof cmdfailAuth !== 'undefined' && cmdfailAuth;

function num(x) { return x == null ? 0 : typeof x.toNumber === 'function' ? x.toNumber() : Number(x); }
function counters() { return db.getSiblingDB('admin').runCommand({ serverStatus: 1 }).metrics.commands; }
// <UNKNOWN> is a bare count, every other command is {total, failed}
function pair(c, name) {
  var x = c[name];
  if (x == null) return [0, 0];
  if (x.total == null) return [num(x), 0];
  return [num(x.total), num(x.failed)];
}
function codeOf(e) { return e.codeName || (e.code != null ? 'code ' + e.code : String(e.message || e).slice(0, 60)); }

function run(label, name, cmd, dbName) {
  var before = counters(), r, thrown = null;
  try { r = db.getSiblingDB(dbName || 'cmdfail').runCommand(cmd); } catch (e) { thrown = e; }
  var after = counters(), b = pair(before, name), a = pair(after, name), res;
  // mongosh throws on ok: 0 and on a writeConcernError; the legacy shell returns them
  if (thrown) res = /WriteConcern/.test(thrown.name || '') ? 'ok: 1, writeConcernError ' + codeOf(thrown) : 'ok: 0, ' + codeOf(thrown);
  else if (r.ok != 1) res = 'ok: 0, ' + codeOf(r);
  else if (r.writeErrors) res = 'ok: 1, writeErrors ' + codeOf(r.writeErrors[0]);
  else if (r.writeConcernError) res = 'ok: 1, writeConcernError ' + codeOf(r.writeConcernError);
  else res = 'ok: 1';
  print('### case ' + label + ' | ' + res + ' | ' + name + ' total+' + (a[0] - b[0]) + ' failed+' + (a[1] - b[1]));
}

print('### env server=' + db.version() + (AUTH ? ' (--auth)' : ' (replica set)'));
if (!AUTH) {
  var d = db.getSiblingDB('cmdfail');
  d.dropDatabase();
  d.runCommand({ insert: 'c', documents: [{ _id: 1 }] });
  d.runCommand({ createIndexes: 'u', indexes: [{ key: { u: 1 }, name: 'u_1', unique: true }] });
  d.runCommand({ insert: 'u', documents: [{ _id: 10, u: 1 }, { _id: 11, u: 2 }] });
  var docs = []; for (var i = 100; i < 110; i++) docs.push({ _id: i });
  d.runCommand({ insert: 's', documents: docs });

  run('insert, duplicate key', 'insert', { insert: 'c', documents: [{ _id: 1 }] });
  run('insert ordered, 2nd of 3 duplicate', 'insert', { insert: 'c', documents: [{ _id: 2 }, { _id: 1 }, { _id: 3 }], ordered: true });
  run('insert unordered, 2nd of 3 duplicate', 'insert', { insert: 'c', documents: [{ _id: 4 }, { _id: 1 }, { _id: 5 }], ordered: false });
  run('update to a duplicate key', 'update', { update: 'u', updates: [{ q: { _id: 11 }, u: { $set: { u: 1 } } }] });
  run('update, unknown modifier', 'update', { update: 'u', updates: [{ q: { _id: 11 }, u: { $nosuch: { u: 1 } } }] });
  run('delete, unknown operator', 'delete', { delete: 'u', deletes: [{ q: { $nosuch: 1 }, limit: 0 }] });
  run('findAndModify to a duplicate key', 'findAndModify', { findAndModify: 'u', query: { _id: 11 }, update: { $set: { u: 1 } } });
  run('insert, w: 5 on one node', 'insert', { insert: 'c', documents: [{ _id: 20 }], writeConcern: { w: 5, wtimeout: 1000 } });
  run('insert, w: unknown tag', 'insert', { insert: 'c', documents: [{ _id: 21 }], writeConcern: { w: 'nosuchtag' } });
  run('find over maxTimeMS', 'find', { find: 's', filter: { $where: 'sleep(30) || true' }, maxTimeMS: 5 });
  run('find, unknown operator', 'find', { find: 's', filter: { a: { $nosuch: 1 } } });
  run('find, limit of the wrong type', 'find', { find: 's', limit: 'x' });
  run('aggregate, unknown stage', 'aggregate', { aggregate: 's', pipeline: [{ $nosuch: 1 }], cursor: {} });
  run('getMore, no such cursor', 'getMore', { getMore: NumberLong('123456789'), collection: 's' });
  run('createIndexes, conflicting options', 'createIndexes', { createIndexes: 'u', indexes: [{ key: { u: 1 }, name: 'u_1', unique: false }] });
  run('no such command', '<UNKNOWN>', { nosuchcmd: 1 });
} else {
  run('insert without the privilege', 'insert', { insert: 'c', documents: [{ _id: 30 }] });
  run('find on a database without access', 'find', { find: 'c' }, 'other');
  run('dropDatabase without the privilege', 'dropDatabase', { dropDatabase: 1 });
}
