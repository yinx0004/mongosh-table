# MongoTab

[![release](https://img.shields.io/github/v/release/yinx0004/mongosh-table)](https://github.com/yinx0004/mongosh-table/releases/latest)
[![license](https://img.shields.io/github/license/yinx0004/mongosh-table)](LICENSE)
[![compat](https://github.com/yinx0004/mongosh-table/actions/workflows/compat.yml/badge.svg)](https://github.com/yinx0004/mongosh-table/actions/workflows/compat.yml)
[![shell](https://img.shields.io/badge/shell-mongosh%201.x%20%7C%202.x%20%7C%20legacy%20mongo-47A248?logo=mongodb&logoColor=white)](docs/en/install.md#legacy-mongo-shell)
[![MongoDB](https://img.shields.io/badge/MongoDB-3.6%20%7C%204.0%20%7C%204.2%20%7C%204.4%20%7C%205.0%20%7C%206.0%20%7C%207.0%20%7C%208.0-47A248?logo=mongodb&logoColor=white)](https://github.com/yinx0004/mongosh-table/actions/workflows/compat.yml)
[![platform](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey)](#compatibility)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](mongotab.js)

[中文](README.md) | **English**

**Read-only diagnostics for MongoDB, right in your shell.**

MongoTab renders query results in mongosh as MySQL-style tables or `\G`-style vertical records, without changing how you write MongoDB commands, and adds a set of read-only DBA commands, the counterpart of MySQL's `SHOW ...`. A single JS file with no dependencies; the legacy `mongo` shell that ships with MongoDB 5.0 and earlier works too.

**Non-intrusive**: it only adds three globals, `t`, `g` and `mt` (any name already taken is skipped; use `mongotab.xxx` instead).
It does not touch mongosh objects, prototypes, `.mongoshrc` or any config, and it is gone when the session ends.

```
> t(db.orders.find({status: 'PAID'}).sort({_id: 1}).limit(3), 'orderNo,customer,amount,createdAt')
+---------------+---------------+--------------+--------+---------------------+
| orderNo       | customer.name | customer.vip | amount | createdAt           |
+---------------+---------------+--------------+--------+---------------------+
| SO20240101001 | Alice         | false        |    1.5 | 2024-01-01 08:31:00 |
| SO20240101002 | Bob           | false        |    2.5 | 2024-01-01 08:32:00 |
| SO20240101004 | 张三          | false        |    4.5 | 2024-01-01 08:34:00 |
+---------------+---------------+--------------+--------+---------------------+
3 rows in set
```

## Quick start

Put `mongotab.js` on **the machine where you run mongosh** (your computer or a jump host). When you connect to a remote MongoDB, nothing goes on the server.

```bash
curl -fLO https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js
```

```powershell
# Windows (PowerShell)
Invoke-WebRequest -Uri https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js -OutFile mongotab.js
```

```bash
# Load it when connecting; the connection string goes before the .js file
mongosh "mongodb://user@host:27017/admin" /path/to/mongotab.js --shell
```

```js
// Once connected; load() does not expand ~, so give the full path
load('/path/to/mongotab.js')
```

In production, prefer a fixed version: replace `latest/download` in the link with a version such as `download/v1.0.2`; each release page lists the SHA-256. For a jump host without internet access, Windows paths, the legacy `mongo` shell and MongoDB 4.0, see [Installation and loading](docs/en/install.md).

## Quick reference

```js
t(db.orders.find({status: 'PAID'}))          // table; switches to vertical when too wide
g(db.orders.findOne())                       // vertical, like \G
t(db.orders.find(), 'orderNo,customer,amount')   // pick columns; customer = all of customer.*
t(db.orders.find(), {exclude: 'items,raw.*'})    // exclude columns
t(db.orders.find(), {limit: 200})                // 50 rows by default
t(db.orders.find(), {tz: '+08:00'})              // show times in UTC+8 for this call
mt.csv(db.orders.find(), 'orderNo,amount')      // print CSV to paste into Excel
mt.config({tz: 'Asia/Shanghai', maxCol: 60})    // change defaults for this session
mt.check()                                      // health check: common problems in one table
mt.cmds()                                       // every DBA command, by category
mt.help('ps')                                   // detailed usage, options and output columns of one command
```

Options, time zones, CSV, display conventions and environment variables are in [Usage](docs/en/usage.md).

## Commands

All read-only. Each prints the MongoDB command it actually runs first and takes the same options as `t()`; what they all share is in [For DBAs](docs/en/commands.md). "Cost" is how much work the command does on the server; see the next section. "Runs on" is where it can run: all = a standalone, a replica set member or a mongos; mongod = a standalone or a replica set member, not through mongos; marked \* = on a mongos it sees only that mongos itself. See [Where commands run](docs/en/commands.md#where-commands-run-runson).

**[Server activity](docs/en/activity.md)**

| Command | What it shows | Cost | Runs on |
|---|---|---|---|
| [`mt.check()`](docs/en/activity.md#mtcheck-health-check) | health check | L3 (quick L2) | mongod |
| [`mt.ps()`](docs/en/activity.md#mtps-running-operations) | running operations | L2 | all |
| [`mt.cursors()`](docs/en/activity.md#mtcursors-open-cursors) | open cursors | L2 | all |
| [`mt.top()`](docs/en/activity.md#mttop-time-per-collection) | time per collection | L1 | mongod |
| [`mt.latency()`](docs/en/activity.md#mtlatency-read--write-latency) | read / write latency | L3 (quick L1) | all |
| [`mt.locks()`](docs/en/activity.md#mtlocks-lock-waits) | lock waits | L2 | mongod |
| [`mt.waits()`](docs/en/activity.md#mtwaits-every-kind-of-wait) | every kind of wait | L2 | mongod |
| [`mt.conflicts()`](docs/en/activity.md#mtconflicts-write-conflicts) | write conflicts | L2 | mongod |
| [`mt.hot()`](docs/en/activity.md#mthot-hot-spots) | hot spots | L2 (history L3) | all |
| [`mt.txns()`](docs/en/activity.md#mttxns-open-transactions) | open transactions | L2 | all |

**[Slow queries and plans](docs/en/queries.md)**

| Command | What it shows | Cost | Runs on |
|---|---|---|---|
| [`mt.slow()`](docs/en/queries.md#mtslow-slow-queries) | slow queries | L2 | mongod |
| [`mt.profile()`](docs/en/queries.md#mtprofile-profiler-settings) | profiler settings | L2 | mongod |
| [`mt.digest()`](docs/en/queries.md#mtdigest-slow-operation-digest) | slow operation digest | L2 | mongod |
| [`mt.qstats()`](docs/en/queries.md#mtqstats-query-efficiency) | query efficiency | L1 | mongod |
| [`mt.cmdstats()`](docs/en/queries.md#mtcmdstats-command-breakdown) | command breakdown | L1 | all\* |
| [`mt.bigops()`](docs/en/queries.md#mtbigops-reads-and-writes-that-move-a-lot-of-data) | reads and writes that move a lot of data | L2 (history L3) | mongod |
| [`mt.explain()`](docs/en/queries.md#mtexplain-query-plans) | query plans | L2 (analyze L4) | all |
| [`mt.explainLog()`](docs/en/queries.md#mtexplainlog-explain-a-query-from-a-slow-log) | explain a query from a slow log | L2 (analyze L4) | all |
| [`mt.logQuery()`](docs/en/queries.md#mtlogquery-turn-a-slow-log-query-into-a-statement) | turn a slow-log query into a statement | L0 | all |
| [`mt.planCache()`](docs/en/queries.md#mtplancache-plan-cache) | plan cache | L2 | all |

**[Replication and sharding](docs/en/replication.md)**

| Command | What it shows | Cost | Runs on |
|---|---|---|---|
| [`mt.repl()`](docs/en/replication.md#mtrepl-replica-set-status) | replica set status | L2 | replica set |
| [`mt.rsconf()`](docs/en/replication.md#mtrsconf-replica-set-configuration) | replica set configuration | L1 | replica set |
| [`mt.elections()`](docs/en/replication.md#mtelections-elections-and-primary-changes) | elections and primary changes | L2 (history L3, history, hours: 0 L4) | replica set |
| [`mt.concern()`](docs/en/replication.md#mtconcern-read-and-write-concern-at-each-level) | read and write concern at each level | L2 | all |
| [`mt.flow()`](docs/en/replication.md#mtflow-flow-control) | flow control | L2 | replica set |
| [`mt.initialSync()`](docs/en/replication.md#mtinitialsync-initial-sync-progress) | initial sync progress | L2 | replica set |
| [`mt.oplog()`](docs/en/replication.md#mtoplog-oplog-window) | oplog window | L2 | replica set |
| [`mt.shards()`](docs/en/replication.md#mtshards-sharded-cluster) | sharded cluster | L3 ('db' L2) | mongos |
| [`mt.balancer()`](docs/en/replication.md#mtbalancer-balancer-and-chunk-migrations) | balancer and chunk migrations | L2 | mongos |

**[Storage, indexes and memory](docs/en/storage.md)**

| Command | What it shows | Cost | Runs on |
|---|---|---|---|
| [`mt.dbs()`](docs/en/storage.md#mtdbs-database-sizes) | database sizes | L2 | all |
| [`mt.colls()`](docs/en/storage.md#mtcolls-collection-sizes) | collection sizes | L3 | all |
| [`mt.desc()`](docs/en/storage.md#mtdesc-field-structure-of-a-collection) | field structure of a collection | L3 | all |
| [`mt.bigdocs()`](docs/en/storage.md#mtbigdocs-large-documents-in-a-collection) | large documents in a collection | L3 | all |
| [`mt.frag()`](docs/en/storage.md#mtfrag-reusable-disk-space) | reusable disk space | L3 | all |
| [`mt.idx()`](docs/en/storage.md#mtidx-indexes) | indexes | L2 | all |
| [`mt.unusedIdx()`](docs/en/storage.md#mtunusedidx-unused-indexes) | unused indexes | L3 | all |
| [`mt.dupIdx()`](docs/en/storage.md#mtdupidx-redundant-indexes) | redundant indexes | L3 | all |
| [`mt.builds()`](docs/en/storage.md#mtbuilds-index-builds-in-progress) | index builds in progress | L2 | all |
| [`mt.ttl()`](docs/en/storage.md#mtttl-ttl-indexes) | TTL indexes | L3 | all |
| [`mt.engine()`](docs/en/storage.md#mtengine-storage-engine-status) | storage engine status | L1 | mongod |
| [`mt.mem()`](docs/en/storage.md#mtmem-where-memory-goes) | where memory goes | L1 | all\* |
| [`mt.cache()`](docs/en/storage.md#mtcache-what-is-in-the-cache) | what is in the cache | L3 | mongod |

**[Instance, connections and users](docs/en/server.md)**

| Command | What it shows | Cost | Runs on |
|---|---|---|---|
| [`mt.status()`](docs/en/server.md#mtstatus-key-metrics) | key metrics | L1 | all\* |
| [`mt.host()`](docs/en/server.md#mthost-machine-and-process-information) | machine and process information | L1 | all\* |
| [`mt.vars()`](docs/en/server.md#mtvars-runtime-parameters) | runtime parameters | L1 | all\* |
| [`mt.conns()`](docs/en/server.md#mtconns-where-connections-come-from) | where connections come from | L2 (all L3) | all\* |
| [`mt.pool()`](docs/en/server.md#mtpool-outgoing-connection-pools) | outgoing connection pools | L1 | all\* |
| [`mt.users()`](docs/en/server.md#mtusers-users-and-custom-roles) | users and custom roles | L2 | all |
| [`mt.log()`](docs/en/server.md#mtlog-recent-log-lines) | recent log lines | L2 | all\* |

## Production safeguards

MongoTab is meant for production servers in trouble, so the commands themselves have to be safe:

- **Read-only**: they never change settings; `mt.slow()` does not turn the profiler on either. `mt.explain()` / `mt.explainLog()` only fetch the plan unless you pass `{analyze: true}`, which runs the query once; pipelines with `$out` / `$merge` are not explained. CI turns on command logging on every version and checks from the server log that every command sent is read-only.
- **Cost levels**: L0 client only, L1 light server-level status, L2 bounded diagnostic reads, L3 per-collection walks, oplog history and document sampling (with limits), L4 possibly wide scans. See [Cost levels](docs/en/commands.md#cost-levels-cost).
- **Pressure guard**: before an L3 / L4 path runs, `serverStatus` is checked for cache, dirty cache, read/write tickets, lock queue and connections. On a CRIT, or when the pressure cannot be seen, commands that can degrade do, the rest do not run, and the header says so; `{ignorePressure: true}` runs them anyway. See [Pressure guard](docs/en/commands.md#pressure-guard).
- **Bounded**: commands that need a read ticket and `$currentOp` carry `maxTimeMS` (10 seconds by default); per-collection commands stop at 1000 collections or 30 seconds by default, and when open files get close to 80% of the limit.
- **Writes do not queue**: before 4.4 the `profile` command takes a database lock, so it is only read when no operation holds a write lock on that database.
- **Safe output**: control characters in the data (ESC..., in field names too) are shown as escapes and never reach the terminal; database and collection names in the shown command are proper JS literals; in CSV, strings a spreadsheet could take as a formula get a leading `'` (see [CSV export](docs/en/usage.md#csv-export-mtcsv)).
- **Privileges**: monitoring privileges such as the `clusterMonitor` role; without them a command prints a one-line explanation instead of throwing.

## Compatibility

Every PR and every push to main is tested against real databases (single-node replica sets) in GitHub Actions, plus dedicated tests for sharded clusters, authentication, initial sync and more; see [Compatibility tests](docs/en/testing.md).

| MongoDB | Shells tested in CI |
|---|---|
| 3.6, 4.2 | legacy `mongo` |
| 4.0 | mongosh 1.8.0, 1.10.6; legacy `mongo` (mongosh 2.x cannot connect to 4.0; see [MongoDB 4.0](docs/en/install.md#mongodb-40)) |
| 4.4, 5.0 | mongosh 1.8.0, 2.x; legacy `mongo` |
| 6.0, 7.0, 8.0 | mongosh 1.8.0, 2.x |

The legacy `mongo` shell differs in a few points (time zone names, colour, terminal width); see [Legacy mongo shell](docs/en/install.md#legacy-mongo-shell). Works on Linux, macOS and Windows; on Windows, Windows Terminal is recommended.

## Documentation

| | |
|---|---|
| [Installation and loading](docs/en/install.md) | download, verify, load, remote connections, legacy mongo shell, MongoDB 4.0 |
| [Usage](docs/en/usage.md) | `t()` / `g()`, columns, row limit, time zones, CSV, all options, `mt.config()`, display conventions, environment variables |
| [For DBAs](docs/en/commands.md) | `mt.cmds()`, what every command shares, cost levels, pressure guard |
| [Server activity](docs/en/activity.md) | `mt.check()`, operations, cursors, locks, waits, write conflicts, hot spots, transactions |
| [Slow queries and plans](docs/en/queries.md) | slow queries, profiler, digest, explain, plan cache |
| [Replication and sharding](docs/en/replication.md) | replica set status and config, elections, read/write concern, flow control, initial sync, oplog, shards, balancer |
| [Storage, indexes and memory](docs/en/storage.md) | database and collection sizes, field structure, reusable space, indexes, TTL, storage engine, memory, cache |
| [Instance, connections and users](docs/en/server.md) | key metrics, host info, runtime parameters, connection sources, connection pools, users, log |
| [Compatibility tests](docs/en/testing.md) | CI matrix, read-only audit, running the tests locally |

In the shell: `mt.help()` for usage and options, `mt.cmds()` for every command, `mt.help('name')` for one command in detail.

## License

[MIT](LICENSE) © 2026 Sherry Yin
