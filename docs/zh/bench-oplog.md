# 大 oplog 上读历史的压测（2026-12-03）

**中文** | [English](../en/bench-oplog.md) · [← 兼容性测试](testing.md)

看 `mt.elections({history: true, hours: 0})`（扫整个 oplog）和 `mt.hot({history: true})`（读最近一段 oplog）在 3 GB 的 oplog 上要多久、服务端扫多少条、客户端占多少内存、游标有没有留下。见 issue #140。脚本在 `test/bench/`：

```bash
bash test/bench/oplog.sh mongo:4.0 "mongo:4.0 mongo:6.0.4" bench-out/oplog-4.0 3072
bash test/bench/oplog.sh mongo:8.0.4 mongo:8.0.4 bench-out/oplog-8.0.4 3072
```

## 结论

- **`mt.elections({history: true, hours: 0})`**：扫完 3 GB（约 20 万条）要 1.2～10 秒，同一台上前后几次能差好几倍（缓存冷热）。默认的 `maxTimeMS`（10 秒）在 8.0.4 上第一次就超时了：按设计不列出任何一任，写明原因，游标也关掉了。实现不改；`hours` 默认 24 小时，只有明确写 `hours: 0` 才扫整个 oplog，帮助里已经写了这是 L4。
- **`mt.hot({history: true})` 在 3.6～4.2 上投影没有生效**：要跳到起点，find 带了 `oplogReplay: true`，而这几个版本上带了它服务端就**不按投影返回**，每条 oplog 原样传回。区间里有 60 个 10 MB 的文档时，4.0 上客户端峰值从 41 MB 涨到 915 MB（老 `mongo`）、从 537 MB 涨到 2034 MB（mongosh 1.8.0）；8.0.4 上同样的数据只涨 37 MB。已经改了，见最后一节。
- **游标**：所有运行前后 `metrics.cursor.open.total` 都是 0，包括超时停下的那一次。

## 环境和方法

- OrbStack 上的 Docker：10 核、16 GB。单节点副本集，`--oplogSize 3072 --wiredTigerCacheSizeGB 1`，所以 oplog 比缓存大得多。
- 灌数据（`oplog-fill.js`）：对 1000 个文档做 `$set`，每次写一个 16 KB 的随机字符串，一半落在 10 个热点文档上，直到 oplog 写满一圈。集合本身一直很小，oplog 是 3 GB。
- 每次测量都是一个新起的 shell（`oplog-run.js`），记下：执行时间、服务端 `metrics.queryExecutor.scannedObjects` 的增量、执行前后打开的游标数、shell 进程的峰值内存（`/proc/self/status` 的 VmHWM，加载 mongotab.js 之后和执行之后各取一次）。
- `mt.elections()`：默认 `maxTimeMS` 和 `maxTimeMS: 0` 各跑 3 次，按顺序跑，所以第一次常常是冷的。
- `mt.hot()`：先插入 60 个 10 MB 的文档，再做 256 MB 的更新，`seconds` 覆盖到第一个大文档。对照：同一个区间不带投影、一批一批地读（不留在内存里），算一共传回多少字节。
- mongosh 刚启动的峰值内存就有 520～600 MB，是 mongosh 自己的，只看执行前后的差。

## mt.elections({history: true, hours: 0})

| 服务端 | 客户端 | oplog 条数 | 默认 maxTimeMS（10 秒） | `maxTimeMS: 0` | 扫描条数 | 客户端内存增加 |
|---|---|---|---|---|---|---|
| 4.0.28 | 老 `mongo` 4.0 | 207,508 | 9718、7725、1525 ms | 1256、1263、1251 ms | 全部 | 0 |
| 4.0.28 | mongosh 1.8.0 | 207,508 | 4344、4655、4576 ms | 3843、1591、3544 ms | 全部 | ≤ 3 MB |
| 8.0.4 | mongosh 2.x | 191,084 | **10186 ms（超时）**、6512、9366 ms | 3706、4316、3721 ms | 全部 | ≤ 3 MB |

