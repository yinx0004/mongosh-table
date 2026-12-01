# MongoTab

[![release](https://img.shields.io/github/v/release/yinx0004/mongosh-table)](https://github.com/yinx0004/mongosh-table/releases/latest)
[![license](https://img.shields.io/github/license/yinx0004/mongosh-table)](LICENSE)
[![compat](https://github.com/yinx0004/mongosh-table/actions/workflows/compat.yml/badge.svg)](https://github.com/yinx0004/mongosh-table/actions/workflows/compat.yml)
[![shell](https://img.shields.io/badge/shell-mongosh%201.x%20%7C%202.x%20%7C%20legacy%20mongo-47A248?logo=mongodb&logoColor=white)](#legacy-mongo-shell)
[![MongoDB](https://img.shields.io/badge/MongoDB-3.6%20%7C%204.0%20%7C%204.2%20%7C%204.4%20%7C%205.0%20%7C%206.0%20%7C%207.0%20%7C%208.0-47A248?logo=mongodb&logoColor=white)](https://github.com/yinx0004/mongosh-table/actions/workflows/compat.yml)
[![platform](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey)](#compatibility)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](mongotab.js)

[中文](README.md) | **English**

**Read-only diagnostics for MongoDB, right in your shell.**

MongoTab renders query results in mongosh as MySQL-style tables or `\G`-style vertical records, without changing how you write MongoDB commands. A single JS file with no dependencies.
The legacy `mongo` shell that ships with MongoDB 5.0 and earlier works too (since v0.2.0); see [Legacy mongo shell](#legacy-mongo-shell).

**Non-intrusive**: it only adds three globals, `t`, `g` and `mt` (any name already taken is skipped; use `mongotab.xxx` instead).
It does not touch mongosh objects, prototypes, `.mongoshrc` or any config, and it is gone when the session ends.

## Download

It is a single file, `mongotab.js`. Put it anywhere on **the machine where you run mongosh** (your computer or a jump host). When you connect to a remote MongoDB, nothing goes on the server; see [Connecting to a remote MongoDB](#connecting-to-a-remote-mongodb). With the legacy `mongo` shell, likewise put it where `mongo` runs.

Linux / macOS:

```bash
curl -fLO https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js
```

```bash
# without curl
wget https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js
```

Windows (PowerShell):

```powershell
Invoke-WebRequest -Uri https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js -OutFile mongotab.js
```

In PowerShell, `curl` is an alias for `Invoke-WebRequest` and does not accept `-fLO`; to use curl, type `curl.exe -fLO ...`.

```bash
# or clone the whole repository (development version on main)
git clone https://github.com/yinx0004/mongosh-table.git
```

If you run mongosh on a jump host that has no internet access, download it on your own machine first and copy it to the jump host:

```bash
scp mongotab.js user@jumphost:~/
```

These links fetch the latest release; older versions are on the [Releases](https://github.com/yinx0004/mongosh-table/releases) page. For the development version on `main`, use `https://raw.githubusercontent.com/yinx0004/mongosh-table/main/mongotab.js` instead.

In production, prefer a fixed version, which is easier to verify and to roll back: replace `latest/download` in the link with a version such as `download/v0.6.0`. Each release page lists the SHA-256 of `mongotab.js`; check the download with `shasum -a 256 mongotab.js` (or `sha256sum` on Linux, `Get-FileHash mongotab.js` in PowerShell).

## Loading

```js
// after connecting
load('/path/to/mongotab.js')
```

`load()` does not expand `~`, so use a full path such as `load('/home/dba/mongotab.js')`; a relative path is resolved from the directory you started mongosh in.
On Windows, forward slashes are easiest: `load('C:/Users/dba/mongotab.js')`; backslashes must be doubled: `load('C:\\Users\\dba\\mongotab.js')`.

```bash
# load it when connecting
mongosh "mongodb://user@host:27017/admin" /path/to/mongotab.js --shell
```

```bash
# optional: a function in your own ~/.bashrc (this changes bash, not mongosh); then msh "mongodb://..." loads it for you
msh() { mongosh "$@" /path/to/mongotab.js --shell; }
```

```powershell
# Windows: add this to your PowerShell $PROFILE
function msh { mongosh @args C:/tools/mongotab.js --shell }
```

The connection string must come before the `.js` file; after it, mongosh does not treat it as a connection string and connects to localhost instead.

On Windows, Windows Terminal is recommended; if CJK columns do not line up, try it first.

### Connecting to a remote MongoDB

`load()` reads the file on the machine where mongosh runs, and `t` / `g` / `mt` live only in that mongosh session: queries go to the remote server as usual, and the results are laid out as tables locally. So nothing goes on the MongoDB server, and it needs no extra privileges or configuration.

| Where mongosh runs | Where mongotab.js goes |
|---|---|
| Your computer, connecting directly or through an SSH tunnel | Your computer |
| A jump host you SSH into first | The jump host |
| The database server itself | The database server |

```bash
# from your computer to a remote server
mongosh "mongodb://user@db.example.com:27017/admin" ~/mongotab.js --shell
```

A `~` in command-line arguments is expanded by your shell, so this works; a `~` inside `load()` is not.

## Usage

Quick reference first; the sections below have the details.

```js
t(db.orders.find({status: 'PAID'}))          // table; switches to vertical when too wide
g(db.orders.findOne())                       // vertical, like \G
t(db.orders.find(), 'orderNo,customer,amount')   // pick columns; customer = all of customer.*
t(db.orders.find(), {exclude: 'items,raw.*'})    // exclude columns
t(db.orders.find(), {limit: 200})                // 50 rows by default
t(db.orders.find(), {tz: '+08:00'})              // show times in UTC+8 for this call
mt.csv(db.orders.find(), 'orderNo,amount')      // print CSV to paste into Excel
mt.config({tz: 'Asia/Shanghai', maxCol: 60})    // change defaults for this session
mt.ps() / mt.slow() / mt.colls() ...            // DBA commands, see the next section
mt.help()                                       // help: usage, options (with current values), session settings; t() / g() with no arguments too
mt.cmds()                                       // every DBA command, by category
mt.check()                                      // health check: common problems in one table
mt.help('ps')                                   // detailed usage, options and output columns of one command
```

All examples below come from a 3-node replica set (`db1` / `db2` / `db3`) with 20,000 orders in `shop.orders`; the output is real.

### Tables and vertical output: t() / g()

```js
t(x)                 // table
t(x, 'a,b,c')        // a string as the second argument picks columns
t(x, {limit: 200})   // an object as the second argument sets options, see "All options"
g(x)                 // vertical; same arguments as t()
```

`x` can be:

| Input | Examples | Shown as |
|---|---|---|
| A cursor | `find()`, `aggregate()`, with or without `.sort()` / `.limit()` | One row per document, at most `limit` rows (50 by default) |
| An array | `toArray()`, `getIndexes()`, `currentOp().inprog`, `rs.status().members` | One row per element |
| A single document | `findOne()`, `rs.status()`, `serverStatus()`, `db.stats()` | Vertical `field: value`; arrays of documents inside become sub-tables |
| Anything else | a number, a string | Printed as is |

- **Table or vertical**: `t()` builds a table and switches to vertical output when it is wider than the terminal; `{table: true}` always keeps the table (the terminal wraps long lines). `g()` is always vertical, the same as `t(x, {vertical: true})`.
- **Nested documents** become `a.b` columns such as `customer.name`; `{depth: 1}` expands one level only and puts anything deeper in a single cell, like `{city: Shanghai, zip: 200000}`.
- **Plain arrays** show as `[a, b]` and arrays of documents as `[{...}, {...}]`; inside a single document, an array of documents (such as `members` in `rs.status()`) becomes its own sub-table.
- **Column order** follows the order in which fields first appear; a document without a field shows `(missing)`, see [Display conventions](#display-conventions).
- Numbers are right-aligned; CJK characters count as two columns; cells longer than `maxCol` (40 by default) are cut to `...` in tables, never in vertical output.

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

```
> g(db.orders.findOne({orderNo: 'SO20240101001'}))
          _id: 6b02a27307cd0862525ce7b2
      orderNo: SO20240101001
       status: PAID
       amount: 1.5
customer.name: Alice
 customer.vip: false
    createdAt: 2024-01-01 08:31:00
       coupon: 
       remark: NULL

── items (1) ──
*************************** 1. row ***************************
sku: A1
  n: 2
1 row in set
```

```
> t(db.orders.aggregate([{$group: {_id: '$status', n: {$sum: 1}, total: {$sum: '$amount'}}}, {$sort: {_id: 1}}]))
+------+-------+-----------+
| _id  | n     | total     |
+------+-------+-----------+
| NEW  |  6667 | 1666666.5 |
| PAID | 13333 | 3333333.5 |
+------+-------+-----------+
2 rows in set
```

### Picking and excluding columns

```js
t(x, 'orderNo,customer,amount')            // a comma-separated string
t(x, ['orderNo', 'customer', 'amount'])    // or an array
t(x, {cols: 'orderNo,amount', limit: 10})  // use cols together with other options
t(x, {exclude: '_id,items,raw.*'})         // exclude columns
```

- Columns appear in the order you list them.
- `customer` means `customer` plus all of `customer.*`.
- Wildcards: `*` matches any characters and `?` matches one, e.g. `'*.name'`, `'customer.*'`, `'item?'`.
- `cols` and `exclude` work together: pick first, then exclude.
- For a single document, columns can reach into sub-tables: `'members.name'` shows only the `name` column of `members`; if nothing about `members` is listed, that sub-table is left out.

```
> t(db.orders.find().sort({_id: 1}).limit(2), {exclude: '_id,items'})
+---------------+--------+--------+---------------+--------------+---------------------+-----------+-----------+-----------+
| orderNo       | status | amount | customer.name | customer.vip | createdAt           | level     | coupon    | remark    |
+---------------+--------+--------+---------------+--------------+---------------------+-----------+-----------+-----------+
| SO20240101000 | NEW    |    0.5 | 张三          | true         | 2024-01-01 08:30:00 | gold      | (missing) | (missing) |
| SO20240101001 | PAID   |    1.5 | Alice         | false        | 2024-01-01 08:31:00 | (missing) |           | NULL      |
+---------------+--------+--------+---------------+--------------+---------------------+-----------+-----------+-----------+
2 rows in set
```

```
> t(rs.status(), 'set,myState,members.name,members.stateStr,members.health')
    set: rs0
myState: 1

── members (3) ──
+-----------+-----------+--------+
| name      | stateStr  | health |
+-----------+-----------+--------+
| db1:27017 | PRIMARY   |      1 |
| db2:27017 | SECONDARY |      1 |
| db3:27017 | SECONDARY |      1 |
+-----------+-----------+--------+
3 rows in set
```

### Row limit

- Cursors show at most 50 rows by default. When there are more, the footer tells you how to see them:

```
> t(db.orders.find().sort({_id: 1}), {cols: 'orderNo,status', limit: 3})
+---------------+--------+
| orderNo       | status |
+---------------+--------+
| SO20240101000 | NEW    |
| SO20240101001 | PAID   |
| SO20240101002 | PAID   |
+---------------+--------+
3 rows in set  (showing the first 3 rows, more available; use t(x, {limit: 200}) to see more)
```

- `{limit: 0}` means no limit; `mt.config({limit: 200})` changes the default for the session.
- Arrays are cut at `limit` too, and the footer says "showing the first M of N rows".
- To fetch less from the server, put `.limit(n)` on the cursor itself; that saves traffic compared with `{limit: n}`.

### Dates and time zones

Dates show in UTC as `2024-01-01 08:30:00`, with `.123` when there are milliseconds.

```js
t(x, {tz: '+08:00'})          // UTC+8 for this call
t(x, {tz: 'Asia/Shanghai'})   // an IANA name (not in the legacy mongo shell; use an offset there)
t(x, {tz: 'local'})           // the time zone of the machine running the shell
mt.config({tz: '+08:00'})     // default for this session
```

You can also set `MONGOTAB_TZ=+08:00` before starting the shell, see [Options](#options).

```
> t(db.orders.find().sort({_id: 1}).limit(2), {cols: 'orderNo,createdAt', tz: '+08:00'})
+---------------+---------------------+
| orderNo       | createdAt           |
+---------------+---------------------+
| SO20240101000 | 2024-01-01 16:30:00 |
| SO20240101001 | 2024-01-01 16:31:00 |
+---------------+---------------------+
2 rows in set
```

### CSV export: mt.csv()

```js
mt.csv(db.orders.find({status: 'PAID'}), 'orderNo,customer.name,amount')
```

- Same arguments as `t()`: columns, `exclude`, `limit` and `tz` all work. Cursors stop at `limit` rows; arrays are printed in full.
- Values with commas, quotes or line breaks are quoted by CSV rules; there are no colors or footer, so you can paste the output straight into Excel.
- `NULL`, empty strings and `(missing)` follow the same conventions as tables.

```
> mt.csv(db.orders.find().sort({_id: 1}).limit(3), 'orderNo,customer.name,amount,remark')
orderNo,customer.name,amount,remark
SO20240101000,张三,0.5,(missing)
SO20240101001,Alice,1.5,NULL
SO20240101002,Bob,2.5,(missing)
```

### All options

Every option can be passed to a single call (`t(x, {maxCol: 80})`) or set as the session default with `mt.config()`.

| Option | Default | Meaning |
|---|---|---|
| `cols` | all | Only these columns, see "Picking and excluding columns" |
| `exclude` | none | Leave these columns out |
| `limit` | `50` | Max rows for cursors and arrays; `0` = no limit |
| `table` | `false` | Always a table, never switch to vertical |
| `vertical` | `false` | Always vertical; `g()` is `vertical: true` |
| `tz` | `'UTC'` | Time zone: `'UTC'`, `'local'`, `'+08:00'`, `'Asia/Shanghai'` |
| `maxCol` | `40` | Max width of a table cell; longer values are cut to `...`; `0` = never cut |
| `width` | auto | Terminal width; wider tables switch to vertical. 160 when it cannot be detected |
| `depth` | all | How many levels of nested documents to expand |
| `color` | auto | `true` / `false`: bold headers, dimmed `(missing)` and so on; off when not a terminal |
| `nullText` | `'NULL'` | What a null value shows as |
| `missingText` | follows `lang` | What a missing field shows as: `(missing)` / `(无字段)` by default |
| `lang` | auto | `'en'` / `'zh'`: language of messages and help |
| `showCmd` | `true` | DBA commands print the native command first |
| `maxTimeMS` | `10000` | time limit in ms for each command that needs a read ticket (listing databases, collections and indexes, oplog reads, per-collection stats, sampling...) and for `$currentOp`; `0` = none; see "Production safeguards" in the next section |
| `maxColls` | `1000` | how many collections the per-collection commands (`mt.cache()`, `mt.unusedIdx()`...) look at; `0` = all |
| `budgetMs` | `30000` | how long the per-collection commands may take, in ms; `0` = no limit; also covers reading `$currentOp` results in `mt.conns()` (a soft budget, checked between batches) |
| `enumLimit` | `10000` | at this many current connections `mt.conns()` does not enumerate them; `{all: true}` does anyway; a positive integer |
| `checkThresholds` | `null` | `mt.check()` thresholds, e.g. `{lag: [30, 300]}`, merged by key; see [mt.check()](#mtcheck-health-check) |

DBA commands have their own options too (`secs`, `ns`, `sort`, `interval`...); see each command in the next section.

### Session defaults: mt.config()

```js
mt.config()                                  // show the current settings
mt.config({tz: '+08:00', limit: 100})        // change them for this session
```

```
> mt.config()
{"limit":50,"maxCol":40,"tz":"UTC","nullText":"NULL","missingText":null,"color":null,"width":200,"depth":null,"showCmd":true,"maxTimeMS":10000,"maxColls":1000,"budgetMs":30000,"enumLimit":10000,"checkThresholds":null,"lang":"en"}
```

- Settings last for the current shell session only; running `load()` again also resets them.
- To make them stick, use the `MONGOTAB_TZ` and `MONGOTAB_LANG` environment variables, see [Options](#options).
- If the names `t`, `g` or `mt` are already taken by another script, MongoTab leaves them alone and says so when it loads; use `mongotab.table()`, `mongotab.vertical()`, `mongotab.ps()` and so on instead, which work the same way.

## For DBAs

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
- **Are read-only**: they never change settings; `mt.slow()` does not turn the profiler on either. `mt.explain()` / `mt.explainLog()` only fetch the plan unless you pass `{analyze: true}`, which runs the query once. CI checks this on every version: with command logging on, it runs every `mt` command once and checks from the server log that every command they sent is on a list of read-only commands (no writes, no aggregation with `$out` / `$merge`, `profile` only with `-1` to look); see Compatibility below.
- **Production safeguards**:
  - Commands that need a read ticket carry `maxTimeMS` (10 seconds by default, `0` = none): listing databases, collections and indexes, reading the oplog and `system.profile`, per-collection `$collStats` / `$indexStats`, `mt.desc()` sampling, looking up users and roles, and so on; `$currentOp` carries it too. When read tickets run out (heavy load, or an operation holding them), these commands would wait forever without `maxTimeMS`; with it they report "xxx did not return within 10000 ms (maxTimeMS)" on time. `mt.check()` and the per-collection commands stop after the first timeout instead of waiting on each one in turn.
  - Not making writes queue: before 4.4 the `profile` command takes a database lock and makes writes to that database queue while a transaction is open or a long write runs. `mt.check()` does not read the profiler before 4.4; `mt.profile()` / `mt.slow()` first look at `$currentOp` for operations holding write locks, skip that database if there are any, and otherwise read it waiting at most 1 second.
  - What still works with read tickets exhausted: `$currentOp`, `serverStatus`, `replSetGetStatus`, `top`, `lockInfo`, `getLog` and `getParameter` need no ticket (tested on 4.4 to 8.0), so `mt.ps()`, `mt.locks()`, `mt.conns()`, `mt.status()`, `mt.engine()` and `mt.repl()` still answer and show who is holding the tickets.
  - The per-collection commands (`mt.colls()`, `mt.frag()`, `mt.cache()`, `mt.ttl()`, `mt.unusedIdx()`, `mt.dupIdx()`, `mt.latency()`, `mt.check()`) look at no more than 1000 collections or 30 seconds by default (`maxColls`, `budgetMs`; change them with `mt.config()` or per call, `0` = no limit), and say "only the first N/M collections" under the table when they stop early.
  - They also stop when open files plus connections get close to 80% of the limit (`maxOpenFiles`), which cannot be turned off. How often they look depends on how much room is left below 80%: a collection opens at most 65 files (itself and up to 64 indexes), and they stop once less than 65 is left, so MongoTab itself does not push it past 80% (other connections and operations opening files at the same time still can), and with plenty of room they rarely look. When the limit or the open file count is not available (not Linux, or a mongos), a note under the table says the guard is off. The reason: `$collStats` makes WiredTiger open collection and index files that are normally closed. Measured with 3000 collections, `mt.cache()` took mongod from 48 to 9051 open files; with many more collections that can exceed the limit (Too many open files).
  - Commands that list running operations (`mt.ps()`, `mt.conns()`, `mt.locks()`, `mt.txns()`, `mt.builds()`...) use the `$currentOp` aggregation, which returns batches: the `currentOp` command puts everything in one document and fails past 16 MB when there are many connections or sessions. `mt.ps()` filters, sorts and limits on the server, so even in a connection storm only the rows it shows come back (20 by default).
  - `mt.conns()` has to enumerate every connection (`$currentOp` with idle connections). At `enumLimit` current connections (10000 by default), or under pressure (the same five items and CRIT thresholds as the pressure guard, on the default path too), it shows the header only and does not enumerate. `{all: true}` skips only the connection threshold, `{ignorePressure: true}` only the pressure guard. Reading the results stops at `budgetMs` and closes the cursor.
  - `mt.desc()` does not run a `$sample` that would scan a whole view or time series collection; see [mt.desc()](#mtdesc-field-structure-of-a-collection).
- **Commands that sample twice** (`mt.status()`, `mt.engine()`, `mt.qstats()`, `mt.cmdstats()`, `mt.top()`, `mt.hot()`, `mt.latency()`, `mt.flow()`): when the two samples came from different nodes (the shell reconnected to a new primary after a failover) or mongod restarted in between (`uptime` is less than the first one plus the time in between), the counters cannot be subtracted, so the cumulative values since startup from the second sample are shown instead, with the reason at the top; no negative or absurd rates. When a collection's counters went down (dropped and recreated), it is left out and named under the table. The legacy mongo shell does not reconnect after a mongod restart, so there it fails with a network error.
- **Tell logical from disk sizes**: columns with `logical` in the name are the uncompressed data size (BSON), `disk` is what it actually takes on disk (compressed by WiredTiger), and `cached` is what it takes in the in-memory cache (uncompressed). The three can differ several times over for the same data.
- **Need monitoring privileges**, such as the `clusterMonitor` role. Without them, or when `mt.repl()` / `mt.oplog()` runs on a standalone server, or `mt.slow()` / `mt.top()` / `mt.locks()` / `mt.cache()` on a mongos, they print a one-line explanation instead of throwing.
- **Work in both the legacy mongo shell and mongosh**, tested in CI on a replica set for every version. Through a mongos, CI tests `mt.shards()`, `mt.balancer()` and `mt.pool()` (including a shard that cannot be reached), plus `mt.status()`, `mt.vars()`, `mt.mem()`, `mt.cursors()`, `mt.cmdstats()` and `mt.hot()` (they work) and `mt.check()`, `mt.engine()`, `mt.qstats()`, `mt.profile()`, `mt.rsconf()`, `mt.elections()` (they print a one-line explanation); the other commands are not tested through a mongos yet.

### Cost levels: cost

The `cost` column of `mt.cmds()` and the Cost part of `mt.help('name')` show how much each command asks of the server. The levels are static, set from what the command actually runs, not from the server's state at the time; nor do they depend only on whether a read ticket is used, since `$currentOp` and `serverStatus` also take CPU and serialization on a large server.

| Level | Meaning | Examples |
|---|---|---|
| L0 | client-side only, no database access | `mt.logQuery()`; `t()` / `g()` / `mt.csv()` on data already fetched (given a cursor, the cost is that query's own) |
| L1 | light server-level status commands | `mt.status()`, `mt.engine()`, `mt.top()`, `mt.vars()`, `mt.rsconf()` |
| L2 | bounded diagnostic reads: `$currentOp`, the profiler, the in-memory log, a little metadata and a few documents | `mt.ps()`, `mt.waits()`, `mt.slow()`, `mt.digest()`, `mt.repl()`, `mt.explain()` (plan only) |
| L3 | heavier, with limits: walking collections, oplog history, document sampling | `mt.check()`, `mt.colls()`, `mt.desc()`, `mt.bigdocs()`, `mt.hot({history: true})` |
| L4 | may scan widely | `mt.explain({analyze: true})` (runs the query), `mt.elections({history: true, hours: 0})` (scans the whole oplog) |

Levels that change with an option are given in parentheses, such as `L2 (history L3)` or `L3 (quick L1)`.

### Pressure guard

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

### mt.check(): health check

Collects common problems into one table: each check gets OK / WARN / CRIT / UNKNOWN / INFO / SKIP, the value measured, and advice or the command to look closer; checks are grouped by domain (concurrency, connections, transactions, storage, replication, config, collections), and under the table come each domain's status and the commands to look at next. Run it first when you take over an unfamiliar instance or start troubleshooting.

```js
mt.check()                  // every check
mt.check({issues: true})    // only WARN / CRIT / UNKNOWN
mt.check({domain: 'replication'})   // only some domains, comma-separated: 'concurrency,storage'; without collections, no per-collection checks
mt.check({group: false})    // the old flat table (no grouping)
mt.check({quick: true})     // skip per-collection checks (indexes, TTL, reusable disk space)
mt.check({ignorePressure: true})   // run the per-collection checks even when the server is under pressure (skipped by default; the old name deep works too)
mt.check({maxColls: 5000, budgetMs: 120000})   // per-collection checks stop after 5000 collections or 2 minutes; 0 = no limit
mt.check({thresholds: {lag: [30, 300], oplog: [48, 6]}})   // other thresholds for this run
mt.config({checkThresholds: {longOps: [600, 3600]}})      // change the session's default thresholds
```

| Check | Based on | WARN | CRIT | Threshold key |
|---|---|---|---|---|
| Startup warnings | `getLog: 'startupWarnings'` | any | | |
| Writes locked (fsyncLock) | `currentOp` | | locked | |
| FCV | `featureCompatibilityVersion` vs the binary | below the binary version (not raised after an upgrade) | | |
| Replica set members | `rs.status()` | | a member not PRIMARY / SECONDARY / ARBITER, or health != 1 | |
| Replication lag | largest lagSecs; delayed members count only the lag beyond their configured delay | >= 10 s | >= 60 s | `lag` |
| Oplog window | oldest to newest entry; when the oplog is not full, the estimate of how much a full oplog covers; INFO when it has run less than an hour to estimate | < 24 h | < 3 h | `oplog` (hours, lower is worse) |
| Cache used / cache dirty | WiredTiger cache. CRIT is MongoTab's own line, set to WiredTiger's default `eviction_trigger` 95% and `eviction_dirty_trigger` 20%; the configured values are not read, see `thresholds` in `mt.engine()` | >= 90% / >= 10% | >= 95% / >= 20% | `cacheUsed` / `cacheDirty` |
| Read/write tickets | in use / total (from 7.0 the total adjusts itself; the current total is used) | >= 80% | >= 95% | `tickets` |
| Lock queue | `globalLock.currentQueue` readers + writers | >= 5 | >= 50 | `queue` |
| Connections | current / (current + available) | >= 80% | >= 95% | `conns` |
| Disk space (data directory) | fsUsedSize / fsTotalSize from `dbStats`: the file system holding the data directory; logs or a journal on another disk are not included | >= 80% | >= 90% | `disk` |
| Long-running operations | client operations | over 60 s | over 600 s | `longOps` (seconds) |
| Lock waits / long transactions | `waitingForLock` / open 30+ s | any | | long transactions: `txns` (seconds) |
| TTL thread / profiler | `ttlMonitorEnabled` / a database at level 2 | stopped / any | | |
| Index builds | `currentOp` | INFO | | |
| TTL overdue | as in `mt.ttl({detail: true})` | overdue by over 1 hour | | `ttlOverdue` (seconds) |
| Redundant indexes | as in `mt.dupIdx()` | any | | |
| Unused indexes | as in `mt.unusedIdx()`, not unique / ttl / shard key, nor indexes counted for under 7 days | any (only INFO before 7 days of uptime) | | |
| Reusable disk space | as in `mt.frag()`, all user databases | over 30% and over 1 GB | | `frag` (%), `fragMinGB` |

| Domain (`domain`) | Checks | Next when it has problems |
|---|---|---|
| `concurrency` | writes locked, read/write tickets, lock queue, long-running operations, operations waiting for locks, index builds | `mt.ps()`, `mt.locks()`, `mt.waits()`, `mt.builds()` |
| `connections` | connections | `mt.conns()` |
| `transactions` | long transactions | `mt.txns()` |
| `storage` | cache used, dirty cache, disk space | `mt.engine()`, `mt.cache()`, `mt.dbs()`, `mt.colls()` |
| `replication` | replica set members, replication lag, oplog window | `mt.repl()`, `mt.rsconf()`, `mt.flow()`, `mt.oplog()` |
| `config` | startup warnings, FCV, TTL thread, profiler | `mt.log({startup: true})`, `mt.host()`, `mt.ttl()`, `mt.profile()` |
| `collections` | TTL overdue, redundant indexes, unused indexes, reusable disk space | `mt.ttl({detail: true})`, `mt.dupIdx()`, `mt.unusedIdx()`, `mt.frag()` |

A MongoDB 7.0 instance with problems: fsyncLock left on (writes queue behind it), the TTL thread stopped (`sessions` over 5 hours overdue), and a redundant index.

```
> mt.check()
-- serverStatus, currentOp, replSetGetStatus, getLog, getParameter; per collection (maxColls 1000, budgetMs 30000): getIndexes, $collStats, $indexStats
   host: db1
version: 7.0.48
   role: PRIMARY (rs0)
 uptime: 28s
+--------------+-----------------------------+--------+------------------------------------------------------------------+-----------------------------------------------------------------+
| domain       | check                       | status | value                                                            | advice                                                          |
+--------------+-----------------------------+--------+------------------------------------------------------------------+-----------------------------------------------------------------+
| concurrency  | Writes locked (fsyncLock)   | CRIT   | locked                                                           | unless a backup or someone meant it: db.fsyncUnlock()           |
|              | Read/write tickets          | OK     | read 1/10, write 4/10                                            | mt.ps()                                                         |
|              | Lock queue                  | WARN   | readers 0, writers 6                                             | mt.locks()                                                      |
|              | Long-running operations     | OK     | none over 60 seconds                                             |                                                                 |
|              | Lock waits                  | WARN   | 3                                                                | mt.locks()                                                      |
|              | Index builds                | OK     | 0                                                                |                                                                 |
| connections  | Connections                 | OK     | 24 / 8192 (0.3%)                                                 | mt.conns()                                                      |
| transactions | Long transactions           | OK     | none open 30 seconds or more                                     |                                                                 |
| storage      | Cache used                  | OK     | 0.0% (834.2 KB / 7.3 GB)                                         | mt.cache()                                                      |
|              | Cache dirty                 | OK     | 0.0% (0 B)                                                       | mt.status()                                                     |
|              | Disk space (data directory) | OK     | 44.3% (33.9 GB / 76.5 GB)                                        | mt.dbs()                                                        |
| replication  | Replica set members         | OK     | 1 member, all healthy                                            | mt.repl()                                                       |
|              | Replication lag             | OK     | 0s                                                               | mt.repl()                                                       |
|              | Oplog window                | INFO   | 1s, not full yet (0.0% used), too early to estimate how much ... | mt.oplog()                                                      |
| config       | Startup warnings            | WARN   | 2 lines: Access control is not enabled for the database. Read... | mt.log({startup: true})                                         |
|              | FCV                         | OK     | FCV 7.0, binary 7.0                                              |                                                                 |
|              | TTL thread                  | WARN   | stopped                                                          | unless stopped on purpose: setParameter ttlMonitorEnabled: true |
|              | Profiler                    | OK     | no database at level 2                                           |                                                                 |
| collections  | TTL overdue                 | WARN   | 1 overdue by over 1 hour, worst 5h 35m                           | mt.ttl({detail: true})                                          |
|              | Redundant indexes           | WARN   | 1, 20.0 KB in total                                              | mt.dupIdx()                                                     |
|              | Unused indexes              | INFO   | up only 28s; check again after 7 days                            | mt.unusedIdx()                                                  |
|              | Reusable disk space         | OK     | 0 B / 200.0 KB (0.0%)                                            |                                                                 |
+--------------+-----------------------------+--------+------------------------------------------------------------------+-----------------------------------------------------------------+

── by domain ──
+--------------+--------+----------------------+----------------------------------+
| domain       | status | checks               | detail                           |
+--------------+--------+----------------------+----------------------------------+
| concurrency  | CRIT   | CRIT 1, WARN 2, OK 3 |                                  |
| connections  | OK     | OK 1                 |                                  |
| transactions | OK     | OK 1                 |                                  |
| storage      | OK     | OK 3                 |                                  |
| replication  | INFO   | INFO 1, OK 2         |                                  |
| config       | WARN   | WARN 2, OK 2         |                                  |
| collections  | WARN   | WARN 2, INFO 1, OK 1 | collection scan: 3/3 collections |
+--------------+--------+----------------------+----------------------------------+

── next steps (read-only diagnostics, never run automatically) ──
  1. concurrency (CRIT): mt.ps(), mt.locks(), mt.waits()
  2. config (WARN): mt.log({startup: true}), mt.ttl()
  3. collections (WARN): mt.ttl({detail: true}), mt.dupIdx()
CRIT 1, WARN 6, OK 13, INFO 2 (per-collection checks: 3/3 collections)
```

- A check that cannot run (e.g. no privilege) becomes UNKNOWN with the reason; the others still run.
- When part of a per-database / per-collection check (profiler, TTL overdue, redundant indexes, unused indexes, reusable space) fails: if it found nothing it is UNKNOWN rather than OK, with "40/42 collections checked, 2 failed" as the value and the first failing collection and error as the advice; if it found problems it is WARN as usual with that note added to the value. If the databases cannot be listed (`listDatabases` fails) these checks are all UNKNOWN.
- SKIP only means not applicable: replica set checks on a standalone, the two cache checks when the storage engine is not WiredTiger. It must run on a mongod; on a mongos it prints a one-line explanation.
- `{issues: true}` shows WARN, CRIT and UNKNOWN.
- **A domain's status** is the worst in it (CRIT > WARN > UNKNOWN > INFO > OK > SKIP); when it has UNKNOWN or SKIP checks, `detail` adds how many and why, so WARN never hides UNKNOWN. The collections domain also gives how many collections the scan covered, apart from the number of checks.
- **Next steps** list only CRIT and WARN domains, CRIT first. The commands come from a fixed table per check (the last column above), all read-only diagnostics, L1 / L2 first; when the pressure guard fires, L3 commands say to wait until the pressure eases. Actions that change things (`db.fsyncUnlock()`, `setParameter` and so on) stay in the `advice` column with their preconditions and never become next steps. MongoTab never runs any of them.
- **Conclusion**: when nothing is wrong it says "no issues found"; with UNKNOWN checks, or SKIP because of quick mode or the pressure guard, it says the check is incomplete instead. SKIP for checks that do not apply (replication on a standalone) does not count as not checked.
- **`{domain}`**: shows only the chosen domains, and the counts on the last line cover only them (before `{issues: true}` filtering); without `collections` there is no per-collection scan, L2 like `quick`. With `collections` chosen, quick mode, the pressure guard, the open-file guard and `maxColls` / `budgetMs` still apply. A wrong name is reported before any request is sent.
- When grouped, the four checks skipped by quick mode or the pressure guard are shown as SKIP with the reason as the value; `{group: false}` gives the old flat table without the `domain` column, domain statuses or next steps.
- The `advice` column holds advice or read-only commands to look further. Anything that changes the server (fsyncUnlock, turning the TTL thread back on, the profiler level, growing the oplog, compact) comes with a condition first, e.g. an fsyncLock may belong to a running backup; MongoTab never runs them itself.
- The four per-collection checks (TTL overdue, redundant indexes, unused indexes, reusable space) share one pass: one `listCollections` per database, one `getIndexes` and one `$collStats` per collection, `$indexStats` only after 7 days of uptime, plus one query for the oldest document per TTL index.
- By default the pass stops after 1000 collections (`maxColls`) or 30 seconds (`budgetMs`), which `mt.config()` can change; it also stops when open files plus connections get close to 80% of the limit (that stop cannot be turned off). It goes through databases and collections in name order. Collections it did not reach are not treated as fine: if these checks found nothing they are UNKNOWN with "only the first 1000/15000 collections checked (maxColls 1000)"; if they found problems they are WARN with that note added. The last line says how many collections were checked.
- When cache used, cache dirty, read / write tickets, lock queue or connections is CRIT, the server is already struggling, so the per-collection checks are skipped by default and the last line says why; `{ignorePressure: true}` runs them anyway (see [Pressure guard](#pressure-guard)).
- Before 4.4 the profiler check is SKIP: the `profile` command takes a database lock and makes writes queue while a transaction is open or a long write runs (see [mt.profile()](#mtprofile-profiler-settings)), and `mt.check()` has to be safe to run during an incident, so it is not read; look with `mt.profile()` instead.
- Reading the oplog, listing databases, profile and the per-collection checks need a read ticket and carry `maxTimeMS`. Once one times out, the rest would most likely wait too, so they are not run one by one: they are marked UNKNOWN right away, with "not checked: find local.oplog.rs already exceeded maxTimeMS (10000 ms)". With read tickets exhausted, `mt.check()` finishes in about one `maxTimeMS`, and the checks that need no ticket (members, lag, cache, tickets, connections, long operations...) still report.
- With many collections, start with `{quick: true}` and then look at one database at a time with `mt.dupIdx('db')`, `mt.unusedIdx('db')`, `mt.ttl('db')`, `mt.frag('db')`.
- The thresholds in the table are defaults, common rules of thumb that do not fit every workload (long operations on an analytics database, lag on a replica in another data center); a WARN is not necessarily a problem, so look closer with the suggested command.
- Thresholds can be changed: `mt.check({thresholds: {...}})` for one run; `mt.config({checkThresholds: {...}})` for the session, until the next `load()`. Keys are in the "Threshold key" column; keys with a CRIT level take `[WARN, CRIT]`, WARN-only keys take one number. For `oplog` lower is worse, so WARN must be >= CRIT; for the others WARN cannot exceed CRIT; percentages cannot exceed 100. `mt.help('check')` lists every key, its default and any value changed in this session.
- `mt.config({checkThresholds: ...})` merges by key: setting it again changes only the keys given, a key set to `null` goes back to its default, and `checkThresholds: null` resets all. Changed thresholds are listed just before the last line of the output, e.g. `Changed thresholds: lag 30 / 300 s, oplog 48 / 6 h`.
- Bad values (unknown key, wrong count, wrong order, not a number) print one line of explanation and no check runs.

### mt.ps(): running operations

Like `SHOW PROCESSLIST`. It runs the `$currentOp` aggregation, which returns batches, so the 16 MB limit does not apply however many connections there are. Filtering (active, `secs`, `ns`), sorting and the row limit run on the server: at most `limit` rows (20 by default, not `mt.config()`'s `limit`), plus one to tell whether there are more, which is noted under the table (without a total); `{limit: 0}` fetches everything. Sorting on columns other than `secs`, `opid` and `ns` fetches everything and sorts in the shell. `$currentOp` needs no read or write ticket, so `mt.ps()` still works when tickets run out.

| Option | Meaning |
|---|---|
| `secs` | Only operations running for at least this many seconds, e.g. `{secs: 5}` |
| `ns` | Only one database or collection: `'shop'` matches every collection in `shop`, `'shop.orders'` only that one |
| `all` | `true` works like `currentOp`'s `$all: true`, including idle connections and internal threads |
| `sort` | `'desc'` (default, longest running first), `'asc'` (shortest first), `'opid'`, or a sort document on the column names such as `{ns: 1, secs: -1}`; ties fall back to longest running first |

| Column | Meaning |
|---|---|
| `opid` | Operation ID, the one `db.killOp(opid)` takes |
| `secs` | Seconds it has been running |
| `op` | `query`, `getmore`, `insert`, `update`, `remove`, `command`; `idle` for idle connections |
| `ns` | database.collection |
| `client` | Client IP:port |
| `app` | The client's appName, e.g. `mongosh 2.14.2`, `OplogFetcher` |
| `lock` | `WAIT` while waiting for a lock |
| `plan` | Plan summary; `COLLSCAN` is a full collection scan |
| `command` | The command, without driver fields such as `lsid` and `$clusterTime` |

Hidden by default: idle connections, internal threads with no client, drivers' awaitable `hello` polls, and `$currentOp` itself (this `mt.ps()` and other monitoring tools).

```
> mt.ps()
-- db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}, {$sort: {secs_running: -1}}, {$limit: 21}]), without $currentOp itself, internal threads and driver heartbeat long-polls
+------+------+---------+----------------+---------------------+----------------+------+-------------------------------------+------------------------------------------+
| opid | secs | op      | ns             | client              | app            | lock | plan                                | command                                  |
+------+------+---------+----------------+---------------------+----------------+------+-------------------------------------+------------------------------------------+
| 1867 |    9 | query   | shop.orders    | 192.168.117.5:55214 | mongosh 2.14.2 |      | IXSCAN { status: 1, createdAt: -1 } | {find: orders, filter: {$where: sleep... |
| 2032 |    0 | getmore | local.oplog.rs | 192.168.117.3:38576 | OplogFetcher   |      | COLLSCAN                            | {getMore: 3734861326900604230, collec... |
| 2033 |    0 | getmore | local.oplog.rs | 192.168.117.4:59068 | OplogFetcher   |      | COLLSCAN                            | {getMore: 6599645867319134113, collec... |
+------+------+---------+----------------+---------------------+----------------+------+-------------------------------------+------------------------------------------+
3 rows in set
```

```
> mt.ps({all: true, cols: 'opid,secs,op,ns,client,app', limit: 5})
-- db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}, {$sort: {secs_running: -1}}, {$limit: 6}]), without $currentOp itself
+------+------+---------+-------------+---------------------+----------------+
| opid | secs | op      | ns          | client              | app            |
+------+------+---------+-------------+---------------------+----------------+
| 1867 |    9 | query   | shop.orders | 192.168.117.5:55214 | mongosh 2.14.2 |
| 1876 |    8 | command | admin.$cmd  | 192.168.117.5:55198 | mongosh 2.14.2 |
| 2037 |    0 | command | admin.$cmd  | 192.168.117.6:60902 | mongosh 2.14.2 |
|      |    0 | idle    |             | 192.168.117.3:38586 |                |
|      |    0 | idle    |             | 192.168.117.2:39932 |                |
+------+------+---------+-------------+---------------------+----------------+
5 rows in set
only the first 5 are listed and there are more: {limit: 0} lists them all, or narrow down with secs or ns
```

### mt.cursors(): open cursors

`mt.ps()` shows operations that are running; `mt.cursors()` shows cursors that are part way through, waiting for the client to fetch the next batch. If a program opens a cursor and neither reads it to the end nor closes it, the cursor stays on the server. Somewhat like the `Sleep` connections in MySQL's `SHOW PROCESSLIST`.

```js
mt.cursors()                // counts, and each idle cursor
mt.cursors({secs: 600})     // only cursors idle for 10 minutes or more
mt.cursors({ns: 'shop'})    // only one database; 'shop.orders' works too
mt.cursors({interval: 0})   // getMore as a total since startup, no waiting
```

| Field | Meaning |
|---|---|
| header | `open` cursors open now, `noTimeout` of those with noCursorTimeout, `pinned` being read now, `timedOut` closed for being idle since startup, `totalOpened` opened since startup (5.0+), `getMore/s` getMore operations per second (`opcounters.getmore`, sampled twice 1 s apart), `opened/s` cursors opened per second (5.0+), `cursorTimeout` and `sessionTimeout` (see below) |
| `cursorId` | cursor ID, needed to close it |
| `shard` | through a mongos, the shard the cursor is on |
| `idleSecs` / `ageSecs` | seconds idle, and seconds since it was opened |
| `docs` / `batches` | documents and batches returned so far |
| `flags` | `noTimeout`, `tailable`, `awaitData` |
| `command` | the command that opened the cursor: the find filter or the aggregate pipeline; the program's `comment` comes first if it set one; cursor settings such as `batchSize` are left out |

Below are cursors left part way through by a few programs on MongoDB 7.0: an export job that set noCursorTimeout and stopped after its first batch of 1000 documents, a report with `comment: 'daily-report'`, and two queries that only fetched their first batch. Another program keeps reading in batches (over 2000 getMores a second); the last row is the cursor it is part way through at that moment.

```
> mt.cursors()
-- db.serverStatus().metrics.cursor, opcounters.getmore; sampled twice 1 s apart, /s values are per second; getParameter cursorTimeoutMillis, localLogicalSessionTimeoutMinutes; aggregate([{$currentOp: {allUsers: true, idleCursors: true}}, {$match: {type: 'idleCursor'}}])
          open: 5
     noTimeout: 1
        pinned: 0
      timedOut: 0
   totalOpened: 27700
     getMore/s: 2125.2
      opened/s: 425.4
 cursorTimeout: 10m 0s
sessionTimeout: 30m 0s

── idle cursors ──
+---------------------+----------------+----------+---------+------+---------+-----------+-------------------------------------+--------------------------------------------------------------+
| cursorId            | ns             | idleSecs | ageSecs | docs | batches | flags     | plan                                | command                                                      |
+---------------------+----------------+----------+---------+------+---------+-----------+-------------------------------------+--------------------------------------------------------------+
| 1713474096017417020 | shop.orders    |      106 |     106 | 1000 |       1 | noTimeout | COLLSCAN                            | {find: orders, filter: {}, projection: {orderNo: 1, amoun... |
| 6810325218194392167 | shop.orders    |       86 |      86 |  500 |       1 |           | IXSCAN { status: 1, createdAt: -1 } | {comment: daily-report, aggregate: orders, pipeline: [{$m... |
| 6727397849901988215 | shop.orders    |       66 |      66 |  101 |       1 |           | IXSCAN { status: 1, createdAt: -1 } | {find: orders, filter: {status: new}, sort: {createdAt: -1}} |
| 6354901462485508135 | shop.customers |       66 |      66 |    2 |       1 |           | COLLSCAN                            | {find: customers, filter: {}}                                |
+---------------------+----------------+----------+---------+------+---------+-----------+-------------------------------------+--------------------------------------------------------------+
4 rows in set
Note: noCursorTimeout cursors: 1; cursorTimeout does not apply to them, so if the program neither reads them to the end nor closes them they may stay on the server; close unused ones with killCursors
```

- Each idle cursor comes from `$currentOp` with `idleCursors`, which needs 4.2+; before that there are only the counts on top.
- Idle cursors do not record the client address, so tell the program by `ns`, query and `comment`. Having programs set a `comment` on queries makes this easy.
- When an idle cursor is closed: before 4.4 after `cursorTimeout` (`cursorTimeoutMillis`, 10 minutes by default). From 4.4, cursors opened in a session are not closed after it but when the session expires (`sessionTimeout`, `localLogicalSessionTimeoutMinutes`, 30 minutes by default); current drivers and mongosh use sessions by default. Tried locally on 4.2 and on 4.4.30, 5.0, 6.0, 7.0.
- To close a cursor: `db.getSiblingDB('db').runCommand({killCursors: 'collection', cursors: [NumberLong('cursor ID')]})`.
- Through a mongos, the header counts the mongos's own cursors; the table lists idle cursors on the shards, one per shard involved for each client cursor, with the internal fields mongos adds removed from `command`.
- A note is printed at the end when there are noCursorTimeout cursors, or cursors were closed for being idle since startup.

### mt.slow(): slow queries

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

### mt.profile(): profiler settings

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

### mt.digest(): slow operation digest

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

### mt.qstats(): query efficiency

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

### mt.cmdstats(): command breakdown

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
- **`failed` is not an application error count**: it is the number of command failures MongoDB records itself, not every reply with `ok: 0`. Results measured on 3.6 to 8.0 are in [docs/cmdstats-failed.en.md](docs/cmdstats-failed.en.md):
  - Errors inside writes (duplicate keys, bulk writes where some documents fail, `ordered` or unordered) and `writeConcernError` come back with `ok: 1` and are not counted.
  - A command refused for lack of privilege adds to neither `total` nor `failed`, so it does not show here at all.
  - From 4.4 an `aggregate` with an unknown stage, and on 8.0 a `find` with a wrongly typed argument, add to neither either; on 3.6 a failed `findAndModify`, `aggregate` or `createIndexes` adds to `total` only.
  - Timeouts, missing cursors and malformed queries are usually counted.
- 3.6 and 4.4 list only the commands used since startup, 5.0+ list them all (hundreds); by default only the ones that ran in between are shown.
- When the two samples came from different nodes or the server restarted in between, the cumulative values from the second sample are shown, with the reason at the top; commands whose counters went down are left out and listed at the end.

### mt.bigops(): reads and writes that move a lot of data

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

### mt.explain(): query plans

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

### mt.explainLog(): explain a query from a slow log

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

### mt.logQuery(): turn a slow-log query into a statement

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

### mt.planCache(): plan cache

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

### mt.top(): time per collection

Like mongotop: which collections are busiest.

```js
mt.top()                    // two samples 1 second apart: time spent in that second
mt.top({interval: 5})       // 5 seconds apart
mt.top({interval: 0})       // one sample: totals since startup
mt.top({ns: 'shop'})        // only the shop database; 'shop.orders' for one collection
```

| Column | Meaning |
|---|---|
| `ns` | database.collection |
| `totalMs` | Time spent by all operations in the interval (ms) |
| `readMs` / `writeMs` | Of which under read locks / write locks |
| `ops` | Number of operations |

```
> mt.top()
-- db.adminCommand({top: 1}), sampled twice 1s apart; time spent in between (ms)
+----------------+---------+--------+---------+-----+
| ns             | totalMs | readMs | writeMs | ops |
+----------------+---------+--------+---------+-----+
| shop.orders    |   10338 |  10338 |       0 |   1 |
| local.oplog.rs |       0 |      0 |       0 |   2 |
+----------------+---------+--------+---------+-----+
2 rows in set
```

```
> mt.top({interval: 0, ns: 'shop'})
-- db.adminCommand({top: 1}), totals since startup (ms)
+---------------------+---------+--------+---------+-----+
| ns                  | totalMs | readMs | writeMs | ops |
+---------------------+---------+--------+---------+-----+
| shop.orders         |   10818 |  10537 |     280 |  49 |
| shop.users          |       7 |      0 |       7 |   1 |
| shop.system.profile |       0 |      0 |       0 |   4 |
| shop.system.js      |       0 |      0 |       0 |   4 |
+---------------------+---------+--------+---------+-----+
4 rows in set
```

How it works:

- It runs `db.adminCommand({top: 1})`. mongod keeps per-collection totals since startup, time in microseconds and count:

  ```js
  totals: {
    "shop.orders": {
      total:     { time: 244000, count: 22 },   // all operations
      readLock:  { time: 2000,   count: 5 },    // reads
      writeLock: { time: 242000, count: 17 },   // writes
      ...
    },
    ...
  }
  ```

- By default it takes two samples with a 1-second `sleep` in between; the difference is the time each collection used in that second. `totalMs`, `readMs` and `writeMs` come from the `time` of `total`, `readLock` and `writeLock` (converted to milliseconds, rounded); `ops` comes from `total.count`.
- Collections with no activity in the interval are left out; rows are sorted by `totalMs`, highest first.
- `top` records time when an operation **finishes**, all at once. That is why the 1-second sample above shows over 10,000 ms for `shop.orders`: a long query had just finished a batch. Use `mt.ps()` for operations still running.
- Some operations take neither a read nor a write lock, so `readMs + writeMs` can be less than `totalMs`.

### mt.latency(): read / write latency

`mt.top()` shows how much time each collection took in total; `mt.latency()` shows how slow each operation is on average.

```js
mt.latency()                // two samples 1 second apart: average latency in that second
mt.latency('shop')          // one database; every user database by default (admin, local, config skipped)
mt.latency({interval: 5})   // 5 seconds apart
mt.latency({interval: 0})   // one sample: averages since startup
mt.latency({quick: true})   // server-wide only, no per-collection probes: for many collections or during an incident
```

The lines on top are server-wide (`serverStatus().opLatencies`): average latency `avgMs` of `reads` / `writes` / `commands` / `transactions`, and operations per second `ops/s` (total `ops` for since-startup). Below, per collection (`latencyStats` from `$collStats`):

| Column | Meaning |
|---|---|
| `ns` | database.collection |
| `readOps` / `readMs` | reads and their average latency (ms) |
| `writeOps` / `writeMs` | writes and their average latency |
| `cmdOps` / `cmdMs` | other commands and their average latency |
| `totalMs` | total time spent in the interval; rows are sorted by it |

```
> mt.latency()
-- db.serverStatus().opLatencies; every user db: each collection aggregate([{$collStats: {latencyStats: {}}}]), sampled twice 1s apart; average latency in between (ms)
       reads.avgMs: 1.37
       reads.ops/s: 85
      writes.avgMs: 3.51
      writes.ops/s: 56
    commands.ops/s: 0
transactions.ops/s: 0
+-------------+---------+--------+----------+---------+--------+-------+---------+
| ns          | readOps | readMs | writeOps | writeMs | cmdOps | cmdMs | totalMs |
+-------------+---------+--------+----------+---------+--------+-------+---------+
| shop.orders |      59 |   0.51 |       56 |    0.31 |      0 |       |      47 |
| shop.users  |      28 |   0.16 |        0 |         |      0 |       |       5 |
+-------------+---------+--------+----------+---------+--------+-------+---------+
2 rows in set
```

- Latency is mongod's processing time, without the network round trip.
- Collections with no operations in the interval are hidden.
- MongoDB also counts the `serverStatus` and `$collStats` calls `mt.latency()` makes; when sampling it first measures what those probes cost and subtracts them, so a quiet instance shows 0 rather than its own probes.
- It runs `$collStats` a few times per collection, which is slow with many collections; pass a database to narrow it, or use `{quick: true}` for server-wide figures only (two `serverStatus` calls).
- Collections are probed one at a time, so each collection's two probes are "the rest of the first pass + interval + the start of the second pass" apart, longer than `interval` with many collections: when that is over `interval` by more than 0.5 seconds (or 20%), a note under the table gives the actual range. The counts in the table cover that time; the averages are not affected.

### mt.locks(): lock waits

Like MySQL's `sys.innodb_lock_waits`: which operations are queued for a lock, and who holds it.

```js
mt.locks()              // only locks with waiters, and the holders blocking them
mt.locks({all: true})   // every lock that is held, waiters or not
```

It runs `db.adminCommand({lockInfo: 1})` for each lock resource's holders (granted) and waiters (pending), then joins `currentOp` by opid for run time, client and command.

| Column | Meaning |
|---|---|
| `resource` | The lock resource, e.g. `Database shop`, `Collection shop.orders`; global-level locks show as a number such as `Global 3`, which varies by version |
| `mode` | `IS` / `IX` intent shared / intent exclusive, `S` shared, `X` exclusive (`r` / `w` / `R` / `W` in `currentOp`) |
| `state` | `HOLD` holds it, `WAIT` is queued |
| `opid` / `secs` | Operation ID and seconds running; `db.killOp(opid)` kills it |
| `client` / `desc` | Client; `desc` is the connection name (e.g. `conn31`) or an internal thread (e.g. `fsyncLockWorker`) |
| `op` / `ns` / `command` | Operation type, database.collection, the command |

This is what it looks like after `db.fsyncLock()`: `fsyncLockWorker` holds the global lock in `S` mode and every write (`IX`) queues until `db.fsyncUnlock()`. A backup that locked the server and never unlocked it looks exactly like this.

```
> mt.locks()
-- db.adminCommand({lockInfo: 1}); db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}])
+----------+------+-------+------+------+---------------------+------------------+--------+----------+------------------------------------------+
| resource | mode | state | opid | secs | client              | desc             | op     | ns       | command                                  |
+----------+------+-------+------+------+---------------------+------------------+--------+----------+------------------------------------------+
| Global 3 | S    | HOLD  | 1827 |      |                     | fsyncLockWorker  | none   |          |                                          |
| Global 3 | IX   | WAIT  | 1821 |      |                     | JournalFlusher   | none   |          |                                          |
| Global 3 | IX   | WAIT  | 1828 |      |                     | TimestampMonitor | none   |          |                                          |
| Global 3 | IX   | WAIT  | 1830 |    0 | 192.168.117.4:42734 | conn31           | insert | mtlock.c | {insert: c, documents: [{i: 21, _id: ... |
+----------+------+-------+------+------+---------------------+------------------+--------+----------+------------------------------------------+
4 rows in set
```

- By default only holders that conflict with a waiter are listed: `IS` and `S` do not conflict, so running reads do not show up above. Use `{all: true}` to see everything.
- WiredTiger has document-level concurrency: conflicts between ordinary reads and writes are retried (WriteConflict), not lock waits, so they do not appear here. Lock waits usually come from operations that need an exclusive lock, such as `fsyncLock`, the start and end of an index build, `collMod`, `renameCollection` and `drop`.
- On 4.2 the global lock is not in `lockInfo`; then the waits come from `waitingForLock` in `currentOp`: a waiter is queued for the last entry in its `locks`, and the holders are operations with a conflicting mode on that lock.

### mt.waits(): every kind of wait

A first look at what everything is waiting on when something is wrong: locks, read / write tickets, flow control, write conflicts, the cache, application threads reading and writing disk, and WiredTiger internal locks, in one table. Like MySQL's `performance_schema.events_waits_summary_global_by_event_name`. It runs `db.serverStatus()` twice (1 s apart by default) and `$currentOp` once.

```js
mt.waits()                 // the waits in this one second
mt.waits({interval: 5})    // sample 5 s apart
mt.waits({interval: 0})    // read once: totals since startup
mt.waits({all: true})      // also list rows with no waits
```

| Field | Meaning |
|---|---|
| `activeOps` / `waitingForLock` / `waitingForFlowControl` (header) | right now: operations running on client connections; those waiting for a lock or for flow control (internal threads included) |
| `lockQueue` / `cacheUsed` / `cacheDirty` (header) | readers and writers queued on the global lock now; how full the cache is and how much of it is dirty |
| `kind` / `item` | `lock` (the lock resource), `ticket` (`read` / `write`), `flowControl`, `writeConflict`, `cache` (`appEvict` = application threads helping evict, `waitForCache`, `timedOutForCache`), `disk` (`appRead` / `appWrite` = application threads reading and writing disk themselves), `wtLock` (WiredTiger internal locks) |
| `waits/s` | waits in this period (for write conflicts, retries): for locks the waits that started, for tickets the waits that left the queue |
| `waitMs/s` | time all threads spent waiting ÷ seconds: 1000 is about one thread waiting the whole time |
| `avgMs` | `waitMs` ÷ `waits`, estimated from this period's increments, not the average length of waits that ended; see the notes below |
| `now` | right now: tickets in use / total (from 7.0 also how many are queued), and the rate limit while flow control throttles |

This 7.0 server has a 0.25 GB cache and 5 fixed read and write tickets; 12 programs are writing in batches and 6 are reading ranges:

```
> mt.waits()
-- db.serverStatus(): locks, wiredTiger, queues, flowControl, metrics.operation; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}]); sampled twice 1 s apart, /s values are per second
            activeOps: 22
       waitingForLock: 0
waitingForFlowControl: 0
            lockQueue: readers 0, writers 0
            cacheUsed: 78.7%
           cacheDirty: 6.7%

+---------------+----------------+---------+----------+-------+-------+
| kind          | item           | waits/s | waitMs/s | avgMs | now   |
+---------------+----------------+---------+----------+-------+-------+
| lock          | Global         |       0 |        0 |       |       |
| lock          | Database       |       0 |        0 |       |       |
| lock          | Collection     |       0 |        0 |       |       |
| ticket        | read           |       0 |        0 |       | 0 / 5 |
| ticket        | write          |    16.3 |     94.4 |   5.8 | 2 / 5 |
| flowControl   | acquire        |         |        0 |       |       |
| writeConflict | writeConflicts |       0 |          |       |       |
| cache         | appEvict       |     2.9 |      1.9 |  0.65 |       |
| cache         | waitForCache   |         |      121 |       |       |
| disk          | appRead        |   181.6 |     65.3 |  0.36 |       |
| disk          | appWrite       |    37.5 |      0.4 |  0.01 |       |
+---------------+----------------+---------+----------+-------+-------+
11 rows in set
Note: waitMs/s is the time all threads spent waiting in this period ÷ seconds, so 1000 is about one thread waiting the whole time; waits/s is the number of waits in this period
Note: avgMs = waitMs ÷ waits, estimated from this period's increments, not the average length of waits that ended: a lock wait is counted when it starts and its time accrues while it waits, so waits crossing the sample edges make it high or low; a ticket wait records both count and time when it leaves the queue
Note: each row is measured its own way and one operation can count in several rows (waiting for a lock and for a ticket at once), so they must not be added up, and they do not say which one is the cause
Note: for details: locks mt.locks(), tickets and cache mt.engine(), flow control mt.flow(), write conflicts mt.conflicts(), running operations mt.ps()
```

No lock waits. 16 writes a second got a write ticket after queueing, 94 ms/s of queueing in all, 5.8 ms each on average. Application threads spend 121 ms/s waiting for the cache. Disk reads run at 182 a second, 0.36 ms each. Next, look at the cache and tickets with `mt.engine()` and at which writes these are with `mt.ps()`.

- **Not added up, no cause named**: rows are measured differently and one operation can count in several rows (waiting for a lock and for a ticket at once), so there is no total and no row is named as the cause.
- **Version differences**: counts and times for queueing on tickets exist from 7.0; before that only how many are in use now. From 8.0 tickets are in `queues.execution`, with the `normalPriority` and `exempt` groups added together. Flow control exists from 4.2, on replica sets only. From 4.4 a lock resource that never waited has no counters, and `Global` / `Database` / `Collection` then show 0.
- **Counts and times are recorded at different moments** (measured):
  - Locks: a wait is counted when it starts and its time accrues while it waits. A thread that keeps waiting counts toward `waitMs/s` every second but not again toward `waits/s`: with writes queued behind fsyncLock on 3.6 and 8.0, the `Global` row showed `waits/s` 0 and `waitMs/s` about 1000 × the threads queued. So a wait that began before the sample makes `avgMs` high, and one that began near the end makes it low.
  - Queueing for a ticket (7.0+): count and time are both recorded when the wait leaves the queue. On 7.0 and 8.0 a write that queued for 6 seconds added all 6 seconds at once when it got its ticket. `avgMs` is the average of the waits that ended in this period, and a long wait lands whole in the second it ended; those still queued show in `now` as `queue`.
  - Cache, disk and WiredTiger internal locks: usually microseconds to milliseconds each, so the sample edges matter little.
- It reads only `serverStatus` and `$currentOp`, no collections; mongod only.

### mt.conflicts(): write conflicts

When several operations change the same document at once, WiredTiger lets one succeed and the others hit a write conflict (WriteConflict) and retry on the server. Many conflicts slow writes and raise CPU; an operation that keeps retrying until its time limit fails. Roughly the row lock waits (`Innodb_row_lock%`) on the MySQL side.

```js
mt.conflicts()                               // conflicts per second, running operations that hit them, operations with conflicts in the last 10 minutes (by collection, operation and query shape)
mt.conflicts({quick: true})                  // the server and running operations only, no profiler or log; use it first when conflicts are heavy
mt.conflicts('shop.orders', {minutes: 30})   // one collection (or database), the last 30 minutes
mt.conflicts({source: 'log'})                // the slow log only (by default the profiler when it has entries)
```

Three parts:

| Part | Source | Meaning |
|---|---|---|
| header | `serverStatus().metrics.operation.writeConflicts`, sampled twice `interval` seconds apart | `conflicts` (write conflicts per second), `updated` / `deleted` (documents updated, deleted per second), `conflicts/updated` (their ratio, not the share of requests that had conflicts: one request can conflict many times); `temporarilyUnavailableErrors` and the like when present |
| running operations that have had write conflicts | `writeConflicts` in `$currentOp` (4.2+) | how many conflicts an operation has had so far, not that it is conflicting right now |
| recent operations with conflicts | the profiler or the slow log, one per call, never both | grouped by collection, operation (`update`, `delete`, `findAndModify` and so on) and query shape: `ops` (operations with conflicts), `conflicts` (total), `maxPerOp`, `failed` (had conflicts and then failed), `errors` (why), `topIds` (the `_id` values with most conflicts), `app`; the line below gives the concentration |

```
> mt.conflicts()
-- db.serverStatus().metrics.operation.writeConflicts; sampled twice 1 s apart, /s values are per second; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}]); each db: system.profile.find().sort({$natural: -1}).limit(...)
                     conflicts/s: 0
                       updated/s: 0
                       deleted/s: 0
  temporarilyUnavailableErrors/s: 0
transactionTooLargeForCacheErrors/s: 0

── running operations that have had write conflicts ──
none

── operations with write conflicts in the last 10 minutes (by collection, operation and query shape) ──
+----------------+--------+--------------------------------------+-----+-----------+----------+--------+--------------------------------+---------------+
| ns             | op     | shape                                | ops | conflicts | maxPerOp | failed | topIds                         | app           |
+----------------+--------+--------------------------------------+-----+-----------+----------+--------+--------------------------------+---------------+
| shop.inventory | update | {_id: ?, stock: {$gt: ?}, $where: ?} | 451 |      2571 |       22 |      0 | SKU-1001 (2541), SKU-2002 (30) | stock-service |
| shop.accounts  | update | {_id: ?, $where: ?}                  |  26 |        47 |        5 |      0 | A-7 (47)                       | billing       |
+----------------+--------+--------------------------------------+-----+-----------+----------+--------+--------------------------------+---------------+
2 rows in set
conflicts are concentrated in: collection shop.inventory (98%), query shape update {_id: ?, stock: {$gt: ?}, $where: ?} (98%), _id SKU-1001 97%; recorded operations only
Note: source: the profiler (shop (level 1, slowms 20)); read 554 entries newest first, 554 of them in this period, the oldest at 2026-11-28 16:15:37.710
Note: profiler level 1 and the slow log record slow operations only (also subject to sampleRate and filter): conflicts in operations that were not slow are not below, only in the server-wide count above
```

- **Read-only**: never turns the profiler on or changes log levels. When the databases asked about have no profiler or no entries in the period, the slow log is used; `{source: 'profile' | 'log'}` chooses.
- **Bounded profiler reads**: each database's `system.profile` is read newest first by `$natural`, with no condition, stopping at the limit (it has no index, so a condition would read the whole collection); time and `writeConflicts` are filtered in the shell; at most 10000 entries in all and 2000 per database (`maxEntries` / `maxEntriesPerDb`). Reaching a limit is noted, and less time than `minutes` may be covered. The slow log is `getLog`, the last 1024 lines only.
- **Slow operations only**: profiler level 1 and the slow log record operations over `slowms` (also subject to `sampleRate` and `filter`); conflicts in operations that were not slow only count in the server-wide header. The note gives each database's profiler settings.
- **Query shape** replaces values with `?`, keeping field names and operators, e.g. `{_id: ?, stock: {$gt: ?}}`; `queryHash` is not used (3.6 and 4.0 lack it, and 7.0 updates too). An equality on `_id` (including `$eq` and inside `$and`) is an explicit target, listed in `topIds`.
- **Failures apart**: `failed` counts only operations that had conflicts and then failed; a timeout or other failure is not necessarily caused by the conflicts, see `errors`.
- In the example `shop.inventory` has 98% of the conflicts, nearly all on one document, `SKU-1001`: many requests decrementing the same stock, a typical hot document. Common fixes are spreading it (buckets, several counter documents) or queueing in the application.
- Must run on a mongod.

### mt.hot(): hot spots

Which collections take the most writes, and whether several write operations are piled up on the same document or the same query shape right now. The MySQL counterpart is looking at lock waits on hot rows (`performance_schema.data_lock_waits`).

```js
mt.hot()                   // writes per second per collection (sampled twice 1 s apart), and write operations on the same document or with the same shape right now
mt.hot('shop.orders')      // one database or collection
mt.hot({interval: 0})      // write counts since startup, no waiting
mt.hot('shop', {history: true})   // also read the last 30 s of the oplog for the documents updated most (see below)
```

Three parts:

| Part | Source | Meaning |
|---|---|---|
| Writes per collection | `top`, sampled twice `interval` seconds apart (like `mt.top()`) | `inserts` / `updates` / `deletes` (operations, not documents), `writeMs` (time holding the write lock, recorded when an operation ends); most writes first |
| Write operations changing the same document | updates, deletes and findAndModify running in `$currentOp` | those whose filter names the `_id`, grouped by collection and `_id`, two or more: `ops`, `shapes` (how many shapes), `maxSecs`, `waitingForLock`, `writeConflicts` (4.2+), `apps` |
| Write operations with the same query shape | same | grouped by collection, operation and the filter's shape, two or more; `distinctIds` is how many different `_id` values they name (0 for writes by other fields) |

Here an open transaction (promo-job) has changed the stock of `SKU-1001` and `SKU-2002`, and the stock-service updates and an admin-tool findAndModify are stuck behind it, conflicting over and over:

```
> mt.hot()
-- db.adminCommand({top: 1}); sampled twice 1 s apart, /s values are per second; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}])
── writes per collection (top) ──
+-------------+-----------+-----------+-----------+-----------+
| ns          | inserts/s | updates/s | deletes/s | writeMs/s |
+-------------+-----------+-----------+-----------+-----------+
| shop.orders |       334 |       111 |         7 |      55.1 |
+-------------+-----------+-----------+-----------+-----------+
1 row in set

── write operations changing the same document right now ──
+----------------+----------+-----+--------+---------+----------------+----------------+---------------------------+
| ns             | _id      | ops | shapes | maxSecs | waitingForLock | writeConflicts | apps                      |
+----------------+----------+-----+--------+---------+----------------+----------------+---------------------------+
| shop.inventory | SKU-1001 |   4 |      2 |      15 |              0 |           2345 | admin-tool, stock-service |
+----------------+----------+-----+--------+---------+----------------+----------------+---------------------------+
1 row in set

── write operations with the same query shape right now ──
+----------------+--------+---------------------------+-----+-------------+---------+----------------+----------------+---------------+
| ns             | op     | shape                     | ops | distinctIds | maxSecs | waitingForLock | writeConflicts | apps          |
+----------------+--------+---------------------------+-----+-------------+---------+----------------+----------------+---------------+
| shop.inventory | update | {_id: ?, stock: {$gt: ?}} |   4 |           2 |      15 |              0 |           2678 | stock-service |
+----------------+--------+---------------------------+-----+-------------+---------+----------------+----------------+---------------+
1 row in set
```

`shop.orders` takes the most writes, but nothing piles up there; the stuck writes are all in `shop.inventory`: 4 write operations are changing `SKU-1001` at once, running for 15 seconds with over two thousand conflicts. The transaction itself is idle, so it is not among the running operations; `mt.txns()` shows how long it has been open.

- **Read-only**: runs `top` and `$currentOp` only; reads no profiler, oplog or user collections.
- **A snapshot of this moment**: fast writes are hard to catch, so run it a few times; when nothing is found, the last line says so. Recorded write conflicts are in `mt.conflicts()`.
- **What counts as the same document**: only a filter that names the `_id` (`_id: v`, `_id: {$eq: v}`, or inside `$and`); writes by other fields go to the same-shape table only. Writes with different shapes on the same document form one group (`shapes` above 1). Inserts have no filter and are not grouped. Writes whose command was truncated have no known target and are counted at the end.
- **Through mongos**: there is no `top`, so only the running writes (on the shards) are shown, grouped per shard (the same `_id` on different shards is not the same document); for writes per collection, connect to each shard's primary.
- When the two samples came from different nodes or the server restarted in between, the write counts are the cumulative values from the second sample, with the reason at the top; collections dropped and recreated are left out.

#### Over a recent period: `{history: true}`

Running writes are a single moment, and fast writes are hard to catch. Add `{history: true}` to also read the last 30 seconds of the oplog and count, per document, which ones were written most:

```js
mt.hot('shop', {history: true})                      // the documents updated most in the last 30 s
mt.hot({history: true, op: 'write', seconds: 60})    // inserts, updates and deletes together, over the last 60 s
```

| Option | Meaning |
|---|---|
| `seconds` | how many recent seconds of the oplog to read, default 30 |
| `op` | which writes to count: `'update'` (default; hot updates are the ones most tied to write conflicts), `'insert'`, `'delete'`, `'write'` (all, with a `writes` column: updates, inserts and deletes) |
| `maxEntries` | most oplog entries to read, default 50000; it stops there |
| `maxEvents` | most document writes to count (after expanding transactions), default 100000 |

The header is the concentration: the period actually counted (`from` / `to` / `seconds`), oplog entries read, matching document writes and per second, how many documents were written, the share of the 1 / 5 / 10 written most, and the most writes on one document. Below it, one row per document: `count`, `share%`, `perSec`.

Here a stock service decrements stock across 300 SKUs, and over half of the updates land on one document, `SKU-1001`, nearly 400 times a second:

```
> mt.hot('shop', {history: true, limit: 5})
-- db.adminCommand({top: 1}); sampled twice 1 s apart, /s values are per second; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}]); local.oplog.rs.find({ts: {$gte: now - 30s}}).limit(50000)
── writes per collection (top) ──
+----------------+-----------+-----------+-----------+-----------+
| ns             | inserts/s | updates/s | deletes/s | writeMs/s |
+----------------+-----------+-----------+-----------+-----------+
| shop.inventory |         0 |       551 |         0 |     149.2 |
| shop.orders    |       185 |         0 |         0 |        27 |
+----------------+-----------+-----------+-----------+-----------+
2 rows in set

── write operations changing the same document right now ──
no two write operations are changing the same document

── write operations with the same query shape right now ──
no two write operations share a query shape
Note: only the write operations running right now are seen; fast writes are hard to catch, so see the recent oplog below

── documents updated most in the last 30 s of the oplog ──
        from: 2026-11-28 15:30:57
          to: 2026-11-28 15:31:27
     seconds: 30
oplogEntries: 28980
      events: 21734
    events/s: 724.5
   documents: 300
       top1%: 54.7
       top5%: 65.7
      top10%: 66.6
   maxPerDoc: 11881

+----------------+----------+-------+--------+--------+
| ns             | _id      | count | share% | perSec |
+----------------+----------+-------+--------+--------+
| shop.inventory | SKU-1001 | 11881 |   54.7 |    396 |
| shop.inventory | SKU-1002 |  2284 |   10.5 |   76.1 |
| shop.inventory | SKU-1062 |    39 |    0.2 |    1.3 |
| shop.inventory | SKU-1091 |    38 |    0.2 |   1.27 |
| shop.inventory | SKU-1244 |    38 |    0.2 |   1.27 |
+----------------+----------+-------+--------+--------+
5 rows in set  (showing the first 5 of 300 rows)
Note: reading the oplog costs the primary too; you can run it on a secondary (its oplog is the same)
```

- **How the oplog is read**: the server reads by time only (from `seconds` ago, with `oplogReplay` before 4.4, so it does not scan the whole oplog); collection and operation are filtered in the shell, and it stops after `maxEntries` entries. There is no collection filter on the server because, when the target collection is a small part, the server would still read the whole period. When a limit or `maxTimeMS` cuts it short, the notes say how much was covered. The run above read 29,000 entries in under a second. It costs the primary too, so you can run it on a secondary (the oplog is the same).
- **It counts document-level writes**: an `updateMany` that changes n documents is n oplog entries; an update that changes nothing is not in the oplog; only successful writes are there, so for conflict retries and writes that failed see `mt.conflicts()`. Documents are counted by `_id`.
- **Transactions**: `applyOps` is expanded and each item counts once. Large transactions split into several entries (4.2+) count as usual. Cross-shard transactions (`prepare`) count only when their commit is in what was read; aborted ones do not count; writes whose commit was not seen are counted under the table.
- **Through mongos** the oplog cannot be read: run it on a member of each shard (a secondary if you can).

### mt.txns(): open transactions

Like MySQL's `INFORMATION_SCHEMA.INNODB_TRX`. Transactions exist since MongoDB 4.0.

```js
mt.txns()                 // open longest first
mt.txns({secs: 10})       // only those open for 10 seconds or more
mt.txns({sort: 'asc'})    // shortest first; or a sort document such as {client: 1}
mt.txns({interval: 0})    // header counts since startup, no waiting
```

The header comes from `db.serverStatus().transactions`, sampled twice 1 second apart: `open` / `active` / `inactive` are the transactions open now (those running a statement, those idle between statements), `prepared` those already prepared (4.2+), `started` / `committed` / `aborted` how many started, committed and aborted per second, and `aborted%` the share aborted in the period (aborted ÷ (committed + aborted)), not the eventual failure rate of one batch of transactions.

The table below runs the `$currentOp` aggregation (with idle connections and sessions) and keeps entries with a `transaction` field; transactions idle between statements are included (`type: idleSession`).

| Column | Meaning |
|---|---|
| `lsid` / `txnNumber` | Session ID and transaction number within the session |
| `state` | `active` running a statement, `idle` between statements |
| `openSecs` | How long the transaction has been open |
| `activeSecs` / `idleSecs` | Of which running statements / idle |
| `start` | When the transaction started |
| `expiresIn` | Seconds until it is aborted automatically (`transactionLifetimeLimitSeconds`, 60 by default) |
| `opid` / `ns` | Operation ID and database.collection while running |
| `client` / `app` | Client and appName |

```
> mt.txns()
-- db.serverStatus().transactions; sampled twice 1 s apart, /s values are per second; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}]) → transaction; getParameter: transactionLifetimeLimitSeconds, maxTransactionLockRequestTimeoutMillis
         open: 1
       active: 0
     inactive: 1
     prepared: 0
    started/s: 296.6
  committed/s: 267
    aborted/s: 29.6
     aborted%: 10
lifetimeLimit: 1m 0s
  lockTimeout: 5 ms

+--------------------------------------+-----------+-------+----------+------------+----------+-------------------------+-----------+------+-----------------+---------------+----+
| lsid                                 | txnNumber | state | openSecs | activeSecs | idleSecs | start                   | expiresIn | opid | client          | app           | ns |
+--------------------------------------+-----------+-------+----------+------------+----------+-------------------------+-----------+------+-----------------+---------------+----+
| 99ee5728-99e7-4eb0-a160-79133140133f |         1 | idle  |       30 |          0 |       30 | 2026-11-28 16:53:29.988 |        30 |      | 127.0.0.1:50318 | order-service |    |
+--------------------------------------+-----------+-------+----------+------------+----------+-------------------------+-----------+------+-----------------+---------------+----+
1 row in set
```

- A transaction left open keeps old versions of data in the WiredTiger cache; a large `idleSecs` usually means the application forgot to commit or abort.
- To end one right away: `db.adminCommand({killSessions: [{id: UUID('<lsid>')}]})`.

### mt.repl(): replica set status

Like `SHOW REPLICA STATUS`. The top part is the members' state (`rs.status()`); below it is the replication pipeline of the node you are connected to: on a secondary, how fast fetching, applying and the buffer in between are going, which tells where the lag sits. With `interval` 5 or more it also shows whether each member's lag grows or shrinks. It only works on a replica set member.

```js
mt.repl()                  // member state, plus this node's replication pipeline (sampled twice 1 s apart on a secondary)
mt.repl({interval: 10})    // also the lag trend: rs.status() again 10 s later (at least 5)
mt.repl({interval: 0})     // pipeline counts since startup, no waiting
```

| Column | Meaning |
|---|---|
| `name` | member address |
| `state` | `PRIMARY`, `SECONDARY`, `ARBITER`, `RECOVERING`... |
| `health` | 1 up, 0 unreachable |
| `lagSecs` | replication lag in seconds: the primary's optime minus this member's; without a primary, compared with the member with the newest optime |
| `optime` | time of the last operation this member applied |
| `syncSource` | the member it syncs from |
| `pingMs` | heartbeat round trip |
| `lastHeartbeat` | when the last heartbeat arrived |
| `self` | `*` marks the member you are connected to |
| `margin` | how far the member's position is past the oldest entry of its sync source's oplog. Only this member's own oplog can be read, so it is worked out only for members syncing from it; in parentheses, the position used: `written` (8.0+, written to the member's own oplog) or `applied` (conservative) |
| `lagChange/s` / `trend` / `catchUpIn` | from `interval` 5: lag change per second; `CATCHING_UP`, `STABLE` (within 1 second), `FALLING_BEHIND`, or `UNKNOWN` when it cannot be told this time; time until caught up (an estimate) |
| `targetDelay` / `excessLag` / `marginChange/s` | a delayed member's configured delay and the lag beyond it (the trend uses that); margin change between the samples, observed only, with no prediction of when it runs out |

Replication pipeline (the node you are connected to):

| Field | Meaning |
|---|---|
| `majorityLagSecs` | on the primary: how many seconds the latest write is ahead of the majority commit point, i.e. how long a `w: 'majority'` write waits |
| `oplogWindow` / `maxLagSecs` / `margin` | how long this node's oplog covers, the largest lag among members; `margin` is the smallest margin among members syncing from this one, with who it is, how many were counted and how many sync from another member |
| `fetchedOps` / `fetched` / `getMores` / `getMoreAvgMs` | secondary: entries, bytes and getMores fetched from the sync source per second, and the average getMore time (getMore waits for new data, so it is long when idle too) |
| `appliedOps` / `applyBatches` / `applyBatchAvgMs` | secondary: entries and batches applied per second, and the average batch time |
| `buffer` / `bufferGrowth/s` | secondary: entries fetched but not applied yet, their size and the limit (from 8.0 split into `writeBuffer` and `applyBuffer`), and how many it grows by per second |

Below is a three-member replica set on MongoDB 7.0: the primary keeps writing and `db3` is under `fsyncLock`. Connected to `db3`: it is 35 seconds behind, fetching goes on (about 150 entries a second), applying is 0, and the buffer grows by about 150 a second, so the bottleneck is applying on `db3` itself, not the network. Nobody syncs from `db3`, so there is no margin here. (The set was just created, so the oplog window is only a few seconds.)

```
> mt.repl()
-- rs.status(); local.oplog.rs first / last; db.serverStatus().metrics.repl; sampled twice 1 s apart, /s values are per second
 set: rs0
date: 2026-11-29 17:44:22.815
+-----------+-----------+--------+---------+---------------------+------------+--------+-------------------------+------+
| name      | state     | health | lagSecs | optime              | syncSource | pingMs | lastHeartbeat           | self |
+-----------+-----------+--------+---------+---------------------+------------+--------+-------------------------+------+
| db1:27017 | PRIMARY   |      1 |       0 | 2026-11-29 17:44:21 |            |      0 | 2026-11-29 17:44:21.342 |      |
| db2:27017 | SECONDARY |      1 |       0 | 2026-11-29 17:44:21 | db1:27017  |      0 | 2026-11-29 17:44:21.342 |      |
| db3:27017 | SECONDARY |      1 |      64 | 2026-11-29 17:43:17 | db1:27017  |        |                         | *    |
+-----------+-----------+--------+---------+---------------------+------------+--------+-------------------------+------+
3 rows in set

── replication pipeline (this node) ──
         state: SECONDARY
   oplogWindow: 17s
    maxLagSecs: 64
  fetchedOps/s: 172.2
     fetched/s: 140.6 KB
    getMores/s: 182.1
  getMoreAvgMs: 4.93
  appliedOps/s: 0
applyBatches/s: 0
        buffer: 11398 ops, 9.1 MB / 256.0 MB (3.5%)
bufferGrowth/s: 172.2
Note: applying cannot keep up with fetching: the buffer grows by 172.2 entries a second. The bottleneck is applying on this node (a lock such as fsyncLock, disk, many indexes, large transactions), not the network
Note: these members sync from another member, so their margin is seen by running mt.repl() on that sync source: db2:27017 ← db1:27017
```

On the primary with `interval: 10`: `db3`'s lag grows by a second every second (`FALLING_BEHIND`) and only 17 seconds of margin are left; `db2` holds steady. Both secondaries sync from `db1`, so both get a margin:

```
> mt.repl({interval: 10})
-- rs.status(); local.oplog.rs first / last; db.serverStatus().metrics.repl; rs.conf(); sampled twice 10 s apart, /s values are per second
 set: rs0
date: 2026-11-29 17:44:43.210
+-----------+-----------+---------+------------+------+------------------+-------------+----------------+----------------+
| name      | state     | lagSecs | syncSource | self | margin           | lagChange/s | trend          | marginChange/s |
+-----------+-----------+---------+------------+------+------------------+-------------+----------------+----------------+
| db1:27017 | PRIMARY   |       0 |            | *    |                  |             |                |                |
| db2:27017 | SECONDARY |       1 | db1:27017  |      | 1m 42s (applied) |           0 | STABLE         |              1 |
| db3:27017 | SECONDARY |      86 | db1:27017  |      | 17s (applied)    |           1 | FALLING_BEHIND |              0 |
+-----------+-----------+---------+------------+------+------------------+-------------+----------------+----------------+
3 rows in set

── replication pipeline (this node) ──
          state: PRIMARY
majorityLagSecs: 0
    oplogWindow: 1m 33s
     maxLagSecs: 86
         margin: 17s (db3:27017; 2 members sync from this one, 0 sync from another member)
Note: lag is only accurate to the second: lagChange/s is over these 10 seconds and a change within 1 second counts as STABLE; delayed members use excessLag (lag − targetDelay)
Note: this is the primary: fetching, applying and the buffer are on the secondaries, so run mt.repl() on a secondary
Note: db3:27017 has only 17s of margin left, under half the oplog window (1m 33s): if it falls further behind it drops out of its sync source's window and needs a new initial sync (worked out from this member's oplog)
```

- On a secondary it says where lag builds up, one note each: the buffer is growing (applying cannot keep up: locks, disk, many indexes, big transactions on this node); the buffer has entries but nothing is applied and it does not grow (this node is stuck, e.g. `fsyncLock`; measured on 8.0, fetching stops too); 10+ seconds behind with an empty buffer (fetching cannot keep up: network or sync source load); no sync source; the buffer is 80%+ full (fetching pauses when full).
- Lag trend: `optimeDate` is only accurate to the second, so it needs `interval` of at least 5 (10 recommended), and a change within 1 second counts as `STABLE`. Remote members' positions come from heartbeats; when no new heartbeat arrived, the state or sync source changed, the member restarted, the primary or term changed, or the position went back, it is `UNKNOWN`. Delayed members use `excessLag` (lag − configured delay), so reaching the configured delay counts as caught up. `catchUpIn` assumes the primary keeps writing as much; there is a note when the primary had no writes. While sampling, without `cols` / `exclude`, `health`, `optime`, `pingMs` and `lastHeartbeat` are left out so the table stays narrow.
- Margin follows the actual sync source: members syncing from elsewhere are not counted, with a note to look on their sync source. There is no prediction of when a member drops out of the window: how fast the window start moves depends on the write volume, and growing lag does not mean a shrinking margin (above, `db2`'s lag is flat while its margin grows). A note when a margin is under half the window and the member is a minute or more behind.
- Whether a member needs a new initial sync is not guessed: a `RECOVERING` member whose heartbeat message says too stale is quoted.
- Applied entries come from `apply.batchSize`, which matches the fetched count on every version (measured: 8.0's `apply.ops` is twice that).
- On the primary there is no fetching or applying; it shows the majority commit point and oplog margin, and says to connect to a secondary.

### mt.rsconf(): replica set configuration

`rs.conf()` as a table, with each member's current state (`rs.status()`) and the default read/write concern (4.4+); roughly `SHOW SLAVE HOSTS` plus the replication settings. The header also works out how many members elections, majority writes and data copies can each lose; with a simulation option it lists what happens when a member or a site becomes unavailable, or after members are removed.

```js
mt.rsconf()                                            // members, election settings, tolerance
mt.rsconf({failures: 1})                               // each member failing on its own
mt.rsconf({unavailable: ['db2:27017', 'db3:27017']})   // these down at once (crash, network, maintenance)
mt.rsconf({remove: 'db4:27017'})                       // after removing it from the configuration (worked out in memory)
mt.rsconf({domain: 'dc'})                              // group by tags.dc, each site unavailable as a whole
mt.rsconf({cols: 'host,priority,votes'})               // only some columns of the member table
```

| Field | Meaning |
|---|---|
| header | set, version, term (4.4+), chainingAllowed, election and heartbeat timeouts, `majorityJournalDefault` (`writeConcernMajorityJournalDefault`), custom write concern modes, default read/write concern (4.4+, with the source in parentheses: `implicit`, or `global` if set with setDefaultRWConcern) |
| `electionMajority` | votes needed to elect a primary / voting members |
| `writeMajority` | acknowledgements a `w: 'majority'` write needs / voting data-bearing members (arbiters excluded). The number needed is the smaller of the voting majority and the voting data-bearing members, the same as `writeMajorityCount` in `rs.status()` |
| `electable` | members that can be elected by configuration (priority > 0), and the eligible candidates now (online, PRIMARY / SECONDARY); "same as configured" when nothing changed; only the count when there are many members or the addresses are long (e.g. IPv6) |
| `tolerance` | how many more members can fail and it still works, configured (all healthy) and now. Elections: how many can fail, with the limit by votes (enough voters for a majority) and by candidates (someone left to elect) in parentheses, the smaller one counting; then majority writes and data copies. UNAVAILABLE with the reason when it already fails |
| `id` / `host` | member id, address |
| `state` | current state (from `rs.status()`) |
| `priority` / `votes` | election priority, whether it votes |
| `arbiter` / `hidden` / `delay` / `buildIndexes` / `tags` | arbiter, hidden, replication delay, no index builds, tags; each column shows only when some member uses it |

Below is a set with 3 data-bearing members and an arbiter; `db3` is a hidden backup member delayed by an hour that still votes. `tolerance` says majority writes cannot lose a single member, and the last three lines point out these configuration problems:

```
> mt.rsconf()
-- rs.conf(); rs.status(); db.adminCommand({getDefaultRWConcern: 1})
                    set: rs0
                version: 1
                   term: 1
        protocolVersion: 1
        chainingAllowed: true
  electionTimeoutMillis: 10000
heartbeatIntervalMillis: 2000
   catchUpTimeoutMillis: -1
 majorityJournalDefault: true
     defaultReadConcern: {level: local} (implicit)
       electionMajority: 3 / 4
          writeMajority: 3 / 3
              electable: configured: 2 (db1:27017, db2:27017); now: same as configured
              tolerance: configured: election can lose 1 (by votes 1, by candidates 1), majority writes can lose 0, data copies can lose 1; now: same as configured
+----+-----------+-----------+----------+-------+---------+--------+-------+--------------+
| id | host      | state     | priority | votes | arbiter | hidden | delay | tags         |
+----+-----------+-----------+----------+-------+---------+--------+-------+--------------+
|  0 | db1:27017 | PRIMARY   |        2 |     1 |         |        |       |              |
|  1 | db2:27017 | SECONDARY |        1 |     1 |         |        |       |              |
|  2 | db3:27017 | SECONDARY |        0 |     1 |         | true   | 1h 0m | {dc: backup} |
|  3 | arb:27017 | ARBITER   |        0 |     1 | true    |        |       |              |
+----+-----------+-----------+----------+-------+---------+--------+-------+--------------+
4 rows in set
Note: an even number of voting members (4): it tolerates no more failures than one member fewer would; use an odd number
Note: there is an arbiter and only 3 voting data-bearing members, while w: 'majority' writes need 3 acknowledgements: with any data-bearing member down or behind, majority writes cannot be acknowledged, the majority commit point stalls and cache pressure grows; a data-bearing member in place of the arbiter is better
Note: delayed members can vote (db3:27017): w: 'majority' writes need 3 voting data-bearing members, only 2 of which are not delayed, so every majority write waits for a delayed member, at least 1h 0m longer; consider votes: 0
```

`failures: 1` lists the outcome of each member failing on its own, worst first. With `db1` or `db2` down, a majority write needs 3 acknowledgements and only 2 members can give one (UNAVAILABLE); even now every write waits for `db3`, delayed by an hour (DELAYED):

```
> mt.rsconf({failures: 1})
...
── each member unavailable on its own (failures: 1) ──
+---------------------------------+----------------+----------------------+--------------------------------------+----------------+-----------+
| scenario                        | quorum         | electable            | majorityWrite                        | copies         | tolerance |
+---------------------------------+----------------+----------------------+--------------------------------------+----------------+-----------+
| now                             | OK (4, need 3) | db1:27017, db2:27017 | DELAYED (waits for db3:27017, 1h 0m) | 2 (+1 delayed) | 1 / 0 / 1 |
| db1:27017 unavailable           | OK (3, need 3) | db2:27017            | UNAVAILABLE (acks 2 / 3)             | 1 (+1 delayed) | 0 / — / 0 |
| db2:27017 unavailable           | OK (3, need 3) | db1:27017            | UNAVAILABLE (acks 2 / 3)             | 1 (+1 delayed) | 0 / — / 0 |
| db3:27017 (delayed) unavailable | OK (3, need 3) | db1:27017, db2:27017 | UNAVAILABLE (acks 2 / 3)             | 2              | 0 / — / 1 |
| arb:27017 (arbiter) unavailable | OK (3, need 3) | db1:27017, db2:27017 | DELAYED (waits for db3:27017, 1h 0m) | 2 (+1 delayed) | 0 / 0 / 1 |
+---------------------------------+----------------+----------------------+--------------------------------------+----------------+-----------+
5 rows in set
Note: an even number of voting members (4): it tolerates no more failures than one member fewer would; use an odd number
Note: there is an arbiter and only 3 voting data-bearing members, while w: 'majority' writes need 3 acknowledgements: with any data-bearing member down or behind, majority writes cannot be acknowledged, the majority commit point stalls and cache pressure grows; a data-bearing member in place of the arbiter is better
Note: delayed members can vote (db3:27017): w: 'majority' writes need 3 voting data-bearing members, only 2 of which are not delayed, so every majority write waits for a delayed member, at least 1h 0m longer; consider votes: 0
Note: tolerance is how many more members can fail in that scenario: election / majority writes / data copies; — means already UNAVAILABLE, a～b is the range when some member is uncertain
Note: OK is worked out from the configuration and the votes, assuming the remaining members reach each other: it does not guarantee a primary is elected or a write gets through
```

| Scenario column | Meaning |
|---|---|
| `scenario` | now first, then each scenario, ordered UNAVAILABLE → UNKNOWN → DELAYED → OK |
| `quorum` | members that can vote, votes needed |
| `electable` | eligible candidates; just the count above 3 |
| `majorityWrite` | OK; DELAYED: goes through but waits for delayed members (at least the K-th smallest delay among those needed to make up the majority); UNAVAILABLE: no primary, or not enough members to acknowledge; UNKNOWN: depends on an uncertain member |
| `copies` | online, PRIMARY / SECONDARY, non-delayed data copies (votes 0 and hidden members count), delayed ones in parentheses; the number of copies says nothing about RPO |
| `tolerance` | how many more members elections / majority writes / data copies can lose in that scenario; `—` means already UNAVAILABLE, `a～b` is the range when some member is uncertain |

- The simulation sends no extra commands and works everything out in the client; it never runs reconfig or stepDown. It is static: the remaining members are assumed to reach each other, and oplog positions, catch-up and partitions are not considered. "Cannot" is certain; "can" is only a necessary condition. One option at a time.
- Four abilities per member, worked out separately: votes, is an eligible candidate, acknowledges majority writes, is an online non-delayed data copy. As measured on 3.6 to 8.0:
  - RECOVERING votes. In maintenance mode it still replicates and acknowledges writes; when too stale it does not, and the state alone does not tell them apart, so whether it acknowledges is taken as unknown. ROLLBACK is treated the same way.
  - STARTUP2 votes but does not acknowledge writes. From 5.0 a newly added member does not vote until its initial sync finishes; `rs.conf()` does not show it, so it is recognised from the voting member count in `rs.status()`. An existing member going through initial sync again still votes.
- It first checks that `rs.conf()` and `rs.status()` describe the same configuration: if this member's `configVersion` in `rs.status()` differs from `rs.conf()`'s `version` (a reconfig happened between the two reads) or is missing, the current election, majority writes and the scenarios are UNKNOWN and a note says to look again shortly; the two counts are not compared.
- Uncertain members (missing from `rs.status()`, another config version, an unrecognised state) are worked out both ways; where the results differ it shows UNKNOWN or a range. Without `rs.status()` the scenarios use the configuration.
- `remove` changes only an in-memory copy of the configuration, then checks the result: no member, no voting member, only arbiters, no priority > 0, or no member left with a tag a write concern mode uses (MongoDB rejects it) is INVALID; too few tag values (the reconfig goes through but writes with that mode fail), several voting members at once from 4.4 (one reconfig each), removing the primary (step it down first) and a change of the implicit default write concern from 5.0 (set one with setDefaultRWConcern first) are noted.
- `domain` has no default (deployments name the tag differently: dc, region, zone, rack). Members without the tag each count as a failure domain of their own, with a note that the result may be optimistic; when no member has it, it fails and lists the tag keys in the configuration.
- Notes at the end, worked out from `electionMajority` / `writeMajority`:
  - An even number of voting members: it tolerates no more failures than one member fewer would.
  - An arbiter with voting data-bearing members no more than the voting majority (PSA, or the 3 data-bearing members plus an arbiter above): not even one data-bearing member may be down.
  - A delayed member that votes: when the non-delayed data-bearing members are fewer than `writeMajority` needs, every majority write waits for a delayed member (as above, at least an hour longer); otherwise the note says after how many non-delayed members are down it has to.
- Replication lag is in `mt.repl()`. The delay field is `secondaryDelaySecs` since 5.0 and `slaveDelay` before; both show as `delay`.
- Replica sets only; on a standalone or a mongos it prints a one-line explanation. On a secondary, "now" is that member's view (the header shows `seenFrom`).

### mt.elections(): elections and primary changes

Who became primary when, why there was an election, how soon writes were possible after it, and the elections this member called since startup, by cause; roughly the failover history of MHA / orchestrator on the MySQL side.

```js
mt.elections()                                // the current primary, the last election, this member's vote, elections since startup
mt.elections({history: true})                 // plus the primary changes in the last 24 hours (successful elections recorded in the oplog)
mt.elections({history: true, hours: 168})     // the last 7 days; hours: 0 is the whole oplog
```

| Part | Meaning |
|---|---|
| header | `term` (the current term: each real election round adds 1, failed ones too, dry runs not; it is not the number of primary changes), `primary`, `electedAt` / `primaryFor` (when the primary was elected, for how long), `voters` (voting members, votes needed), `electionTimeout`, `uptime` (the counts below start here) |
| last election | only on the primary: `reason` (with an explanation), `priorPrimary`, `votesNeeded`, `catchUpOps` (oplog entries caught up after the election), `writableAfter` / `majorityWritableAfter` (how soon writes, and `w: 'majority'` writes, were possible) |
| this member's last vote | for whom, whether it voted yes, and why not |
| elections called since startup | by cause: `electionTimeout` no primary seen for a while, `priorityTakeover` a higher-priority member taking over, `catchUpTakeover` taken over while the new primary was catching up, `stepUpCmd` a handover on step-down or by hand, `freezeTimeout`; below that, how catch-up went after elections, and how often it was pushed out as primary by a higher term |
| primary changes | only with `{history: true}`, the last 24 hours by default (`hours` changes it): the oplog entry written on each successful election (`{op: 'n', o: {msg: 'new primary'}}`), `term`, `primary` (which member), `source` (the evidence for it), `untilNext` (time until the next primary change) |

Below, a 3-member replica set where `db1` has priority 2. `db1` stalled for a while (`docker pause`) and `db3` was elected; once `db1` came back and caught up, it took the primary back on priority:

```
> mt.elections({history: true})
-- rs.status(); rs.conf(); db.serverStatus().electionMetrics; getLog global; local.oplog.rs.find({ts: {$gte: Timestamp(1795534836, 0)}, op: 'n', 'o.msg': 'new primary'})
            set: rs
          state: PRIMARY
           term: 3
        primary: db1:27017
      electedAt: 2026-11-25 15:39:27
     primaryFor: 1m 5s
         voters: 3 voting, 2 votes needed to elect
electionTimeout: 10s
         uptime: 4m 2s

── last election (this primary was elected) ──
              elected: 2026-11-25 15:39:27.748
                 term: 3
               reason: priorityTakeover — higher priority than the primary, took over once caught up
         priorPrimary: db3:27017
          votesNeeded: 2
             priority: 2
           catchUpOps: 0
        writableAfter: 19 ms
majorityWritableAfter: 29 ms

── elections this member called since startup ──
+------------------+--------+------------+-----------------------------------------------------------------------+
| cause            | called | successful | meaning                                                               |
+------------------+--------+------------+-----------------------------------------------------------------------+
| electionTimeout  |      1 |          1 | no primary seen (down, stuck, network cut, or a new or restarted set) |
| priorityTakeover |      1 |          1 | higher priority than the primary, took over                           |
| catchUpTakeover  |      0 |          0 | newer data while the new primary was catching up                      |
| stepUpCmd        |      0 |          0 | got replSetStepUp: a handover on step-down, or by hand                |
| freezeTimeout    |      0 |          0 | stood after rs.freeze() ran out                                       |
+------------------+--------+------------+-----------------------------------------------------------------------+
5 rows in set
             catchUps: 2 (2 already up to date, 0 caught up, 0 skipped, 0 timed out, 0 failed)
stepDownsByHigherTerm: 1

── primary changes in the last 24 hours (successful elections recorded in the oplog, newest first) ──
+-------------------------+------+-----------+--------------+----------------+
| time                    | term | primary   | source       | untilNext      |
+-------------------------+------+-----------+--------------+----------------+
| 2026-11-25 15:39:27.767 |    3 | db1:27017 | status       | 1m 5s (so far) |
| 2026-11-25 15:39:13.525 |    2 | db3:27017 | priorPrimary | 14s            |
| 2026-11-25 15:36:44.373 |    1 |           |              | 2m 29s         |
+-------------------------+------+-----------+--------------+----------------+
3 rows in set
Note: elections this member called and won because it saw no primary for a while: 1. A newly created set or a restart of the whole set counts here too; otherwise the primary went down, stalled or lost the network, so check the logs from then
Note: priority takeovers (a higher-priority member taking over once caught up): 1. One failure then means two primary changes; give members equal priority unless a fixed primary is needed
Note: step-downs of this member as primary on seeing a higher term: 1. Another member called an election while it was primary, possibly a network partition or a stall
```

- Reads `replSetGetStatus`, `replSetGetConfig`, `serverStatus().electionMetrics` and `getLog`. The last election, the vote and the counts by cause need late 4.0 versions or later; 3.6 shows the header and the primary changes only.
- The counts by cause only cover elections this member called, and reset on restart. `electionTimeout` also includes the election right after the set was created or fully restarted (the 1 for `db1` above is that one), so compare with the primary changes and the logs from then.
- The primary changes are off by default. When on, only the last `hours` hours (24 by default) of the oplog are scanned: `find` with a `ts` lower bound, oldest first, so the server jumps straight to the start (automatically from 4.4; 3.6 to 4.2 with `oplogReplay`). Measured: with 200,000 oplog entries and a bound at the newest 20,000, only those 20,000 were scanned. How many entries are examined grows with the write volume in that range, so use fewer `hours` on a busy primary. `hours: 0` scans the whole oplog (no usable index). Running it on a secondary (same oplog) keeps the load off the primary, but it still reads that secondary's disk and uses its cache, which can make it fall behind a little. Both use `maxTimeMS` (10 seconds by default), and on timeout nothing is listed; when the range asked for is longer than the oplog window, a note says when the oplog starts.
- Only successful elections are here: failed elections, dry runs, step-downs with no new primary and config changes are not in the oplog (this member's failed elections show in `called` / `successful`), nor is an entry that was rolled back, which is why this is called primary changes and not election history. `term` is the current term; each real election round adds 1 (failed ones too, dry runs not), so it is not a count of primary changes.
- The oplog has only the term and time, not the member: the current primary and the predecessor the primary remembers are filled in directly, others by matching the term in the log in memory (only the last 1024 lines; before 4.4 voters do not log vote requests), and left blank when nothing matches, like term 1 above.
- `source` says what each row is based on, keeping inference apart from direct evidence: `status` = the current primary; `priorPrimary` = the predecessor the primary remembers (`electionCandidateMetrics`); `log` = "Election succeeded" in the winner's own log; `vote` = the candidate this member voted yes for, which is an inference, since with more members another candidate may have won that term with a majority. The member index in a vote request refers to the config at that time, so it is not used when the config version has changed since (members added or removed), to avoid naming the wrong member.
- `untilNext` is the time until the next primary change, not how long that primary served: there may have been a stretch with no primary in between (a step-down with no one elected). The newest row says so far only when it is confirmed to still be the primary (same term); otherwise it says no later change is recorded and it is not the primary now.
- A note is printed at the end when the last election happened because the primary could not be reached, `w: 'majority'` writes took 10 seconds or more after an election, elections were called because no primary was seen, by priority takeover or catch-up takeover, catch-up did not finish (writes on the old primary that were not replicated may be rolled back; whether they were shows as rollback in that member's log), the member was pushed out as primary by a higher term, the primary changed 3 or more times in 24 hours (not counting the set's first election), or this is not the primary (the details of the last election are only there).
- Replica sets only; on a standalone server or a mongos it prints a one-line explanation. An arbiter has no oplog, so no primary changes there. For the election timeout and priorities in the configuration see `mt.rsconf()`.

### mt.concern(): read and write concern at each level

Read and write concern can be set at several levels: the server default, the replica set configuration, the connection string, and each operation. `mt.concern()` lists them from top to bottom, plus how often each level was actually used since startup, to see what applications really use. Like checking semi-sync replication settings and the transaction isolation level in MySQL.

```js
mt.concern()
```

| Part | Meaning |
|---|---|
| header | `defaultWriteConcern` / `defaultReadConcern`: the server's default read and write concern, with where they come from in brackets: `global` (set with `setDefaultRWConcern`), `implicit` (never set, the implicit default, 5.0+), `getLastErrorDefaults` (the replica set's default write concern before 4.4), or built-in default. Also when they were set, custom write concern modes and `writeConcernMajorityJournalDefault` |
| this connection | this shell's write concern, read concern and read preference; mongosh takes `w`, `readConcernLevel` and `readPreference` from the connection string |
| write concerns used | per write operation since startup: how many used `majority`, `w: number` and tags, and how many set none; from 5.0 also whether those took the global default (`default`) or the implicit one (`implicit`) |
| read concerns used | per read concern level since startup; from 5.0 split into outside and inside transactions |
| running operations | operations that set their own read or write concern; hidden when there are none |

Below is a MongoDB 7.0 replica set with an arbiter (`db1` started with write concern counts on). The order service has `w=majority` in its connection string; an old report service sets nothing and gets the implicit `w: 1`; a tracking batch job uses `w: 0`; a reconciliation job reads with `snapshot` in transactions:

```
> mt.concern()
-- db.adminCommand({getDefaultRWConcern: 1}); rs.conf(); db.getMongo() write / read concern, read preference; serverStatus().opWriteConcernCounters / readConcernCounters; currentOp
   defaultWriteConcern: {w: 1} (implicit)
    defaultReadConcern: {level: local} (implicit)
majorityJournalDefault: true

── this connection (this shell) ──
  writeConcern: not set; the server default applies
   readConcern: not set; the server default applies
readPreference: primary

── write concerns used (since startup) ──
+--------+----------+-----+-------+------------------+
| op     | majority | w:0 | unset | unsetUsed        |
+--------+----------+-----+-------+------------------+
| insert |      120 |  80 |   307 | implicit w:1 307 |
| update |       40 |   0 |     0 |                  |
| delete |        0 |   0 |     1 | implicit w:1 1   |
+--------+----------+-----+-------+------------------+
3 rows in set

── read concerns used (since startup) ──
+-------------+-------+-----------+----------+----------+--------------+-------+--------------------+
| scope       | local | available | majority | snapshot | linearizable | unset | unsetUsed          |
+-------------+-------+-----------+----------+----------+--------------+-------+--------------------+
| outside txn |     9 |         0 |       81 |        0 |            0 |   165 | implicit local 165 |
| in txn      |     0 |           |        0 |        5 |              |     0 |                    |
+-------------+-------+-----------+----------+----------+--------------+-------+--------------------+
2 rows in set
Note: with 1 arbiter(s) the implicit default write concern is w: 1: acknowledged writes can be rolled back if the primary fails; set one explicitly with setDefaultRWConcern (with majority, writes cannot be acknowledged while a data-bearing member is down)
Note: 80 writes used w: 0: they wait for no acknowledgement, so the application never learns if they failed
```

- Write concern counts need 4.4+ and mongod started with `--setParameter reportOpWriteConcernCountersInServerStatus=true`; it cannot be changed at runtime, and without it that part prints one line.
- From 5.0, with no default write concern set the implicit default applies: `w: 1` when there are arbiters and the data-bearing voting members are no more than the voting majority (half the voting members rounded down, plus 1), as in PSA or PSSA; otherwise `w: majority`, as in PSSSA or a set without arbiters. What is shown is what the server returns (`getDefaultRWConcern`), not worked out here. With `w: 1`, acknowledged writes can be rolled back if the primary fails; a note says so.
- The legacy mongo shell ignores read and write concern options in the connection string; set them with `db.getMongo().setWriteConcern()` and the like.
- A note is printed at the end when the implicit default write concern is `w: 1` (arbiters), there were `w: 0` writes, or `writeConcernMajorityJournalDefault` is false.

### mt.flow(): flow control

When secondaries cannot keep up, the primary throttles writes itself (flow control, 4.2+) so the majority commit point does not fall further and further behind. When writes suddenly slow down while the primary's own CPU and disk are not busy, check whether this is throttling them. Like flow control in MySQL Group Replication.

```js
mt.flow()                // samples twice 1 second apart, wait time per second
mt.flow({interval: 0})   // one read, totals since startup only
```

| Field | Meaning |
|---|---|
| `state` | this node's state; flow control only acts on the primary |
| `enabled` / `isLagged` | whether it is on, and whether it is throttling now (at the second sample) |
| `targetLag` / `threshold` | the target lag (`flowControlTargetLagSeconds`, 10 seconds by default), and the lag at which throttling starts (times `flowControlThresholdLagPercentage`, half by default) |
| `majorityLag` | how far the majority commit point is behind the primary |
| `rateLimit` | write tickets handed out per second while throttling; hidden otherwise |
| `waitMs/s` / `waitTotal` | between the two samples, milliseconds per second writes spent waiting for tickets (summed over writes, so it can exceed 1000; not the wait of each write); total time waited since startup |
| `laggedCount` / `laggedTime` | times throttling started since startup; how long the periods that ended lasted in total |
| `waitingOps` | operations waiting for a ticket now |
| members table | how many seconds each member is behind the primary (`lagSecs`), and whether it votes: voting members decide the majority commit point |
| operations held up | operations waiting or that waited for tickets: `waits` times waited, `waitMs` time waited in total; hidden when there are none |

Below is a two-member replica set on MongoDB 7.0: `db2` is `fsyncLock`'ed and stops applying the oplog while two programs keep writing on `db1`. Once the majority commit point is more than 5 seconds behind, throttling starts, and the two writes together wait almost 2 seconds per second:

```
> mt.flow()
-- db.serverStatus().flowControl; getParameter flowControl*; rs.status(); currentOp → waitingForFlowControl, flowControlStats; sampled twice 1 s apart, /s values are per second
      state: PRIMARY
    enabled: true
   isLagged: true
  targetLag: 10s
  threshold: 5s
majorityLag: 40.1s
  rateLimit: 117/s
   waitMs/s: 1937
  waitTotal: 56s
laggedCount: 1
 laggedTime: 0s
 waitingOps: 2

── how far each member is behind the primary ──
+-----------+-----------+-------+---------+------+
| name      | state     | votes | lagSecs | self |
+-----------+-----------+-------+---------+------+
| db1:27017 | PRIMARY   |     1 |       0 | *    |
| db2:27017 | SECONDARY |     1 |      40 |      |
+-----------+-----------+-------+---------+------+
2 rows in set

── operations held up by flow control ──
+-------+------+--------+-------------+-----------------+---------+-------+--------+
| opid  | secs | op     | ns          | client          | waiting | waits | waitMs |
+-------+------+--------+-------------+-----------------+---------+-------+--------+
| 93426 |    0 | update | shop.stock  | 127.0.0.1:48040 | true    |     1 |      0 |
| 93427 |    0 | insert | shop.orders | 127.0.0.1:48008 | true    |     1 |      0 |
+-------+------+--------+-------------+-----------------+---------+-------+--------+
2 rows in set
Note: throttling now: the majority commit point is 40.1s behind, more than 5s; the primary hands out only 117 write tickets per second. Voting members behind: db2:27017 (40s). During the sample, writes waited 1937 ms per second for tickets (summed over writes)
```

- The server keeps no count of waits overall; the number of waits is per operation (`flowControlStats` in `currentOp`). Slow query log lines and the profiler also have `flowControl` figures per operation.
- Common causes: a voting secondary on a slow machine (disk, CPU), a slow network, a long operation or `fsyncLock` on a secondary.
- `isLagged` is the state at the second sample and `waitMs/s` covers the time between the samples, so read them separately: while throttling, writes are not necessarily waiting (there may be no writes), and when not throttling some may just have waited (throttling ended mid-sample).
- A note is printed at the end when this is not the primary, flow control is off, it is throttling now (listing voting members more than `threshold` behind, and whether writes waited for tickets while sampling), writes waited for tickets while sampling but throttling had ended by the second sample, or it has throttled since startup.
- Replica sets only; on a standalone or a mongos it prints one line.

### mt.initialSync(): initial sync progress

A new member, or one whose data was wiped, first copies all the data (initial sync), staying in STARTUP2 meanwhile. When STARTUP2 goes on for a long time or the disk keeps growing, this shows how far it has got. Like the progress of MySQL's CLONE plugin (`performance_schema.clone_status`).

```js
mt.initialSync()                 // run on the member that is syncing
mt.initialSync({interval: 10})   // sample 10 s more: disk, buffer, copy and apply rates, how long the disk lasts, any progress
mt.initialSync({all: true})      // every collection, not only the ones being copied
```

Connect to the member that is syncing (`mongosh "mongodb://host:port/?directConnection=true"`). On other members it only lists who is in initial sync.

| Field | Meaning |
|---|---|
| `phase` | the step it is at: preparing, copying data (the collections being copied), applying the oplog from while it copied, this attempt done and finishing up, finished, or the sync source cannot be reached |
| `syncSource` | the member it copies from |
| `copied` / `remaining` | data copied / total, and the estimated time left (4.2+) |
| `databases` / `collections` | databases and collections copied / total |
| `oplogStart` / `oplogEnd` / `appliedOps` | the oplog range to catch up on, and how many entries were applied |
| `oplogBuffer` | oplog entries in `local.temp_oplog_buffer` not applied yet: writes on the sync source during the copy are kept here; the size is logical, with the size on disk in parentheses |
| `disk` | when this member is doing initial sync: used / total of the file system `local` is on (`fsUsedSize` / `fsTotalSize` from `dbStats`; in STARTUP2 only `local` can run `dbStats`) |
| `diskGrowth/s` / `bufferGrowth/s` / `copied/s` / `appliedOps/s` | with `interval`: how fast the file system and the oplog buffer grow, how much is copied per second (bytes from 4.4, documents before: `copiedDocs/s`), oplog entries applied per second |
| `diskRunway` / `progress` | how long the disk lasts at this rate (an estimate); `progress` is `progressing`, `NO_PROGRESS_OBSERVED` (nothing seen in this window) or `PHASE_CHANGED` (the phase changed, not judged) |
| `failedAttempts` | attempts of this initial sync that failed / the most allowed |
| `unreachable` | time the sync source could not be reached (4.4+) |
| `sinceStartup` | initial syncs completed, attempts failed and initial syncs failed since this node started |
| databases / collections being copied | status, collections, documents, data size (4.2+), percent, seconds taken |
| attempts so far | each attempt's seconds, result (why it failed) and sync source |

Below, on MongoDB 7.0, a new member `db4` is in initial sync, part way through `shop.c2` (held at this step with a failpoint), with `interval: 10`. Writes keep coming in on the primary and pile up in the oplog buffer (about 150 KB a second); nothing was copied in these 10 seconds, so it is `NO_PROGRESS_OBSERVED`:

```
> mt.initialSync({interval: 10})
-- db.adminCommand({replSetGetStatus: 1, initialSync: 1}).initialSyncStatus; serverStatus().metrics.repl.initialSync; local.temp_oplog_buffer; local dbStats; sampled twice 10 s apart, /s values are per second
         state: STARTUP2
         phase: copying data: shop.c2
    syncSource: db3:27017
        method: logical
       started: 2026-11-29 17:44:44.558
       elapsed: 34s
        copied: 24.4 MB / 86.5 MB (28.2%)
     remaining: ~1m 26s
     databases: 3 / 4
   collections: 13 / 17
    oplogStart: 2026-11-29 17:44:44
    appliedOps: 0
   oplogBuffer: 5946 ops, 4.9 MB (168.0 KB on disk)
failedAttempts: 0 / 10
  sinceStartup: completed 0, failedAttempts 0, failures 0
          disk: 35.0 GB / 81.2 GB used (43.1%), the file system local is on
  diskGrowth/s: -8.6 MB
bufferGrowth/s: 153.0 KB
      copied/s: 0 B
  appliedOps/s: 0
      progress: NO_PROGRESS_OBSERVED

── databases ──
+--------+---------+-------------+-------------------+------+
| db     | status  | collections | size              | secs |
+--------+---------+-------------+-------------------+------+
| admin  | done    | 2 / 2       |     229 B / 229 B |    0 |
| app    | done    | 1 / 1       |   8.4 MB / 8.4 MB |    0 |
| config | done    | 10 / 10     |     332 B / 332 B |    0 |
| shop   | copying | 0 / 4       | 16.0 MB / 19.5 MB |   34 |
+--------+---------+-------------+-------------------+------+
4 rows in set

── collections being copied ──
+---------+---------+---------------+-------------------+-------+---------+------+
| ns      | status  | docs          | size              | pct   | indexes | secs |
+---------+---------+---------------+-------------------+-------+---------+------+
| shop.c2 | copying | 16384 / 20000 | 16.0 MB / 19.5 MB | 81.9% |       1 |   34 |
+---------+---------+---------------+-------------------+-------+---------+------+
1 row in set
Note: NO_PROGRESS_OBSERVED: no progress seen in these 10 seconds (nothing copied while copying, or nothing applied while the buffer has entries). It covers only this window and does not mean it is stuck; sample longer and check the load on the sync source and on this machine
Note: diskGrowth is the whole file system, so other writes on it (logs, other processes) count too
```

- STARTUP2 that never ends: look at `phase` and the collections being copied first; a rising `failedAttempts` means it keeps failing and starting over, with the reasons under attempts so far.
- A disk that keeps growing: besides the data being copied, writes on the sync source during the copy are kept in `local.temp_oplog_buffer` and applied only after the copy; with many writes and a slow copy it keeps growing, and a note is printed above 1 GB.
- Will the disk last until the sync finishes: use `interval: 10`. A note when at this rate it fills within an hour (a tool threshold, every version), and when it fills before the server's estimate for the sync to finish (4.4+); both are estimates. 90% used or more is noted separately. `disk` is the file system `local` is on; `directoryPerDB`, `directoryForIndexes` and similar settings can put data elsewhere (noted when set); `diskGrowth` includes other writes on the same file system.
- `NO_PROGRESS_OBSERVED` covers only the window watched: nothing copied while copying, or nothing applied while the buffer has entries; it does not mean stuck. When the phase changed while sampling it shows `PHASE_CHANGED` and is not judged; when the sync retried, stopped or the file system size changed, those rates are dropped.
- On 3.6 `initialSyncStatus` stays after the sync finishes and shows as finished; from 4.2 it is gone once done, leaving only the `sinceStartup` counts.
- A note is printed at the end when attempts have failed (with the latest reason), the sync source cannot be reached now, the oplog buffer is over 1 GB, or other members are in initial sync.

### mt.shards(): sharded cluster

Like `sh.status()`, as two tables: the shards, and the chunk distribution of each sharded collection. Needs a mongos.

```js
mt.shards()          // balancer, shards, every sharded collection
mt.shards('shop')    // one database's sharded collections; a db object works too
```

With a database it reads only the chunks of that database's collections (using the `config.chunks` indexes), and the shard table counts only those. Without one it reads every chunk, so pass a database on clusters with many chunks.

| Field | Meaning |
|---|---|
| header | `balancer` (mode: `full` on, `off` off), `inRound` (whether a balancing round is running right now), `activeWindow` (only if set), `chunkSizeMB` (only if set), number of shards and sharded collections |
| `skew.size` / `docs` / `chunks` | max/min and max/avg across shards of data size, documents (6.0.3+) and chunks, with the number of shards counted in parentheses (draining shards excluded); `UNKNOWN` when it cannot be told, `—` when all are 0 |
| shards: `shard` / `host` | shard name, replica set address |
| `draining` | `true`: being drained after removeShard |
| `zones` | zones the shard belongs to |
| `chunks` / `size` | chunks on the shard; data size (6.0.3+, from `$shardedDataDistribution`) |
| `primaryFor` | databases whose primary shard it is (unsharded collections live there) |
| sharded collections: `ns` / `key` / `unique` / `noBalance` | collection, shard key, whether it is unique, whether automatic balancing is off (`sh.disableBalancing`) |
| `chunks` / `distribution` | total chunks; chunks per shard (with data size in parentheses on 6.0.3+) |
| `sizeSkew` / `chunkSkew` | max/avg of this collection across shards: by data size on 6.0.3+, by chunks before |
| `jumbo` / `orphans` | jumbo chunks; orphaned documents (6.0.3+, left behind by migrations and not yet deleted) |

Below is a MongoDB 7.0 cluster of 3 shards: the balancer is off, `sh3` is draining, `shop.orders` has just moved two chunks to `sh2`, leaving 2000 orphaned documents on `sh1` waiting to be cleaned up, and `shop.events` has automatic balancing turned off:

```
> mt.shards()
-- listShards, balancerStatus, config.settings / databases / collections / chunks, $shardedDataDistribution
          balancer: off
           inRound: false
            shards: 3
shardedCollections: 2
         skew.size: max/min 1, max/avg 1 (2 / 3 shards)
         skew.docs: max/min 1, max/avg 1 (2 / 3 shards)
       skew.chunks: max/min 1.5, max/avg 1.2 (2 / 3 shards)

── shards ──
+-------+------------------+----------+-------+--------+----------+------------+
| shard | host             | draining | zones | chunks | size     | primaryFor |
+-------+------------------+----------+-------+--------+----------+------------+
| sh1   | sh1/db-sh1:27017 |          |       |      4 | 134.8 KB | shop       |
| sh2   | sh2/db-sh2:27017 |          | EU    |      6 | 134.8 KB | crm        |
| sh3   | sh3/db-sh3:27017 | true     |       |      0 | 0 B      |            |
+-------+------------------+----------+-------+--------+----------+------------+
3 rows in set

── sharded collections ──
+-------------+-----------------+-----------+--------+------------------------------------+----------+---------+
| ns          | key             | noBalance | chunks | distribution                       | sizeSkew | orphans |
+-------------+-----------------+-----------+--------+------------------------------------+----------+---------+
| shop.orders | {customerId: 1} |           |      4 | sh1 2 (134.8 KB), sh2 2 (134.8 KB) |        1 | 2000    |
| shop.events | {_id: hashed}   | true      |      6 | sh1 2 (29 B), sh2 4 (58 B)         |     1.33 |         |
+-------------+-----------------+-----------+--------+------------------------------------+----------+---------+
2 rows in set
Note: the balancer is off: chunks are not migrated, so data can drift out of balance; turn it on with sh.startBalancer()
Note: sh3 draining (after removeShard): the shard cannot be removed until its chunks move off; nothing moves while the balancer is off
Note: skew counts only shards that are not draining (2 / 3): a draining shard is moving its data off and would pull the minimum down
Note: skew is how data is spread: sharded collections only, orphaned documents excluded, zone placement not considered; size is the uncompressed logical data size (ownedSizeBytes), not disk usage. It says nothing about read or write load skew and does not mean the balancer is broken; nothing here is judged abnormal. sizeSkew / chunkSkew in the collections table is max/avg for that collection. From 6.0.3 the balancer balances by data size, so uneven chunk counts are normal
```

- A note is printed at the end when the balancer is off, when a shard is draining, or when there are jumbo chunks.
- Since 6.0.3 the balancer balances data size per shard rather than chunk counts, so uneven chunk counts are not necessarily a problem; look at `size` and `skew.size`.
- `skew` only describes how data is spread: sharded collections only, orphaned documents excluded, and `size` is the uncompressed logical data size (`ownedSizeBytes`), not disk usage. Zone placement is not considered, it says nothing about read or write load skew or a broken balancer, and nothing is judged abnormal. A shard missing from the `$shardedDataDistribution` result counts as 0 when `config.chunks` also has no chunk of that collection on it; anything else that cannot be told is `UNKNOWN`.
- Chunks are matched to collections by uuid since 5.0 and by ns before; both are handled.
- Needs a mongos; on a mongod it prints a one-line explanation.

### mt.balancer(): balancer and chunk migrations

`sh.status()` only says how many migrations succeeded and failed in the last 24 hours; `mt.balancer()` lists each one: which collection, from which shard to which, which range, how many documents were copied, how long it took and whether it succeeded. Needs a mongos.

```js
mt.balancer()                      // migrations in the last 24 hours, newest first, up to 20
mt.balancer('shop.orders')         // one collection; a database name gives all its collections
mt.balancer({hours: 168, n: 0})    // every migration in the last 7 days
```

It reads at most the latest 20,000 records and says so when there are more.

| Field | Meaning |
|---|---|
| header | `balancer` (mode: `full` on, `off` off), `inRound` (whether a balancing round is running right now), `activeWindow` (only if set), `rounds` (balancer rounds in the period and chunks moved; only when `config.actionlog` has entries), `migrations` (count, how many succeeded and failed), `migrationRecords` (records in `config.migrations`), `noBalance` (collections with automatic balancing off) |
| collections excluded from balancing | collections with `noBalance: true` in `config.collections` and their shard keys (shown only if any) |
| migrating now | migrations in progress, from `config.migrations` (shown only if any) |
| `time` | when the migration ended |
| `from` / `to` | source and destination shard |
| `range` | chunk range (just the values when the shard key has one field) |
| `docs` / `size` | documents and bytes copied; not for failed migrations |
| `ms` | milliseconds from start to end |
| `result` | `success`; `aborted` (did not succeed); followed by the error message if there is one |

On MongoDB 7.0, after two chunks of `shop.orders` moved to `sh2` and a manual move to the draining `sh3` was aborted; `shop.events` has automatic balancing turned off:

```
> mt.balancer()
-- balancerStatus; config.settings / migrations / actionlog / changelog / collections {noBalance: true}
        balancer: off
         inRound: false
      migrations: 3 (success 2, failed 1)
migrationRecords: 0
       noBalance: 1

── collections excluded from balancing (noBalance) ──
+-------------+---------------+
| ns          | key           |
+-------------+---------------+
| shop.events | {_id: hashed} |
+-------------+---------------+
1 row in set

── migrations in the last 24 hours ──
+-------------------------+-------------+------+-----+--------------+------+---------+-----+---------+
| time                    | ns          | from | to  | range        | docs | size    | ms  | result  |
+-------------------------+-------------+------+-----+--------------+------+---------+-----+---------+
| 2026-11-30 01:55:32.152 | shop.orders | sh1  | sh3 | 100 → 200    |      |         | 227 | aborted |
| 2026-11-30 01:55:18.909 | shop.orders | sh1  | sh2 | 300 → MaxKey | 1000 | 68.2 KB | 200 | success |
| 2026-11-30 01:55:18.694 | shop.orders | sh1  | sh2 | 200 → 300    | 1000 | 68.2 KB | 312 | success |
+-------------------------+-------------+------+-----+--------------+------+---------+-----+---------+
3 rows in set
Note: the balancer is off: chunks are not migrated, so data can drift out of balance; turn it on with sh.startBalancer()
Note: the balancer does not move chunks of noBalance collections (sh.disableBalancing); manual moveChunk and other migrations still work. If data is uneven, check whether this was intended; sh.enableBalancing() turns it back on
Note: migrations that did not succeed: 1; the reason is in the log of the source (from) shard primary; search for moveChunk
```

- Reads `config.changelog` (`moveChunk.start` / `commit` / `from` / `error`), `config.actionlog` and `config.migrations`, and runs `balancerStatus`.
- Manual `moveChunk` / `moveRange` are recorded too, not just the balancer's migrations.
- `config.changelog` is a 200 MB capped collection, so with many migrations older entries get overwritten.
- A note is printed at the end when the balancer is off, when it is off but migration records remain, when collections have automatic balancing off, when migrations did not succeed (the reason is in the source shard primary's log), or when balancer rounds failed.
- `balancer`, `inRound` and `migrationRecords` are three separate facts: on does not mean a round is running, and a round does not mean a migration is under way. `noBalance` only stops the balancer from moving that collection's chunks; manual `moveChunk` and other migrations still work.

### mt.dbs(): database sizes

Like `SHOW DATABASES`. It runs `listDatabases`, sorts by name and ends with the total. `disk` is disk usage (`sizeOnDisk`).

```
> mt.dbs()
-- db.adminCommand({listDatabases: 1})
+--------+----------+-------+
| name   | disk     | empty |
+--------+----------+-------+
| admin  |  80.0 KB | false |
| config | 168.0 KB | false |
| crm    |  40.0 KB | false |
| local  |   1.8 MB | false |
| shop   |   2.2 MB | false |
+--------+----------+-------+
5 rows in set
Total 4.2 MB
```

### mt.colls(): collection sizes

Like `SHOW TABLE STATUS`.

```js
mt.colls()          // current database
mt.colls('shop')    // another database; a db object works too
```

It runs `$collStats` for each collection (views are skipped) and sorts by `disk + indexDisk` (disk usage), largest first.

| Column | Meaning |
|---|---|
| `count` | Number of documents |
| `avgDoc` | Average logical size of a document: `logical / count` (`avgObjSize`). Through mongos it is the shards' totals divided, so weighted by count; empty for an empty collection |
| `logical` | Logical data size (uncompressed BSON) |
| `disk` | Disk space used by the data (compressed) |
| `indexes` | Number of indexes |
| `indexDisk` | Disk space used by the indexes |

```
> mt.colls()
-- db.getSiblingDB('shop').getCollectionInfos(); each: aggregate([{$collStats: {storageStats: {}}}])
+----------------+-------+--------+---------+----------+---------+-----------+
| name           | count | avgDoc | logical | disk     | indexes | indexDisk |
+----------------+-------+--------+---------+----------+---------+-----------+
| orders         | 20000 |  189 B |  3.6 MB | 964.0 KB |       4 |    1.2 MB |
| users          |     2 |   34 B |    68 B |  20.0 KB |       1 |   20.0 KB |
| system.profile |     5 | 1.4 KB |  7.0 KB |   4.0 KB |       0 |       0 B |
+----------------+-------+--------+---------+----------+---------+-----------+
3 rows in set
```

### mt.desc(): field structure of a collection

Like MySQL's `DESC t`. MongoDB has no fixed schema, so it samples documents and shows what type each field actually has and how many documents have it.

```js
mt.desc('orders')                          // orders in the current database, 1000 documents sampled
mt.desc('shop.orders', {sample: 10000})    // sample more to catch rare fields
mt.desc(db.orders, {depth: 1})             // top-level fields only
```

The lines on top describe the collection: type (collection / view / timeseries / capped / clustered), document count, `avgDoc` (average document size of the whole collection, from `$collStats`), documents sampled, `sampledAvg` / `sampledBytes` (average size of the sampled documents and how much was read in all), validator, collation and indexes. The collection's and the sample's averages are listed apart and never mixed.

| Column | Meaning |
|---|---|
| `field` | Field path; nested documents as `customer.name`, fields in arrays of documents as `items.sku` |
| `types` | Types, with shares when there are several; arrays as `array<element types>` |
| `maxLen` | Array fields: the most items seen in one array (large arrays make documents big and updates slow); not shown when there are no arrays |
| `present` | Share of sampled documents that have the field |
| `example` | An example value |

```
> mt.desc('orders')
-- db.getSiblingDB('shop').getCollection('orders').aggregate([{$sample: {size: 1000}}]); getCollectionInfos; getIndexes
          ns: shop.orders
        type: collection
       count: 3000
      avgDoc: 221 B
     sampled: 1000
  sampledAvg: 221 B
sampledBytes: 215.8 KB
     indexes: _id_, status_1_createdAt_-1, customer.name_1
+---------------+-----------------------+--------+---------+--------------------------+
| field         | types                 | maxLen | present | example                  |
+---------------+-----------------------+--------+---------+--------------------------+
| _id           | objectId              |        |  100.0% | 6b0afba9606f3f7e1fa0154b |
| orderNo       | string                |        |  100.0% | SO2730                   |
| status        | string                |        |  100.0% | NEW                      |
| amount        | decimal 88%, null 13% |        |  100.0% | 65.5                     |
| customer      | object                |        |  100.0% |                          |
| customer.name | string                |        |  100.0% | c30                      |
| customer.vip  | bool                  |        |  100.0% | true                     |
| items         | array<object>         |      4 |  100.0% |                          |
| items.sku     | string                |        |  100.0% | A3                       |
| items.n       | number                |        |  100.0% | 1                        |
| createdAt     | date                  |        |  100.0% | 2024-01-31 06:00:00      |
| coupon        | string                |        |   24.2% | VIP2                     |
| tags          | array<string>         |      3 |    8.7% | [x]                      |
+---------------+-----------------------+--------+---------+--------------------------+
13 rows in set
```

- Plain collections are sampled with `$sample`, which reads random positions instead of scanning; rare fields may be missed, so raise `sample`.
- When the sample is 5% or more of the collection, `$sample` scans and sorts the whole collection; if the collection has more than 100,000 documents or more than 64 MB of data, it does not run, suggests a count under 5%, and needs `{force: true}` to go ahead. The count alone is not enough: sampling 1000 of 3000 documents of 1 MB scans and sorts 3 GB (and fails on 3.6, past the 100 MB sort memory limit).
- Sampled documents are read one by one and reading stops at `maxBytes` (64 MB by default, `0` = no limit); the note under the table says how many were analysed: with big documents 1000 can be several GB to read on the server, send over the network and keep in the shell's memory. Measured with 3000 documents of 1 MB: by default it stopped at 64.9 MB (68 documents).
- On views and time series collections `$sample` scans everything (measured on 7.0: sampling 1000 from a view read all 50,000 underlying documents, and a time series collection read all 833,000 buckets), so the first `sample` documents are read instead, with a note that they are not random. When a view's pipeline (or a view it is built on) has `$group`, `$sort` or another stage that needs all its input, even the first few documents need the whole pipeline, so it does not run and suggests `{force: true}` or the underlying collection.
- Fields are ordered by their average position in the documents, children right after their parent.
- `$sample` favours large documents (measured in [mt.bigdocs()](#mtbigdocs-large-documents-in-a-collection)): when large and small documents have different fields, `present` leans toward the large ones.
- `number` covers int and double (the shell cannot tell them apart); `long` and `decimal` are listed separately. A field with several types (like `amount` above, null in 13% of documents) is often a hint of a data problem.

### mt.bigdocs(): large documents in a collection

Whether a collection has unusually large documents, and roughly how large. It only samples and never scans the collection.

```js
mt.bigdocs('orders')                       // sample 200 documents for the size distribution (p50, p95, largest) and the 10 largest
mt.bigdocs('orders', {sample: 1000})       // sample more
mt.bigdocs('orders', {minKB: 512})         // list only sampled documents of 512 KB or more
```

The header shows what reading the sample was estimated to cost from the average size (`estimatedReadBytes`) apart from what the sampled documents actually add up to (`sampledDocBytes`); with a long tail of large documents the latter is much larger. Below it, how many sampled documents fall in 0–16 KB, 16–64 KB, 64–256 KB, 256 KB–1 MB, 1–8 MB and 8–16 MB, and the largest `_id`s, with those over 8 MB marked (the document limit is 16 MB).

This collection has 8000 documents, most of them 2 KB, with 250 of 300 KB and 50 of 2 MB, written in shuffled order:

```
> mt.bigdocs('events')
-- db.getSiblingDB('shop').getCollection('events').aggregate([{$sample: {size: 200}}, {$project: {_id: 1, size: {$bsonSize: '$$ROOT'}}}])
                ns: shop.events
             count: 8000
            avgDoc: 27.5 KB
           sampled: 200
          maxBytes: 32.0 MB
estimatedReadBytes: 5.4 MB
   sampledDocBytes: 15.1 MB
        sampledAvg: 77.5 KB
               p50: 2.0 KB
               p95: 300.0 KB
         sampleMax: 2.0 MB

── size distribution (of the sample) ──
+-------------+------+------+
| range       | docs | %    |
+-------------+------+------+
| 0–16 KB     |  153 | 76.5 |
| 16–64 KB    |   16 |    8 |
| 64–256 KB   |    0 |    0 |
| 256 KB–1 MB |   28 |   14 |
| 1–8 MB      |    3 |  1.5 |
| 8–16 MB     |    0 |    0 |
+-------------+------+------+
6 rows in set

── largest sampled documents ──
+------+----------+
| _id  | size     |
+------+----------+
| 1623 |   2.0 MB |
| 3041 |   2.0 MB |
| 6407 |   2.0 MB |
| 2537 | 300.0 KB |
| 3883 | 300.0 KB |
| 6703 | 300.0 KB |
| 3485 | 300.0 KB |
| 2536 | 300.0 KB |
| 3157 | 300.0 KB |
| 4669 | 300.0 KB |
+------+----------+
10 rows in set  (showing the first 10 of 200 rows)
Note: the sample average (77.5 KB) is 2.8 times the collection average (27.5 KB): $sample favours large documents, so the distribution, p50 and p95 above are skewed upward; good for finding large documents, not for estimating how many there are
Note: sampleMax and p95 are of the sample only, not the largest in the collection; a sample can miss a few rare large documents, so sample more or query by condition
```

- **Only a sample**: `sampleMax` and `p95` are of the sample only, so a few rare large documents may be missed; sample more or query by condition.
- **`$sample` favours large documents**: it uses WiredTiger's random cursor. Measured on 8.0, in a collection where documents of 300 KB or more are 3.7%, about 15% of the sample were that large when written in shuffled order, and about 35% when written in order of size. In the example above the sample average is over 4 times the collection average (`avgDoc` from `$collStats`), and the distribution, p50 and p95 run high. So it is good for **finding** large documents, not for estimating their share; when the two averages differ a lot, a note says so.
- **How much it reads**: 200 documents by default, but at most `maxBytes` (32 MB by default) ÷ the average size. An average cannot bound what is actually read, so it stops once the sample adds up to `maxBytes` (reading at most one batch more), and says so under the table; what the server already read cannot be undone. From 4.4 the server sizes documents with `$bsonSize` and sends back only `_id` and size (it still reads the documents), 10 per batch; before 4.4 documents are read back and sized in the shell.
- The `$sample` checks are those of `mt.desc()`: views and time series collections take the first few documents by default; sampling 5% or more of a large collection is refused.
- For array lengths, see the `maxLen` column of `mt.desc()`.

### mt.frag(): reusable disk space

Like `DATA_FREE` in MySQL's `information_schema.TABLES`: after deleting a lot of data, which collections have space in their files that can be reclaimed.

```js
mt.frag()          // current database
mt.frag('shop')    // another database; a db object works too
```

WiredTiger does not shrink files when data is deleted; the freed blocks stay in the file for later writes. It runs `$collStats` for each collection and reads `wiredTiger['block-manager']['file bytes available for reuse']`, for indexes too; rows are sorted by reusable data plus indexes, most first, and the last line is the total.

| Column | Meaning |
|---|---|
| `disk` | Size of the data file on disk |
| `reusable` | Space in it that can be reused |
| `pct` | Reusable as a share of the data file |
| `indexDisk` / `indexReusable` | Size of the index files on disk and reusable space in them |

```
> mt.frag('shop')
-- db.getSiblingDB('shop').getCollectionInfos(); each: aggregate([{$collStats: {storageStats: {}}}]) → wiredTiger['block-manager']
+----------------+---------+----------+-------+-----------+---------------+
| name           | disk    | reusable | pct   | indexDisk | indexReusable |
+----------------+---------+----------+-------+-----------+---------------+
| orders         |  2.0 MB | 956.0 KB | 46.0% |    3.6 MB |        1.2 MB |
| system.profile | 20.0 KB |      0 B |  0.0% |       0 B |           0 B |
| users          | 20.0 KB |      0 B |  0.0% |   20.0 KB |           0 B |
+----------------+---------+----------+-------+-----------+---------------+
3 rows in set
Total reusable 2.1 MB (data 956.0 KB, indexes 1.2 MB)
```

- New writes use the reusable space first. To give it back to the operating system, run `compact` on the collection (it no longer blocks reads and writes since 4.4, but it does use I/O), or resync a secondary from scratch.
- The numbers are as of WiredTiger's last checkpoint (every 60 seconds by default), so data you just deleted takes a moment to show up.

### mt.idx(): indexes

Like `SHOW INDEX FROM t`.

```js
mt.idx('orders')          // orders in the current database
mt.idx('shop.orders')     // another database
mt.idx(db.orders)         // a collection object
```

It uses `getIndexes()` for the definitions, `$indexStats` for usage and `$collStats` for each index's size.

| Column | Meaning |
|---|---|
| `name` | Index name |
| `key` | Index key |
| `disk` | Disk usage |
| `ops` | Times queries used it since `since`; an index that stays at 0 may be worth dropping |
| `since` | When counting started (reset when mongod restarts or the index is rebuilt) |
| `options` | `unique`, `sparse`, `ttl=seconds`, `partial=filter`, `hidden`, `collation=locale` |

```
> mt.idx('orders')
-- db.getSiblingDB('shop').getCollection('orders').getIndexes(); aggregate([{$indexStats: {}}])
+-----------------------+----------------------------+----------+-----+-------------------------+----------------+
| name                  | key                        | disk     | ops | since                   | options        |
+-----------------------+----------------------------+----------+-----+-------------------------+----------------+
| _id_                  | {_id: 1}                   | 508.0 KB |   6 | 2026-11-22 10:33:40.712 |                |
| orderNo_1             | {orderNo: 1}               | 248.0 KB |   1 | 2026-11-22 10:33:40.948 | unique         |
| status_1_createdAt_-1 | {status: 1, createdAt: -1} | 232.0 KB |  32 | 2026-11-22 10:33:41.037 |                |
| ttl_createdAt         | {createdAt: 1}             | 232.0 KB |   0 | 2026-11-22 10:33:41.121 | ttl=315360000s |
+-----------------------+----------------------------+----------+-----+-------------------------+----------------+
4 rows in set
```

### mt.unusedIdx(): unused indexes

Like MySQL's `sys.schema_unused_indexes`: indexes that no query has used, candidates for dropping to save disk, cache and write time.

```js
mt.unusedIdx()              // every user database (admin, local and config are skipped)
mt.unusedIdx('shop')        // one database only; a db object works too
mt.unusedIdx({days: 30})    // only indexes counted for 30+ days (default 7); 0 lists new ones too
```

It runs `$indexStats` for each collection and lists indexes whose `accesses.ops` is 0 and whose counting started (`since`) at least 7 days ago, largest on disk first. Indexes that were just built or restarted have not been counted long enough; they are not listed, and a line under the table says how many there are. `node` on top is where the counts come from, `uptime` how long mongod has been running.

| Column | Meaning |
|---|---|
| `ns` / `index` / `key` | database.collection, index name, index key |
| `disk` | Disk space the index takes, i.e. what dropping it would save |
| `since` | When counting started (mongod startup or when the index was built) |
| `options` | `unique`, `ttl=seconds`, `partial=filter`, `sparse`, `hidden`, `collation=locale`, `shardKey` (starts with the shard key; sharding needs it, it cannot be dropped) |

```
> mt.unusedIdx({days: 0})
-- every user db: each collection getIndexes() + aggregate([{$indexStats: {}}]) → accesses.ops = 0
  node: db1
uptime: 18s
+-------------+-----------------+---------------------+----------+-------------------------+----------------+
| ns          | index           | key                 | disk     | since                   | options        |
+-------------+-----------------+---------------------+----------+-------------------------+----------------+
| shop.orders | ttl_createdAt   | {createdAt: 1}      | 232.0 KB | 2026-11-23 01:29:50.315 | ttl=315360000s |
| shop.orders | customer.name_1 | {customer.name: 1}  | 168.0 KB | 2026-11-23 01:29:50.179 |                |
| shop.orders | status_1        | {status: 1}         | 116.0 KB | 2026-11-23 01:29:49.921 |                |
| shop.users  | email_1_name_1  | {email: 1, name: 1} |  20.0 KB | 2026-11-23 01:29:50.609 |                |
+-------------+-----------------+---------------------+----------+-------------------------+----------------+
4 rows in set
counts are from this node db1 only: an index used only by secondary reads shows 0 here too; check every replica set member
once no member uses it, db.coll.hideIndex('name') and watch for a while before dropIndex
```

Before dropping one, check:

- **Has it been counting long enough?** Counts reset when mongod restarts or the index is rebuilt, so each index is judged by its own `since`, 7 days by default. For monthly or yearly reports, `{days: 30}` or longer is safer.
- **Check every member.** Counts are per node; with reads on secondaries, those queries are counted only there. A line under the table names the node the counts come from; run it on each member. Through mongos the counts come from the node each shard routed to (usually the primary).
- **`unique` indexes** enforce uniqueness even if no query uses them, and **`ttl` indexes** drive expiry; do not drop those.
- **Shard key indexes** (`shardKey` in `options`) are needed by sharding and cannot be dropped. The shard key is read from `config.collections` through mongos and from `config.cache.collections` on a shard's mongod.
- When unsure, hide it first with `db.orders.hideIndex('status_1')` (4.4+) and watch for a while; `unhideIndex` brings it back if queries slow down. That is safer than dropping it. The last line under the table gives this advice for your version.
- The `_id_` index cannot be dropped and is not listed.

### mt.dupIdx(): redundant indexes

Like MySQL's `sys.schema_redundant_indexes`: an index whose key is a leading prefix of another index's key (same fields, same directions). Whatever `{status: 1}` can do, `{status: 1, createdAt: -1}` can do too, so the former is redundant.

```js
mt.dupIdx()          // every user database (admin, local and config are skipped)
mt.dupIdx('shop')    // one database only; a db object works too
```

| Column | Meaning |
|---|---|
| `ns` / `index` / `key` | The redundant index |
| `disk` | Disk space it takes |
| `coveredBy` / `coveredKey` | The index that can replace it; the one with the shortest key if there are several |

```
> mt.dupIdx()
-- every user db: each collection getIndexes() → key is a prefix of another index
+-------------+----------+-------------+----------+-----------------------+----------------------------+
| ns          | index    | key         | disk     | coveredBy             | coveredKey                 |
+-------------+----------+-------------+----------+-----------------------+----------------------------+
| shop.orders | status_1 | {status: 1} | 116.0 KB | status_1_createdAt_-1 | {status: 1, createdAt: -1} |
+-------------+----------+-------------+----------+-----------------------+----------------------------+
1 row in set
```

To avoid false alarms, these are never reported:

- The prefix index is `unique`, `ttl`, `partial`, `sparse` or `hidden`: it does something extra, or is not in use anyway.
- The longer index is `partial` or `sparse`: it does not cover every document, so it cannot replace the other.
- The two indexes have different collations, or one is a special index such as `text`, `2dsphere` or `hashed`.
- Directions differ, e.g. `{d: -1}` and `{d: 1, e: 1}`.

Hiding a redundant index with `hideIndex` before dropping it is a good idea here too.

### mt.builds(): index builds in progress

Like watching the progress of MySQL online DDL (`ALTER TABLE ... ADD INDEX`): building an index on a big collection takes a while, so see which phase it is in and how far along it is.

```js
mt.builds()
```

It runs the `$currentOp` aggregation (with idle connections and internal threads) and picks the operations that are building indexes.

| Column | Meaning |
|---|---|
| `ns` / `index` / `key` | database.collection, index name, index key (comma-separated when several are built together) |
| `phase` | `scanning collection`, `inserting keys from external sorter into index` (writing the sorted keys into the index), `draining writes received during build` (applying writes that arrived during the build); `background` and similar on old versions |
| `done` / `total` / `pct` | Progress of the current phase; empty for phases that do not report progress |
| `secs` | Seconds it has been running |
| `opid` / `client` | Operation ID and the client that started the build |

```
> mt.builds()
-- db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}]) → msg /Index Build/ or command.createIndexes
+-------------+------------------------------+-----------------------------------+------------------------------------------+---------+---------+-------+------+------+---------------------+
| ns          | index                        | key                               | phase                                    | done    | total   | pct   | secs | opid | client              |
+-------------+------------------------------+-----------------------------------+------------------------------------------+---------+---------+-------+------+------+---------------------+
| shop.orders | customer.name_1_createdAt_-1 | {customer.name: 1, createdAt: -1} | inserting keys from external sorter i... | 1447924 | 3000000 | 48.3% |    4 | 1048 | 192.168.107.3:39170 |
+-------------+------------------------------+-----------------------------------+------------------------------------------+---------+---------+-------+------+------+---------------------+
1 row in set
```

- Since 4.4 indexes are built on a background thread while the client's `createIndexes` waits alongside; the two are shown as one row.
- A client `createIndexes` with no build thread shows as `waiting`: it either has not started yet (waiting for a lock, say) or has finished building and is waiting to commit (since 4.4 a majority of members must finish first).
- To stop one: since 4.4 drop it with `db.orders.dropIndex('name')`; on earlier versions use `db.killOp(opid)`.
- On a replica set, secondaries build the index too (at the same time since 4.4); connect to a secondary to see its progress.

### mt.conns(): where connections come from

Which machines, applications and drivers hold the most connections, and whether they are reading or writing right now. Like MySQL's `PROCESSLIST GROUP BY host` / `program_name`.

```js
mt.conns()                      // by client IP
mt.conns({groupBy: 'app'})      // by appName, with how many IPs and which drivers
mt.conns({groupBy: 'driver'})   // by driver name and version: who still uses an old driver
mt.conns({longSecs: 60})        // count operations running 60 s or more as long (default 10)
mt.conns({all: true})           // list the client distribution even at enumLimit (10000 by default) current connections
mt.conns({enumLimit: 20000})    // the threshold for this call; mt.config({enumLimit: 20000}) sets it for the session
```

- The lines on top come from `db.serverStatus().connections`: `current` open connections, `available` how many more can be opened, `totalCreated` how many were opened since startup.
- The connection limit and its settings:
  - `limit`: the actual limit, `current + available`, with its source in parentheses: `net.maxIncomingConnections` is set; it is not set and the open-file limit decides; or it is set but capped by the open-file limit.
  - `used%`: how much of it is used. At the connections WARN threshold of `mt.check()` (80% by default) a note under the table says so.
  - `maxOpenFiles`: when the open-file limit decides, the open-file limit from `hostInfo()` (when it is there). Without `maxIncomingConnections` the conversion differs by version: with an open-file limit of 20480, measured 16384 on 3.6, 4.4, 5.0 and 8.0.4, 8192 on 7.0.48. So no formula is applied here; `current + available` is used as it is.
  - `rejected`: connections refused at the limit since startup, on versions that have the field (measured on 7.0.48 and 8.0.4).
  - `maxIncomingConnectionsOverride`, `reservedAdminThreads`: only when set; addresses in the former are not limited.
  - `ingressRateLimit`, `queuedForEstablishment`, `rateLimitRejected`: the connection establishment rate limiter, in later 7.0 and 8.0 patch releases (measured: on 7.0.48, not on 8.0.4), only when it is enabled.
  - The extra reads are `getCmdLineOpts`, `hostInfo` and `getParameter`, all L1, each only when needed.
  - How many connections each application opens is its driver's `maxPoolSize` × its instances, which the server cannot see.
- The table comes from the `$currentOp` aggregation with idle connections (returned in batches, so the 16 MB limit does not apply however many connections there are):
  - `conns`: connections, counted once per `connectionId`.
  - `active`: those running an operation, not counting `$currentOp` itself or driver heartbeat long-poll `hello`s.
  - `reads` / `writes` / `long`: among the running operations, the reads, the writes and those running `longSecs` or more. `op` query / getmore is a read and insert / update / remove a write; a command goes by its category (as in `mt.cmdstats()`), and an aggregate whose last stage is `$out` / `$merge` is a write. Operations that are neither (index builds, monitoring commands, ...) count as neither.
  - `apps` / `clients` / `drivers`: the appNames of these connections; grouped by app, how many IPs and which drivers.
- **Before enumerating**: at `enumLimit` current connections (10000 by default), or under pressure (cache, dirty data, tickets, lock queue or connections CRIT; 95% of the connection limit counts), only the header and the reason are shown and `$currentOp` is not run. `{all: true}` skips only the connection threshold; the pressure guard needs `{ignorePressure: true}`. A `$currentOp` timeout or missing privileges also shows the header and the reason. Reading the results stops at `budgetMs` and closes the cursor, and a note says how many records were counted.
- **On mongos**: it shows the incoming connections of that mongos, using `$currentOp` with `localOps: true` (4.0+), stated in the `scope` line at the top. Without `localOps` you would see the connections on the shards, whose sources are mongos itself and the config servers, and none of the application clients (measured on 4.0 and 7.0). A 3.6 mongos does not support `localOps`, so only the header and a note are shown, and the shard-side connections are not used instead.
- Driver details come from the `clientMetadata` the driver sends when it connects, present on idle connections on 3.6–8.0. A wrapped driver is joined with `|`; mongosh, for instance, shows as `nodejs|mongosh 7.5.0|2.14.2`.

On this 7.0 server `order-api` connects from 3 machines and is idle; `report` is running a slow query, and `batch-job` has a batch update that has run for over 10 seconds. `batch-job` and `ops-admin` use the old 4.4 mongo shell:

```
> mt.conns({groupBy: 'app'})
-- db.serverStatus().connections; getCmdLineOpts: net; hostInfo: maxOpenFiles; getParameter: ingressConnectionEstablishment*; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}])
     current: 29
   available: 8163
totalCreated: 154
       limit: 8192 (maxIncomingConnections not set; the open-file limit decides)
       used%: 0.4
maxOpenFiles: 20480
    rejected: 0
+----------------+-------+--------+-------+--------+------+---------+--------------------------------+
| app            | conns | active | reads | writes | long | clients | drivers                        |
+----------------+-------+--------+-------+--------+------+---------+--------------------------------+
| order-api      |    17 |      0 |     0 |      0 |    0 |       3 | nodejs|mongosh 7.5.0|2.14.2    |
| report         |     6 |      1 |     1 |      0 |    1 |       1 | nodejs|mongosh 7.5.0|2.14.2    |
| mongosh 2.14.2 |     4 |      0 |     0 |      0 |    0 |       1 | nodejs|mongosh 7.5.0|2.14.2    |
| batch-job      |     1 |      1 |     0 |      1 |    1 |       1 | MongoDB Internal Client 4.4.30 |
| ops-admin      |     1 |      0 |     0 |      0 |    0 |       1 | MongoDB Internal Client 4.4.30 |
+----------------+-------+--------+-------+--------+------+---------+--------------------------------+
5 rows in set
Note: with maxIncomingConnections not set, the limit comes from the mongod process's open-file limit (ulimit -n), converted differently by version (with an open-file limit of 20480, measured 16384 on 3.6, 4.4, 5.0 and 8.0.4, 8192 on 7.0.48); raise ulimit -n first to raise it
Note: active / reads / writes / long count only operations running right now ($currentOp itself and driver heartbeat long-polls excluded); long means running 10 s or more (longSecs); operations that are neither reads nor writes (index builds, monitoring commands, ...) count as neither
```

```
> mt.conns({groupBy: 'driver'})
-- db.serverStatus().connections; getCmdLineOpts: net; hostInfo: maxOpenFiles; getParameter: ingressConnectionEstablishment*; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}])
     current: 29
   available: 8163
totalCreated: 158
       limit: 8192 (maxIncomingConnections not set; the open-file limit decides)
       used%: 0.4
maxOpenFiles: 20480
    rejected: 0
+--------------------------------+-------+--------+-------+--------+------+-----------------------------------+
| driver                         | conns | active | reads | writes | long | apps                              |
+--------------------------------+-------+--------+-------+--------+------+-----------------------------------+
| nodejs|mongosh 7.5.0|2.14.2    |    27 |      1 |     1 |      0 |    1 | order-api, report, mongosh 2.14.2 |
| MongoDB Internal Client 4.4.30 |     2 |      1 |     0 |      1 |    1 | batch-job, ops-admin              |
+--------------------------------+-------+--------+-------+--------+------+-----------------------------------+
2 rows in set
Note: with maxIncomingConnections not set, the limit comes from the mongod process's open-file limit (ulimit -n), converted differently by version (with an open-file limit of 20480, measured 16384 on 3.6, 4.4, 5.0 and 8.0.4, 8192 on 7.0.48); raise ulimit -n first to raise it
Note: active / reads / writes / long count only operations running right now ($currentOp itself and driver heartbeat long-polls excluded); long means running 10 s or more (longSecs); operations that are neither reads nor writes (index builds, monitoring commands, ...) count as neither
```

### mt.pool(): outgoing connection pools

`mt.conns()` shows connections coming in from clients; `mt.pool()` shows the ones this node opens to others: mongos to the shards and config servers, or mongod to other members. It is like ProxySQL's `stats_mysql_connection_pool`, runs `connPoolStats`, and works on both mongos and mongod.

```js
mt.pool()                  // per target host
mt.pool({all: true})       // per pool as well (task executors, ShardRegistry, ReplNetwork...)
mt.pool({interval: 10})    // sample again 10 s later: created, checked out and slow waits per second
```

| Field | Meaning |
|---|---|
| header | totals over all pools; on 7.0+ also `leased`, `wasNeverUsed`, `acquired` (connection checkouts) and `slowWaits`; `replicaSetMatchingStrategy` (4.4+) |
| pool settings (sharded clusters only) | a block under the header: the `MinSize`, `MaxSize`, `MaxConnecting`, `HostTimeoutMS`, `RefreshRequirementMS` and `RefreshTimeoutMS` of `ShardingTaskExecutorPool*`, plus `taskExecutorPoolSize` (the number of pools, 0 = CPU cores, gone in 8.0) and, from 8.0, `MaxSizeForConfigServers` / `MinSizeForConfigServers` (-1 = same as above). Current values only |
| `host` / `set` / `state` / `pingMs` | target host; its replica set, the state the replica set monitor sees (`PRIMARY` / `SECONDARY` / `unreachable`) and ping in ms |
| `inUse` / `available` | connections in use; idle connections ready to use |
| `leased` | connections lent out for a long time, not counted in `inUse` (7.0+) |
| `created` | connections created since startup; fast growth means connections keep being dropped and reopened |
| `refreshing` | connections being checked |
| `wasNeverUsed` | connections closed without ever being used (7.0+) |
| `slowWaits` | connection checkouts that waited 100 ms or more, since startup (7.0+) |

Through the mongos of a cluster with 3 shards:

```
> mt.pool()
-- db.adminCommand({connPoolStats: 1}); getParameter: ShardingTaskExecutorPool*, taskExecutorPoolSize
                     inUse: 0
                 available: 6
                    leased: 0
                   created: 6
                refreshing: 0
              wasNeverUsed: 0
replicaSetMatchingStrategy: matchPrimaryNode
                  acquired: 49
                 slowWaits: 0

── settings of the pools to other members (ShardingTaskExecutorPool*) ──
                MinSize: 1
                MaxSize: 32767
          MaxConnecting: 2
          HostTimeoutMS: 300000 (5m 0s)
   RefreshRequirementMS: 60000 (1m 0s)
       RefreshTimeoutMS: 20000 (20s)
   taskExecutorPoolSize: 1
MaxSizeForConfigServers: -1 (same as above)
MinSizeForConfigServers: -1 (same as above)

+--------------+-----+---------+--------+-------+-----------+--------+---------+------------+--------------+-----------+
| host         | set | state   | pingMs | inUse | available | leased | created | refreshing | wasNeverUsed | slowWaits |
+--------------+-----+---------+--------+-------+-----------+--------+---------+------------+--------------+-----------+
| db-cfg:27017 | cfg | PRIMARY |    0.6 |     0 |         5 |      0 |       5 |          0 |            0 |         0 |
| db-sh1:27017 | sh1 | PRIMARY |    0.8 |       |           |        |         |            |              |           |
| db-sh2:27017 | sh2 | PRIMARY |    0.3 |       |           |        |         |            |              |           |
| db-sh3:27017 | sh3 | PRIMARY |    0.5 |     0 |         1 |      0 |       1 |          0 |            0 |         0 |
+--------------+-----+---------+--------+-------+-----------+--------+---------+------------+--------------+-----------+
4 rows in set
Note: ShardingTaskExecutorPool* are the settings of the pools mongos (and a shard mongod) uses to reach the shards and config servers; they apply per pool and per host (the number of pools is taskExecutorPoolSize, which 8.0 no longer has): not a limit for the whole process, so MaxSize must not be compared with inUse; -1 means no limit was set, not unlimited capacity (open files, the other side's maxIncomingConnections and memory still limit it); nor are they the application driver's maxPoolSize
```

With `sh3` stopped, the replica set monitor notices after a while: `state` turns `unreachable` and the first two notes under the tables say so. `created` and `wasNeverUsed` keep growing as mongos retries:

```
> mt.pool({all: true})
-- db.adminCommand({connPoolStats: 1}); getParameter: ShardingTaskExecutorPool*, taskExecutorPoolSize
                     inUse: 0
                 available: 2
                    leased: 0
                   created: 9
                refreshing: 0
              wasNeverUsed: 3
replicaSetMatchingStrategy: matchPrimaryNode
                  acquired: 86
                 slowWaits: 0

── settings of the pools to other members (ShardingTaskExecutorPool*) ──
                MinSize: 1
                MaxSize: 32767
          MaxConnecting: 2
          HostTimeoutMS: 300000 (5m 0s)
   RefreshRequirementMS: 60000 (1m 0s)
       RefreshTimeoutMS: 20000 (20s)
   taskExecutorPoolSize: 1
MaxSizeForConfigServers: -1 (same as above)
MinSizeForConfigServers: -1 (same as above)

+--------------+-----+-------------+--------+-------+-----------+--------+---------+------------+--------------+-----------+
| host         | set | state       | pingMs | inUse | available | leased | created | refreshing | wasNeverUsed | slowWaits |
+--------------+-----+-------------+--------+-------+-----------+--------+---------+------------+--------------+-----------+
| db-cfg:27017 | cfg | PRIMARY     |      1 |     0 |         2 |      0 |       5 |          0 |            0 |         0 |
| db-sh1:27017 | sh1 | PRIMARY     |    0.8 |       |           |        |         |            |              |           |
| db-sh2:27017 | sh2 | PRIMARY     |    1.1 |       |           |        |         |            |              |           |
| db-sh3:27017 | sh3 | unreachable |        |     0 |         0 |      0 |       4 |          0 |            3 |         0 |
+--------------+-----+-------------+--------+-------+-----------+--------+---------+------------+--------------+-----------+
4 rows in set

── per pool ──
+---------------------------------------+--------------+-------+-----------+--------+---------+------------+--------------+-----------+
| pool                                  | host         | inUse | available | leased | created | refreshing | wasNeverUsed | slowWaits |
+---------------------------------------+--------------+-------+-----------+--------+---------+------------+--------------+-----------+
| NetworkInterfaceTL-ShardRegistry      | db-cfg:27017 |     0 |         1 |      0 |       4 |          0 |            0 |         0 |
| NetworkInterfaceTL-TaskExecutorPool-0 | db-cfg:27017 |     0 |         1 |      0 |       1 |          0 |            0 |         0 |
| NetworkInterfaceTL-TaskExecutorPool-0 | db-sh3:27017 |     0 |         0 |      0 |       4 |          0 |            3 |         0 |
+---------------------------------------+--------------+-------+-----------+--------+---------+------------+--------------+-----------+
3 rows in set
Note: the replica set monitor cannot reach db-sh3:27017: requests sent there fail or hang; check the network, firewalls and that mongod
Note: replica set sh3 has no primary (as the replica set monitor sees it): writes and default reads sent there fail
Note: ShardingTaskExecutorPool* are the settings of the pools mongos (and a shard mongod) uses to reach the shards and config servers; they apply per pool and per host (the number of pools is taskExecutorPoolSize, which 8.0 no longer has): not a limit for the whole process, so MaxSize must not be compared with inUse; -1 means no limit was set, not unlimited capacity (open files, the other side's maxIncomingConnections and memory still limit it); nor are they the application driver's maxPoolSize
```

With `interval`, `connPoolStats` is read again N seconds later and the cumulative `created`, `slowWaits` and the like become per-second rates (the pool settings are not read again). Below is the primary of a three-member replica set on MongoDB 7.0, whose pools to the other two members check out a few connections a second (heartbeats, replication):

```
> mt.pool({interval: 10})
-- db.adminCommand({connPoolStats: 1}); getCmdLineOpts: sharding.clusterRole; sampled twice 10 s apart, /s values are per second
         inUse: 0
     available: 6
        leased: 0
    refreshing: 0
     created/s: 0.2
   refreshed/s: 0.2
    acquired/s: 3
   slowWaits/s: 0
wasNeverUsed/s: 0
     slowWait%: 0.0%
+-----------+-------+-----------+--------+------------+-----------+-------------+------------+-------------+----------------+-----------+
| host      | inUse | available | leased | refreshing | created/s | refreshed/s | acquired/s | slowWaits/s | wasNeverUsed/s | slowWait% |
+-----------+-------+-----------+--------+------------+-----------+-------------+------------+-------------+----------------+-----------+
| db2:27017 |     0 |         2 |      0 |          0 |       0.1 |         0.1 |          1 |           0 |              0 |      0.0% |
| db3:27017 |     0 |         4 |      0 |          0 |       0.1 |         0.1 |          2 |           0 |              0 |      0.0% |
+-----------+-------+-----------+--------+------------+-----------+-------------+------------+-------------+----------------+-----------+
2 rows in set
```

- **What the pool settings cover**: `ShardingTaskExecutorPool*` are the settings of the pools mongos (and a shard mongod) uses to reach the shards and config servers. They apply per pool and per host, not to the whole process, so `MaxSize` is not compared with `inUse` and no usage is computed. A `MaxSize` of -1 means no limit was set, not unlimited capacity (open files, the other side's `maxIncomingConnections` and memory still limit it). Nor are they the application driver's `maxPoolSize`. Defaults are not shown: they differ by version (`MaxSize` is 32767 on 8.0, -1 before) and a custom build may differ too.
- Hosts come from two places: hosts with connections in a pool, and hosts the replica set monitor (`replicaSets`) knows; so unreachable hosts are listed too.
- A note is printed at the end when the replica set monitor cannot reach a host, when a replica set has no primary, or when checkouts waited 100 ms or more.
- Pool sizes from mongos to the shards are set by `ShardingTaskExecutorPoolMinSize` / `MaxSize` / `MaxConnecting`; see them with `mt.vars('ShardingTaskExecutorPool')`.
- A standalone or a one-member replica set usually has no outgoing connections; one line says so.
- `interval` rates: `created/s`, `refreshed/s` (6.0+), `acquired/s` (checkouts, 7.0+, the checkout wait histogram's `totalCount`), `slowWaits/s` (the same histogram from `[100ms, 150ms)` up, i.e. 100 ms or more), `slowWait%` (the ratio of the two deltas, — without checkouts) and `wasNeverUsed/s` (created and closed unused). The samples are matched per host: pools that appeared, went away or whose counters went down (rebuilt, restarted) show —, on a best-effort basis; the header rates add up the hosts that could be worked out rather than using `total*`, which drop when a pool goes away. Only rates, no judgement on connection churn: `created/s` and `inUse` measure different things. `interval` defaults to 0, so the run takes as long as before.

### mt.users(): users and custom roles

Like `SELECT * FROM mysql.user`: users in every database, their roles and login mechanisms, and the privileges of custom roles.

```js
mt.users()         // every database
mt.users('shop')   // only users and roles created in shop; a db object works too
```

| Field | Meaning |
|---|---|
| header | `authorization` (whether authentication is on; hidden when startup options cannot be read), `currentUser` (who is logged in), number of users and custom roles |
| users: `user` / `db` | user name and the database it was created in (its authSource) |
| `roles` | roles; just the name for roles in the user's own database, `role@db` for others |
| `mechanisms` | login mechanisms it can use (4.0+) |
| custom roles: `inherits` | roles it inherits |
| `privileges` | its own privileges: resource (`db.collection`, `*` for all; `cluster`) and actions, only the first 5 when there are more |
| `users` | how many users have this role directly; 0 means nobody uses it |

```
> mt.users()
-- db.adminCommand({usersInfo: {forAllDBs: true}}); admin.system.roles / rolesInfo; getCmdLineOpts; connectionStatus
authorization: enabled
  currentUser: root@admin
        users: 7
  customRoles: 2

── users ──
+---------+-------+--------------------------------------+----------------------------+
| user    | db    | roles                                | mechanisms                 |
+---------+-------+--------------------------------------+----------------------------+
| dba     | admin | userAdminAnyDatabase, clusterMonitor | SCRAM-SHA-1, SCRAM-SHA-256 |
| root    | admin | root                                 | SCRAM-SHA-1, SCRAM-SHA-256 |
| zabbix  | admin | monitor                              | SCRAM-SHA-1, SCRAM-SHA-256 |
| app     | shop  | readWrite                            | SCRAM-SHA-1, SCRAM-SHA-256 |
| bi      | shop  | reporter                             | SCRAM-SHA-1, SCRAM-SHA-256 |
| etl     | shop  | readWrite                            | SCRAM-SHA-1                |
| olduser | shop  |                                      | SCRAM-SHA-1, SCRAM-SHA-256 |
+---------+-------+--------------------------------------+----------------------------+
7 rows in set

── custom roles ──
+----------+-------+----------------+-----------------------------------------+-------+
| role     | db    | inherits       | privileges                              | users |
+----------+-------+----------------+-----------------------------------------+-------+
| monitor  | admin | clusterMonitor | cluster: replSetGetStatus, serverStatus |     1 |
| reporter | shop  |                | shop.orders: collStats, find            |     1 |
+----------+-------+----------------+-----------------------------------------+-------+
2 rows in set
Note: users that can grant themselves any privilege: dba@admin, root@admin; keep them few, and keep applications off them
Note: users that can only log in with SCRAM-SHA-1: etl@shop; add mechanisms: ['SCRAM-SHA-256'] when changing their passwords
Note: users with no roles: olduser@shop; they can do nothing after logging in, so they were probably never granted anything or are no longer used
```

- Runs `usersInfo` (`forAllDBs`, 4.0+; before that it reads `admin.system.users` without credentials), reads `admin.system.roles`, plus `getCmdLineOpts` and `connectionStatus`.
- Needs `viewUser` and `viewRole` (`userAdminAnyDatabase` and `root` have them); without them it prints one line.
- A note is printed at the end when authentication is off, for users that can grant themselves any privilege (`root`, `__system`, `userAdminAnyDatabase`, and `userAdmin` or `dbOwner` on admin), users that can only log in with SCRAM-SHA-1, and users with no roles.
- IP restrictions (`authenticationRestrictions`) can only be read per user, so they are not listed: `db.getUser('name', {showAuthenticationRestrictions: true})`.

### mt.oplog(): oplog window

Like `SHOW BINARY LOGS`; it answers the same question as `rs.printReplicationInfo()`: how much time the oplog covers. Only works on a replica set member.

| Field | Meaning |
|---|---|
| `maxLogical` | Oplog size limit (in logical size, i.e. `--oplogSize`) |
| `usedLogical` | How much is used (logical size) |
| `disk` | Disk space the oplog takes (compressed) |
| `firstEvent` / `lastEvent` | Times of the oldest and newest entries |
| `fill` | How much of the limit is used |
| `window` | The difference. Once the oplog is full, this is how much time it covers: when a secondary's last synced position is no longer in its sync source's oplog (down or behind for longer than this), it needs a full resync. Before it is full, the window only runs from the oldest entry to now and keeps growing |
| `estWindow` | When the oplog is not full and has run at least an hour, how much a full oplog would cover at the average write rate so far; it breaks when the write rate changes, so take it as a guide only |
| `now` | Current time |

```
> mt.oplog()
-- rs.printReplicationInfo()
 maxLogical: 1.4 GB
usedLogical: 9.5 MB
       fill: 0.7%
       disk: 1.4 MB
 firstEvent: 2026-11-22 10:33:24
  lastEvent: 2026-11-22 10:33:41
     window: 17s (0.00 h)
        now: 2026-11-22 10:33:55.564
the oplog is not full yet (0.7% used): the window runs from the oldest entry to now and keeps growing; under an hour is too short to estimate how much a full oplog would cover
```

The example is a freshly created replica set, so the window is only seconds long, and the item in `mt.check()` is INFO rather than CRIT. Once a production oplog is full, the window is usually dozens of hours or more.

### mt.status(): key metrics

Like `SHOW GLOBAL STATUS`: the `serverStatus` metrics people look at most.

```js
mt.status()                 // two samples 1 second apart; ops/s and network/s are per second
mt.status({interval: 5})    // 5 seconds apart
mt.status({interval: 0})    // one sample: opcounters totals since startup
```

| Field | Meaning |
|---|---|
| `host` / `version` / `role` / `uptime` | Host, version, role (with the replica set name), uptime |
| `ops/s.*` | insert / query / update / delete / getmore / command per second |
| `connections.*` | Open connections and how many more are available |
| `activeClients.*` | Clients running reads / writes right now |
| `queue.*` | Reads / writes waiting for a lock; staying above 0 means pressure |
| `network/s.*` | Bytes in / out per second |
| `mem.*` | Resident and virtual memory |
| `cache.*` | WiredTiger cache: used, maximum, dirty |

```
> mt.status()
-- db.serverStatus(), sampled twice 1s apart for ops/s
                 host: db1
              version: 7.0.48
                 role: PRIMARY (rs0)
               uptime: 33s
         ops/s.insert: 0
          ops/s.query: 0
         ops/s.update: 0
         ops/s.delete: 0
        ops/s.getmore: 0
        ops/s.command: 4
  connections.current: 18
connections.available: 8174
activeClients.readers: 1
activeClients.writers: 0
        queue.readers: 0
        queue.writers: 0
         network/s.in: 1.0 KB
        network/s.out: 76.0 KB
         mem.resident: 215.0 MB
          mem.virtual: 1.1 GB
           cache.used: 22.2 MB
            cache.max: 7.3 GB
          cache.dirty: 11.0 MB
```

### mt.host(): machine and process information

What machine an instance runs on and how it was started, the first thing to look at when you take one over; like MySQL's `SHOW VARIABLES LIKE 'version%'` plus server details.

```js
mt.host()                       // machine, OS, mongod, startup options
mt.host({all: true})            // plus every startup option (parsed.*)
mt.host('mongod,startup')       // only some groups; or {cols: 'host.memory,startup.*'}
```

| Group | Fields |
|---|---|
| `host.*` | hostname, platform (deployment type, see below), cpuArch, cpuCores, cpuAvailable (when a container limits CPUs), physicalCores, cpuSockets, memory, memLimit (shown when a container limit differs), numa, numaNodes, time |
| `os.*` | type, name, version, kernel, libc, maxOpenFiles (flagged below 64000) |
| `mongod.*` | version, edition (community / enterprise), gitVersion, allocator, jsEngine, openssl, fcv, storageEngine, process, pid, uptime, cacheMax (WiredTiger cache limit, flagged above 80% of available memory) |
| `startup.*` | argv, config, dbPath, port, bindIp, replSet, oplogSizeMB, authorization, keyFile, logPath, cacheSizeGB (unset ones are hidden) |

An instance in a container limited to 2 GB of memory, with cache and oplog sizes set:

```
> mt.host()
-- db.hostInfo(); db.serverBuildInfo(); db.adminCommand({getCmdLineOpts: 1}); db.serverStatus()
       host.hostname: db1
       host.platform: container (memory limit 2.0 GB, mongod is pid 1), on a virtual machine (kernel 7.0.11-orbstack-00360-gc9bc4d96ac70)
        host.cpuArch: aarch64
       host.cpuCores: 10
  host.physicalCores: 1
     host.cpuSockets: 1
         host.memory: 15.7 GB
       host.memLimit: 2.0 GB
           host.numa: false
      host.numaNodes: 1
           host.time: 2026-11-22 17:32:54.662
             os.type: Linux
             os.name: Ubuntu
          os.version: 22.04
           os.kernel: 7.0.11-orbstack-00360-gc9bc4d96ac70
             os.libc: 2.35
     os.maxOpenFiles: 20480 (64000 or more recommended)
      mongod.version: 7.0.48
      mongod.edition: community
   mongod.gitVersion: 6937736f0539
    mongod.allocator: tcmalloc
     mongod.jsEngine: mozjs
      mongod.openssl: OpenSSL 3.0.2 15 Mar 2022
          mongod.fcv: 7.0
mongod.storageEngine: wiredTiger
      mongod.process: mongod
          mongod.pid: 1
       mongod.uptime: 16s
     mongod.cacheMax: 512.0 MB
        startup.argv: mongod --replSet rs0 --bind_ip_all --oplogSize 2048 --wiredTigerCacheSizeGB 0.5 --dbpath /data/db
      startup.dbPath: /data/db
      startup.bindIp: *
     startup.replSet: rs0
 startup.oplogSizeMB: 2048
 startup.cacheSizeGB: 0.5
```

- Comes from `hostInfo`, `buildInfo`, `getCmdLineOpts` and `serverStatus`, which need privileges such as `clusterMonitor`; if a part is unavailable, that group just has fewer lines.
- Other problems (NUMA, transparent huge pages and so on) are written as startup warnings by mongod; see them with `mt.check()` or `mt.log({startup: true})`.

**Deployment type (`host.platform`)**

mongod does not know what it runs on, so `platform` is inferred from these clues, listed in parentheses:

| Shown | Clues |
|---|---|
| container | a memory limit (`memLimit` below machine memory), a CPU limit (`cpuAvailable` below the core count, 7.0+), mongod being pid 1 |
| virtual machine | the `hypervisor` CPU flag (every x86 VM has it); a kernel name with `-aws`, `-azure`, `-gcp`, `-oracle`, `orbstack`, `linuxkit`, `microsoft-standard` and so on (ARM cloud servers lack the hypervisor flag and rely on this) |
| container, on a virtual machine | clues of both, e.g. Kubernetes in the cloud |
| probably physical | no container or VM clues, and several CPU sockets or NUMA nodes |
| physical or unknown | no clues at all |

What to watch for in each:

- **Physical**: with several sockets (several NUMA nodes), start mongod with `numactl --interleave=all` and turn off `vm.zone_reclaim_mode`, or mongod warns at startup; watch out when `numaNodes` is above 1.
- **Virtual machine**: CPU steal from other VMs, memory ballooning and overcommit are not visible from mongod; check the hypervisor or cloud monitoring, and avoid shared low-performance storage for data.
- **Container**: `memory` and `cpuCores` are usually the host's; `memLimit` and `cpuAvailable` are the container's own. The WiredTiger cache defaults to half of (memory − 1 GB): since 4.4 it honours the container's memory limit, but **before 4.4 the container limit is not visible and the cache is sized from host memory, possibly larger than the container itself**; `cacheMax` then carries a note, and you should set `--wiredTigerCacheSizeGB` explicitly.

- MongoDB recommends at least 64000 open files (`ulimit -n`); too few causes errors once there are many connections and files.

### mt.vars(): runtime parameters

Like `SHOW VARIABLES`. It runs `db.adminCommand({getParameter: {allParameters: true, showDetails: true}})` (`{getParameter: '*'}` before 4.2).

```js
mt.vars()                 // every parameter, by name; first 50 rows by default
mt.vars('ttlMonitor')     // names containing ttlMonitor (case-insensitive)
mt.vars('wiredTiger*')    // wildcards: * any characters, ? one character
mt.vars(/^ttl|^diag/i)    // a regex
mt.vars({limit: 0})       // list them all
mt.vars({group: 'timeouts'})   // the curated timeouts, see below
mt.vars({group: 'storage'})    // also limits, replication, sharding, security; see below
```

| Column | Meaning |
|---|---|
| name | parameter name, as used by setParameter |
| value | current value; documents on one line |
| runtime | `true`: can be changed at runtime with `db.adminCommand({setParameter: 1, name: value})`; `false`: startup only. 4.2+ only |

```
> mt.vars('ttlMonitor')
-- db.adminCommand({getParameter: {allParameters: true, showDetails: true}})
+--------------------------------------+-------+---------+
| name                                 | value | runtime |
+--------------------------------------+-------+---------+
| ttlMonitorBatchDeletes               | true  | true    |
| ttlMonitorEnabled                    | true  | true    |
| ttlMonitorMaxMetadataRecoveryThreads | 5     | false   |
| ttlMonitorSleepSecs                  | 60    | true    |
| ttlMonitorSubPassTargetSecs          | 60    | true    |
+--------------------------------------+-------+---------+
5 rows in set
```

```
> mt.vars('featureCompat*')
-- db.adminCommand({getParameter: {allParameters: true, showDetails: true}})
+-----------------------------+----------------+---------+
| name                        | value          | runtime |
+-----------------------------+----------------+---------+
| featureCompatibilityVersion | {version: 7.0} | false   |
+-----------------------------+----------------+---------+
1 row in set
```

- There are many parameters (600+ on 7.0, 170+ on 3.6), so filter by name first.
- `mt.vars()` shows the values in effect now, including any changed at runtime with setParameter; for the config file and command line options it started with, use `mt.host({all: true})`.

### Timeouts: `{group: 'timeouts'}`

On 8.0 `mt.vars()` has more than 40 parameters with timeout in the name, most of them irrelevant day to day, and some timeouts that matter are not in `getParameter` at all (the election timeouts are in `rs.conf()`, and `defaultMaxTimeMS` on 8.0 is a cluster parameter). `{group: 'timeouts'}` puts the useful ones in one table, by layer, with defaults and meanings:

```js
mt.vars({group: 'timeouts'})          // query, cursor, session, transaction, election, write concern, sharding pools, shutdown
mt.vars('txn', {group: 'timeouts'})   // one layer only (or names containing the word)
```

This 8.0 server has `transactionLifetimeLimitSeconds` raised to 120 seconds:

```
> mt.vars({group: 'timeouts'})
-- db.adminCommand({getParameter: {allParameters: true, showDetails: true}}); rs.conf().settings; db.adminCommand({getDefaultRWConcern: 1}); db.adminCommand({getClusterParameter: 'defaultMaxTimeMS'}); db.adminCommand({getCmdLineOpts: 1})
+---------------+------------------------------------------+-----------------+---------+---------+----------------------------------------------------------------------------------------+
| layer         | name                                     | value           | default | changed | meaning                                                                                |
+---------------+------------------------------------------+-----------------+---------+---------+----------------------------------------------------------------------------------------+
| query         | defaultMaxTimeMS.readOperations          | 0               | 0       |         | limit for reads that carry no maxTimeMS (cluster parameter from 8.0); 0 = none         |
| cursor        | cursorTimeoutMillis                      | 600000 (10m 0s) | 600000  |         | idle cursor lifetime (session cursors from 4.4: enableTimeoutOfInactiveSessionCursors) |
| cursor        | enableTimeoutOfInactiveSessionCursors    | false           | false   |         | true: idle cursors in a session are reaped by cursorTimeoutMillis too                  |
| session       | localLogicalSessionTimeoutMinutes        | 30 (30m 0s)     | 30      |         | how long an unused session lives; its cursors go with it; startup only                 |
| transaction   | transactionLifetimeLimitSeconds          | 120 (2m 0s)     | 60      | true    | a transaction running longer than this is aborted                                      |
| transaction   | maxTransactionLockRequestTimeoutMillis   | 5               | 5       |         | a lock wait longer than this aborts the transaction; -1 = wait until it times out      |
| election      | electionTimeoutMillis                    | 10000 (10s)     | 10000   |         | how long without the primary before an election is called                              |
| election      | heartbeatTimeoutSecs                     | 10 (10s)        | 10      |         | how long without a heartbeat reply before that member counts as unreachable            |
| election      | catchUpTimeoutMillis                     | -1              | -1      |         | how long a newly elected primary may catch up; -1 = until it has                       |
| election      | catchUpTakeoverDelayMillis               | 30000 (30s)     | 30000   |         | how long a secondary with newer data waits before taking over; -1 = never              |
| write concern | defaultWriteConcern.wtimeout             | 0               | 0       |         | how long writes with the default write concern wait (4.4+); 0 = forever                |
| shutdown      | shutdownTimeoutMillisForSignaledShutdown | 15000 (15s)     | 15000   |         | after SIGTERM, the longest wait before shutting down, telling drivers it is leaving    |
+---------------+------------------------------------------+-----------------+---------+---------+----------------------------------------------------------------------------------------+
12 rows in set
Note: changed marks values that differ from the default: the defaults were measured on official 3.6 to 8.0 builds, and a custom build may differ, so treat it as a hint
Note: timeouts set by clients cannot be seen on the server: connectTimeoutMS, socketTimeoutMS, serverSelectionTimeoutMS, waitQueueTimeoutMS and the maxTimeMS of each query; see the application's connection string and driver settings
```

- **Defaults** were measured on official 3.6 to 8.0 builds and are the same on all of them; `changed` marks values that differ. A custom build may have other defaults, so `changed` is only a hint.
- **What else it reads**: `rs.conf().settings`, `getDefaultRWConcern` (4.4+), `getClusterParameter` (8.0+) and `getCmdLineOpts`, all L1. Rows that cannot be read are left out: without a replica set there is no election layer, the two sharding pool rows are listed only in a sharded cluster, and on mongos the shutdown row is `mongosShutdownTimeoutMillisForSignaledShutdown`.
- **Client timeouts cannot be seen**: `connectTimeoutMS`, `socketTimeoutMS`, `serverSelectionTimeoutMS`, `waitQueueTimeoutMS` and the `maxTimeMS` of each query live in the driver; see the application's connection string and driver settings.
- The two transaction timeouts are also in the header of `mt.txns()` (`lifetimeLimit`, `lockTimeout`).

### Other groups: `limits`, `replication`, `storage`, `sharding`, `security`

Each group holds a few parameters often looked at when troubleshooting, with defaults and explanations, used like `timeouts`:

```js
mt.vars({group: 'limits'})        // memory limits of in-memory sorts, $group and index builds; sessions
mt.vars({group: 'replication'})   // chained replication, apply threads and batches, flow control, sync source changes, initial sync (on mongod)
mt.vars({group: 'storage'})       // cache size in the startup settings, checkpoint and journal intervals, tickets, eviction, snapshot history (on mongod)
mt.vars({group: 'sharding'})      // connection pools; migrations and orphan cleanup (on shards); balancer migration spacing (on config servers)
mt.vars({group: 'security'})      // authorization, keyFile and listen addresses in the startup settings, authentication mechanisms, TLS mode
```

Below is the official 8.0 image: its entrypoint adds `--bind_ip_all`, so `net.bindIp` differs from the default:

```
> mt.vars({group: 'security'})
-- db.adminCommand({getParameter: {allParameters: true, showDetails: true}}); db.adminCommand({getCmdLineOpts: 1})
+---------------------------+----------------------------------------+----------------------------------------+---------+--------------------------------------------------------------------------------------+
| name                      | value                                  | default                                | changed | meaning                                                                              |
+---------------------------+----------------------------------------+----------------------------------------+---------+--------------------------------------------------------------------------------------+
| security.authorization    | not set                                | not set                                |         | authorization in the startup settings                                                |
| security.keyFile          | not set                                | not set                                |         | keyFile in the startup settings (authentication between replica set / shard members) |
| net.bindIp                | *                                      | not set                                | true    | addresses to listen on in the startup settings; when not set, only localhost         |
| net.bindIpAll             | not set                                | not set                                |         | bindIpAll in the startup settings: true = listen on all addresses                    |
| authenticationMechanisms  | MONGODB-X509,SCRAM-SHA-1,SCRAM-SHA-256 | MONGODB-X509,SCRAM-SHA-1,SCRAM-SHA-256 |         | authentication mechanisms allowed                                                    |
| scramIterationCount       | 10000                                  | 10000                                  |         | SCRAM-SHA-1 iteration count                                                          |
| scramSHA256IterationCount | 15000                                  | 15000                                  |         | SCRAM-SHA-256 iteration count (4.0+)                                                 |
| enableLocalhostAuthBypass | true                                   | true                                   |         | true: with no users yet, a localhost connection may create the first user            |
| tlsMode                   | disabled                               | disabled                               |         | TLS mode (4.2+)                                                                      |
| clusterAuthMode           | undefined                              | undefined                              |         | how members authenticate to each other; undefined = not set                          |
+---------------------------+----------------------------------------+----------------------------------------+---------+--------------------------------------------------------------------------------------+
10 rows in set
Note: changed marks values that differ from the default: the defaults were measured on official 3.6 to 8.0 builds, and a custom build may differ, so treat it as a hint
Note: default was measured on official images of the latest patch of each version from 3.6 to 8.0 (also on mongos, shards and config servers); — means not verified (an untested version, or patches of one version differ, like the 6.0 ticket counts), and those are not marked changed. "not set" only means the startup settings have no such entry
Note: these are configuration facts, not a verdict on security: with authorization not set, keyFile, clusterAuthMode and the like may still turn authorization on; to know whether authentication is on, try a connection without privileges
```

- **Defaults** were measured on official images of the latest patch of 3.6, 4.0, 4.2, 4.4, 5.0, 6.0, 7.0 and 8.0, also on mongos, shards and config servers; where versions differ, the version's own default is used. For untested versions, and where patches of one version differ (the 6.0 ticket counts), `default` shows `—` and nothing is marked `changed`.
- **Listed per process role**: a mongos reports replication and storage parameters too, but they do not apply to it, so those groups are listed only on mongod; in `sharding`, migration and orphan cleanup parameters are listed only on shards and `balancerMigrationsThrottlingMs` only on config servers, and on a mongos a note says where to look.
- **Startup settings**: only the paths in the table are read from `getCmdLineOpts`; nothing else is printed. "not set" only means the settings have no such entry; the `security` group lists configuration facts and does not judge security (with `authorization` not set, `keyFile` and the like may still turn authorization on).
- **Sources**: `{cols: 'name,value,source'}` shows where each row was read (`getParameter`, `rs.conf().settings`, `getCmdLineOpts`). The only extra requests are `getCmdLineOpts` and `rs.conf()`, both L1, sent only for the groups that need them.

### mt.engine(): storage engine status

Like `SHOW ENGINE INNODB STATUS`: the WiredTiger cache, eviction, checkpoints and read/write tickets. It runs `db.serverStatus()` and reads its `wiredTiger` section; by default it samples twice 1 second apart and shows I/O and eviction per second.

```js
mt.engine()                     // sampled twice 1 s apart
mt.engine({interval: 5})        // 5 s apart
mt.engine({interval: 0})        // one snapshot, totals since startup
mt.engine('cache,checkpoint')   // only some groups
```

| Field | Meaning |
|---|---|
| `cache.max` / `used` / `dirty` / `updates` | cache limit, used, dirty data, updates (4.4+), with the share of the limit in parentheses |
| `cache.read` / `written` | bytes read into and written from the cache |
| `cache.evicted` / `appEvicted` | pages evicted; `appEvicted` counts those evicted by application threads serving requests, normally 0 |
| `cache.aggressive` | whether eviction is in aggressive mode |
| `checkpoint.*` | checkpoint count, whether one is running (not on 8.0+), last / longest / average duration (ms) |
| `historyStore.disk` | disk used by the history store (4.4+); long transactions and snapshot reads make it grow |
| `tickets.read` / `write` | read/write tickets: in use / total; the total adjusts itself since 7.0 |
| `journal.syncs` / `written` | journal syncs, bytes written |
| `disk.read` / `written` | bytes the storage engine read from and wrote to disk |
| `thresholds.used` / `dirty` / `updates` / `checkpoint` | thresholds the notes use and their source: `CONFIGURED` (configuration that was read, not a guarantee of the value in effect), `VERSION_DEFAULT` (the default for this version, assumed when nothing was configured), `TOOL_THRESHOLD` (MongoTab's own line) |
| `handles.data` / `files` | open data handles and files |

Below is MongoDB 7.0 with a 256 MB cache under a steady bulk insert: application threads are evicting pages too, and the second-to-last line points that out; `thresholds` are the thresholds the notes use, all defaults for this version since nothing was set.

```
> mt.engine()
-- db.serverStatus().wiredTiger; sampled twice 1 s apart, /s values are per second
            cache.max: 256.0 MB
           cache.used: 182.9 MB (71.5%)
          cache.dirty: 13.6 MB (5.3%)
        cache.updates: 12.5 MB (4.9%)
         cache.read/s: 57.9 KB
      cache.written/s: 220.7 MB
      cache.evicted/s: 575.7
   cache.appEvicted/s: 4.9
     cache.aggressive: false
     checkpoint.count: 0
   checkpoint.running: false
    checkpoint.lastMs: 0
     checkpoint.maxMs: 0
    historyStore.disk: 0 B
         tickets.read: 0 / 10
        tickets.write: 0 / 10
      journal.syncs/s: 9.9
    journal.written/s: 12.3 MB
          disk.read/s: 67.3 KB
       disk.written/s: 16.6 MB
         handles.data: 25
        handles.files: 16
      thresholds.used: 95% VERSION_DEFAULT
     thresholds.dirty: 20% VERSION_DEFAULT
   thresholds.updates: 10% VERSION_DEFAULT, half of eviction_dirty_trigger
thresholds.checkpoint: 60s TOOL_THRESHOLD
Note: application threads evict 4.9 pages per second: the cache is under pressure and requests are making room, and that time counts toward their own duration; mt.latency() shows whether latency went up
Note: VERSION_DEFAULT is the WiredTiger default for this version, assumed when no explicit setting was read (checked against the source of each version from 3.6 to 8.0)
```

- A note is printed at the end when the cache, dirty data or updates (4.4+) reach WiredTiger's eviction triggers (`eviction_trigger`, `eviction_dirty_trigger`, `eviction_updates_trigger`; 95%, 20% and half of dirty by default), past which the threads serving requests may have to help evict, so reads and writes may slow down; when application threads evicted pages while sampling; and when the last checkpoint took over 60 s (the default checkpoint interval).
- Sources, in order: `wiredTigerEngineRuntimeConfig` from a runtime `setParameter` (only the last string is kept); the startup config string (`storage.wiredTiger.engineConfig.configString` from `getCmdLineOpts`) and, from 6.0, `wiredTigerEvictionDirtyMaxGB`; when both are set and differ, both are listed and neither is claimed to apply. With everything read, nothing set and a 3.6 to 8.0 release (checked against each version's WiredTiger source) it is `VERSION_DEFAULT`; when something cannot be read or the version was not checked it is `TOOL_THRESHOLD`. Values above 100 are bytes (`k` / `m` / `g` suffixes allowed), converted to a share of the cache limit. `CONFIGURED` is configuration that was read, not a guarantee of the value in effect.
- Reaching a trigger only means the threshold was reached: `appEvicted` shows how many pages application threads actually evicted, and `mt.latency()` whether requests got slower.
- `/s` values are the difference between the two samples divided by the interval; with `{interval: 0}` there is no `/s` and the values are totals since startup.
- Since 8.0 the checkpoint statistics moved to `wiredTiger.checkpoint` and the tickets to `serverStatus().queues.execution`; both are handled per version.
- Must run on a mongod; a mongos has no storage engine, so it prints a one-line explanation. `mt.status()` also shows the three cache figures, and `mt.cache()` shows how much of the cache each collection uses.

### mt.mem(): where memory goes

Like MySQL's `sys.memory_global_by_current_bytes`: mongod's resident memory (RSS) split into parts, and how big each one is. Look here first when resident memory is far above the cache size, or a container is close to being OOM-killed.

```js
mt.mem()
```

The lines on top: `memory` is the machine's memory, `memLimit` the container limit when there is one, `limitMinusResident` the container limit minus resident memory (only when the limit is visible), `resident` resident memory and `cacheMax` the cache size (in brackets, their share of the memory available), `virtual` virtual memory, `connections` current connections. The table splits resident memory into:

| Row | Meaning |
|---|---|
| `WiredTiger cache` | data in the cache now; `detail` has its share of the cache size and the share of dirty data |
| `other in use` | memory mongod allocated outside the cache: connections, query execution, sorts / aggregations, index builds, metadata...; from 8.0 the plan cache too |
| `tcmalloc free` | memory already freed but kept by the allocator, tcmalloc, for reuse: page heap plus caches |
| `outside tcmalloc` | resident memory minus the rows above: thread stacks, program code, allocator metadata... |
| `released to OS` | memory tcmalloc returned to the OS; it uses no physical memory and has no share |

`share` is the share of resident memory.

Below is MongoDB 7.0 in a container limited to 6 GB, after loading about 2.4 GB of data: nine tenths of resident memory is cache; `limitMinusResident` is 6 GB minus resident memory, and the last line notes that it is not the memory available.

```
> mt.mem()
-- db.serverStatus({tcmalloc: 1}) → mem, tcmalloc, wiredTiger.cache, connections; hostInfo
            memory: 15.7 GB
          memLimit: 6.0 GB
limitMinusResident: 3.9 GB (container limit 6.0 GB − resident 2.1 GB)
          resident: 2.1 GB (35.4%)
           virtual: 2.5 GB
          cacheMax: 2.5 GB (41.7%)
       connections: 5

── where resident memory goes ──
+------------------+----------+-------+------------------------------------------------+
| part             | size     | share | detail                                         |
+------------------+----------+-------+------------------------------------------------+
| WiredTiger cache |   1.9 GB | 90.7% | 77.1% of max, dirty 2.5%                       |
| other in use     |      0 B |  0.0% | 5 connections, queries, sorts, index builds... |
| tcmalloc free    | 168.7 MB |  7.8% | page heap 155.8 MB, caches 12.8 MB             |
| outside tcmalloc |  69.1 MB |  3.2% | thread stacks, code, allocator metadata...     |
| released to OS   |  36.0 KB |       | returned to the OS, not resident               |
+------------------+----------+-------+------------------------------------------------+
5 rows in set
Note: limitMinusResident is not the memory actually available: other processes and the page cache in the same container use memory too, and memory may be held by other things
```

- Runs `serverStatus({tcmalloc: 1})` and `hostInfo`. 8.0+ uses the new tcmalloc with different field names; they are mapped to the same rows.
- Memory available is the container limit when there is one, otherwise the machine's memory; 3.6 and 4.0 cannot see container limits (4.2+ can), so `memLimit` equal to the machine's memory does not prove there is no limit.
- `limitMinusResident` appears only when the container limit is visible, and is not the memory actually available: other processes and the page cache in the same container use memory too; without a visible limit no headroom is computed from the machine's memory.
- A note is printed at the end when resident memory is over 80% of the memory available, the cache size is over 80% of it, dirty data is over 20% of the cache size (MongoTab's own line; `mt.engine()` shows the actual eviction thresholds), tcmalloc keeps more than 1 GB free and over 20% of resident memory, or allocations outside the cache are more than 1 GB and over half of resident memory.
- A mongos has no WiredTiger cache, only the other rows. To see which collections fill the cache, use `mt.cache()`.

### mt.cache(): what is in the cache

Like MySQL's `sys.innodb_buffer_stats_by_table`: which collections take up the WiredTiger cache.

```js
mt.cache()          // every database
mt.cache('shop')    // one database only; a db object works too
```

The lines on top come from `serverStatus().wiredTiger.cache`: `used` (in parentheses, the share of the maximum), `max` (by default half of RAM minus 1 GB, at least 256 MB) and `dirty`, data not yet written back to disk. The table runs `$collStats` for each collection and reads `wiredTiger.cache['bytes currently in the cache']`.

| Column | Meaning |
|---|---|
| `ns` | database.collection |
| `cached` | Data plus indexes in the cache |
| `dataCached` / `indexCached` | Of which data / indexes |
| `share` | Share of the cache in use |

```
> mt.cache({limit: 6})
-- db.serverStatus().wiredTiger.cache; every db: each collection aggregate([{$collStats: {storageStats: {}}}]) → wiredTiger.cache
 used: 34.1 MB (0.5%)
  max: 7.3 GB
dirty: 0 B (0.0%)
+---------------------------+---------+------------+-------------+-------+
| ns                        | cached  | dataCached | indexCached | share |
+---------------------------+---------+------------+-------------+-------+
| shop.orders               | 18.2 MB |     7.6 MB |     10.6 MB | 53.3% |
| local.oplog.rs            | 14.5 MB |    14.5 MB |         0 B | 42.4% |
| config.transactions       | 77.3 KB |    75.8 KB |      1.6 KB |  0.2% |
| shop.system.profile       | 10.5 KB |    10.5 KB |         0 B |  0.0% |
| config.system.indexBuilds |  6.2 KB |     4.5 KB |      1.7 KB |  0.0% |
| local.startup_log         |  4.7 KB |     3.5 KB |      1.2 KB |  0.0% |
+---------------------------+---------+------------+-------------+-------+
6 rows in set  (showing the first 6 of 25 rows)
These collections hold 32.8 MB in the cache, 96.1% of the cache in use
```

- The cache holds uncompressed data, so a collection can take more cache than its file takes on disk.
- The collections add up to a little less than `used`; the rest is WiredTiger's own metadata and so on.
- It runs `$collStats` once per collection, which is slow with thousands of collections; use `mt.cache('shop')` to look at one database.
- It must run on a mongod; a mongos has no cache.
- `dirty` staying above roughly 20% of the maximum means writes are coming in faster than they can be written back.

### mt.ttl(): TTL indexes

Like checking MySQL's scheduled cleanup EVENTs (`information_schema.EVENTS`): which collections delete expired data automatically, and whether the deletes keep up.

```js
mt.ttl()                    // every database: TTL indexes and expiry, plus the TTL thread's state
mt.ttl('shop')              // one database only; a db object works too
mt.ttl({detail: true})      // also the oldest document of each index and how overdue it is
mt.ttl({interval: 60})      // read metrics.ttl again 60 s later for the instance's deletes per second
```

The lines on top are the TTL background thread: `ttlMonitorEnabled` whether it runs, `ttlMonitorSleepSecs` how often it scans (60 seconds by default), `passes` how many scans it made and `deletedDocuments` how many documents it deleted (both since startup). Below, one row per TTL:

| Column | Meaning |
|---|---|
| `ns` | database.collection |
| `index` | TTL index name; `(timeseries)` for time series collections and `(clustered)` for clustered collections, whose expiry is set on the collection rather than an index |
| `field` | The date field expiry is based on |
| `expireAfterSeconds` / `expire` | Expiry in seconds and as a duration |
| `oldest` | With `detail`: the oldest value of that field (read along the TTL index, explained first and read only when the plan is a bounded index scan) |
| `overdueSecs` | With `detail`: how many seconds the oldest document is past its expiry |
| `deleted/s` / `passes+` / `subPasses+` | With `interval` (header): deletes per second for the whole instance, and passes during the window |
| `options` | `partial=filter`, `hidden` |

**The oldest document of each index is no longer read by default** (earlier versions did): with many TTL indexes the explains and reads add up. Use `{detail: true}` for `oldest` / `overdueSecs`.

Below is the `shop` database on MongoDB 7.0: the TTL thread is paused, and 30,000 `sessions` and one `carts` document have expired. By default only the indexes are listed:

```
> mt.ttl('shop')
-- db.getSiblingDB('shop'): getCollectionInfos() + each getIndexes() → expireAfterSeconds; getParameter ttlMonitor*; serverStatus().metrics.ttl
  ttlMonitorEnabled: false
ttlMonitorSleepSecs: 60
             passes: 3
   deletedDocuments: 60004
          subPasses: 3
+---------------+-------------+-----------+--------------------+-----------+-----------------------------+
| ns            | index       | field     | expireAfterSeconds | expire    | options                     |
+---------------+-------------+-----------+--------------------+-----------+-----------------------------+
| shop.carts    | updatedAt_1 | updatedAt |             604800 | 7d 0h 0m  | partial={status: abandoned} |
| shop.events   | at_1        | at        |            2592000 | 30d 0h 0m |                             |
| shop.sessions | lastSeen_1  | lastSeen  |               1800 | 30m 0s    |                             |
+---------------+-------------+-----------+--------------------+-----------+-----------------------------+
3 rows in set
Note: the oldest document of each TTL index is not read by default; for oldest and overdueSecs use mt.ttl({detail: true}) (each TTL index is explained first and read only when the plan is bounded)
```

With the TTL thread back on and `detail: true, interval: 60`: the partial index on `carts` gets its filter merged and its oldest document read; the index on `events` is multikey (one `at` is an array), so sorting by it would read the whole date range and it is skipped, with the reason at the end. The TTL thread ran one pass in these 60 seconds and deleted 30,000 documents:

```
> mt.ttl('shop', {detail: true, interval: 60})
-- db.getSiblingDB('shop'): getCollectionInfos() + each getIndexes() → expireAfterSeconds; each TTL index: explain, then the oldest document through it; getParameter ttlMonitor*; serverStatus().metrics.ttl; sampled twice 60 s apart, /s values are per second
  ttlMonitorEnabled: true
ttlMonitorSleepSecs: 60
             passes: 4
   deletedDocuments: 90006
          subPasses: 4
          deleted/s: 500
            passes+: 1
         subPasses+: 1
+---------------+-------------+-----------+--------------------+-----------+-------------------------+-------------+-----------------------------+
| ns            | index       | field     | expireAfterSeconds | expire    | oldest                  | overdueSecs | options                     |
+---------------+-------------+-----------+--------------------+-----------+-------------------------+-------------+-----------------------------+
| shop.carts    | updatedAt_1 | updatedAt |             604800 | 7d 0h 0m  | 2026-11-20 18:36:17.310 |      172828 | partial={status: abandoned} |
| shop.sessions | lastSeen_1  | lastSeen  |               1800 | 30m 0s    | 2026-11-29 16:31:17.320 |        5728 |                             |
| shop.events   | at_1        | at        |            2592000 | 30d 0h 0m |                         |             |                             |
+---------------+-------------+-----------+--------------------+-----------+-------------------------+-------------+-----------------------------+
3 rows in set
Note: the oldest document was not read for these TTL indexes (it would read too much): shop.events.at_1 (multikey, would read the whole date range)
Note: deleted/s is for the whole instance: it does not tell which collection is being cleaned or which one is behind
```

- `overdueSecs` should normally be 0 or about the TTL thread interval (60 seconds). Much more means TTL cannot keep up (too much expired data), or the thread is not running (`ttlMonitorEnabled: false` as above). Documents whose field is not a date are never deleted by TTL and are not counted in `oldest`.
- With `detail`, each TTL index is explained first (`explain('queryPlanner')`, not executed) and its oldest document read only when the plan is a bounded index scan: a multikey index cannot return its sort order from the index and would read the whole date range (measured), so it is skipped; a hidden one cannot be hinted (measured on 4.4 and 8.0) and is skipped; one with `partialFilterExpression` gets the filter merged with `$and`; time series and clustered collections (expiry set on the collection) are left blank. Skipped ones are listed at the end with the reason.
- `interval` reads `serverStatus().metrics.ttl` once more without walking the indexes again; with `detail` too, the indexes are walked first (`oldest` is as of the start) and then it waits out the rest. `deleted/s` is for the whole instance and does not say which collection is being cleaned or is behind. A delta of 0 shows as 0 with a note that no deletes were seen in the window, which does not mean there is no backlog or that the TTL thread is stuck; when `interval` is shorter than `ttlMonitorSleepSecs` the window may catch no pass at all, which is noted too.
- Cost: listing TTL indexes walks the collections (L3, with the pressure guard, `maxColls` and `budgetMs`); `interval` adds one `serverStatus`.
- Secondaries do not delete on their own; the deletes replicate from the primary.

### mt.log(): recent log lines

Like MySQL's `performance_schema.error_log`: read the recent log from the shell without logging in to the server.

```js
mt.log()                        // last 20 lines
mt.log(100)                     // last 100 lines
mt.log('Slow query')            // only lines containing this text (case-insensitive)
mt.log(/COLLSCAN|IXSCAN/)       // a regex
mt.log({sev: 'W'})              // only warnings (W), errors (E) and fatal (F)
mt.log({startup: true})         // startup warnings, e.g. no access control, too few file descriptors
mt.log('Slow query', {n: 5, vertical: true})   // same options as t()
```

It runs `db.adminCommand({getLog: 'global'})` and shows the last `n` lines, oldest first.

| Option | Meaning |
|---|---|
| `n` | How many of the last lines to show, 20 by default |
| `grep` | Text (case-insensitive) or a regex; a string or regex as the first argument is `grep` |
| `sev` | `'F'`, `'E'`, `'W'`, `'I'` or `'D'`: this level and more severe |
| `startup` | `true` shows the startup warnings (`getLog: 'startupWarnings'`) |

| Column | Meaning |
|---|---|
| `#` | Row number, used by `mt.explainLog(n)` / `mt.logQuery(n)` (rows with a command, such as slow queries) |
| `time` | Time, in the `tz` time zone |
| `sev` | Severity: `F` fatal, `E` error, `W` warning, `I` info, `D1`–`D5` debug |
| `comp` | Component: `NETWORK`, `COMMAND`, `REPL`, `STORAGE`... |
| `ctx` | Thread, e.g. `conn89`, `listener` |
| `id` / `attr` | Only in 4.4+ logs: message ID and details |
| `msg` | Message |

```
> mt.log({n: 6, cols: 'time,sev,comp,ctx,msg'})
-- db.adminCommand({getLog: 'global'})
+-------------------------+-----+---------+----------+------------------------------------------+
| time                    | sev | comp    | ctx      | msg                                      |
+-------------------------+-----+---------+----------+------------------------------------------+
| 2026-11-22 09:50:17.576 | I   | NETWORK | listener | Connection accepted                      |
| 2026-11-22 09:50:17.579 | I   | NETWORK | conn84   | client metadata                          |
| 2026-11-22 09:50:17.579 | I   | ACCESS  | conn84   | Connection not authenticating            |
| 2026-11-22 09:50:17.580 | I   | NETWORK | conn85   | client metadata                          |
| 2026-11-22 09:50:17.580 | I   | ACCESS  | conn85   | Connection not authenticating            |
| 2026-11-22 09:50:17.581 | I   | NETWORK | conn85   | Received first command on ingress con... |
+-------------------------+-----+---------+----------+------------------------------------------+
6 rows in set
(showing the last 6 of 755 rows)
```

```
> mt.log('COLLSCAN', {n: 1, vertical: true})
-- db.adminCommand({getLog: 'global'})
*************************** 1. row ***************************
   #: 1
time: 2026-11-22 12:51:55.234
 sev: I
comp: WRITE
 ctx: conn87
  id: 51803
 msg: Slow query
attr: {type: remove, ns: shop.orders, appName: mongosh 2.14.2, command: {q: {amount: {$lt: {$numberDecimal: 300}}}, limit: 0}, planSummary: COLLSCAN, planningTimeMicros: 197, totalOplogSlotDurationMicros: 10094, keysExamined: 0, docsExamined: 13333, ndeleted: 8000, keysDeleted: 32000, numYields: 13, locks: {ParallelBatchWriterMode: {acquireCount: {r: 14}}, FeatureCompatibilityVersion: {acquireCount: {w: 14}}, ReplicationStateTransition: {acquireCount: {w: 14}}, Global: {acquireCount: {w: 14}}, Database: {acquireCount: {w: 14}}, Collection: {acquireCount: {w: 14}}}, flowControl: {acquireCount: 14}, readConcern: {level: local, provenance: implicitDefault}, storage: {data: {bytesRead: 124878, timeReadingMicros: 208}}, cpuNanos: 72781484, remote: "192.168.107.6:33382", durationMillis: 76}
1 row in set
(showing the last 1 of 5 rows)
```

```
> mt.log({startup: true})
-- db.adminCommand({getLog: 'startupWarnings'})
+---+-------------------------+-----+---------+---------------+-------+------------------------------------------+------------------------------------------+
| # | time                    | sev | comp    | ctx           | id    | msg                                      | attr                                     |
+---+-------------------------+-----+---------+---------------+-------+------------------------------------------+------------------------------------------+
| 1 | 2026-11-22 12:51:27.314 | W   | CONTROL | initandlisten | 22120 | Access control is not enabled for the... |                                          |
| 2 | 2026-11-22 12:51:27.314 | W   | CONTROL | initandlisten | 22184 | Soft rlimits for open file descriptor... | {currentValue: 20480, recommendedMini... |
+---+-------------------------+-----+---------+---------------+-------+------------------------------------------+------------------------------------------+
2 rows in set
```

- `getLog` keeps only the last 1024 lines in memory; for older lines, read the log file.
- Since 4.4 the log is JSON: `msg` is a fixed template (such as `Slow query`) and the details are in `attr`, which is cut in a table; use `{vertical: true}` or `{maxCol: 0}` to see it all. Before 4.4 each line is plain text, all in `msg`, with no `id` / `attr` columns.
- Filters (`grep`, `sev`) apply first, then the last `n` lines are taken; the footer shows how many lines matched.
- On 4.2 and earlier, startup warnings are multi-line text at level `I` (`** WARNING: ...`), so `{sev: 'W'}` filters them out; use `mt.log({startup: true})` instead.

### Or wrap the native commands yourself

| MySQL habit | mongosh + MongoTab |
|---|---|
| `SHOW PROCESSLIST` | `t(db.currentOp({active: true}).inprog, 'opid,secs_running,op,ns,client,desc')` |
| `SHOW REPLICA STATUS` | `t(rs.status().members, 'name,stateStr,health,optimeDate,syncSourceHost,lastHeartbeat')` |
| `SHOW DATABASES` | `t(db.adminCommand({listDatabases: 1}).databases)` |
| `SHOW INDEX FROM t` | `t(db.orders.getIndexes())` |
| `SHOW GLOBAL STATUS` | `t(db.serverStatus(), 'connections,opcounters,mem')` |

A single large document (`rs.status()`, `serverStatus()`) is shown as vertical key/value pairs, and any array of documents inside it (such as `members`) becomes its own sub-table.
Column selection can reach into sub-tables too: `t(rs.status(), 'set,myState,members.name,members.stateStr')`.

To look up more MySQL commands and their MongoDB equivalents, try the online tool [DBA Command Finder](https://www.solidstack.io/dba-command-finder) (runs in your browser, nothing to install; in Chinese): type a MySQL command or what you want to do (e.g. `SHOW SLAVE STATUS\G`) and it shows the matching mongosh command, which versions support it and how the fields map. Every command is tested on real databases version by version, and it also covers Redis, PostgreSQL and TiDB. Wrap what you find in `t()` / `g()` to get a table.

The source, tests and data are in [yinx0004/dba-command-finder](https://github.com/yinx0004/dba-command-finder); if a command is missing or wrong, please [open an issue](https://github.com/yinx0004/dba-command-finder/issues/new).

## Display conventions

| BSON | Shown as |
|---|---|
| ObjectId | hex string |
| Date | `2024-01-01 08:30:00[.123]`, UTC by default, time zone configurable |
| Long / Int32 / Double / Decimal128 | number, right-aligned |
| Timestamp | `2023-11-14 22:13:20 (1700000000:3)` |
| UUID / Binary subtype 3, 4 | UUID string |
| Other Binary | `Binary(subtype, base64 prefix..., N bytes)` |
| Value is null | `NULL` |
| Empty string `""` | blank (same as MySQL) |
| **Field missing from the document** | **`(missing)`**, dimmed in a terminal; `(无字段)` in Chinese |
| Newline / tab inside a string | `\n` / `\t` |

```
+-----+---------+--------+-----------+-----------+
| _id | orderNo | remark | coupon    | qty       |
+-----+---------+--------+-----------+-----------+
|   1 | SO1     | NULL   |           |         2 |
|   2 | SO2     |        | VIP10     | (missing) |
+-----+---------+--------+-----------+-----------+
```

Vertical output (`g()`) simply leaves missing fields out. `mt.csv()` follows the same rules as the table: `NULL`, empty, `(missing)`.
Once pasted into Excel, `NULL` and `(missing)` are plain text, not empty cells.

CJK characters count as 2 columns, so tables stay aligned. Cells longer than `maxCol` (default 40) are cut with `...`; vertical output is never cut.

## Options

Defaults and meanings of every option are in [All options](#all-options); change them in a session with [`mt.config()`](#session-defaults-mtconfig).

When `missingText` is unset it shows `(missing)` / `(无字段)` depending on the language; once you set it, that value is used in every language, e.g. `mt.config({missingText: '-'})`, and `''` leaves the cell blank.

Environment variables, read when the script loads:

- `MONGOTAB_TZ=+08:00`: default time zone. An invalid value falls back to UTC with a warning.
- `MONGOTAB_LANG=en` or `zh`: language of help text and messages. If unset, it follows `LC_ALL` / `LC_MESSAGES` / `LANG` (`zh*` means Chinese, anything else English). You can also switch in the session with `mt.config({lang: 'en'})`.

## Compatibility

Every PR and every push to main runs [test/compat.js](test/compat.js) against a real database in GitHub Actions:

- mongosh: MongoDB 4.4, 5.0, 6.0, 7.0 and 8.0, each with mongosh 1.8.0 and the newest 2.x; MongoDB 4.0 with mongosh 1.8.0 and 1.10.6 (mongosh 2.x cannot connect to 4.0). 12 jobs.
- Legacy mongo shell: MongoDB 3.6, 4.0, 4.2, 4.4 and 5.0, each with its own `mongo` against a server of the same version. 5 jobs.

All on single-node replica sets. In these jobs `test/run.sh` then runs a read-only audit: it sets the command log level to 1 (every command is logged), runs every `mt` command once from a client container of its own ([test/audit.js](test/audit.js)), and reads the server log to check that every command that client sent is on a list of read-only commands, with no write log lines ([test/audit-check.js](test/audit-check.js)). The audit's connections are found by the client's address and the server's clock (the 3.6 legacy shell does not send the appName from the connection string); both the JSON log of 4.4+ and the text log before it are read. [test/shard.js](test/shard.js) also runs on a sharded cluster (config server, 3 shards, mongos; see [test/shard.sh](test/shard.sh)), followed by [test/shard-down.js](test/shard-down.js) with one shard stopped, with MongoDB 3.6 (legacy `mongo`), 4.4 (mongosh 1.8.0), 5.0, 7.0 and 8.0 (mongosh 2.x): 5 jobs. [test/auth.js](test/auth.js) runs against a mongod started with `--auth` (see [test/auth.sh](test/auth.sh); logged in as root and as a user that may not list users) with 3.6 (legacy `mongo`), 4.4 (mongosh 1.8.0) and 8.0 (mongosh 2.x): 3 jobs. [test/flow.js](test/flow.js) runs on a two-member replica set (see [test/flow.sh](test/flow.sh): normal, throttled while the secondary is `fsyncLock`'ed, after it caught up, and on the secondary) with 4.2 (legacy `mongo`), 4.4 (mongosh 1.8.0) and 8.0 (mongosh 2.x): 3 jobs. [test/isync.js](test/isync.js) runs while a new member goes through initial sync, held at each step with failpoints (see [test/isync.sh](test/isync.sh): part way through copying after two failed attempts, on the primary, just before it finishes, and after) with 3.6 (legacy `mongo`), 4.4 (mongosh 1.8.0) and 8.0 (mongosh 2.x): 3 jobs. [test/concern.js](test/concern.js) runs on a replica set with an arbiter whose primary counts write concerns (see [test/concern.sh](test/concern.sh): implicit defaults, counts per level, the connection's settings, and after `setDefaultRWConcern`; then a member delayed by 30 seconds is added for [test/lag.js](test/lag.js), checking that `mt.check()` counts only the lag beyond the delay; finally the primary steps down and takes the primary back on priority, and [test/elect.js](test/elect.js) checks the reason, the predecessor and the primary changes in `mt.elections()`) with 4.2 (legacy `mongo`), 4.4 (mongosh 1.8.0) and 8.0 (mongosh 2.x): 3 jobs. It also runs [test/format.js](test/format.js) (no database; covers formatting, `load()` paths and the `MONGOTAB_LANG` / `MONGOTAB_TZ` variables) with mongosh 1.8.0 and 2.14.2 on Linux, macOS and Windows, and with the legacy `mongo` from the 5 versions above.

To run them locally (needs Docker):

```bash
test/run.sh mongo:7.0
```

```bash
# the second argument picks the client image: mongo:6.0.4 ships mongosh 1.8.0
test/run.sh mongo:4.4 mongo:6.0.4
```

```bash
# images without mongosh use the legacy mongo; where both exist, pick it with MONGO_SHELL=mongo
test/run.sh mongo:4.0
MONGO_SHELL=mongo test/run.sh mongo:5.0
```

```bash
# on a sharded cluster
test/shard.sh mongo:7.0
MONGO_SHELL=mongo test/shard.sh mongo:3.6
```

```bash
# against a mongod with authentication on
test/auth.sh mongo:7.0
MONGO_SHELL=mongo test/auth.sh mongo:3.6
```

```bash
# flow control on a two-member replica set
test/flow.sh mongo:7.0
MONGO_SHELL=mongo test/flow.sh mongo:4.2
```

```bash
# initial sync
test/isync.sh mongo:7.0
MONGO_SHELL=mongo test/isync.sh mongo:3.6
```

```bash
# read and write concern (replica set with an arbiter)
test/concern.sh mongo:7.0
MONGO_SHELL=mongo test/concern.sh mongo:4.2
```

```bash
# what metrics.commands counts as failed (tests MongoDB itself, not run in CI; results in docs/cmdstats-failed.en.md)
test/cmdfail.sh mongo:3.6 mongo:4.4 mongo:8.0
```

```bash
# formatting only, no database
mongosh --nodb test/format.js
test/format.sh mongo:4.0
```

### Legacy mongo shell

Since [v0.2.0](https://github.com/yinx0004/mongosh-table/releases/tag/v0.2.0) the legacy `mongo` command that ships with MongoDB 5.0 and earlier (prompt like `rs0:PRIMARY>`) works too. Load it the same way as in mongosh, with `mongo` in place of `mongosh`:

```js
load('/path/to/mongotab.js')
```

```bash
mongo "mongodb://user@host:27017/admin" /path/to/mongotab.js --shell
```

> **Versions:** v0.1.x does not support the legacy shell. v0.1.0 fails there with `TypeError: root is undefined`, and v0.1.1 says "MongoTab needs mongosh". If you see either, get the latest version from [Download](#download). For the changes and what was tested, see the [v0.2.0 release notes](https://github.com/yinx0004/mongosh-table/releases/tag/v0.2.0).

Tables, vertical output, CSV and all BSON types look the same as in mongosh. A few things differ because the legacy shell lacks what mongosh provides:

| | mongosh | Legacy mongo shell |
|---|---|---|
| Time zone | `'UTC'`, `'local'`, `'+08:00'`, `'Asia/Shanghai'` | No names like `'Asia/Shanghai'`; use an offset such as `'+08:00'` |
| `MONGOTAB_LANG` / `MONGOTAB_TZ` | Read | Read on 4.4 and 5.0; 3.6–4.2 cannot read them, so it starts in English and UTC; switch with `mt.config({lang: 'zh', tz: '+08:00'})` |
| Terminal width | Detected | Unknown, assumed 160 columns; on a narrower terminal use `mt.config({width: 120})` |
| Color | On in a terminal | Off; turn on with `mt.config({color: true})` |

To apply settings on every connection, put them in the start command:

```bash
mongo "mongodb://user@host:27017/admin" --eval "load('/path/to/mongotab.js'); mt.config({lang: 'zh', tz: '+08:00'})" --shell
```

### MongoDB 4.0

For MongoDB 4.0 use either the legacy `mongo` (see above) or **mongosh 1.x**. mongosh 2.x does not work: it needs MongoDB 4.2 or later and fails with `requires at least 8 (MongoDB 4.2)`.

If you prefer mongosh, 1.x runs straight from the archive, needs no root and leaves the existing `mongo` alone. On Linux x64 (1.10.6 is the last 1.x release):

```bash
curl -fLO https://downloads.mongodb.com/compass/mongosh-1.10.6-linux-x64.tgz && tar xzf mongosh-1.10.6-linux-x64.tgz
```

```bash
./mongosh-1.10.6-linux-x64/bin/mongosh "mongodb://user@host:27017/admin" /path/to/mongotab.js --shell
```

For other systems, replace `linux-x64.tgz` in the link with `darwin-arm64.zip` (Apple silicon Mac), `darwin-x64.zip` (Intel Mac) or `win32-x64.zip` (Windows).

## License

[MIT](LICENSE) © 2026 Sherry Yin
