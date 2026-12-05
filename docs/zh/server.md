# 实例、连接和用户

**中文** | [English](../en/server.md) · [← README](../../README.md)

示例输出来自一个 3 节点副本集（`db1` / `db2` / `db3`），`shop.orders` 里有 2 万条订单，都是真实跑出来的。每个命令的全部选项和输出列，在 shell 里用 `mt.help('名字')` 看；所有命令共同的约定、开销等级和压力保护见 [DBA 常用命令](commands.md)。

## mt.status()：关键指标

相当于 `SHOW GLOBAL STATUS`，从 `serverStatus` 里挑出常看的指标。

```js
mt.status()                 // 间隔 1 秒采样两次，ops/s 和 network/s 是每秒的量
mt.status({interval: 5})    // 间隔 5 秒
mt.status({interval: 0})    // 只取一次，显示 opcounters 启动以来的累计值
```

| 字段 | 说明 |
|---|---|
| `host` / `version` / `role` / `uptime` | 主机、版本、角色（副本集名）、运行时长 |
| `ops/s.*` | 每秒的 insert / query / update / delete / getmore / command 次数 |
| `connections.*` | 当前连接数、还能建多少 |
| `activeClients.*` | 正在执行读、写操作的客户端数 |
| `queue.*` | 在排队等锁的读、写操作数，持续不为 0 说明有压力 |
| `network/s.*` | 每秒进、出流量 |
| `mem.*` | 常驻内存、虚拟内存 |
| `cache.*` | WiredTiger 缓存：已用、上限、脏数据 |
| `sharding.configLag` | 多久没和配置服务器通信：`lastSeenConfigServerOpTime`（配置服务器的时间）和本机时间比，时钟差也算在里面；正常是几秒 |
| `sharding.staleConfig/s` / `refreshes/s` / `failedRefreshes/s` / `refreshWaitMs/s` | 路由表（`catalogCache`）：StaleConfig 错误、刷新、刷新失败的次数和等刷新的毫秒数，每秒的量；`{interval: 0}` 时是启动以来的累计，等刷新写成时长（`refreshWait`） |
| `sharding.activeRefreshes` | 正在进行的路由表刷新 |
| `sharding.allShards` | 每种读写里发到全部分片的次数 / 总次数，如 `find 3/24`：这段时间里的（`{interval: 0}` 时是启动以来的），没有的不写，都没有是 `0`。mongos 上 4.0 起才有 |

```
> mt.status()
-- db.serverStatus()，间隔 1 秒采样两次算 ops/s
                 host: db1
              version: 7.0.48
                 role: PRIMARY (rs0)
               uptime: 32s
         ops/s.insert: 0
          ops/s.query: 0
         ops/s.update: 0
         ops/s.delete: 0
        ops/s.getmore: 0
        ops/s.command: 4
  connections.current: 20
connections.available: 8172
activeClients.readers: 1
activeClients.writers: 0
        queue.readers: 0
        queue.writers: 0
         network/s.in: 1.1 KB
        network/s.out: 75.3 KB
         mem.resident: 217.0 MB
          mem.virtual: 1.1 GB
           cache.used: 22.2 MB
            cache.max: 7.3 GB
          cache.dirty: 11.0 MB
```

