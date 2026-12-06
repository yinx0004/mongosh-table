# 存储、索引和内存

**中文** | [English](../en/storage.md) · [← README](../../README.md)

示例输出来自一个 3 节点副本集（`db1` / `db2` / `db3`），`shop.orders` 里有 2 万条订单，都是真实跑出来的。每个命令的全部选项和输出列，在 shell 里用 `mt.help('名字')` 看；所有命令共同的约定、开销等级和压力保护见 [DBA 常用命令](commands.md)。

## mt.dbs()：各库大小

相当于 `SHOW DATABASES`，执行的是 `listDatabases`，按库名排序，最后一行是合计。`disk` 是磁盘占用（`sizeOnDisk`）。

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
合计 4.2 MB
```

## mt.colls()：各集合大小

相当于 `SHOW TABLE STATUS`。

```js
mt.colls()          // 当前库
mt.colls('shop')    // 指定库，也可以传 db 对象
```

对每个集合执行 `$collStats`（视图跳过），按 `disk + indexDisk`（磁盘占用）从大到小排。

| 列 | 说明 |
|---|---|
| `count` | 文档数 |
| `avgDoc` | 平均每条文档的逻辑大小：`logical / count`（即 `avgObjSize`）。经 mongos 时是各分片加起来再除，按条数加权；空集合留空 |
| `logical` | 数据的逻辑大小（未压缩的 BSON） |
| `disk` | 数据占的磁盘空间（压缩后） |
| `indexes` | 索引个数 |
| `indexDisk` | 索引占的磁盘空间 |

```
> mt.colls()
-- db.getSiblingDB('shop').getCollectionInfos(); each: aggregate([{$collStats: {storageStats: {}}}])
+----------------+-------+--------+---------+----------+---------+-----------+
| name           | count | avgDoc | logical | disk     | indexes | indexDisk |
+----------------+-------+--------+---------+----------+---------+-----------+
| orders         | 20000 |  189 B |  3.6 MB | 960.0 KB |       4 |    1.2 MB |
| users          |     2 |   34 B |    68 B |  20.0 KB |       1 |   20.0 KB |
| system.profile |     5 | 1.4 KB |  7.0 KB |   4.0 KB |       0 |       0 B |
+----------------+-------+--------+---------+----------+---------+-----------+
3 rows in set
```

### 按文件名找集合：`mt.colls({file})`

在 `iostat`、`lsof`、`du` 里看到 `collection-38-1853….wt`、`index-40-….wt` 这样的文件，想知道是哪个集合、哪个索引：

```js
mt.colls({file: 'collection-38-1853230862393517226.wt'})
mt.colls({file: ['/data/db/index-40-1853230862393517226.wt', 'index-39-1853230862393517226']})
mt.colls({file: `<直接贴 ls -l 或 du 的输出>`})
mt.colls('shop', {file: '...'})    // 只在一个库里找
```

- 可以是一个文件名、数组，或一整段 `ls -l` / `du` 的输出：按空白和逗号拆开，拆出多个时只留像数据文件名的（大小、日期、权限这些跳过，表下写明跳过了几个）。`.wt` 和路径前缀可以带也可以不带；`--directoryperdb --wiredTigerDirectoryForIndexes` 时文件是 `shop/collection/7-….wt`、`shop/index/9-….wt`，给完整路径或在目录里 `ls` 出的 `7-….wt` 都能对上。
- 不指定库时查整个实例，包括 `admin`、`config`、`local`。
- **6.0 起**用一条 `$listCatalog`（在服务端只留要找的那几个），不打开数据文件（1 万个集合 18 ms，8.0.4 实测）；它要 `readAnyDatabase` 或 `backup` 角色，没有时表下写明，改为下面的办法。
- **6.0 之前**（以及没有权限时）逐个集合执行 `$collStats`，和 `mt.colls()` 一样有 `maxColls`、`budgetMs`、打开文件数保护；要找的都找到了就停。注意每查一个集合，它和它的所有索引文件都会被打开（300 个集合、各一个二级索引，打开的文件从 11 个变成 911 个，4.0～8.0.4 实测）。
- `WiredTiger.wt`、`WiredTigerHS.wt`（4.4 起的旧版本数据）、`WiredTigerLAS.wt`（4.0～4.2 的旧版本数据溢出表）、`_mdb_catalog.wt`、`sizeStorer.wt`、日志 `WiredTigerLog.*`、`internal-*.wt`（内部临时表）等不是集合的文件，直接写明是什么，不发命令。
- **文件名每个节点不一样**：同一个集合在主节点、从节点上的文件名不同；节点重启后新建的集合换一个后缀，编号从 0 重新数。所以要连到这块磁盘所在的节点上查，在 mongos 上不能用。没找到的文件表下列出可能的原因：别的节点上的文件、没查完所有集合、刚删掉的集合（删掉后文件还会在磁盘上留一会儿：4.0 几秒，4.2、4.4 到下一次检查点，5.0 起过了 `minSnapshotHistoryWindowInSeconds`（默认 300 秒）之后的下一次检查点；这期间已经查不到）。

```
> mt.colls({file: 'collection-38-16005211806118945477.wt index-40-16005211806118945477.wt WiredTigerHS.wt'})
-- db.getSiblingDB('admin').aggregate([{$listCatalog: {}}, {$match: ident / idxIdent}])
+---------------------------------------+-------------+------------+-------+-------------------------------------+
| file                                  | ns          | kind       | index | note                                |
+---------------------------------------+-------------+------------+-------+-------------------------------------+
| collection-38-16005211806118945477.wt | shop.orders | collection |       |                                     |
| index-40-16005211806118945477.wt      | shop.orders | index      | a_1   |                                     |
| WiredTigerHS.wt                       |             | internal   |       | 旧版本数据（history store，4.4 起） |
+---------------------------------------+-------------+------------+-------+-------------------------------------+
3 rows in set
```

## mt.desc()：集合的字段结构

相当于 MySQL 的 `DESC t`。MongoDB 没有固定的表结构，就抽样一批文档，看每个字段实际是什么类型、有多少文档有它。

```js
mt.desc('orders')                          // 当前库的 orders，抽样 1000 条
mt.desc('shop.orders', {sample: 10000})    // 多抽一些，少见的字段也能看到
mt.desc(db.orders, {depth: 1})             // 只看第一层字段
```

上面几行是集合信息：类型（collection / view / timeseries / capped / clustered）、文档总数、`avgDoc`（全集合的平均文档大小，来自 `$collStats`）、抽样数、`sampledAvg` / `sampledBytes`（抽到的文档平均多大、一共读了多少）、校验规则、collation、索引。全集合的和抽样的平均大小分开列，不混用。

| 列 | 说明 |
|---|---|
| `field` | 字段路径；嵌套文档写成 `customer.name`，文档数组里的字段写成 `items.sku` |
| `types` | 类型，有多种时带占比；数组写成 `array<元素类型>` |
| `maxLen` | 数组字段：抽到的最长的数组有几项（大数组会让文档变大、更新变慢）；没有数组时不显示 |
| `present` | 多少比例的抽样文档有这个字段 |
| `example` | 示例值 |

```
> mt.desc('orders')
-- db.getSiblingDB('shop').getCollection('orders').aggregate([{$sample: {size: 1000}}]); getCollectionInfos; getIndexes
          ns: shop.orders
        type: collection
       count: 3000
      avgDoc: 221 B
     sampled: 1000
  sampledAvg: 221 B
