# 运行状态：体检、操作、锁和等待

**中文** | [English](../en/activity.md) · [← README](../../README.md)

示例输出来自一个 3 节点副本集（`db1` / `db2` / `db3`），`shop.orders` 里有 2 万条订单，都是真实跑出来的。每个命令的全部选项和输出列，在 shell 里用 `mt.help('名字')` 看；所有命令共同的约定、开销等级和压力保护见 [DBA 常用命令](commands.md)。

## mt.check()：一键体检

把常见问题汇成一张表，每一项给出 OK / WARN / CRIT / UNKNOWN / INFO / SKIP、测到的值，以及建议或进一步看的命令；按领域（并发、连接、事务、存储引擎、复制、实例配置、集合）分组，表下是各领域的状态和下一步看哪些命令。接手一个不熟悉的实例、排查问题时，先跑一遍它。

```js
mt.check()                  // 全部检查
mt.check({issues: true})    // 只看 WARN / CRIT / UNKNOWN
mt.check({domain: 'replication'})   // 只看某几个领域，逗号隔开：'concurrency,storage'；不含 collections 时不逐个集合看
mt.check({group: false})    // 原来的平铺表（不分组）
mt.check({quick: true})     // 跳过逐个集合的检查（索引、TTL、可回收的磁盘空间）
mt.check({ignorePressure: true})   // 服务器压力大时也照样做逐个集合的检查（默认会跳过；旧的名字 deep 也行）
mt.check({maxColls: 5000, budgetMs: 120000})   // 逐个集合的检查最多查 5000 个集合、2 分钟；0 = 不限
mt.check({thresholds: {lag: [30, 300], oplog: [48, 6]}})   // 这一次用别的阈值
mt.config({checkThresholds: {longOps: [600, 3600]}})      // 改本会话的默认阈值
```

| 检查项 | 依据 | WARN | CRIT | 阈值键 |
|---|---|---|---|---|
| 启动警告 | `getLog: 'startupWarnings'` | 有警告 | | |
| 写入被锁（fsyncLock） | `currentOp` | | 被锁着 | |
| FCV 版本 | `featureCompatibilityVersion` 和二进制版本 | 低于二进制版本（升级后忘了提升） | | |
| 副本集成员 | `rs.status()` | | 有成员不是 PRIMARY / SECONDARY / ARBITER，或 health 不是 1 | |
| 复制延迟 | 最大的 lagSecs；延迟成员只算超出设定延迟的部分 | ≥ 10 秒 | ≥ 60 秒 | `lag` |
| oplog 窗口 | 最早到最晚一条；没写满时按估算的写满后能覆盖多久判断，运行不到 1 小时估不出，是 INFO | < 24 小时 | < 3 小时 | `oplog`（小时，越低越坏） |
| 缓存使用率 / 缓存脏数据 | WiredTiger 缓存。CRIT 是 MongoTab 的判断线，对齐 WiredTiger 默认的 `eviction_trigger` 95%、`eviction_dirty_trigger` 20%，不读实际配置；实际的看 `mt.engine()` 的 `thresholds` | ≥ 90% / ≥ 10% | ≥ 95% / ≥ 20% | `cacheUsed` / `cacheDirty` |
| 读写并发票据 | 已用 / 总数（7.0 起总数会自动调整，比的是当时的总数） | ≥ 80% | ≥ 95% | `tickets` |
| 等锁队列 | `globalLock.currentQueue` 读 + 写 | ≥ 5 | ≥ 50 | `queue` |
| 连接数 | current / (current + available) | ≥ 80% | ≥ 95% | `conns` |
| 磁盘空间（数据目录） | `dbStats` 的 fsUsedSize / fsTotalSize：数据目录所在的文件系统；日志、journal 在别的盘上时不在这里 | ≥ 80% | ≥ 90% | `disk` |
| 长时间运行的操作 | 客户端的操作 | 超过 60 秒 | 超过 600 秒 | `longOps`（秒） |
| 等锁的操作 / 长事务 | `waitingForLock` / 开了 30 秒以上 | 有 | | 长事务：`txns`（秒） |
| TTL 线程 / profiler | `ttlMonitorEnabled` / 有库是 level 2 | 停了 / 有 | | |
| 正在建的索引 | `currentOp` | INFO | | |
| TTL 超期 | 同 `mt.ttl({detail: true})` | 超期 1 小时以上 | | `ttlOverdue`（秒） |
| 冗余索引 | 同 `mt.dupIdx()` | 有 | | |
| 没被用过的索引 | 同 `mt.unusedIdx()`，不算 unique / ttl / 分片键，计数不满 7 天的也不算 | 有（运行不满 7 天只给 INFO） | | |
| 可回收的磁盘空间 | 同 `mt.frag()`，所有用户库合计 | 超过 30% 且超过 1 GB | | `frag`（%）、`fragMinGB` |

| 领域（`domain`） | 检查项 | 有问题时下一步看 |
|---|---|---|
| 分片集群 `sharding`（mongos 和配置服务器上） | 配置服务器、配置服务器成员数、配置服务器提交点（直连配置服务器时）、分片、路由表刷新、其他 mongos、均衡器、近 24 小时的迁移、元数据规模、分布式锁 | `mt.pool()`、`mt.shards()`、`mt.log()`、`mt.status()`、`mt.balancer()`、`mt.repl()` |
| 并发 `concurrency` | 写入被锁、读写并发票据、等锁队列、长时间运行的操作、等锁的操作、正在建的索引 | `mt.ps()`、`mt.locks()`、`mt.waits()`、`mt.builds()` |
| 连接 `connections` | 连接数 | `mt.conns()` |
| 事务 `transactions` | 长事务 | `mt.txns()` |
| 存储引擎 `storage` | 缓存使用率、缓存脏数据、磁盘空间 | `mt.engine()`、`mt.cache()`、`mt.dbs()`、`mt.colls()` |
| 复制 `replication` | 副本集成员、复制延迟、oplog 窗口 | `mt.repl()`、`mt.rsconf()`、`mt.flow()`、`mt.oplog()` |
| 实例配置 `config` | 启动警告、FCV 版本、TTL 线程、profiler | `mt.log({startup: true})`、`mt.host()`、`mt.ttl()`、`mt.profile()` |
| 集合 `collections` | TTL 超期、冗余索引、没被用过的索引、可回收的磁盘空间 | `mt.ttl({detail: true})`、`mt.dupIdx()`、`mt.unusedIdx()`、`mt.frag()` |

下面是 MongoDB 7.0 上一个有问题的实例：fsyncLock 了没解锁（写入在排队），TTL 线程停了（`sessions` 超期了 5 个多小时），还有一个冗余索引。

```
> mt.check()
-- serverStatus, currentOp, replSetGetStatus, getLog, getParameter; per collection (maxColls 1000, budgetMs 30000): getIndexes, $collStats, $indexStats
   host: db1
version: 7.0.48
   role: PRIMARY (rs0)
 uptime: 17s
+----------+-----------------------+--------+------------------------------------------------------------------+----------------------------------------------------------+
| domain   | check                 | status | value                                                            | advice                                                   |
+----------+-----------------------+--------+------------------------------------------------------------------+----------------------------------------------------------+
| 并发     | 写入被锁（fsyncLock） | CRIT   | 已锁                                                             | 确认不是备份等有意加的锁后：db.fsyncUnlock()             |
|          | 读写并发票据          | OK     | read 1/10, write 4/10                                            | mt.ps()                                                  |
|          | 等锁队列              | WARN   | readers 0, writers 6                                             | mt.locks()                                               |
|          | 长时间运行的操作      | OK     | 没有超过 60 秒的                                                 |                                                          |
|          | 等锁的操作            | WARN   | 3 个                                                             | mt.locks()                                               |
|          | 正在建的索引          | OK     | 0 个                                                             |                                                          |
| 连接     | 连接数                | OK     | 23 / 8192 (0.3%)                                                 | mt.conns()                                               |
| 事务     | 长事务                | OK     | 没有开了 30 秒以上的                                             |                                                          |
| 存储引擎 | 缓存使用率            | OK     | 0.0% (830.8 KB / 7.3 GB)                                         | mt.cache()                                               |
|          | 缓存脏数据            | OK     | 0.0% (0 B)                                                       | mt.status()                                              |
|          | 磁盘空间（数据目录）  | OK     | 44.3% (33.9 GB / 76.5 GB)                                        | mt.dbs()                                                 |
| 复制     | 副本集成员            | OK     | 1 个成员，都正常                                                 | mt.repl()                                                |
|          | 复制延迟              | OK     | 0s                                                               | mt.repl()                                                |
|          | oplog 窗口            | INFO   | 1s，还没写满（用了 0.0%），时间太短估不出写满后能覆盖多久        | mt.oplog()                                               |
| 实例配置 | 启动警告              | WARN   | 2 条：Access control is not enabled for the database. Read an... | mt.log({startup: true})                                  |
|          | FCV 版本              | OK     | FCV 7.0，二进制 7.0                                              |                                                          |
|          | TTL 线程              | WARN   | 已停止                                                           | 确认不是有意停的后：setParameter ttlMonitorEnabled: true |
|          | profiler              | OK     | 没有库是 level 2                                                 |                                                          |
| 集合     | TTL 超期              | WARN   | 1 个超期 1 小时以上，最多 5h 35m                                 | mt.ttl({detail: true})                                   |
|          | 冗余索引              | WARN   | 1 个，共 20.0 KB                                                 | mt.dupIdx()                                              |
|          | 没被用过的索引        | INFO   | 只运行了 17s，统计不够，满 7 天再看                              | mt.unusedIdx()                                           |
|          | 可回收的磁盘空间      | OK     | 0 B / 200.0 KB（0.0%）                                           |                                                          |
+----------+-----------------------+--------+------------------------------------------------------------------+----------------------------------------------------------+

── 按领域 ──
+----------+--------+----------------------+---------------------------+
| domain   | status | checks               | detail                    |
+----------+--------+----------------------+---------------------------+
| 并发     | CRIT   | CRIT 1，WARN 2，OK 3 |                           |
| 连接     | OK     | OK 1                 |                           |
| 事务     | OK     | OK 1                 |                           |
| 存储引擎 | OK     | OK 3                 |                           |
| 复制     | INFO   | INFO 1，OK 2         |                           |
| 实例配置 | WARN   | WARN 2，OK 2         |                           |
| 集合     | WARN   | WARN 2，INFO 1，OK 1 | 集合遍历：查了 3/3 个集合 |
+----------+--------+----------------------+---------------------------+

── 下一步（只读的诊断命令，不会自动执行）──
  1. 并发（CRIT）：mt.ps()，mt.locks()，mt.waits()
  2. 实例配置（WARN）：mt.log({startup: true})，mt.ttl()
  3. 集合（WARN）：mt.ttl({detail: true})，mt.dupIdx()
CRIT 1，WARN 6，OK 13，INFO 2 （逐个集合的检查：3/3 个集合）
```