`sharding.*` 只在 `serverStatus` 里有 `sharding` 段时显示（mongos 上都有）。经 mongos 看，配置服务器停了 50 秒左右时 `sharding.configLag` 涨到 50 多秒（3.6～8.0.4 实测）；路由表刷新失败的累计值在 8.0 正常启动后就不是 0，要看每秒的量。完整的判断见 [mt.check() 在 mongos 上](activity.md#在-mongos-上)。连 mongos 时多出来的几行：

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

## mt.host()：机器和进程信息

接手一个实例时先看看它跑在什么机器上、用什么参数启动的，相当于 MySQL 的 `SHOW VARIABLES LIKE 'version%'` 加上服务器信息。

```js
mt.host()                       // 机器、操作系统、mongod、启动参数
mt.host({all: true})            // 再加上全部启动参数（parsed.*）
mt.host('mongod,startup')       // 只看某几组；也可以 {cols: 'host.memory,startup.*'}
```

| 分组 | 字段 |
|---|---|
| `host.*` | hostname、platform（部署方式，见下文）、cpuArch、cpuCores、cpuAvailable（容器限制了 CPU 时）、physicalCores、cpuSockets、memory、memLimit（容器限制和内存不同时才显示）、numa、numaNodes、time |
| `os.*` | type、name、version、kernel、libc、maxOpenFiles（低于 64000 会提示） |
| `mongod.*` | version、edition（community / enterprise）、gitVersion、allocator、jsEngine、openssl、fcv、storageEngine、process、pid、uptime、cacheMax（WiredTiger 缓存上限，超过可用内存 80% 时提示） |
| `startup.*` | argv、config、dbPath、port、bindIp、replSet、oplogSizeMB、authorization、keyFile、logPath、cacheSizeGB（没设的不显示） |

下面是跑在 2 GB 内存限制的容器里、指定了缓存和 oplog 大小的实例：

```
> mt.host()
-- db.hostInfo(); db.serverBuildInfo(); db.adminCommand({getCmdLineOpts: 1}); db.serverStatus()
       host.hostname: db1
       host.platform: 容器（内存限制 2.0 GB，mongod 是 1 号进程），运行在虚拟机上（内核 7.0.11-orbstack-00360-gc9bc4d96ac70）
        host.cpuArch: aarch64
       host.cpuCores: 10
  host.physicalCores: 1
     host.cpuSockets: 1
         host.memory: 15.7 GB
       host.memLimit: 2.0 GB
           host.numa: false
      host.numaNodes: 1
           host.time: 2026-11-22 17:32:38.234
             os.type: Linux
             os.name: Ubuntu
          os.version: 22.04
           os.kernel: 7.0.11-orbstack-00360-gc9bc4d96ac70
             os.libc: 2.35
     os.maxOpenFiles: 20480（建议至少 64000）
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
       mongod.uptime: 15s
     mongod.cacheMax: 512.0 MB
        startup.argv: mongod --replSet rs0 --bind_ip_all --oplogSize 2048 --wiredTigerCacheSizeGB 0.5 --dbpath /data/db
      startup.dbPath: /data/db
      startup.bindIp: *
     startup.replSet: rs0
 startup.oplogSizeMB: 2048
 startup.cacheSizeGB: 0.5
```

- 来自 `hostInfo`、`buildInfo`、`getCmdLineOpts`、`serverStatus`，需要 `clusterMonitor` 之类的权限；某一部分拿不到时那一组就少几行。
- 文件句柄数之外，其他问题（如 NUMA、透明大页）mongod 启动时会写成启动警告，用 `mt.check()` 或 `mt.log({startup: true})` 看。

**部署方式（`host.platform`）**

mongod 本身不知道自己跑在什么上面，`platform` 是根据下面这些迹象推断的，后面括号里写着依据：

| 显示 | 依据 |
|---|---|
| 容器 | 内存限制（`memLimit` 小于机器内存）、CPU 限制（`cpuAvailable` 小于核数，7.0 起）、mongod 是 1 号进程 |
| 虚拟机 | CPU 标志 `hypervisor`（x86 虚拟机都有）；内核名带 `-aws`、`-azure`、`-gcp`、`-oracle`、`orbstack`、`linuxkit`、`microsoft-standard` 等（ARM 云主机没有 hypervisor 标志，靠这个） |
| 容器，运行在虚拟机上 | 两类迹象都有，比如云上的 Kubernetes |
| 可能是物理机 | 没有容器和虚拟机迹象，且有多路 CPU 或多个 NUMA 节点 |
| 物理机或无法判断 | 什么迹象都没有 |

不同部署方式要注意的：

- **物理机**：多路 CPU（多个 NUMA 节点）时要用 `numactl --interleave=all` 启动 mongod，并关闭 `vm.zone_reclaim_mode`，否则 mongod 会在启动警告里提示；`numaNodes` 大于 1 就要留意。
- **虚拟机**：CPU 被别的虚拟机抢（steal）、内存气球（ballooning）、超卖，这些在 mongod 里看不到，要看虚拟化平台或云监控；数据盘别用共享的低性能存储。
- **容器**：`memory`、`cpuCores` 通常是宿主机的，`memLimit`、`cpuAvailable` 才是容器自己的。WiredTiger 缓存默认按（内存 − 1 GB）的一半算：4.4 起认容器的内存限制，**4.4 之前看不到容器的内存限制，会按宿主机内存算，缓存可能比容器内存还大**，这时 `cacheMax` 后面会提示，要用 `--wiredTigerCacheSizeGB` 显式设小。

- 文件句柄数（`ulimit -n`）MongoDB 建议至少 64000，太低时连接数和文件多了会出错。

## mt.vars()：运行参数

相当于 MySQL 的 `SHOW VARIABLES`，执行的是 `db.adminCommand({getParameter: {allParameters: true, showDetails: true}})`（4.2 之前是 `{getParameter: '*'}`）。

```js
mt.vars()                 // 全部参数，按名字排；默认只显示前 50 行
mt.vars('ttlMonitor')     // 名字里含 ttlMonitor 的（不分大小写）
mt.vars('wiredTiger*')    // 通配符：* 任意多个字符，? 一个字符
mt.vars(/^ttl|^diag/i)    // 正则
mt.vars({limit: 0})       // 全部列出
mt.vars({group: 'timeouts'})   // 整理好的超时参数，见下面
mt.vars({group: 'storage'})    // 还有 limits、replication、sharding、security 几组，见下面
```

| 列 | 说明 |
|---|---|
| name | 参数名，setParameter 时用 |
| value | 当前值；文档写成一行 |
| runtime | `true`：可以在运行时用 `db.adminCommand({setParameter: 1, 名字: 值})` 改；`false`：只能启动时设。4.2 起才有这一列 |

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

- 参数很多（7.0 有 600 多个，3.6 有 170 多个），先用关键字过滤。
- `mt.vars()` 看的是现在生效的值，包括运行时用 setParameter 改过的；启动时用的配置文件和命令行参数用 `mt.host({all: true})` 看。

### 超时参数：`{group: 'timeouts'}`

`mt.vars()` 里名字带 timeout 的参数在 8.0 上有 40 多个，大多和日常排障无关；和排障有关的又有几个不是 `getParameter` 能取到的（选举的超时在 `rs.conf()` 里，8.0 的 `defaultMaxTimeMS` 是集群参数）。`{group: 'timeouts'}` 把常用的整理成一张表，按层次排，带默认值和说明：

```js
mt.vars({group: 'timeouts'})          // 查询、游标、会话、事务、选举、写关注、分片连接池、关机
mt.vars('txn', {group: 'timeouts'})   // 只看一层（或名字里含这个词的）
```

下面这台 8.0 把 `transactionLifetimeLimitSeconds` 改成了 120 秒：

```
> mt.vars({group: 'timeouts'})
-- db.adminCommand({getParameter: {allParameters: true, showDetails: true}}); rs.conf().settings; db.adminCommand({getDefaultRWConcern: 1}); db.adminCommand({getClusterParameter: 'defaultMaxTimeMS'}); db.adminCommand({getCmdLineOpts: 1})
+--------+------------------------------------------+-----------------+---------+---------+------------------------------------------------------------------------------------+
| layer  | name                                     | value           | default | changed | meaning                                                                            |
+--------+------------------------------------------+-----------------+---------+---------+------------------------------------------------------------------------------------+
| 查询   | defaultMaxTimeMS.readOperations          | 0               | 0       |         | 读操作没带 maxTimeMS 时用的上限（8.0 起的集群参数），0 = 不限                      |
| 游标   | cursorTimeoutMillis                      | 600000 (10m 0s) | 600000  |         | 空闲游标多久后被回收；4.4 起会话里的游标另看 enableTimeoutOfInactiveSessionCursors |
| 游标   | enableTimeoutOfInactiveSessionCursors    | false           | false   |         | true：会话里的空闲游标也按 cursorTimeoutMillis 回收                                |
| 会话   | localLogicalSessionTimeoutMinutes        | 30 (30m 0s)     | 30      |         | 会话多久不用就过期，会话里的游标随之回收；只能启动时设                             |
| 事务   | transactionLifetimeLimitSeconds          | 120 (2m 0s)     | 60      | true    | 事务开始后超过这么久就被中止                                                       |
| 事务   | maxTransactionLockRequestTimeoutMillis   | 5               | 5       |         | 事务里的操作等锁超过这么久就失败，事务中止；-1 = 等到事务超时                      |
| 选举   | electionTimeoutMillis                    | 10000 (10s)     | 10000   |         | 联系不上主节点多久后发起选举                                                       |
| 选举   | heartbeatTimeoutSecs                     | 10 (10s)        | 10      |         | 心跳多久没有回应，就把那个成员当作不可达                                           |
| 选举   | catchUpTimeoutMillis                     | -1              | -1      |         | 新主节点当选后追数据最多等多久，-1 = 一直等到追上                                  |
| 选举   | catchUpTakeoverDelayMillis               | 30000 (30s)     | 30000   |         | 数据比新主节点新的从节点等多久后抢主，-1 = 不抢                                    |
| 写关注 | defaultWriteConcern.wtimeout             | 0               | 0       |         | 默认写关注等确认的上限（4.4 起），0 = 一直等                                       |
| 关机   | shutdownTimeoutMillisForSignaledShutdown | 15000 (15s)     | 15000   |         | 收到 SIGTERM 后最多等多久再关，这段时间里告诉驱动它要关了                          |
+--------+------------------------------------------+-----------------+---------+---------+------------------------------------------------------------------------------------+
12 rows in set
注意：changed 是和默认值不一样的：默认值是官方 3.6～8.0 实测的，定制版本的默认值可能不同，只作参考
注意：客户端自己的超时在服务端看不到：connectTimeoutMS、socketTimeoutMS、serverSelectionTimeoutMS、waitQueueTimeoutMS，以及每个查询带的 maxTimeMS，要看应用的连接串和驱动配置
```

- **默认值**是在官方 3.6～8.0 上实测的，各版本一样；`changed` 是和默认值不一样的。定制版本的默认值可能不同，`changed` 只作参考。
- **还读了什么**：`rs.conf().settings`、`getDefaultRWConcern`（4.4 起）、`getClusterParameter`（8.0 起）、`getCmdLineOpts`，都是 L1。取不到的那几行不列：不是副本集时没有选举一层，分片连接池两行只在分片集群里列，mongos 上关机一行是 `mongosShutdownTimeoutMillisForSignaledShutdown`。
- **客户端的超时看不到**：`connectTimeoutMS`、`socketTimeoutMS`、`serverSelectionTimeoutMS`、`waitQueueTimeoutMS` 和每个查询带的 `maxTimeMS` 在驱动里，服务端看不到，要看应用的连接串和驱动配置。
- 事务的两个超时在 `mt.txns()` 的表头里也有（`lifetimeLimit`、`lockTimeout`）。

### 其他分组：`limits`、`replication`、`storage`、`sharding`、`security`

每组只放几个排障常看的参数，带默认值和说明，用法和 `timeouts` 一样：

```js
mt.vars({group: 'limits'})        // 内存排序、$group、建索引的内存上限，会话数
mt.vars({group: 'replication'})   // 链式复制、回放的线程和批量、flow control、换同步源、初始同步（mongod 上）
mt.vars({group: 'storage'})       // 启动配置里的缓存大小、检查点和日志间隔、读写票据、驱逐、快照历史（mongod 上）
mt.vars({group: 'sharding'})      // 连接池；迁移和删孤儿文档（分片上）；均衡器的迁移间隔（配置服务器上）
mt.vars({group: 'security'})      // authorization、keyFile、监听地址的启动配置，认证机制，TLS 模式
```

下面是 8.0 的官方镜像：它的启动脚本加了 `--bind_ip_all`，所以 `net.bindIp` 和默认不一样：

```
> mt.vars({group: 'security'})
-- db.adminCommand({getParameter: {allParameters: true, showDetails: true}}); db.adminCommand({getCmdLineOpts: 1})
+---------------------------+----------------------------------------+----------------------------------------+---------+---------------------------------------------------------+
| name                      | value                                  | default                                | changed | meaning                                                 |
+---------------------------+----------------------------------------+----------------------------------------+---------+---------------------------------------------------------+
| security.authorization    | 没设                                   | 没设                                   |         | 启动配置里的 authorization                              |
| security.keyFile          | 没设                                   | 没设                                   |         | 启动配置里的 keyFile（副本集 / 分片成员之间认证用）     |
| net.bindIp                | *                                      | 没设                                   | true    | 启动配置里监听的地址；没设时只听 localhost              |
| net.bindIpAll             | 没设                                   | 没设                                   |         | 启动配置里的 bindIpAll：true = 所有地址都听             |
| authenticationMechanisms  | MONGODB-X509,SCRAM-SHA-1,SCRAM-SHA-256 | MONGODB-X509,SCRAM-SHA-1,SCRAM-SHA-256 |         | 允许的认证机制                                          |
| scramIterationCount       | 10000                                  | 10000                                  |         | SCRAM-SHA-1 的迭代次数                                  |
| scramSHA256IterationCount | 15000                                  | 15000                                  |         | SCRAM-SHA-256 的迭代次数（4.0 起）                      |
| enableLocalhostAuthBypass | true                                   | true                                   |         | true：还没有用户时，从 localhost 连上来可以建第一个用户 |
| tlsMode                   | disabled                               | disabled                               |         | TLS 模式（4.2 起）                                      |
| clusterAuthMode           | undefined                              | undefined                              |         | 成员之间怎么认证；undefined = 没设                      |
+---------------------------+----------------------------------------+----------------------------------------+---------+---------------------------------------------------------+
10 rows in set
注意：changed 是和默认值不一样的：默认值是官方 3.6～8.0 实测的，定制版本的默认值可能不同，只作参考
注意：default 是 3.6～8.0 各版本最新补丁的官方镜像上实测的（mongos、分片、配置服务器上也测过）；— 是没核实的（没测过的版本，或者同一版本各补丁不一样，比如 6.0 的读写票据数），这些不判断 changed。“没设”只说明启动配置里没有这一项
注意：这里只列配置的事实，不推断安全状态：authorization 没设时，keyFile、clusterAuthMode 等配置也可能让授权打开；实际有没有开认证，用一个没有权限的连接试一下最准
```

- **默认值**：3.6、4.0、4.2、4.4、5.0、6.0、7.0、8.0 各版本最新补丁的官方镜像上实测，mongos、分片、配置服务器上也测过；版本不同的按版本取。没测过的版本，以及同一版本各补丁不一样的（6.0 的读写票据数），`default` 写 `—`，不判断 `changed`。
- **按进程角色列**：mongos 也报复制、存储的参数，但在它上面不起作用，这两组只在 mongod 上列；`sharding` 组里迁移和删孤儿文档的参数只在分片上列，`balancerMigrationsThrottlingMs` 只在配置服务器上列，连 mongos 时表下会说去哪里看。
- **启动配置**：`getCmdLineOpts` 只取表里列的几项，别的配置不输出。“没设”只说明配置里没有这一项；`security` 组只列配置的事实，不推断安全状态（`authorization` 没设时，`keyFile` 等配置也可能让授权打开）。
- **来源**：`{cols: 'name,value,source'}` 能看到每行从哪里读的（`getParameter`、`rs.conf().settings`、`getCmdLineOpts`）。额外的请求只有 `getCmdLineOpts` 和 `rs.conf()`，都是 L1，只在选了需要它们的组时发。

## mt.conns()：连接来源

看是哪台机器、哪个应用、哪个驱动连得最多，它们这一刻在读还是在写。相当于 MySQL 的 `PROCESSLIST GROUP BY host` / `program_name`。

```js
mt.conns()                      // 按客户端 IP
mt.conns({groupBy: 'app'})      // 按 appName，带上来自几个 IP、用的驱动
mt.conns({groupBy: 'driver'})   // 按驱动名和版本：看还有谁在用老驱动
mt.conns({longSecs: 60})        // 运行 60 秒以上才算长操作（默认 10）
mt.conns({all: true})           // 当前连接数到了 enumLimit（默认 10000）也照样列出客户端分布
mt.conns({enumLimit: 20000})    // 这一次的阈值；也可以 mt.config({enumLimit: 20000})
```

- 上面几行来自 `db.serverStatus().connections`：`current` 当前连接数，`available` 还能建多少，`totalCreated` 启动以来一共建过多少。
- 连接上限和相关设置：
  - `limit`：实际上限，就是 `current + available`。括号里写来源：设了 `net.maxIncomingConnections`；没设，由打开文件数上限决定；或者设了但被打开文件数上限压住了。
  - `used%`：用掉的比例。到了 `mt.check()` 连接数的 WARN 阈值（默认 80%）时，表下会提示。
  - `maxOpenFiles`：上限由打开文件数决定时，显示 `hostInfo()` 里的打开文件数上限（有才显示）。没设 `maxIncomingConnections` 时，换算比例各版本不同：打开文件数上限 20480 时，实测 3.6、4.4、5.0、8.0.4 是 16384，7.0.48 是 8192。所以这里不按公式推，直接用 `current + available`。
  - `rejected`：启动以来因为到了上限被拒绝的连接，有这个字段的版本才显示（实测 7.0.48、8.0.4 有）。
  - `maxIncomingConnectionsOverride`、`reservedAdminThreads`：设了才显示，前者里的地址不受上限限制。
  - `ingressRateLimit`、`queuedForEstablishment`、`rateLimitRejected`：建连接限速，7.0、8.0 后来的补丁版本才有（实测 7.0.48 有、8.0.4 没有），打开了才显示。
  - 多读的是 `getCmdLineOpts`、`hostInfo`、`getParameter`，都是 L1，只在需要时读。
  - 每个应用最多建多少连接，由驱动的 `maxPoolSize` × 应用实例数决定，服务端看不到。
- 表格来自 `$currentOp` 聚合（含空闲连接，分批返回，连接再多也不受 16MB 限制）：
  - `conns`：连接数，按 `connectionId` 去重。
  - `active`：其中正在执行操作的，不算 `$currentOp` 自己和驱动心跳的长轮询 `hello`。
  - `reads` / `writes` / `long`：正在执行的里读、写、已经运行 `longSecs` 秒以上的各几个。`op` 是 query / getmore 算读，insert / update / remove 算写；command 按命令分类（同 `mt.cmdstats()`），aggregate 最后一个阶段是 `$out` / `$merge` 的算写。分不出读写的（建索引、监控命令等）两边都不算。
  - `apps` / `clients` / `drivers`：这些连接的 appName；按 app 分组时是来自几个 IP、用了哪些驱动。
- **枚举前的保护**：当前连接数到了 `enumLimit`（默认 10000），或者压力大时（缓存、脏数据、票据、锁队列、连接数有一项是 CRIT；连接数用掉 95% 就是），只显示表头和原因，不执行 `$currentOp`。`{all: true}` 只绕过连接数阈值；压力保护要用 `{ignorePressure: true}` 绕过。`$currentOp` 超时、没有权限时也只显示表头和原因。取结果超过 `budgetMs` 时停下、关掉游标，表下写明只统计了多少条。
- **在 mongos 上**：看的是连到这个 mongos 的入站连接，用的是 `$currentOp` 加 `localOps: true`（4.0 起），表头第一行 `scope` 写明。不加 `localOps` 时，看到的是各分片上的连接，来源是 mongos 自己和配置服务器，业务客户端一个都看不到（4.0、7.0 实测）。3.6 的 mongos 不支持 `localOps`，只显示表头和说明，不拿分片上的连接代替。
- 驱动来自连接时驱动自己报的 `clientMetadata`，3.6～8.0 的空闲连接上都有。包了一层的驱动用 `|` 连起来，比如 mongosh 是 `nodejs|mongosh 7.5.0|2.14.2`。

下面这台 7.0 上，`order-api` 从 3 台机器连进来、都空闲着；`report` 在跑一个慢查询，`batch-job` 有一个已经跑了 10 秒以上的批量更新。`batch-job` 和 `ops-admin` 用的是 4.4 的老 mongo shell：

```
> mt.conns({groupBy: 'app'})
-- db.serverStatus().connections; getCmdLineOpts: net; hostInfo: maxOpenFiles; getParameter: ingressConnectionEstablishment*; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}])
     current: 30
   available: 8162
totalCreated: 146
       limit: 8192（没设 maxIncomingConnections，由打开文件数上限决定）
       used%: 0.4
maxOpenFiles: 20480
    rejected: 0
+----------------+-------+--------+-------+--------+------+---------+--------------------------------+
| app            | conns | active | reads | writes | long | clients | drivers                        |
+----------------+-------+--------+-------+--------+------+---------+--------------------------------+
| order-api      |    17 |      0 |     0 |      0 |    0 |       3 | nodejs|mongosh 7.5.0|2.14.2    |
| report         |     6 |      1 |     1 |      0 |    0 |       1 | nodejs|mongosh 7.5.0|2.14.2    |
| mongosh 2.14.2 |     5 |      0 |     0 |      0 |    0 |       1 | nodejs|mongosh 7.5.0|2.14.2    |
| batch-job      |     1 |      1 |     0 |      1 |    1 |       1 | MongoDB Internal Client 4.4.30 |
| ops-admin      |     1 |      0 |     0 |      0 |    0 |       1 | MongoDB Internal Client 4.4.30 |
+----------------+-------+--------+-------+--------+------+---------+--------------------------------+
5 rows in set
注意：没设 maxIncomingConnections 时，上限由 mongod 进程的打开文件数上限（ulimit -n）决定，换算比例各版本不同（打开文件数上限 20480 时，实测 3.6、4.4、5.0、8.0.4 是 16384，7.0.48 是 8192）；要调高得先调 ulimit -n
注意：active / reads / writes / long 只数这一刻正在执行的操作（不含 $currentOp 自己和驱动心跳的长轮询）；long 是已经运行 10 秒以上的（longSecs）；分不出读写的（建索引、监控命令等）两边都不算
```

```
> mt.conns({groupBy: 'driver'})
-- db.serverStatus().connections; getCmdLineOpts: net; hostInfo: maxOpenFiles; getParameter: ingressConnectionEstablishment*; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}])
     current: 29
   available: 8163
totalCreated: 150
       limit: 8192（没设 maxIncomingConnections，由打开文件数上限决定）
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
注意：没设 maxIncomingConnections 时，上限由 mongod 进程的打开文件数上限（ulimit -n）决定，换算比例各版本不同（打开文件数上限 20480 时，实测 3.6、4.4、5.0、8.0.4 是 16384，7.0.48 是 8192）；要调高得先调 ulimit -n
注意：active / reads / writes / long 只数这一刻正在执行的操作（不含 $currentOp 自己和驱动心跳的长轮询）；long 是已经运行 10 秒以上的（longSecs）；分不出读写的（建索引、监控命令等）两边都不算
```

## mt.pool()：连出去的连接池

`mt.conns()` 看的是客户端连进来的连接；`mt.pool()` 看的是这个节点连出去的：mongos 到各分片和配置服务器，或者 mongod 到其他成员。相当于 ProxySQL 的 `stats_mysql_connection_pool`，执行的是 `connPoolStats`，mongos 和 mongod 都能用。

```js
mt.pool()                  // 按目标主机汇总
mt.pool({all: true})       // 再按连接池（任务执行器、ShardRegistry、ReplNetwork...）列出
mt.pool({interval: 10})    // 再隔 10 秒采一次：每秒新建、借出、慢等待几次
```

| 字段 | 说明 |
|---|---|
| 表头 | 所有连接池合计；7.0 起还有 `leased`、`wasNeverUsed`、`acquired`（取过多少次连接）和 `slowWaits`；`replicaSetMatchingStrategy`（4.4 起） |
| 连接池设置（只在分片集群里） | 表头下面一小节：`ShardingTaskExecutorPool*` 的 `MinSize`、`MaxSize`、`MaxConnecting`、`HostTimeoutMS`、`RefreshRequirementMS`、`RefreshTimeoutMS`，以及 `taskExecutorPoolSize`（连接池的个数，0 = CPU 核数，8.0 起没有）和 8.0 起的 `MaxSizeForConfigServers` / `MinSizeForConfigServers`（-1 = 同上）。只显示当前值 |
| `host` / `set` / `state` / `pingMs` | 目标主机；它属于哪个副本集、复制集监视器看到的状态（`PRIMARY` / `SECONDARY` / `unreachable`）和 ping（毫秒） |
| `inUse` / `available` | 正在用的连接；空闲、可以直接用的连接 |
| `leased` | 借出去、要过很久才还的连接，不算在 `inUse` 里（7.0 起） |
| `created` | 启动以来建过的连接数；涨得快说明连接频繁断开重建 |
| `refreshing` | 正在检查是否可用的连接 |
| `wasNeverUsed` | 建了没用过就关掉的连接（7.0 起） |
| `slowWaits` | 取连接等了 100 ms 以上的次数，启动以来（7.0 起） |

经 mongos 看 3 个分片的集群：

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

── 连到其他节点的连接池设置（ShardingTaskExecutorPool*）──
                MinSize: 1
                MaxSize: 32767
          MaxConnecting: 2
          HostTimeoutMS: 300000 (5m 0s)
   RefreshRequirementMS: 60000 (1m 0s)
       RefreshTimeoutMS: 20000 (20s)
   taskExecutorPoolSize: 1
MaxSizeForConfigServers: -1（同上）
MinSizeForConfigServers: -1（同上）

+--------------+-----+---------+--------+-------+-----------+--------+---------+------------+--------------+-----------+
| host         | set | state   | pingMs | inUse | available | leased | created | refreshing | wasNeverUsed | slowWaits |
+--------------+-----+---------+--------+-------+-----------+--------+---------+------------+--------------+-----------+
| db-cfg:27017 | cfg | PRIMARY |    0.6 |     0 |         5 |      0 |       5 |          0 |            0 |         0 |
| db-sh1:27017 | sh1 | PRIMARY |    0.8 |       |           |        |         |            |              |           |
| db-sh2:27017 | sh2 | PRIMARY |    0.3 |       |           |        |         |            |              |           |
| db-sh3:27017 | sh3 | PRIMARY |    0.5 |     0 |         1 |      0 |       1 |          0 |            0 |         0 |
+--------------+-----+---------+--------+-------+-----------+--------+---------+------------+--------------+-----------+
4 rows in set
注意：ShardingTaskExecutorPool* 是 mongos（和分片上的 mongod）连到各分片、配置服务器的连接池设置，按“每个连接池、每个主机”生效（连接池的个数是 taskExecutorPoolSize，8.0 起没有这个参数）：不是整个进程的总上限，不能拿 MaxSize 和 inUse 比；-1 是没有显式设上限，不代表容量无限（还受打开文件数、对方的 maxIncomingConnections 和内存限制）；也不是业务驱动的 maxPoolSize
```

把 `sh3` 停掉，过一会儿复制集监视器发现连不上，`state` 变成 `unreachable`，表下的前两条说明提示了出来。`created` 和 `wasNeverUsed` 一直在涨，是 mongos 不停地重试建连接：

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

── 连到其他节点的连接池设置（ShardingTaskExecutorPool*）──
                MinSize: 1
                MaxSize: 32767
          MaxConnecting: 2
          HostTimeoutMS: 300000 (5m 0s)
   RefreshRequirementMS: 60000 (1m 0s)
       RefreshTimeoutMS: 20000 (20s)
   taskExecutorPoolSize: 1
MaxSizeForConfigServers: -1（同上）
MinSizeForConfigServers: -1（同上）

+--------------+-----+-------------+--------+-------+-----------+--------+---------+------------+--------------+-----------+
| host         | set | state       | pingMs | inUse | available | leased | created | refreshing | wasNeverUsed | slowWaits |
+--------------+-----+-------------+--------+-------+-----------+--------+---------+------------+--------------+-----------+
| db-cfg:27017 | cfg | PRIMARY     |      1 |     0 |         2 |      0 |       5 |          0 |            0 |         0 |
| db-sh1:27017 | sh1 | PRIMARY     |    0.8 |       |           |        |         |            |              |           |
| db-sh2:27017 | sh2 | PRIMARY     |    1.1 |       |           |        |         |            |              |           |
| db-sh3:27017 | sh3 | unreachable |        |     0 |         0 |      0 |       4 |          0 |            3 |         0 |
+--------------+-----+-------------+--------+-------+-----------+--------+---------+------------+--------------+-----------+
4 rows in set

── 各连接池 ──
+---------------------------------------+--------------+-------+-----------+--------+---------+------------+--------------+-----------+
| pool                                  | host         | inUse | available | leased | created | refreshing | wasNeverUsed | slowWaits |
+---------------------------------------+--------------+-------+-----------+--------+---------+------------+--------------+-----------+
| NetworkInterfaceTL-ShardRegistry      | db-cfg:27017 |     0 |         1 |      0 |       4 |          0 |            0 |         0 |
| NetworkInterfaceTL-TaskExecutorPool-0 | db-cfg:27017 |     0 |         1 |      0 |       1 |          0 |            0 |         0 |
| NetworkInterfaceTL-TaskExecutorPool-0 | db-sh3:27017 |     0 |         0 |      0 |       4 |          0 |            3 |         0 |
+---------------------------------------+--------------+-------+-----------+--------+---------+------------+--------------+-----------+
3 rows in set
注意：复制集监视器连不上 db-sh3:27017：发往那里的请求会失败或卡住，检查网络、防火墙和对方的 mongod
注意：副本集 sh3 没有主节点（复制集监视器看到的）：发往它的写入和默认读会失败
注意：ShardingTaskExecutorPool* 是 mongos（和分片上的 mongod）连到各分片、配置服务器的连接池设置，按“每个连接池、每个主机”生效（连接池的个数是 taskExecutorPoolSize，8.0 起没有这个参数）：不是整个进程的总上限，不能拿 MaxSize 和 inUse 比；-1 是没有显式设上限，不代表容量无限（还受打开文件数、对方的 maxIncomingConnections 和内存限制）；也不是业务驱动的 maxPoolSize
```

加 `interval` 时隔 N 秒再取一次 `connPoolStats`，累计的 `created`、`slowWaits` 等换成每秒的速率（连接池参数不重复取）。下面是 MongoDB 7.0 三成员副本集的主节点，连到另外两个成员的连接池每秒借出几次（心跳、复制用）：

```
> mt.pool({interval: 10})
-- db.adminCommand({connPoolStats: 1}); getCmdLineOpts: sharding.clusterRole，间隔 10 秒采样两次，带 /s 的是每秒的量
         inUse: 0
     available: 4
        leased: 0
    refreshing: 0
     created/s: 0.1
   refreshed/s: 0.1
    acquired/s: 3
   slowWaits/s: 0
wasNeverUsed/s: 0
     slowWait%: 0.0%
+-----------+-------+-----------+--------+------------+-----------+-------------+------------+-------------+----------------+-----------+
| host      | inUse | available | leased | refreshing | created/s | refreshed/s | acquired/s | slowWaits/s | wasNeverUsed/s | slowWait% |
+-----------+-------+-----------+--------+------------+-----------+-------------+------------+-------------+----------------+-----------+
| db2:27017 |     0 |         1 |      0 |          0 |         0 |           0 |          1 |           0 |              0 |      0.0% |
| db3:27017 |     0 |         3 |      0 |          0 |       0.1 |         0.1 |          2 |           0 |              0 |      0.0% |
+-----------+-------+-----------+--------+------------+-----------+-------------+------------+-------------+----------------+-----------+
2 rows in set
```

- **连接池设置的作用范围**：`ShardingTaskExecutorPool*` 是 mongos（和分片上的 mongod）连到各分片、配置服务器的连接池设置，按“每个连接池、每个主机”生效，不是整个进程的总上限，所以不拿 `MaxSize` 和 `inUse` 比、不算使用率。`MaxSize` 是 -1 表示没有显式设上限，不代表容量无限（还受打开文件数、对方的 `maxIncomingConnections` 和内存限制）。它们也不是业务驱动的 `maxPoolSize`。不显示默认值：各版本不一样（`MaxSize` 在 8.0 是 32767，之前是 -1），定制版本也可能不同。
- 表里的主机来自两处：连接池里有连接的主机，和复制集监视器（`replicaSets`）知道的主机；所以连不上的主机也会列出来。
- 这些情况会在最后提示：复制集监视器连不上某个主机；某个副本集没有主节点；取连接等了 100 ms 以上（带 `interval` 时只说这段时间的次数和占比）。
- `interval` 的速率：`created/s`（新建）、`refreshed/s`（6.0 起）、`acquired/s`（借出，7.0 起，取连接等待直方图的 `totalCount`）、`slowWaits/s`（同一个直方图 `[100ms, 150ms)` 起各档，即 ≥ 100 ms）、`slowWait%`（两者增量之比，没有借出时写 —）、`wasNeverUsed/s`（建了没用就关的）。两次采样按主机对上：采样期间新出现、消失、计数变小（重建、重启）的写 —，只是尽力识别；表头的速率是各主机算得出的增量之和，不用 `total*`（有连接池消失时它们会变小）。只显示速率，不判断“连接在反复重建”：`created/s` 和 `inUse` 口径不同，不能直接比。默认 `interval` 是 0，不改变原来的耗时。
- mongos 连各分片的连接池大小由 `ShardingTaskExecutorPoolMinSize` / `MaxSize` / `MaxConnecting` 控制，用 `mt.vars('ShardingTaskExecutorPool')` 看。
- 单机和单节点副本集一般没有连出去的连接，只打印一行说明。

## mt.users()：用户和自定义角色

相当于 `SELECT * FROM mysql.user`：所有库的用户、每个用户的角色和登录方式，以及自定义角色的权限。

```js
mt.users()         // 所有库
mt.users('shop')   // 只看在 shop 库里建的用户和角色，也可以传 db 对象
```

| 字段 | 说明 |
|---|---|
| 表头 | `authorization`（认证是否打开，看不到启动参数时不显示）、`currentUser`（当前登录的用户）、用户数、自定义角色数 |
| 用户：`user` / `db` | 用户名、建在哪个库（登录时的 authSource） |
| `roles` | 角色；和用户在同一个库的只写名字，其他库的写成 `角色@库` |
| `mechanisms` | 能用哪些方式登录（4.0 起） |
| 自定义角色：`inherits` | 继承的角色 |
| `privileges` | 自己定义的权限：资源（`库.集合`，`*` 表示全部；`cluster`）和操作，多于 5 个时只列前 5 个 |
| `users` | 有几个用户直接被授予了这个角色；0 表示没人用 |

```
> mt.users()
-- db.adminCommand({usersInfo: {forAllDBs: true}}); admin.system.roles / rolesInfo; getCmdLineOpts; connectionStatus
authorization: enabled
  currentUser: root@admin
        users: 7
  customRoles: 2

── 用户 ──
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

── 自定义角色 ──
+----------+-------+----------------+-----------------------------------------+-------+
| role     | db    | inherits       | privileges                              | users |
+----------+-------+----------------+-----------------------------------------+-------+
| monitor  | admin | clusterMonitor | cluster: replSetGetStatus, serverStatus |     1 |
| reporter | shop  |                | shop.orders: collStats, find            |     1 |
+----------+-------+----------------+-----------------------------------------+-------+
2 rows in set
注意：能给自己授予任何权限的用户：dba@admin、root@admin；越少越好，应用不要用这些账号
注意：只能用 SCRAM-SHA-1 登录的用户：etl@shop；改密码时加上 mechanisms: ['SCRAM-SHA-256']
注意：没有任何角色的用户：olduser@shop；登录后什么都做不了，可能是忘了授权或者已经不用了
```

- 执行的是 `usersInfo`（`forAllDBs`，4.0 起；之前读 `admin.system.users`，不取密码），读 `admin.system.roles`，再加 `getCmdLineOpts`、`connectionStatus`。
- 要有 `viewUser`、`viewRole` 权限（`userAdminAnyDatabase` 或 `root` 都有）；没有时打印一行说明。
- 这些情况会在最后提示：没开认证；有能给自己授予任何权限的用户（`root`、`__system`、`userAdminAnyDatabase`，以及 admin 库上的 `userAdmin`、`dbOwner`）；只能用 SCRAM-SHA-1 登录的用户；没有任何角色的用户。
- IP 白名单（`authenticationRestrictions`）要按用户名单独查，这里不列：`db.getUser('名字', {showAuthenticationRestrictions: true})`。

## mt.log()：最近的日志

相当于 MySQL 的 `performance_schema.error_log`：不用登录服务器看日志文件，直接在 shell 里看最近的日志。

```js
mt.log()                        // 最近 20 行
mt.log(100)                     // 最近 100 行
mt.log('Slow query')            // 只看包含这段文字的（不分大小写）
mt.log(/COLLSCAN|IXSCAN/)       // 正则
mt.log({sev: 'W'})              // 只看警告（W）、错误（E）、致命（F）
mt.log({startup: true})         // 启动时的警告，如没开认证、文件句柄数太低
mt.log('Slow query', {n: 5, vertical: true})   // 选项和 t() 通用
```

执行的是 `db.adminCommand({getLog: 'global'})`，按时间正序显示最后 `n` 行。

| 选项 | 说明 |
|---|---|
| `n` | 显示最后几行，默认 20 |
| `grep` | 文字（不分大小写）或正则；第一个参数是字符串或正则时就是 `grep` |
| `sev` | `'F'`、`'E'`、`'W'`、`'I'`、`'D'`：只看这个级别及更严重的 |
| `startup` | `true` 时看启动警告（`getLog: 'startupWarnings'`） |

| 列 | 说明 |
|---|---|
| `#` | 行号，`mt.explainLog(n)` / `mt.logQuery(n)` 用它（带命令的行，如慢查询） |
| `time` | 时间，按 `tz` 显示 |
| `sev` | 级别：`F` 致命、`E` 错误、`W` 警告、`I` 信息、`D1`~`D5` 调试 |
| `comp` | 组件：`NETWORK`、`COMMAND`、`REPL`、`STORAGE`... |
| `ctx` | 线程，如 `conn89`、`listener` |
| `id` / `attr` | 4.4 起的日志才有：消息编号、详细内容 |
| `msg` | 消息 |

```
> mt.log({n: 6, cols: 'time,sev,comp,ctx,msg'})
-- db.adminCommand({getLog: 'global'})
+-------------------------+-----+---------+----------+------------------------------------------+
| time                    | sev | comp    | ctx      | msg                                      |
+-------------------------+-----+---------+----------+------------------------------------------+
| 2026-11-22 09:49:40.018 | I   | NETWORK | listener | Connection accepted                      |
| 2026-11-22 09:49:40.019 | I   | NETWORK | conn87   | client metadata                          |
| 2026-11-22 09:49:40.019 | I   | ACCESS  | conn87   | Connection not authenticating            |
| 2026-11-22 09:49:40.020 | I   | NETWORK | conn88   | client metadata                          |
| 2026-11-22 09:49:40.020 | I   | ACCESS  | conn88   | Connection not authenticating            |
| 2026-11-22 09:49:40.022 | I   | NETWORK | conn88   | Received first command on ingress con... |
+-------------------------+-----+---------+----------+------------------------------------------+
6 rows in set
(共 759 行，只显示最后 6 行)
```

```
> mt.log('COLLSCAN', {n: 1, vertical: true})
-- db.adminCommand({getLog: 'global'})
*************************** 1. row ***************************
   #: 1
time: 2026-11-22 12:50:45.011
 sev: I
comp: WRITE
 ctx: conn85
  id: 51803
 msg: Slow query
attr: {type: remove, ns: shop.orders, appName: mongosh 2.14.2, command: {q: {amount: {$lt: {$numberDecimal: 300}}}, limit: 0}, planSummary: COLLSCAN, planningTimeMicros: 496, totalOplogSlotDurationMicros: 15106, keysExamined: 0, docsExamined: 13333, ndeleted: 8000, keysDeleted: 32000, numYields: 13, locks: {ParallelBatchWriterMode: {acquireCount: {r: 14}}, FeatureCompatibilityVersion: {acquireCount: {w: 14}}, ReplicationStateTransition: {acquireCount: {w: 14}}, Global: {acquireCount: {w: 14}}, Database: {acquireCount: {w: 14}}, Collection: {acquireCount: {w: 14}}}, flowControl: {acquireCount: 14}, readConcern: {level: local, provenance: implicitDefault}, storage: {data: {bytesRead: 124878, timeReadingMicros: 167}}, cpuNanos: 84921849, remote: "192.168.107.6:56430", durationMillis: 91}
1 row in set
(共 4 行，只显示最后 1 行)
```

```
> mt.log({startup: true})
-- db.adminCommand({getLog: 'startupWarnings'})
+---+-------------------------+-----+---------+---------------+-------+------------------------------------------+------------------------------------------+
| # | time                    | sev | comp    | ctx           | id    | msg                                      | attr                                     |
+---+-------------------------+-----+---------+---------------+-------+------------------------------------------+------------------------------------------+
| 1 | 2026-11-22 12:50:16.811 | W   | CONTROL | initandlisten | 22120 | Access control is not enabled for the... |                                          |
| 2 | 2026-11-22 12:50:16.811 | W   | CONTROL | initandlisten | 22184 | Soft rlimits for open file descriptor... | {currentValue: 20480, recommendedMini... |
+---+-------------------------+-----+---------+---------------+-------+------------------------------------------+------------------------------------------+
2 rows in set
```

- `getLog` 只保留内存里最近的 1024 行，更早的要看日志文件。
- 4.4 起日志是 JSON，`msg` 是固定的模板（如 `Slow query`），具体内容在 `attr` 里，表格里会截断，用 `{vertical: true}` 或 `{maxCol: 0}` 看全；4.4 之前是一行文本，全在 `msg` 里，没有 `id` / `attr` 列。
- 过滤（`grep`、`sev`）先做，再取最后 `n` 行；页脚会显示一共匹配了多少行。
- 4.2 及之前的启动警告是 `I` 级别的多行文本（`** WARNING: ...`），用 `{sev: 'W'}` 会过滤掉，直接用 `mt.log({startup: true})` 看。
