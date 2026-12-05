# 复制和分片

**中文** | [English](../en/replication.md) · [← README](../../README.md)

示例输出来自一个 3 节点副本集（`db1` / `db2` / `db3`），`shop.orders` 里有 2 万条订单，都是真实跑出来的。每个命令的全部选项和输出列，在 shell 里用 `mt.help('名字')` 看；所有命令共同的约定、开销等级和压力保护见 [DBA 常用命令](commands.md)。

## mt.repl()：副本集状态

相当于 `SHOW SLAVE STATUS`。上面是各成员的状态（`rs.status()`），下面是连的这个节点的复制链路：从节点上看拉取、回放、中间的 buffer 各是多快，判断延迟卡在哪一段。`interval` ≥ 5 时再看各成员的延迟在变大还是变小。只能在副本集成员上执行。

```js
mt.repl()                  // 成员状态，加上这个节点的复制链路（从节点上间隔 1 秒采样两次）
mt.repl({interval: 10})    // 再看延迟的趋势：隔 10 秒再取一次 rs.status()（至少 5 秒）
mt.repl({interval: 0})     // 复制链路用启动以来的累计值，不等
```

| 列 | 说明 |
|---|---|
| `name` | 成员地址 |
| `state` | `PRIMARY`、`SECONDARY`、`ARBITER`、`RECOVERING`... |
| `health` | 1 正常，0 连不上 |
| `lagSecs` | 复制延迟（秒）：主节点的 optime 减去这个成员的；没有主节点时和 optime 最新的成员比 |
| `optime` | 这个成员最后应用的操作时间 |
| `syncSource` | 从哪个成员同步 |
| `pingMs` | 心跳往返时间 |
| `lastHeartbeat` | 最后一次收到心跳的时间 |
| `self` | `*` 是当前连接的成员 |
| `margin` | 余量：成员的位置比它的同步源 oplog 最早一条新多少。只能读这个节点自己的 oplog，所以只算同步源是这个节点的成员；括号里是按哪个位置算的：`written`（8.0 起已写进成员自己 oplog 的位置）或 `applied`（回放位置，保守） |
| `lagChange/s` / `trend` / `catchUpIn` | `interval` ≥ 5 时：每秒延迟变化多少；`CATCHING_UP` 在追、`STABLE` 持平（1 秒以内）、`FALLING_BEHIND` 越落越多、`UNKNOWN` 这次判断不了；追上还要多久（估算） |
| `targetDelay` / `excessLag` / `marginChange/s` | 延迟成员配置的延迟和超出的部分（趋势按它算）；两次采样间余量的变化，只是观察到的，不预测多久用完 |

复制链路（连的这个节点）：

| 字段 | 说明 |
|---|---|
| `majorityLagSecs` | 主节点上：最新的写入比多数派提交点新多少秒，也就是 `w: 'majority'` 的写入要等多久 |
| `oplogWindow` / `maxLagSecs` / `margin` | 这个节点的 oplog 能覆盖多久、成员里最大的延迟；`margin` 是从这个节点同步的成员里最小的余量，括号里写是谁、算了几个、几个的同步源在别的节点 |
| `fetchedOps` / `fetched` / `getMores` / `getMoreAvgMs` | 从节点：每秒从同步源拉了多少条、多少字节、几次 getMore，平均每次多久（getMore 会等新数据，空闲时也会长） |
| `appliedOps` / `applyBatches` / `applyBatchAvgMs` | 从节点：每秒回放了多少条、几批，平均每批多久 |
| `buffer` / `bufferGrowth/s` | 从节点：拉下来还没回放的有几条、多大、上限多少（8.0 起分成 `writeBuffer`、`applyBuffer` 两段），每秒增加几条 |

下面是 MongoDB 7.0 上一个三成员的副本集：主节点一直在写，`db3` 被 `fsyncLock` 了。连在 `db3` 上看：它落后了 35 秒，拉取照常（每秒约 150 条），回放是 0，buffer 每秒多约 150 条，所以瓶颈在 `db3` 自己的回放，不在网络。`db3` 不是谁的同步源，所以这里没有余量。（这个副本集刚建，oplog 窗口只有十几秒。）

```
> mt.repl()
-- rs.status(); local.oplog.rs first / last; db.serverStatus().metrics.repl; rs.conf()（有成员的余量不到窗口一半时读，看延迟设置），间隔 1 秒采样两次，带 /s 的是每秒的量
 set: rs0
date: 2026-11-29 17:43:52.941
+-----------+-----------+--------+---------+---------------------+------------+--------+-------------------------+------+
| name      | state     | health | lagSecs | optime              | syncSource | pingMs | lastHeartbeat           | self |
+-----------+-----------+--------+---------+---------------------+------------+--------+-------------------------+------+
| db1:27017 | PRIMARY   |      1 |       0 | 2026-11-29 17:43:52 |            |      0 | 2026-11-29 17:43:52.815 |      |
| db2:27017 | SECONDARY |      1 |       0 | 2026-11-29 17:43:52 | db1:27017  |      0 | 2026-11-29 17:43:52.815 |      |
| db3:27017 | SECONDARY |      1 |      35 | 2026-11-29 17:43:17 | db1:27017  |        |                         | *    |
+-----------+-----------+--------+---------+---------------------+------------+--------+-------------------------+------+
3 rows in set

── 复制链路（连的这个节点） ──
         state: SECONDARY
   oplogWindow: 17s
    maxLagSecs: 35
  fetchedOps/s: 146.9
     fetched/s: 119.9 KB
    getMores/s: 158.7
  getMoreAvgMs: 5.72
  appliedOps/s: 0
applyBatches/s: 0
        buffer: 6291 ops, 5.0 MB / 256.0 MB (2.0%)
bufferGrowth/s: 146.9
注意：回放跟不上拉取：buffer 每秒多 146.9 条。瓶颈可能在这个节点的回放（锁如 fsyncLock、磁盘、索引多、大事务），不太像是网络
注意：这些成员的同步源不是这个节点，余量要到同步源上执行 mt.repl() 看：db2:27017 ← db1:27017
```

在主节点上加 `interval: 10`：`db3` 的延迟每秒涨 1 秒（`FALLING_BEHIND`），余量只剩 17 秒；`db2` 持平。两个从节点都从 `db1` 同步，所以都能算余量：

```
> mt.repl({interval: 10})
-- rs.status(); local.oplog.rs first / last; db.serverStatus().metrics.repl; rs.conf()，间隔 10 秒采样两次，带 /s 的是每秒的量
 set: rs0
date: 2026-11-29 17:44:13.098
+-----------+-----------+---------+------------+------+------------------+-------------+----------------+----------------+
| name      | state     | lagSecs | syncSource | self | margin           | lagChange/s | trend          | marginChange/s |
+-----------+-----------+---------+------------+------+------------------+-------------+----------------+----------------+
| db1:27017 | PRIMARY   |       0 |            | *    |                  |             |                |                |
| db2:27017 | SECONDARY |       1 | db1:27017  |      | 1m 12s (applied) |           0 | STABLE         |              1 |
| db3:27017 | SECONDARY |      56 | db1:27017  |      | 17s (applied)    |           1 | FALLING_BEHIND |              0 |
+-----------+-----------+---------+------------+------+------------------+-------------+----------------+----------------+
3 rows in set

── 复制链路（连的这个节点） ──
          state: PRIMARY
majorityLagSecs: 0
    oplogWindow: 1m 3s
     maxLagSecs: 56
         margin: 17s（db3:27017；算了 2 个从这个节点同步的成员，0 个的同步源在别的节点）
注意：延迟只精确到秒：lagChange/s 按这 10 秒算，变化在 1 秒以内算 STABLE；延迟成员按 excessLag（延迟 − targetDelay）算
注意：这是主节点：拉取、回放、buffer 在从节点上，连从节点执行 mt.repl() 看
```