sampledBytes: 215.5 KB
     indexes: _id_, status_1_createdAt_-1, customer.name_1
+---------------+-----------------------+--------+---------+--------------------------+
| field         | types                 | maxLen | present | example                  |
+---------------+-----------------------+--------+---------+--------------------------+
| _id           | objectId              |        |  100.0% | 6b0afba9606f3f7e1fa0143b |
| orderNo       | string                |        |  100.0% | SO2458                   |
| status        | string                |        |  100.0% | PAID                     |
| amount        | decimal 88%, null 13% |        |  100.0% | 29.5                     |
| customer      | object                |        |  100.0% |                          |
| customer.name | string                |        |  100.0% | c8                       |
| customer.vip  | bool                  |        |  100.0% | false                    |
| items         | array<object>         |      4 |  100.0% |                          |
| items.sku     | string                |        |  100.0% | A1                       |
| items.n       | number                |        |  100.0% | 1                        |
| createdAt     | date                  |        |  100.0% | 2024-02-28 06:00:00      |
| coupon        | string                |        |   24.5% | VIP1                     |
| tags          | array<string>         |      3 |    9.3% | [x, y]                   |
+---------------+-----------------------+--------+---------+--------------------------+
13 rows in set
```

- 普通集合用 `$sample` 随机抽样（读随机位置，不扫全表），很少出现的字段可能抽不到，可以调大 `sample`。
- `$sample` 只有在它是第一个阶段、要抽的少于集合的 5%、集合超过 100 条时才走随机游标，否则扫描整个集合再随机排序。要抽的不少于 5%、集合又超过 10 万条或数据超过 64 MB 时不执行，提示一个少于 5% 的条数，加 `{force: true}` 才照样抽。只看条数不够：3000 条 1 MB 的文档抽 1000 条，就要扫 3 GB 再排序（3.6 上排序超过 100 MB 内存直接报错）。
- 经 mongos 时每个分片都按完整的条数抽（4.0 实测：10 万条的分片走随机游标，3000 条的分片扫全部再排序），所以按每个分片判断，不只看总量；拦下时写明是哪个分片。
- 拿不到集合的条数和大小（`$collStats` 里没有 count / size）时不当成 0，改成取前 `sample` 条，表下注明不是随机抽样；`mt.bigdocs()` 这时没找到大文档也不代表整个集合没有。看不到集合的类型（listCollections 失败）、视图依赖的视图读不全或超过 20 层时不执行，加 `{force: true}` 才抽。`{force: true}` 只跳过这些检查，不绕过压力保护。
- 抽到的文档一条条读，累计到 `maxBytes`（默认 64 MB，`0` = 不限）就停，表下写明实际分析了多少条：文档很大时 1000 条可能就是几个 GB，要从服务器读出来、传回来、放在 shell 的内存里。实测 3000 条 1 MB 的文档，默认读到 64.9 MB（68 条）就停。
- 视图和时序集合上 `$sample` 会全表扫描（实测 7.0：视图抽 1000 条扫了底层 5 万条，时序集合扫了全部 83 万个桶），所以默认改成取前 `sample` 条，表下注明不是随机抽样。视图的管道里（包括它依赖的视图）有 `$group`、`$sort` 等要读完全部数据的阶段时，取前几条也要先跑完整条管道，所以不执行，提示加 `{force: true}` 或者看底层集合。
- 字段按它在文档里的平均位置排，子字段紧跟在父字段后面。
- `$sample` 偏向大文档（实测见 [mt.bigdocs()](#mtbigdocs集合里的大文档)）：大文档和小文档的字段不一样时，`present` 的比例会偏向大文档的。
- `number` 是 int 和 double（shell 里分不出来），`long`、`decimal` 单独列出；同一个字段有多种类型（如上面 `amount` 有 13% 是 null）往往是数据问题的线索。

## mt.bigdocs()：集合里的大文档

集合里有没有特别大的文档、大概有多大。只抽样，不做全表扫描。

```js
mt.bigdocs('orders')                       // 抽样 200 条，看大小分布（p50、p95、最大）和最大的 10 个
mt.bigdocs('orders', {sample: 1000})       // 多抽一些
mt.bigdocs('orders', {minKB: 512})         // 只列抽到的 512 KB 以上的
```

表头分开列按平均大小估的量（`estimatedReadBytes`）和实际抽到的量（`sampledDocBytes`），有长尾的大文档时后者会大很多；下面是抽到的文档在 0～16 KB、16～64 KB、64～256 KB、256 KB～1 MB、1～8 MB、8～16 MB 各有几条，以及最大的几个 `_id`，超过 8 MB 的标出来（文档上限 16 MB）。

下面这个集合有 8000 条，大部分 2 KB，有 250 条 300 KB、50 条 2 MB，打乱了顺序写进去的：

```
> mt.bigdocs('events')
-- db.getSiblingDB('shop').getCollection('events').aggregate([{$sample: {size: 200}}, {$project: {_id: 1, size: {$bsonSize: '$$ROOT'}}}])
                ns: shop.events
             count: 8000
            avgDoc: 27.5 KB
           sampled: 200
          maxBytes: 32.0 MB