- 超时的那一次输出：“扫 oplog 超过了 maxTimeMS（10000 ms），没有列出：缩小 hours，或者到从节点上加大 maxTimeMS”。从旧往新扫，超时时扫到的是较早的几任，所以不列出，免得被当成最近的。
- 时间范围短时只看那一段：`hours: 0.02`（1.2 分钟、区间里只有几条空操作）在 4.0 和 8.0.4 上都只扫了 8～9 条，44～60 ms。
- 匹配的只有“new primary”这种很小的空操作，所以 3.6～4.2 上投影不生效对它没有影响。

## mt.hot({history: true})

区间里约 1.75 万条 oplog（60 个 10 MB 的插入加 1.65 万次 16 KB 的更新），原样一共 861 MB。

| 服务端 | 客户端 | 执行时间 | 客户端峰值（前 → 后） | 对照：不带投影、不留在内存里 |
|---|---|---|---|---|
| 4.0.28 | 老 `mongo` 4.0 | 6311 ms | 41 → **915 MB** | 41 → 906 MB |
| 4.0.28 | mongosh 1.8.0 | 6946 ms | 537 → **2034 MB** | 521 → 567 MB |
| 8.0.4 | mongosh 2.x | 4826 ms | 552 → 589 MB | 551 → 681 MB |

4.0 上 `mt.hot()` 比不带投影的对照还多：读到的每一批都留在数组里，到读完才处理，而投影没生效，留下的就是 861 MB 的原文。`maxEntries`（默认 5 万条）限得住条数，限不住每条的大小：5 万条 16 MB 的 oplog 理论上可以到几百 GB。

## 3.6～4.2 上 oplogReplay 不做投影

同一段 oplog、同样的投影（只要 `ts`、`op`、`ns`、`o._id`、`o2._id`），带不带 `oplogReplay: true`：

| 版本 | 带 oplogReplay | 不带 |
|---|---|---|
| 3.6.23 | 50 条 849 KB，`o` 整个传回 | 50 条 3.7 KB |
| 4.0.28 | 2502 条 24 MB | 2502 条 193 KB |
| 4.2.24 | 50 条 829 KB | 50 条 3.7 KB |
| 4.4.30 | 50 条 3.7 KB | 50 条 3.7 KB |
| 8.0.4 | 1504 条 115 KB | 1504 条 115 KB |

4.4 起服务端忽略这个参数，自己判断要不要跳到起点，投影照常。

## 改法：3.6～4.2 上的 mt.hot({history: true})

4.0 上读最近 2502 条（oplog 共 23,010 条）的几种做法：

| 做法 | 传回 | 服务端扫描 |
|---|---|---|
| find 带 `oplogReplay`（现在） | 24 MB | 2503 条 |
| find 或 aggregate 不带 `oplogReplay` | 193 KB | 23,010 条（整个 oplog） |
| 从新往旧按 `$natural: -1` 读、不带过滤，读到起点之前就停、关掉游标 | 231 KB | 3000 条（区间加最后一批） |

最后一种在 4.0 和 8.0.4 上都是投影生效、只多扫一批，所以 3.6～4.2 上的 `mt.hot({history: true})` 改成了这样读；读到 `maxEntries` 时留下的是最新的那些，覆盖时间写成从最早读到的一条到现在。4.4 起照旧正着读。`mt.elections()` 的过滤条件只匹配很小的空操作，不用改。

改了之后在 4.0 上重跑上面 `mt.hot()` 那一组（同样 60 个 10 MB 的文档加 1.65 万次更新）：

| 客户端 | 客户端峰值（前 → 后） | 执行时间 | 服务端扫描 |
|---|---|---|---|
| 老 `mongo` 4.0 | 41 → 57 MB（原来 915 MB） | 2957 ms（原来 6311） | 18,001 条（区间 17,564 条加最后一批） |
| mongosh 1.8.0 | 540 → 682 MB（原来 2034 MB） | 3423 ms（原来 6946） | 18,001 条 |

compat.js 的 `mt.hot history newest first` 在每个版本上都按这种读法跑一次：8 个 1 MB 的文档在区间里，服务端传回的字节数（`network.bytesOut` 的增量）要小于 4 MB，读到 `maxEntries` 时留下最新的，游标关掉；同时确认正着读带 `oplogReplay` 时 3.6～4.2 传回超过 8 MB、4.4 起小于 4 MB。