- 从节点上按拉取、回放、buffer 推断延迟卡在哪一段，各给一行提示，瓶颈在哪儿都写成“可能”：buffer 在涨（回放跟不上拉取，瓶颈可能在这个节点的回放：锁、磁盘、索引多、大事务）；buffer 里有东西却一条也没回放、也不涨（这个节点可能卡住了，比如 `fsyncLock`；实测 8.0 上这时拉取也会停）；落后 10 秒以上 buffer 却是空的（拉取跟不上，瓶颈可能在网络或同步源的负载）；没有同步源；buffer 用了 80% 以上（满了会暂停拉取）。
- 延迟趋势：`optimeDate` 只精确到秒，所以 `interval` 至少 5 秒才算（建议 10），变化在 1 秒以内算 `STABLE`。远端成员的位置来自心跳，两次之间心跳没更新、状态或同步源变了、重启了、换主或 term 变了、位置倒退了，写 `UNKNOWN`。延迟成员按 `excessLag`（延迟 − 配置的延迟）算，追到配置的延迟就算追上。`catchUpIn` 假设主节点的写入量不变；主节点这段时间没写入时另有提示。采样时没指定 `cols` / `exclude` 就不列 `health`、`optime`、`pingMs`、`lastHeartbeat`，免得表格太宽。
- 余量按实际同步源算：同步源在别的节点的成员不算，提示到同步源上看。不预测多久会掉出窗口：窗口的起点移动多快取决于写入量，延迟变大不等于余量变小（上面 `db2` 的延迟没变，余量还在涨）。余量不到窗口一半的成员逐个看：
  - 非延迟成员落后 1 分钟以上时提示：继续落后可能掉出窗口，那样就要重新初始同步。余量按 `applied`（回放位置）算时写明是保守估算。
  - 延迟成员本来就落后设定的时间，两件事分开看：设定的延迟占了窗口的一半以上时，提示这是 oplog 大小和延迟设置的容量问题（加大 oplog 或调小延迟），不是复制异常；超出设定的部分（`excessLag`）有 1 分钟以上时，才按复制没跟上提示。不凭余量小就说延迟占了窗口的大部分。
  - `rs.status()` 里没有延迟设置（4.0、8.0.4 实测），要读 `rs.conf()`：采样时本来就读；不采样时只在有成员的余量不到窗口一半时才读。读不到时照非延迟成员提示，并写明不知道它是不是延迟成员。
- 要不要重新初始同步不靠推算：成员是 `RECOVERING`、心跳消息里报 too stale 时，原样引用。
- 回放的条数用 `apply.batchSize`：各版本都和拉取的条数对得上（实测 8.0 的 `apply.ops` 是它的两倍）。
- 主节点上没有拉取和回放，只给多数派提交点和 oplog 余量，并提示连从节点看。

## mt.rsconf()：副本集配置

把 `rs.conf()` 排成表，加上各成员现在的状态（`rs.status()`）和默认读写关注（4.4 起），相当于 MySQL 的 `SHOW SLAVE HOSTS` 加上复制相关的配置。表头还算出选举、majority 写入、数据副本各还能容忍几个成员挂掉；给了模拟选项时，再列出某个成员或机房不可用、或者移除某些成员以后会怎样。

```js
mt.rsconf()                                            // 成员配置、选举设置、容忍度
mt.rsconf({failures: 1})                               // 每个成员单独挂掉会怎样
mt.rsconf({unavailable: ['db2:27017', 'db3:27017']})   // 这几个同时不可用（宕机、断网、维护）
mt.rsconf({remove: 'db4:27017'})                       // 移出配置以后会怎样（只在内存里算）
mt.rsconf({domain: 'dc'})                              // 按 tags.dc 分组，每个机房整体不可用
mt.rsconf({cols: 'host,priority,votes'})               // 成员表只看某几列
```

| 字段 | 说明 |
|---|---|
| 表头 | set、version、term（4.4 起）、chainingAllowed、选举和心跳的超时、`majorityJournalDefault`（即 `writeConcernMajorityJournalDefault`）、自定义的写关注模式、默认读写关注（4.4 起，括号里是来源：`implicit` 隐含的默认值，`global` 用 setDefaultRWConcern 设过） |
| `electionMajority` | 选主要几票 / 有投票权的成员数 |
| `writeMajority` | `w: 'majority'` 的写入要几个确认 / 有投票权的数据节点数（不算仲裁节点）。要几个 = 投票多数和有投票权的数据节点数里小的那个，和服务端 `rs.status()` 的 `writeMajorityCount` 一样 |
| `electable` | 配置上可当选（priority > 0）的成员，和现在合格的候选人（在线、PRIMARY / SECONDARY）；现在和配置一样时写“同配置”；成员多或地址很长（如 IPv6）时只写个数 |
| `tolerance` | 再坏几个成员还行：配置（假设都正常）和现在各一份。选举还能挂几个，括号里分开写按票数（能投票的够不够多数）、按候选人（还有没有能当选的）各能挂几个，取小的；majority 写入、数据副本各还能挂几个。现在就不满足时写 UNAVAILABLE 和原因 |
| `id` / `host` | 成员编号、地址 |
| `state` | 现在的状态（来自 `rs.status()`） |
| `priority` / `votes` | 选举优先级、有没有投票权 |
| `arbiter` / `hidden` / `delay` / `buildIndexes` / `tags` | 仲裁节点、隐藏、延迟复制多久、不建索引、标签；只在有成员用到时才显示这一列 |

下面是 3 个数据节点加 1 个仲裁节点的副本集，`db3` 是隐藏、延迟 1 小时的备份节点，但还有投票权。`tolerance` 说 majority 写入一个也不能挂，最后三行提示了这几处配置问题：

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
              electable: 配置：2（db1:27017、db2:27017）；现在：同配置
              tolerance: 配置：选举还能挂 1 个（按票数 1、按候选人 1），majority 写入还能挂 0 个，数据副本还能挂 1 个；现在：同配置