estimatedReadBytes: 5.4 MB
   sampledDocBytes: 22.6 MB
        sampledAvg: 115.6 KB
               p50: 2.0 KB
               p95: 300.0 KB
         sampleMax: 2.0 MB

── 大小分布（抽到的） ──
+-------------+------+-----+
| range       | docs | %   |
+-------------+------+-----+
| 0–16 KB     |  150 |  75 |
| 16–64 KB    |   17 | 8.5 |
| 64–256 KB   |    0 |   0 |
| 256 KB–1 MB |   26 |  13 |
| 1–8 MB      |    7 | 3.5 |
| 8–16 MB     |    0 |   0 |
+-------------+------+-----+
6 rows in set

── 抽到的最大的文档 ──
+------+----------+
| _id  | size     |
+------+----------+
| 1992 |   2.0 MB |
| 3242 |   2.0 MB |
| 3213 |   2.0 MB |
| 6836 |   2.0 MB |
| 3466 |   2.0 MB |
| 392  |   2.0 MB |
| 6041 |   2.0 MB |
| 4217 | 300.0 KB |
| 6596 | 300.0 KB |
| 5384 | 300.0 KB |
+------+----------+
10 rows in set  (共 200 行，只显示前 10 行)
注意：抽到的平均（115.6 KB）是全集合平均（27.5 KB）的 4.2 倍：$sample 偏向大文档，上面的分布、p50、p95 都偏大；适合用来找大文档，不适合估算大文档占多少
注意：sampleMax、p95 只是抽到的这些里的，不是全集合的最大值；抽样找不到很少的几条大文档，可以多抽一些或者按条件查
```

- **只抽样**：`sampleMax`、`p95` 只是抽到的这些里的，很少的几条大文档可能抽不到，可以多抽一些或者按条件查。
- **`$sample` 偏向大文档**：它用 WiredTiger 的随机游标，实测 8.0 上大文档（≥ 300 KB）只占 3.7% 的集合，打乱写入时抽到约 15%，按大小顺序写入时约 35%。上面的例子里抽到的平均是全集合平均（`$collStats` 的 `avgDoc`）的 4 倍多，分布和 p50 / p95 都偏大。所以它适合用来**找**大文档，不适合估算大文档占多少；两者差得多时表下会提示。
- **读多少**：默认抽 200 条，但按平均大小最多抽 `maxBytes`（默认 32 MB）÷ 平均大小 条。平均值保证不了实际读的量，所以抽到的加起来到了 `maxBytes` 就停（最多多读一批），表下写明；服务端已经读了的撤销不了。4.4 起服务端用 `$bsonSize` 算大小，只传回 `_id` 和大小（服务端还是要读这些文档），一批 10 条；4.4 之前把文档读回来在 shell 里算。
- `$sample` 的检查同 `mt.desc()`：视图、时序集合默认取前几条；要抽的不少于集合（经 mongos 时是任何一个分片）的 5% 又是大集合时不执行；拿不到条数和大小时取前几条，这时没找到大文档不代表整个集合没有。
- 数组有多长看 `mt.desc()` 的 `maxLen` 列。

## mt.frag()：可回收的磁盘空间

相当于 MySQL `information_schema.TABLES` 的 `DATA_FREE`：删了大量数据之后，哪些集合的文件里有空间可以回收。

```js
mt.frag()          // 当前库
mt.frag('shop')    // 指定库，也可以传 db 对象
```

WiredTiger 删掉的数据不会把文件变小，空出来的块留在文件里给以后的写入复用。对每个集合执行 `$collStats`，读 `wiredTiger['block-manager']['file bytes available for reuse']`，索引的也一起算；按数据加索引可回收的总量从大到小排，最后一行是合计。

| 列 | 说明 |
|---|---|
| `disk` | 数据文件在磁盘上的大小 |
| `reusable` | 其中可复用的空间 |
| `pct` | 可复用占数据文件的比例 |
| `indexDisk` / `indexReusable` | 索引文件在磁盘上的大小、其中可复用的空间 |

```
> mt.frag('shop')
-- db.getSiblingDB('shop').getCollectionInfos(); each: aggregate([{$collStats: {storageStats: {}}}]) → wiredTiger['block-manager']
+----------------+---------+----------+-------+-----------+---------------+
| name           | disk    | reusable | pct   | indexDisk | indexReusable |
+----------------+---------+----------+-------+-----------+---------------+
| orders         |  2.0 MB | 960.0 KB | 46.1% |    3.6 MB |        1.2 MB |
| system.profile | 20.0 KB |      0 B |  0.0% |       0 B |           0 B |
| users          | 20.0 KB |      0 B |  0.0% |   20.0 KB |           0 B |
+----------------+---------+----------+-------+-----------+---------------+
3 rows in set
合计可回收 2.1 MB（数据 960.0 KB，索引 1.2 MB）
```

- 可复用的空间新写入的数据会先用掉；想把它还给操作系统，要对集合执行 `compact`（4.4 起不再阻塞读写，但仍会占用 I/O），或者对从节点做一次全量同步。
- 数字是 WiredTiger 上次 checkpoint（默认每 60 秒）时的值，刚删完的数据要等一会才会体现出来。

## mt.idx()：索引

相当于 `SHOW INDEX FROM t`。

```js
mt.idx('orders')          // 当前库的 orders
mt.idx('shop.orders')     // 指定库
mt.idx(db.orders)         // 集合对象
```

用 `getIndexes()` 拿索引定义，`$indexStats` 拿使用次数，`$collStats` 拿每个索引的大小，以及集合和各索引的数据文件。

| 列 | 说明 |
|---|---|
| `name` | 索引名 |
| `key` | 索引键 |
| `disk` | 磁盘占用 |
| `ops` | 自 `since` 以来被查询用到的次数；一直是 0 的索引可以考虑删掉 |
| `since` | 开始计数的时间（mongod 重启或索引重建后清零） |
| `options` | `unique`、`sparse`、`ttl=秒`、`partial=条件`、`hidden`、`collation=语言` |

```
> mt.idx('orders')
-- db.getSiblingDB('shop').getCollection('orders').getIndexes(); aggregate([{$indexStats: {}}])
+-----------------------+----------------------------+----------+-----+-------------------------+----------------+
| name                  | key                        | disk     | ops | since                   | options        |
+-----------------------+----------------------------+----------+-----+-------------------------+----------------+
| _id_                  | {_id: 1}                   | 508.0 KB |   6 | 2026-11-22 10:32:18.399 |                |
| orderNo_1             | {orderNo: 1}               | 248.0 KB |   1 | 2026-11-22 10:32:18.517 | unique         |
| status_1_createdAt_-1 | {status: 1, createdAt: -1} | 232.0 KB |  32 | 2026-11-22 10:32:18.572 |                |
| ttl_createdAt         | {createdAt: 1}             | 232.0 KB |   0 | 2026-11-22 10:32:18.623 | ttl=315360000s |
+-----------------------+----------------------------+----------+-----+-------------------------+----------------+
4 rows in set

