# For DBAs

[中文](../zh/commands.md) | **English** · [← README](../../README.en.md)

`mt` comes with a set of read-only shortcuts for the usual MySQL `SHOW ...` commands. `mt.cmds()` lists them by category (server activity, slow queries and plans, storage and indexes, replication), each with the matching MySQL command and a description; `mt.help('ps')` (or `mt.cmds('ps')`, `mt.help('mt.ps()')`) shows the detailed usage, options, output columns and notes of one command:

```
> mt.cmds()
── Server activity ──
+------------------------------+-----------------+--------------------------------------------------------------+---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| command                      | cost            | mysql                                                        | description                                                                                                                                                                                                                                             |
+------------------------------+-----------------+--------------------------------------------------------------+---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| mt.check({quick, issues})    | L3 (quick L2)   | mysqltuner / pt-summary                                      | Health check: replication, oplog, cache, connections, long operations and transactions, TTL, redundant / unused indexes and more, each with OK / WARN / CRIT / UNKNOWN and advice; quick skips per-collection checks, issues shows only problems        |
| mt.status({interval})        | L1              | SHOW GLOBAL STATUS                                           | Version, role, ops/s, connections, cache and other key metrics                                                                                                                                                                                          |
| mt.engine({interval})        | L1              | SHOW ENGINE INNODB STATUS                                    | Storage engine (WiredTiger): cache usage, dirty data, eviction, checkpoints, read/write tickets, journal and disk I/O; interval = seconds to sample, 0 = totals since startup                                                                           |
| mt.host({all})               | L1              | SHOW VARIABLES LIKE 'version%'                               | Machine and process: CPU, memory, OS, open files limit, mongod version and build, storage engine, startup options; all lists every startup option                                                                                                       |
| mt.mem()                     | L1              | sys.memory_global_by_current_bytes                           | Where memory goes: resident memory split into the WiredTiger cache, other allocations, free memory tcmalloc keeps and memory outside tcmalloc; notes memory running out, an oversized cache, much dirty data and free memory not returned to the OS     |
| mt.vars('pattern', {group})  | L1              | SHOW VARIABLES                                               | Runtime parameters (getParameter): name, current value, whether it can be changed at runtime (4.2+); filter with text, a wildcard or a regex, e.g. mt.vars('ttl'); {group: 'timeouts'} lists the curated timeouts with defaults and meanings            |
| mt.ps({secs, ns, all, sort}) | L2              | SHOW PROCESSLIST                                             | Running operations; secs = minimum seconds, ns = db or collection, all = include idle, sort: 'desc' longest running first (default) / 'asc' / 'opid'                                                                                                    |
| mt.cursors({secs, ns})       | L2              | SHOW PROCESSLIST WHERE Command = 'Sleep'                     | Open cursors: totals, noTimeout, timed out; each idle cursor with its collection, idle time, documents returned and the query that opened it (4.2+); options secs, ns                                                                                   |
| mt.conns({groupBy, all})     | L2 (all L3)     | PROCESSLIST GROUP BY host / program_name                     | Where connections come from: connections, running operations and how many of them are reads / writes / long, by client IP (default), appName or driver; groupBy: 'app' / 'driver'                                                                       |
| mt.pool({interval, all})     | L1              | ProxySQL stats_mysql_connection_pool                         | Outgoing connection pools (mongos to shards, between members) per target host; all = per pool too; interval = created, checked out and slow waits per second                                                                                            |
| mt.users('db')               | L2              | SELECT * FROM mysql.user                                     | Users and custom roles: each user's database, roles and login mechanisms, each custom role's privileges and how many users have it directly; notes authentication being off, overly powerful users, SHA-1 only and users without roles; optional 'db'   |
| mt.locks({all})              | L2              | sys.innodb_lock_waits                                        | Who is waiting for a lock and who holds it; all = every lock that is held                                                                                                                                                                               |
| mt.waits({interval, all})    | L2              | performance_schema.events_waits_summary_global_by_event_name | Every kind of wait in one table: locks, read / write tickets, flow control, write conflicts, application threads evicting / waiting for cache / reading and writing disk, WiredTiger internal locks; rows are measured differently and are not added up |
| mt.conflicts('ns', {quick})  | L2              | SHOW STATUS LIKE 'Innodb_row_lock%'                          | Write conflicts: per second for the server, running operations that hit them, recent ones grouped by collection, operation and query shape; quick = the first two only                                                                                  |
| mt.hot('ns', {history})      | L2 (history L3) | performance_schema.data_lock_waits                           | Hot spots: writes per second per collection, write operations changing the same document or using the same query shape right now; history also reads the oplog for the documents written most recently                                                  |
| mt.txns({secs, sort})        | L2              | INFORMATION_SCHEMA.INNODB_TRX                                | Open transactions: how long open, how long idle, when they get aborted; secs = minimum seconds, sort: 'desc' / 'asc'                                                                                                                                    |
| mt.top({interval, ns})       | L1              | sys.schema_table_statistics                                  | Read/write time per collection, busiest first; interval = seconds to sample, 0 = totals since startup; ns = db or collection                                                                                                                            |
| mt.latency('db', {interval}) | L3 (quick L1)   | sys.statement_analysis                                       | Average latency (ms) of reads / writes / commands, server-wide and per collection; interval = seconds to sample, 0 = since startup; quick = server-wide only; all user databases by default                                                             |
| mt.builds()                  | L2              | ALTER TABLE progress                                         | Index builds in progress: collection, index, phase, progress and how long they have run                                                                                                                                                                 |
+------------------------------+-----------------+--------------------------------------------------------------+---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+

── Slow queries and plans ──
+----------------------------------+-----------------+------------------------------------------+------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| command                          | cost            | mysql                                    | description                                                                                                                                                                                                            |
+----------------------------------+-----------------+------------------------------------------+------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| mt.slow({ms, ns, sort})          | L2              | mysql.slow_log                           | Slow operations from system.profile; current db unless you pass 'db'; ms = minimum milliseconds, ns = collection, sort: 'desc' newest first (default) / 'asc' / 'ms' slowest first                                     |
| mt.profile('db')                 | L2              | SHOW VARIABLES LIKE 'slow_query%'        | Profiler settings: each database's level and filter, how much system.profile holds and how far back; slowms and sampleRate are instance-wide; all databases by default, or pass 'db'                                   |
| mt.digest('ns', {minutes, sort}) | L2              | pt-query-digest / sys.statement_analysis | Slow operation digest: recent profiler / slow log records summed by collection, operation and query shape: count, time (total, average, p95), examined and returned; sort: 'totalMs' (default) / 'count' / 'avgMs' ... |
| mt.qstats({interval})            | L1              | SHOW STATUS LIKE 'Handler%'              | Query efficiency: keys and documents examined, documents returned, examined per returned, collection scans, in-memory sorts, write conflicts, plan cache hits; interval = seconds to sample, 0 = totals since startup  |
| mt.cmdstats({groupBy})           | L1              | SHOW STATUS LIKE 'Com_%'                 | Commands per second, failures and share by command; groupBy: 'category' sums by category                                                                                                                               |
| mt.bigops('ns', {history})       | L2 (history L3) | sys.statement_analysis (rows_sent)       | Reads and writes that move a lot of data: reads in the profiler or slow log that returned or read from disk a lot, summed by query shape; history adds large writes in the oplog (4.4+)                                |
| mt.log({n, grep, sev})           | L2              | performance_schema.error_log             | Recent log lines (getLog); n = lines, grep = text or regex, sev: 'W' = warnings and worse, startup = startup warnings                                                                                                  |
| mt.explain(cursor)               | L2 (analyze L4) | EXPLAIN [ANALYZE]                        | Query plan as a table: index, rows scanned and returned, and time per stage; flags full scans and in-memory sorts; plan only by default, nothing runs; analyze: true runs it for rows scanned and time                 |
| mt.explainLog(n | line)          | L2 (analyze L4) | EXPLAIN on a slow log query              | Explain a query from a slow log: first what the log recorded about the real run, then the current plan, noting if the plan changed; n is a row of mt.slow() / mt.log(), or pass a whole log line or a command          |
| mt.logQuery(n | line)            | L0              | slow log → SQL                           | Turn a query from a slow log into a mongosh statement you can run (nothing runs), keeping the types                                                                                                                    |
| mt.planCache('coll')             | L2              | performance_schema digests               | Plan cache of a collection: the cached plan per query shape, whether it is active, works; hash filters by queryHash / planCacheKey                                                                                     |
+----------------------------------+-----------------+------------------------------------------+------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+

── Storage and indexes ──
+-----------------------------+------+----------------------------------+--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| command                     | cost | mysql                            | description                                                                                                                                                                                                              |
+-----------------------------+------+----------------------------------+--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| mt.dbs()                    | L2   | SHOW DATABASES                   | Disk space used by each database                                                                                                                                                                                         |
| mt.colls('db')              | L3   | SHOW TABLE STATUS                | Documents, data and index size per collection, largest first; current db by default                                                                                                                                      |
| mt.desc('coll')             | L3   | DESC t                           | Field structure of a collection: samples documents and lists each field with its types, presence and an example (for arrays, the longest length seen), plus options, validator and indexes; sample = documents to sample |
| mt.bigdocs('coll', {minKB}) | L3   | AVG_ROW_LENGTH / blob sizes      | Large documents in a collection: samples document sizes (distribution, p50, p95, largest) and the largest _ids; sample = documents to sample, minKB = list only those this large or more                                 |
| mt.frag('db')               | L3   | TABLES.DATA_FREE                 | Disk space each collection can reuse after deletes, most first; current db by default                                                                                                                                    |
| mt.cache('db')              | L3   | sys.innodb_buffer_stats_by_table | WiredTiger cache used by each collection, most first; all databases by default                                                                                                                                           |
| mt.idx('coll')              | L2   | SHOW INDEX FROM t                | Index keys, size, usage count and options                                                                                                                                                                                |
| mt.unusedIdx('db')          | L3   | sys.schema_unused_indexes        | Indexes never used (ops = 0), largest first; all user databases by default                                                                                                                                               |
| mt.dupIdx('db')             | L3   | sys.schema_redundant_indexes     | Redundant indexes whose key is a prefix of another index, e.g. {a: 1} covered by {a: 1, b: 1}; all user databases by default                                                                                             |
| mt.ttl('db', {detail})      | L3   | information_schema.EVENTS        | TTL indexes: expiry, and the TTL thread; detail = also the oldest document of each index and how far past expiry; interval = deletes per second for the instance; all databases by default                               |
+-----------------------------+------+----------------------------------+--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+

── Replication ──
+-------------------------------+---------------------------------------+--------------------------------------------------------------+------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| command                       | cost                                  | mysql                                                        | description                                                                                                                                                                                                                                                                                                                              |
+-------------------------------+---------------------------------------+--------------------------------------------------------------+------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| mt.repl({interval})           | L2                                    | SHOW SLAVE STATUS                                            | Replica set members, replication lag (seconds), sync source, oplog margin against the actual sync source; from interval 5, whether lag grows or shrinks                                                                                                                                                                                  |
| mt.rsconf({failures, remove}) | L1                                    | SHOW SLAVE HOSTS                                             | Replica set configuration (rs.conf()): each member's priority, votes, hidden, delay, tags and current state, election settings, default read/write concern, and how many failures elections / majority writes / data copies tolerate; failures, unavailable, remove and domain simulate members or a site going down, or members removed |
| mt.elections({history})       | L2 (history L3, history, hours: 0 L4) | MHA / orchestrator failover history                          | Elections: who became primary when, why, and how soon writes were possible, plus elections by cause since startup; history: true for the primary changes in the oplog                                                                                                                                                                    |
| mt.concern()                  | L2                                    | SHOW VARIABLES LIKE 'rpl_semi_sync%' / transaction_isolation | Read and write concern at each level: server defaults (and where they come from), write concern modes, this connection, how often each level is used (write concerns need a startup option), running operations that set one                                                                                                             |
| mt.flow({interval})           | L2                                    | Group Replication flow control                               | Flow control: on or off, throttling or not, majority lag, wait time (per second), times throttled; how far each member is behind; operations held up and how many times they waited                                                                                                                                                      |
| mt.initialSync({interval})    | L2                                    | CLONE plugin progress (clone_status)                         | Initial sync progress: sync source, phase, data copied, time left (4.2+), oplog start / end and buffer, ops applied, failures and retries; per database and the collections being copied; all = every collection; on the syncing member also disk usage, and with interval how long the disk lasts and whether it progresses             |
| mt.oplog()                    | L2                                    | SHOW BINARY LOGS                                             | Oplog size and how much time it covers                                                                                                                                                                                                                                                                                                   |
| mt.shards('db')               | L3 ('db' L2)                          | sh.status()                                                  | Sharded cluster (on a mongos): balancer, each shard's draining state, zones, chunks, data size and the databases it is primary for, each sharded collection's key and chunk distribution; pass 'db' for one database's collections                                                                                                       |
| mt.balancer('ns', {hours, n}) | L2                                    | sh.status() migration results                                | Balancer and recent chunk migrations: collection, from / to, range, documents, duration and result of each, migrations in progress, balancer rounds; hours = how far back (24 by default), n = max rows, ns = db or collection; needs a mongos                                                                                           |
+-------------------------------+---------------------------------------+--------------------------------------------------------------+------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+

cost is the cost level (static, from what the command runs): L0 client-side only; L1 light server-level status commands; L2 bounded diagnostic reads; L3 heavier, with limits (walking collections, oplog history, document sampling); L4 may scan widely. In parentheses: the level with that option. mt.help('name') says what each command reads; L3 and L4 paths fall back or do not run when the server is under pressure (the pressure guard), and {ignorePressure: true} runs them anyway
All accept t() options such as {cols: ...} or {vertical: true}; mt.config({showCmd: false}) hides the native command
mt.help('ps') shows the detailed usage, options and output columns of one command
```