+----+-----------+-----------+----------+-------+---------+--------+-------+--------------+
| id | host      | state     | priority | votes | arbiter | hidden | delay | tags         |
+----+-----------+-----------+----------+-------+---------+--------+-------+--------------+
|  0 | db1:27017 | PRIMARY   |        2 |     1 |         |        |       |              |
|  1 | db2:27017 | SECONDARY |        1 |     1 |         |        |       |              |
|  2 | db3:27017 | SECONDARY |        0 |     1 |         | true   | 1h 0m | {dc: backup} |
|  3 | arb:27017 | ARBITER   |        0 |     1 | true    |        |       |              |
+----+-----------+-----------+----------+-------+---------+--------+-------+--------------+
4 rows in set
注意：有投票权的成员是偶数个（4 个）：能容忍挂掉的个数和少一个成员时一样，建议改成奇数个
注意：有仲裁节点，有投票权的数据节点只有 3 个，w: 'majority' 的写入要 3 个确认：任何一个数据节点挂掉或者跟不上，majority 写入就等不到确认，多数派提交点也停住、缓存压力变大；能把仲裁节点换成数据节点最好
注意：延迟成员有投票权（db3:27017）：w: 'majority' 的写入要 3 个有投票权的数据节点确认，不延迟的只有 2 个，所以每次都要等延迟成员，至少多等 1h 0m；建议设成 votes: 0
```

`failures: 1` 列出每个成员单独挂掉的结果，严重的在前。`db1`、`db2` 任何一个挂了，majority 写入就要 3 个确认、只剩 2 个能确认（UNAVAILABLE）；平时每次写入都要等延迟 1 小时的 `db3`（DELAYED）：

```
> mt.rsconf({failures: 1})
...
── 每个成员单独不可用（failures: 1） ──
+--------------------------+---------------+----------------------+----------------------------------+--------------+-----------+
| scenario                 | quorum        | electable            | majorityWrite                    | copies       | tolerance |
+--------------------------+---------------+----------------------+----------------------------------+--------------+-----------+
| 现在                     | OK（4，要 3） | db1:27017、db2:27017 | DELAYED（要等 db3:27017，1h 0m） | 2（+延迟 1） | 1 / 0 / 1 |
| db1:27017 不可用         | OK（3，要 3） | db2:27017            | UNAVAILABLE（确认 2 / 3）        | 1（+延迟 1） | 0 / — / 0 |
| db2:27017 不可用         | OK（3，要 3） | db1:27017            | UNAVAILABLE（确认 2 / 3）        | 1（+延迟 1） | 0 / — / 0 |
| db3:27017（延迟） 不可用 | OK（3，要 3） | db1:27017、db2:27017 | UNAVAILABLE（确认 2 / 3）        | 2            | 0 / — / 1 |
| arb:27017（仲裁） 不可用 | OK（3，要 3） | db1:27017、db2:27017 | DELAYED（要等 db3:27017，1h 0m） | 2（+延迟 1） | 0 / 0 / 1 |
+--------------------------+---------------+----------------------+----------------------------------+--------------+-----------+
5 rows in set
注意：有投票权的成员是偶数个（4 个）：能容忍挂掉的个数和少一个成员时一样，建议改成奇数个
注意：有仲裁节点，有投票权的数据节点只有 3 个，w: 'majority' 的写入要 3 个确认：任何一个数据节点挂掉或者跟不上，majority 写入就等不到确认，多数派提交点也停住、缓存压力变大；能把仲裁节点换成数据节点最好
注意：延迟成员有投票权（db3:27017）：w: 'majority' 的写入要 3 个有投票权的数据节点确认，不延迟的只有 2 个，所以每次都要等延迟成员，至少多等 1h 0m；建议设成 votes: 0
注意：tolerance 是这个场景下还能再坏几个：选举 / majority 写入 / 数据副本，— 是已经 UNAVAILABLE；a～b 是有成员拿不准时的范围
注意：OK 是按配置和票数算的，假设剩下的成员彼此连通：不保证真的选得出主、写得进去
```

| 场景表的列 | 说明 |
|---|---|
| `scenario` | 第一行是现在，其余是各个场景，按 UNAVAILABLE → UNKNOWN → DELAYED → OK 排 |
| `quorum` | 能投票的成员数，要几票 |
| `electable` | 合格的候选人，超过 3 个只写个数 |
| `majorityWrite` | OK；DELAYED：能完成，但要等延迟成员（至少等补足多数派所需的那几个里第 K 小的 delay）；UNAVAILABLE：没有主节点，或者能确认的不够；UNKNOWN：取决于拿不准的成员 |
| `copies` | 在线、PRIMARY / SECONDARY、不延迟的数据副本（votes 0、hidden 的也算），括号里是延迟成员；副本数不代表 RPO |
| `tolerance` | 这个场景下选举 / majority 写入 / 数据副本还能再坏几个；`—` 是已经 UNAVAILABLE，`a～b` 是有成员拿不准时的范围 |

- 故障模拟不多发请求，全在客户端算，不执行 reconfig、stepDown。只是静态模拟：假设剩下的成员彼此连通，不看 oplog 新旧、catchUp 和网络分区。“不能”是确定的，“能”只是必要条件。四个选项一次只用一个。
- 成员的四种能力分开算：能投票、合格的候选人、能确认 majority 写入、在线的非延迟数据副本。按实测（3.6～8.0）：
  - RECOVERING 能投票；维护模式的 RECOVERING 还在复制、能确认写入，数据太旧的不复制，只看状态分不出来，所以能不能确认写入算不明。ROLLBACK 同样处理。
  - STARTUP2 能投票、不能确认写入。5.0 起新加的成员初始同步完成前不投票，`rs.conf()` 里看不出来，按 `rs.status()` 的投票成员数（`votingMembersCount`）认出来；已有成员重新做初始同步时照样投票。投票成员数和配置差几个、正好有几个有投票权的 STARTUP2 时，它们就是新加的；对不上（比如新加的和重新同步的混在一起）就分不出来，现在的选举和 majority 写入写 UNKNOWN。
  - `votingMembersCount` 4.4 起才有：3.6～4.2 没有这个字段，也没有新加成员不投票这回事，按配置算。4.4 起却没有这个字段，或者不知道服务端版本（这时才读 `db.version()`）时，认不出新加的成员，同样写 UNKNOWN。
- 先确认 `rs.conf()` 和 `rs.status()` 是同一版配置：`rs.status()` 里自己那一项的 `configVersion` 和 `rs.conf()` 的 `version` 不一样（两次读取之间 reconfig 了）或找不到时，现在的选举、majority 写入和场景模拟都写 UNKNOWN，最后提示稍后再看，不拿两边的计数对照。
- 拿不准的成员（不在 `rs.status()` 里、配置版本不同、状态认不出）按能、不能各算一遍，一样就照写，不一样写 UNKNOWN 或范围；`rs.status()` 取不到时场景按配置算。
- `remove` 只改内存里的配置副本，再检查结果配置：一个成员不剩、没有投票成员、只剩仲裁、没有 priority > 0、写关注模式用到的标签一个成员都没有了（MongoDB 会拒绝），写 INVALID；标签的值不够（配置能改，但用这个模式的写入会失败）、4.4 起一次移除多个投票成员（要分几次 reconfig）、移除主节点（先 stepDown）、5.0 起会改变隐含的默认写关注（要先 setDefaultRWConcern），写在提示里。
- `domain` 没有默认值（各处用的标签名不一样：dc、region、zone、rack）。没有这个标签的成员各自单独算一个故障域，并提示结果可能偏乐观；所有成员都没有时报错，列出配置里的标签键。
- 这些情况会在最后提示，按 `electionMajority` / `writeMajority` 算：
  - 有投票权的成员是偶数个：能容忍挂掉的个数和少一个成员时一样。
  - 有仲裁节点、有投票权的数据节点不超过投票多数（比如 PSA、上面 3 个数据节点加 1 个仲裁节点）：一个数据节点也不能挂。
  - 延迟成员有投票权：不延迟的数据节点不够 `writeMajority` 要的个数，每次 majority 写入都要等延迟成员（上面就是这样，至少多等 1 小时）；够的话写明不延迟的挂掉几个后才要等。
- 复制延迟看 `mt.repl()`。延迟的字段 5.0 起叫 `secondaryDelaySecs`，之前叫 `slaveDelay`，这里都显示成 `delay`。
- 只适用于副本集；单机、mongos 上只打印一行说明。在从节点上跑时，现在的状态是这个成员眼里的（表头有 `seenFrom`）。

## mt.elections()：选举和换主

谁什么时候当的主、为什么选举、当选后多久能写，以及这个成员启动以来按原因分的选举次数；相当于 MySQL 那边 MHA / orchestrator 的切换记录。

```js
mt.elections()                                // 现在的主节点、最近一次选举、这个成员的投票、启动以来的选举次数
mt.elections({history: true})                 // 再加上最近 24 小时的换主（oplog 里成功当选的记录）
mt.elections({history: true, hours: 168})     // 看最近 7 天；hours: 0 是整个 oplog
```

| 部分 | 说明 |
|---|---|
| 表头 | `term`（当前任期：每轮正式选举加 1，失败的也算，预选不算；不等于换主次数）、`primary`、`electedAt` / `primaryFor`（主节点什么时候当选、当了多久）、`voters`（有投票权的成员数、选主要几票）、`electionTimeout`、`uptime`（下面的次数从这时算起） |
| 最近一次选举 | 只在主节点上有：`reason`（原因和解释）、`priorPrimary`（前任）、`votesNeeded`、`catchUpOps`（当选后追了多少条 oplog）、`writableAfter` / `majorityWritableAfter`（当选后多久能写、多久能 `w: 'majority'` 写） |
| 这个成员最近一次投票 | 给谁投、投没投赞成、没投的原因 |
| 启动以来自己发起的选举 | 按原因分：`electionTimeout` 一段时间看不到主节点，`priorityTakeover` 优先级高的成员抢主，`catchUpTakeover` 新主节点追数据时被抢，`stepUpCmd` 退位时交接或手动，`freezeTimeout`；下面是当选后追数据的结果，和当主节点时被更高的 term 赶下来的次数 |
| 换主 | `{history: true}` 才有，默认最近 24 小时（`hours` 改）：oplog 里成功当选时写的那条记录（`{op: 'n', o: {msg: 'new primary'}}`），`term`、`primary`（哪个成员）、`source`（凭什么这么填）、`untilNext`（到下一条换主记录过了多久） |

下面是一个 3 成员的副本集，`db1` 优先级是 2。`db1` 卡住了一段时间（`docker pause`），`db3` 当选；`db1` 恢复后追上数据，又凭优先级把主抢了回来：

```
> mt.elections({history: true})
-- rs.status(); rs.conf(); db.serverStatus().electionMetrics; getLog global; local.oplog.rs.find({ts: {$gte: Timestamp(1795534836, 0)}, op: 'n', 'o.msg': 'new primary'})
            set: rs
          state: PRIMARY
           term: 3
        primary: db1:27017
      electedAt: 2026-11-25 15:39:27
     primaryFor: 1m 9s
         voters: 3 个有投票权，选主要 2 票