── 数据文件（dbPath 下，是这个节点上的：同一个集合在别的成员上文件名不一样） ──
+------------+-----------------------+--------------------------------------+
| kind       | name                  | file                                 |
+------------+-----------------------+--------------------------------------+
| collection |                       | collection-38-1853230862393517226.wt |
| index      | _id_                  | index-39-1853230862393517226.wt      |
| index      | orderNo_1             | index-40-1853230862393517226.wt      |
| index      | status_1_createdAt_-1 | index-43-1853230862393517226.wt      |
| index      | ttl_createdAt         | index-45-1853230862393517226.wt      |
+------------+-----------------------+--------------------------------------+
5 rows in set
```

最后一节是集合和各索引在 dbPath 下的文件（`$collStats` 里的 `uri` 去掉 `statistics:table:` 加上 `.wt`），不多发命令，文件名不截断。文件名是**这个节点上的**，别的成员上不一样；经 mongos 时多一列 `shard`，是各分片主节点上的文件。反过来按文件名找集合用 `mt.colls({file})`。

## mt.unusedIdx()：没被用过的索引

相当于 MySQL 的 `sys.schema_unused_indexes`：哪些索引一直没被查询用过，可以考虑删掉，省磁盘、省缓存、也让写入更快。

```js
mt.unusedIdx()              // 所有用户库（跳过 admin、local、config）
mt.unusedIdx('shop')        // 只看一个库，也可以传 db 对象
mt.unusedIdx({days: 30})    // 计数开始满 30 天的才算（默认 7）；0 = 刚建的也列
```

对每个集合执行 `$indexStats`，列出 `accesses.ops` 为 0、并且计数开始（`since`）已经满 7 天的索引，按磁盘占用从大到小排。刚建或者刚重启过的索引计数还不够，不列出来，只在表下面说一句“另有 N 个索引计数开始不到 7 天”。上面 `node` 是这些计数来自哪个节点，`uptime` 是 mongod 已经运行了多久。

| 列 | 说明 |
|---|---|
| `ns` / `index` / `key` | 库.集合、索引名、索引键 |
| `disk` | 索引占的磁盘空间，删掉能省下的就是这么多 |
| `since` | 从什么时候开始计数（mongod 启动或索引建好的时间） |
| `options` | `unique`、`ttl=秒`、`partial=条件`、`sparse`、`hidden`、`collation=语言`、`shardKey`（以分片键开头，分片要用，不能删） |

```
> mt.unusedIdx({days: 0})
-- every user db: each collection getIndexes() + aggregate([{$indexStats: {}}]) → accesses.ops = 0
  node: db1
