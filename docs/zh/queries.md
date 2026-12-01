# 慢查询和执行计划

**中文** | [English](../en/queries.md) · [← README](../../README.md)

示例输出来自一个 3 节点副本集（`db1` / `db2` / `db3`），`shop.orders` 里有 2 万条订单，都是真实跑出来的。每个命令的全部选项和输出列，在 shell 里用 `mt.help('名字')` 看；所有命令共同的约定、开销等级和压力保护见 [DBA 常用命令](commands.md)。

## mt.slow()：慢查询

相当于 MySQL 的慢查询日志，读的是 profiler 写进 `system.profile` 集合的记录。

```js
mt.slow()                           // 当前库
mt.slow('shop')                     // 指定库，也可以传 db 对象：mt.slow(db.getSiblingDB('shop'))
mt.slow({ms: 500, ns: 'orders'})    // 只看超过 500 毫秒的、orders 集合的
mt.slow('shop', {sort: 'ms'})       // 最慢的在前
```

| 选项 | 说明 |
|---|---|
| `ms` | 只看耗时不少于这么多毫秒的，变成 `{millis: {$gte: ms}}` |
| `ns` | 集合名（`'orders'`）或完整的 `'库.集合'` |
| `sort` | `'desc'`（默认，`{$natural: -1}` 最新的在前）、`'asc'`（`{$natural: 1}` 最早的在前）、`'ms'`（`{millis: -1, ts: -1}` 最慢的在前，要把 `system.profile` 整个读一遍再排），或排序文档如 `{docsExamined: -1}` |
| `count` | `true` 时再算出符合条件的总数（对 `system.profile` 做一次 `count`）；平时只多取一条，看还有没有更多 |

表头显示 profiler 的设置：