```
> mt.help('ps')
mt.ps() — running operations    MySQL: SHOW PROCESSLIST

Usage:
  mt.ps()                     // longest running first
  mt.ps({secs: 5})            // only those running for 5+ seconds
  mt.ps({ns: 'shop.orders'})  // one collection; 'shop' matches the whole database
  mt.ps({all: true})          // include idle connections and internal threads
  mt.ps({sort: 'opid'})       // sort: 'desc' (default), 'asc', 'opid', or {ns: 1, secs: -1}

Options:
  secs   only operations running at least this many seconds
  ns     database or database.collection
  all    true: like currentOp's $all, including idle connections and internal threads
  sort   'desc' / 'asc' / 'opid' / a sort document on column names
  limit  at most this many rows, 20 by default (not mt.config()'s limit), 0 = all

Cost:
  default  L2 bounded diagnostic reads — $currentOp

Output:
  opid          operation ID, used by db.killOp(opid)
  secs          seconds running
  op            query / getmore / insert / update / remove / command; idle for idle connections
  ns            database.collection
  client / app  client, appName
  lock          WAIT while waiting for a lock
  plan          plan summary; COLLSCAN is a full scan
  command       the command, without driver fields

Notes:
  - Runs the $currentOp aggregation, which returns batches; not the currentOp command, whose result is one document that fails past 16 MB when there are many connections or sessions
  - Filtering (active, secs, ns), sorting and the row limit run on the server, so only the rows to show come back: at most limit rows (20 by default), plus one to tell whether there are more, which is noted under the table (without a total); {limit: 0} fetches everything. Sorting on columns other than secs, opid and ns fetches everything and sorts in the shell
  - $currentOp needs no read or write ticket: when tickets run out and other commands queue, mt.ps() still works (tested on 4.4 to 8.0)
  - Hidden by default: idle connections, internal threads, drivers' awaitable hello and mt.ps() itself

All take t() options (cols, exclude, limit, vertical, table, tz...); mt.config({showCmd: false}) hides the native command
See also: mt.locks(), mt.txns(), mt.conns(), mt.cursors()
```

