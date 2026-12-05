# Server activity: health check, operations, locks and waits

[中文](../zh/activity.md) | **English** · [← README](../../README.en.md)

Example output comes from a 3-node replica set (`db1` / `db2` / `db3`) with 20,000 orders in `shop.orders`; the output is real. For every option and output column of a command, run `mt.help('name')` in the shell; what all commands share, cost levels and the pressure guard are in [For DBAs](commands.md).

## mt.check(): health check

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
| `sharding` (mongos and config servers) | config servers, config server members, config server commit point (on a config server), shards, routing table refreshes, other mongos, balancer, migrations in the last 24 hours, metadata size, distributed locks | `mt.pool()`, `mt.shards()`, `mt.log()`, `mt.status()`, `mt.balancer()`, `mt.repl()` |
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
- SKIP only means not applicable: replica set checks on a standalone, the two cache checks when the storage engine is not WiredTiger. On a mongos or a config server the checks are different; see [On a mongos](#on-a-mongos) and [On a config server](#on-a-config-server) below.
- `{issues: true}` shows WARN, CRIT and UNKNOWN.
- **A domain's status** is the worst in it (CRIT > WARN > UNKNOWN > INFO > OK > SKIP); when it has UNKNOWN or SKIP checks, `detail` adds how many and why, so WARN never hides UNKNOWN. The collections domain also gives how many collections the scan covered, apart from the number of checks.
- **Next steps** list only CRIT and WARN domains, CRIT first. The commands come from a fixed table per check (the last column above), all read-only diagnostics, L1 / L2 first; when the pressure guard fires, L3 commands say to wait until the pressure eases. Actions that change things (`db.fsyncUnlock()`, `setParameter` and so on) stay in the `advice` column with their preconditions and never become next steps. MongoTab never runs any of them.
- **Conclusion**: when nothing is wrong it says "no issues found"; with UNKNOWN checks, or SKIP because of quick mode or the pressure guard, it says the check is incomplete instead. SKIP for checks that do not apply (replication on a standalone) does not count as not checked.
- **`{domain}`**: shows only the chosen domains, and the counts on the last line cover only them (before `{issues: true}` filtering); without `collections` there is no per-collection scan, L2 like `quick`. With `collections` chosen, quick mode, the pressure guard, the open-file guard and `maxColls` / `budgetMs` still apply. A wrong name is reported before any request is sent.
- When grouped, the four checks skipped by quick mode or the pressure guard are shown as SKIP with the reason as the value; `{group: false}` gives the old flat table without the `domain` column, domain statuses or next steps.
- The `advice` column holds advice or read-only commands to look further. Anything that changes the server (fsyncUnlock, turning the TTL thread back on, the profiler level, growing the oplog, compact) comes with a condition first, e.g. an fsyncLock may belong to a running backup; MongoTab never runs them itself.
- The four per-collection checks (TTL overdue, redundant indexes, unused indexes, reusable space) share one pass: one `listCollections` per database, one `getIndexes` and one `$collStats` per collection, `$indexStats` only after 7 days of uptime, plus one query for the oldest document per TTL index.
- By default the pass stops after 1000 collections (`maxColls`) or 30 seconds (`budgetMs`), which `mt.config()` can change; it also stops when open files plus connections get close to 80% of the limit (that stop cannot be turned off). It goes through databases and collections in name order. Collections it did not reach are not treated as fine: if these checks found nothing they are UNKNOWN with "only the first 1000/15000 collections checked (maxColls 1000)"; if they found problems they are WARN with that note added. The last line says how many collections were checked. If `budgetMs` runs out while listing collections, these checks are UNKNOWN too, naming the databases not fully listed, and the total is shown as `M+`.
- When cache used, cache dirty, read / write tickets, lock queue or connections is CRIT, the server is already struggling, so the per-collection checks are skipped by default and the last line says why; `{ignorePressure: true}` runs them anyway (see [Pressure guard](commands.md#pressure-guard)). When `serverStatus` lacks one of these items it is UNKNOWN, not 0 and OK (cache and tickets are SKIP when the storage engine is not WiredTiger); when every item that applies is UNKNOWN, the pressure cannot be seen and the per-collection checks are skipped as for CRIT.
- Before 4.4 the profiler check is SKIP: the `profile` command takes a database lock and makes writes queue while a transaction is open or a long write runs (see [mt.profile()](queries.md#mtprofile-profiler-settings)), and `mt.check()` has to be safe to run during an incident, so it is not read; look with `mt.profile()` instead.
- Reading the oplog, listing databases, profile and the per-collection checks need a read ticket and carry `maxTimeMS`. Once one times out, the rest would most likely wait too, so they are not run one by one: they are marked UNKNOWN right away, with "not checked: find local.oplog.rs already exceeded maxTimeMS (10000 ms)". With read tickets exhausted, `mt.check()` finishes in about one `maxTimeMS`, and the checks that need no ticket (members, lag, cache, tickets, connections, long operations...) still report.
- With many collections, start with `{quick: true}` and then look at one database at a time with `mt.dupIdx('db')`, `mt.unusedIdx('db')`, `mt.ttl('db')`, `mt.frag('db')`.
- The thresholds in the table are defaults, common rules of thumb that do not fit every workload (long operations on an analytics database, lag on a replica in another data center); a WARN is not necessarily a problem, so look closer with the suggested command.
- Thresholds can be changed: `mt.check({thresholds: {...}})` for one run; `mt.config({checkThresholds: {...}})` for the session, until the next `load()`. Keys are in the "Threshold key" column; keys with a CRIT level take `[WARN, CRIT]`, WARN-only keys take one number. For `oplog` lower is worse, so WARN must be >= CRIT; for the others WARN cannot exceed CRIT; percentages cannot exceed 100. `mt.help('check')` lists every key, its default and any value changed in this session.
- `mt.config({checkThresholds: ...})` merges by key: setting it again changes only the keys given, a key set to `null` goes back to its default, and `checkThresholds: null` resets all. Changed thresholds are listed just before the last line of the output, e.g. `Changed thresholds: lag 30 / 300 s, oplog 48 / 6 h`.
- Bad values (unknown key, wrong count, wrong order, not a number) print one line of explanation and no check runs.

### On a mongos

On a mongos, `mt.check()` checks only that mongos and the cluster as it sees it: whether it can reach the config servers and each shard, routing table refreshes, whether the other mongos are still there, the balancer, and the metadata on the config servers (recent migrations, size, distributed locks). It does not look inside the shards: storage, replication, collections, FCV, the TTL thread and the profiler are mongod checks and are left out; run `mt.check()` again on each shard's primary.

| Check | Based on | WARN | CRIT | Threshold key |
|---|---|---|---|---|
| Config servers | the config server replica set's members in `connPoolStats` (as the replica set monitor sees them); how far `lastSeenConfigServerOpTime` in `serverStatus` is behind the local clock | a member unreachable; or ≥ 30 seconds behind | no primary or none reachable; or ≥ 120 seconds behind | `cfgLag` (seconds) |
| Shards | each shard in `listShards`, and its replica set in `connPoolStats` | a member unreachable (the primary is fine); an 8.0 config shard (the config server also acting as a shard) is INFO | a shard with no primary or none reachable | |
| Routing table refreshes | `shardingStatistics.catalogCache` | INFO: refreshing now, or failed refreshes since startup | | |
| Other mongos | `ping` in `config.mongos` (each mongos writes it every 10 seconds) | pinged in the last 24 hours but silent for over a minute; mixed versions among those still pinging | | |
| Config server members | the config server members in the replica set monitor (hidden members are not listed there) | fewer than 3 | | |
| Balancer | `balancerStatus` | INFO: off | | |
| Migrations, last 24 hours | `config.changelog` read newest first by `$natural` until 24 hours back: the result of `moveChunk.from` and `moveChunk.error` (counted as `mt.balancer()` does) | any failed | | |
| Metadata size | counts of `config.chunks` and `collections`, and how much of `changelog` is used (`collStats`) | INFO: listed only | | |
| Distributed locks | 3.6–6.0: locks held in `config.locks`, and their holders' pings in `config.lockpings` | held ≥ 15 minutes | held ≥ 60 minutes | `distLock` (seconds) |
| Long-running operations, long transactions | `$currentOp {localOps: true}`: only the requests on this mongos and the transactions started through it | as above | as above | `longOps`, `txns` |
| Connections, startup warnings | as above | | | |

A MongoDB 8.0 sharded cluster with `sh2` stopped, and another mongos stopped for two minutes:

```
> mt.check()
-- serverStatus, connPoolStats, getLog, $currentOp {localOps: true}; config servers: listShards, config.mongos, balancerStatus, config.changelog (newest first), collStats config.*, config.locks / lockpings
   host: mongos1
version: 8.0.4
   role: mongos
 uptime: 2m 32s
On a mongos this checks only this mongos and whether it can reach the config servers and each shard; it does not look inside the shards. Storage, replication, collections, FCV, the TTL thread and the profiler: run mt.check() on each shard's primary
+--------------+---------------------------+--------+------------------------------------------------------------------+----------------------------------------------------------------+
| domain       | check                     | status | value                                                            | advice                                                         |
+--------------+---------------------------+--------+------------------------------------------------------------------+----------------------------------------------------------------+
| sharding     | Config servers            | OK     | cfg: 1/1 reachable, primary up, heard from 1s ago                |                                                                |
|              | Config server members     | WARN   | 1 member                                                         | with fewer than 3 voting members, losing one leaves no primary |
|              | Shards                    | CRIT   | 3 shards: sh2 unreachable                                        | mt.pool(); mt.repl() on that shard                             |
|              | Routing table refreshes   | INFO   | since start: StaleConfig 11, failed 7, waited 0s                 | mt.status() for the rates                                      |
|              | Other mongos              | WARN   | 1 pinging; 1 silent for over a minute: mongos2:27017 2m 7s       | check the mongos process and log on that host                  |
|              | Balancer                  | INFO   | off                                                              | if it was not turned off on purpose: sh.startBalancer()        |
|              | Migrations, last 24 hours | OK     | 2 migrations                                                     |                                                                |
|              | Metadata size             | INFO   | chunks 7 (1.6 KB); collections 2; changelog 13.6 KB / 200.0 MB   |                                                                |
|              | Distributed locks         | SKIP   | from 7.0 DDL locks are not in config.locks                       |                                                                |
| concurrency  | Long-running operations   | OK     | none over 60 seconds                                             |                                                                |
| connections  | Connections               | OK     | 5 / 16384 (0.0%)                                                 | mt.conns()                                                     |
| transactions | Long transactions         | OK     | none open 30 seconds or more                                     |                                                                |
| config       | Startup warnings          | WARN   | 1 line: Access control is not enabled for the database. Read ... | mt.log({startup: true})                                        |
+--------------+---------------------------+--------+------------------------------------------------------------------+----------------------------------------------------------------+

── by domain ──
+--------------+--------+--------------------------------------+--------------------------------------------------+
| domain       | status | checks                               | detail                                           |
+--------------+--------+--------------------------------------+--------------------------------------------------+
| sharding     | CRIT   | CRIT 1, WARN 2, INFO 3, OK 2, SKIP 1 | SKIP 1: from 7.0 DDL locks are not in config.lo… |
| concurrency  | OK     | OK 1                                 |                                                  |
| connections  | OK     | OK 1                                 |                                                  |
| transactions | OK     | OK 1                                 |                                                  |
| config       | WARN   | WARN 1                               |                                                  |
+--------------+--------+--------------------------------------+--------------------------------------------------+

── next steps (read-only diagnostics, never run automatically) ──
  1. sharding (CRIT): mt.pool(), mt.shards()
  2. config (WARN): mt.log({startup: true})
CRIT 1, WARN 3, OK 5, INFO 3, SKIP 1
```

- **It does not connect to the shards.** Whether the config servers and each shard are reachable comes from this mongos's replica set monitor (`connPoolStats`): a stopped shard or config server shows as unreachable soon after, and reading it takes a few milliseconds (measured on 3.6–8.0.4). Only these read the config servers: `listShards`, `config.mongos`, `balancerStatus`, and `config.changelog`, `collStats` and `config.locks` / `config.lockpings` for the metadata checks, each with `maxTimeMS`.
- **When no config server member is reachable** none of these is sent (they were measured waiting out `maxTimeMS`): the shards are taken from `connPoolStats` instead, as the value says; other mongos, the balancer and the metadata checks are UNKNOWN, "not checked: no config server member is reachable". After one of them times out, the rest are not waited on either.
- **How far behind the config servers are** compares the config servers' time with the local clock, so any clock difference between the hosts is included. It is normally a few seconds (each mongos talks to the config servers every 10 seconds) and grows second by second while they are down. With the config servers down, reads and writes on unsharded databases kept working on 4.0, but a find on an unsharded database timed out on 8.0.4.
- **On 8.0.4 with the config servers down**, `$currentOp` on the mongos also waits out `maxTimeMS`, so long-running operations and long transactions are UNKNOWN and `mt.check()` takes about one `maxTimeMS` longer; on 4.0 it returns as usual.
- **Routing table refresh** counts are since startup (8.0 has failed refreshes right after a normal startup), so they are for reference and not a problem; the per-second numbers are `sharding.*` in [`mt.status()`](server.md#mtstatus-key-metrics).
- **Other mongos**: one silent for over 24 hours has most likely been retired long ago; its record stays in `config.mongos` and does no harm, so only the count is shown, as INFO. `_id` is each mongos's own host name and port.
- **Versions**: a 3.6 mongos has no `localOps` for `$currentOp`, so long-running operations are SKIP; transactions through mongos start in 4.2, so long transactions are SKIP on 3.6 and 4.0.
- The **metadata** checks are described under [On a config server](#on-a-config-server) below; through a mongos and directly on the config server they read the same data.
- `{domain: 'sharding'}` shows only this group; on a mongod (other than a config server) it has no rows.

### On a config server

Connected directly to a config server (`configsvr: true` in the replica set configuration, present on 3.6–8.0.4), `mt.check()` checks concurrency, connections, storage, replication and so on as on any replica set, plus a sharding group that looks only at this replica set and the metadata in the `config` db; for routing, whether the shards are reachable, and the balancer, use a mongos.

| Check | Based on | WARN | CRIT | Threshold key |
|---|---|---|---|---|
| Config server members | voting members in `replSetGetConfig` | fewer than 3: losing one can leave no primary, so metadata cannot change and a newly started mongos cannot read the routing table | | |
| Config server commit point | on the primary, `appliedOpTime` minus `lastCommittedOpTime` from `replSetGetStatus` | ≥ 30 seconds | ≥ 120 seconds | `cfgLag` (seconds) |
| Migrations, last 24 hours | as in the previous section | any failed | | |
| Metadata size | as in the previous section | INFO: listed only | | |
| Distributed locks | as in the previous section | held ≥ 15 minutes | held ≥ 60 minutes | `distLock` (seconds) |

The config server (a one-node replica set) of a MongoDB 8.0 sharded cluster:

```
> mt.check()
-- serverStatus, currentOp, replSetGetStatus, getLog, getParameter; per collection (maxColls 1000, budgetMs 30000): getIndexes, $collStats, $indexStats
   host: cfg1
version: 8.0.4
   role: PRIMARY (cfg)
 uptime: 38s
-- config server: replSetGetConfig; on the primary: config.changelog (newest first), collStats config.chunks / collections / changelog, config.locks / lockpings
config server: the sharding section covers only this replica set and the metadata in the config db; for routing, shards and the balancer run mt.check() on a mongos
+--------------+-----------------------------+--------+------------------------------------------------------------------+----------------------------------------------------------------+
| domain       | check                       | status | value                                                            | advice                                                         |
+--------------+-----------------------------+--------+------------------------------------------------------------------+----------------------------------------------------------------+
| sharding     | Config server members       | WARN   | 1 member                                                         | with fewer than 3 voting members, losing one leaves no primary |
|              | Config server commit point  | OK     | the commit point is 0s behind the newest write                   |                                                                |
|              | Migrations, last 24 hours   | OK     | 2 migrations                                                     |                                                                |
|              | Metadata size               | INFO   | chunks 7 (1.6 KB); collections 2; changelog 13.6 KB / 200.0 MB   |                                                                |
|              | Distributed locks           | SKIP   | from 7.0 DDL locks are not in config.locks                       |                                                                |
| concurrency  | Writes locked (fsyncLock)   | OK     | not locked                                                       |                                                                |
|              | Read/write tickets          | OK     | read 0/10, write 0/10                                            | mt.ps()                                                        |
|              | Lock queue                  | OK     | readers 0, writers 0                                             | mt.locks()                                                     |
|              | Long-running operations     | OK     | none over 60 seconds                                             |                                                                |
|              | Lock waits                  | OK     | 0                                                                |                                                                |
|              | Index builds                | OK     | 0                                                                |                                                                |
| connections  | Connections                 | OK     | 39 / 16384 (0.2%)                                                | mt.conns()                                                     |
| transactions | Long transactions           | OK     | none open 30 seconds or more                                     |                                                                |
| storage      | Cache used                  | OK     | 0.0% (453.2 KB / 7.3 GB)                                         | mt.cache()                                                     |
|              | Cache dirty                 | OK     | 0.0% (421.0 KB)                                                  | mt.status()                                                    |
|              | Disk space (data directory) | OK     | 57.3% (47.3 GB / 82.6 GB)                                        | mt.dbs()                                                       |
| replication  | Replica set members         | OK     | 1 member, all healthy                                            | mt.repl()                                                      |
|              | Replication lag             | OK     | 0s                                                               | mt.repl()                                                      |
|              | Oplog window                | INFO   | 35s, not full yet (0.0% used), too early to estimate how much... | mt.oplog()                                                     |
| config       | Startup warnings            | WARN   | 7 lines: Access control is not enabled for the database. Read... | mt.log({startup: true})                                        |
|              | FCV                         | OK     | FCV 8.0, binary 8.0                                              |                                                                |
|              | TTL thread                  | OK     | running                                                          |                                                                |
|              | Profiler                    | OK     | no database at level 2                                           |                                                                |
| collections  | TTL overdue                 | SKIP   | a config server has no user collections                          |                                                                |
|              | Redundant indexes           | SKIP   | a config server has no user collections                          |                                                                |
|              | Unused indexes              | SKIP   | a config server has no user collections                          |                                                                |
|              | Reusable disk space         | SKIP   | a config server has no user collections                          |                                                                |
+--------------+-----------------------------+--------+------------------------------------------------------------------+----------------------------------------------------------------+

── by domain ──
+--------------+--------+------------------------------+------------------------------------------------------------------+
| domain       | status | checks                       | detail                                                           |
+--------------+--------+------------------------------+------------------------------------------------------------------+
| sharding     | WARN   | WARN 1, INFO 1, OK 2, SKIP 1 | SKIP 1: from 7.0 DDL locks are not in config.lo…                 |
| concurrency  | OK     | OK 6                         |                                                                  |
| connections  | OK     | OK 1                         |                                                                  |
| transactions | OK     | OK 1                         |                                                                  |
| storage      | OK     | OK 3                         |                                                                  |
| replication  | INFO   | INFO 1, OK 2                 |                                                                  |
| config       | WARN   | WARN 1, OK 3                 |                                                                  |
| collections  | SKIP   | SKIP 4                       | SKIP 4: a config server has no user collections; collection s... |
+--------------+--------+------------------------------+------------------------------------------------------------------+

── next steps (read-only diagnostics, never run automatically) ──
  1. config (WARN): mt.log({startup: true})
WARN 2, OK 18, INFO 2, SKIP 5
```

- **Commit point**: mongos reads metadata with majority read concern, and metadata writes (migrations, creating or dropping collections) wait for the majority too, so a stuck commit point stalls them and mongos reads stale metadata. A config server always has writes (each mongos writes `config.mongos` every 10 seconds); with no writes the two values are equal. Computed on the primary only; SKIP on a secondary.
- **The three config db checks** read only on the primary; on a secondary they are SKIP (see them on the primary).
- **Migrations**: `config.changelog` is a 200 MB capped collection with only the `_id` index on 3.6–8.0.4, so filtering or sorting on time scans all of it. Here it is read newest first by `$natural`, stopping at the first entry older than 24 hours and closing the cursor, at most 20,000 entries; when 20,000 are read, the value says "only the latest 20000 changelog entries were read" and the time they cover, and finding no failure is INFO. Each process writes the changelog with its own clock, so the 24-hour boundary may be off by a few seconds.
- **Metadata size** is only the counts and sizes from `collStats`; no collection is scanned (a few milliseconds through a mongos or directly). There is no reliable figure for how many chunks is too many, so it is listed only; for the distribution and jumbo chunks see [`mt.shards()`](replication.md#mtshards-sharded-cluster) (which scans every chunk).
- **Distributed locks**: on 3.6–6.0 the locks taken by DDL and migrations are in `config.locks`, held when `state` is not 0 (indexed on `{state: 1, process: 1}`, at most 100 read). With the balancer on there is no lock held all the time (measured on 3.6, 4.0, 5.0, 6.0); a stalled migration holds its collection's lock, with `process` ConfigServer (3.6, 4.0) or config (5.0, 6.0). Holders ping `config.lockpings` every 30 seconds; a holder whose lock and ping are both older than the `distLock` WARN line is named, as it is most likely gone. A holder with no entry in `config.lockpings` is not: ConfigServer writes none until the balancer has run (measured on 3.6 and 4.0). From 7.0 there is no `config.locks`, and this check is SKIP.
- **The per-collection checks** leave out admin, config and local, so with no user collections on the config server their four checks are SKIP ("a config server has no user collections") instead of "0/0 collections checked"; an 8.0 config shard has user collections and is checked as usual.
- Sessions are not checked: `config.system.sessions` is not on the config server but on the shards (measured on 3.6–8.0.4).

## mt.ps(): running operations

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

## mt.cursors(): open cursors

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

## mt.top(): time per collection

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

## mt.latency(): read / write latency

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

## mt.locks(): lock waits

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

## mt.waits(): every kind of wait

A first look at what everything is waiting on when something is wrong: locks, read / write tickets, flow control, write conflicts, the cache, application threads reading and writing disk, and WiredTiger internal locks, in one table. Like MySQL's `performance_schema.events_waits_summary_global_by_event_name`. It runs `db.serverStatus()` twice (1 s apart by default) and `$currentOp` once.

```js
mt.waits()                 // the waits in this one second
mt.waits({interval: 5})    // sample 5 s apart
mt.waits({interval: 0})    // read once: totals since startup
mt.waits({all: true})      // also list rows with no waits
```

| Field | Meaning |
|---|---|
| `activeOps` / `waitingForLock` / `waitingForFlowControl` (header) | right now: operations running on client connections (not counting `$currentOp` itself or drivers' heartbeat long polls: from 4.4 drivers wait for topology changes with a `hello` that carries `maxAwaitTimeMS`, which stays active and can number in the hundreds or thousands with many connections; `mt.ps()` leaves them out too); those waiting for a lock or for flow control (internal threads included) |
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

## mt.conflicts(): write conflicts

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

## mt.hot(): hot spots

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

### Over a recent period: `{history: true}`

Running writes are a single moment, and fast writes are hard to catch. Add `{history: true}` to also read the last 30 seconds of the oplog and count, per document, which ones were written most:

```js
mt.hot('shop', {history: true})                      // the documents updated most in the last 30 s
mt.hot({history: true, op: 'write', seconds: 60})    // inserts, updates and deletes together, over the last 60 s
```

| Option | Meaning |
|---|---|
| `seconds` | how many recent seconds of the oplog to read, default 30 |
| `op` | which writes to count: `'update'` (default; hot updates are the ones most tied to write conflicts), `'insert'`, `'delete'`, `'write'` (all, with a `writes` column: updates, inserts and deletes) |
| `maxEntries` | most oplog entries to read, default 50000; it stops there (on 3.6 to 4.2 it keeps the newest) |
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

- **How the oplog is read**: the server reads by time only, so it does not scan the whole oplog, and returns only the few fields used (time, operation, collection, `_id`), not the documents. From 4.4 it reads forward from `seconds` ago; on 3.6 to 4.2 it reads from the newest entry back and stops at `seconds` ago (on these versions, jumping to the start needs `oplogReplay`, and with it the server ignores the projection and returns every entry whole; see the [oplog benchmark](bench-oplog.md)). Collection and operation are filtered in the shell, and it stops after `maxEntries` entries: from 4.4 those are the earliest ones, on 3.6 to 4.2 the newest. There is no collection filter on the server because, when the target collection is a small part, the server would still read the whole period. When a limit or `maxTimeMS` cuts it short, the notes say how much was covered. The run above read 29,000 entries in under a second. It costs the primary too, so you can run it on a secondary (the oplog is the same).
- **It counts document-level writes**: an `updateMany` that changes n documents is n oplog entries; an update that changes nothing is not in the oplog; only successful writes are there, so for conflict retries and writes that failed see `mt.conflicts()`. Documents are counted by `_id`.
- **Transactions**: `applyOps` is expanded and each item counts once. Large transactions split into several entries (4.2+) count as usual. Cross-shard transactions (`prepare`) count only when their commit is in what was read; aborted ones do not count; writes whose commit was not seen are counted under the table.
- **Through mongos** the oplog cannot be read: run it on a member of each shard (a secondary if you can).

## mt.txns(): open transactions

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