- profiler 按库开关：`level` 0 关闭，1 只记超过 `slowms` 毫秒的操作，2 全记；`sampleRate` 是抽样比例。
- 默认是关的。没开时 `mt.slow()` 会提示用 `db.setProfilingLevel(1, {slowms: 100})` 打开，要在每个库里分别执行。
- 表头的 `level`、`slowms` 来自 `profile` 命令。4.4 之前库上有占着写锁的操作或没提交的事务时不查（会让写入排队，见 [mt.profile()](#mtprofileprofiler-设置)），表下写明，慢查询照常列出。

| 列 | 说明 |
|---|---|
| `#` | 行号，`mt.explainLog(n)` / `mt.logQuery(n)` 用它 |
| `ts` | 操作结束的时间 |
| `ms` | 耗时（毫秒），即 `millis` |
| `op` | `query`、`update`、`insert`、`remove`、`command`... |
| `ns` | 库.集合 |
| `error` | 操作失败时的错误，如 `MaxTimeMSExpired: operation exceeded time limit`（3.6 只有错误码：`code 50: ...`）。失败的操作服务端不记扫描数、修改数，这样的行只有耗时、等待和错误 |
| `app` | 客户端的 appName，看是哪个程序发的 |
| `plan` | 执行计划摘要，如 `COLLSCAN`、`IXSCAN { status: 1 }` |
| `keysExamined` / `docsExamined` | 扫描了多少索引键、多少文档 |
| `nreturned` | 返回了多少条（读） |
| `nMatched` / `nModified` / `nUpserted` | 更新匹配、修改、插入了多少条（`nUpserted` 7.0 起） |
| `ninserted` / `ndeleted` | 插入、删除了多少条 |
| `keysInserted` / `keysDeleted` | 改了多少索引键：索引越多、改到的索引字段越多，写入越慢 |
| `hasSortStage` / `usedDisk` | 在内存里排序（没有能直接按顺序读的索引）；排序或聚合用了磁盘 |
| `numYield` | 让出锁的次数 |
| `writeConflicts` | 写冲突的次数：几个操作同时改同一条文档时会互相重试 |
| `lockWaitMs` / `flowWaitMs` | 等锁、等 flow control 的时间（毫秒） |
| `cacheWaitMs` | 等 WiredTiger 缓存（驱逐）的时间（毫秒） |
| `diskRead` / `diskReadMs` | 从磁盘读了多少数据、花了多久 |
| `cpuMs` / `planningMs` | 用的 CPU 时间（7.0 起，Linux）；选执行计划的时间（7.0 起，1 毫秒以上才显示） |
| `reslen` | 返回给客户端的大小 |
| `queryHash` | 查询形状的哈希，和 `mt.planCache()`、日志里的对得上（8.0 起是 `planCacheShapeHash`） |
| `client` / `user` | 客户端 IP、用户；没开认证时没有 `user` |
| `command` | 命令内容，去掉了驱动加的字段 |

每行只列这条操作有的字段：读没有 `nMatched`，写没有 `nreturned`；`numYield`、`writeConflicts` 和几种等待是 0 时不列。慢在哪往往就看这几项：`lockWaitMs` 大是在等锁，`cacheWaitMs` 大是缓存压力，`diskReadMs` 大是读盘，`writeConflicts` 多是热点文档。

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
只列了前 2 条，还有更多：{limit: 0} 全部列出，{count: true} 算出总数
```

```
> mt.slow('crm')
-- db.getSiblingDB('crm').system.profile.find({}).sort({$natural: -1})
        db: crm
     level: 0
    slowms: 20
sampleRate: 1
Empty set
没有开 profiler（level 0），可用 db.setProfilingLevel(1, {slowms: 100}) 打开
```

怎么查的：

- 先执行 `profile: -1` 拿到表头的设置（和 `db.getProfilingStatus()` 一样），然后 `find(条件).sort(sort).limit(limit + 1)`：多取一条，看还有没有更多。所以默认拿到的是最近的 50 条，`{sort: 'ms'}` 拿到的是最慢的 50 条；`{count: true}` 时才再用 `count` 数出总数（`system.profile` 调大了时 `count` 也要读一遍）。
- 默认按写入顺序倒着读（`$natural: -1`），读够就停。`system.profile` 上没有 `ts` 的索引，按 `ts` 排序要把它整个读一遍再排：实测 3000 条记录取 10 条，按 `ts` 排读了 3000 条，按 `$natural` 读了 10 条。`system.profile` 被调大到几百 MB 时差别很明显。`'ms'` 或别的排序文档只能整个读一遍再排。
- 总会排除读 `system.profile` 本身的操作和 `profile` 命令，否则在 level 2 下会看到 `mt.slow()` 自己。
- `docsExamined` 远大于 `nreturned`、`plan` 是 `COLLSCAN` 的，通常就是缺索引。用 `mt.explainLog(行号)` 看它的执行计划，见 [mt.explainLog()](#mtexplainlog对慢日志里的查询做-explain)；`mt.logQuery(行号)` 把它转成可以直接运行的查询语句。
- `system.profile` 是个 1 MB 的 capped 集合，满了会覆盖最早的记录，所以只能看到最近一段时间的。

## mt.profile()：profiler 设置

相当于 MySQL 的 `SHOW VARIABLES LIKE 'slow_query%'`：每个库的 profiler 开没开、过滤条件，以及 `system.profile` 存了多少、能往回查多远。执行的是 `db.getProfilingStatus()`，再对 `system.profile` 跑 `$collStats`，取最早、最晚一条。

```js
mt.profile()          // 所有库
mt.profile('shop')    // 只看一个库，也可以传 db 对象
```

| 字段 | 说明 |
|---|---|
| `slowms` / `sampleRate`（表头） | 整个实例共用，也决定哪些操作写进慢日志 |
| `db` / `level` | 库名、profiler 级别（0 关、1 只记慢操作、2 记所有操作） |
| `filter` | 过滤条件（4.4 起）；设了以后这个库不再看 slowms、sampleRate |
| `docs` / `size` | `system.profile` 里有几条、占多大 / 上限（默认 1 MB） |
| `oldest` / `window` | 最早一条的时间、最早到最晚隔了多久：慢查询能往回查多远 |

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
| reports |     2 | 1    | 878 B / 1.0 MB  | 2026-11-23 16:31:08.401 | 5s     |
| shop    |     1 | 5    | 6.1 KB / 1.0 MB | 2026-11-23 16:31:08.105 | 0s     |
+---------+-------+------+-----------------+-------------------------+--------+
6 rows in set
注意：level 2 的库（reports）会记录所有操作，影响性能；不是有意开的，在这些库里改回 db.setProfilingLevel(1, {slowms: 100})
```

- 这些情况会在最后提示：有库是 level 2；开着 profiler、`system.profile` 已经满了、只存了不到 1 小时；`slowms` 是 0（所有操作都会写进日志）。
- `system.profile` 是固定大小的集合，满了就覆盖最早的。要存得久，先停掉 profiler，再用 `db.createCollection('system.profile', {capped: true, size: ...})` 重建。
- level 2 的库会把 `mt.profile()` 自己的查询也记下来，所以读的过程中条数会变。
- 只能连 mongod；具体的慢查询用 `mt.slow()` 看。
- 4.4 之前 `profile` 命令（哪怕只是看设置）要拿库锁：库上有占着写锁的操作（没提交的事务、不让出锁的长写入）时它会排队，后面这个库的新写入也跟着排队，实测 3.6～4.2 上插一条从 1 ms 变成 3～6 秒（别的库不受影响）。所以 4.4 之前先用 `$currentOp`（不用票据、不拿锁）看：这个库上有运行超过 1 秒、占着写锁的操作，或者有占着写锁的事务（4.0 / 4.2 里看不出事务占着哪个库，有就都不查），就不查这个库的 `level`，表下写明是哪些操作；没有才查，最多等 1 秒。4.4 起不拿锁，照常查。

## mt.digest()：慢操作汇总

把 profiler / 慢日志里最近的记录按集合、操作和写法汇总：哪种写法最耗时、跑了几次、平均和 p95 多久、每次扫多少、返回多少。相当于 MySQL 的 `pt-query-digest` 或 `sys.statement_analysis`。

```js
mt.digest()                               // 最近 60 分钟，合计耗时最多的在前
mt.digest('shop.orders')                  // 只看某个库或集合
mt.digest({sort: 'count', minutes: 10})   // 最近 10 分钟，次数最多的在前；还可以 'avgMs'、'p95Ms'、'maxMs'、'docsExamined'、'keysExamined'
mt.digest({op: 'update'})                 // 只看一种操作
mt.digest({source: 'log'})                // 只看慢日志（默认有 profiler 记录就用 profiler）
```

| 字段 | 说明 |
|---|---|
| `records` / `groups` / `totalMs`（表头） | 统计到几条记录、汇总成几组、合计耗时（毫秒） |
| `ns` / `op` / `shape` | 集合、操作（`update`、`delete`、`find`、`aggregate`、`findAndModify` 等；删文档的 `findAndModify` 单独算 `findAndModify(remove)`）、条件的形状（值换成 `?`） |
| `sort` / `stages` | `find`、`findAndModify` 的 `sort`；`aggregate` 各阶段的名字。和 `shape` 一起算写法，不同的分开 |
| `count` / `getMores` | 几次，其中几次是 `getMore`：`getMore` 算到开游标的那条命令的写法上 |
| `share%` / `totalMs` / `avgMs` / `p95Ms` / `maxMs` | 占统计到的总耗时多少、合计、平均、95% 的不超过多少、最长，毫秒 |
| `avgKeys` / `avgDocs` / `avgReturned` | 平均每次扫描的索引键、文档，返回几条 |
| `keysPerReturned` / `docsPerReturned` | 读操作：Σ扫描的索引键 / 文档 ÷ Σ返回的条数，返回 0 条的也算在里面，合计返回 0 条时是 `—`；大说明索引不合适。`aggregate` 返回的是管道的输出，`count`、`distinct` 没有返回条数，不算 |
| `keysPerMatched` / `docsPerMatched` | 写操作：同上，分母是匹配的条数（`update`、`findAndModify` 用 `nMatched`，`delete`、`findAndModify(remove)` 用 `ndeleted`）；upsert 插入的不算 |
| `zeroResultOps` | 其中返回或匹配 0 条的次数 |
| `sortStage%` | `find`、`aggregate`、`findAndModify` 里计划有阻塞排序（SORT）阶段的比例 |
| `writeConflicts` / `errors` | 写冲突合计；失败的错误名和次数 |
| `plan` / `app` | 用的计划（`planSummary`，多个的按次数排）、客户端 |

下面这个库的 `slowms` 是 20，几个程序一起跑了一分多钟：

```
> mt.digest('shop', {limit: 3})
-- each db: system.profile.find().sort({$natural: -1}).limit(...)
records: 271
 groups: 5
totalMs: 12720

── 最近 60 分钟记下来的操作，按集合、操作和写法汇总 ──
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
3 rows in set  (共 5 行，只显示前 3 行)
注意：来源：profiler（shop (level 1, slowms 20)），倒着读了 271 条，其中 271 条在这段时间里，最早的是 2026-11-30 01:53:53.332
注意：有的写法用了不止一个计划（plan 列里逗号隔开）：条件里的值不同走了不同的索引，或者计划缓存换过计划，用 mt.planCache() 看
注意：放大倍数是 Σ扫描 ÷ Σ分母：读按返回的条数（…PerReturned），写按匹配的条数（…PerMatched，update 和 findAndModify 用 nMatched，delete 用 ndeleted），返回 0 条的也算在里面，分母合计是 0 写 —；zeroResultOps 是其中返回或匹配 0 条的次数。aggregate 的返回条数是管道的输出，不等于匹配的文档数，count、distinct 没有返回条数不算，所以只在同一种操作里比，不是统一的效率评分；这些也只代表记下来的慢样本，慢的往往扫得更多
注意：sortStage% 是计划里有阻塞排序（SORT）阶段的样本比例（find、aggregate、findAndModify）：没用上索引的顺序，要先取齐再排；数据多时可能落盘（usedDisk），看能不能建一个带排序字段的索引
注意：只统计 profiler / 慢日志记下来的操作：慢于 slowms（现在是 20 毫秒）的，还受 sampleRate、filter 影响。totalMs 不是整台的负载，快但次数很多的操作不在这里，用 mt.cmdstats()、mt.top() 看
```

- 第一行是 `admin-ui`：用 `{status: 1}` 扫 37500 条才返回 50 条（`keysPerReturned` 750），`sortStage%` 是 100，每次都要先取齐再排序。建 `{status: 1, createdAt: -1}` 的索引，就能按顺序读、读够 50 条就停。
- 第二行是报表的聚合，平均 118 ms、p95 224 ms，每次扫 10 万多条，只返回 4 组。`aggregate` 返回的是分组结果，放大倍数大是这类报表本来的样子，只和同一个聚合自己比。
- 第三行是 `batch-job` 的 `updateMany`：每匹配一条要扫 4.6 个索引键，`{status: 1}` 过滤不了 `day` 的条件；`{status: 1, day: 1}` 的索引能直接定位到要改的文档。

- **只读**：读 `system.profile`（按 `$natural` 倒着读，有上限）和 `getLog`，来源规则同 `mt.conflicts()`，一次只用一个，不重复计数；不打开 profiler，不改日志级别。
- **只统计记下来的**：慢于 `slowms` 的操作，还受 `sampleRate`、`filter` 影响，表下写明现在的 `slowms`。`totalMs` 不是整台的负载，快但次数很多的操作看 `mt.cmdstats()`、`mt.top()`。`sampleRate` 小于 1 时 `count`、`totalMs` 跟着偏小，表下会提示。
- **放大倍数**：读按返回的条数，写按匹配的条数，都是 Σ ÷ Σ，返回 0 条的也算（它们的扫描成本不能丢）；字段缺的样本不当 0。`sortStage%` 只算 `find`、`aggregate`、`findAndModify` 的非 `getMore` 样本：3.6～8.0 实测这三种没有排序阶段时不记 `hasSortStage`。只在同一种操作里比，不是统一的效率评分。
- **写法只看结构**：`{status: 'A'}` 和 `{status: 'B'}` 是一种。分组看的是条件的结构、`sort` 和 `aggregate` 各阶段的名字；`limit`、projection、`hint`、`collation` 不分开，所以 `limit(10)` 和 `limit(100000)` 在同一组，组内差别大时 `p95Ms`、`maxMs` 会比 `avgMs` 大很多。同一种写法用了不止一个计划时表下有提示（条件里的值不同走了不同的索引，或者计划缓存换过计划）。
- **慢日志的限制**：`getLog` 只有最近的 1024 行左右，忙的时候覆盖不了 60 分钟，实际覆盖到哪里看表下的来源说明。4.4 之前 `getLog` 每行只留前 512 个字符（4.2 是 1024 个），慢操作的耗时在行尾，被截断的行算不了，表下写明有几行；实测 4.0 上带锁信息的 aggregate、`getMore` 行也常常超过 512 个字符，这些版本上最好用 profiler。
- 只能连 mongod。

## mt.qstats()：查询效率

相当于 MySQL 的 `SHOW STATUS LIKE 'Handler_read%'`：整台实例扫了多少、返回了多少、有没有全表扫描和内存排序。执行的是 `db.serverStatus()`，读其中的 `metrics`；默认间隔 1 秒采样两次，按每秒算。

```js
mt.qstats()                  // 间隔 1 秒采样两次
mt.qstats({interval: 10})    // 间隔 10 秒，数字更稳
mt.qstats({interval: 0})     // 只取一次，启动以来的累计值
mt.qstats('read,scans')      // 只看某几组
```

| 字段 | 说明 |
|---|---|
| `read.keysExamined` / `docsExamined` / `returned` | 扫描的索引键、扫描的文档、返回的文档 |
| `read.keysPerReturned` / `docsPerReturned` | 平均每返回 1 条文档扫了几个键、几条文档；`docsPerReturned` 远大于 1 说明索引不够好 |
| `scans.collScans` / `collScansNonTailable` | 全表扫描次数（4.4 起）；后者不算 oplog 这类 tailable 游标 |
| `scans.inMemorySorts` / `sortSpills` | 没用上索引、在内存里排序的次数；排序用到磁盘的次数（7.0 起） |
| `write.inserted` / `updated` / `deleted` / `conflicts` | 插入、更新、删除的文档数，写冲突次数 |
| `planCache.hits` / `misses` | 计划缓存命中、没命中的次数（7.0 起，classic 引擎） |
| `cursors.*` | 打开的游标数（其中 noTimeout、pinned 的个数），超时被关掉的游标数 |
| `killed.maxTimeMS` | 因为超过 maxTimeMS 被中止的操作（8.0 起） |

下面这个实例里，有个客户端一直在跑没有索引的查询：每返回 1 条文档要扫 900 多条，每秒 90 次全表扫描，最后两行提示了出来。

```
> mt.qstats()
-- db.serverStatus().metrics，间隔 1 秒采样两次，带 /s 的是每秒的量
         read.keysExamined/s: 90.9
         read.docsExamined/s: 4545545.5
             read.returned/s: 4818.2
        read.keysPerReturned: 0.02
        read.docsPerReturned: 943.4
           scans.collScans/s: 90.9
scans.collScansNonTailable/s: 90.9
       scans.inMemorySorts/s: 45.5
          scans.sortSpills/s: 0
            write.inserted/s: 0
             write.updated/s: 45.5
             write.deleted/s: 0
           write.conflicts/s: 0
            planCache.hits/s: 0
          planCache.misses/s: 180.8
                cursors.open: 0
           cursors.noTimeout: 0
              cursors.pinned: 0
          cursors.timedOut/s: 0
注意：平均每返回 1 条文档要扫 943.4 条：可能缺索引，用 mt.slow() 或 mt.log('Slow query') 找出具体的查询
注意：每秒有 90.9 次全表扫描：用 mt.log('COLLSCAN') 或 mt.slow() 找出来
```

- 这些是整台实例的计数，不分集合。发现问题后，用 `mt.slow()`、`mt.log('Slow query')` 找出具体的查询，再用 `mt.explainLog()` 看执行计划。
- 采样期间出现这些情况会在最后提示：每返回 1 条文档扫了 100 条以上（并且每秒扫了 1000 条以上），有全表扫描，有排序用到磁盘。`{interval: 0}` 是累计值，不提示。
- 间隔 1 秒时数字跳动大，看趋势可以用 `{interval: 10}`。
- 只能连 mongod。

## mt.cmdstats()：命令分布

相当于 MySQL 的 `SHOW GLOBAL STATUS LIKE 'Com_%'`：各种命令每秒执行多少次、失败多少、占全部命令的多少。执行的是 `db.serverStatus()`，读其中的 `metrics.commands`；默认间隔 1 秒采样两次，只列出这期间执行过的命令，每秒次数多的在前。mongod、mongos 都能用。

```js
mt.cmdstats()                                 // 间隔 1 秒采样两次
mt.cmdstats({groupBy: 'category'})            // 按类别汇总
mt.cmdstats({category: 'WRITE'})              // 只看某一类，也可以是数组
mt.cmdstats({command: ['find', 'getMore']})   // 只看某几个命令，也可以是正则
mt.cmdstats({sort: 'failed%'})                // 失败比例高的在前；还有 'failed'、'name'
mt.cmdstats({interval: 0})                    // 只取一次，启动以来的累计值
mt.cmdstats({all: true})                      // 这期间没执行过的命令也列出
```

| 列 | 说明 |
|---|---|
| `command` / `category` | 命令名、类别 |
| `ops` / `failed` | 执行次数、其中 MongoDB 记为失败的次数；采样时是每秒的量 |
| `failed%` | `failed` 占 `ops` 的比例：MongoDB 记下的命令失败比例，不是业务失败率 |
| `rejected` | 被 query settings 拒绝的次数（8.0 起，有才显示） |
| `share%` | 占全部命令的比例（按 `ops`；`category`、`command` 过滤之前的全部命令） |
| `commands` / `top` | `groupBy` 时：这一类执行过几种命令，次数最多的 3 种 |

类别：`READ`、`WRITE`、`AGGREGATION`、`CURSOR`、`HEARTBEAT`、`MONITOR`、`REPLICATION`、`TRANSACTION`、`SESSION`、`DDL`、`SHARDING`、`AUTH`、`METADATA`、`DIAGNOSTIC`、`ADMIN`、`CONNECTIVITY`、`OTHER`。

下面这个实例上有个客户端在下单：插入、按客户查、改状态，偶尔做一次汇总。`aggregate` 有三成失败（汇总里有个除以 0），按类别汇总时写占了一半：

```
> mt.cmdstats()
-- db.serverStatus().metrics.commands，间隔 1 秒采样两次，带 /s 的是每秒的量
+---------------+-------------+-------+----------+---------+--------+
| command       | category    | ops/s | failed/s | failed% | share% |
+---------------+-------------+-------+----------+---------+--------+
| find          | READ        | 381.4 |        0 |       0 |   33.8 |
| insert        | WRITE       | 370.6 |        0 |       0 |   32.8 |
| update        | WRITE       | 166.7 |        0 |       0 |   14.8 |
| aggregate     | AGGREGATION |  97.1 |     30.4 |    31.3 |    8.6 |
| getMore       | CURSOR      |  96.1 |        0 |       0 |    8.5 |
| findAndModify | WRITE       |  16.7 |        0 |       0 |    1.5 |
| serverStatus  | MONITOR     |     1 |        0 |       0 |    0.1 |
+---------------+-------------+-------+----------+---------+--------+
7 rows in set

> mt.cmdstats({groupBy: 'category'})
-- db.serverStatus().metrics.commands，间隔 1 秒采样两次，带 /s 的是每秒的量
+-------------+----------+-------+----------+---------+--------+-------------------------------+
| category    | commands | ops/s | failed/s | failed% | share% | top                           |
+-------------+----------+-------+----------+---------+--------+-------------------------------+
| WRITE       |        3 | 415.9 |        0 |       0 |   49.1 | insert, update, findAndModify |
| READ        |        1 | 285.6 |        0 |       0 |   33.7 | find                          |
| AGGREGATION |        1 |  72.6 |     22.9 |    31.5 |    8.6 | aggregate                     |
| CURSOR      |        1 |  71.6 |        0 |       0 |    8.5 | getMore                       |
| MONITOR     |        1 |     1 |        0 |       0 |    0.1 | serverStatus                  |
+-------------+----------+-------+----------+---------+--------+-------------------------------+
5 rows in set
```

- 只执行 `serverStatus`，不读 profiler、oplog 和业务集合。mongos 上看到的是 mongos 自己收到的命令。`serverStatus` 一行里有 `mt.cmdstats()` 自己的两次。
- 和 `mt.status()` 里的 `ops/s`（`opcounters`）不是一回事：`opcounters.command` 不是这里各命令的总和，`query`、`insert`、`getmore` 等也是分开计的，两边对不上是正常的，不用对账。
- 类别只说明命令是干什么的，不代表是哪个业务发来的，也不是精确的读写属性（比如带 `$out` 的 `aggregate` 也会写）。`hello` / `isMaster` 是驱动和副本集成员的心跳（建连接时的握手也是它），归 `HEARTBEAT`。
- 不认识的命令归 `OTHER`，不会丢：以后版本新加的命令，以及 `<UNKNOWN>`（不存在的命令名，只有次数，没有 `failed`）。
- **`failed` 不是业务失败**：是 MongoDB 自己记下的命令失败次数，不是所有返回 `ok: 0` 的。3.6～8.0 实测的结果见 [docs/cmdstats-failed.md](cmdstats-failed.md)：
  - 写入里的错误（重复键、批量写部分失败，`ordered`、unordered 都一样）和 `writeConcernError`，命令返回 `ok: 1`，不算。
  - 没权限的命令 `total`、`failed` 都不加，在这里完全看不到。
  - 4.4 起 `aggregate` 用了不认识的阶段、8.0 上 `find` 的参数类型不对，`total`、`failed` 也都不加；3.6 上 `findAndModify`、`aggregate`、`createIndexes` 失败只加 `total`。
  - 超时、游标不存在、查询写错这类通常都算。
- 3.6、4.4 只列出启动以来用过的命令，5.0 起列出全部（几百个），默认只列这期间执行过的。
- 两次采样之间连到了别的节点或者重启过时，改用第二次的累计值并在开头写明；某个命令的计数变小了的不算进来，在最后列出。

## mt.bigops()：搬运大量数据的读写

哪些查询一次返回很多、从磁盘读很多，哪些写入在往 oplog 里写大文档。相当于在 MySQL 的 `sys.statement_analysis` 里按 `rows_sent` 排。

```js
mt.bigops()                            // 最近 10 分钟 profiler / 慢日志里单条 1 MB 以上的读，以及按写法汇总
mt.bigops('shop', {minMB: 4})          // 只看某个库或集合，门槛 4 MB
mt.bigops({source: 'log'})             // 只看慢日志（默认有 profiler 记录就用 profiler）
mt.bigops({history: true})             // 再看最近 30 秒 oplog 里大的写入（4.4 起）
```

| 段 | 数据来源 | 说明 |
|---|---|---|
| 大读 | profiler 或慢日志，一次只用一个（规则同 `mt.conflicts()`） | 单条 `minMB` 以上的：`size`、`sizeType`（`response` 是返回给客户端的 `responseLength` / `reslen`；`diskRead` 是从磁盘读进缓存的 `storage.data.bytesRead`，包括索引页，不是文档大小）、`op`、`shape`、`ms`、`nreturned`、`avgResultBytes`（只对 `response` 算）、`app` |
| 按写法汇总 | 同上，所有记录 | 按集合 + 写法 + `sizeType` 汇总，合计 `minMB` 以上的：`ops`、`count`、`avg`、`max`、`total`；单条不大、加起来很多的也能看到；`getMore` 算到开游标的那条命令的写法上；不同 `sizeType` 不相加 |
| 大写（`{history: true}`） | 最近 `seconds` 秒的 oplog，`aggregate` 在服务端用 `$bsonSize` 算大小（4.4 起） | 表头是这段时间插入和更新合计多大、每秒多少；单条 `minMB` 以上的列出来，再按集合 + 类型汇总。`sizeType`：`insertDoc`（插入的整条文档）、`replacementDoc`（整条替换）、`oplogUpdatePayload`（update 在 oplog 里记的修改内容） |

下面这个库上，报表任务（report-job）的聚合每个 `getMore` 拉回 2 MB，10 分钟里拉了一百多 MB；导入任务（import-job）一直在写 1.5 MB 的附件，插入后又整条替换了一遍：

```
> mt.bigops('shop', {history: true, limit: 5})
-- each db: system.profile.find().sort({$natural: -1}).limit(...); local.oplog.rs.aggregate([{$match: {ts: {$gte: now - 30s}}}, {$limit: 50000}, {$project: {..., size: {$bsonSize: '$o'}}}])
── 最近 10 分钟记录下来的大读（单条 1.0 MB 以上） ──
+-------------------------+-------------+---------+----------+--------+----------+----+-----------+----------------+------------+
| ts                      | ns          | op      | shape    | size   | sizeType | ms | nreturned | avgResultBytes | app        |
+-------------------------+-------------+---------+----------+--------+----------+----+-----------+----------------+------------+
| 2026-11-28 15:48:56.998 | shop.orders | getMore | {day: ?} | 2.0 MB | response | 21 |      1000 |         2.0 KB | report-job |
| 2026-11-28 15:48:56.407 | shop.orders | getMore | {day: ?} | 2.0 MB | response | 21 |      1000 |         2.0 KB | report-job |
| 2026-11-28 15:48:55.792 | shop.orders | getMore | {day: ?} | 2.0 MB | response | 31 |      1000 |         2.0 KB | report-job |
| 2026-11-28 15:48:55.080 | shop.orders | getMore | {day: ?} | 2.0 MB | response | 48 |      1000 |         2.0 KB | report-job |
| 2026-11-28 15:48:53.887 | shop.orders | getMore | {day: ?} | 2.0 MB | response | 23 |      1000 |         2.0 KB | report-job |
+-------------------------+-------------+---------+----------+--------+----------+----+-----------+----------------+------------+
5 rows in set  (共 56 行，只显示前 5 行)

── 按集合和写法汇总（合计 1.0 MB 以上） ──
+-------------+---------------------+----------+---------------+-------+----------+----------+----------+
| ns          | shape               | sizeType | ops           | count | avg      | max      | total    |
+-------------+---------------------+----------+---------------+-------+----------+----------+----------+
| shop.orders | {day: ?}            | response | getMore       |    56 |   1.9 MB |   2.0 MB | 107.7 MB |
| shop.orders | {status: ?, day: ?} | response | getMore, find |     5 | 340.8 KB | 374.8 KB |   1.7 MB |
+-------------+---------------------+----------+---------------+-------+----------+----------+----------+
2 rows in set
注意：来源：profiler（shop (level 1, slowms 20)），倒着读了 67 条，其中 67 条在这段时间里，最早的是 2026-11-28 15:48:32.060
注意：profiler level 1 和慢日志只记录慢操作（还受 sampleRate、filter 影响）：返回很多但很快的读不在这里

── 最近 30 秒 oplog 里大的写入（单条 1.0 MB 以上） ──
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
5 rows in set  (共 37 行，只显示前 5 行)

── 按集合和类型汇总（合计 1.0 MB 以上） ──
+------------------+----------------+-------+--------+--------+---------+
| ns               | sizeType       | count | avg    | max    | total   |
+------------------+----------------+-------+--------+--------+---------+
| shop.attachments | insertDoc      |    25 | 1.5 MB | 1.5 MB | 37.5 MB |
| shop.attachments | replacementDoc |    12 | 1.5 MB | 1.5 MB | 18.0 MB |
+------------------+----------------+-------+--------+--------+---------+
2 rows in set
注意：读 oplog 在主节点上也有开销，可以连从节点跑（从节点上的 oplog 一样）
```

- **只读**：读 `system.profile`（按 `$natural` 倒着读，有上限）和 `getLog`，`{history: true}` 时再对 oplog 做一次 `aggregate`，只传回大小和键，不传内容；不打开 profiler，不改日志级别。
- **只记录慢操作**：profiler level 1 和慢日志都看 `slowms`（还受 `sampleRate`、`filter` 影响），返回很多但很快的读不在这里。上面的例子把 `slowms` 设成了 20，所以报表的 `getMore` 都记下来了；默认 100 时只会记得更少。4.4 之前 `getLog` 每行只有前 512 个字符（4.2 是 1024 个），命令长时后面的 `reslen`、耗时会被截掉。
- **写入的大小**：`oplogUpdatePayload` 不是写盘的量，几十字节的修改可能落在很大的文档上。事务和 8.0 起的批量插入写在 `applyOps` 里，每一项单独算；跨分片事务按 prepare 时写的算，不看有没有提交。服务端只按时间读 oplog，读到 `maxEntries`（默认 50000）条就停；在主节点上也有开销，可以连从节点跑。经 mongos 看不了 oplog。
- 只能连 mongod。

## mt.explain()：执行计划

相当于 MySQL 的 `EXPLAIN`，加 `{analyze: true}` 相当于 `EXPLAIN ANALYZE`：把 explain 那一大段 JSON 排成一张表，一眼看出用了哪个索引、扫了多少、哪一步慢。

**默认只看计划，不执行查询**（`explain('queryPlanner')`），在生产库上也可以放心用；加 `{analyze: true}` 才会真的执行一遍（`explain('executionStats')`），拿到每一步扫了多少、返回多少、花了多久。

```js
mt.explain(db.orders.find({status: 'PAID'}).sort({createdAt: -1}))   // 游标：只看计划，不执行
mt.explain(db.orders.find({status: 'PAID'}), {analyze: true})        // 真的执行一遍，看扫描数、返回数、耗时
mt.explain(db.orders.explain('executionStats').aggregate([...]))     // 聚合：先 explain，再把结果交给 mt.explain
mt.explain(db.orders.aggregate([...]))                               // mongosh 里聚合游标也可以直接传
```

慢日志里的查询（`mt.slow()` / `mt.log()` 的行号、日志里的整行、命令）用 [`mt.explainLog()`](#mtexplainlog对慢日志里的查询做-explain)；想转成可以直接运行的语句用 [`mt.logQuery()`](#mtlogquery把慢日志转成查询语句)。

老的 mongo shell 的聚合游标没有 `explain()`，要用上面第三种写法，或者 `db.orders.aggregate([...], {explain: true})`（这种只有计划，没有执行统计）。也可以把自己跑好的任何 explain 结果直接传进来。

上面几行是整体情况：

| 字段 | 说明 |
|---|---|
| `ns` | 库.集合 |
| `engine` | 执行引擎：`classic` 经典引擎，`sbe` 新的 slot-based 引擎（5.0 起部分查询使用） |
| `executionTimeMillis` | 总耗时（毫秒）；这一行到 `docsExaminedPerReturned` 只有 `{analyze: true}` 时才有 |
| `nReturned` | 返回了多少条 |
| `totalKeysExamined` / `totalDocsExamined` | 一共扫了多少索引键、多少文档 |
| `docsExaminedPerReturned` | 每返回 1 条要扫多少文档。理想是 1，几十上百说明索引不合适 |
| `rejectedPlans` | 被淘汰的候选计划个数 |

表格是计划树，**从上往下读是从结果往数据源**：最上面是最后一步，缩进最深的是最先执行的（读索引或读集合）。

| 列 | 说明 |
|---|---|
| `stage` | 阶段：`IXSCAN` 扫索引、`FETCH` 按索引取文档、`COLLSCAN` 扫整个集合、`SORT` 排序、`LIMIT`...；聚合管道里的阶段是 `$group`、`$sort` 这样 |
| `index` | 用的索引 |
| `nReturned` | 这一步输出了多少条 |
| `keysExamined` / `docsExamined` | 这一步扫了多少索引键、多少文档 |
| `ms` | 这一步的耗时估计（毫秒） |
| `detail` | 索引的扫描范围、过滤条件、排序字段、limit 等 |
| `note` | `全表扫描`（COLLSCAN）、`内存排序`（SORT：没走索引排序，数据多了会慢甚至超内存）、`用到了磁盘`、`取出后再过滤`（FETCH 后还要按条件过滤，说明索引没覆盖所有条件）、`多键索引` |

走对了索引的：每一步的扫描数和返回数都是 5。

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

没有合适的索引：扫了整个集合 2 万条，只要其中 1000 条，还要在内存里排序。这时可以建 `{'customer.name': 1, amount: -1}` 这样的索引。

```
> mt.explain(db.orders.find({'customer.name': 'Bob', amount: {$gt: 400}}).sort({amount: -1}), {analyze: true})
-- db.getSiblingDB('shop').runCommand({explain: {find: orders, filter: {customer.name: Bob, amount: {$gt: 400}}, sort: {amount: -1}}, verbosity: 'executionStats'})
                     ns: shop.orders
                 engine: classic
    executionTimeMillis: 5
              nReturned: 1000
      totalKeysExamined: 0
      totalDocsExamined: 20000
docsExaminedPerReturned: 20
          rejectedPlans: 0
+------------+-------+-----------+--------------+--------------+----+------------------------------------------+----------+
| stage      | index | nReturned | keysExamined | docsExamined | ms | detail                                   | note     |
+------------+-------+-----------+--------------+--------------+----+------------------------------------------+----------+
| SORT       |       |      1000 |              |              |  0 | sort {amount: -1}                        | 内存排序 |
|   COLLSCAN |       |      1000 |              |        20000 |  0 | filter {$and: [{customer.name: {$eq: ... | 全表扫描 |
+------------+-------+-----------+--------------+--------------+----+------------------------------------------+----------+
2 rows in set
注意：内存排序；全表扫描
```

聚合：`$match` 下推成了索引扫描，后面的 `$group`、`$sort` 在上面。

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
| $sort                  |                       |         4 |              |              |  6 | {sortKey: {total: -1}}                   |      |
|   $group               |                       |         4 |              |              |  6 | {_id: $customer.name, total: {$sum: $... |      |
|     PROJECTION_DEFAULT |                       |      6667 |              |              |  0 | {amount: 1, customer.name: 1, _id: 0}    |      |
|       FETCH            |                       |      6667 |              |         6667 |  0 |                                          |      |
|         IXSCAN         | status_1_createdAt_-1 |      6667 |         6667 |              |  0 | status ["NEW", "NEW"], createdAt [Max... |      |
+------------------------+-----------------------+-----------+--------------+--------------+----+------------------------------------------+------+
5 rows in set
```

- 默认只看计划：表格里只有计划，没有扫描数、返回数、耗时这几列，也看不出 `docsExaminedPerReturned`；但全表扫描、内存排序、取出后再过滤这些在计划里就能看出来。
- `{analyze: true}` 会真的执行一遍查询来统计，大查询要注意耗时；写操作（update / delete）只统计，不会真的改数据。
- 从游标里取出命令，自己发 explain，带 `maxTimeMS`（这次的选项 > `mt.config()`，默认 10 秒）。认不出命令的游标不做 explain（不退回 `cursor.explain()`，那样带不上 `maxTimeMS`），改用 `mt.explainLog()` 传命令。
- 只读校验在客户端做，`ignorePressure` 也不绕过：带 `$out` / `$merge` 的命令（任何位置，包括 `$lookup`、`$facet`、`$unionWith` 里的子管道）不做 explain、不发给服务端。4.0 上 `executionStats` 会真的把 `$out` 执行一遍、写出结果（实测 4.0.28；4.2 拒绝，3.6、4.4～8.0 不写），所以每个版本都拦。
- 被 `maxTimeMS` 截停时：4.2 / 4.4 报超时；3.6 / 4.0 / 8.0 照样返回结果，表头写 `execution: PARTIAL`，下面一行说明原因，统计只是停下之前的部分，不给 `docsExaminedPerReturned`。
- 传进来的如果已经是 explain 的结果（如上面第三种写法），里面有什么就显示什么，`analyze` 不起作用。
- `sbe` 引擎的计划只拿得到每一步的返回行数和耗时，扫描行数只有上面的合计。
- 分片集群（mongos）的计划会按分片分开显示，但还没测过。

## mt.explainLog()：对慢日志里的查询做 explain

不用自己把慢查询改写成 `find().sort().limit()`，按手里有的东西选一种写法（只想转成查询语句、不做 explain，用下一节的 `mt.logQuery()`，写法一样）：

| 手里有的 | 写法 |
|---|---|
| `mt.slow()` / `mt.log()` 刚列出来的行 | `mt.explainLog(行号)` |
| 日志文件里的一整行（4.4 起的 JSON，或之前的文本） | 整行用反引号包起来：``mt.explainLog(`整行`)`` |
| 日志里命令那一段，从 `{` 开始 | 用反引号包起来：``mt.explainLog(`{ find: ... }`)`` |
| `system.profile` 里的一条 | `mt.explainLog(db.system.profile.findOne(...))` |
| 自己写的命令 | `mt.explainLog({find: 'orders', filter: {...}, ...}, {db: '库名'})` |

**慢日志里记录的执行情况**

从慢日志来的（行号、整行日志、profile 文档），会先列出日志里记下的、**当时在线上实际执行的情况**，再显示现在的执行计划。默认只看计划、不执行，这部分就是唯一的实际数据：

| 字段 | 说明 |
|---|---|
| `time` / `durationMillis` | 什么时候执行的、花了多少毫秒 |
| `planSummary` | 当时用的计划，如 `COLLSCAN`、`IXSCAN { status: 1 }` |
| `keysExamined` / `docsExamined` / `nreturned` | 扫了多少索引键、多少文档，返回多少条 |
| `docsExaminedPerReturned` | 每返回 1 条扫了多少文档 |
| `hasSortStage` / `usedDisk` | 在内存里排了序、用到了磁盘 |
| `numYields` / `writeConflicts` | 让出锁的次数、写冲突次数 |
| `nMatched` / `nModified` / `ndeleted` / `ninserted` | 写操作匹配、修改、删除、插入了多少 |
| `reslen` / `bytesRead` / `readMs` | 返回的字节数；从磁盘读了多少、花了多久（4.4 起） |
| `queryHash` / `planCacheKey` | 查询形状和计划缓存的键，可以用 `mt.planCache(集合, {hash: ...})` 查缓存的计划 |
| `appName` / `client` | 应用名、客户端；经 mongos 转发的，取命令里 `$client.mongos.client` 的真正客户端 |

如果当时的计划和现在的不一样（比如当时 `COLLSCAN`、现在已经能走索引了），最后会提示出来。只给命令（`{ find: ... }` 或 JS 对象）时没有这一段。

**1. 按行号（最省事）**

```js
mt.slow({sort: 'ms'})                       // profiler 里的慢查询，每行前面有行号 #
mt.explainLog(1)                               // 第 1 行的执行计划

mt.log('Slow query', {n: 10})               // 日志里的慢查询（4.4 起）
mt.log('command: find', {n: 10})            // 4.4 之前的文本日志这样找
mt.explainLog(3)                               // 第 3 行的执行计划
```

`mt.explainLog(n)` 用的是**最近一次** `mt.slow()` 或 `mt.log()` 列出的行。

**2. 从日志文件里复制一整行**

先在服务器上找到那一行，比如：

```bash
grep 'Slow query' /var/log/mongodb/mongod.log | grep orders | tail -1          # 4.4 起
grep 'command: find' /var/log/mongodb/mongod.log | grep orders | tail -1      # 4.4 之前
```

整行原样复制，在 mongosh 里用**反引号**包起来传进去（行里的单引号、双引号都不用改）：

```js
mt.explainLog(`2026-11-21T15:46:55.624+0000 I COMMAND  [conn2166] command shop.orders appName: "order-service" command: find { find: "orders", filter: { userId: 24530, status: { $in: [ "paid", "shipped", "completed" ] } }, projection: { $sortKey: { $meta: "sortKey" } }, sort: { createdAt: -1 }, limit: 20, shardVersion: [ Timestamp(0, 0), ObjectId('000000000000000000000000') ], $clusterTime: { clusterTime: Timestamp(1795276015, 2), signature: { hash: BinData(0, D9414CF6101A9BBBE43BC15ACE884BFEDC177A72), keyId: 7710591826859655200 } }, $db: "shop" } planSummary: COLLSCAN keysExamined:0 docsExamined:1005163 hasSortStage:1 nreturned:1 465ms`)
```

实际执行的是：

```js
db.getSiblingDB('shop').runCommand({explain: {find: 'orders', filter: {userId: 24530, status: {$in: ['paid', 'shipped', 'completed']}}, sort: {createdAt: -1}, limit: 20}, verbosity: 'queryPlanner'})
```

库名、集合名都从这一行里取；`shardVersion`、`$clusterTime`、`$sortKey` 这些自动去掉。4.4 起的 JSON 日志行也一样整行传进来。老的 mongo shell 没有反引号，用单引号包起来，行里的单引号要写成 `\'`。

下面是 4.0 上的真实例子：日志文件里记下了一条全表扫描的慢查询，之后建了 `{userId: 1, createdAt: -1}` 索引。把日志里这一行：

```
2026-11-22T14:27:34.496+0000 I COMMAND  [conn5] command shop.orders appName: "mongosh 1.10.6" command: find { find: "orders", filter: { userId: 24530, status: { $in: [ "paid", "shipped", "completed" ] } }, sort: { createdAt: -1 }, limit: 20, lsid: { id: UUID("e5f5814f-9742-4c65-a48b-b66c69dcb964") }, $clusterTime: { clusterTime: Timestamp(1795357654, 47170), signature: { hash: BinData(0, 0000000000000000000000000000000000000000), keyId: 0 } }, $db: "shop" } planSummary: COLLSCAN keysExamined:0 docsExamined:200000 hasSortStage:1 cursorExhausted:1 numYields:1562 nreturned:20 reslen:2035 locks:{ Global: { acquireCount: { r: 1563 } }, Database: { acquireCount: { r: 1563 } }, Collection: { acquireCount: { r: 1563 } } } storage:{} protocol:op_msg 43ms
```

整行传进去：

```
> mt.explainLog(`...上面那一整行...`)
慢日志里记录的执行情况（当时实际跑的）：
                   time: 2026-11-22 14:27:34.496
         durationMillis: 43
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
+------------+-----------------------+------------------------------------------+--------------+
| stage      | index                 | detail                                   | note         |
+------------+-----------------------+------------------------------------------+--------------+
| LIMIT      |                       | limit 20                                 |              |
|   FETCH    |                       | filter {status: {$in: [completed, pai... | 取出后再过滤 |
|     IXSCAN | userId_1_createdAt_-1 | userId [24530, 24530], createdAt [Max... |              |
+------------+-----------------------+------------------------------------------+--------------+
3 rows in set
注意：取出后再过滤
注意：慢日志里用的是 COLLSCAN，现在的计划是 IXSCAN { userId: 1, createdAt: -1 }（索引、数据分布或计划缓存可能变了）
```

当时扫了 20 万条只返回 20 条、还在内存里排序；现在已经能走新建的索引了，最后一行提示两者不一样。要看现在实际扫多少、花多久，再加上 `{analyze: true}`。

**3. 只复制命令那一段**

从 `command: find ` 后面的 `{` 开始，到对应的 `}` 为止（后面多带了 `planSummary: ...` 也没关系），同样用反引号包起来：

```js
mt.explainLog(`{ find: "orders", filter: { userId: 24530, status: { $in: [ "paid", "shipped", "completed" ] } }, sort: { createdAt: -1 }, limit: 20, $db: "shop" }`)
```

库名取命令里的 `$db`；没有 `$db` 时先 `use 库名`，或者加选项 `{db: 'shop'}`。

**4. 自己写命令**

只挑关键的几项手写，直接写成 JS 对象（字符串加引号）：

```js
mt.explainLog({find: 'orders', filter: {userId: 24530, status: {$in: ['paid', 'shipped', 'completed']}}, sort: {createdAt: -1}, limit: 20}, {db: 'shop'})
```

**会报错的写法**

- 从 `mt.slow()` / `mt.log()` **表格里**复制命令：表格里的命令去掉了引号和类型，没法还原。用行号。
- 从 `command: find {` 或 `find {` 开始复制：要从 `{` 开始。
- 把日志里的命令**不加引号**直接当 JS 对象写：`BinData(0, D941...)` 里的十六进制、`customer.name` 这种带点的字段名都不是合法的 JS，会报语法错误。用反引号包成字符串。
- 日志行超过 10 KB 会被 MongoDB 截断，中间变成 `...`，这种解析不了，改用 `mt.slow()`。

怎么处理的：

- 去掉 mongos、驱动加的字段（`shardVersion`、`databaseVersion`、`lsid`、`$clusterTime`、`readConcern`、投影里的 `$sortKey`...），再用 `db.runCommand({explain: 命令, verbosity: 'queryPlanner'})` 执行（`{analyze: true}` 时是 `'executionStats'`）。
- 去掉了哪些字段，在计划前面列一行（`explain 时去掉了 lsid、readConcern...`）：它们不影响选哪个索引，但读关注、事务里看到的数据可能不一样，比较前后差别时要考虑进去。
- 在哪个库上执行：命令里的 `$db`，或者 `ns` 的库名；都没有就用 `{db: 'shop'}` 选项，再没有就是当前库。
- explain 带 `maxTimeMS`（这次的选项 > `mt.config()`，默认 10 秒）：默认只取计划；`{analyze: true}` 真的执行一遍，截停时的显示同 `mt.explain()`。update / delete / findAndModify 做 explain 不改数据（实测 3.6～8.0，测试里用有写权限的连接核对）。
- 不做 explain、不发给服务端的：带 `$out` / `$merge` 的命令（同 `mt.explain()`），以及日志里被截断的命令（4.4 起 JSON 日志里有 `truncated`，之前的文本日志超过 10 KB 只打头尾，profile 里是 `$truncated`）：解析出来的已经不是原来的命令。
- 支持 `find`、`aggregate`、`count`、`distinct`、`update`、`delete`、`findAndModify`。profile 和日志里单条的 update / remove 会自动包成 `update` / `delete` 命令；getMore 用它的原始命令（`originatingCommand`）。explain 写操作不会真的修改数据。
- JSON 日志里的 `{"$date": ...}`、`{"$oid": ...}`、`{"$numberLong": ...}` 会换回真正的类型，否则条件就对不上了。
- 先把整行解析完：命令用来做 explain，命令后面的 `planSummary`、`keysExamined`、`docsExamined`、`nreturned`、`hasSortStage`、`numYields`、`reslen`、耗时等就是上面「慢日志里记录的执行情况」；4.4 起的 JSON 行从 `attr` 里取，profile 文档从对应字段取。
- 4.4 之前，`getLog`（也就是 `mt.log()`）每行只保留前 512 个字符（4.2 是 1024 个），命令长的话会被截断：截在命令里就没法 explain，截在后面就缺了耗时等字段。从日志**文件**里复制整行没有这个限制。
- 4.4 之前的文本日志，命令部分是 shell 写法：字段名不带引号、`ObjectId('...')`、`Timestamp(1, 2)`、`new Date(...)`、十六进制的 `BinData(0, D941...)`。这些都会解析成对应的类型（不用 `eval`），超过 2^53 的整数按 `NumberLong` 处理。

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
| 1 | 59 | query | IXSCAN { status: 1 } |        66667 |        40 | {find: orders, filter: {status: shipp... |
+---+----+-------+----------------------+--------------+-----------+------------------------------------------+
1 row in set
```

```
> mt.explainLog(1, {analyze: true})
慢日志里记录的执行情况（当时实际跑的）：
                   time: 2026-11-22 14:28:31.181
         durationMillis: 59
            planSummary: IXSCAN { status: 1 }
           keysExamined: 66667
           docsExamined: 66667
              nreturned: 40
docsExaminedPerReturned: 1666.7
           hasSortStage: true
              numYields: 66
                 reslen: 4175
              bytesRead: 1.2 MB
                 readMs: 0.9
              queryHash: 99CCC831
           planCacheKey: 0C7BC6BB
                appName: mongosh 2.14.2
                 client: 127.0.0.1

-- db.getSiblingDB('shop').runCommand({explain: {find: orders, filter: {status: shipped, amount: {$gte: 3000}}, sort: {createdAt: -1}, limit: 40}, verbosity: 'executionStats'})
                     ns: shop.orders
                 engine: classic
    executionTimeMillis: 70
              nReturned: 40
      totalKeysExamined: 66667
      totalDocsExamined: 66667
docsExaminedPerReturned: 1666.7
          rejectedPlans: 0
+------------+----------+-----------+--------------+--------------+----+-------------------------------+--------------+
| stage      | index    | nReturned | keysExamined | docsExamined | ms | detail                        | note         |
+------------+----------+-----------+--------------+--------------+----+-------------------------------+--------------+
| SORT       |          |        40 |              |              |  4 | sort {createdAt: -1}          | 内存排序     |
|   FETCH    |          |     26667 |              |        66667 |  3 | filter {amount: {$gte: 3000}} | 取出后再过滤 |
|     IXSCAN | status_1 |     66667 |        66667 |              |  1 | status ["shipped", "shipped"] |              |
+------------+----------+-----------+--------------+--------------+----+-------------------------------+--------------+
3 rows in set
注意：内存排序；取出后再过滤
```

扫了 6 万多条只为返回 40 条（`docsExaminedPerReturned: 1666.7`）：`status_1` 只能按 `status` 找，`amount` 要取出文档再过滤，`createdAt` 还要在内存里排序。改成 `{status: 1, createdAt: -1, amount: 1}`（等值字段、排序字段、范围字段的顺序）就能顺着索引排好序，`amount` 也在索引里过滤掉。

## mt.logQuery()：把慢日志转成查询语句

和 `mt.explainLog()` 接受的东西一样（行号、整行日志、命令片段、profile 文档、命令对象），但不做 explain、什么都不执行，只打印出等价的、可以直接运行的 mongosh 语句。方便改条件、加 `.hint()`、拿到测试环境上重跑，或者再交给 `mt.explain()`。

```js
mt.slow({sort: 'ms'})
mt.logQuery(1)                 // 第 1 行转成查询语句
mt.logQuery(`整行日志`)          // 日志文件里复制的整行
```

```
> mt.logQuery(`...整行...`)
// 慢日志：2026-11-22 14:27:34.496，43ms，COLLSCAN，docsExamined 200000，nreturned 20，mongosh 1.10.6
db.getSiblingDB('shop').orders.find({userId: 24530, status: {$in: ['paid', 'shipped', 'completed']}}).sort({createdAt: -1}).limit(20)

> mt.logQuery({update: 'orders', updates: [{q: {status: 'new', createdAt: {$lt: ISODate('2024-01-01T00:00:00Z')}}, u: {$set: {status: 'expired'}}, multi: true}], $db: 'shop'})
// 注意：原语句是写操作，执行会修改数据。下面是只看执行计划、不执行的 explain；原语句注释在最后，{raw: true} 才输出可以直接执行的语句
db.getSiblingDB('shop').runCommand({explain: {update: 'orders', updates: [{q: {status: 'new', createdAt: {$lt: ISODate('2024-01-01T00:00:00.000Z')}}, u: {$set: {status: 'expired'}}, multi: true}]}, verbosity: 'queryPlanner'})
// db.getSiblingDB('shop').orders.updateMany({status: 'new', createdAt: {$lt: ISODate('2024-01-01T00:00:00.000Z')}}, {$set: {status: 'expired'}})
```

- 写操作（update、delete、findAndModify）默认不给能直接执行的语句：给一条只看执行计划的 `runCommand({explain: ..., verbosity: 'queryPlanner'})`，执行它不会改数据，原语句整行注释掉放在后面，免得整段复制时把它也执行了。`{raw: true}` 才输出能直接执行的原语句（前面一行注释提醒是写操作）。
- 来自慢日志的，第一行注释写着当时的时间、耗时、计划、扫描数和返回数，复制整段也不影响执行。
- 类型照原样写出来：日期是 `ISODate('...')`，还有 `ObjectId('...')`、`NumberLong('...')`、`NumberDecimal('...')`、`UUID('...')`、正则等；字段名带点的会加引号。
- 和 explain 一样去掉 mongos、驱动加的字段（`shardVersion`、`lsid`、`$clusterTime`、`$sortKey`...）。
- find 写成 `.find(filter, projection).sort().skip().limit().hint()...`；aggregate、count、distinct 写成对应的方法；update / delete 按 `multi` / `limit` 写成 `updateOne` / `updateMany` / `replaceOne` / `deleteOne` / `deleteMany`，findAndModify 写成 `findOneAndUpdate` 等。**写操作前面会加一行注释提醒，执行会真的修改数据。**
- 集合名和数据库的方法重名（如 `stats`）或者不是合法的标识符时，写成 `getCollection('...')`。

## mt.planCache()：计划缓存

线上为什么选了“错误”的索引？MongoDB 会把同一种查询形状选出来的计划缓存起来，后面直接用。这个命令列出集合里缓存的计划。

```js
mt.planCache('orders')                          // 每种查询形状缓存的计划
mt.planCache('orders', {hash: 'AF0F05C1'})      // 按 queryHash 或 planCacheKey 找
```

`mt.explainLog()` 列出的「慢日志里记录的执行情况」里有 `queryHash` / `planCacheKey`，拿来这里一查，就知道这种查询缓存的是哪个计划。

| 列 | 说明 |
|---|---|
| `hash` / `planCacheKey` | 查询形状的哈希（8.0 叫 `planCacheShapeHash`）、计划缓存的键 |
| `active` | 是否生效；不生效的还在试用期 |
| `works` | 评估这个计划时的工作量，越小越好 |
| `shape` | 查询形状：条件、`sort`、`proj` |
| `plan` | 缓存的计划用了什么扫描，如 `IXSCAN { status: 1 }`；SBE 计划只显示 `(SBE 计划)` |
| `created` | 缓存的时间 |

```
> mt.planCache('orders')
-- db.getSiblingDB('shop').getCollection('orders').aggregate([{$planCacheStats: {}}])
+----------+--------------+--------+-------+--------------------------------------------------------+-----------------------------+-------------------------+
| hash     | planCacheKey | active | works | shape                                                  | plan                        | created                 |
+----------+--------------+--------+-------+--------------------------------------------------------+-----------------------------+-------------------------+
| 9375056E | 59E1C32C     | true   |    82 | {status: PAID, customer.name: c1} sort {createdAt: -1} | IXSCAN { customer.name: 1 } | 2026-11-22 16:45:46.509 |
+----------+--------------+--------+-------+--------------------------------------------------------+-----------------------------+-------------------------+
1 row in set
```

上面这种 `{status, customer.name}` 加按 `createdAt` 排序的查询，缓存的是 `customer.name_1`，而不是 `status_1_createdAt_-1`。

- 4.2 起用 `$planCacheStats`；3.6 / 4.0 没有这个阶段，改用 `planCacheListQueryShapes` / `planCacheListPlans`，没有 `hash`、`active`、`created` 这几列。
- 计划缓存在内存里，每个节点各自一份，重启、建删索引后清空；只有存在多个候选计划的查询才会被缓存。
- 清掉某个集合的缓存：`db.orders.getPlanCache().clear()`（会影响正在跑的同类查询，慎用；MongoTab 不会替你执行）。