electionTimeout: 10s
         uptime: 4m 6s

── 最近一次选举（这个主节点当选）──
              elected: 2026-11-25 15:39:27.748
                 term: 3
               reason: priorityTakeover — 优先级比主节点高，追上数据后抢主
         priorPrimary: db3:27017
          votesNeeded: 2
             priority: 2
           catchUpOps: 0
        writableAfter: 19 ms
majorityWritableAfter: 29 ms

── 这个成员启动以来自己发起的选举 ──
+------------------+--------+------------+------------------------------------------------------------+
| cause            | called | successful | meaning                                                    |
+------------------+--------+------------+------------------------------------------------------------+
| electionTimeout  |      1 |          1 | 看不到主节点（挂了、卡住、网络断了，或者刚建好、整个重启） |
| priorityTakeover |      1 |          1 | 优先级比主节点高，抢主                                     |
| catchUpTakeover  |      0 |          0 | 新主节点追数据时它的数据更新，抢主                         |
| stepUpCmd        |      0 |          0 | 收到 replSetStepUp：旧主节点退位时交接，或手动             |
| freezeTimeout    |      0 |          0 | rs.freeze() 到期后参选                                     |
+------------------+--------+------------+------------------------------------------------------------+
5 rows in set
             catchUps: 2 次（已经是最新 2，追上 0，跳过 0，超时 0，失败 0）
stepDownsByHigherTerm: 1

── 最近 24 小时的换主（oplog 里成功当选的记录，新的在前）──
+-------------------------+------+-----------+--------------+---------------+
| time                    | term | primary   | source       | untilNext     |
+-------------------------+------+-----------+--------------+---------------+
| 2026-11-25 15:39:27.767 |    3 | db1:27017 | status       | 1m 8s（至今） |
| 2026-11-25 15:39:13.525 |    2 | db3:27017 | priorPrimary | 14s           |
| 2026-11-25 15:36:44.373 |    1 |           |              | 2m 29s        |
+-------------------------+------+-----------+--------------+---------------+
3 rows in set
注意：这个成员因为一段时间看不到主节点发起过 1 次选举并当选：副本集刚建好、整个副本集重启时也算在这里，除此之外就是主节点挂过、卡住过或网络断过，看当时的日志
注意：优先级高的成员追上后又抢了 1 次主：一次故障会换两次主；不需要固定主节点时把优先级设成一样
注意：这个成员当主节点时看到更高的 term、退位 1 次：别的成员在它当主时发起了选举，可能是网络分区，或者它卡住了
```

- 数据来自 `replSetGetStatus`、`replSetGetConfig`、`serverStatus().electionMetrics` 和 `getLog`。最近一次选举、投票、按原因分的次数 4.0 后期版本起才有；3.6 只有表头和换主历史。
- 按原因分的次数只算这个成员自己发起的，重启后清零。`electionTimeout` 里也包括副本集刚建好、整个副本集重启时的那次（上面 `db1` 的 1 次就是建好时那次），所以要对照换主记录和当时的日志看。
- 换主记录默认不查。查的时候只扫最近 `hours` 小时（默认 24）的 oplog：`find` 带 `ts` 下限、从旧往新扫，服务端直接跳到起点（4.4 起自动这样做，3.6～4.2 带 `oplogReplay`），实测 20 万条的 oplog 只看最近 2 万条时也只扫这 2 万条。扫多少条随这段时间的写入量增长，写入多的主节点上缩小 `hours`。`hours: 0` 扫整个 oplog（没有能用的索引）。到从节点上看（oplog 一样）不占主节点，但同样要读那个从节点的磁盘、占它的缓存，它可能因此落后一些。都带 `maxTimeMS`（默认 10 秒），超时什么都不列出；要看的范围比 oplog 窗口长时提示 oplog 从什么时候开始。
- 这里只有成功当选的那一条：没选上的选举、预选、退位后没人当选、配置变更都不在 oplog 里（这个成员没选上的次数看 `called` / `successful`），被回滚掉的那一条也没有，所以叫“换主”而不是“选举历史”。`term` 是当前任期，每轮正式选举加 1（失败的也算，预选不算），不能拿它当换主次数。
- oplog 里只有 term 和时间、没有是哪个成员：现在的主节点、主节点记得的前任能直接填上，其余按 term 对上内存里的日志（只有最近 1024 行；4.4 之前投票的成员不记投票请求），对不上时空着，上面 term 1 就是这样。
- `source` 写明每一任是凭什么填的，推断和直接证据分开：`status` 现在的主节点；`priorPrimary` 主节点记得的前任（`electionCandidateMetrics`）；`log` 当选的成员自己日志里的 “Election succeeded”；`vote` 这个成员投了赞成票的候选人，这是推断，成员多时同一个 term 可能是别的候选人拿到多数当选。投票请求里的成员下标按当时的配置算，跟现在的配置版本不一样（增删过成员）时不用，免得对到别的成员。
- `untilNext` 是到下一条换主记录过了多久，不叫“当了多久”：中间可能有一段没有主节点（退位后没人当选）。最新一条只有确认现在还是它当主（同一个 term）时才写“至今”，否则注明之后没有换主记录、它现在不是主节点。
- 这些情况会在最后提示：最近一次是联系不上主节点才选举的；当选后 10 秒以上才能 `w: 'majority'` 写；因为看不到主节点、优先级抢主、追数据时被抢而选举过；当选后追数据没完成（旧主节点上没同步出去的写入可能被回滚，有没有真的回滚要看那个成员日志里的 rollback）；当主节点时被更高的 term 赶下来；24 小时内换了 3 次以上主（不算副本集建好后的第一次）；连的不是主节点（最近一次选举的详情只在主节点上有）。
- 只适用于副本集；单机、mongos 上只打印一行说明。仲裁节点没有 oplog，看不到换主记录。配置里的选举超时、优先级看 `mt.rsconf()`。

## mt.concern()：读写关注的各层

读写关注可以在好几层设置：服务端的默认值、副本集配置、连接串、每个操作自己。`mt.concern()` 把这几层从上到下列出来，再加上启动以来各级别实际用了多少次，看应用到底用的是什么。类似 MySQL 里看半同步复制的设置和事务隔离级别。

```js
mt.concern()
```

| 部分 | 说明 |
|---|---|
| 表头 | `defaultWriteConcern` / `defaultReadConcern`：服务端默认的读写关注，括号里是来源：`global`（用 `setDefaultRWConcern` 设过）、`implicit`（没设过，用隐含默认值，5.0 起）、`getLastErrorDefaults`（4.4 之前副本集配置里的默认写关注）、内置默认。还有设置时间、自定义的写关注模式、`writeConcernMajorityJournalDefault` |
| 当前连接 | 这个 shell 的写关注、读关注、读偏好；mongosh 认连接串里的 `w`、`readConcernLevel`、`readPreference` |
| 写关注的使用次数 | 启动以来每种写操作用了 `majority`、`w: 数字`、标签各多少次，没指定的有多少；5.0 起还分没指定的用了全局默认（`default`）还是隐含默认（`implicit`） |
| 读关注的使用次数 | 启动以来各级别读关注的次数；5.0 起分事务外 / 事务内 |
| 正在执行的操作 | 自己指定了读写关注的操作；没有时不显示 |

下面是 MongoDB 7.0、带一个仲裁节点的副本集（`db1` 启动时打开了写关注计数）。订单服务的连接串里写了 `w=majority`；老的报表服务什么都没设，用的是隐含的 `w: 1`；埋点批处理用 `w: 0`；对账任务在事务里用 `snapshot` 读：

```
> mt.concern()
-- db.adminCommand({getDefaultRWConcern: 1}); rs.conf(); db.getMongo() write / read concern, read preference; serverStatus().opWriteConcernCounters / readConcernCounters; currentOp
   defaultWriteConcern: {w: 1} (implicit)
    defaultReadConcern: {level: local} (implicit)