uptime: 17s
+-------------+-----------------+---------------------+----------+-------------------------+----------------+
| ns          | index           | key                 | disk     | since                   | options        |
+-------------+-----------------+---------------------+----------+-------------------------+----------------+
| shop.orders | ttl_createdAt   | {createdAt: 1}      | 232.0 KB | 2026-11-23 01:29:31.539 | ttl=315360000s |
| shop.orders | customer.name_1 | {customer.name: 1}  | 168.0 KB | 2026-11-23 01:29:31.415 |                |
| shop.orders | status_1        | {status: 1}         | 116.0 KB | 2026-11-23 01:29:31.147 |                |
| shop.users  | email_1_name_1  | {email: 1, name: 1} |  20.0 KB | 2026-11-23 01:29:31.814 |                |
+-------------+-----------------+---------------------+----------+-------------------------+----------------+
4 rows in set
计数只是本节点 db1 的：只被从节点读用到的索引在这里也是 0 次，副本集每个成员都要各查一次
确认各成员都没用后，先 db.集合.hideIndex('名字') 观察一段时间，再 dropIndex
```

删之前先确认：

- **统计时间够不够长**：计数在 mongod 重启、索引重建后清零，所以按每个索引自己的 `since` 判断，默认要满 7 天。月报、年报这类偶尔才跑的查询，用 `{days: 30}` 甚至更长更稳。
- **每个成员都要看**：计数是每个节点自己的。读写分离时，从节点上的查询只记在从节点上，表下面会提示计数来自哪个节点，要连到每个成员上分别执行。经 mongos 时是各分片接到请求的那个节点（通常是主节点）的计数。
- **`unique` 索引**即使没被查询用过，也在保证唯一性，不能随便删；**`ttl` 索引**在负责过期删除，同样不能删。
- **分片键索引**（`options` 里的 `shardKey`）分片要用，删不掉。经 mongos 时从 `config.collections` 读分片键，在分片的 mongod 上从 `config.cache.collections` 读。
- 不确定的话，可以先 `db.orders.hideIndex('status_1')`（4.4 起）把它藏起来观察一段时间，查询变慢了再 `unhideIndex` 恢复，比直接删安全。表下面的最后一句按版本给出这条建议。
- `_id_` 索引删不掉，不列出来。

## mt.dupIdx()：冗余索引

相当于 MySQL 的 `sys.schema_redundant_indexes`：一个索引的键是另一个索引键的前缀（字段和方向都一样），比如 `{status: 1}` 能做的，`{status: 1, createdAt: -1}` 都能做，前者就是多余的。

```js
mt.dupIdx()          // 所有用户库（跳过 admin、local、config）
mt.dupIdx('shop')    // 只看一个库，也可以传 db 对象
```

| 列 | 说明 |
|---|---|
| `ns` / `index` / `key` | 冗余的那个索引 |
| `disk` | 它占的磁盘空间 |
| `coveredBy` / `coveredKey` | 能代替它的索引；有多个时取键最短的那个 |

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

为了不误报，这些情况不算冗余：

- 前缀索引是 `unique`、`ttl`、`partial`、`sparse`、`hidden` 的：它们有额外作用，或者本来就没在用。
- 长的那个索引是 `partial` 或 `sparse` 的：它不包含所有文档，代替不了。
- 两个索引的 collation 不一样，或者有 `text`、`2dsphere`、`hashed` 这类特殊索引。
- 方向不同的，如 `{d: -1}` 和 `{d: 1, e: 1}`。

删冗余索引前同样建议先 `hideIndex` 观察。

## mt.builds()：正在建的索引

相当于看 MySQL online DDL（`ALTER TABLE ... ADD INDEX`）的进度：大集合上建索引要很久，看它在哪个阶段、做到多少了。

```js
mt.builds()
```

执行的是 `$currentOp` 聚合（含空闲连接和内部线程），取出正在建索引的操作。

| 列 | 说明 |
|---|---|
| `ns` / `index` / `key` | 库.集合、索引名、索引键（一次建多个时用逗号分开） |
| `phase` | 阶段：`scanning collection` 扫描集合，`inserting keys from external sorter into index` 把排好序的键写进索引，`draining writes received during build` 补上建索引期间新写入的数据；老版本是 `background` 等 |
| `done` / `total` / `pct` | 当前阶段的进度；有的阶段没有进度，就是空的 |
| `secs` | 已经跑了多少秒 |
| `opid` / `client` | 操作 ID、发起建索引的客户端 |

```
> mt.builds()
-- db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}]) → msg /Index Build/ or command.createIndexes
+-------------+------------------------------+-----------------------------------+------------------------------------------+---------+---------+-------+------+------+---------------------+
| ns          | index                        | key                               | phase                                    | done    | total   | pct   | secs | opid | client              |
+-------------+------------------------------+-----------------------------------+------------------------------------------+---------+---------+-------+------+------+---------------------+
| shop.orders | customer.name_1_createdAt_-1 | {customer.name: 1, createdAt: -1} | inserting keys from external sorter i... | 1889840 | 3000000 | 63.0% |    4 | 1096 | 192.168.107.3:50336 |
+-------------+------------------------------+-----------------------------------+------------------------------------------+---------+---------+-------+------+------+---------------------+
1 row in set
```

- 4.4 起索引在后台线程里建，客户端那条 `createIndexes` 在旁边等着；两条合成一行显示。
- 只有客户端的 `createIndexes`、找不到建索引线程的，显示成 `等待中`：可能还没开始（比如在等锁），也可能已经建完、在等提交（4.4 起要等多数节点建完）。
- 想中途停掉：4.4 起用 `db.orders.dropIndex('索引名')`，之前的版本用 `db.killOp(opid)`。
- 副本集上主节点建完之后，从节点也要各自建一遍（4.4 起是同时建），要连到从节点上看它们的进度。

## mt.ttl()：TTL 索引

相当于查 MySQL 里定时清理数据的 EVENT（`information_schema.EVENTS`）：哪些集合会自动删过期数据，删得跟不跟得上。

```js
mt.ttl()                    // 所有库：TTL 索引和过期时间，加上 TTL 线程的状态
mt.ttl('shop')              // 只看一个库，也可以传 db 对象
mt.ttl({detail: true})      // 再逐个索引取最早的一条，算出超期多久
mt.ttl({interval: 60})      // 再隔 60 秒取一次 metrics.ttl，算整个实例每秒删了多少
```

上面几行是 TTL 后台线程的状态：`ttlMonitorEnabled` 是否在跑、`ttlMonitorSleepSecs` 每隔几秒扫一遍（默认 60），`passes` 扫了几遍、`deletedDocuments` 一共删了多少条（都是启动以来的累计；8.0 起还有 `subPasses`）。下面每个 TTL 一行。

**默认不再取各索引最早的一条**（之前的版本默认取）：TTL 索引多时，逐个 explain 和查询的开销会累积。要看 `oldest` / `overdueSecs` 用 `{detail: true}`。

| 列 | 说明 |
|---|---|
| `ns` | 库.集合 |
| `index` | TTL 索引名；时间序列集合显示 `(timeseries)`，聚簇集合显示 `(clustered)`（这两种的过期时间设在集合上，不在索引上） |
| `field` | 按哪个日期字段算过期 |
| `expireAfterSeconds` / `expire` | 过期时间，秒数和换算后的时长 |
| `oldest` | `detail` 时：这个字段最早的一条（顺着 TTL 索引取；先 explain，计划是有界的索引扫描才取） |
| `overdueSecs` | `detail` 时：最早那条已经超过过期时间多少秒 |
| `deleted/s` / `passes+` / `subPasses+` | `interval` 时（表头）：整个实例每秒删了多少，采样期间跑了几轮 |
| `options` | `partial=条件`、`hidden` |

下面是 MongoDB 7.0 上的 `shop` 库：TTL 线程先停着，有 3 万条 `sessions` 和一条 `carts` 已经过期。默认只列索引：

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
注意：默认不查各 TTL 索引最早的一条；要看 oldest、overdueSecs 用 mt.ttl({detail: true})（每个 TTL 索引先 explain，计划有界才查）
```