All of them:

- **Print the native command first**: the `-- ...` line (dimmed in a terminal) is the MongoDB command actually run, so you can copy or check it; turn it off with `mt.config({showCmd: false})`.
- **Take the same options as `t()`**: `cols`, `exclude`, `limit`, `vertical`, `table` and `tz` all work, e.g. `mt.ps({secs: 5, cols: 'opid,secs,ns,command'})`, `mt.idx('orders', {vertical: true})`.
- **Are read-only**: they never change settings; `mt.slow()` does not turn the profiler on either. `mt.explain()` / `mt.explainLog()` only fetch the plan unless you pass `{analyze: true}`, which runs the query once. CI checks this on every version: with command logging on, it runs every `mt` command once and checks from the server log that every command they sent is on a list of read-only commands (no writes, no aggregation with `$out` / `$merge`, `profile` only with `-1` to look); see [Compatibility tests](testing.md).
- **Production safeguards**:
  - Commands that need a read ticket carry `maxTimeMS` (10 seconds by default, `0` = none): listing databases, collections and indexes, reading the oplog and `system.profile`, per-collection `$collStats` / `$indexStats`, `mt.desc()` sampling, looking up users and roles, and so on; `$currentOp` carries it too. When read tickets run out (heavy load, or an operation holding them), these commands would wait forever without `maxTimeMS`; with it they report "xxx did not return within 10000 ms (maxTimeMS)" on time. `mt.check()` and the per-collection commands stop after the first timeout instead of waiting on each one in turn.
  - Not making writes queue: before 4.4 the `profile` command takes a database lock and makes writes to that database queue while a transaction is open or a long write runs. `mt.check()` does not read the profiler before 4.4; `mt.profile()` / `mt.slow()` first look at `$currentOp` for operations holding write locks, skip that database if there are any, and otherwise read it waiting at most 1 second.
  - What still works with read tickets exhausted: `$currentOp`, `serverStatus`, `replSetGetStatus`, `top`, `lockInfo`, `getLog` and `getParameter` need no ticket (tested on 4.4 to 8.0), so `mt.ps()`, `mt.locks()`, `mt.conns()`, `mt.status()`, `mt.engine()` and `mt.repl()` still answer and show who is holding the tickets.
  - The per-collection commands (`mt.colls()`, `mt.frag()`, `mt.cache()`, `mt.ttl()`, `mt.unusedIdx()`, `mt.dupIdx()`, `mt.latency()`, `mt.check()`) look at no more than 1000 collections or 30 seconds by default (`maxColls`, `budgetMs`; change them with `mt.config()` or per call, `0` = no limit), and say "only the first N/M collections" under the table when they stop early.
  - They also stop when open files plus connections get close to 80% of the limit (`maxOpenFiles`), which cannot be turned off. How often they look depends on how much room is left below 80%: a collection opens at most 65 files (itself and up to 64 indexes), and they stop once less than 65 is left, so MongoTab itself does not push it past 80% (other connections and operations opening files at the same time still can), and with plenty of room they rarely look. When the limit or the open file count is not available (not Linux, or a mongos), a note under the table says the guard is off. The reason: `$collStats` makes WiredTiger open collection and index files that are normally closed. Measured with 3000 collections, `mt.cache()` took mongod from 48 to 9051 open files; with many more collections that can exceed the limit (Too many open files).
  - Commands that list running operations (`mt.ps()`, `mt.conns()`, `mt.locks()`, `mt.txns()`, `mt.builds()`...) use the `$currentOp` aggregation, which returns batches: the `currentOp` command puts everything in one document and fails past 16 MB when there are many connections or sessions. `mt.ps()` filters, sorts and limits on the server, so even in a connection storm only the rows it shows come back (20 by default).
  - `mt.conns()` has to enumerate every connection (`$currentOp` with idle connections). At `enumLimit` current connections (10000 by default), or under pressure (the same five items and CRIT thresholds as the pressure guard, on the default path too), it shows the header only and does not enumerate. `{all: true}` skips only the connection threshold, `{ignorePressure: true}` only the pressure guard. Reading the results stops at `budgetMs` and closes the cursor.
  - `mt.desc()` does not run a `$sample` that would scan a whole view or time series collection; see [mt.desc()](storage.md#mtdesc-field-structure-of-a-collection).
- **Commands that sample twice** (`mt.status()`, `mt.engine()`, `mt.qstats()`, `mt.cmdstats()`, `mt.top()`, `mt.hot()`, `mt.latency()`, `mt.flow()`): when the two samples came from different nodes (the shell reconnected to a new primary after a failover) or mongod restarted in between (`uptime` is less than the first one plus the time in between), the counters cannot be subtracted, so the cumulative values since startup from the second sample are shown instead, with the reason at the top; no negative or absurd rates. When a collection's counters went down (dropped and recreated), it is left out and named under the table. The legacy mongo shell does not reconnect after a mongod restart, so there it fails with a network error.
- **Tell logical from disk sizes**: columns with `logical` in the name are the uncompressed data size (BSON), `disk` is what it actually takes on disk (compressed by WiredTiger), and `cached` is what it takes in the in-memory cache (uncompressed). The three can differ several times over for the same data.
- **Need monitoring privileges**, such as the `clusterMonitor` role. Without them, or when `mt.repl()` / `mt.oplog()` runs on a standalone server, or `mt.slow()` / `mt.top()` / `mt.locks()` / `mt.cache()` on a mongos, they print a one-line explanation instead of throwing.
- **Work in both the legacy mongo shell and mongosh**, tested in CI on a replica set for every version. Through a mongos, CI tests `mt.shards()`, `mt.balancer()` and `mt.pool()` (including a shard that cannot be reached), plus `mt.status()`, `mt.vars()`, `mt.mem()`, `mt.cursors()`, `mt.cmdstats()` and `mt.hot()` (they work) and `mt.check()`, `mt.engine()`, `mt.qstats()`, `mt.profile()`, `mt.rsconf()`, `mt.elections()` (they print a one-line explanation); the other commands are not tested through a mongos yet.

## Cost levels: cost

The `cost` column of `mt.cmds()` and the Cost part of `mt.help('name')` show how much each command asks of the server. The levels are static, set from what the command actually runs, not from the server's state at the time; nor do they depend only on whether a read ticket is used, since `$currentOp` and `serverStatus` also take CPU and serialization on a large server.

| Level | Meaning | Examples |
|---|---|---|
| L0 | client-side only, no database access | `mt.logQuery()`; `t()` / `g()` / `mt.csv()` on data already fetched (given a cursor, the cost is that query's own) |
| L1 | light server-level status commands | `mt.status()`, `mt.engine()`, `mt.top()`, `mt.vars()`, `mt.rsconf()` |
| L2 | bounded diagnostic reads: `$currentOp`, the profiler, the in-memory log, a little metadata and a few documents | `mt.ps()`, `mt.waits()`, `mt.slow()`, `mt.digest()`, `mt.repl()`, `mt.explain()` (plan only) |
| L3 | heavier, with limits: walking collections, oplog history, document sampling | `mt.check()`, `mt.colls()`, `mt.desc()`, `mt.bigdocs()`, `mt.hot({history: true})` |
| L4 | may scan widely | `mt.explain({analyze: true})` (runs the query), `mt.elections({history: true, hours: 0})` (scans the whole oplog) |

Levels that change with an option are given in parentheses, such as `L2 (history L3)` or `L3 (quick L1)`.

## Pressure guard

When the path a command actually runs is L3 or L4, it first runs one `serverStatus` and looks at the same five items as `mt.check()`: cache used, cache dirty, read / write tickets, the lock queue and connections, with the same thresholds (the CRIT level; change them with `mt.config({checkThresholds})` or `{thresholds}`). These are MongoTab's own lines: the two cache CRITs match WiredTiger's default eviction triggers (95%, 20%), but the values configured on the instance are not read; see `thresholds` in `mt.engine()` for those. When any of them is CRIT, a command that can fall back to something lighter does so, and one that cannot does not run:

| Command | Under pressure |
|---|---|
| `mt.hot({history: true})`, `mt.bigops({history: true})` | the oplog is not read, only the current state (L2) |
| `mt.elections({history: true})` | the oplog is not scanned (L2) |
| `mt.explain({analyze: true})`, `mt.explainLog({analyze: true})` | only the plan is taken; the query is not run (L2) |
| `mt.latency()` | switches to `{quick: true}`, the server only (L1) |
| `mt.colls()`, `mt.desc()`, `mt.bigdocs()`, `mt.frag()`, `mt.cache()`, `mt.unusedIdx()`, `mt.dupIdx()`, `mt.ttl()`, `mt.shards()` (without a database) | not run |
| `mt.check()` | the per-collection checks are skipped, the rest runs (as before) |

Falling back and not running are both stated at the top, with the reason, what was requested and what actually ran; nothing is swapped silently. This 8.0 server has a 0.25 GB cache, and the CRIT threshold for `cacheUsed` was lowered to 60% for the demonstration:

```
> mt.frag('shop', {thresholds: {cacheUsed: [50, 60]}})
pressureGuard: cacheUsed 78.0% (CRIT ≥ 60%)
    requested: L3 storage stats collection by collection
     executed: not run
     override: add {ignorePressure: true} to run it anyway: that skips only the pressure guard; maxTimeMS, maxColls / budgetMs, the open-file limit, maxEntries and the other limits still apply

> mt.hot({history: true, thresholds: {cacheUsed: [50, 60]}})
pressureGuard: cacheUsed 78.0% (CRIT ≥ 60%)
    requested: {history: true} L3 also reads the last seconds of the oplog (with an entry limit)
     executed: L2 top twice, $currentOp
     override: add {ignorePressure: true} to run it anyway: that skips only the pressure guard; maxTimeMS, maxColls / budgetMs, the open-file limit, maxEntries and the other limits still apply

-- db.adminCommand({top: 1}); sampled twice 1 s apart, /s values are per second; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}])
── writes per collection (top) ──
...
```

- **`{ignorePressure: true}` runs it anyway**: it skips only the pressure guard; `maxTimeMS`, `maxColls` / `budgetMs`, the open-file limit, `maxEntries` and `maxBytes` still apply. The existing `force` of `mt.desc()` and `mt.bigdocs()` skips the checks before sampling, has nothing to do with this, and does not skip the pressure guard. The old `{deep: true}` of `mt.check()` still works.
- **It looks at the node you are connected to**: that is where L3 and L4 commands run, so on a secondary it is the secondary's pressure. mongos has no cache or ticket figures (those are on the shards): it shows connections, and from 8.0 its own lock queue, `unknown` in the header says what was not counted, and a `scope` line says only this mongos was checked: **it does not stand for the pressure on the shards**, while per-collection commands through mongos (`mt.colls()`, `mt.frag()`...) go to the shards. To see a shard's pressure, connect to its members. `mt.shards()` reads the config servers.
- **Single missing items do not block**: items an older version or mongos does not have are listed under `unknown`, and the rest decide.
- **When the check cannot be made at all, the pressure is UNKNOWN and handled like CRIT**: if `serverStatus` fails (timeout, network error, no privilege), or none of the five items is there, the pressure cannot be seen, so it is not taken as no pressure: what can be degraded is degraded, the rest does not run, and `pressureGuard` in the header says `UNKNOWN` and why. To run it anyway add `{ignorePressure: true}`; the other limits still apply.
- The check itself is one `serverStatus` (without the `repl`, `metrics` and `locks` sections), an L1 cost; when nothing is under pressure, nothing extra is printed.
- The Cost part of `mt.help('name')` has an "under pressure" line saying what that command does.