majorityJournalDefault: true

── 当前连接（这个 shell） ──
  writeConcern: 没设，用服务端的默认值
   readConcern: 没设，用服务端的默认值
readPreference: primary

── 写关注的使用次数（启动以来） ──
+--------+----------+-----+-------+------------------+
| op     | majority | w:0 | unset | unsetUsed        |
+--------+----------+-----+-------+------------------+
| insert |      120 |  80 |   307 | implicit w:1 307 |
| update |       40 |   0 |     0 |                  |
| delete |        0 |   0 |     1 | implicit w:1 1   |
+--------+----------+-----+-------+------------------+
3 rows in set

── 读关注的使用次数（启动以来） ──
+-------------+-------+-----------+----------+----------+--------------+-------+--------------------+
| scope       | local | available | majority | snapshot | linearizable | unset | unsetUsed          |
+-------------+-------+-----------+----------+----------+--------------+-------+--------------------+
| outside txn |     9 |         0 |       81 |        0 |            0 |   164 | implicit local 164 |
| in txn      |     0 |           |        0 |        5 |              |     0 |                    |
+-------------+-------+-----------+----------+----------+--------------+-------+--------------------+
2 rows in set
注意：有 1 个仲裁节点，隐含的默认写关注是 w: 1：主节点挂掉时，已经确认的写入可能回滚；可以用 setDefaultRWConcern 显式设置（设成 majority 后，一个数据节点挂掉时写入会等不到确认）
注意：有 80 次写入是 w: 0：不等任何确认，写失败了应用也不知道
```

- 写关注的计数 4.4 起才有，而且要在启动时加 `--setParameter reportOpWriteConcernCountersInServerStatus=true`，不能运行时改；没打开时这一部分打印一行说明。
- 5.0 起没设过默认写关注时用隐含默认值：有仲裁节点、而且有投票权的数据节点不超过投票多数（投票成员数除以 2 向下取整再加 1）时是 `w: 1`，比如 PSA、PSSA；否则是 `w: majority`，比如 PSSSA、没有仲裁节点的副本集。这里显示的是服务端（`getDefaultRWConcern`）返回的结果，不自己推算。是 `w: 1` 时，已经确认的写入在主节点挂掉时可能回滚，最后会提示。
- 老的 mongo shell 不认连接串里的读写关注选项，要用 `db.getMongo().setWriteConcern()` 等设置。
- 这些情况会在最后提示：隐含默认写关注是 `w: 1`（有仲裁节点）；有 `w: 0` 的写入；`writeConcernMajorityJournalDefault` 是 false。

## mt.flow()：flow control

从节点跟不上时，主节点会主动给写入限流（flow control，4.2 起），让多数派提交点不至于越落越远。写入突然变慢、但主节点自己 CPU、磁盘都不忙时，先看是不是它在限流。类似 MySQL Group Replication 的 flow control。

```js
mt.flow()                // 间隔 1 秒采样两次，等待时间按每秒算
mt.flow({interval: 0})   // 只取一次，只有启动以来的累计值
```

| 字段 | 说明 |
|---|---|
| `state` | 这个节点现在的状态；flow control 只在主节点上起作用 |
| `enabled` / `isLagged` | 是否开着、现在（第二次采样那一刻）是否在限流 |
| `targetLag` / `threshold` | 目标落后时间（`flowControlTargetLagSeconds`，默认 10 秒），以及开始限流的落后时间（乘以 `flowControlThresholdLagPercentage`，默认一半） |
| `majorityLag` | 多数派提交点落后主节点多少 |
| `rateLimit` | 限流时每秒发多少张写入票据；不限流时不显示 |
| `waitMs/s` / `waitTotal` | 两次采样之间，写入每秒在等票据上花了多少毫秒（几个写入的加起来，可以超过 1000，不是每次写入等了多久）；启动以来一共等了多久 |
| `laggedCount` / `laggedTime` | 启动以来进入过几次限流；结束了的几次一共限流了多久 |
| `waitingOps` | 现在正在等票据的操作数 |
| 成员表 | 各成员落后主节点几秒（`lagSecs`），以及有没有投票权：多数派提交点由有投票权的成员决定 |
| 被拖住的操作 | 正在等或等过票据的操作：`waits` 等了几次、`waitMs` 一共等了多久；没有时不显示 |

下面是 MongoDB 7.0 的两成员副本集：`db2` 被 `fsyncLock` 锁住、停止应用 oplog，`db1` 上有两个程序一直在写。多数派提交点落后超过 5 秒后开始限流，两个写入每秒加起来等了将近 2 秒：

```
> mt.flow()
-- db.serverStatus().flowControl; getParameter flowControl*; rs.status(); currentOp → waitingForFlowControl, flowControlStats，间隔 1 秒采样两次，带 /s 的是每秒的量
      state: PRIMARY
    enabled: true
   isLagged: true
  targetLag: 10s
  threshold: 5s
majorityLag: 35.1s
  rateLimit: 132/s
   waitMs/s: 1919
  waitTotal: 47s
laggedCount: 1
 laggedTime: 0s
 waitingOps: 0

── 各成员落后主节点 ──
+-----------+-----------+-------+---------+------+
| name      | state     | votes | lagSecs | self |
+-----------+-----------+-------+---------+------+
| db1:27017 | PRIMARY   |     1 |       0 | *    |
| db2:27017 | SECONDARY |     1 |      35 |      |
+-----------+-----------+-------+---------+------+
2 rows in set

