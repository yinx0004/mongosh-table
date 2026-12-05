# MongoTab

[![release](https://img.shields.io/github/v/release/yinx0004/mongosh-table)](https://github.com/yinx0004/mongosh-table/releases/latest)
[![license](https://img.shields.io/github/license/yinx0004/mongosh-table)](LICENSE)
[![compat](https://github.com/yinx0004/mongosh-table/actions/workflows/compat.yml/badge.svg)](https://github.com/yinx0004/mongosh-table/actions/workflows/compat.yml)
[![shell](https://img.shields.io/badge/shell-mongosh%201.x%20%7C%202.x%20%7C%20legacy%20mongo-47A248?logo=mongodb&logoColor=white)](docs/zh/install.md#老的-mongo-shell)
[![MongoDB](https://img.shields.io/badge/MongoDB-3.6%20%7C%204.0%20%7C%204.2%20%7C%204.4%20%7C%205.0%20%7C%206.0%20%7C%207.0%20%7C%208.0-47A248?logo=mongodb&logoColor=white)](https://github.com/yinx0004/mongosh-table/actions/workflows/compat.yml)
[![platform](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey)](#兼容性)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](mongotab.js)

**中文** | [English](README.en.md)

**Read-only diagnostics for MongoDB, right in your shell.**

MongoTab 在 mongosh 里把查询结果排成 MySQL 风格的表格 / `\G` 竖排，不改变你写 MongoDB 命令的方式；另带一组只读的 DBA 命令，对应 MySQL 的 `SHOW ...`。单个 JS 文件，无依赖，MongoDB 5.0 及更早版本自带的老 `mongo` shell 也能用。

**零侵入**：只新增 `t`、`g`、`mt` 三个全局函数（名字被占用就跳过，改用 `mongotab.xxx`）。
不改 mongosh 的对象、prototype、`.mongoshrc` 或任何配置，退出会话即失效。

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

## 快速开始

`mongotab.js` 放在**运行 mongosh 的机器**上（你的电脑或跳板机）；连接远程 MongoDB 时，服务器上不用放任何东西。

```bash
curl -fLO https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js
```

```powershell
# Windows（PowerShell）
Invoke-WebRequest -Uri https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js -OutFile mongotab.js
```

```bash
# 连接时一起加载；连接地址要写在 .js 文件前面
mongosh "mongodb://user@host:27017/admin" /path/to/mongotab.js --shell
```

```js
// 已连上后；load() 不认 ~，要写完整路径
load('/path/to/mongotab.js')
```

生产上建议用固定的版本：把链接里的 `latest/download` 换成 `download/v1.0.2` 这样的版本号，每个版本页面上都列了 SHA-256。跳板机连不了外网、Windows 路径、老的 `mongo` shell、MongoDB 4.0 见[安装和加载](docs/zh/install.md)。

## 用法速查

```js
t(db.orders.find({status: 'PAID'}))          // 表格，太宽自动改竖排
g(db.orders.findOne())                       // 竖排，相当于 \G
t(db.orders.find(), 'orderNo,customer,amount')   // 选列；customer = customer.* 全部
t(db.orders.find(), {exclude: 'items,raw.*'})    // 排除列
t(db.orders.find(), {limit: 200})                // 默认最多 50 行
t(db.orders.find(), {tz: '+08:00'})              // 本次按东八区显示时间
mt.csv(db.orders.find(), 'orderNo,amount')      // 输出 CSV，贴进 Excel
mt.config({tz: 'Asia/Shanghai', maxCol: 60})    // 改本会话默认值
mt.check()                                      // 一键体检：常见问题汇成一张表
mt.cmds()                                       // 按类别列出全部 DBA 命令
mt.help('ps')                                   // 某个命令的详细用法、选项和输出的每一列
```

选项、时区、CSV、显示约定和环境变量见[用法](docs/zh/usage.md)。

## 命令一览

都是只读的。每个命令先打印它实际执行的 MongoDB 命令，选项和 `t()` 通用；共同的约定见 [DBA 常用命令](docs/zh/commands.md)。“开销”是这个命令会对实例做多少事，见下一节。“适用”是能连到哪里执行：全部 = 单机、副本集成员、mongos 都可以；mongod = 单机或副本集成员，不能经 mongos；带 \* 的在 mongos 上只看这个 mongos 自己。见[适用的部署](docs/zh/commands.md#适用的部署runson)。

**[运行状态](docs/zh/activity.md)**

| 命令 | 看什么 | 开销 | 适用 |
|---|---|---|---|
| [`mt.check()`](docs/zh/activity.md#mtcheck一键体检) | 一键体检 | L3 (quick L2) | mongod |
| [`mt.ps()`](docs/zh/activity.md#mtps正在执行的操作) | 正在执行的操作 | L2 | 全部 |
| [`mt.cursors()`](docs/zh/activity.md#mtcursors打开着的游标) | 打开着的游标 | L2 | 全部 |
| [`mt.top()`](docs/zh/activity.md#mttop各集合读写耗时) | 各集合读写耗时 | L1 | mongod |
| [`mt.latency()`](docs/zh/activity.md#mtlatency读写延迟) | 读写延迟 | L3 (quick L1) | 全部 |
| [`mt.locks()`](docs/zh/activity.md#mtlocks谁在等锁) | 谁在等锁 | L2 | mongod |
| [`mt.waits()`](docs/zh/activity.md#mtwaits各种等待) | 各种等待 | L2 | mongod |
| [`mt.conflicts()`](docs/zh/activity.md#mtconflicts写冲突) | 写冲突 | L2 | mongod |
| [`mt.hot()`](docs/zh/activity.md#mthot热点) | 热点 | L2 (history L3) | 全部 |
| [`mt.txns()`](docs/zh/activity.md#mttxns未提交的事务) | 未提交的事务 | L2 | 全部 |

**[慢查询和执行计划](docs/zh/queries.md)**

| 命令 | 看什么 | 开销 | 适用 |
|---|---|---|---|
| [`mt.slow()`](docs/zh/queries.md#mtslow慢查询) | 慢查询 | L2 | mongod |
| [`mt.profile()`](docs/zh/queries.md#mtprofileprofiler-设置) | profiler 设置 | L2 | mongod |
| [`mt.digest()`](docs/zh/queries.md#mtdigest慢操作汇总) | 慢操作汇总 | L2 | mongod |
| [`mt.qstats()`](docs/zh/queries.md#mtqstats查询效率) | 查询效率 | L1 | mongod |
| [`mt.cmdstats()`](docs/zh/queries.md#mtcmdstats命令分布) | 命令分布 | L1 | 全部\* |
| [`mt.bigops()`](docs/zh/queries.md#mtbigops搬运大量数据的读写) | 搬运大量数据的读写 | L2 (history L3) | mongod |
| [`mt.explain()`](docs/zh/queries.md#mtexplain执行计划) | 执行计划 | L2 (analyze L4) | 全部 |
| [`mt.explainLog()`](docs/zh/queries.md#mtexplainlog对慢日志里的查询做-explain) | 对慢日志里的查询做 explain | L2 (analyze L4) | 全部 |
| [`mt.logQuery()`](docs/zh/queries.md#mtlogquery把慢日志转成查询语句) | 把慢日志转成查询语句 | L0 | 全部 |
| [`mt.planCache()`](docs/zh/queries.md#mtplancache计划缓存) | 计划缓存 | L2 | 全部 |

**[复制和分片](docs/zh/replication.md)**

| 命令 | 看什么 | 开销 | 适用 |
|---|---|---|---|
| [`mt.repl()`](docs/zh/replication.md#mtrepl副本集状态) | 副本集状态 | L2 | 副本集 |
| [`mt.rsconf()`](docs/zh/replication.md#mtrsconf副本集配置) | 副本集配置 | L1 | 副本集 |
| [`mt.elections()`](docs/zh/replication.md#mtelections选举和换主) | 选举和换主 | L2 (history L3, history, hours: 0 L4) | 副本集 |
| [`mt.concern()`](docs/zh/replication.md#mtconcern读写关注的各层) | 读写关注的各层 | L2 | 全部 |
| [`mt.flow()`](docs/zh/replication.md#mtflowflow-control) | flow control | L2 | 副本集 |
| [`mt.initialSync()`](docs/zh/replication.md#mtinitialsync初始同步的进度) | 初始同步的进度 | L2 | 副本集 |
| [`mt.oplog()`](docs/zh/replication.md#mtoplogoplog-窗口) | oplog 窗口 | L2 | 副本集 |
| [`mt.shards()`](docs/zh/replication.md#mtshards分片集群) | 分片集群 | L3 ('db' L2) | mongos |
| [`mt.balancer()`](docs/zh/replication.md#mtbalancer均衡器和块迁移) | 均衡器和块迁移 | L2 | mongos |

**[存储、索引和内存](docs/zh/storage.md)**

| 命令 | 看什么 | 开销 | 适用 |
|---|---|---|---|
| [`mt.dbs()`](docs/zh/storage.md#mtdbs各库大小) | 各库大小 | L2 | 全部 |
| [`mt.colls()`](docs/zh/storage.md#mtcolls各集合大小) | 各集合大小 | L3 | 全部 |
| [`mt.desc()`](docs/zh/storage.md#mtdesc集合的字段结构) | 集合的字段结构 | L3 | 全部 |
| [`mt.bigdocs()`](docs/zh/storage.md#mtbigdocs集合里的大文档) | 集合里的大文档 | L3 | 全部 |
| [`mt.frag()`](docs/zh/storage.md#mtfrag可回收的磁盘空间) | 可回收的磁盘空间 | L3 | 全部 |
| [`mt.idx()`](docs/zh/storage.md#mtidx索引) | 索引 | L2 | 全部 |
| [`mt.unusedIdx()`](docs/zh/storage.md#mtunusedidx没被用过的索引) | 没被用过的索引 | L3 | 全部 |
| [`mt.dupIdx()`](docs/zh/storage.md#mtdupidx冗余索引) | 冗余索引 | L3 | 全部 |
| [`mt.builds()`](docs/zh/storage.md#mtbuilds正在建的索引) | 正在建的索引 | L2 | 全部 |
| [`mt.ttl()`](docs/zh/storage.md#mtttlttl-索引) | TTL 索引 | L3 | 全部 |
| [`mt.engine()`](docs/zh/storage.md#mtengine存储引擎状态) | 存储引擎状态 | L1 | mongod |
| [`mt.mem()`](docs/zh/storage.md#mtmem内存都花在哪) | 内存都花在哪 | L1 | 全部\* |
| [`mt.cache()`](docs/zh/storage.md#mtcache谁占着缓存) | 谁占着缓存 | L3 | mongod |

**[实例、连接和用户](docs/zh/server.md)**

| 命令 | 看什么 | 开销 | 适用 |
|---|---|---|---|
| [`mt.status()`](docs/zh/server.md#mtstatus关键指标) | 关键指标 | L1 | 全部\* |
| [`mt.host()`](docs/zh/server.md#mthost机器和进程信息) | 机器和进程信息 | L1 | 全部\* |
| [`mt.vars()`](docs/zh/server.md#mtvars运行参数) | 运行参数 | L1 | 全部\* |
| [`mt.conns()`](docs/zh/server.md#mtconns连接来源) | 连接来源 | L2 (all L3) | 全部\* |
| [`mt.pool()`](docs/zh/server.md#mtpool连出去的连接池) | 连出去的连接池 | L1 | 全部\* |
| [`mt.users()`](docs/zh/server.md#mtusers用户和自定义角色) | 用户和自定义角色 | L2 | 全部 |
| [`mt.log()`](docs/zh/server.md#mtlog最近的日志) | 最近的日志 | L2 | 全部\* |

## 生产上的保护

MongoTab 是给出事的生产实例用的，所以命令本身要安全：

- **只读**：不改任何设置，`mt.slow()` 也不会打开 profiler。`mt.explain()` / `mt.explainLog()` 默认只取执行计划，`{analyze: true}` 才执行一遍查询；带 `$out` / `$merge` 的不 explain。CI 在每个版本上打开命令日志，按服务端日志检查每个命令发出的都是只读命令。
- **开销等级**：L0 纯客户端，L1 实例级的轻量状态，L2 有界的诊断读取，L3 逐个集合遍历、oplog 历史、文档抽样（有上限），L4 可能大范围扫描。见[开销等级](docs/zh/commands.md#开销等级cost)。
- **压力保护**：执行 L3 / L4 之前先看 `serverStatus` 的缓存、脏数据、读写票据、等锁队列、连接数。有 CRIT，或者看不出压力时，能降级的降级，不能的不执行，开头写明；加 `{ignorePressure: true}` 才照样执行。见[压力保护](docs/zh/commands.md#压力保护)。
- **有上限**：要读票据的命令和 `$currentOp` 都带 `maxTimeMS`（默认 10 秒）；逐个集合的命令默认最多 1000 个集合、30 秒，打开的文件接近上限的 80% 时停下。
- **不让写入排队**：4.4 之前 `profile` 命令要拿库锁，读之前先确认库上没有占着写锁的操作。
- **输出安全**：数据里的控制字符（ESC 等，字段名里的也一样）显示成转义，终端不会执行；showCmd 里的库名、集合名是正确的 JS 字面量；CSV 对可能被当成公式的字符串加 `'`（见[导出 CSV](docs/zh/usage.md#导出-csvmtcsv)）。
- **权限**：需要监控类权限，如 `clusterMonitor` 角色；权限不够时打印一行说明，不抛异常。

## 兼容性

每个 PR 和每次推送到 main 都在 GitHub Actions 里连真实的数据库测（单节点副本集），另有分片集群、认证、初始同步等专门的测试，见[兼容性测试](docs/zh/testing.md)。

| MongoDB | CI 里测的 shell |
|---|---|
| 3.6、4.2 | 老 `mongo` |
| 4.0 | mongosh 1.8.0、1.10.6；老 `mongo`（mongosh 2.x 连不了 4.0，见 [MongoDB 4.0](docs/zh/install.md#mongodb-40)） |
| 4.4、5.0 | mongosh 1.8.0、2.x；老 `mongo` |
| 6.0、7.0、8.0 | mongosh 1.8.0、2.x |

老的 `mongo` shell 里时区名、颜色、终端宽度有几点不同，见[老的 mongo shell](docs/zh/install.md#老的-mongo-shell)。Linux、macOS、Windows 上都能用；Windows 上建议用 Windows Terminal。

## 文档

| | |
|---|---|
| [安装和加载](docs/zh/install.md) | 下载、校验、加载、连接远程、老的 mongo shell、MongoDB 4.0 |
| [用法](docs/zh/usage.md) | `t()` / `g()`、选列、行数、时区、CSV、选项一览、`mt.config()`、显示约定、环境变量 |
| [DBA 常用命令](docs/zh/commands.md) | `mt.cmds()`、所有命令的共同约定、开销等级、压力保护 |
| [运行状态](docs/zh/activity.md) | `mt.check()`、操作、游标、锁、等待、写冲突、热点、事务 |
| [慢查询和执行计划](docs/zh/queries.md) | 慢查询、profiler、汇总、explain、计划缓存 |
| [复制和分片](docs/zh/replication.md) | 副本集状态和配置、选举、读写关注、flow control、初始同步、oplog、分片、均衡器 |
| [存储、索引和内存](docs/zh/storage.md) | 库和集合大小、字段结构、碎片、索引、TTL、存储引擎、内存、缓存 |
| [实例、连接和用户](docs/zh/server.md) | 关键指标、机器信息、运行参数、连接来源、连接池、用户、日志 |
| [兼容性测试](docs/zh/testing.md) | CI 矩阵、只读审计、本地怎么跑测试 |

在 shell 里：`mt.help()` 看用法和选项，`mt.cmds()` 看全部命令，`mt.help('名字')` 看某个命令的详细说明。

## License

[MIT](LICENSE) © 2026 Sherry Yin
