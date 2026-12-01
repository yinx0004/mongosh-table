# Slow queries and plans

[中文](../zh/queries.md) | **English** · [← README](../../README.en.md)

Example output comes from a 3-node replica set (`db1` / `db2` / `db3`) with 20,000 orders in `shop.orders`; the output is real. For every option and output column of a command, run `mt.help('name')` in the shell; what all commands share, cost levels and the pressure guard are in [For DBAs](commands.md).

## mt.slow(): slow queries

Like the MySQL slow query log. It reads what the profiler writes to the `system.profile` collection.

```js
mt.slow()                           // current database
mt.slow('shop')                     // another database; a db object works too: mt.slow(db.getSiblingDB('shop'))
mt.slow({ms: 500, ns: 'orders'})    // only those over 500 ms, only the orders collection
mt.slow('shop', {sort: 'ms'})       // slowest first
```

| Option | Meaning |
|---|---|
| `ms` | Only operations that took at least this many milliseconds; becomes `{millis: {$gte: ms}}` |
| `ns` | A collection name (`'orders'`) or a full `'db.collection'` |
| `sort` | `'desc'` (default, `{$natural: -1}`, newest first), `'asc'` (`{$natural: 1}`, oldest first), `'ms'` (`{millis: -1, ts: -1}`, slowest first; reads all of `system.profile` and sorts it), or a sort document such as `{docsExamined: -1}` |
| `count` | `true` also counts every matching entry (one `count` on `system.profile`); otherwise it reads one extra entry to tell whether there are more |

The header shows the profiler settings:

- The profiler is set per database: `level` 0 is off, 1 records operations slower than `slowms` milliseconds, 2 records everything; `sampleRate` is the fraction sampled.
- It is off by default. When it is, `mt.slow()` tells you to turn it on with `db.setProfilingLevel(1, {slowms: 100})`, which you run in each database.
- The `level` and `slowms` in the header come from the `profile` command. Before 4.4 they are not read while an operation or an open transaction holds a write lock on the database (it would make writes queue, see [mt.profile()](#mtprofile-profiler-settings)), which is noted under the table; the slow operations are listed as usual.

| Column | Meaning |
|---|---|
| `#` | Row number, used by `mt.explainLog(n)` / `mt.logQuery(n)` |
| `ts` | When the operation finished |
| `ms` | Duration in milliseconds (`millis`) |
| `op` | `query`, `update`, `insert`, `remove`, `command`... |
| `ns` | database.collection |
| `error` | The error when the operation failed, e.g. `MaxTimeMSExpired: operation exceeded time limit` (3.6 gives only the code: `code 50: ...`). The server records no scan or modify counts for a failed operation, so such a row has only the time, waits and error |
| `app` | The client's appName, to tell which program sent it |
| `plan` | Plan summary, e.g. `COLLSCAN`, `IXSCAN { status: 1 }` |
| `keysExamined` / `docsExamined` | Index keys and documents scanned |
| `nreturned` | Documents returned (reads) |
| `nMatched` / `nModified` / `nUpserted` | Documents an update matched, modified, upserted (`nUpserted` from 7.0) |
| `ninserted` / `ndeleted` | Documents inserted, deleted |
| `keysInserted` / `keysDeleted` | Index keys changed: the more indexes and indexed fields a write touches, the slower it is |
| `hasSortStage` / `usedDisk` | Sorted in memory (no index gave the order); a sort or aggregation spilled to disk |
| `numYield` | Times it yielded its locks |
| `writeConflicts` | Write conflicts: operations changing the same document at once retry against each other |
| `lockWaitMs` / `flowWaitMs` | Time spent waiting for locks, for flow control (ms) |
| `cacheWaitMs` | Time spent waiting for the WiredTiger cache (eviction) (ms) |
| `diskRead` / `diskReadMs` | Data read from disk and how long it took |
| `cpuMs` / `planningMs` | CPU time (7.0+, Linux); time to choose a plan (7.0+, shown from 1 ms) |
| `reslen` | Size of the reply to the client |
| `queryHash` | Hash of the query shape, matching `mt.planCache()` and the log (`planCacheShapeHash` from 8.0) |
| `client` / `user` | Client IP and user; no `user` without authentication |
| `command` | The command, without driver fields |

Each row lists only the fields that operation has: reads have no `nMatched`, writes no `nreturned`; `numYield`, `writeConflicts` and the waits are left out when 0. They are usually where the time went: a large `lockWaitMs` means waiting for locks, `cacheWaitMs` cache pressure, `diskReadMs` reading from disk, many `writeConflicts` a hot document.

```
> mt.slow()
-- db.getSiblingDB('shop').system.profile.find({}).sort({$natural: -1})
        db: shop
     level: 1
    slowms: 20
sampleRate: 1
*************************** 1. row ***************************
           #: 1
          ts: 2026-11-28 10:12:53.169
          ms: 10378
          op: query
          ns: shop.orders
         app: mongosh 2.14.2
        plan: IXSCAN { status: 1, createdAt: -1 }
keysExamined: 101
docsExamined: 101
   nreturned: 101
    numYield: 100
       cpuMs: 41.5
      reslen: 13.2 KB
   queryHash: FFC3D9E1
      client: 192.168.107.3
     command: {find: orders, filter: {$where: sleep(100) || true, status: NEW}}
*************************** 2. row ***************************
           #: 2
          ts: 2026-11-28 10:12:42.767
          ms: 28
          op: update
          ns: shop.orders
         app: mongosh 2.14.2
        plan: COLLSCAN
keysExamined: 0
docsExamined: 20000
    nMatched: 2223
   nModified: 2223
   nUpserted: 0
keysInserted: 0
 keysDeleted: 0
    numYield: 20
       cpuMs: 28.5
      client: 192.168.107.3
     command: {q: {customer.vip: true}, u: {$set: {level: gold}}, multi: true, upsert: false}
*************************** 3. row ***************************
           #: 3
          ts: 2026-11-28 10:12:42.733
          ms: 200
          op: query
          ns: shop.orders
         app: mongosh 2.14.2
        plan: IXSCAN { status: 1, createdAt: -1 }
keysExamined: 80
docsExamined: 80
   nreturned: 80
    numYield: 14
    diskRead: 208.6 KB
  diskReadMs: 0.1
       cpuMs: 13.8
  planningMs: 29.5
      reslen: 10.3 KB
   queryHash: FFC3D9E1
      client: 192.168.107.3
     command: {find: orders, filter: {$where: sleep(1) || true, status: NEW}, limit: 80}
3 rows in set
```

```
> mt.slow({sort: 'ms', limit: 2, vertical: true})
-- db.getSiblingDB('shop').system.profile.find({}).sort({millis: -1, ts: -1})
        db: shop
     level: 1
    slowms: 20
sampleRate: 1
*************************** 1. row ***************************
           #: 1
          ts: 2026-11-28 10:12:53.169
          ms: 10378
          op: query
          ns: shop.orders
         app: mongosh 2.14.2
        plan: IXSCAN { status: 1, createdAt: -1 }
keysExamined: 101
docsExamined: 101
   nreturned: 101
    numYield: 100
       cpuMs: 41.5
      reslen: 13.2 KB
   queryHash: FFC3D9E1
      client: 192.168.107.3
     command: {find: orders, filter: {$where: sleep(100) || true, status: NEW}}
*************************** 2. row ***************************
           #: 2
          ts: 2026-11-28 10:12:42.733
          ms: 200
          op: query
          ns: shop.orders
         app: mongosh 2.14.2
        plan: IXSCAN { status: 1, createdAt: -1 }
keysExamined: 80
docsExamined: 80
   nreturned: 80
    numYield: 14
    diskRead: 208.6 KB
  diskReadMs: 0.1
       cpuMs: 13.8
  planningMs: 29.5
      reslen: 10.3 KB
   queryHash: FFC3D9E1
      client: 192.168.107.3
     command: {find: orders, filter: {$where: sleep(1) || true, status: NEW}, limit: 80}
2 rows in set
only the first 2 are listed and there are more: {limit: 0} lists them all, {count: true} counts them
```

```
> mt.slow('crm')
-- db.getSiblingDB('crm').system.profile.find({}).sort({$natural: -1})
        db: crm
     level: 0
    slowms: 20
sampleRate: 1
Empty set
the profiler is off (level 0); turn it on with db.setProfilingLevel(1, {slowms: 100})
```

How it works:

- It runs `profile: -1` for the header (the same as `db.getProfilingStatus()`), then `find(filter).sort(sort).limit(limit + 1)`: one extra entry tells whether there are more. So by default you get the 50 newest, and with `{sort: 'ms'}` the 50 slowest; only `{count: true}` also runs `count` for the total (which reads all of a grown `system.profile` too).
- By default it reads in reverse insertion order (`$natural: -1`) and stops once it has enough. `system.profile` has no index on `ts`, so sorting by `ts` reads and sorts all of it: measured with 3000 entries and 10 wanted, sorting by `ts` read 3000 and `$natural` read 10. It shows on a `system.profile` grown to hundreds of MB. `'ms'` or another sort document has to read and sort all of it.
- Reads of `system.profile` itself and `profile` commands are always left out, so at level 2 you do not see `mt.slow()` itself.
- `docsExamined` far above `nreturned`, or a `COLLSCAN` plan, usually means a missing index. Run `mt.explainLog(n)` on that row to see its plan, see [mt.explainLog()](#mtexplainlog-explain-a-query-from-a-slow-log); `mt.logQuery(n)` turns it into a statement you can run.
- `system.profile` is a 1 MB capped collection that overwrites its oldest entries when full, so it only covers recent activity.

## mt.profile(): profiler settings

Like `SHOW VARIABLES LIKE 'slow_query%'`: whether each database's profiler is on and its filter, plus how much `system.profile` holds and how far back it goes. It runs `db.getProfilingStatus()`, then `$collStats` on `system.profile` and reads its first and last entries.

```js
mt.profile()          // every database
mt.profile('shop')    // one database; a db object works too
```

| Field | Meaning |
|---|---|
| `slowms` / `sampleRate` (header) | instance-wide; they also decide which operations go to the slow-query log |
| `db` / `level` | database, profiler level (0 off, 1 slow operations, 2 every operation) |
| `filter` | filter expression (4.4+); once set, this database ignores slowms and sampleRate |
| `docs` / `size` | documents in `system.profile`, its size / limit (1 MB by default) |
| `oldest` / `window` | time of the oldest entry and how far the oldest and newest are apart: how far back slow queries go |

```
> mt.profile()
-- every db: db.getProfilingStatus(); system.profile: $collStats, first / last ts
    slowms: 50
sampleRate: 1
+---------+-------+------+-----------------+-------------------------+--------+
| db      | level | docs | size            | oldest                  | window |
+---------+-------+------+-----------------+-------------------------+--------+
| admin   |     0 |      |                 |                         |        |
| config  |     0 |      |                 |                         |        |
| crm     |     0 |      |                 |                         |        |
| local   |     0 |      |                 |                         |        |
| reports |     2 | 1    | 878 B / 1.0 MB  | 2026-11-23 16:31:19.580 | 7s     |
| shop    |     1 | 5    | 6.1 KB / 1.0 MB | 2026-11-23 16:31:19.298 | 0s     |
+---------+-------+------+-----------------+-------------------------+--------+
6 rows in set
Note: databases at level 2 (reports) record every operation, which costs performance; unless that is on purpose, go back with db.setProfilingLevel(1, {slowms: 100}) in them
```

- A note is printed at the end when a database is at level 2; when the profiler is on and `system.profile` is full but holds under an hour; when `slowms` is 0 (every operation is written to the log).
- `system.profile` is a capped collection that overwrites its oldest entries when full. To keep more, stop the profiler and recreate it with `db.createCollection('system.profile', {capped: true, size: ...})`.
- A database at level 2 also records `mt.profile()`'s own queries, so its counts change while they are read.
- Must run on a mongod; look at the slow queries themselves with `mt.slow()`.
- Before 4.4 the `profile` command (even just to look) takes a database lock: while an operation holds a write lock on the database (an open transaction, a long write that does not yield), it queues, and new writes to that database queue behind it; measured on 3.6 to 4.2, an insert went from 1 ms to 3 to 6 seconds (other databases are not affected). So before 4.4 it first looks at `$currentOp` (no ticket, no lock): if an operation running over 1 second holds a write lock on the database, or any transaction holds a write lock (4.0 / 4.2 do not show which database a transaction holds, so then none is read), that database's `level` is not read and the note under the table names the operations; otherwise it is read, waiting at most 1 second. From 4.4 it takes no lock and is read as usual.

## mt.digest(): slow operation digest

Sums recent profiler / slow log records by collection, operation and query shape: which shape takes the most time, how often it ran, its average and p95, and how much it examined and returned each time. Like MySQL's `pt-query-digest` or `sys.statement_analysis`.

```js
mt.digest()                               // the last 60 minutes, most total time first
mt.digest('shop.orders')                  // one database or collection
mt.digest({sort: 'count', minutes: 10})   // the last 10 minutes, most frequent first; also 'avgMs', 'p95Ms', 'maxMs', 'docsExamined', 'keysExamined'
mt.digest({op: 'update'})                 // one kind of operation
mt.digest({source: 'log'})                // the slow log only (by default the profiler is used when it has records)
```

| Field | Meaning |
|---|---|
| `records` / `groups` / `totalMs` (header) | records counted, groups they were summed into, total time (ms) |
| `ns` / `op` / `shape` | collection, operation (`update`, `delete`, `find`, `aggregate`, `findAndModify`, ...; a `findAndModify` that deletes counts as `findAndModify(remove)`), shape of the condition (values replaced by `?`) |
| `sort` / `stages` | the `sort` of `find` and `findAndModify`; the stage names of `aggregate`. Together with `shape` they make the query shape; different ones are kept apart |
| `count` / `getMores` | how many, and how many were `getMore`s: a `getMore` counts toward the shape of the command that opened its cursor |
| `share%` / `totalMs` / `avgMs` / `p95Ms` / `maxMs` | share of the total time counted, total, average, the time 95% stayed within, longest, in ms |
| `avgKeys` / `avgDocs` / `avgReturned` | average index keys and documents examined, and documents returned, per operation |
| `keysPerReturned` / `docsPerReturned` | reads: Σ index keys / documents examined ÷ Σ documents returned, including operations that returned 0, and `—` when the total returned is 0; a large value means the index does not fit. An `aggregate` returns pipeline output, and `count` and `distinct` report no returned count, so they are not counted |
| `keysPerMatched` / `docsPerMatched` | writes: the same with documents matched as the denominator (`nMatched` for `update` and `findAndModify`, `ndeleted` for `delete` and `findAndModify(remove)`); upsert inserts are left out |
| `zeroResultOps` | how many of them returned or matched 0 |
| `sortStage%` | share of `find`, `aggregate` and `findAndModify` samples whose plan had a blocking SORT stage |
| `writeConflicts` / `errors` | total write conflicts; names and counts of errors |
| `plan` / `app` | plans used (`planSummary`, most used first), clients |

On this database `slowms` is 20, and a few programs ran together for a little over a minute:

```
> mt.digest('shop', {limit: 3})
-- each db: system.profile.find().sort({$natural: -1}).limit(...)
records: 271
 groups: 5
totalMs: 12720

── operations recorded in the last 60 minutes, summed by collection, operation and query shape ──
*************************** 1. row ***************************
             ns: shop.orders
             op: find
          shape: {status: ?, amount: {$gt: ?}}
           sort: {createdAt: -1}
          count: 206
         share%: 56
        totalMs: 7119
          avgMs: 34.6
          p95Ms: 56
          maxMs: 296
        avgKeys: 37500
        avgDocs: 37500
    avgReturned: 50
keysPerReturned: 750
docsPerReturned: 750
     sortStage%: 100
           plan: IXSCAN { status: 1 }
            app: admin-ui
*************************** 2. row ***************************
             ns: shop.orders
             op: aggregate
          shape: {day: {$gte: ?}}
         stages: $match, $group
          count: 33
         share%: 30.6
        totalMs: 3886
          avgMs: 117.8
          p95Ms: 224
          maxMs: 232
        avgKeys: 104393.9
        avgDocs: 104393.9
    avgReturned: 4
keysPerReturned: 26098.5
docsPerReturned: 26098.5
     sortStage%: 0
           plan: IXSCAN { day: 1 }
            app: report-job
*************************** 3. row ***************************
            ns: shop.orders
            op: update
         shape: {status: ?, day: {$lt: ?}}
         count: 22
        share%: 10.1
       totalMs: 1280
         avgMs: 58.2
         p95Ms: 103
         maxMs: 114
       avgKeys: 37500
       avgDocs: 37500
keysPerMatched: 4.6
docsPerMatched: 4.6
          plan: IXSCAN { status: 1 }
           app: batch-job
3 rows in set  (showing the first 3 of 5 rows)
Note: source: the profiler (shop (level 1, slowms 20)); read 271 entries newest first, 271 of them in this period, the oldest at 2026-11-30 01:53:53.332
Note: some shapes used more than one plan (comma-separated in the plan column): different values in the condition picked different indexes, or the plan cache switched plans; see mt.planCache()
Note: amplification is Σexamined ÷ Σdenominator: reads use documents returned (…PerReturned), writes use documents matched (…PerMatched: nMatched for update and findAndModify, ndeleted for delete), operations that returned 0 are included, and a zero total shows —; zeroResultOps counts the ones that returned or matched 0. An aggregate returns pipeline output, not matched documents, and count and distinct report no returned count, so compare only within one kind of operation: this is not a single efficiency score. They also cover only the recorded slow samples, which tend to examine more
Note: sortStage% is the share of samples whose plan had a blocking SORT stage (find, aggregate, findAndModify): the index order was not used, so results are collected and then sorted, and large sorts may spill to disk (usedDisk); consider an index that includes the sort fields
Note: counts only what the profiler / slow log recorded: operations slower than slowms (now 20 ms), also subject to sampleRate and filter. totalMs is not the server's whole load; fast operations that run very often are not here, see mt.cmdstats() and mt.top()
```

- The first row is `admin-ui`: it examines 37,500 documents through `{status: 1}` to return 50 (`keysPerReturned` 750), and `sortStage%` is 100: every run collects the results and then sorts them. An index on `{status: 1, createdAt: -1}` reads them in order and stops after 50.
- The second row is the report aggregation: 118 ms on average, p95 224 ms, examining over 100,000 documents each time to return 4 groups. An `aggregate` returns grouped results, so a large amplification is normal for such a report; compare it only with the same aggregation over time.
- The third row is the `updateMany` from `batch-job`: 4.6 index keys examined per matched document, because `{status: 1}` cannot filter on `day`; an index on `{status: 1, day: 1}` goes straight to the documents to change.

- **Read-only**: it reads `system.profile` (newest first by `$natural`, with limits) and `getLog`, by the same source rules as `mt.conflicts()`: one source at a time, never counted twice. It never turns on the profiler or changes log levels.
- **Only what was recorded**: operations slower than `slowms`, also subject to `sampleRate` and `filter`; a note gives the current `slowms`. `totalMs` is not the server's whole load; for fast operations that run very often see `mt.cmdstats()` and `mt.top()`. With `sampleRate` below 1, `count` and `totalMs` are low by as much, and a note says so.
- **Amplification**: reads divide by documents returned and writes by documents matched, both as Σ ÷ Σ and including operations that returned 0 (their scanning cost must not be dropped); a missing field is never taken as 0. `sortStage%` covers only non-`getMore` samples of `find`, `aggregate` and `findAndModify`: on 3.6 to 8.0 these record no `hasSortStage` when the plan has no sort stage. Compare only within one kind of operation: it is not a single efficiency score.
- **Shapes look at structure only**: `{status: 'A'}` and `{status: 'B'}` are one shape. Groups are by the structure of the condition, the `sort` and the stage names of `aggregate`; `limit`, projection, `hint` and `collation` are not told apart, so `limit(10)` and `limit(100000)` are in one group, and when a group varies a lot, `p95Ms` and `maxMs` stand well above `avgMs`. A note says when one shape used more than one plan (different values in the condition picked different indexes, or the plan cache switched plans).
- **Slow log limits**: `getLog` holds only about the last 1024 lines, which may cover less than 60 minutes on a busy server; the source note says how far back it went. Before 4.4, `getLog` keeps only the first 512 characters of a line (1024 on 4.2), and the duration of a slow operation is at the end, so cut lines cannot be counted; a note says how many there were. On 4.0, aggregate and `getMore` lines with lock details often run past 512 characters too, so on those versions the profiler is the better source.
- mongod only.

## mt.qstats(): query efficiency

Like `SHOW STATUS LIKE 'Handler_read%'`: how much the whole instance examined and returned, and whether there are collection scans and in-memory sorts. It runs `db.serverStatus()` and reads its `metrics`; by default it samples twice 1 second apart and shows rates per second.

```js
mt.qstats()                  // sampled twice 1 s apart
mt.qstats({interval: 10})    // 10 s apart, steadier numbers
mt.qstats({interval: 0})     // one snapshot, totals since startup
mt.qstats('read,scans')      // only some groups
```

| Field | Meaning |
|---|---|
| `read.keysExamined` / `docsExamined` / `returned` | index keys examined, documents examined, documents returned |
| `read.keysPerReturned` / `docsPerReturned` | keys and documents examined per document returned; `docsPerReturned` far above 1 means the indexes do not fit the queries |
| `scans.collScans` / `collScansNonTailable` | collection scans (4.4+); the latter leaves out tailable cursors such as the oplog's |
| `scans.inMemorySorts` / `sortSpills` | sorts done in memory without an index; sorts that spilled to disk (7.0+) |
| `write.inserted` / `updated` / `deleted` / `conflicts` | documents inserted, updated, deleted; write conflicts |
| `planCache.hits` / `misses` | plan cache hits and misses (7.0+, classic engine) |
| `cursors.*` | open cursors (and how many are noTimeout or pinned), cursors closed for timing out |
| `killed.maxTimeMS` | operations stopped for exceeding maxTimeMS (8.0+) |

Below, a client keeps running queries with no index: over 900 documents are examined per document returned, with 90 collection scans a second, and the last two lines point that out.

```
> mt.qstats()
-- db.serverStatus().metrics; sampled twice 1 s apart, /s values are per second
         read.keysExamined/s: 90.6
         read.docsExamined/s: 4532110.3
             read.returned/s: 4803.9
        read.keysPerReturned: 0.02
        read.docsPerReturned: 943.4
           scans.collScans/s: 90.6
scans.collScansNonTailable/s: 90.6
       scans.inMemorySorts/s: 45.3
          scans.sortSpills/s: 0
            write.inserted/s: 0
             write.updated/s: 45.3
             write.deleted/s: 0
           write.conflicts/s: 0
            planCache.hits/s: 0
          planCache.misses/s: 181.3
                cursors.open: 0
           cursors.noTimeout: 0
              cursors.pinned: 0
          cursors.timedOut/s: 0
Note: 943.4 documents examined per document returned: an index may be missing; find the queries with mt.slow() or mt.log('Slow query')
Note: 90.6 collection scans per second: find them with mt.log('COLLSCAN') or mt.slow()
```

- These are server-wide counters, not split by collection. Once something looks wrong, find the queries with `mt.slow()` or `mt.log('Slow query')`, then look at their plans with `mt.explainLog()`.
- A note is printed at the end when, while sampling, over 100 documents were examined per document returned (and over 1000 per second), there were collection scans, or sorts spilled to disk. `{interval: 0}` shows totals and prints no notes.
- One-second samples jump around; for trends use `{interval: 10}`.
- Must run on a mongod.

## mt.cmdstats(): command breakdown

Like MySQL's `SHOW GLOBAL STATUS LIKE 'Com_%'`: how many times each command runs per second, how many fail, and its share of all commands. It runs `db.serverStatus()` and reads its `metrics.commands`; by default it samples twice 1 second apart and lists only the commands that ran in between, most per second first. Works on mongod and mongos.

```js
mt.cmdstats()                                 // sampled twice 1 s apart
mt.cmdstats({groupBy: 'category'})            // summed by category
mt.cmdstats({category: 'WRITE'})              // one category, or an array
mt.cmdstats({command: ['find', 'getMore']})   // some commands only; a regex works too
mt.cmdstats({sort: 'failed%'})                // highest failure rate first; also 'failed', 'name'
mt.cmdstats({interval: 0})                    // one snapshot, totals since startup
mt.cmdstats({all: true})                      // also list commands that did not run in between
```

| Column | Meaning |
|---|---|
| `command` / `category` | command name, category |
| `ops` / `failed` | times run, and how many of those MongoDB recorded as failed; per second when sampled |
| `failed%` | `failed` as a share of `ops`: the ratio of command failures MongoDB records, not an application error rate |
| `rejected` | rejected by query settings (8.0+, shown only when there are any) |
| `share%` | share of all commands by `ops` (all commands, before the `category` and `command` filters) |
| `commands` / `top` | with `groupBy`: how many commands of this category ran, and the 3 that ran most |

Categories: `READ`, `WRITE`, `AGGREGATION`, `CURSOR`, `HEARTBEAT`, `MONITOR`, `REPLICATION`, `TRANSACTION`, `SESSION`, `DDL`, `SHARDING`, `AUTH`, `METADATA`, `DIAGNOSTIC`, `ADMIN`, `CONNECTIVITY`, `OTHER`.

Here a client is placing orders: inserts, lookups by customer, status updates, and now and then a summary. A third of the `aggregate` calls fail (the summary divides by zero), and by category, writes are half of everything:

```
> mt.cmdstats()
-- db.serverStatus().metrics.commands; sampled twice 1 s apart, /s values are per second
+---------------+-------------+-------+----------+---------+--------+
| command       | category    | ops/s | failed/s | failed% | share% |
+---------------+-------------+-------+----------+---------+--------+
| find          | READ        | 334.3 |        0 |       0 |   33.8 |
| insert        | WRITE       | 325.4 |        0 |       0 |   32.9 |
| update        | WRITE       | 144.8 |        0 |       0 |   14.6 |
| getMore       | CURSOR      |  85.3 |        0 |       0 |    8.6 |
| aggregate     | AGGREGATION |  83.3 |     25.8 |      31 |    8.4 |
| findAndModify | WRITE       |  14.9 |        0 |       0 |    1.5 |
| serverStatus  | MONITOR     |     1 |        0 |       0 |    0.1 |
+---------------+-------------+-------+----------+---------+--------+
7 rows in set

> mt.cmdstats({groupBy: 'category'})
-- db.serverStatus().metrics.commands; sampled twice 1 s apart, /s values are per second
+-------------+----------+-------+----------+---------+--------+-------------------------------+
| category    | commands | ops/s | failed/s | failed% | share% | top                           |
+-------------+----------+-------+----------+---------+--------+-------------------------------+
| WRITE       |        3 | 622.7 |        0 |       0 |     49 | insert, update, findAndModify |
| READ        |        1 |   430 |        0 |       0 |   33.8 | find                          |
| AGGREGATION |        1 | 109.2 |     33.8 |      31 |    8.6 | aggregate                     |
| CURSOR      |        1 | 109.2 |        0 |       0 |    8.6 | getMore                       |
| MONITOR     |        1 |     1 |        0 |       0 |    0.1 | serverStatus                  |
+-------------+----------+-------+----------+---------+--------+-------------------------------+
5 rows in set
```

- Runs `serverStatus` only; reads no profiler, oplog or user collections. On a mongos it shows the commands the mongos itself received. The `serverStatus` row includes the two calls `mt.cmdstats()` makes itself.
- Not the same as the `ops/s` in `mt.status()` (`opcounters`): `opcounters.command` is not the sum of these commands, and `query`, `insert`, `getmore` and so on are counted apart, so the two will not add up; no need to reconcile them.
- A category only says what a command does, not which application sent it, nor exactly whether it reads or writes (an `aggregate` with `$out` writes, for instance). `hello` / `isMaster` are the heartbeats of drivers and replica set members (and the handshake on a new connection), so they are `HEARTBEAT`.
- Commands it does not know go to `OTHER` and are never dropped: commands added in later versions, and `<UNKNOWN>` (command names that do not exist; a count only, no `failed`).
- **`failed` is not an application error count**: it is the number of command failures MongoDB records itself, not every reply with `ok: 0`. Results measured on 3.6 to 8.0 are in [docs/cmdstats-failed.en.md](cmdstats-failed.md):
  - Errors inside writes (duplicate keys, bulk writes where some documents fail, `ordered` or unordered) and `writeConcernError` come back with `ok: 1` and are not counted.
  - A command refused for lack of privilege adds to neither `total` nor `failed`, so it does not show here at all.
  - From 4.4 an `aggregate` with an unknown stage, and on 8.0 a `find` with a wrongly typed argument, add to neither either; on 3.6 a failed `findAndModify`, `aggregate` or `createIndexes` adds to `total` only.
  - Timeouts, missing cursors and malformed queries are usually counted.
- 3.6 and 4.4 list only the commands used since startup, 5.0+ list them all (hundreds); by default only the ones that ran in between are shown.
- When the two samples came from different nodes or the server restarted in between, the cumulative values from the second sample are shown, with the reason at the top; commands whose counters went down are left out and listed at the end.

## mt.bigops(): reads and writes that move a lot of data

Which queries return or read from disk a lot at once, and which writes put large documents into the oplog. In MySQL terms, `sys.statement_analysis` sorted by `rows_sent`.

```js
mt.bigops()                            // reads of 1 MB or more in the profiler / slow log of the last 10 minutes, and totals by query shape
mt.bigops('shop', {minMB: 4})          // one database or collection, 4 MB threshold
mt.bigops({source: 'log'})             // the slow log only (by default the profiler is used when it has records)
mt.bigops({history: true})             // also large writes in the last 30 s of the oplog (4.4+)
```

| Part | Source | Meaning |
|---|---|---|
| Large reads | the profiler or the slow log, one at a time (same rules as `mt.conflicts()`) | each one of `minMB` or more: `size`, `sizeType` (`response` is what was returned to the client, `responseLength` / `reslen`; `diskRead` is what was read from disk into the cache, `storage.data.bytesRead`, index pages included, not document size), `op`, `shape`, `ms`, `nreturned`, `avgResultBytes` (`response` only), `app` |
| Totals by shape | same, all records | summed by collection, shape and `sizeType`, those totalling `minMB` or more: `ops`, `count`, `avg`, `max`, `total`; small but frequent ones show up too; a `getMore` counts toward the shape of the command that opened its cursor; different `sizeType`s are never added together |
| Large writes (`{history: true}`) | the last `seconds` seconds of the oplog, sized on the server with `$bsonSize` in an `aggregate` (4.4+) | the header is the total size of inserts and updates in the period and per second; each one of `minMB` or more is listed, then totals by collection and kind. `sizeType`: `insertDoc` (the whole inserted document), `replacementDoc` (a whole replacement), `oplogUpdatePayload` (the change an update records in the oplog) |

Here a report job (report-job) pulls 2 MB per `getMore` of an aggregation, over a hundred MB in 10 minutes, and an import job (import-job) keeps writing 1.5 MB attachments, inserting them and then replacing each one in full:

```
> mt.bigops('shop', {history: true, limit: 5})
-- each db: system.profile.find().sort({$natural: -1}).limit(...); local.oplog.rs.aggregate([{$match: {ts: {$gte: now - 30s}}}, {$limit: 50000}, {$project: {..., size: {$bsonSize: '$o'}}}])
── large reads recorded in the last 10 minutes (1.0 MB or more each) ──
+-------------------------+-------------+---------+----------+--------+----------+----+-----------+----------------+------------+
| ts                      | ns          | op      | shape    | size   | sizeType | ms | nreturned | avgResultBytes | app        |
+-------------------------+-------------+---------+----------+--------+----------+----+-----------+----------------+------------+
| 2026-11-28 15:48:56.998 | shop.orders | getMore | {day: ?} | 2.0 MB | response | 21 |      1000 |         2.0 KB | report-job |
| 2026-11-28 15:48:56.407 | shop.orders | getMore | {day: ?} | 2.0 MB | response | 21 |      1000 |         2.0 KB | report-job |
| 2026-11-28 15:48:55.792 | shop.orders | getMore | {day: ?} | 2.0 MB | response | 31 |      1000 |         2.0 KB | report-job |
| 2026-11-28 15:48:55.080 | shop.orders | getMore | {day: ?} | 2.0 MB | response | 48 |      1000 |         2.0 KB | report-job |
| 2026-11-28 15:48:53.887 | shop.orders | getMore | {day: ?} | 2.0 MB | response | 23 |      1000 |         2.0 KB | report-job |
+-------------------------+-------------+---------+----------+--------+----------+----+-----------+----------------+------------+
5 rows in set  (showing the first 5 of 56 rows)

── by collection and query shape (1.0 MB or more in total) ──
+-------------+---------------------+----------+---------------+-------+----------+----------+----------+
| ns          | shape               | sizeType | ops           | count | avg      | max      | total    |
+-------------+---------------------+----------+---------------+-------+----------+----------+----------+
| shop.orders | {day: ?}            | response | getMore       |    56 |   1.9 MB |   2.0 MB | 107.7 MB |
| shop.orders | {status: ?, day: ?} | response | getMore, find |     5 | 340.8 KB | 374.8 KB |   1.7 MB |
+-------------+---------------------+----------+---------------+-------+----------+----------+----------+
2 rows in set
Note: source: the profiler (shop (level 1, slowms 20)); read 67 entries newest first, 67 of them in this period, the oldest at 2026-11-28 15:48:32.060
Note: profiler level 1 and the slow log record only slow operations (subject to sampleRate and filter too): reads that return a lot but are fast are not here

── large writes in the last 30 s of the oplog (1.0 MB or more each) ──
        from: 2026-11-28 15:48:31
          to: 2026-11-28 15:49:01
     seconds: 30
oplogEntries: 63
      writes: 62
       bytes: 55.5 MB
     bytes/s: 1.9 MB

+---------------------+------------------+--------+----------------+--------+
| ts                  | ns               | _id    | sizeType       | size   |
+---------------------+------------------+--------+----------------+--------+
| 2026-11-28 15:48:43 | shop.attachments | att-11 | replacementDoc | 1.5 MB |
| 2026-11-28 15:48:45 | shop.attachments | att-13 | replacementDoc | 1.5 MB |
| 2026-11-28 15:48:47 | shop.attachments | att-15 | replacementDoc | 1.5 MB |
| 2026-11-28 15:48:49 | shop.attachments | att-17 | replacementDoc | 1.5 MB |
| 2026-11-28 15:48:51 | shop.attachments | att-19 | replacementDoc | 1.5 MB |
+---------------------+------------------+--------+----------------+--------+
5 rows in set  (showing the first 5 of 37 rows)

── by collection and kind (1.0 MB or more in total) ──
+------------------+----------------+-------+--------+--------+---------+
| ns               | sizeType       | count | avg    | max    | total   |
+------------------+----------------+-------+--------+--------+---------+
| shop.attachments | insertDoc      |    25 | 1.5 MB | 1.5 MB | 37.5 MB |
| shop.attachments | replacementDoc |    12 | 1.5 MB | 1.5 MB | 18.0 MB |
+------------------+----------------+-------+--------+--------+---------+
2 rows in set
Note: reading the oplog costs the primary too; you can run it on a secondary (its oplog is the same)
```

- **Read-only**: it reads `system.profile` (newest first by `$natural`, with limits) and `getLog`, and with `{history: true}` runs one `aggregate` on the oplog that brings back only sizes and keys, not contents; it never turns on the profiler or changes log levels.
- **Only slow operations are recorded**: profiler level 1 and the slow log follow `slowms` (plus `sampleRate` and `filter`), so reads that return a lot but are fast are not here. The example above had `slowms` at 20, which is why every report `getMore` was recorded; at the default 100 fewer would be. Before 4.4, `getLog` keeps only the first 512 characters of each line (1024 on 4.2), so with a long command the `reslen` and duration at the end are cut off.
- **Write sizes**: `oplogUpdatePayload` is not the bytes written to disk; a change of a few dozen bytes may land on a very large document. Transactions and, from 8.0, batched inserts are written as `applyOps`; each item is sized on its own, and cross-shard transactions count as written at prepare, whether or not they committed. The server reads the oplog by time only and stops after `maxEntries` (50000 by default) entries; it costs the primary too, so you can run it on a secondary. The oplog cannot be read through mongos.
- Must run on a mongod.

## mt.explain(): query plans

Like MySQL's `EXPLAIN`, and with `{analyze: true}` like `EXPLAIN ANALYZE`: turns the long explain JSON into a table, so you can see at a glance which index was used, how much was scanned and which step was slow.

**By default it only shows the plan and does not run the query** (`explain('queryPlanner')`), so it is safe on production; `{analyze: true}` really runs it once (`explain('executionStats')`) for rows scanned, rows returned and time per step.

```js
mt.explain(db.orders.find({status: 'PAID'}).sort({createdAt: -1}))   // a cursor: plan only, nothing runs
mt.explain(db.orders.find({status: 'PAID'}), {analyze: true})        // really runs once: rows scanned and returned, time
mt.explain(db.orders.explain('executionStats').aggregate([...]))     // aggregation: explain it, then pass the result in
mt.explain(db.orders.aggregate([...]))                               // in mongosh an aggregation cursor works too
```

For queries from a slow log (row numbers from `mt.slow()` / `mt.log()`, whole log lines, commands) use [`mt.explainLog()`](#mtexplainlog-explain-a-query-from-a-slow-log); to turn them into a statement you can run, use [`mt.logQuery()`](#mtlogquery-turn-a-slow-log-query-into-a-statement).

Aggregation cursors in the legacy mongo shell have no `explain()`; use the third form above, or `db.orders.aggregate([...], {explain: true})` (plan only, no execution statistics). Any explain result you ran yourself can be passed in as well.

The lines on top are the overall picture:

| Field | Meaning |
|---|---|
| `ns` | database.collection |
| `engine` | Execution engine: `classic`, or `sbe`, the newer slot-based engine (used for some queries since 5.0) |
| `executionTimeMillis` | Total time (ms); this field down to `docsExaminedPerReturned` appear only with `{analyze: true}` |
| `nReturned` | Documents returned |
| `totalKeysExamined` / `totalDocsExamined` | Index keys and documents scanned in total |
| `docsExaminedPerReturned` | Documents scanned per document returned. 1 is ideal; tens or hundreds mean the index does not fit |
| `rejectedPlans` | Number of candidate plans that lost |

The table is the plan tree, **read top to bottom from the result toward the data**: the top row is the last step, the most indented row runs first (reading an index or the collection).

| Column | Meaning |
|---|---|
| `stage` | Step: `IXSCAN` index scan, `FETCH` fetch documents by index, `COLLSCAN` scan the whole collection, `SORT`, `LIMIT`...; aggregation stages show as `$group`, `$sort` and so on |
| `index` | Index used |
| `nReturned` | Rows this step produced |
| `keysExamined` / `docsExamined` | Index keys and documents this step scanned |
| `ms` | Estimated time of this step (ms) |
| `detail` | Index bounds, filter, sort fields, limit and so on |
| `note` | `full scan` (COLLSCAN), `in-memory sort` (SORT without an index: slow with much data, and it can run out of memory), `spilled to disk`, `filtered after fetch` (FETCH still filters, so the index does not cover every condition), `multikey` |

A query using the right index: every step scans and returns 5.

```
> mt.explain(db.orders.find({status: 'PAID'}).sort({createdAt: -1}).limit(5), {analyze: true})
-- db.getSiblingDB('shop').runCommand({explain: {find: orders, filter: {status: PAID}, sort: {createdAt: -1}, limit: 5}, verbosity: 'executionStats'})
                     ns: shop.orders
                 engine: classic
    executionTimeMillis: 0
              nReturned: 5
      totalKeysExamined: 5
      totalDocsExamined: 5
docsExaminedPerReturned: 1
          rejectedPlans: 0
+------------+-----------------------+-----------+--------------+--------------+----+------------------------------------------+------+
| stage      | index                 | nReturned | keysExamined | docsExamined | ms | detail                                   | note |
+------------+-----------------------+-----------+--------------+--------------+----+------------------------------------------+------+
| LIMIT      |                       |         5 |              |              |  0 | limit 5                                  |      |
|   FETCH    |                       |         5 |              |            5 |  0 |                                          |      |
|     IXSCAN | status_1_createdAt_-1 |         5 |            5 |              |  0 | status ["PAID", "PAID"], createdAt [M... |      |
+------------+-----------------------+-----------+--------------+--------------+----+------------------------------------------+------+
3 rows in set
```

No suitable index: it scans all 20,000 documents to return 1,000, then sorts them in memory. An index such as `{'customer.name': 1, amount: -1}` would fix it.

```
> mt.explain(db.orders.find({'customer.name': 'Bob', amount: {$gt: 400}}).sort({amount: -1}), {analyze: true})
-- db.getSiblingDB('shop').runCommand({explain: {find: orders, filter: {customer.name: Bob, amount: {$gt: 400}}, sort: {amount: -1}}, verbosity: 'executionStats'})
                     ns: shop.orders
                 engine: classic
    executionTimeMillis: 6
              nReturned: 1000
      totalKeysExamined: 0
      totalDocsExamined: 20000
docsExaminedPerReturned: 20
          rejectedPlans: 0
+------------+-------+-----------+--------------+--------------+----+------------------------------------------+----------------+
| stage      | index | nReturned | keysExamined | docsExamined | ms | detail                                   | note           |
+------------+-------+-----------+--------------+--------------+----+------------------------------------------+----------------+
| SORT       |       |      1000 |              |              |  1 | sort {amount: -1}                        | in-memory sort |
|   COLLSCAN |       |      1000 |              |        20000 |  1 | filter {$and: [{customer.name: {$eq: ... | full scan      |
+------------+-------+-----------+--------------+--------------+----+------------------------------------------+----------------+
2 rows in set
Note: in-memory sort; full scan
```

An aggregation: `$match` became an index scan, with `$group` and `$sort` above it.

```
> mt.explain(db.orders.explain('executionStats').aggregate([{$match: {status: 'NEW'}}, {$group: {_id: '$customer.name', total: {$sum: '$amount'}}}, {$sort: {total: -1}}]))
                     ns: shop.orders
                 engine: classic
    executionTimeMillis: 8
              nReturned: 6667
      totalKeysExamined: 6667
      totalDocsExamined: 6667
docsExaminedPerReturned: 1
          rejectedPlans: 0
+------------------------+-----------------------+-----------+--------------+--------------+----+------------------------------------------+------+
| stage                  | index                 | nReturned | keysExamined | docsExamined | ms | detail                                   | note |
+------------------------+-----------------------+-----------+--------------+--------------+----+------------------------------------------+------+
| $sort                  |                       |         4 |              |              |  5 | {sortKey: {total: -1}}                   |      |
|   $group               |                       |         4 |              |              |  5 | {_id: $customer.name, total: {$sum: $... |      |
|     PROJECTION_DEFAULT |                       |      6667 |              |              |  0 | {amount: 1, customer.name: 1, _id: 0}    |      |
|       FETCH            |                       |      6667 |              |         6667 |  0 |                                          |      |
|         IXSCAN         | status_1_createdAt_-1 |      6667 |         6667 |              |  0 | status ["NEW", "NEW"], createdAt [Max... |      |
+------------------------+-----------------------+-----------+--------------+--------------+----+------------------------------------------+------+
5 rows in set
```

- By default only the plan is shown: the table has no rows-scanned, rows-returned or time columns, and there is no `docsExaminedPerReturned`; full scans, in-memory sorts and filters after fetch are visible from the plan alone.
- `{analyze: true}` really runs the query once to collect statistics; mind the time on big queries. Writes (update / delete) are only measured, never applied.
- The command is taken out of the cursor and explain is sent with `maxTimeMS` (this call's option over `mt.config()`, 10 seconds by default). A cursor whose command cannot be read is not explained (no fallback to `cursor.explain()`, which cannot carry `maxTimeMS`); pass the command to `mt.explainLog()` instead.
- The read-only check runs on the client, and `ignorePressure` does not skip it: commands with `$out` / `$merge` anywhere (including sub-pipelines in `$lookup`, `$facet` and `$unionWith`) are not explained and nothing is sent. On 4.0 `executionStats` really runs the `$out` and writes the result (measured on 4.0.28; 4.2 rejects it, 3.6 and 4.4 to 8.0 do not write), so every version is checked.
- When `maxTimeMS` stops it: 4.2 / 4.4 report a timeout; 3.6 / 4.0 / 8.0 still answer, so the header says `execution: PARTIAL` with the reason on a line below, the numbers cover only the part before it stopped, and `docsExaminedPerReturned` is left out.
- If you pass in an explain result (as in the third form above), it shows whatever is in it and `analyze` has no effect.
- With the `sbe` engine only rows returned and time are available per step; scan counts are only in the totals on top.
- Plans from a sharded cluster (mongos) are shown per shard, but this is not tested yet.

## mt.explainLog(): explain a query from a slow log

No need to rewrite a slow query as `find().sort().limit()` yourself. Pick the form that matches what you have (to only turn it into a statement without explaining it, use `mt.logQuery()` in the next section, with the same input):

| What you have | How to write it |
|---|---|
| Rows that `mt.slow()` / `mt.log()` just listed | `mt.explainLog(n)` |
| A whole line from the log file (4.4+ JSON, or older text) | The whole line in backticks: ``mt.explainLog(`whole line`)`` |
| Just the command part of a log line, from `{` | In backticks: ``mt.explainLog(`{ find: ... }`)`` |
| An entry in `system.profile` | `mt.explainLog(db.system.profile.findOne(...))` |
| A command you write yourself | `mt.explainLog({find: 'orders', filter: {...}, ...}, {db: 'name'})` |

**What the slow log recorded**

When the input comes from a slow log (a row number, a whole log line, a profile document), it first lists what the log recorded about **how the query actually ran in production back then**, then shows the current plan. With the default plan-only mode this is the only real execution data:

| Field | Meaning |
|---|---|
| `time` / `durationMillis` | When it ran and how many milliseconds it took |
| `planSummary` | The plan it used, e.g. `COLLSCAN`, `IXSCAN { status: 1 }` |
| `keysExamined` / `docsExamined` / `nreturned` | Index keys and documents scanned, documents returned |
| `docsExaminedPerReturned` | Documents scanned per document returned |
| `hasSortStage` / `usedDisk` | Sorted in memory / spilled to disk |
| `numYields` / `writeConflicts` | Times it yielded, write conflicts |
| `nMatched` / `nModified` / `ndeleted` / `ninserted` | Documents matched, modified, deleted, inserted by a write |
| `reslen` / `bytesRead` / `readMs` | Response size; bytes read from disk and time spent reading (4.4+) |
| `queryHash` / `planCacheKey` | Query shape and plan cache key; look up the cached plan with `mt.planCache(coll, {hash: ...})` |
| `appName` / `client` | Application name and client; through mongos, the real client from the command's `$client.mongos.client` |

If the plan back then differs from the current one (e.g. `COLLSCAN` then, an index now), a note at the end says so. A bare command (`{ find: ... }` or a JS object) has no such section.

**1. By row number (easiest)**

```js
mt.slow({sort: 'ms'})                       // slow queries from the profiler; every row starts with a row number #
mt.explainLog(1)                               // plan of row 1

mt.log('Slow query', {n: 10})               // slow queries from the log (4.4+)
mt.log('command: find', {n: 10})            // how to find them in text logs before 4.4
mt.explainLog(3)                               // plan of row 3
```

`mt.explainLog(n)` uses the rows of the **most recent** `mt.slow()` or `mt.log()`.

**2. A whole line copied from the log file**

Find the line on the server first, for example:

```bash
grep 'Slow query' /var/log/mongodb/mongod.log | grep orders | tail -1          # 4.4+
grep 'command: find' /var/log/mongodb/mongod.log | grep orders | tail -1      # before 4.4
```

Copy the line as is and pass it in mongosh wrapped in **backticks** (no need to touch the single or double quotes inside):

```js
mt.explainLog(`2026-11-21T15:46:55.624+0000 I COMMAND  [conn2166] command shop.orders appName: "order-service" command: find { find: "orders", filter: { userId: 24530, status: { $in: [ "paid", "shipped", "completed" ] } }, projection: { $sortKey: { $meta: "sortKey" } }, sort: { createdAt: -1 }, limit: 20, shardVersion: [ Timestamp(0, 0), ObjectId('000000000000000000000000') ], $clusterTime: { clusterTime: Timestamp(1795276015, 2), signature: { hash: BinData(0, D9414CF6101A9BBBE43BC15ACE884BFEDC177A72), keyId: 7710591826859655200 } }, $db: "shop" } planSummary: COLLSCAN keysExamined:0 docsExamined:1005163 hasSortStage:1 nreturned:1 465ms`)
```

What actually runs:

```js
db.getSiblingDB('shop').runCommand({explain: {find: 'orders', filter: {userId: 24530, status: {$in: ['paid', 'shipped', 'completed']}}, sort: {createdAt: -1}, limit: 20}, verbosity: 'queryPlanner'})
```

The database and collection come from the line; `shardVersion`, `$clusterTime`, `$sortKey` and the like are dropped. A 4.4+ JSON log line is passed whole in the same way. The legacy mongo shell has no backticks: use single quotes and write the single quotes inside the line as `\'`.

A real example on 4.0: the log file recorded a slow full collection scan, and an index on `{userId: 1, createdAt: -1}` was created afterwards. Take this line from the log:

```
2026-11-22T14:28:03.508+0000 I COMMAND  [conn5] command shop.orders appName: "mongosh 1.10.6" command: find { find: "orders", filter: { userId: 24530, status: { $in: [ "paid", "shipped", "completed" ] } }, sort: { createdAt: -1 }, limit: 20, lsid: { id: UUID("7285e945-26a5-4f7e-9a7f-bd962147c64c") }, $clusterTime: { clusterTime: Timestamp(1795357683, 50000), signature: { hash: BinData(0, 0000000000000000000000000000000000000000), keyId: 0 } }, $db: "shop" } planSummary: COLLSCAN keysExamined:0 docsExamined:200000 hasSortStage:1 cursorExhausted:1 numYields:1562 nreturned:20 reslen:2035 locks:{ Global: { acquireCount: { r: 1563 } }, Database: { acquireCount: { r: 1563 } }, Collection: { acquireCount: { r: 1563 } } } storage:{} protocol:op_msg 41ms
```

and pass it whole:

```
> mt.explainLog(`...the whole line above...`)
Recorded in the slow log (what actually ran):
                   time: 2026-11-22 14:28:03.508
         durationMillis: 41
            planSummary: COLLSCAN
           keysExamined: 0
           docsExamined: 200000
              nreturned: 20
docsExaminedPerReturned: 10000
           hasSortStage: true
              numYields: 1562
                 reslen: 2035
                appName: mongosh 1.10.6

-- db.getSiblingDB('shop').runCommand({explain: {find: orders, filter: {userId: 24530, status: {$in: [paid, shipped, completed]}}, sort: {createdAt: -1}, limit: 20}, verbosity: 'queryPlanner'})
           ns: shop.orders
       engine: classic
rejectedPlans: 0
+------------+-----------------------+------------------------------------------+----------------------+
| stage      | index                 | detail                                   | note                 |
+------------+-----------------------+------------------------------------------+----------------------+
| LIMIT      |                       | limit 20                                 |                      |
|   FETCH    |                       | filter {status: {$in: [completed, pai... | filtered after fetch |
|     IXSCAN | userId_1_createdAt_-1 | userId [24530, 24530], createdAt [Max... |                      |
+------------+-----------------------+------------------------------------------+----------------------+
3 rows in set
Note: filtered after fetch
Note: the slow log used COLLSCAN, the current plan is IXSCAN { userId: 1, createdAt: -1 } (indexes, data distribution or the plan cache may have changed)
```

Back then it scanned 200,000 documents to return 20 and sorted in memory; now it can use the new index, and the last line points out the difference. Add `{analyze: true}` to see what it scans and how long it takes now.

**3. Just the command part**

Copy from the `{` after `command: find ` to its matching `}` (extra text after it, such as `planSummary: ...`, is fine), again in backticks:

```js
mt.explainLog(`{ find: "orders", filter: { userId: 24530, status: { $in: [ "paid", "shipped", "completed" ] } }, sort: { createdAt: -1 }, limit: 20, $db: "shop" }`)
```

The database is the command's `$db`; without one, `use` the database first or pass `{db: 'shop'}`.

**4. Writing the command yourself**

Pick the parts that matter and write them as a JS object (with quoted strings):

```js
mt.explainLog({find: 'orders', filter: {userId: 24530, status: {$in: ['paid', 'shipped', 'completed']}}, sort: {createdAt: -1}, limit: 20}, {db: 'shop'})
```

**Forms that fail**

- Copying a command from the `mt.slow()` / `mt.log()` **table**: the table drops quotes and types, so it cannot be restored. Use the row number.
- Copying from `command: find {` or `find {`: start from the `{`.
- Pasting the log's command as a JS object **without quotes**: hex in `BinData(0, D941...)` and dotted field names like `customer.name` are not valid JS and give a syntax error. Wrap it in backticks as a string.
- Log lines over 10 KB are truncated by MongoDB, with `...` in the middle, and cannot be parsed; use `mt.slow()` instead.

How it works:

- Fields added by mongos and drivers are dropped (`shardVersion`, `databaseVersion`, `lsid`, `$clusterTime`, `readConcern`, `$sortKey` in the projection...), then it runs `db.runCommand({explain: command, verbosity: 'queryPlanner'})` (`'executionStats'` with `{analyze: true}`).
- A line before the plan lists the fields that were removed (`removed for explain: lsid, readConcern...`): they do not change which index is chosen, but read concern and transactions can change which data is seen, so keep them in mind when comparing then and now.
- The database is the command's `$db` or the database part of `ns`; failing that the `{db: 'shop'}` option, and failing that the current database.
- explain carries `maxTimeMS` (this call's option over `mt.config()`, 10 seconds by default): by default only the plan is fetched; `{analyze: true}` really runs it, and a stopped run is shown as in `mt.explain()`. Explaining update / delete / findAndModify leaves the data unchanged (tested on 3.6 to 8.0 with a connection that can write).
- Not explained, and nothing sent: commands with `$out` / `$merge` (as in `mt.explain()`), and commands truncated in the log (4.4+ JSON logs carry `truncated`, older text logs over 10 KB keep only the start and end, the profiler writes `$truncated`): what was parsed is no longer the original command.
- `find`, `aggregate`, `count`, `distinct`, `update`, `delete` and `findAndModify` are supported. Single update / remove statements from the profiler or the log are wrapped into `update` / `delete` commands; a getMore uses its original command (`originatingCommand`). Explaining a write does not modify any data.
- `{"$date": ...}`, `{"$oid": ...}`, `{"$numberLong": ...}` and friends in JSON logs are turned back into real types; otherwise the filter would not match.
- The whole line is parsed first: the command is explained, and what follows it (`planSummary`, `keysExamined`, `docsExamined`, `nreturned`, `hasSortStage`, `numYields`, `reslen`, the duration...) becomes "What the slow log recorded" above; 4.4+ JSON lines use `attr`, and profile documents their own fields.
- Before 4.4, `getLog` (and so `mt.log()`) keeps only the first 512 characters of each line (1024 on 4.2), so long commands are cut: cut inside the command it cannot be explained, cut after it some fields such as the duration are missing. Lines copied from the log **file** have no such limit.
- In text logs from before 4.4 the command is in shell syntax: unquoted field names, `ObjectId('...')`, `Timestamp(1, 2)`, `new Date(...)`, hex `BinData(0, D941...)`. These are parsed into the matching types (no `eval`), and integers above 2^53 become `NumberLong`.

```
> mt.slow({sort: 'ms', cols: '#,ms,op,plan,docsExamined,nreturned,command'})
-- db.getSiblingDB('shop').system.profile.find({}).sort({millis: -1, ts: -1})
        db: shop
     level: 1
    slowms: 20
sampleRate: 1
+---+----+-------+----------------------+--------------+-----------+------------------------------------------+
| # | ms | op    | plan                 | docsExamined | nreturned | command                                  |
+---+----+-------+----------------------+--------------+-----------+------------------------------------------+
| 1 | 55 | query | IXSCAN { status: 1 } |        66667 |        40 | {find: orders, filter: {status: shipp... |
+---+----+-------+----------------------+--------------+-----------+------------------------------------------+
1 row in set
```

```
> mt.explainLog(1, {analyze: true})
Recorded in the slow log (what actually ran):
                   time: 2026-11-22 14:28:51.180
         durationMillis: 55
            planSummary: IXSCAN { status: 1 }
           keysExamined: 66667
           docsExamined: 66667
              nreturned: 40
docsExaminedPerReturned: 1666.7
           hasSortStage: true
              numYields: 66
                 reslen: 4175
              bytesRead: 1.2 MB
                 readMs: 2.5
              queryHash: 99CCC831
           planCacheKey: 0C7BC6BB
                appName: mongosh 2.14.2
                 client: 127.0.0.1

-- db.getSiblingDB('shop').runCommand({explain: {find: orders, filter: {status: shipped, amount: {$gte: 3000}}, sort: {createdAt: -1}, limit: 40}, verbosity: 'executionStats'})
                     ns: shop.orders
                 engine: classic
    executionTimeMillis: 56
              nReturned: 40
      totalKeysExamined: 66667
      totalDocsExamined: 66667
docsExaminedPerReturned: 1666.7
          rejectedPlans: 0
+------------+----------+-----------+--------------+--------------+----+-------------------------------+----------------------+
| stage      | index    | nReturned | keysExamined | docsExamined | ms | detail                        | note                 |
+------------+----------+-----------+--------------+--------------+----+-------------------------------+----------------------+
| SORT       |          |        40 |              |              |  3 | sort {createdAt: -1}          | in-memory sort       |
|   FETCH    |          |     26667 |              |        66667 |  2 | filter {amount: {$gte: 3000}} | filtered after fetch |
|     IXSCAN | status_1 |     66667 |        66667 |              |  0 | status ["shipped", "shipped"] |                      |
+------------+----------+-----------+--------------+--------------+----+-------------------------------+----------------------+
3 rows in set
Note: in-memory sort; filtered after fetch
```

It scanned over 66,000 documents to return 40 (`docsExaminedPerReturned: 1666.7`): `status_1` can only find by `status`, `amount` is filtered after fetching each document, and `createdAt` is sorted in memory. An index on `{status: 1, createdAt: -1, amount: 1}` (equality, then sort, then range fields) returns rows already sorted and filters `amount` inside the index.

## mt.logQuery(): turn a slow-log query into a statement

Takes the same input as `mt.explainLog()` (a row number, a whole log line, the command part, a profile document, a command object), but explains nothing and runs nothing: it prints the equivalent mongosh statement, ready to run. Handy for changing the filter, adding `.hint()`, rerunning it in a test environment, or passing it to `mt.explain()`.

```js
mt.slow({sort: 'ms'})
mt.logQuery(1)                 // row 1 as a statement
mt.logQuery(`whole log line`)  // a whole line copied from the log file
```

```
> mt.logQuery(`...whole line...`)
// slow log: 2026-11-22 14:28:03.508, 41ms, COLLSCAN, docsExamined 200000, nreturned 20, mongosh 1.10.6
db.getSiblingDB('shop').orders.find({userId: 24530, status: {$in: ['paid', 'shipped', 'completed']}}).sort({createdAt: -1}).limit(20)

> mt.logQuery({update: 'orders', updates: [{q: {status: 'new', createdAt: {$lt: ISODate('2024-01-01T00:00:00Z')}}, u: {$set: {status: 'expired'}}, multi: true}], $db: 'shop'})
// Note: the original statement is a write and running it changes data. Below is an explain that only shows the plan and runs nothing; the original is commented out at the end, and {raw: true} prints it runnable
db.getSiblingDB('shop').runCommand({explain: {update: 'orders', updates: [{q: {status: 'new', createdAt: {$lt: ISODate('2024-01-01T00:00:00.000Z')}}, u: {$set: {status: 'expired'}}, multi: true}]}, verbosity: 'queryPlanner'})
// db.getSiblingDB('shop').orders.updateMany({status: 'new', createdAt: {$lt: ISODate('2024-01-01T00:00:00.000Z')}}, {$set: {status: 'expired'}})
```

- Writes (update, delete, findAndModify) are not printed runnable by default: you get a `runCommand({explain: ..., verbosity: 'queryPlanner'})` that only shows the plan and changes no data, with the original statement commented out after it, so copying the whole block cannot run the write. `{raw: true}` prints the runnable statement (with a comment saying it is a write).
- For input from a slow log, a comment on the first line gives when it ran, how long it took, the plan, documents scanned and returned; copying the whole block still runs.
- Types are written out as they are: dates as `ISODate('...')`, plus `ObjectId('...')`, `NumberLong('...')`, `NumberDecimal('...')`, `UUID('...')`, regexes and so on; dotted field names are quoted.
- As with explain, fields added by mongos and drivers are dropped (`shardVersion`, `lsid`, `$clusterTime`, `$sortKey`...).
- find becomes `.find(filter, projection).sort().skip().limit().hint()...`; aggregate, count and distinct use the matching methods; update / delete become `updateOne` / `updateMany` / `replaceOne` / `deleteOne` / `deleteMany` according to `multi` / `limit`, and findAndModify becomes `findOneAndUpdate` and friends. **Writes get a comment line warning that running them changes data.**
- When the collection name clashes with a database method (such as `stats`) or is not a valid identifier, it is written as `getCollection('...')`.

## mt.planCache(): plan cache

Why did production pick the "wrong" index? MongoDB caches the plan it chose for a query shape and reuses it. This lists the cached plans of a collection.

```js
mt.planCache('orders')                          // the cached plan per query shape
mt.planCache('orders', {hash: 'AF0F05C1'})      // by queryHash or planCacheKey
```

What `mt.explainLog()` shows as recorded in the slow log includes `queryHash` / `planCacheKey`; look it up here to see which plan that query shape has cached.

| Column | Meaning |
|---|---|
| `hash` / `planCacheKey` | Query shape hash (`planCacheShapeHash` in 8.0) and plan cache key |
| `active` | Whether it is active; inactive entries are still on probation |
| `works` | Work done evaluating the plan; lower is better |
| `shape` | Query shape: filter, `sort`, `proj` |
| `plan` | Scans the cached plan uses, e.g. `IXSCAN { status: 1 }`; SBE plans show `(SBE plan)` |
| `created` | When it was cached |

```
> mt.planCache('orders')
-- db.getSiblingDB('shop').getCollection('orders').aggregate([{$planCacheStats: {}}])
+----------+--------------+--------+-------+--------------------------------------------------------+-----------------------------+-------------------------+
| hash     | planCacheKey | active | works | shape                                                  | plan                        | created                 |
+----------+--------------+--------+-------+--------------------------------------------------------+-----------------------------+-------------------------+
| 9375056E | 59E1C32C     | true   |    82 | {status: PAID, customer.name: c1} sort {createdAt: -1} | IXSCAN { customer.name: 1 } | 2026-11-22 16:46:02.522 |
+----------+--------------+--------+-------+--------------------------------------------------------+-----------------------------+-------------------------+
1 row in set
```

For a query on `{status, customer.name}` sorted by `createdAt` like the one above, the cache holds `customer.name_1`, not `status_1_createdAt_-1`.

- `$planCacheStats` since 4.2; 3.6 / 4.0 lack that stage, so it uses `planCacheListQueryShapes` / `planCacheListPlans`, without the `hash`, `active` and `created` columns.
- The plan cache lives in memory, per node, and is cleared on restart and index changes; only queries with several candidate plans are cached.
- To clear a collection's cache: `db.orders.getPlanCache().clear()` (affects running queries of that shape; use with care; MongoTab never runs it for you).