- 某一项查不了（比如没有权限）只把这一项标成 UNKNOWN，写上原因，其他项照常检查。
- 逐库 / 逐集合的检查（profiler、TTL 超期、冗余索引、没被用过的索引、可回收空间）有一部分失败时：没发现问题也不报 OK，而是 UNKNOWN，value 写“查了 40/42 个集合，2 个失败”，advice 写第一个失败的集合和原因；有发现时照常 WARN，value 后面附上覆盖情况。列不出库（`listDatabases` 失败）时这几项都是 UNKNOWN。
- SKIP 只表示不适用：单机上副本集相关的几项、存储引擎不是 WiredTiger 时的缓存两项。连的是 mongos 或配置服务器时检查的东西不一样，见下面的[在 mongos 上](#在-mongos-上)和[在配置服务器上](#在配置服务器上)。
- `{issues: true}` 显示 WARN、CRIT 和 UNKNOWN。
- **领域的状态**取组内最坏的（CRIT > WARN > UNKNOWN > INFO > OK > SKIP）；组内有 UNKNOWN 或 SKIP 时，`detail` 另外写数量和原因，WARN 不会盖住 UNKNOWN。集合领域还写集合遍历查了几个集合，和检查项的个数分开。
- **下一步**只列 CRIT、WARN 的领域，先 CRIT；命令按检查项写死在一张表里（上表最后一列），都是只读的诊断命令，L1 / L2 的在前；压力保护触发时 L3 的命令注明等压力缓解后再执行。会改东西的操作（`db.fsyncUnlock()`、`setParameter` 等）只在 `advice` 列里，带着前提，不进下一步。MongoTab 从不自动执行这些命令。
- **结论**：全部没问题时写“没有发现问题”；有 UNKNOWN，或者因为 quick、压力保护没执行的 SKIP 时，写“检查不完整”，不说没有问题。不适用的 SKIP（比如单机上的复制）不算没查。
- **`{domain}`**：只显示选中的领域，最后一行的计数也只算这些领域（`{issues: true}` 过滤之前）；不含 `collections` 时不做逐个集合的遍历，和 `quick` 一样是 L2。选了 `collections` 照样受 quick、压力保护、文件数保护和 `maxColls` / `budgetMs` 的限制。名字写错时在发任何请求之前报错。
- 分组时 quick 或压力保护跳过的四项写成 SKIP，`value` 写原因；`{group: false}` 是原来的平铺表，不加 `domain` 列、不写各领域和下一步。
- `advice` 列是建议或者进一步看的只读命令。会改东西的（解除 fsyncLock、打开 TTL 线程、改 profiler 级别、调大 oplog、compact）都先写了前提，比如 fsyncLock 可能是备份在用，要先确认；MongoTab 自己从不执行它们。
- 逐个集合的四项（TTL 超期、冗余索引、没被用过的索引、可回收空间）共用一次遍历：每个库一次 `listCollections`，每个集合一次 `getIndexes`、一次 `$collStats`；运行满 7 天才查 `$indexStats`；每个 TTL 索引再查一次最老的文档。
- 默认最多查 1000 个集合（`maxColls`）、30 秒（`budgetMs`），可以用 `mt.config()` 改；打开的文件和连接快到上限的 80% 也会停（这一条不能关）。按库名、集合名的顺序，到了就停下。没查到的集合不能算没问题：这几项没发现问题时是 UNKNOWN，value 写“只查了前 1000/15000 个集合（maxColls 1000）”；有发现时照常 WARN 并附上这句。最后一行写实际查了几个集合。列集合时就用完了 `budgetMs` 时，这几项同样是 UNKNOWN，写明哪些库没列全，集合总数写成 `M+`。
- 缓存使用率、缓存脏数据、读写并发票据、等锁队列、连接数里有 CRIT 时，服务器已经很吃力，默认跳过逐个集合的检查，最后一行写明原因；`{ignorePressure: true}` 照样做（见[压力保护](commands.md#压力保护)）。这几项在 `serverStatus` 里没有时是 UNKNOWN，不按 0 算 OK（存储引擎不是 WiredTiger 时缓存、票据是 SKIP）；适用的几项全是 UNKNOWN 时看不出压力，和 CRIT 一样跳过逐个集合的检查。
- 4.4 之前 profiler 这一项是 SKIP：`profile` 命令要拿库锁，库上有没提交的事务或长写入时会让写入排队（见 [mt.profile()](queries.md#mtprofileprofiler-设置)），`mt.check()` 出事时也要能放心跑，所以不查，用 `mt.profile()` 单独看。
- 读 oplog、列库、profile 和逐个集合的检查要用读票据，都带 `maxTimeMS`。有一条超时，后面的多半也一样：不再一条条等，直接标 UNKNOWN，value 写“没查：前面的 find local.oplog.rs 已经超过 maxTimeMS（10000 ms）”。读票据用完时 `mt.check()` 大约一个 `maxTimeMS` 就结束，不用票据的几项（成员、延迟、缓存、票据、连接数、长操作等）照常出结果。
- 集合很多时可以先 `{quick: true}`，再用 `mt.dupIdx('库')`、`mt.unusedIdx('库')`、`mt.ttl('库')`、`mt.frag('库')` 逐个库看。
- 表里的阈值是默认值，是常见的经验值，不一定适合每个场景（比如离线分析库的长操作、跨机房副本的复制延迟）；WARN 不代表一定有问题，按建议列的命令再细看。
- 阈值可以改：`mt.check({thresholds: {...}})` 只改这一次；`mt.config({checkThresholds: {...}})` 改本会话的默认值，重新 `load()` 会恢复。键见上表的“阈值键”，有 CRIT 的写 `[WARN, CRIT]`，只有 WARN 的写一个数；`oplog` 越低越坏，WARN 要大于等于 CRIT，其余 WARN 不能大于 CRIT；百分比不能超过 100。`mt.help('check')` 列出全部键、默认值和本会话改过的值。
- `mt.config({checkThresholds: ...})` 按键合并：再设一次只改给出的键，某个键给 `null` 恢复默认，`checkThresholds: null` 全部恢复。改过的阈值会列在结果最后一行之前，比如 `改过的阈值：lag 30 / 300 秒，oplog 48 / 6 小时`。
- 值不对（没有这个键、个数不对、顺序反了、不是数字）时只打印一行说明，不跑检查。

### 在 mongos 上

连到 mongos 时，`mt.check()` 只看这个 mongos 和它看到的集群：配置服务器、各分片能不能连上，路由表的刷新，其他 mongos 还在不在，均衡器，以及配置服务器上的元数据（最近的迁移、规模、分布式锁）。不进各分片：存储引擎、复制、集合、FCV、TTL 线程、profiler 这些 mongod 才有的项不出现，要连到各分片的主节点上再跑一次 `mt.check()`。

| 检查项 | 依据 | WARN | CRIT | 阈值键 |
|---|---|---|---|---|
| 配置服务器 | `connPoolStats` 里配置服务器那个副本集的成员（复制集监视器看到的）；`serverStatus` 的 `lastSeenConfigServerOpTime` 落后本机时间多久 | 有成员连不上；或落后 ≥ 30 秒 | 没有主节点或都连不上；或落后 ≥ 120 秒 | `cfgLag`（秒） |
| 分片 | `listShards` 的每个分片，在 `connPoolStats` 里对应的副本集 | 有成员连不上（主节点正常）；8.0 的 config shard（配置服务器兼做分片）是 INFO | 某个分片没有主节点或都连不上 | |
| 路由表刷新 | `shardingStatistics.catalogCache` | INFO：正在刷新，或启动以来有刷新失败 | | |
| 其他 mongos | `config.mongos` 的 `ping`（每个 mongos 每 10 秒写一次） | 24 小时以内 ping 过、但超过 1 分钟没 ping 了；还在 ping 的 mongos 版本不一致 | | |
| 配置服务器成员数 | 复制集监视器里配置服务器的成员数（隐藏成员不在里面） | 少于 3 个 | | |
| 均衡器 | `balancerStatus` | INFO：没开（`off`） | | |
| 近 24 小时的迁移 | `config.changelog` 按 `$natural` 从新往旧读到 24 小时以前，`moveChunk.from` 的结果和 `moveChunk.error`（和 `mt.balancer()` 一样算） | 有失败的 | | |
| 元数据规模 | `config.chunks`、`collections` 的条数，`changelog` 用了多少（`collStats`） | INFO：只列出来 | | |
| 分布式锁 | 3.6～6.0：`config.locks` 里持有中的锁，持有者在 `config.lockpings` 里的 ping | 持有 ≥ 15 分钟 | 持有 ≥ 60 分钟 | `distLock`（秒） |
| 长时间运行的操作、长事务 | `$currentOp {localOps: true}`：只看这个 mongos 上的请求和经它开的事务 | 同上表 | 同上表 | `longOps`、`txns` |
| 连接数、启动警告 | 同上表 | | | |

下面是 MongoDB 8.0 的分片集群，`sh2` 停了，另一个 mongos 也停了两分钟：

```
> mt.check()
-- serverStatus, connPoolStats, getLog, $currentOp {localOps: true}; config servers: listShards, config.mongos, balancerStatus, config.changelog (newest first), collStats config.*, config.locks / lockpings
   host: mongos1
version: 8.0.4
   role: mongos
 uptime: 2m 31s
mongos 上只看这个 mongos 自己，以及它连到的配置服务器、各分片能不能连上，不进各分片；存储引擎、复制、集合、FCV、TTL 线程、profiler 要连到各分片的主节点上用 mt.check() 看
+----------+------------------+--------+------------------------------------------------------------------+-------------------------------------------------+
| domain   | check            | status | value                                                            | advice                                          |
+----------+------------------+--------+------------------------------------------------------------------+-------------------------------------------------+
| 分片集群 | 配置服务器       | OK     | cfg：1/1 个成员连得上，有主节点，1s 前通信过                     |                                                 |
|          | 配置服务器成员数 | WARN   | 1 个成员                                                         | 至少要 3 个能投票的成员，否则挂一个就没有主节点 |
|          | 分片             | CRIT   | 3 个分片：sh2 都连不上                                           | mt.pool()；到这个分片上看 mt.repl()             |
|          | 路由表刷新       | INFO   | 启动以来 StaleConfig 11 次，失败 8 次，等了 0s                   | mt.status() 看每秒的量                          |
|          | 其他 mongos      | WARN   | 1 个在 ping；1 个超过 1 分钟没 ping：mongos2:27017 2m 8s         | 到那台机器上看 mongos 进程和日志                |
|          | 均衡器           | INFO   | off，在一轮均衡里                                                | 确认不是有意关的后：sh.startBalancer()          |
|          | 近 24 小时的迁移 | OK     | 2 次                                                             |                                                 |
|          | 元数据规模       | INFO   | chunks 7（1.6 KB）；collections 2；changelog 13.6 KB / 200.0 MB  |                                                 |
|          | 分布式锁         | SKIP   | 7.0 起 DDL 锁不在 config.locks 里                                |                                                 |
| 并发     | 长时间运行的操作 | OK     | 没有超过 60 秒的                                                 |                                                 |
| 连接     | 连接数           | OK     | 4 / 16384 (0.0%)                                                 | mt.conns()                                      |
| 事务     | 长事务           | OK     | 没有开了 30 秒以上的                                             |                                                 |
| 实例配置 | 启动警告         | WARN   | 1 条：Access control is not enabled for the database. Read an... | mt.log({startup: true})                         |
+----------+------------------+--------+------------------------------------------------------------------+-------------------------------------------------+

── 按领域 ──
+----------+--------+--------------------------------------+-------------------------------------------+
| domain   | status | checks                               | detail                                    |
+----------+--------+--------------------------------------+-------------------------------------------+
| 分片集群 | CRIT   | CRIT 1，WARN 2，INFO 3，OK 2，SKIP 1 | SKIP 1：7.0 起 DDL 锁不在 config.locks 里 |
| 并发     | OK     | OK 1                                 |                                           |
| 连接     | OK     | OK 1                                 |                                           |
| 事务     | OK     | OK 1                                 |                                           |
| 实例配置 | WARN   | WARN 1                               |                                           |
+----------+--------+--------------------------------------+-------------------------------------------+

── 下一步（只读的诊断命令，不会自动执行）──
  1. 分片集群（CRIT）：mt.pool()，mt.shards()
  2. 实例配置（WARN）：mt.log({startup: true})
CRIT 1，WARN 3，OK 5，INFO 3，SKIP 1
```

- **不连各分片**：配置服务器和各分片能不能连上，看的是这个 mongos 的复制集监视器（`connPoolStats`）：停掉的分片、配置服务器很快就显示连不上，查一次只要几毫秒（3.6～8.0.4 实测）。读配置服务器的只有 `listShards`、`config.mongos`、`balancerStatus`，和元数据那几项的 `config.changelog`、`collStats`、`config.locks` / `config.lockpings`，都带 `maxTimeMS`。
- **配置服务器的成员都连不上时**，这些都不发（实测要等满 `maxTimeMS`）：分片改从 `connPoolStats` 里取，并在 value 里写明；其他 mongos、均衡器和元数据那几项是 UNKNOWN，写“没查：配置服务器的成员都连不上”。有一条超时，后面的也不再等。
- **配置服务器落后多久**是配置服务器的时间和本机时间比，两台机器的时钟差也算在里面。正常是几秒（mongos 每 10 秒和配置服务器通信一次）；配置服务器停着时一秒一秒涨。配置服务器停着时，4.0 上没分片的库照常读写，8.0.4 上没分片的库的 find 也会超时。
- **8.0.4 上配置服务器停着时**，mongos 的 `$currentOp` 也要等满 `maxTimeMS`，长时间运行的操作和长事务是 UNKNOWN，`mt.check()` 大约多花一个 `maxTimeMS`；4.0 上照常返回。
- **路由表刷新**的计数是启动以来累计的（8.0 正常启动后就有刷新失败），所以只作参考，不算问题；每秒的量看 [`mt.status()`](server.md#mtstatus关键指标) 的 `sharding.*`。
- **其他 mongos**：超过 24 小时没 ping 的多半是早就下线的，记录留在 `config.mongos` 里不影响使用，只写个数，是 INFO。`_id` 是各 mongos 自己的主机名和端口。
- **版本**：3.6 的 mongos 不支持 `$currentOp` 的 `localOps`，长时间运行的操作是 SKIP；4.2 起才能经 mongos 开事务，3.6、4.0 上长事务是 SKIP。
- **元数据**几项的说明见下面的[在配置服务器上](#在配置服务器上)，经 mongos 和直连配置服务器读的是同样的数据。
- `{domain: 'sharding'}` 只看这一组；连 mongod（配置服务器除外）时这一组没有行。

### 在配置服务器上

直连配置服务器（副本集配置里 `configsvr: true`，3.6～8.0.4 都有）时，`mt.check()` 和副本集一样检查并发、连接、存储引擎、复制等，另外有分片集群一组，只看这个副本集和 `config` 库里的元数据；路由、各分片能不能连上、均衡器要连 mongos 看。

| 检查项 | 依据 | WARN | CRIT | 阈值键 |
|---|---|---|---|---|
| 配置服务器成员数 | `replSetGetConfig` 里能投票的成员 | 少于 3 个：挂一个就可能没有主节点，元数据改不了（迁移、建删集合），新启动的 mongos 读不到路由表 | | |
| 配置服务器提交点 | 主节点上 `replSetGetStatus` 的 `appliedOpTime` 和 `lastCommittedOpTime` 的差 | ≥ 30 秒 | ≥ 120 秒 | `cfgLag`（秒） |
| 近 24 小时的迁移 | 同上一节 | 有失败的 | | |
| 元数据规模 | 同上一节 | INFO：只列出来 | | |
| 分布式锁 | 同上一节 | 持有 ≥ 15 分钟 | 持有 ≥ 60 分钟 | `distLock`（秒） |

下面是 MongoDB 8.0 分片集群的配置服务器（单节点副本集）：

```
> mt.check()
-- serverStatus, currentOp, replSetGetStatus, getLog, getParameter; per collection (maxColls 1000, budgetMs 30000): getIndexes, $collStats, $indexStats
   host: cfg1
version: 8.0.4
   role: PRIMARY (cfg)
 uptime: 45s
-- config server: replSetGetConfig; on the primary: config.changelog (newest first), collStats config.chunks / collections / changelog, config.locks / lockpings
配置服务器：分片集群一节只看这个副本集和 config 库的元数据；路由、各分片、均衡器要连 mongos 用 mt.check() 看
+----------+-----------------------+--------+------------------------------------------------------------------+-------------------------------------------------+
| domain   | check                 | status | value                                                            | advice                                          |
+----------+-----------------------+--------+------------------------------------------------------------------+-------------------------------------------------+
| 分片集群 | 配置服务器成员数      | WARN   | 1 个成员                                                         | 至少要 3 个能投票的成员，否则挂一个就没有主节点 |
|          | 配置服务器提交点      | OK     | 提交点落后最新写入 0s                                            |                                                 |
|          | 近 24 小时的迁移      | OK     | 2 次                                                             |                                                 |
|          | 元数据规模            | INFO   | chunks 7（1.6 KB）；collections 2；changelog 13.6 KB / 200.0 MB  |                                                 |
|          | 分布式锁              | SKIP   | 7.0 起 DDL 锁不在 config.locks 里                                |                                                 |
| 并发     | 写入被锁（fsyncLock） | OK     | 未锁                                                             |                                                 |
|          | 读写并发票据          | OK     | read 0/10, write 0/10                                            | mt.ps()                                         |
|          | 等锁队列              | OK     | readers 0, writers 0                                             | mt.locks()                                      |
|          | 长时间运行的操作      | OK     | 没有超过 60 秒的                                                 |                                                 |
|          | 等锁的操作            | OK     | 0 个                                                             |                                                 |
|          | 正在建的索引          | OK     | 0 个                                                             |                                                 |
| 连接     | 连接数                | OK     | 40 / 16384 (0.2%)                                                | mt.conns()                                      |
| 事务     | 长事务                | OK     | 没有开了 30 秒以上的                                             |                                                 |
| 存储引擎 | 缓存使用率            | OK     | 0.0% (454.2 KB / 7.3 GB)                                         | mt.cache()                                      |
|          | 缓存脏数据            | OK     | 0.0% (422.1 KB)                                                  | mt.status()                                     |
|          | 磁盘空间（数据目录）  | OK     | 58.3% (48.2 GB / 82.7 GB)                                        | mt.dbs()                                        |
| 复制     | 副本集成员            | OK     | 1 个成员，都正常                                                 | mt.repl()                                       |
|          | 复制延迟              | OK     | 0s                                                               | mt.repl()                                       |
|          | oplog 窗口            | INFO   | 39s，还没写满（用了 0.0%），时间太短估不出写满后能覆盖多久       | mt.oplog()                                      |
| 实例配置 | 启动警告              | WARN   | 7 条：Access control is not enabled for the database. Read an... | mt.log({startup: true})                         |
|          | FCV 版本              | OK     | FCV 8.0，二进制 8.0                                              |                                                 |
|          | TTL 线程              | OK     | 运行中                                                           |                                                 |
|          | profiler              | OK     | 没有库是 level 2                                                 |                                                 |
| 集合     | TTL 超期              | SKIP   | 配置服务器上没有用户集合                                         |                                                 |
|          | 冗余索引              | SKIP   | 配置服务器上没有用户集合                                         |                                                 |
|          | 没被用过的索引        | SKIP   | 配置服务器上没有用户集合                                         |                                                 |
|          | 可回收的磁盘空间      | SKIP   | 配置服务器上没有用户集合                                         |                                                 |
+----------+-----------------------+--------+------------------------------------------------------------------+-------------------------------------------------+

── 按领域 ──
+----------+--------+------------------------------+--------------------------------------------------+
| domain   | status | checks                       | detail                                           |
+----------+--------+------------------------------+--------------------------------------------------+
| 分片集群 | WARN   | WARN 1，INFO 1，OK 2，SKIP 1 | SKIP 1：7.0 起 DDL 锁不在 config.locks 里        |
| 并发     | OK     | OK 6                         |                                                  |
| 连接     | OK     | OK 1                         |                                                  |
| 事务     | OK     | OK 1                         |                                                  |
| 存储引擎 | OK     | OK 3                         |                                                  |
| 复制     | INFO   | INFO 1，OK 2                 |                                                  |
| 实例配置 | WARN   | WARN 1，OK 3                 |                                                  |
| 集合     | SKIP   | SKIP 4                       | SKIP 4：配置服务器上没有用户集合；集合遍历：没做 |
+----------+--------+------------------------------+--------------------------------------------------+

── 下一步（只读的诊断命令，不会自动执行）──
  1. 实例配置（WARN）：mt.log({startup: true})
WARN 2，OK 18，INFO 2，SKIP 5
```

- **提交点**：mongos 读元数据用 majority，元数据的写（迁移、建删集合）也要等 majority，提交点卡住时它们会卡住，mongos 读到的也是旧的。配置服务器一直有写入（每个 mongos 每 10 秒写一次 `config.mongos`），没写入时两个值相等。只在主节点上算，从节点上是 SKIP。
- **config 库的三项**只在主节点上读，从节点上是 SKIP（在主节点上看）。
- **迁移**：`config.changelog` 是 200 MB 的 capped 集合，3.6～8.0.4 上都只有 `_id` 索引，按时间过滤或排序要扫整个集合。这里按 `$natural` 从新往旧读，读到 24 小时以前的一条就停、关掉游标，最多 2 万条；读满 2 万条时写“只读了最近 20000 条 changelog”和实际覆盖的时间，没发现失败是 INFO。各进程写 changelog 用自己的时间，24 小时的边界上可能差几秒。
- **元数据规模**只是 `collStats` 里的条数和大小，不扫集合（经 mongos 和直连都是几毫秒）。块多到多少会出问题没有可靠的依据，所以只列出来；块的分布、jumbo 块看 [`mt.shards()`](replication.md#mtshards分片集群)（要扫全部块）。
- **分布式锁**：3.6～6.0 的 DDL 和迁移拿的锁在 `config.locks` 里，`state` 不是 0 就是持有中（`{state: 1, process: 1}` 上有索引，最多读 100 条）。均衡器开着时没有一直持有的锁（3.6、4.0、5.0、6.0 实测）；迁移卡住时那个集合的锁一直持有，`process` 是 ConfigServer（3.6、4.0）或 config（5.0、6.0）。持有者每 30 秒在 `config.lockpings` 里 ping 一次；锁持有和 ping 都超过 `distLock` 的 WARN 线的持有者写出来，多半是已经不在了。`config.lockpings` 里没有它的不算：均衡器没开过时 ConfigServer 不写 `lockpings`（3.6、4.0 实测）。7.0 起没有 `config.locks`，这一项是 SKIP。
- **逐个集合的检查**不看 admin、config、local，配置服务器上没有用户集合时这四项是 SKIP（“配置服务器上没有用户集合”），不写“查了 0/0 个集合”；8.0 的 config shard 有用户集合，照常查。
- 不做会话的检查：`config.system.sessions` 不在配置服务器上，在各分片上（3.6～8.0.4 实测）。

## mt.ps()：正在执行的操作

相当于 `SHOW PROCESSLIST`，执行的是 `$currentOp` 聚合，分批返回，连接再多也不受 16MB 的限制。过滤（active、`secs`、`ns`）、排序和条数都在服务端做：最多取 `limit` 条（默认 20，不跟 `mt.config()` 的 `limit`），多取一条看还有没有更多，有就在表下写明（不知道总数）；`{limit: 0}` 全部取回。按 `secs`、`opid`、`ns` 以外的列排序时全部取回来在 shell 里排。`$currentOp` 不用读写票据，票据用完时 `mt.ps()` 照样能用。

| 选项 | 说明 |
|---|---|
| `secs` | 只看运行超过这么多秒的，例如 `{secs: 5}` |
| `ns` | 只看某个库或集合：`'shop'` 匹配 `shop` 下所有集合，`'shop.orders'` 只看这一个 |
| `all` | `true` 时同 `currentOp` 的 `$all: true`，包括空闲连接和内部线程 |
| `sort` | `'desc'`（默认，运行最久的在前）、`'asc'`（最短的在前）、`'opid'`，或按列名写的排序文档如 `{ns: 1, secs: -1}`；相同时再按运行时间从长到短 |

| 列 | 说明 |
|---|---|
| `opid` | 操作 ID，`db.killOp(opid)` 用的就是它 |
| `secs` | 已经运行的秒数 |
| `op` | `query`、`getmore`、`insert`、`update`、`remove`、`command`；空闲连接显示 `idle` |
| `ns` | 库.集合 |
| `client` | 客户端 IP:端口 |
| `app` | 客户端的 appName，如 `mongosh 2.14.2`、`OplogFetcher` |
| `lock` | 在等锁时显示 `WAIT` |
| `plan` | 执行计划摘要，`COLLSCAN` 是全表扫描 |
| `command` | 命令内容，去掉了 `lsid`、`$clusterTime` 这类驱动加的字段 |

默认不显示：空闲连接、没有客户端的内部线程、驱动的心跳长轮询（awaitable `hello`），以及 `$currentOp` 自己（`mt.ps()` 这次的和别的监控工具的）。

```
> mt.ps()
-- db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}, {$sort: {secs_running: -1}}, {$limit: 21}])，去掉 $currentOp 自己、内部线程和驱动心跳的长轮询
+------+------+---------+----------------+---------------------+----------------+------+-------------------------------------+------------------------------------------+
| opid | secs | op      | ns             | client              | app            | lock | plan                                | command                                  |
+------+------+---------+----------------+---------------------+----------------+------+-------------------------------------+------------------------------------------+
| 1852 |    9 | query   | shop.orders    | 192.168.117.5:45392 | mongosh 2.14.2 |      | IXSCAN { status: 1, createdAt: -1 } | {find: orders, filter: {$where: sleep... |
| 2026 |    0 | getmore | local.oplog.rs | 192.168.117.4:38358 | OplogFetcher   |      | COLLSCAN                            | {getMore: 4128049805525302686, collec... |
| 2027 |    0 | getmore | local.oplog.rs | 192.168.117.3:40114 | OplogFetcher   |      | COLLSCAN                            | {getMore: 4195733008104728874, collec... |
+------+------+---------+----------------+---------------------+----------------+------+-------------------------------------+------------------------------------------+
3 rows in set
```

```
> mt.ps({all: true, cols: 'opid,secs,op,ns,client,app', limit: 5})
-- db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}, {$sort: {secs_running: -1}}, {$limit: 6}])，去掉 $currentOp 自己
+------+------+---------+-------------+---------------------+----------------+
| opid | secs | op      | ns          | client              | app            |
+------+------+---------+-------------+---------------------+----------------+
| 1852 |    9 | query   | shop.orders | 192.168.117.5:45392 | mongosh 2.14.2 |
| 1864 |    8 | command | admin.$cmd  | 192.168.117.5:45388 | mongosh 2.14.2 |
|      |    0 | idle    |             | 192.168.117.3:40118 |                |
|      |    0 | idle    |             | 192.168.117.5:45414 | mongosh 2.14.2 |
|      |    0 | idle    |             | 192.168.117.4:38384 |                |
+------+------+---------+-------------+---------------------+----------------+
5 rows in set
只列了前 5 个，还有更多：{limit: 0} 全部列出，或者用 secs、ns 缩小范围
```

## mt.cursors()：打开着的游标

`mt.ps()` 看的是正在执行的操作；`mt.cursors()` 看的是查到一半、等着客户端来取下一批的游标。程序打开游标不读完也不关，游标会一直留在服务端。类似 MySQL 里 `SHOW PROCESSLIST` 中 `Sleep` 的连接。

```js
mt.cursors()                // 计数，以及每个空闲的游标
mt.cursors({secs: 600})     // 只看空闲了 10 分钟以上的
mt.cursors({ns: 'shop'})    // 只看一个库；也可以写 'shop.orders'
mt.cursors({interval: 0})   // getMore 用启动以来的累计值，不等
```

| 字段 | 说明 |
|---|---|
| 表头 | `open` 打开着的游标数、`noTimeout` 其中设了 noCursorTimeout 的、`pinned` 正在被读的、`timedOut` 启动以来因为空闲超时被回收的、`totalOpened` 启动以来一共打开过多少（5.0 起）、`getMore/s` 每秒的 getMore（`opcounters.getmore`，间隔 1 秒采样两次）、`opened/s` 每秒新开的游标（5.0 起）、`cursorTimeout` 和 `sessionTimeout`（见下面的说明） |
| `cursorId` | 游标 ID，关掉它时要用 |
| `shard` | 经 mongos 时，游标在哪个分片上 |
| `idleSecs` / `ageSecs` | 空闲了多少秒、打开了多少秒 |
| `docs` / `batches` | 已经返回了多少文档、多少批 |
| `flags` | `noTimeout`、`tailable`、`awaitData` |
| `command` | 打开这个游标的命令：find 的条件或 aggregate 的管道；程序带了 `comment` 时放在最前面；`batchSize` 之类游标本身的设置不列 |

下面是 MongoDB 7.0 上几个程序读到一半的游标：一个导出任务开了 noCursorTimeout、读了第一批 1000 条就停了；一个带 `comment: 'daily-report'` 的报表；还有两个查询只取了第一批。另外有个程序一直在分批读（每秒 3000 多次 getMore），最后一行是它这一刻正读到一半的游标。

```
> mt.cursors()
-- db.serverStatus().metrics.cursor, opcounters.getmore，间隔 1 秒采样两次，带 /s 的是每秒的量; getParameter cursorTimeoutMillis, localLogicalSessionTimeoutMinutes; aggregate([{$currentOp: {allUsers: true, idleCursors: true}}, {$match: {type: 'idleCursor'}}])
          open: 6
     noTimeout: 1
        pinned: 1
      timedOut: 0
   totalOpened: 22763
     getMore/s: 3410.9
      opened/s: 684.6
 cursorTimeout: 10m 0s
sessionTimeout: 30m 0s

── 空闲的游标 ──
+---------------------+----------------+----------+---------+------+---------+-----------+-------------------------------------+--------------------------------------------------------------+
| cursorId            | ns             | idleSecs | ageSecs | docs | batches | flags     | plan                                | command                                                      |
+---------------------+----------------+----------+---------+------+---------+-----------+-------------------------------------+--------------------------------------------------------------+
| 1713474096017417020 | shop.orders    |       96 |      96 | 1000 |       1 | noTimeout | COLLSCAN                            | {find: orders, filter: {}, projection: {orderNo: 1, amoun... |
| 6810325218194392167 | shop.orders    |       76 |      76 |  500 |       1 |           | IXSCAN { status: 1, createdAt: -1 } | {comment: daily-report, aggregate: orders, pipeline: [{$m... |
| 6727397849901988215 | shop.orders    |       56 |      56 |  101 |       1 |           | IXSCAN { status: 1, createdAt: -1 } | {find: orders, filter: {status: new}, sort: {createdAt: -1}} |
| 6354901462485508135 | shop.customers |       56 |      56 |    2 |       1 |           | COLLSCAN                            | {find: customers, filter: {}}                                |
| 1128062482698912645 | shop.orders    |        0 |       0 |  400 |       4 |           | COLLSCAN                            | {find: orders, filter: {}, limit: 600}                       |
+---------------------+----------------+----------+---------+------+---------+-----------+-------------------------------------+--------------------------------------------------------------+
5 rows in set
注意：有 1 个 noCursorTimeout 的游标：不受 cursorTimeout 限制，程序不读完也不关就可能一直留在服务端；确认没用了可以用 killCursors 关掉
```

- 每个空闲的游标来自 `$currentOp` 的 `idleCursors`，4.2 起才有；之前只有表头的计数。
- 空闲游标的记录里没有客户端地址，要靠 `ns`、查询和 `comment` 判断是哪个程序。让程序给查询带上 `comment` 最方便。
- 空闲多久会被回收：4.4 之前是 `cursorTimeout`（参数 `cursorTimeoutMillis`，默认 10 分钟）。4.4 起，会话里打开的游标不按它回收，要等会话过期（`sessionTimeout`，参数 `localLogicalSessionTimeoutMinutes`，默认 30 分钟）才关；现在的驱动和 mongosh 默认都用会话。本地在 4.2 和 4.4.30、5.0、6.0、7.0 上试过。
- 关掉一个游标：`db.getSiblingDB('库').runCommand({killCursors: '集合', cursors: [NumberLong('游标 ID')]})`。
- 经 mongos 时，表头是 mongos 自己的计数；表里列的是各分片上的空闲游标，客户端的一个游标在每个涉及的分片上各有一个，`command` 里去掉了 mongos 加的内部字段。
- 这些情况会在最后提示：有 noCursorTimeout 的游标；启动以来有游标因为空闲超时被回收。

## mt.top()：各集合读写耗时

类似 mongotop，看哪些集合最忙。

```js
mt.top()                    // 间隔 1 秒采样两次，看这 1 秒内的耗时
mt.top({interval: 5})       // 间隔 5 秒
mt.top({interval: 0})       // 只取一次，看启动以来的累计值
mt.top({ns: 'shop'})        // 只看 shop 库；'shop.orders' 只看这一个集合
```

| 列 | 说明 |
|---|---|
| `ns` | 库.集合 |
| `totalMs` | 这段时间里所有操作的耗时（毫秒） |
| `readMs` / `writeMs` | 其中读锁、写锁的耗时 |
| `ops` | 操作次数 |

```
> mt.top()
-- db.adminCommand({top: 1})，间隔 1 秒采样两次，显示这段时间内的耗时（毫秒）
+----------------+---------+--------+---------+-----+
| ns             | totalMs | readMs | writeMs | ops |
+----------------+---------+--------+---------+-----+
| shop.orders    |   10318 |  10318 |       0 |   1 |
| local.oplog.rs |       1 |      1 |       0 |   2 |
+----------------+---------+--------+---------+-----+
2 rows in set
```

```
> mt.top({interval: 0, ns: 'shop'})
-- db.adminCommand({top: 1})，启动以来累计（毫秒）
+---------------------+---------+--------+---------+-----+
| ns                  | totalMs | readMs | writeMs | ops |
+---------------------+---------+--------+---------+-----+
| shop.orders         |   10869 |  10511 |     359 |  49 |
| shop.users          |       8 |      0 |       8 |   1 |
| shop.system.profile |       1 |      1 |       0 |   4 |
| shop.system.js      |       0 |      0 |       0 |   4 |
+---------------------+---------+--------+---------+-----+
4 rows in set
```

怎么算的：

- 执行的是 `db.adminCommand({top: 1})`。mongod 按集合累计了启动以来的耗时（微秒）和次数：

  ```js
  totals: {
    "shop.orders": {
      total:     { time: 244000, count: 22 },   // 所有操作
      readLock:  { time: 2000,   count: 5 },    // 读
      writeLock: { time: 242000, count: 17 },   // 写
      ...
    },
    ...
  }
  ```

- 默认取两次，中间 `sleep` 1 秒，两次相减就是这 1 秒内每个集合花的时间；`totalMs`、`readMs`、`writeMs` 分别来自 `total`、`readLock`、`writeLock` 的 `time`（换成毫秒，取整），`ops` 来自 `total.count`。
- 这段时间里没有操作的集合不显示，按 `totalMs` 从大到小排。
- `top` 是在操作**结束时**才记时间的：还在跑的长查询要等它结束才算进来，结束时一次记下全部耗时。所以上面 1 秒的采样里会出现 `shop.orders` 1 万多毫秒，那是一个刚跑完一批的长查询；还在跑的操作看 `mt.ps()`。
- 有些操作不算读锁也不算写锁，所以 `readMs + writeMs` 可能小于 `totalMs`。

## mt.latency()：读写延迟

`mt.top()` 看的是各集合一共花了多少时间，`mt.latency()` 看的是平均每次操作多慢。

```js
mt.latency()                // 间隔 1 秒采样两次，看这 1 秒内的平均延迟
mt.latency('shop')          // 只看一个库；默认所有用户库（跳过 admin、local、config）
mt.latency({interval: 5})   // 间隔 5 秒
mt.latency({interval: 0})   // 只取一次，看启动以来的平均值
mt.latency({quick: true})   // 只看整台，不逐个集合探：集合很多或者出事时用
```

上面几行是整台的情况（`serverStatus().opLatencies`）：`reads` / `writes` / `commands` / `transactions` 的平均延迟 `avgMs`，以及每秒次数 `ops/s`（启动以来时是总次数 `ops`）。下面是各集合（`$collStats` 的 `latencyStats`）：

| 列 | 说明 |
|---|---|
| `ns` | 库.集合 |
| `readOps` / `readMs` | 读的次数、平均延迟（毫秒） |
| `writeOps` / `writeMs` | 写的次数、平均延迟 |
| `cmdOps` / `cmdMs` | 其他命令的次数、平均延迟 |
| `totalMs` | 这段时间里花的总时间，按它从大到小排 |

```
> mt.latency()
-- db.serverStatus().opLatencies; every user db: each collection aggregate([{$collStats: {latencyStats: {}}}])，间隔 1 秒采样两次，显示这段时间内的平均延迟（毫秒）
       reads.avgMs: 1.81
       reads.ops/s: 78
      writes.avgMs: 4.26
      writes.ops/s: 48
    commands.ops/s: 0
transactions.ops/s: 0
+-------------+---------+--------+----------+---------+--------+-------+---------+
| ns          | readOps | readMs | writeOps | writeMs | cmdOps | cmdMs | totalMs |
+-------------+---------+--------+----------+---------+--------+-------+---------+
| shop.orders |      55 |   0.54 |       52 |    0.33 |      0 |       |      47 |
| shop.users  |      25 |   0.18 |        0 |         |      0 |       |       5 |
+-------------+---------+--------+----------+---------+--------+-------+---------+
2 rows in set
```

- 延迟是 mongod 处理请求的时间，不含网络往返。
- 这段时间里没有操作的集合不显示。
- `mt.latency()` 自己调用 `serverStatus`、`$collStats` 也会被 MongoDB 计数：采样时会先测出这些探测的次数和耗时，再从结果里减掉，所以安静的实例上看到的是 0，而不是自己的探测。
- 要对每个集合各执行几次 `$collStats`，集合很多时会慢，可以指定一个库，或者用 `{quick: true}` 只看整台（只调用两次 `serverStatus`）。
- 集合是一个一个探的，每个集合两次探测之间的间隔是“第一轮剩下的集合 + interval + 第二轮前面的集合”，集合多时比 `interval` 长：超过 `interval` 0.5 秒（或 20%）以上时表下写明实际间隔的范围。表里的次数是这段时间内的，平均延迟不受影响。

## mt.locks()：谁在等锁

相当于 MySQL 的 `sys.innodb_lock_waits`：哪些操作在排队等锁，锁又被谁占着。

```js
mt.locks()              // 只看有人排队的锁，以及挡住它们的持有者
mt.locks({all: true})   // 所有被占用的锁，包括没人排队的
```

用 `db.adminCommand({lockInfo: 1})` 拿到每个锁资源的持有者（granted）和排队者（pending），再按 opid 关联 `currentOp`，补上运行时间、客户端和命令。

| 列 | 说明 |
|---|---|
| `resource` | 锁资源，如 `Database shop`、`Collection shop.orders`；全局一级的锁显示成 `Global 3` 这样的编号，编号随版本不同 |
| `mode` | 锁模式：`IS` / `IX` 意向共享 / 意向排他，`S` 共享，`X` 排他（`currentOp` 里写作 `r` / `w` / `R` / `W`） |
| `state` | `HOLD` 占着，`WAIT` 在排队 |
| `opid` / `secs` | 操作 ID、已经运行的秒数；`db.killOp(opid)` 可以杀掉 |
| `client` / `desc` | 客户端；`desc` 是连接名（如 `conn31`）或内部线程名（如 `fsyncLockWorker`） |
| `op` / `ns` / `command` | 操作类型、库.集合、命令内容 |

下面是 `db.fsyncLock()` 之后的样子：`fsyncLockWorker` 以 `S` 模式占着全局锁，写入（`IX`）全都在排队，直到 `db.fsyncUnlock()`。备份时锁了忘记解，就是这个现象。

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

- 默认只列和排队者冲突的持有者：`IS` 和 `S` 不冲突，所以正在跑的读操作不会出现在上面。想看全部用 `{all: true}`。
- WiredTiger 是文档级并发，普通读写之间的冲突是重试（WriteConflict），不是等锁，不会出现在这里。会等锁的多是 `fsyncLock`、建索引的开始和结束、`collMod`、`renameCollection`、`drop` 这类要排他锁的操作。
- 4.2 的全局锁不在 `lockInfo` 里，这时从 `currentOp` 的 `waitingForLock` 补上：排队者等的是它 `locks` 里的最后一项，持有者是同一把锁上模式冲突的操作。

## mt.waits()：各种等待

出事时先看一眼都在等什么：锁、读写票据、flow control、写冲突、缓存、应用线程读写盘、WiredTiger 内部的锁放在一张表里。相当于 MySQL 的 `performance_schema.events_waits_summary_global_by_event_name`。执行的是两次 `db.serverStatus()`（默认间隔 1 秒）和一次 `$currentOp`。

```js
mt.waits()                 // 这 1 秒里的各种等待
mt.waits({interval: 5})    // 采样间隔 5 秒
mt.waits({interval: 0})    // 只取一次，启动以来的累计值
mt.waits({all: true})      // 没有等待的行也列出来
```

| 字段 | 说明 |
|---|---|
| `activeOps` / `waitingForLock` / `waitingForFlowControl`（表头） | 这一刻客户端连接上在执行的操作几个（不算 `$currentOp` 自己和驱动心跳的长轮询：4.4 起驱动用带 `maxAwaitTimeMS` 的 `hello` 等拓扑变化，它一直挂着、算 active，连接多时有成百上千条，和 `mt.ps()` 一样不算）；在等锁、在等 flow control 的几个（包括内部线程） |
| `lockQueue` / `cacheUsed` / `cacheDirty`（表头） | 全局锁现在排队的读、写；缓存用了多少、脏数据占多少 |
| `kind` / `item` | `lock`（锁的资源）、`ticket`（`read` / `write`）、`flowControl`、`writeConflict`、`cache`（`appEvict` 应用线程帮忙驱逐、`waitForCache` 等缓存、`timedOutForCache`）、`disk`（`appRead` / `appWrite` 应用线程自己读写盘）、`wtLock`（WiredTiger 内部的锁） |
| `waits/s` | 这段时间里的等待次数（写冲突是重试次数）：锁是开始等的次数，票据是排完队的次数 |
| `waitMs/s` | 所有线程等的时间合计 ÷ 秒数：1000 大约相当于一直有 1 个线程在等 |
| `avgMs` | `waitMs` ÷ `waits`，按这段时间的增量估算，不是已经结束的等待的平均时长，见下面的说明 |
| `now` | 这一刻：票据用了几个 / 一共几个（7.0 起还有排队的个数），flow control 在限流时的限速 |

下面这台 7.0 的缓存只给了 0.25 GB、读写票据固定 5 个，12 个程序在批量写入、6 个在按范围读：

```
> mt.waits()
-- db.serverStatus(): locks, wiredTiger, queues, flowControl, metrics.operation; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}])，间隔 1 秒采样两次，带 /s 的是每秒的量
            activeOps: 23
       waitingForLock: 0
waitingForFlowControl: 0
            lockQueue: readers 0, writers 0
            cacheUsed: 84.0%
           cacheDirty: 11.5%

+---------------+----------------+---------+----------+-------+-------+
| kind          | item           | waits/s | waitMs/s | avgMs | now   |
+---------------+----------------+---------+----------+-------+-------+
| lock          | Global         |       0 |        0 |       |       |
| lock          | Database       |       0 |        0 |       |       |
| lock          | Collection     |       0 |        0 |       |       |
| ticket        | read           |       0 |        0 |       | 0 / 5 |
| ticket        | write          |    36.4 |    246.2 |   6.8 | 1 / 5 |
| flowControl   | acquire        |         |        0 |       |       |
| writeConflict | writeConflicts |       0 |          |       |       |
| cache         | appEvict       |    28.5 |     52.3 |   1.8 |       |
| cache         | waitForCache   |         |    174.1 |       |       |
| disk          | appRead        |   275.6 |     92.8 |  0.34 |       |
| disk          | appWrite       |   100.4 |      6.7 |  0.07 |       |
+---------------+----------------+---------+----------+-------+-------+
11 rows in set
注意：waitMs/s 是这段时间里所有线程等的时间加起来 ÷ 秒数，1000 大约相当于一直有 1 个线程在等；waits/s 是这段时间里的等待次数
注意：avgMs = waitMs ÷ waits，是按这段时间的增量估算的，不是已经结束的等待的平均时长：锁的次数在开始等时记、时间边等边记，跨采样边界的等待让它偏大或偏小；票据的次数和时间都在排完队时记
注意：各行口径不同，同一个操作可能同时算在几行里（比如等锁时也在等票据），不能相加，也不说明谁是原因
注意：细看：锁 mt.locks()，票据和缓存 mt.engine()，flow control mt.flow()，写冲突 mt.conflicts()，正在执行的操作 mt.ps()
```

没有锁等待。写入每秒有 36 次排完队拿到写票据，排队合计 246 ms/s，平均每次 6.8 ms。应用线程每秒帮忙驱逐将近 30 个页面，等缓存合计 174 ms/s。读盘每秒 276 次，每次 0.34 ms。接下来用 `mt.engine()` 看缓存和票据，用 `mt.ps()` 看是哪些写入。

- **不相加、不归因**：各行口径不同，同一个操作可能同时算在几行里（等锁时也在等票据），所以不加总，也不判断谁是原因。
- **版本差别**：票据 7.0 起才有排队的次数和时间，之前只看得到现在用了几个；8.0 起在 `queues.execution`，`normalPriority` 和 `exempt` 两组加在一起。flow control 4.2 起才有，只在副本集上。4.4 起没等过的锁资源没有计数，`Global` / `Database` / `Collection` 这时显示 0。
- **次数和时间记的时机不同**（实测）：
  - 锁：次数在开始等时记，时间边等边记。一直在等的线程每秒都计入 `waitMs/s`，但不算新的 `waits/s`：3.6、8.0 上 fsyncLock 让写入排队时，`Global` 那一行是 `waits/s` 0、`waitMs/s` 约 1000 × 排队的线程数。所以采样前就在等的让 `avgMs` 偏大，快结束时才开始的让它偏小。
  - 票据排队（7.0 起）：次数和时间都在排完队时记。7.0、8.0 上排了 6 秒的写，排完时一次记上 6 秒。`avgMs` 是这段时间排完队的平均时长，排了很久的会整段算在排完的那一秒；还在排的看 `now` 里的 `queue`。
  - 缓存、磁盘、WiredTiger 内部的锁：每次通常只有微秒到毫秒，跨采样边界的影响很小。
- 只读 `serverStatus` 和 `$currentOp`，不读集合；只能连 mongod。

## mt.conflicts()：写冲突

几个操作同时改同一条文档时，WiredTiger 只让一个成功，其他的撞上写冲突（WriteConflict），在服务端自动重试。冲突多了，写入变慢、CPU 升高，重试到超时就失败。相当于 MySQL 那边看行锁等待（`Innodb_row_lock%`）。

```js
mt.conflicts()                               // 整台每秒的冲突数、执行中冲突过的操作、最近 10 分钟有冲突的操作（按集合、操作和写法）
mt.conflicts({quick: true})                  // 只看整台和执行中的，不读 profiler / 日志；冲突很多时先用它
mt.conflicts('shop.orders', {minutes: 30})   // 只看一个集合（或一个库），看最近 30 分钟
mt.conflicts({source: 'log'})                // 只看慢日志（默认有 profiler 记录就用 profiler）
```

分三段：

| 段 | 数据来源 | 说明 |
|---|---|---|
| 表头 | `serverStatus().metrics.operation.writeConflicts`，间隔 `interval` 秒采样两次 | `conflicts`（每秒写冲突次数）、`updated` / `deleted`（每秒更新、删除的文档数）、`conflicts/updated`（两者的比值，不是有冲突的请求占比：一个请求可以冲突多次）；有 `temporarilyUnavailableErrors` 等计数时一并列出 |
| 执行中、发生过写冲突的操作 | `$currentOp` 的 `writeConflicts`（4.2 起） | 只说明它执行到现在冲突过几次，不代表此刻正在冲突 |
| 最近有冲突的操作 | profiler 或慢日志，一次只用一个，不重复计数 | 按集合、操作（`update`、`delete`、`findAndModify` 等）和查询形状分组：`ops`（有冲突的条数）、`conflicts`（合计）、`maxPerOp`、`failed`（有冲突、最后也失败了的）、`errors`（失败原因）、`topIds`（冲突最多的 `_id`）、`app`；下面一行是冲突集中度 |

```
> mt.conflicts()
-- db.serverStatus().metrics.operation.writeConflicts，间隔 1 秒采样两次，带 /s 的是每秒的量; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}]); each db: system.profile.find().sort({$natural: -1}).limit(...)
                     conflicts/s: 673.6
                       updated/s: 559.2
                       deleted/s: 0
               conflicts/updated: 1.2
  temporarilyUnavailableErrors/s: 0
transactionTooLargeForCacheErrors/s: 0

── 执行中、发生过写冲突的操作 ──
+-------+------+--------+----------------+--------------------------------------+----------+----------------+-----------------+---------------+
| opid  | secs | op     | ns             | shape                                | _id      | writeConflicts | client          | app           |
+-------+------+--------+----------------+--------------------------------------+----------+----------------+-----------------+---------------+
| 16649 |    0 | update | shop.inventory | {_id: ?, stock: {$gt: ?}, $where: ?} | SKU-1001 |              1 | 127.0.0.1:48266 | stock-service |
| 16654 |    0 | update | shop.inventory | {_id: ?, stock: {$gt: ?}, $where: ?} | SKU-1001 |              1 | 127.0.0.1:48380 | stock-service |
+-------+------+--------+----------------+--------------------------------------+----------+----------------+-----------------+---------------+
2 rows in set

── 最近 10 分钟有写冲突的操作（按集合、操作和写法） ──
+----------------+--------+--------------------------------------+-----+-----------+----------+--------+--------------------------------+---------------+
| ns             | op     | shape                                | ops | conflicts | maxPerOp | failed | topIds                         | app           |
+----------------+--------+--------------------------------------+-----+-----------+----------+--------+--------------------------------+---------------+
| shop.inventory | update | {_id: ?, stock: {$gt: ?}, $where: ?} | 463 |      2691 |       22 |      0 | SKU-1001 (2659), SKU-2002 (32) | stock-service |
| shop.accounts  | update | {_id: ?, $where: ?}                  |  30 |        54 |        5 |      0 | A-7 (54)                       | billing       |
+----------------+--------+--------------------------------------+-----+-----------+----------+--------+--------------------------------+---------------+
2 rows in set
冲突集中在：集合 shop.inventory（98%），写法 update {_id: ?, stock: {$gt: ?}, $where: ?}（98%），_id SKU-1001 97%；只算记录下来的操作
注意：来源：profiler（shop (level 1, slowms 20)），倒着读了 551 条，其中 551 条在这段时间里，最早的是 2026-11-28 16:15:31.182
注意：conflicts/updated 只是两个速率的比值，不是有冲突的请求占比：一个请求可以冲突多次，冲突也可能来自删除和事务
注意：profiler level 1 和慢日志都只记录慢操作（还受 sampleRate、filter 影响）：冲突了但不慢的不在下面，只计入上面的整台冲突数
```

- **只读**：不打开 profiler，不改日志级别。要查的库没开 profiler、这段时间也没有记录时，用慢日志；`{source: 'profile' | 'log'}` 可以指定。
- **读 profiler 有上限**：各库 `system.profile` 按 `$natural` 倒着读最新的，不带条件、读够就停（它没有索引，带条件要读完整个集合），时间和 `writeConflicts` 在 shell 里过滤；全局最多 10000 条、每个库 2000 条（`maxEntries` / `maxEntriesPerDb`）。读到上限时写明，覆盖的时间可能比 `minutes` 短。慢日志就是 `getLog`，只有最近 1024 行。
- **只记录慢操作**：profiler level 1 和慢日志只记超过 `slowms` 的操作（还受 `sampleRate`、`filter` 影响），冲突了但不慢的只计入表头的整台冲突数。表下写明各库的 profiler 设置。
- **查询形状**把值换成 `?`，保留字段名和操作符，例如 `{_id: ?, stock: {$gt: ?}}`；不用 `queryHash`（3.6、4.0 没有，7.0 的 update 也没有）。`_id` 的等值（包括 `$eq`、`$and` 里的）算明确的目标，列在 `topIds`。
- **失败单独计**：`failed` 只算有冲突、最后也失败了的；超时等失败不一定是冲突造成的，看 `errors`。
- 上面的例子里 `shop.inventory` 占了 98% 的冲突，几乎都在 `SKU-1001` 一条文档上：多个请求在扣同一个库存，是典型的热点文档。常见的办法是把热点拆开（分桶、分多条计数）或在应用里排队。
- 只能连 mongod。

## mt.hot()：热点

哪些集合写得最多，这一刻有没有几个写操作挤在同一个文档、同一种写法上。相当于 MySQL 那边看热点行的锁等待（`performance_schema.data_lock_waits`）。

```js
mt.hot()                   // 各集合每秒写入多少（间隔 1 秒采样两次），这一刻同时在改同一个文档、用同一种写法的写操作
mt.hot('shop.orders')      // 只看某个库或集合
mt.hot({interval: 0})      // 写入次数用启动以来的累计值，不等
mt.hot('shop', {history: true})   // 再读最近 30 秒的 oplog，找被更新得最多的文档（见下面）
```

分三段：

| 段 | 数据来源 | 说明 |
|---|---|---|
| 各集合的写入 | `top`，间隔 `interval` 秒采样两次（同 `mt.top()`） | `inserts` / `updates` / `deletes`（按操作算，不是文档数），`writeMs`（拿着写锁的时间，操作结束时才记），写得多的在前 |
| 同时在改同一个文档的写操作 | `$currentOp` 里正在执行的 update、delete、findAndModify | 条件里明确给了 `_id` 的，按集合 + `_id` 分组，两个以上才列：`ops`、`shapes`（几种写法）、`maxSecs`、`waitingForLock`、`writeConflicts`（4.2 起）、`apps` |
| 同一种写法的并发写操作 | 同上 | 按集合 + 操作 + 条件的形状分组，两个以上才列；`distinctIds` 是其中明确给了几个不同的 `_id`（按别的字段改的是 0） |

下面这个实例上，有个没提交的事务（promo-job）改了 `SKU-1001` 和 `SKU-2002` 两条库存，stock-service 扣库存的 update 和 admin-tool 改价格的 findAndModify 都卡在后面不停地冲突：

```
> mt.hot()
-- db.adminCommand({top: 1})，间隔 1 秒采样两次，带 /s 的是每秒的量; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}])
── 各集合的写入（top） ──
+-------------+-----------+-----------+-----------+-----------+
| ns          | inserts/s | updates/s | deletes/s | writeMs/s |
+-------------+-----------+-----------+-----------+-----------+
| shop.orders |       278 |        92 |         6 |      60.3 |
+-------------+-----------+-----------+-----------+-----------+
1 row in set

── 这一刻同时在改同一个文档的写操作 ──
+----------------+----------+-----+--------+---------+----------------+----------------+---------------------------+
| ns             | _id      | ops | shapes | maxSecs | waitingForLock | writeConflicts | apps                      |
+----------------+----------+-----+--------+---------+----------------+----------------+---------------------------+
| shop.inventory | SKU-1001 |   4 |      2 |      14 |              0 |           2275 | admin-tool, stock-service |
+----------------+----------+-----+--------+---------+----------------+----------------+---------------------------+
1 row in set

── 这一刻同一种写法的并发写操作 ──
+----------------+--------+---------------------------+-----+-------------+---------+----------------+----------------+---------------+
| ns             | op     | shape                     | ops | distinctIds | maxSecs | waitingForLock | writeConflicts | apps          |
+----------------+--------+---------------------------+-----+-------------+---------+----------------+----------------+---------------+
| shop.inventory | update | {_id: ?, stock: {$gt: ?}} |   4 |           2 |      14 |              0 |           2598 | stock-service |
+----------------+--------+---------------------------+-----+-------------+---------+----------------+----------------+---------------+
1 row in set
```

`shop.orders` 写得最多，但没有挤在一起的写操作；卡住的都在 `shop.inventory`：4 个写操作同时在改 `SKU-1001`，执行了 14 秒、冲突了两千多次。事务本身是空闲的，不在执行中的操作里，用 `mt.txns()` 能看到它开了多久。

- **只读**：只执行 `top` 和 `$currentOp`，不读 profiler、oplog 和业务集合。
- **只看这一刻**：写入都很快时很难碰上，可以多跑几次；都没有时最后一行会提示。记录下来的写冲突用 `mt.conflicts()` 看。
- **怎么算同一个文档**：只有条件里明确给了 `_id` 的等值（`_id: v`、`_id: {$eq: v}`、`$and` 里的）才算；按别的字段改的只进“同一种写法”。写法不同、改的是同一个文档的归到一组（`shapes` 大于 1）。插入没有条件，不分组。命令太长被截断的写操作看不出改的是哪个文档，在最后写明有几个。
- **经 mongos**：没有 `top`，只看执行中的写入（各分片上的），分组时带上分片（不同分片上的同一个 `_id` 不算同一个文档）；各集合的写入要连各分片的主节点看。
- 两次采样之间连到了别的节点或者重启过时，写入次数改用第二次的累计值，开头写明；集合删掉重建过的不列出。

### 最近一段时间：`{history: true}`

执行中的写操作只是一个瞬间，写入都很快时很难碰上。加上 `{history: true}` 再读最近 30 秒的 oplog，按文档数一数谁被写得最多：

```js
mt.hot('shop', {history: true})                      // 最近 30 秒被更新得最多的文档
mt.hot({history: true, op: 'write', seconds: 60})    // 插入、更新、删除合在一起，看最近 60 秒
```

| 选项 | 说明 |
|---|---|
| `seconds` | 读最近几秒的 oplog，默认 30 |
| `op` | 统计哪种写入：`'update'`（默认，热点更新最容易和写冲突有关）、`'insert'`、`'delete'`、`'write'`（合计，多一列 `writes`：更新、插入、删除各几次） |
| `maxEntries` | 最多读几条 oplog，默认 50000，读到就停（3.6～4.2 上留下最新的这些条） |
| `maxEvents` | 最多统计几次文档写入（事务展开以后），默认 100000 |

表头是集中度：实际统计的时间段（`from` / `to` / `seconds`）、读了几条 oplog、符合条件的文档写入次数和每秒几次、写到了几个文档、写得最多的 1 / 5 / 10 个文档占多少、单个文档最多几次。下面每个文档一行：`count`、`share%`、`perSec`。

下面这个库存服务在 300 个 SKU 上扣库存，一半以上都落在 `SKU-1001` 一条文档上，每秒 380 多次：

```
> mt.hot('shop', {history: true, limit: 5})
-- db.adminCommand({top: 1})，间隔 1 秒采样两次，带 /s 的是每秒的量; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}]); local.oplog.rs.find({ts: {$gte: now - 30s}}).limit(50000)
── 各集合的写入（top） ──
+----------------+-----------+-----------+-----------+-----------+
| ns             | inserts/s | updates/s | deletes/s | writeMs/s |
+----------------+-----------+-----------+-----------+-----------+
| shop.inventory |         0 |       115 |         0 |      38.3 |
| shop.orders    |        41 |         0 |         0 |       6.7 |
+----------------+-----------+-----------+-----------+-----------+
2 rows in set

── 这一刻同时在改同一个文档的写操作 ──
没有两个以上的写操作在改同一个文档

── 这一刻同一种写法的并发写操作 ──
没有两个以上的写操作用同一种写法
注意：只看这一刻正在执行的写操作；写入都很快时很难碰上，下面看最近一段时间的 oplog

── 最近 30 秒 oplog 里被更新得最多的文档 ──
        from: 2026-11-28 15:30:06
          to: 2026-11-28 15:30:36
     seconds: 30
oplogEntries: 27931
      events: 20948
    events/s: 698.3
   documents: 300
       top1%: 54.8
       top5%: 65.6
      top10%: 66.4
   maxPerDoc: 11487

+----------------+----------+-------+--------+--------+
| ns             | _id      | count | share% | perSec |
+----------------+----------+-------+--------+--------+
| shop.inventory | SKU-1001 | 11487 |   54.8 |  382.9 |
| shop.inventory | SKU-1002 |  2143 |   10.2 |   71.4 |
| shop.inventory | SKU-1039 |    37 |    0.2 |   1.23 |
| shop.inventory | SKU-1214 |    37 |    0.2 |   1.23 |
| shop.inventory | SKU-1288 |    36 |    0.2 |    1.2 |
+----------------+----------+-------+--------+--------+
5 rows in set  (共 300 行，只显示前 5 行)
注意：读 oplog 在主节点上也有开销，可以连从节点跑（从节点上的 oplog 一样）
```

- **怎么读 oplog**：服务端只按时间读，不会扫整个 oplog，只取用得到的几个字段（时间、操作、集合、`_id`），文档内容不传回来。4.4 起从 `seconds` 秒前开始往后读；3.6～4.2 上从最新的往前读，读到 `seconds` 秒前就停（这几个版本上要跳到起点得带 `oplogReplay`，而带了它服务端不按投影返回，每条 oplog 原样传回来，见 [oplog 压测](bench-oplog.md)）。集合和操作在 shell 里过滤，读到 `maxEntries` 条就停：4.4 起留下的是最早的那些，3.6～4.2 上是最新的那些；不带集合条件，是因为目标集合只占一小部分时服务端还是要把整段时间读完。读到上限、超过 `maxTimeMS` 时，表下写明实际覆盖了多久。上面这次读了 2.8 万条，不到 1 秒。在主节点上也有开销，可以连从节点跑（oplog 一样）。
- **数的是文档级的写入**：一条 `updateMany` 改了几条文档，oplog 里就有几条；没改动的 update 不进 oplog；只有写成功了的，冲突重试、最后失败的看 `mt.conflicts()`。文档按 `_id` 算。
- **事务**：`applyOps` 展开，每一项算一次。4.2 起拆成多条的大事务照常算。跨分片事务（`prepare`）要在读到的范围里看到提交才算，回滚的不算，没看到提交的在表下写明有几次。
- **经 mongos** 看不了 oplog：连各分片的成员（最好是从节点）执行。

## mt.txns()：未提交的事务

相当于 MySQL 的 `INFORMATION_SCHEMA.INNODB_TRX`。事务从 MongoDB 4.0 起才有。

```js
mt.txns()                 // 开得最久的在前
mt.txns({secs: 10})       // 只看开了 10 秒以上的
mt.txns({sort: 'asc'})    // 最短的在前；也可以给排序文档如 {client: 1}
mt.txns({interval: 0})    // 表头用启动以来的累计值，不等
```

表头来自 `db.serverStatus().transactions`，间隔 1 秒采样两次：`open` / `active` / `inactive` 现在打开着的事务（其中正在执行语句的、两条语句之间空闲的），`prepared` 已经 prepare 的（4.2 起），`started` / `committed` / `aborted` 每秒开始、提交、中止多少，`aborted%` 是这段时间里中止的占比（aborted ÷ (committed + aborted)），不是同一批事务最后失败的比例。

下面的表执行的是 `$currentOp` 聚合（含空闲连接和会话），只取带 `transaction` 字段的；两条语句之间空闲的事务也在里面（`type: idleSession`）。

| 列 | 说明 |
|---|---|
| `lsid` / `txnNumber` | 会话 ID 和会话里的事务编号 |
| `state` | `active` 正在执行语句，`idle` 两条语句之间空闲 |
| `openSecs` | 事务已经开了多久 |
| `activeSecs` / `idleSecs` | 其中执行语句、空闲的时间 |
| `start` | 事务开始的时间 |
| `expiresIn` | 再过多少秒会被自动中止（`transactionLifetimeLimitSeconds`，默认 60 秒） |
| `opid` / `ns` | 正在执行时的操作 ID、库.集合 |
| `client` / `app` | 客户端、appName |

```
> mt.txns()
-- db.serverStatus().transactions，间隔 1 秒采样两次，带 /s 的是每秒的量; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}]) → transaction; getParameter: transactionLifetimeLimitSeconds, maxTransactionLockRequestTimeoutMillis
         open: 1
       active: 0
     inactive: 1
     prepared: 0
    started/s: 306.5
  committed/s: 276.6
    aborted/s: 30.8
     aborted%: 10
lifetimeLimit: 1m 0s
  lockTimeout: 5 ms

+--------------------------------------+-----------+-------+----------+------------+----------+-------------------------+-----------+------+-----------------+---------------+----+
| lsid                                 | txnNumber | state | openSecs | activeSecs | idleSecs | start                   | expiresIn | opid | client          | app           | ns |
+--------------------------------------+-----------+-------+----------+------------+----------+-------------------------+-----------+------+-----------------+---------------+----+
| 99ee5728-99e7-4eb0-a160-79133140133f |         1 | idle  |       20 |          0 |       20 | 2026-11-28 16:53:29.988 |        40 |      | 127.0.0.1:50318 | order-service |    |
+--------------------------------------+-----------+-------+----------+------------+----------+-------------------------+-----------+------+-----------------+---------------+----+
1 row in set
```

- 长时间不提交的事务会一直占着 WiredTiger 缓存里的旧版本数据，`idleSecs` 很大的通常是应用忘了 commit / abort。
- 想立刻结束一个事务：`db.adminCommand({killSessions: [{id: UUID('<lsid>')}]})`。