打开 TTL 线程后加 `detail: true, interval: 60`：`carts` 的 partial 索引合进过滤条件照样查到了最早的一条；`events` 的索引是 multikey（有一条的 `at` 是数组），按索引排序要读完整个日期范围，所以没查，最后写了原因。这 60 秒里 TTL 线程跑了一轮，删了 3 万条：

```
> mt.ttl('shop', {detail: true, interval: 60})
-- db.getSiblingDB('shop'): getCollectionInfos() + each getIndexes() → expireAfterSeconds; each TTL index: explain, then the oldest document through it; getParameter ttlMonitor*; serverStatus().metrics.ttl，间隔 60 秒采样两次，带 /s 的是每秒的量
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
注意：这些 TTL 索引没取最早的一条（会读太多）：shop.events.at_1 (multikey，要读完整个日期范围)
注意：deleted/s 是整个实例的删除速率，不能据此判断是哪个集合在删、哪个集合积压
```

- `overdueSecs` 正常应该在 TTL 线程的间隔（60 秒）左右或者是 0；明显更大，说明 TTL 删不过来（过期的数据太多）、或者线程没在跑（如上例 `ttlMonitorEnabled: false`）。字段的值不是日期的文档 TTL 不会删，`oldest` 也不算它们。
- `detail` 时每个 TTL 索引先 `explain('queryPlanner')`（不执行），计划是有界的索引扫描才取最早的一条：multikey 的索引不能按索引顺序排序，要读完整个日期范围（实测），不取；hidden 的不能 hint（4.4、8.0 实测），不取；带 `partialFilterExpression` 的用 `$and` 合进条件再取；时间序列和聚簇集合（过期设在集合上）留空。没取的在最后写出原因。
- `interval` 只多取一次 `serverStatus().metrics.ttl`，不重复遍历索引；`detail` 和 `interval` 一起用时，先遍历索引（`oldest` 是开始时的样子），再等够时间。`deleted/s` 是整个实例的删除速率，不能据此判断是哪个集合在删、哪个集合积压。增量是 0 就写 0，并说明这段时间没观察到删除，不代表没有积压或 TTL 线程卡住；`interval` 比 `ttlMonitorSleepSecs` 短时，这段时间可能一轮都没碰上，另有说明。
- 开销：列 TTL 索引要逐个集合看（L3，受压力保护、`maxColls`、`budgetMs` 限制）；`interval` 只多一次 `serverStatus`。
- 从节点不自己删，过期的文档跟着主节点的删除一起复制过来。

## mt.engine()：存储引擎状态

相当于 MySQL 的 `SHOW ENGINE INNODB STATUS`，看 WiredTiger 的缓存、驱逐、检查点和读写票据。执行的是 `db.serverStatus()`，读其中的 `wiredTiger`；默认间隔 1 秒采样两次，读写量和驱逐按每秒算。

```js
mt.engine()                     // 间隔 1 秒采样两次
mt.engine({interval: 5})        // 间隔 5 秒
mt.engine({interval: 0})        // 只取一次，显示启动以来的累计值
mt.engine('cache,checkpoint')   // 只看某几组
```