── 被 flow control 拖住的操作 ──
+-------+------+--------+-------------+-----------------+---------+-------+--------+
| opid  | secs | op     | ns          | client          | waiting | waits | waitMs |
+-------+------+--------+-------------+-----------------+---------+-------+--------+
| 92567 |    0 | update | shop.stock  | 127.0.0.1:48040 |         |     1 |    969 |
| 92566 |    0 | insert | shop.orders | 127.0.0.1:48008 |         |     1 |    969 |
+-------+------+--------+-------------+-----------------+---------+-------+--------+
2 rows in set
注意：正在限流：多数派提交点落后 35.1s，超过了 5s；主节点每秒只发 132 张写入票据。落后的有投票权的成员：db2:27017 (35s)。采样期间写入每秒一共等了 1919 ms 票据（几个写入的加起来）
```

- 服务端没有“一共等了几次”的计数，等待次数是每个操作自己的（`currentOp` 的 `flowControlStats`）。慢日志和 profiler 里每条操作也有 `flowControl` 的统计。
- 限流的常见原因：有投票权的从节点所在机器慢（磁盘、CPU）、网络慢、从节点上有长时间的操作或 `fsyncLock`。
- `isLagged` 是第二次采样那一刻的状态，`waitMs/s` 是两次采样之间的，两个分开看：在限流时写入不一定在等（比如这段时间没有写入），不在限流时也可能刚等过（采样中途限流结束了）。
- 这些情况会在最后提示：不是主节点；flow control 关着；正在限流（列出落后超过 `threshold` 的有投票权的成员，以及采样期间写入有没有等票据）；采样期间写入等过票据、但第二次采样时已经不在限流；启动以来限流过。
- 只适用于副本集；单机、mongos 上只打印一行说明。

## mt.initialSync()：初始同步的进度

新成员加入、或者成员数据删了重新同步时，要先把数据整个复制一遍（初始同步），这期间状态是 STARTUP2。STARTUP2 很久不结束、磁盘一直在涨时，用它看同步到哪了。类似 MySQL CLONE 插件的进度（`performance_schema.clone_status`）。

```js
mt.initialSync()                 // 连到正在同步的成员上执行
mt.initialSync({interval: 10})   // 再采样 10 秒：磁盘、缓冲、复制、回放的速度，磁盘还能撑多久，有没有进展
mt.initialSync({all: true})      // 列出所有集合，不只是正在复制的
```

要连到正在同步的那个成员上（`mongosh "mongodb://主机:端口/?directConnection=true"`）。在其他成员上执行时，只列出谁在初始同步。

| 字段 | 说明 |
|---|---|
| `phase` | 现在在哪一步：准备中、复制数据（正在复制的集合）、应用复制期间的 oplog、这一轮已经完成正在收尾、已完成，或者同步源连不上 |
| `syncSource` | 从哪个成员复制 |
| `copied` / `remaining` | 已复制 / 总数据量，以及剩余时间的估算（4.2 起） |
| `databases` / `collections` | 已复制完的库和集合 / 总数 |
| `oplogStart` / `oplogEnd` / `appliedOps` | 复制期间要补的 oplog 从哪到哪，已经应用了多少条 |
| `oplogBuffer` | `local.temp_oplog_buffer` 里还没应用的 oplog：复制期间同步源上的写入先存在这里；大小是逻辑大小，括号里是磁盘上的 |
| `disk` | 这个节点自己在初始同步时：`local` 所在文件系统的已用 / 总量（`dbStats` 的 `fsUsedSize` / `fsTotalSize`；STARTUP2 上只有 `local` 能执行 `dbStats`） |
| `diskGrowth/s` / `bufferGrowth/s` / `copied/s` / `appliedOps/s` | `interval` 时：文件系统、oplog 缓冲每秒涨多少，每秒复制多少（4.4 起是字节，之前是文档数 `copiedDocs/s`），每秒应用多少条 oplog |
| `diskRunway` / `progress` | 按这段时间的增长，磁盘还能撑多久（估算）；`progress` 是 `progressing`、`NO_PROGRESS_OBSERVED`（这段时间没看到进展）或 `PHASE_CHANGED`（换了阶段，不判断） |
| `failedAttempts` | 这次初始同步已经失败的次数 / 最多允许的次数 |
| `unreachable` | 连不上同步源的时间（4.4 起） |
| `sinceStartup` | 这个节点启动以来完成了几次初始同步、失败了几次尝试、几次整体失败 |
| 各库 / 正在复制的集合 | 状态、集合数、文档数、数据量（4.2 起）、百分比、用了几秒 |
| 之前的尝试 | 每次尝试用了几秒、结果（失败的原因）、同步源 |

下面是 MongoDB 7.0 上新成员 `db4` 初始同步，复制到 `shop.c2` 时（用 failpoint 停在这一步），带 `interval: 10`。主节点一直有写入，它们先攒在 oplog 缓冲里（每秒约 150 KB）；这 10 秒复制量没动，所以是 `NO_PROGRESS_OBSERVED`：

```
> mt.initialSync({interval: 10})
-- db.adminCommand({replSetGetStatus: 1, initialSync: 1}).initialSyncStatus; serverStatus().metrics.repl.initialSync; local.temp_oplog_buffer; local dbStats，间隔 10 秒采样两次，带 /s 的是每秒的量
         state: STARTUP2
         phase: 复制数据：shop.c2
    syncSource: db3:27017
        method: logical
       started: 2026-11-29 17:44:44.558
       elapsed: 15s
        copied: 24.4 MB / 86.5 MB (28.2%)
     remaining: ~37s
     databases: 3 / 4
   collections: 13 / 17
    oplogStart: 2026-11-29 17:44:44
    appliedOps: 0
   oplogBuffer: 2529 ops, 2.1 MB（磁盘上 168.0 KB）
failedAttempts: 0 / 10
  sinceStartup: completed 0, failedAttempts 0, failures 0
          disk: 已用 35.0 GB / 82.1 GB（42.6%），local 所在的文件系统
  diskGrowth/s: 0 B
bufferGrowth/s: 147.0 KB
      copied/s: 0 B
  appliedOps/s: 0
      progress: NO_PROGRESS_OBSERVED

── 各库 ──
+--------+---------+-------------+-------------------+------+
| db     | status  | collections | size              | secs |
+--------+---------+-------------+-------------------+------+
| admin  | done    | 2 / 2       |     229 B / 229 B |    0 |
| app    | done    | 1 / 1       |   8.4 MB / 8.4 MB |    0 |
| config | done    | 10 / 10     |     332 B / 332 B |    0 |
| shop   | copying | 0 / 4       | 16.0 MB / 19.5 MB |   14 |
+--------+---------+-------------+-------------------+------+
4 rows in set

── 正在复制的集合 ──
+---------+---------+---------------+-------------------+-------+---------+------+
| ns      | status  | docs          | size              | pct   | indexes | secs |
+---------+---------+---------------+-------------------+-------+---------+------+
| shop.c2 | copying | 16384 / 20000 | 16.0 MB / 19.5 MB | 81.9% |       1 |   14 |
+---------+---------+---------------+-------------------+-------+---------+------+
1 row in set
注意：NO_PROGRESS_OBSERVED：这 10 秒里没看到进展（复制阶段复制量没变，或者回放阶段缓冲里有数据却一条也没回放）。只说明观察的这段时间，不等于卡死；拉长 interval 再看，同时看同步源和这台机器的负载
注意：diskGrowth 是整个文件系统的增长，同一个文件系统上别的写入（日志、别的进程）也算在里面
```

- STARTUP2 很久不结束：先看 `phase` 和正在复制的集合；`failedAttempts` 在涨说明在反复失败重来，原因在“之前的尝试”里。
- 磁盘一直涨：除了复制的数据本身，复制期间同步源上的写入都先存在 `local.temp_oplog_buffer`，等数据复制完才应用；写入多、复制慢时它会越来越大，超过 1 GB 会提示。
- 磁盘会不会撑不到同步完成：用 `interval: 10`。按这段时间的增长不到 1 小时就会用完时提示（工具阈值，所有版本）；服务端给了预计完成时间（4.4 起）而磁盘会比它先用完时也提示；两者都是估算。已经用了 90% 以上另外提示。`disk` 是 `local` 所在的文件系统，`directoryPerDB`、`directoryForIndexes` 等配置可能让数据在别的文件系统上（这时另有提示）；`diskGrowth` 包括同一文件系统上别的写入。
- `NO_PROGRESS_OBSERVED` 只说明观察的这段时间：复制阶段复制量没变，或者回放阶段缓冲里有数据却一条也没回放；不等于卡死。采样期间换了阶段写 `PHASE_CHANGED`，不判断；重试了、不再同步、文件系统大小变了，相应的速度不算。
- 3.6 同步完后 `initialSyncStatus` 还保留着，显示为“已完成”；4.2 起完成后就没有了，只剩 `sinceStartup` 的计数。
- 这些情况会在最后提示：已经失败过（列出最近一次的原因）；同步源现在连不上；oplog 缓冲超过 1 GB；其他成员正在初始同步。

## mt.oplog()：oplog 窗口

相当于 `SHOW BINARY LOGS`，和 `rs.printReplicationInfo()` 看的是同一件事：oplog 能覆盖多长时间。后面再列出影响 oplog 截断的状态和参数。只能在副本集成员上执行。

| 字段 | 说明 |
|---|---|
| `maxLogical` | oplog 上限（按逻辑大小算，即 `--oplogSize`） |
| `usedLogical` | 已经用了多少（逻辑大小） |
| `disk` | oplog 在磁盘上占的空间（压缩后） |
| `firstEvent` / `lastEvent` | oplog 里最早、最晚一条的时间 |
| `fill` | 已用占上限的比例 |
| `window` | 两者之差。oplog 写满以后，这就是能覆盖的时间：从节点最后同步到的位置一旦不在同步源的 oplog 里（停机或落后超过这个时间），就要全量重新同步。没写满时窗口只是最早一条到现在，还会变长 |
| `estWindow` | 没写满、运行满 1 小时时，按这段时间的平均写入量估算写满后能覆盖多久；写入量变了就不准，只能作参考 |
| `now` | 当前时间 |

```
> mt.oplog()
-- rs.printReplicationInfo(); rs.status(); db.serverStatus(); getCmdLineOpts; getParameter: '*'; local dbStats
 maxLogical: 50.0 MB
