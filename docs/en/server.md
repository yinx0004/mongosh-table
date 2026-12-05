# Instance, connections and users

[中文](../zh/server.md) | **English** · [← README](../../README.en.md)

Example output comes from a 3-node replica set (`db1` / `db2` / `db3`) with 20,000 orders in `shop.orders`; the output is real. For every option and output column of a command, run `mt.help('name')` in the shell; what all commands share, cost levels and the pressure guard are in [For DBAs](commands.md).

## mt.status(): key metrics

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
| `sharding.configLag` | how long since it last heard from the config servers: `lastSeenConfigServerOpTime` (the config servers' time) against the local clock, clock differences included; normally a few seconds |
| `sharding.staleConfig/s` / `refreshes/s` / `failedRefreshes/s` / `refreshWaitMs/s` | routing table (`catalogCache`): StaleConfig errors, refreshes and failed refreshes, and milliseconds spent waiting for refreshes, per second; with `{interval: 0}` the totals since startup, the wait as a duration (`refreshWait`) |
| `sharding.activeRefreshes` | routing table refreshes in progress |
| `sharding.allShards` | for each kind of read or write, how many went to all shards out of how many, e.g. `find 3/24`: in the interval (since startup with `{interval: 0}`); kinds with none are left out, `0` when there are none at all. On a mongos from 4.0 |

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

`sharding.*` shows only when `serverStatus` has a `sharding` section (every mongos does). Through a mongos, with the config servers down for about 50 seconds, `sharding.configLag` reached 50-odd seconds (measured on 3.6–8.0.4); the failed refresh total is not 0 right after a normal 8.0 startup, so look at the rates. For the full picture see [mt.check() on a mongos](activity.md#on-a-mongos). The extra lines on a mongos:

```
> mt.status()
...
        sharding.configLag: 2s
    sharding.staleConfig/s: 0
      sharding.refreshes/s: 0
sharding.failedRefreshes/s: 0
  sharding.refreshWaitMs/s: 0
  sharding.activeRefreshes: 0
        sharding.allShards: 0
```

## mt.host(): machine and process information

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

## mt.vars(): runtime parameters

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

## mt.conns(): where connections come from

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

## mt.pool(): outgoing connection pools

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

## mt.users(): users and custom roles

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

## mt.log(): recent log lines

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