| 字段 | 说明 |
|---|---|
| `cache.max` / `used` / `dirty` / `updates` | 缓存上限、已用、脏数据、更新占用（4.4 起），括号里是占上限的比例 |
| `cache.read` / `written` | 读进缓存、从缓存写出的字节数 |
| `cache.evicted` / `appEvicted` | 驱逐的页面数；`appEvicted` 是处理请求的应用线程驱逐的，正常应该是 0 |
| `cache.aggressive` | 驱逐是否处于激进模式 |
| `checkpoint.*` | 检查点次数、是否正在做（8.0 起没有这项）、最近一次 / 最长 / 平均耗时（毫秒） |
| `historyStore.disk` | 历史存储占的磁盘（4.4 起），长事务、快照读会让它变大 |
| `tickets.read` / `write` | 读写票据：在用 / 总数；7.0 起总数会自动调整 |
| `journal.syncs` / `written` | 日志刷盘次数、写入的字节数 |
| `disk.read` / `written` | 存储引擎读写磁盘的字节数 |
| `handles.data` / `files` | 打开的数据句柄数、文件数 |
| `thresholds.used` / `dirty` / `updates` / `checkpoint` | 提示用的阈值和来源：`CONFIGURED`（读到的配置，不保证就是生效的值）、`VERSION_DEFAULT`（没读到配置时按版本推定的默认值）、`TOOL_THRESHOLD`（MongoTab 自己的判断线） |

下面是 MongoDB 7.0、缓存只有 256 MB、一直在批量写入的实例：应用线程也在驱逐页面，倒数第二行提示了这一点；`thresholds` 是提示用的阈值，这里没设过，都是按版本推定的默认值。

```
> mt.engine()
-- db.serverStatus().wiredTiger，间隔 1 秒采样两次，带 /s 的是每秒的量
            cache.max: 256.0 MB
           cache.used: 170.0 MB (66.4%)
          cache.dirty: 23.5 MB (9.2%)
        cache.updates: 22.7 MB (8.9%)
         cache.read/s: 14.2 KB
      cache.written/s: 93.7 MB
      cache.evicted/s: 575.6
   cache.appEvicted/s: 13.8
     cache.aggressive: false
     checkpoint.count: 0
   checkpoint.running: false
    checkpoint.lastMs: 0
     checkpoint.maxMs: 0
    historyStore.disk: 0 B
         tickets.read: 0 / 10
        tickets.write: 1 / 10
      journal.syncs/s: 7.9
    journal.written/s: 5.3 MB
          disk.read/s: 15.8 KB
       disk.written/s: 7.2 MB
         handles.data: 25
        handles.files: 16
      thresholds.used: 95% VERSION_DEFAULT
     thresholds.dirty: 20% VERSION_DEFAULT
   thresholds.updates: 10% VERSION_DEFAULT，eviction_dirty_trigger 的一半
thresholds.checkpoint: 60s TOOL_THRESHOLD
注意：应用线程每秒驱逐 13.8 个页面：缓存压力大，请求在帮着腾地方，花的时间算在请求自己的耗时里；延迟有没有上去看 mt.latency()
注意：VERSION_DEFAULT 是没读到显式配置时，按版本推定的 WiredTiger 默认值（3.6～8.0 各版本的源码核对过）
```

- 这些情况会在最后提示：缓存、脏数据、更新（4.4 起）到了 WiredTiger 的驱逐触发线（`eviction_trigger`、`eviction_dirty_trigger`、`eviction_updates_trigger`，默认 95%、20%、dirty 的一半），到了以后处理请求的线程可能要帮忙驱逐，读写可能变慢；采样期间应用线程驱逐了页面；最近一次检查点超过 60 秒（默认的检查点间隔）。
- 阈值来源依次看：运行时 `setParameter` 的 `wiredTigerEngineRuntimeConfig`（只保留最后一次的字符串）；启动配置字符串（`getCmdLineOpts` 的 `storage.wiredTiger.engineConfig.configString`）和 6.0 起的 `wiredTigerEvictionDirtyMaxGB`，两处都设了且不同时都列出来，不说哪个生效。都读到了、都没设、版本是 3.6～8.0 的正式版本时是 `VERSION_DEFAULT`（各版本的 WiredTiger 源码核对过）；读不到或版本没核对过时是 `TOOL_THRESHOLD`。大于 100 的配置值是字节数（可带 `k` / `m` / `g` 等后缀），换算成占缓存上限的比例。`CONFIGURED` 是读到的配置，不保证就是现在生效的值。
- 到了触发线只说明到了阈值：应用线程实际驱逐了多少页看 `appEvicted`，请求有没有因此变慢看 `mt.latency()`。
- 带 `/s` 的是两次采样的差除以间隔；`{interval: 0}` 时没有 `/s`，是启动以来的累计值。
- 8.0 起检查点的统计挪到了 `wiredTiger.checkpoint`，票据挪到了 `serverStatus().queues.execution`，这两处都已经按版本处理。
- 只能连 mongod；mongos 上没有存储引擎，只打印一行说明。`mt.status()` 里也有缓存的三项，`mt.cache()` 看各集合占了多少缓存。

## mt.mem()：内存都花在哪

相当于 MySQL 的 `sys.memory_global_by_current_bytes`：mongod 的常驻内存（RSS）分成几部分，各占多少。常驻内存比缓存上限大很多、容器快被 OOM 杀掉时，先看这个。

```js
mt.mem()
```