usedLogical: 1.3 KB
       fill: 0.0%
       disk: 32.0 KB
 firstEvent: 2026-12-05 09:37:08
  lastEvent: 2026-12-05 09:37:20
     window: 12s (0.00 h)
        now: 2026-12-05 09:37:29.081
oplog 还没写满（用了 0.0%）：窗口是从最早一条到现在，还会变长；不到 1 小时，估不出写满后能覆盖多久

── oplog 截断 ──
        commitPoint: 2026-12-05 09:37:20（落后最新一条 0s）
   stableCheckpoint: 2026-12-05 09:37:20（落后最新一条 0s）
majorityReadConcern: 开
        truncations: 0 次，共 0 ms（启动以来，已运行 29s）
                 fs: 已用 46.5 GB / 85.5 GB（54.3%）；oplog 在磁盘上 32.0 KB（占 0.0%）
startup.oplogSizeMB: 50
```

示例是刚建好的副本集（`--oplogSize 50`），所以窗口只有十几秒，`mt.check()` 里这一项是 INFO 而不是 CRIT。生产环境 oplog 写满以后，窗口一般要有几十个小时以上。

### oplog 截断

oplog 写满以后应该从最旧的开始删，`fill` 停在 100% 左右。它一直超出上限、窗口越来越长时，要看是什么挡住了截断。这一段总是列出，每样单独读，读不到（没有权限、命令失败）只在那一行写原因：

| 字段 | 说明 |
|---|---|
| `commitPoint` | majority 提交点（`rs.status()` 的 `optimes.lastCommittedOpTime`）和它落后最新一条多久 |
| `stableCheckpoint` | 稳定 checkpoint（4.0 是 `lastStableCheckpointTimestamp`，4.2 起是 `lastStableRecoveryTimestamp`；3.6 没有）和它落后最新一条多久 |
| `majorityReadConcern` | majority 读关注开没开（`serverStatus().storageEngine.supportsCommittedReads`） |
| `minRetentionHours` | 4.4 起设了 `oplogMinRetentionHours` 才有：当前值，`replSetResizeOplog` 改的也算 |
| `truncations` | 启动以来截断了几次、共花多久（`serverStatus().oplogTruncation`）。官方 3.6～8.0 都有这一段，没有时写明 |
| `fs` | `local` 所在文件系统的已用 / 总量（`local` 的 `dbStats`），oplog 占了磁盘的多少 |
| `startup.oplogSizeMB` | 启动时配的大小（`getCmdLineOpts`）；没设时写默认值怎么算；和现在的上限不同时说明用 `replSetResizeOplog` 改过 |
| `params.*` | 官方的截断参数里改过默认值的（`minOplogTruncationPoints` 等，4.2 起） |
| `otherParams.*` | 名字带 oplog、不在官方 3.6～8.0 参数名单里的参数，原样列出。多半是定制版本加的，可能改变 oplog 的上限规则；官方版本上没有这一项 |

`fill` 超过 110% 时，提示说是什么挡住了截断，按顺序：

1. **提交点**：落后最新一条超过窗口的一半（至少 10 秒）。官方 4.0 起 oplog 不删提交点之后的条目，被挡住时留下的差不多就是那一点之后的条目。常见原因是能投票、存数据的成员凑不够 majority，比如 PSA 里从节点挂了；看 `mt.repl()` 的 `majorityLagSecs` 和 `mt.rsconf()`。
2. **稳定 checkpoint**：同上。提交点是新的而 checkpoint 落后，看 mongod 日志里和 checkpoint 有关的报错。
3. **最短保留时间**（4.4 起）：设了 `oplogMinRetentionHours`，窗口没超出它。
4. **都不成立**：写明官方版本里的原因都不成立。`otherParams` 不为空时说明这些参数可能改了上限规则，`fill` 按 `maxSize` 算不一定是真正的上限；`serverStatus` 没有 `oplogTruncation` 时说明截断的逻辑可能改过；两者都没有时，提醒截断要等再写满一个截断点（上限的 1/100～1/10）才触发，大量写入以后没有新写入时会暂时超出，一直这样就看 mongod 日志。

WiredTiger 按截断点整段删，正常也会略超上限，所以门槛是 110%。没超出上限、但 4.0 起提交点或稳定 checkpoint 落后 1 小时以上时，也提示 oplog 会超出上限。3.6 截断时不看提交点，不做这两种判断。

提交点卡住时（三成员 PSA，停掉从节点后写入 95 MB，4.0）：

```
> mt.oplog()
-- rs.printReplicationInfo(); rs.status(); db.serverStatus(); getCmdLineOpts; getParameter: '*'; local dbStats
 maxLogical: 50.0 MB
usedLogical: 95.0 MB
       fill: 190.0%
       disk: 5.6 MB
 firstEvent: 2026-12-05 09:37:08
  lastEvent: 2026-12-05 09:37:59
     window: 51s (0.01 h)
        now: 2026-12-05 09:38:03.929

── oplog 截断 ──
        commitPoint: 2026-12-05 09:37:20（落后最新一条 39s）
   stableCheckpoint: 2026-12-05 09:37:20（落后最新一条 39s）
majorityReadConcern: 开
        truncations: 0 次，共 0 ms（启动以来，已运行 1m 3s）
                 fs: 已用 46.5 GB / 85.5 GB（54.3%）；oplog 在磁盘上 5.6 MB（占 0.0%）
startup.oplogSizeMB: 50
注意：oplog 是配置上限的 1.9 倍；提交点落后最新一条 39s：4.0 起 oplog 不删提交点之后的条目；看 mt.repl() 的 majorityLagSecs，mt.rsconf() 看能投票、存数据的成员够不够 majority
```

## mt.shards()：分片集群

相当于 `sh.status()`，排成两张表：各分片的情况，以及各分片集合的块分布。要连 mongos。

```js
mt.shards()          // 均衡器、各分片、所有分片的集合
mt.shards('shop')    // 只看一个库的分片集合，也可以传 db 对象
```

传库名时只读这个库的集合的块（走 `config.chunks` 上的索引），分片表的块数也只算这个库的。不传时要读全部块，块很多的集群上建议传库名。

| 字段 | 说明 |
|---|---|
| 表头 | `balancer`（均衡器的模式：`full` 开着，`off` 关着）、`inRound`（这一刻是不是在一轮均衡里）、`activeWindow`（设了均衡时间窗才有）、`chunkSizeMB`（设过才有）、分片数、分片集合数 |
| `skew.size` / `docs` / `chunks` | 各分片的数据量、文档数（6.0.3 起）、块数的 max/min 和 max/avg，括号里是参与统计的分片数（排空中的不算）；拿不准时写 `UNKNOWN`，全是 0 时写 `—` |
| 分片：`shard` / `host` | 分片名、副本集地址 |
| `draining` | `true`：removeShard 之后正在排空 |
| `zones` | 分片所在的区域 |
| `chunks` / `size` | 这个分片上的块数；数据量（6.0.3 起，来自 `$shardedDataDistribution`） |
| `primaryFor` | 哪些库的主分片是它（没分片的集合都放在主分片上） |
| 分片的集合：`ns` / `key` / `unique` / `noBalance` | 集合、分片键、是否唯一、是否关了自动均衡（`sh.disableBalancing`） |
| `chunks` / `distribution` | 总块数；每个分片上几块（6.0.3 起括号里是数据量） |
| `sizeSkew` / `chunkSkew` | 这个集合在各分片上的 max/avg：6.0.3 起按数据量，之前按块数 |
| `jumbo` / `orphans` | jumbo 块的个数；孤儿文档数（6.0.3 起，迁移后还没删掉的） |

下面是 MongoDB 7.0、3 个分片的集群：均衡器关着，`sh3` 在排空，`shop.orders` 刚把两块迁到 `sh2`，`sh1` 上还留着 2000 条等着清理的孤儿文档，`shop.events` 关了自动均衡：

```
> mt.shards()
-- listShards, balancerStatus, config.settings / databases / collections / chunks, $shardedDataDistribution
          balancer: off
           inRound: false
            shards: 3
shardedCollections: 2
         skew.size: max/min 1，max/avg 1（2 / 3 个分片）
         skew.docs: max/min 1，max/avg 1（2 / 3 个分片）
       skew.chunks: max/min 1.5，max/avg 1.2（2 / 3 个分片）

── 分片 ──
+-------+------------------+----------+-------+--------+----------+------------+
| shard | host             | draining | zones | chunks | size     | primaryFor |
+-------+------------------+----------+-------+--------+----------+------------+
| sh1   | sh1/db-sh1:27017 |          |       |      4 | 134.8 KB | shop       |
| sh2   | sh2/db-sh2:27017 |          | EU    |      6 | 134.8 KB | crm        |
| sh3   | sh3/db-sh3:27017 | true     |       |      0 | 0 B      |            |
+-------+------------------+----------+-------+--------+----------+------------+
3 rows in set

── 分片的集合 ──
+-------------+-----------------+-----------+--------+------------------------------------+----------+---------+
| ns          | key             | noBalance | chunks | distribution                       | sizeSkew | orphans |
+-------------+-----------------+-----------+--------+------------------------------------+----------+---------+
| shop.orders | {customerId: 1} |           |      4 | sh1 2 (134.8 KB), sh2 2 (134.8 KB) |        1 | 2000    |
| shop.events | {_id: hashed}   | true      |      6 | sh1 2 (29 B), sh2 4 (58 B)         |     1.33 |         |
+-------------+-----------------+-----------+--------+------------------------------------+----------+---------+
2 rows in set
注意：均衡器关着：块不会自动迁移，各分片的数据可能越来越不均匀；sh.startBalancer() 打开
注意：sh3 正在排空（removeShard 之后）：块迁走之前不能删掉；均衡器关着时不会迁
注意：skew 只算没在排空的分片（2 / 3 个）：排空中的分片正在把数据迁走，算进去会把最小值拉低
注意：skew 是数据分布：只算分片集合、不含孤儿文档，没考虑 zone 的放置要求；size 是未压缩的逻辑数据量（ownedSizeBytes），不是磁盘占用。它不代表读写负载倾斜，也不代表均衡器有故障，这里不判断是否异常；集合表里的 sizeSkew / chunkSkew 是这个集合的 max/avg。6.0.3 起均衡器按数据量均衡，块数不均是正常的
```

- 这些情况会在最后提示：均衡器关着；有分片正在排空；有 jumbo 块。
- 6.0.3 起均衡器按各分片的数据量平衡，不再按块数，所以块数不均匀不一定有问题，看 `size` 和 `skew.size`。
- `skew` 只说数据怎么分布：只算分片集合、不含孤儿文档，`size` 是未压缩的逻辑数据量（`ownedSizeBytes`），不是磁盘占用；没考虑 zone 的放置要求，也不代表读写负载倾斜或均衡器有故障，这里不判断是否异常。分片不在 `$shardedDataDistribution` 的结果里、`config.chunks` 里它也没有这个集合的块时算 0，其余拿不准的写 `UNKNOWN`。
- 块和集合的对应：5.0 起按 uuid，之前按 ns，两种都能处理。
- 只能连 mongos；连的是 mongod 时只打印一行说明。

## mt.balancer()：均衡器和块迁移

`sh.status()` 只告诉你“最近 24 小时成功迁了几次、失败几次”；`mt.balancer()` 把每次迁移列出来：哪个集合、从哪个分片到哪个分片、哪个范围、复制了多少文档、花了多久、成没成功。要连 mongos。

```js
mt.balancer()                      // 最近 24 小时的迁移，新的在前，最多 20 条
mt.balancer('shop.orders')         // 只看一个集合；传库名看这个库的所有集合
mt.balancer({hours: 168, n: 0})    // 最近 7 天的全部迁移
```

`config.changelog` 和 `config.actionlog` 只有 `_id` 索引，按时间查要扫整个集合。这里按写入顺序从新往旧读，读到这段时间之前的一条就停、关掉游标（多往前看 60 秒，因为各进程用自己的时钟写 `time`），服务端只多扫一批。最多读 2 万条，超过时截掉的是最早的，表下注明。

| 字段 | 说明 |
|---|---|
| 表头 | `balancer`（均衡器的模式：`full` 开着，`off` 关着）、`inRound`（这一刻是不是在一轮均衡里）、`activeWindow`（设了均衡时间窗才有）、`rounds`（这段时间的均衡轮次和迁了几块，`config.actionlog` 里有记录才显示）、`migrations`（迁移次数，成功几次、失败几次）、`migrationRecords`（`config.migrations` 里的记录数）、`noBalance`（关了自动均衡的集合数） |
| 不参与自动均衡的集合 | `config.collections` 里 `noBalance: true` 的集合和分片键（没有就不显示） |
| 正在迁移 | `config.migrations` 里正在进行的迁移（没有就不显示） |
| `time` | 迁移结束的时间 |
| `from` / `to` | 源分片、目标分片 |
| `range` | 块的范围（分片键只有一个字段时只写值） |
| `docs` / `size` | 复制了多少文档、多少字节；失败的迁移没有 |
| `ms` | 从开始到结束花了多少毫秒 |
| `result` | `success`；`aborted`（没成功）；有错误信息时附在后面 |

下面是 MongoDB 7.0：`shop.orders` 的两块刚迁到 `sh2`，又手动往正在排空的 `sh3` 迁一块，被中止了；`shop.events` 关了自动均衡：

```
> mt.balancer()
-- balancerStatus; config.settings / migrations / collections {noBalance: true}; config.actionlog / changelog (newest first)
        balancer: off
         inRound: false
      migrations: 3 (success 2, failed 1)
migrationRecords: 0
       noBalance: 1

── 不参与自动均衡的集合（noBalance）──
+-------------+---------------+
| ns          | key           |
+-------------+---------------+
| shop.events | {_id: hashed} |
+-------------+---------------+
1 row in set

── 最近 24 小时的迁移 ──
+-------------------------+-------------+------+-----+--------------+------+---------+-----+---------+
| time                    | ns          | from | to  | range        | docs | size    | ms  | result  |
+-------------------------+-------------+------+-----+--------------+------+---------+-----+---------+
| 2026-11-30 01:55:32.152 | shop.orders | sh1  | sh3 | 100 → 200    |      |         | 227 | aborted |
| 2026-11-30 01:55:18.909 | shop.orders | sh1  | sh2 | 300 → MaxKey | 1000 | 68.2 KB | 200 | success |
| 2026-11-30 01:55:18.694 | shop.orders | sh1  | sh2 | 200 → 300    | 1000 | 68.2 KB | 312 | success |
+-------------------------+-------------+------+-----+--------------+------+---------+-----+---------+
3 rows in set
注意：均衡器关着：块不会自动迁移，各分片的数据可能越来越不均匀；sh.startBalancer() 打开
注意：noBalance 的集合均衡器不会自动搬它们的块（sh.disableBalancing），手动 moveChunk 等迁移仍然可以做；数据不均时先确认是不是故意关的，sh.enableBalancing() 恢复
注意：1 次迁移没有成功：原因在源分片（from）主节点的日志里，搜 moveChunk
```

- 读的是 `config.changelog`（`moveChunk.start` / `commit` / `from` / `error`）、`config.actionlog`、`config.migrations` 和 `balancerStatus`。
- 手动的 `moveChunk` / `moveRange` 也会记在里面，不只是均衡器做的迁移。
- `config.changelog` 是 200 MB 的固定集合，迁移很多时更早的记录会被覆盖。
- 这些情况会在最后提示：均衡器关着；均衡器关着但还有迁移记录；有关了自动均衡的集合；有迁移没成功（原因在源分片主节点的日志里）；均衡轮次出错。
- `balancer`、`inRound`、`migrationRecords` 是三件事，分开写：开着不一定在一轮均衡里，在一轮里也不一定有迁移。`noBalance` 只是均衡器不自动搬这个集合的块，手动 `moveChunk` 等迁移照样能做。