上面几行：`memory` 机器内存，`memLimit` 容器限制了内存时的上限，`limitMinusResident` 容器限制减常驻内存（看得到限制时才有），`resident` 常驻内存和 `cacheMax` 缓存上限（括号里是占可用内存的比例），`virtual` 虚拟内存，`connections` 当前连接数。下面的表把常驻内存分成：

| 行 | 说明 |
|---|---|
| `WiredTiger cache` | 缓存里现在的数据；`detail` 里是占缓存上限的比例和脏数据的比例 |
| `other in use` | mongod 分配了、但不在缓存里的内存：连接、查询执行、排序 / 聚合、索引构建、元数据等；8.0 起还列出计划缓存 |
| `tcmalloc free` | 已经释放、但内存分配器 tcmalloc 还留着备用的内存：页堆加各级缓存 |
| `outside tcmalloc` | 常驻内存减去上面几项：线程栈、程序代码、分配器的元数据等 |
| `released to OS` | tcmalloc 已经还给系统的内存，不占物理内存，不算比例 |

`share` 是占常驻内存的比例。

下面是 MongoDB 7.0、容器限制 6 GB 内存，灌了约 2.4 GB 数据之后：常驻内存九成是缓存；`limitMinusResident` 是 6 GB 减常驻内存，最后一行提示它不是可用内存。

```
> mt.mem()
-- db.serverStatus({tcmalloc: 1}) → mem, tcmalloc, wiredTiger.cache, connections; hostInfo
            memory: 15.7 GB
          memLimit: 6.0 GB
limitMinusResident: 3.9 GB（容器限制 6.0 GB − 常驻 2.1 GB）
          resident: 2.1 GB (35.4%)
           virtual: 2.5 GB
          cacheMax: 2.5 GB (41.7%)
       connections: 5

── 常驻内存的去向 ──
+------------------+----------+-------+------------------------------------------+
| part             | size     | share | detail                                   |
+------------------+----------+-------+------------------------------------------+
| WiredTiger cache |   1.9 GB | 90.7% | 占上限 77.1%，脏数据 2.5%                |
| other in use     |      0 B |  0.0% | 连接 5 个、查询、排序 / 聚合、索引构建等 |
| tcmalloc free    | 168.6 MB |  7.8% | 页堆 155.9 MB，各级缓存 12.8 MB          |
| outside tcmalloc |  69.1 MB |  3.2% | 线程栈、程序代码、分配器元数据等         |
| released to OS   |  36.0 KB |       | 已还给系统，不占物理内存                 |
+------------------+----------+-------+------------------------------------------+
5 rows in set
注意：limitMinusResident 不是系统实际可用的内存：同一个容器里还可能有别的进程和页缓存，内存也可能被别的东西占着
```

- 执行的是 `serverStatus({tcmalloc: 1})` 和 `hostInfo`。8.0 起用的是新版 tcmalloc，字段名不同，这里都换算成同样几项。
- 可用内存：容器限制了内存时按限制算，否则按机器内存；3.6、4.0 看不到容器的限制（4.2 起看得到），`memLimit` 等于机器内存不说明一定没有限制。
- `limitMinusResident` 只在看得到容器限制时显示，不是系统实际可用的内存：同一个容器里还有别的进程和页缓存；看不到限制时不按机器内存算剩余。
- 这些情况会在最后提示：常驻内存超过可用内存的 80%；缓存上限超过可用内存的 80%；脏数据超过缓存上限的 20%（MongoTab 自己的判断线，实际的驱逐阈值看 `mt.engine()`）；tcmalloc 留着超过 1 GB、且超过常驻内存 20% 的空闲；缓存以外的分配超过 1 GB、且超过常驻内存的一半。
- mongos 上没有 WiredTiger 缓存，只有后面几行。各集合占了多少缓存看 `mt.cache()`。

## mt.cache()：谁占着缓存

相当于 MySQL 的 `sys.innodb_buffer_stats_by_table`：WiredTiger 缓存被哪些集合占着。

```js
mt.cache()          // 所有库
mt.cache('shop')    // 只看一个库，也可以传 db 对象
```

上面几行来自 `serverStatus().wiredTiger.cache`：`used` 已用（括号里是占上限的比例），`max` 上限（默认是内存减 1 GB 后的一半，至少 256 MB），`dirty` 还没写回磁盘的数据。表格对每个集合执行 `$collStats`，读 `wiredTiger.cache['bytes currently in the cache']`。

| 列 | 说明 |
|---|---|
| `ns` | 库.集合 |
| `cached` | 数据加索引在缓存里占了多少 |
| `dataCached` / `indexCached` | 其中数据、索引各占多少 |
| `share` | 占已用缓存的比例 |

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
| shop.system.profile       | 11.7 KB |    11.7 KB |         0 B |  0.0% |
| config.system.indexBuilds |  6.2 KB |     4.5 KB |      1.7 KB |  0.0% |
| local.startup_log         |  4.7 KB |     3.5 KB |      1.2 KB |  0.0% |
+---------------------------+---------+------------+-------------+-------+
6 rows in set  (共 25 行，只显示前 6 行)
以上集合在缓存里合计 32.8 MB，占已用缓存的 96.0%
```

- 缓存里放的是解压后的数据，所以一个集合占的缓存可能比它的磁盘文件还大。
- 各集合加起来会比 `used` 少一点，差的是 WiredTiger 自己的元数据等。
- 要对每个集合执行一次 `$collStats`，集合很多（上千个）时会慢，可以用 `mt.cache('shop')` 只看一个库。
- 只能连 mongod 执行，mongos 上没有缓存数据。
- `dirty` 长时间超过上限的 20% 左右，说明写入压力大、来不及写回磁盘。
