# MongoTab

[![release](https://img.shields.io/github/v/release/yinx0004/mongosh-table)](https://github.com/yinx0004/mongosh-table/releases/latest)
[![license](https://img.shields.io/github/license/yinx0004/mongosh-table)](LICENSE)
[![compat](https://github.com/yinx0004/mongosh-table/actions/workflows/compat.yml/badge.svg)](https://github.com/yinx0004/mongosh-table/actions/workflows/compat.yml)
[![shell](https://img.shields.io/badge/shell-mongosh%201.x%20%7C%202.x%20%7C%20legacy%20mongo-47A248?logo=mongodb&logoColor=white)](#老的-mongo-shell)
[![MongoDB](https://img.shields.io/badge/MongoDB-3.6%20%7C%204.0%20%7C%204.2%20%7C%204.4%20%7C%205.0%20%7C%206.0%20%7C%207.0%20%7C%208.0-47A248?logo=mongodb&logoColor=white)](https://github.com/yinx0004/mongosh-table/actions/workflows/compat.yml)
[![platform](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey)](#兼容性)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](mongotab.js)

**中文** | [English](README.en.md)

**Read-only diagnostics for MongoDB, right in your shell.**

MongoTab 在 mongosh 里把查询结果排成 MySQL 风格的表格 / `\G` 竖排，不改变你写 MongoDB 命令的方式。单个 JS 文件，无依赖。
MongoDB 5.0 及更早版本自带的老 `mongo` shell 也能用（v0.2.0 起），见[老的 mongo shell](#老的-mongo-shell)。

**零侵入**：只新增 `t`、`g`、`mt` 三个全局函数（名字被占用就跳过，改用 `mongotab.xxx`）。
不改 mongosh 的对象、prototype、`.mongoshrc` 或任何配置，退出会话即失效。

## 下载

只有一个文件 `mongotab.js`，放到**运行 mongosh 的机器**上（你的电脑或跳板机），哪个目录都行。连接远程 MongoDB 时，服务器上不用放任何东西，见[连接远程 MongoDB](#连接远程-mongodb)。用老的 `mongo` shell 时同样放在运行 `mongo` 的机器上。

Linux / macOS：

```bash
curl -fLO https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js
```

```bash
# 没有 curl 时
wget https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js
```

Windows（PowerShell）：

```powershell
Invoke-WebRequest -Uri https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js -OutFile mongotab.js
```

PowerShell 里的 `curl` 其实是 `Invoke-WebRequest` 的别名，不认 `-fLO`；想用 curl 要写成 `curl.exe -fLO ...`。

```bash
# 或者克隆整个仓库（main 上的开发版）
git clone https://github.com/yinx0004/mongosh-table.git
```

mongosh 在跳板机上运行、而跳板机连不了外网时，先在自己电脑上下载，再拷到跳板机：

```bash
scp mongotab.js user@jumphost:~/
```

以上链接下载的是最新正式版，历史版本见 [Releases](https://github.com/yinx0004/mongosh-table/releases)。

生产上建议用固定的版本，方便核对和回退：把链接里的 `latest/download` 换成 `download/v0.6.0` 这样的版本号。每个版本页面上都列了 `mongotab.js` 的 SHA-256，下载后可以核对：`shasum -a 256 mongotab.js`（Linux 上也可以用 `sha256sum`，PowerShell 用 `Get-FileHash mongotab.js`）。

想用 `main` 上的开发版，把链接换成 `https://raw.githubusercontent.com/yinx0004/mongosh-table/main/mongotab.js`。

## 加载

```js
// 已连上后
load('/path/to/mongotab.js')
```

`load()` 不认 `~`，要写完整路径，例如 `load('/home/dba/mongotab.js')`；写相对路径时按启动 mongosh 时所在的目录算。
Windows 路径用正斜杠最省事：`load('C:/Users/dba/mongotab.js')`；用反斜杠要写两遍：`load('C:\\Users\\dba\\mongotab.js')`。

```bash
# 连接时一起加载
mongosh "mongodb://user@host:27017/admin" /path/to/mongotab.js --shell
```

```bash
# 想省事可以在自己的 ~/.bashrc 里加个函数（改的是 bash，不是 mongosh），之后 msh "mongodb://..." 就会自动加载
msh() { mongosh "$@" /path/to/mongotab.js --shell; }
```

```powershell
# Windows：加到 PowerShell 的 $PROFILE 里
function msh { mongosh @args C:/tools/mongotab.js --shell }
```

连接地址要写在 `.js` 文件前面；写在后面时 mongosh 不会把它当连接地址，而是去连本机。

Windows 上建议用 Windows Terminal；中文列对不齐时，先换到 Windows Terminal 试试。

### 连接远程 MongoDB

`load()` 读的是运行 mongosh 那台机器上的文件，`t` / `g` / `mt` 也只在这个 mongosh 会话里生效：查询照常发给远程服务器，结果回来后在本地排成表格。所以 MongoDB 服务器上不用放任何文件，也不需要额外权限或配置。

| mongosh 在哪运行 | mongotab.js 放在哪 |
|---|---|
| 自己电脑，直连远程或走 SSH 隧道 | 自己电脑 |
| 先 SSH 登录跳板机，在跳板机上运行 | 跳板机 |
| 直接在数据库服务器上运行 | 数据库服务器 |

```bash
# 自己电脑直连远程
mongosh "mongodb://user@db.example.com:27017/admin" ~/mongotab.js --shell
```

命令行参数里的 `~` 由 shell 展开，可以这样写；`load()` 里的 `~` 不会展开。

## 用法

先看速查，细节见后面各节。

```js
t(db.orders.find({status: 'PAID'}))          // 表格，太宽自动改竖排
g(db.orders.findOne())                       // 竖排，相当于 \G
t(db.orders.find(), 'orderNo,customer,amount')   // 选列；customer = customer.* 全部
t(db.orders.find(), {exclude: 'items,raw.*'})    // 排除列
t(db.orders.find(), {limit: 200})                // 默认最多 50 行
t(db.orders.find(), {tz: '+08:00'})              // 本次按东八区显示时间
mt.csv(db.orders.find(), 'orderNo,amount')      // 输出 CSV，贴进 Excel
mt.config({tz: 'Asia/Shanghai', maxCol: 60})    // 改本会话默认值
mt.ps() / mt.slow() / mt.colls() ...            // DBA 常用命令，见下一节
mt.help()                                       // 帮助：用法、选项（显示当前值）、会话设置；t() / g() 不带参数也是帮助
mt.cmds()                                       // 按类别列出全部 DBA 命令
mt.check()                                      // 一键体检：常见问题汇成一张表
mt.help('ps')                                   // 某个命令的详细用法、选项和输出的每一列
```

下面的示例都来自一个 3 节点副本集（`db1` / `db2` / `db3`），`shop.orders` 里有 2 万条订单，输出是真实跑出来的。

### 表格和竖排：t() / g()

```js
t(x)                 // 表格
t(x, 'a,b,c')        // 第二个参数是字符串：选列
t(x, {limit: 200})   // 第二个参数是对象：选项，见“选项一览”
g(x)                 // 竖排，参数和 t() 一样
```

`x` 可以是：

| 传入 | 例子 | 怎么显示 |
|---|---|---|
| 游标 | `find()`、`aggregate()`，可以接 `.sort()` / `.limit()` | 每个文档一行，最多 `limit` 行（默认 50） |
| 数组 | `toArray()`、`getIndexes()`、`currentOp().inprog`、`rs.status().members` | 每个元素一行 |
| 单个文档 | `findOne()`、`rs.status()`、`serverStatus()`、`db.stats()` | 竖排 `字段: 值`；里面的文档数组单独成子表 |
| 其他值 | 数字、字符串 | 原样打印 |

- **表格还是竖排**：`t()` 先排成表格，比终端宽就自动改成竖排；`{table: true}` 强制表格（太宽时终端会折行）。`g()` 总是竖排，和 `t(x, {vertical: true})` 一样。
- **嵌套文档**展开成 `a.b` 形式的列，例如 `customer.name`；`{depth: 1}` 只展开一层，更深的整个放进一格，显示成 `{city: 上海, zip: 200000}` 这样。
- **普通数组**显示成 `[a, b]`，文档数组显示成 `[{...}, {...}]`；单个文档里的文档数组（如 `rs.status()` 的 `members`）会单独排成子表。
- **列的顺序**按字段第一次出现的顺序；有的文档没有某个字段时显示 `(无字段)`，见[显示约定](#显示约定)。
- 数字右对齐；中文按 2 列宽对齐；超过 `maxCol`（默认 40）的单元格截断成 `...`，竖排不截断。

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
          _id: 6b02a25049e5a32e9040733f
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

### 选列和排除列

```js
t(x, 'orderNo,customer,amount')            // 字符串，逗号分隔
t(x, ['orderNo', 'customer', 'amount'])    // 数组也行
t(x, {cols: 'orderNo,amount', limit: 10})  // 和其他选项一起时写在 cols 里
t(x, {exclude: '_id,items,raw.*'})         // 排除列
```

- 列按你写的顺序显示。
- 写 `customer` 等于 `customer` 加上 `customer.*` 全部子字段。
- 支持通配：`*` 任意多个字符，`?` 一个字符，例如 `'*.name'`、`'customer.*'`、`'item?'`。
- `cols` 和 `exclude` 可以一起用：先选，再排除。
- 单个文档里，选列也能指到子表：`'members.name'` 只显示子表 `members` 的 `name` 列；不写 `members` 相关的列，子表就不显示。

```
> t(db.orders.find().sort({_id: 1}).limit(2), {exclude: '_id,items'})
+---------------+--------+--------+---------------+--------------+---------------------+----------+----------+----------+
| orderNo       | status | amount | customer.name | customer.vip | createdAt           | level    | coupon   | remark   |
+---------------+--------+--------+---------------+--------------+---------------------+----------+----------+----------+
| SO20240101000 | NEW    |    0.5 | 张三          | true         | 2024-01-01 08:30:00 | gold     | (无字段) | (无字段) |
| SO20240101001 | PAID   |    1.5 | Alice         | false        | 2024-01-01 08:31:00 | (无字段) |          | NULL     |
+---------------+--------+--------+---------------+--------------+---------------------+----------+----------+----------+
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

### 行数：limit

- 游标默认最多显示 50 行。还有更多时，页脚会提示怎么看更多：

```
> t(db.orders.find().sort({_id: 1}), {cols: 'orderNo,status', limit: 3})
+---------------+--------+
| orderNo       | status |
+---------------+--------+
| SO20240101000 | NEW    |
| SO20240101001 | PAID   |
| SO20240101002 | PAID   |
+---------------+--------+
3 rows in set  (只显示前 3 行，还有更多；用 t(x, {limit: 200}) 看更多)
```

- `{limit: 0}` 不限行数；`mt.config({limit: 200})` 改本会话默认值。
- 数组也按 `limit` 截断，页脚显示“共 N 行，只显示前 M 行”。
- 想在数据库端就少取，直接在游标上 `.limit(n)`，比 `{limit: n}` 省流量。

### 时间和时区

日期默认按 UTC 显示成 `2024-01-01 08:30:00`，有毫秒时显示 `.123`。

```js
t(x, {tz: '+08:00'})          // 本次用东八区
t(x, {tz: 'Asia/Shanghai'})   // IANA 时区名（老的 mongo shell 不支持，用偏移）
t(x, {tz: 'local'})           // 运行 mongosh 那台机器的时区
mt.config({tz: '+08:00'})     // 本会话默认
```

也可以在启动前设环境变量 `MONGOTAB_TZ=+08:00`，见[配置项](#配置项)。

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

### 导出 CSV：mt.csv()

```js
mt.csv(db.orders.find({status: 'PAID'}), 'orderNo,customer.name,amount')
```

- 参数和 `t()` 一样：选列、排除列、`limit`、`tz` 都能用。游标最多取 `limit` 行，数组全部输出。
- 含逗号、引号、换行的值按 CSV 规则加引号；不输出颜色和页脚，可以直接复制进 Excel。
- `NULL`、空字符串、`(无字段)` 的约定和表格相同。

```
> mt.csv(db.orders.find().sort({_id: 1}).limit(3), 'orderNo,customer.name,amount,remark')
orderNo,customer.name,amount,remark
SO20240101000,张三,0.5,(无字段)
SO20240101001,Alice,1.5,NULL
SO20240101002,Bob,2.5,(无字段)
```

### 选项一览

每个选项都可以在单次调用时传（`t(x, {maxCol: 80})`），也可以用 `mt.config()` 改成本会话默认值。

| 选项 | 默认 | 说明 |
|---|---|---|
| `cols` | 全部 | 只看这些列，见“选列和排除列” |
| `exclude` | 无 | 排除这些列 |
| `limit` | `50` | 游标 / 数组最多显示几行，`0` 不限 |
| `table` | `false` | 强制表格，不自动改竖排 |
| `vertical` | `false` | 强制竖排，`g()` 就是 `vertical: true` |
| `tz` | `'UTC'` | 时区：`'UTC'`、`'local'`、`'+08:00'`、`'Asia/Shanghai'` |
| `maxCol` | `40` | 表格每列最多显示几个字符宽，超出截断成 `...`；`0` 不截断 |
| `width` | 自动 | 终端宽度，超过就改竖排；检测不到时按 160 |
| `depth` | 全部 | 嵌套文档展开几层 |
| `color` | 自动 | `true` / `false`：表头加粗、`(无字段)` 变暗等；不是终端时自动关闭 |
| `nullText` | `'NULL'` | 值为 null 时显示什么 |
| `missingText` | 跟随语言 | 没有这个字段时显示什么，默认 `(无字段)` / `(missing)` |
| `lang` | 自动 | `'zh'` / `'en'`：提示和帮助的语言 |
| `showCmd` | `true` | DBA 命令先打印等价的原生命令 |
| `maxTimeMS` | `10000` | 要读票据的命令（列库、列集合和索引、读 oplog、逐集合统计、抽样等）和 `$currentOp` 每次最多执行多久（毫秒），`0` 不限，见下一节“生产上的保护” |
| `maxColls` | `1000` | 逐个集合查的命令（`mt.cache()`、`mt.unusedIdx()` 等）最多查几个集合，`0` 不限 |
| `budgetMs` | `30000` | 逐个集合查的命令最多花多少毫秒，`0` 不限；`mt.conns()` 取 `$currentOp` 的结果也算在里面（软预算，只在两批结果之间检查） |
| `enumLimit` | `10000` | `mt.conns()` 当前连接数到了这么多就不枚举连接，`{all: true}` 照样枚举；必须是正整数 |
| `checkThresholds` | `null` | `mt.check()` 的阈值，如 `{lag: [30, 300]}`，按键合并，见 [mt.check()](#mtcheck一键体检) |

DBA 命令另有自己的选项（`secs`、`ns`、`sort`、`interval`...），见下一节各命令。

### 会话默认值：mt.config()

```js
mt.config()                                  // 查看当前设置
mt.config({tz: '+08:00', limit: 100})        // 修改，只影响本会话
```

```
> mt.config()
{"limit":50,"maxCol":40,"tz":"UTC","nullText":"NULL","missingText":null,"color":null,"width":200,"depth":null,"showCmd":true,"maxTimeMS":10000,"maxColls":1000,"budgetMs":30000,"enumLimit":10000,"checkThresholds":null,"lang":"zh"}
```

- 设置只在当前 mongosh 会话里有效，退出就没了；重新 `load()` 也会回到默认值。
- 想每次都生效，用环境变量 `MONGOTAB_TZ`、`MONGOTAB_LANG`，见[配置项](#配置项)。
- `t`、`g`、`mt` 这几个名字已经被别的脚本占用时，MongoTab 不会覆盖，加载时会提示；这时用 `mongotab.table()`、`mongotab.vertical()`、`mongotab.ps()` 等，用法完全一样。

## DBA 常用命令

`mt` 下面带了一组只读的快捷命令，对应 MySQL 的 `SHOW ...`。`mt.cmds()` 按类别列出全部（运行状态、慢查询和执行计划、存储和索引、复制），每条都有对应的 MySQL 命令和说明；`mt.help('ps')`（也可以写 `mt.cmds('ps')`、`mt.help('mt.ps()')`）看某个命令的详细用法、选项、输出的每一列和注意事项：

```
> mt.cmds()
true
── 运行状态 ──
+------------------------------+-----------------+--------------------------------------------------------------+-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| command                      | cost            | mysql                                                        | description                                                                                                                                                                 |
+------------------------------+-----------------+--------------------------------------------------------------+-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| mt.check({quick, issues})    | L3 (quick L2)   | mysqltuner / pt-summary                                      | 一键体检：复制、oplog、缓存、连接、长操作、长事务、TTL、冗余 / 没用的索引等，每项给 OK / WARN / CRIT / UNKNOWN 和建议；quick 跳过逐个集合的检查，issues 只看有问题的        |
| mt.status({interval})        | L1              | SHOW GLOBAL STATUS                                           | 版本、角色、ops/s、连接、缓存等关键指标                                                                                                                                     |
| mt.engine({interval})        | L1              | SHOW ENGINE INNODB STATUS                                    | 存储引擎（WiredTiger）：缓存用量、脏数据、驱逐、检查点、读写票据、日志和磁盘读写；interval 采样秒数，0 = 启动以来累计                                                       |
| mt.host({all})               | L1              | SHOW VARIABLES LIKE 'version%'                               | 机器和进程：CPU、内存、操作系统、文件句柄数、mongod 版本和编译信息、存储引擎、启动参数；all 列出全部启动参数                                                                |
| mt.mem()                     | L1              | sys.memory_global_by_current_bytes                           | 内存都花在哪：常驻内存分成 WiredTiger 缓存、缓存以外的分配、tcmalloc 留着的空闲和 tcmalloc 以外；提示内存快满、缓存设得太大、脏数据多、空闲内存没还给系统                   |
| mt.vars('pattern', {group})  | L1              | SHOW VARIABLES                                               | 运行参数（getParameter）：名字、当前值、能不能在运行时改（4.2 起）；可传关键字、通配符或正则过滤，如 mt.vars('ttl')；{group: 'timeouts'} 是整理好的超时参数，带默认值和说明 |
| mt.ps({secs, ns, all, sort}) | L2              | SHOW PROCESSLIST                                             | 正在执行的操作；secs 最短秒数，ns 库或集合，all 含空闲连接，sort: 'desc' 运行最久的在前（默认）/ 'asc' / 'opid'                                                             |
| mt.cursors({secs, ns})       | L2              | SHOW PROCESSLIST WHERE Command = 'Sleep'                     | 打开着的游标：总数、noTimeout、超时回收的；每个空闲游标的集合、空闲多久、读了多少、原始查询（4.2 起）；可传 secs、ns                                                        |
| mt.conns({groupBy, all})     | L2 (all L3)     | PROCESSLIST GROUP BY host / program_name                     | 连接来源：按客户端 IP（默认）、appName 或驱动汇总连接数、正在执行的、其中读 / 写 / 长操作各几个；groupBy: 'app' / 'driver'                                                  |
| mt.pool({interval, all})     | L1              | ProxySQL stats_mysql_connection_pool                         | 连出去的连接池（mongos 到各分片、成员之间），按目标主机汇总；all 再按连接池列出；interval 看每秒新建、借出、慢等待                                                          |
| mt.users('db')               | L2              | SELECT * FROM mysql.user                                     | 用户和自定义角色：每个用户的库、角色、登录方式，自定义角色的权限和被几个用户直接用到；提示没开认证、权限过大、只能用 SHA-1、没有角色的用户；可传 'db'                       |
| mt.locks({all})              | L2              | sys.innodb_lock_waits                                        | 谁在等锁、锁被谁占着；all 显示所有被占用的锁                                                                                                                                |
| mt.waits({interval, all})    | L2              | performance_schema.events_waits_summary_global_by_event_name | 各种等待放在一张表里：锁、读写票据、flow control、写冲突、应用线程驱逐 / 等缓存 / 读写盘、WiredTiger 内部的锁；各行口径不同，不相加                                         |
| mt.conflicts('ns', {quick})  | L2              | SHOW STATUS LIKE 'Innodb_row_lock%'                          | 写冲突：整台每秒多少次、执行中冲突过的操作、最近有冲突的操作按集合、操作和写法分组；quick 只看前两项                                                                        |
| mt.hot('ns', {history})      | L2 (history L3) | performance_schema.data_lock_waits                           | 热点：各集合每秒写入多少，这一刻同时在改同一个文档、用同一种写法的写操作；history 再读 oplog，看最近被写得最多的文档                                                        |
| mt.txns({secs, sort})        | L2              | INFORMATION_SCHEMA.INNODB_TRX                                | 未提交的事务：开了多久、空闲多久、多久后自动中止；secs 最短秒数，sort: 'desc' / 'asc'                                                                                       |
| mt.top({interval, ns})       | L1              | sys.schema_table_statistics                                  | 各集合读写耗时，忙的在前；interval 采样秒数，0 = 启动以来累计；ns 库或集合                                                                                                  |
| mt.latency('db', {interval}) | L3 (quick L1)   | sys.statement_analysis                                       | 读 / 写 / 命令的平均延迟（毫秒），整台和各集合；interval 采样秒数，0 = 启动以来；quick 只看整台；默认所有用户库                                                             |
| mt.builds()                  | L2              | ALTER TABLE progress                                         | 正在建的索引：哪个集合、哪个索引、在哪个阶段、进度、已经跑了多久                                                                                                            |
+------------------------------+-----------------+--------------------------------------------------------------+-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------+

── 慢查询和执行计划 ──
+----------------------------------+-----------------+------------------------------------------+----------------------------------------------------------------------------------------------------------------------------------------------------------+
| command                          | cost            | mysql                                    | description                                                                                                                                              |
+----------------------------------+-----------------+------------------------------------------+----------------------------------------------------------------------------------------------------------------------------------------------------------+
| mt.slow({ms, ns, sort})          | L2              | mysql.slow_log                           | 慢查询（system.profile）；默认当前库，可传 'db'；ms 最短毫秒数，ns 集合，sort: 'desc' 新的在前（默认）/ 'asc' / 'ms' 最慢的在前                          |
| mt.profile('db')                 | L2              | SHOW VARIABLES LIKE 'slow_query%'        | profiler 设置：每个库的级别、过滤条件，system.profile 存了多少、最早一条是什么时候；slowms、sampleRate 是整个实例共用的；默认所有库，可传 'db'           |
| mt.digest('ns', {minutes, sort}) | L2              | pt-query-digest / sys.statement_analysis | 慢操作汇总：profiler / 慢日志里最近的记录按集合、操作和写法汇总次数、耗时（合计、平均、p95）、扫描和返回；sort: 'totalMs'（默认）/ 'count' / 'avgMs' ... |
| mt.qstats({interval})            | L1              | SHOW STATUS LIKE 'Handler%'              | 查询效率：扫描的键和文档、返回的文档、每返回 1 条扫了几条、全表扫描、内存排序、写冲突、计划缓存命中；interval 采样秒数，0 = 启动以来累计                 |
| mt.cmdstats({groupBy})           | L1              | SHOW STATUS LIKE 'Com_%'                 | 各种命令每秒执行多少次、失败多少、占多少；groupBy: 'category' 按类别汇总                                                                                 |
| mt.bigops('ns', {history})       | L2 (history L3) | sys.statement_analysis (rows_sent)       | 搬运大量数据的读写：profiler / 慢日志里返回或读盘多的读，按写法汇总；history 再看 oplog 里大的写入（4.4 起）                                             |
| mt.log({n, grep, sev})           | L2              | performance_schema.error_log             | 最近的日志（getLog）；n 行数，grep 关键字或正则，sev: 'W' 只看警告及以上，startup 启动警告                                                               |
| mt.explain(cursor)               | L2 (analyze L4) | EXPLAIN [ANALYZE]                        | 执行计划排成表：每个阶段的索引、扫描和返回行数、耗时，标出全表扫描、内存排序；默认只看计划、不执行，analyze: true 执行一遍看扫描数和耗时                 |
| mt.explainLog(n | line)          | L2 (analyze L4) | EXPLAIN on a slow log query              | 对慢日志里的查询做 explain：先列出日志里记下的实际执行情况，再看现在的计划，计划变了会提示；n 是 mt.slow() / mt.log() 的行号，也可以传整行日志、命令     |
| mt.logQuery(n | line)            | L0              | slow log → SQL                           | 把慢日志里的查询转成可以直接运行的 mongosh 语句（不执行），类型照原样保留                                                                                |
| mt.planCache('coll')             | L2              | performance_schema digests               | 集合的计划缓存：每种查询形状缓存了哪个计划、是否生效、works；hash 按 queryHash / planCacheKey 过滤                                                       |
+----------------------------------+-----------------+------------------------------------------+----------------------------------------------------------------------------------------------------------------------------------------------------------+

── 存储和索引 ──
+-----------------------------+------+----------------------------------+-----------------------------------------------------------------------------------------------------------------------------------------+
| command                     | cost | mysql                            | description                                                                                                                             |
+-----------------------------+------+----------------------------------+-----------------------------------------------------------------------------------------------------------------------------------------+
| mt.dbs()                    | L2   | SHOW DATABASES                   | 各库占用的磁盘空间                                                                                                                      |
| mt.colls('db')              | L3   | SHOW TABLE STATUS                | 各集合文档数、数据和索引大小，大的在前；默认当前库                                                                                      |
| mt.desc('coll')             | L3   | DESC t                           | 集合的字段结构：抽样文档，列出每个字段的类型、出现比例和示例（数组列出抽到的最长有几项），加上集合选项、校验规则和索引；sample 抽样条数 |
| mt.bigdocs('coll', {minKB}) | L3   | AVG_ROW_LENGTH / blob sizes      | 集合里的大文档：抽样看文档大小的分布（p50、p95、最大）和最大的几个 _id；sample 抽样条数，minKB 只列这么大以上的                         |
| mt.frag('db')               | L3   | TABLES.DATA_FREE                 | 各集合删数据后可回收的磁盘空间，多的在前；默认当前库                                                                                    |
| mt.cache('db')              | L3   | sys.innodb_buffer_stats_by_table | 各集合占用的 WiredTiger 缓存，多的在前；默认所有库                                                                                      |
| mt.idx('coll')              | L2   | SHOW INDEX FROM t                | 索引的键、大小、使用次数和选项                                                                                                          |
| mt.unusedIdx('db')          | L3   | sys.schema_unused_indexes        | 没被用过的索引（ops = 0），大的在前；默认所有用户库                                                                                     |
| mt.dupIdx('db')             | L3   | sys.schema_redundant_indexes     | 冗余索引：键是另一个索引的前缀，如 {a: 1} 被 {a: 1, b: 1} 覆盖；默认所有用户库                                                          |
| mt.ttl('db', {detail})      | L3   | information_schema.EVENTS        | TTL 索引：过期时间，以及 TTL 线程的状态；detail 再取各索引最早的一条、超期了多久；interval 看整个实例每秒删了多少；默认所有库           |
+-----------------------------+------+----------------------------------+-----------------------------------------------------------------------------------------------------------------------------------------+

── 复制 ──
+-------------------------------+---------------------------------------+--------------------------------------------------------------+------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| command                       | cost                                  | mysql                                                        | description                                                                                                                                                                                                                        |
+-------------------------------+---------------------------------------+--------------------------------------------------------------+------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| mt.repl({interval})           | L2                                    | SHOW SLAVE STATUS                                            | 副本集成员状态、复制延迟（秒）、同步源、按实际同步源算的 oplog 余量；interval ≥ 5 时看延迟在变大还是变小                                                                                                                           |
| mt.rsconf({failures, remove}) | L1                                    | SHOW SLAVE HOSTS                                             | 副本集配置（rs.conf()）：每个成员的优先级、投票、隐藏、延迟、标签和现在的状态，选举设置、默认读写关注，选举 / majority 写入 / 数据副本各能容忍几个；failures、unavailable、remove、domain 模拟成员或机房不可用、移除成员以后会怎样 |
| mt.elections({history})       | L2 (history L3, history, hours: 0 L4) | MHA / orchestrator failover history                          | 选举：谁什么时候当的主、为什么、多久后可写，启动以来按原因分的选举次数；history: true 看 oplog 里的换主历史                                                                                                                        |
| mt.concern()                  | L2                                    | SHOW VARIABLES LIKE 'rpl_semi_sync%' / transaction_isolation | 读写关注的各层：服务端默认（来源）、写关注模式、当前连接的设置、各级别的使用次数（写关注要启动参数打开）、正在执行的操作带的读写关注                                                                                               |
| mt.flow({interval})           | L2                                    | Group Replication flow control                               | flow control：是否开着、是否正在限流、多数派落后多少、等了多久（每秒）、进入过几次限流；各成员落后多少；被拖住的操作和等待次数                                                                                                     |
| mt.initialSync({interval})    | L2                                    | CLONE plugin progress (clone_status)                         | 初始同步的进度：同步源、阶段、已复制多少、剩余估算（4.2 起）、oplog 起止和缓冲、应用了多少、失败和重试；各库、正在复制的集合；all 列出所有集合；同步中的成员上还有磁盘用量，interval 看磁盘能撑多久、有没有进展                    |
| mt.oplog()                    | L2                                    | SHOW BINARY LOGS                                             | oplog 大小和能覆盖多长时间                                                                                                                                                                                                         |
| mt.shards('db')               | L3 ('db' L2)                          | sh.status()                                                  | 分片集群（要连 mongos）：均衡器、各分片的排空、区域、块数、数据量、哪些库的主分片，各分片集合的分片键和块分布；可传 'db' 只看一个库的集合                                                                                          |
| mt.balancer('ns', {hours, n}) | L2                                    | sh.status() migration results                                | 均衡器和最近的块迁移：每次迁移的集合、从哪到哪、范围、文档数、耗时、结果，正在进行的迁移，均衡轮次；hours 看多久（默认 24），n 最多几条，ns 库或集合；要连 mongos                                                                  |
+-------------------------------+---------------------------------------+--------------------------------------------------------------+------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+

cost 是开销等级（静态的，按命令执行的东西定）：L0 纯客户端处理；L1 实例级的轻量状态命令；L2 有界的诊断读取；L3 开销较高、有上限（逐个集合遍历、oplog 历史、文档抽样）；L4 可能大范围扫描。括号里是加了这个选项时的等级，mt.help('名字') 里有每个命令读了什么；L3、L4 的路径在服务器压力大时降级或不执行（压力保护），{ignorePressure: true} 照样执行
都可以加 t() 的选项，如 {cols: ...}、{vertical: true}；mt.config({showCmd: false}) 不打印原生命令
mt.help('ps') 看某个命令的详细用法、选项和输出的每一列
```

```
> mt.help('ps')
mt.ps() — 正在执行的操作    MySQL: SHOW PROCESSLIST

用法：
  mt.ps()                     // 运行最久的在前
  mt.ps({secs: 5})            // 只看运行超过 5 秒的
  mt.ps({ns: 'shop.orders'})  // 只看某个集合；'shop' 匹配整个库
  mt.ps({all: true})          // 包括空闲连接和内部线程
  mt.ps({sort: 'opid'})       // 排序：'desc'（默认）、'asc'、'opid'，或 {ns: 1, secs: -1}

选项：
  secs   只看运行超过这么多秒的
  ns     库或 库.集合
  all    true：同 currentOp 的 $all，包括空闲连接和内部线程
  sort   'desc' / 'asc' / 'opid' / 按列名的排序文档
  limit  最多列几个，默认 20（不跟 mt.config() 的 limit），0 = 全部

开销：
  默认  L2 有界的诊断读取 — $currentOp

输出：
  opid          操作 ID，db.killOp(opid) 用它
  secs          已经运行的秒数
  op            query / getmore / insert / update / remove / command；空闲连接是 idle
  ns            库.集合
  client / app  客户端、appName
  lock          在等锁时显示 WAIT
  plan          计划摘要，COLLSCAN 是全表扫描
  command       命令，去掉了驱动加的字段

说明：
  - 执行的是 $currentOp 聚合，分批返回；不用 currentOp 命令，因为它的结果装在一个文档里，连接、会话很多时超过 16MB 就失败
  - 过滤（active、secs、ns）、排序和条数都在服务端做，只传回要显示的那些：最多 limit 条（默认 20），多取一条看还有没有更多，有就在表下写明（不知道总数）；{limit: 0} 全部取回。按 secs、opid、ns 以外的列排序时全部取回来在 shell 里排
  - $currentOp 不用读写票据：票据用完、别的命令都在排队时 mt.ps() 照样能用（实测 4.4～8.0）
  - 默认不显示空闲连接、内部线程、驱动的心跳长轮询和 mt.ps() 自己

都可以加 t() 的选项（cols、exclude、limit、vertical、table、tz...）；mt.config({showCmd: false}) 不打印原生命令
另见：mt.locks()、mt.txns()、mt.conns()、mt.cursors()
```

所有命令的共同点：

- **先打印原生命令**：第一行 `-- ...`（终端里是灰色）是它实际执行的 MongoDB 命令，方便复制、核对；`mt.config({showCmd: false})` 关掉。
- **选项和 `t()` 通用**：`cols`、`exclude`、`limit`、`vertical`、`table`、`tz` 都能用，例如 `mt.ps({secs: 5, cols: 'opid,secs,ns,command'})`、`mt.idx('orders', {vertical: true})`。
- **只读**：不会改任何设置，`mt.slow()` 也不会打开 profiler。`mt.explain()` / `mt.explainLog()` 默认只取执行计划，加 `{analyze: true}` 才真正执行一遍查询。CI 里在每个版本上打开命令日志，把每个 `mt` 命令跑一遍，再按服务端日志检查它发出的每一条命令都在只读命令的清单里（没有写入、没有带 `$out` / `$merge` 的聚合、`profile` 只用 `-1` 查看），见下面的“兼容性”。
- **生产上的保护**：
  - 要读票据的命令都带 `maxTimeMS`（默认 10 秒，`0` 不限）：列库、列集合和索引、读 oplog 和 `system.profile`、逐集合的 `$collStats` / `$indexStats`、`mt.desc()` 的抽样、查用户和角色等，`$currentOp` 也带。读票据用完时（压力大，或者有操作一直占着），这些命令不带 `maxTimeMS` 会一直等下去；带了就按时报“xxx 没在 10000 ms 内返回（maxTimeMS）”。`mt.check()` 和逐个集合查的命令有一条超时就停下，不再一条条等。
  - 不让写入排队：4.4 之前 `profile` 命令要拿库锁，库上有没提交的事务或长写入时会让这个库的写入排队。`mt.check()` 在 4.4 之前不查 profiler；`mt.profile()` / `mt.slow()` 先用 `$currentOp` 看有没有占着写锁的操作，有就不查这个库，没有才查、最多等 1 秒。
  - 读票据用完时还能用的：`$currentOp`、`serverStatus`、`replSetGetStatus`、`top`、`lockInfo`、`getLog`、`getParameter` 不用票据（实测 4.4～8.0），所以 `mt.ps()`、`mt.locks()`、`mt.conns()`、`mt.status()`、`mt.engine()`、`mt.repl()` 照常出结果，可以用来看是谁占着票据。
  - 逐个集合查的命令（`mt.colls()`、`mt.frag()`、`mt.cache()`、`mt.ttl()`、`mt.unusedIdx()`、`mt.dupIdx()`、`mt.latency()`、`mt.check()`）默认最多查 1000 个集合、30 秒（`maxColls`、`budgetMs`；`mt.config()` 或这一次的选项可以改，`0` = 不限），没查全时表下注明“只查了前 N/M 个集合”。
  - 打开的文件和连接快到上限（`maxOpenFiles`）的 80% 时也会停，这一条不能关。多久看一次按离 80% 还剩多少定：一个集合最多打开 65 个文件（集合本身和最多 64 个索引），余量不到 65 个就停，所以 MongoTab 自己不会把它推过 80%（别的连接、别的操作同时打开文件时仍可能越过），余量大时很少看。拿不到上限或打开文件数时（不是 Linux、连的是 mongos），表下会写明这层保护不可用。原因是：`$collStats` 会让 WiredTiger 打开平时关着的集合和索引文件，实测 3000 个集合时，`mt.cache()` 让 mongod 打开的文件从 48 个涨到 9051 个，集合再多可能超过上限（Too many open files）。
  - 查运行中的操作（`mt.ps()`、`mt.conns()`、`mt.locks()`、`mt.txns()`、`mt.builds()` 等）用 `$currentOp` 聚合分批取：`currentOp` 命令的结果装在一个文档里，连接、会话很多时超过 16MB 就失败。`mt.ps()` 的过滤、排序和条数在服务端做，连接风暴时也只传回要显示的几十条（默认 20 条）。
  - `mt.conns()` 要枚举所有连接（`$currentOp` 带空闲连接）。当前连接数到了 `enumLimit`（默认 10000），或者压力大时（和压力保护同样的五项、同样的 CRIT 阈值，默认路径也算），只显示表头、不枚举。`{all: true}` 只绕过连接数阈值，`{ignorePressure: true}` 只绕过压力保护。取结果超过 `budgetMs` 时停下并关掉游标。
  - `mt.desc()` 在视图和时序集合上不做会全表扫描的 `$sample`，见 [mt.desc()](#mtdesc集合的字段结构)。
- **采样两次的命令**（`mt.status()`、`mt.engine()`、`mt.qstats()`、`mt.cmdstats()`、`mt.top()`、`mt.hot()`、`mt.latency()`、`mt.flow()`）：两次之间连到了别的节点（切主后 shell 重连到新的主节点），或者 mongod 重启过（`uptime` 比第一次的加上中间过的时间少），计数器不能相减，这时改用第二次取到的启动以来累计值，开头写明原因，不会算出负数或者离谱的速率。逐集合的计数变小了（集合删掉重建过）时，这些集合不列出，表下写明。老的 mongo shell 在 mongod 重启后不会自动重连，这时直接报网络错误。
- **大小分逻辑和磁盘**：列名里带 `logical` 的是未压缩的数据量（BSON 大小），带 `disk` 的是磁盘上实际占的（WiredTiger 压缩后），带 `cached` 的是在内存缓存里占的（解压后）。同一份数据三者可以差好几倍。
- **权限**：需要监控类权限，如 `clusterMonitor` 角色。权限不够、在单机上执行 `mt.repl()` / `mt.oplog()`、在 mongos 上执行 `mt.slow()` / `mt.top()` / `mt.locks()` / `mt.cache()` 时，只打印一行说明，不抛异常。
- **版本**：老的 mongo shell 和 mongosh 都能用，CI 里在副本集上逐个版本测过。经 mongos 测过的有 `mt.shards()`、`mt.balancer()`、`mt.pool()`（包括有分片连不上时），以及 `mt.status()`、`mt.vars()`、`mt.mem()`、`mt.cursors()`、`mt.cmdstats()`、`mt.hot()`（能用）和 `mt.check()`、`mt.engine()`、`mt.qstats()`、`mt.profile()`、`mt.rsconf()`、`mt.elections()`（打印一行说明）；其余命令经 mongos 还没测过。

### 开销等级：cost

`mt.cmds()` 的 `cost` 列和 `mt.help('名字')` 的“开销”一段，标出每个命令会对实例做多少事。等级是静态的，按命令实际执行的东西定，不看实例当时的状态；也不只看用不用读票据，`$currentOp`、`serverStatus` 在大实例上同样要 CPU 和序列化。

| 等级 | 含义 | 例子 |
|---|---|---|
| L0 | 纯客户端处理，不访问数据库 | `mt.logQuery()`；`t()` / `g()` / `mt.csv()` 处理已经拿到的数据（传游标时开销是那个查询自己的） |
| L1 | 实例级的轻量状态命令 | `mt.status()`、`mt.engine()`、`mt.top()`、`mt.vars()`、`mt.rsconf()` |
| L2 | 有界的诊断读取：`$currentOp`、profiler、内存日志、少量元数据和文档 | `mt.ps()`、`mt.waits()`、`mt.slow()`、`mt.digest()`、`mt.repl()`、`mt.explain()`（只取计划） |
| L3 | 开销较高，有上限：逐个集合遍历、oplog 历史、文档抽样 | `mt.check()`、`mt.colls()`、`mt.desc()`、`mt.bigdocs()`、`mt.hot({history: true})` |
| L4 | 可能大范围扫描 | `mt.explain({analyze: true})`（真的执行查询）、`mt.elections({history: true, hours: 0})`（扫整个 oplog） |

加了选项会变的写在括号里，比如 `L2 (history L3)`、`L3 (quick L1)`。

### 压力保护

实际执行的是 L3、L4 的路径时，命令先执行一次 `serverStatus`，看和 `mt.check()` 一样的五项：缓存使用率、缓存脏数据、读写票据、等锁队列、连接数，阈值也一样（CRIT 那一档，`mt.config({checkThresholds})` 和 `{thresholds}` 能改）。这些是 MongoTab 自己的判断线：缓存两项的 CRIT 对齐 WiredTiger 默认的驱逐触发线（95%、20%），但不读实例实际配置的值，实际的看 `mt.engine()` 的 `thresholds`。有一项是 CRIT 时，能降级的降级，不能降级的不执行：

| 命令 | 压力大时 |
|---|---|
| `mt.hot({history: true})`、`mt.bigops({history: true})` | 不读 oplog，只看当前的（L2） |
| `mt.elections({history: true})` | 不扫 oplog（L2） |
| `mt.explain({analyze: true})`、`mt.explainLog({analyze: true})` | 只取计划，不执行查询（L2） |
| `mt.latency()` | 改成 `{quick: true}`，只看整台（L1） |
| `mt.colls()`、`mt.desc()`、`mt.bigdocs()`、`mt.frag()`、`mt.cache()`、`mt.unusedIdx()`、`mt.dupIdx()`、`mt.ttl()`、`mt.shards()`（不指定库时） | 不执行 |
| `mt.check()` | 跳过逐个集合的检查，其余照常（原来就是这样） |

降级和不执行都在开头写明原因、要求的和实际执行的，不会悄悄换掉。下面这台 8.0 的缓存只有 0.25 GB，为了演示把 `cacheUsed` 的 CRIT 阈值调到了 60%：

```
> mt.frag('shop', {thresholds: {cacheUsed: [50, 60]}})
pressureGuard: cacheUsed 78.0%（CRIT ≥ 60%）
    requested: L3 逐个集合的存储统计
     executed: 没有执行
     override: 加 {ignorePressure: true} 照样执行：只跳过压力保护，maxTimeMS、maxColls / budgetMs、打开文件数、maxEntries 等限制照旧

> mt.hot({history: true, thresholds: {cacheUsed: [50, 60]}})
pressureGuard: cacheUsed 78.0%（CRIT ≥ 60%）
    requested: {history: true} L3 再读最近 seconds 秒的 oplog（有条数上限）
     executed: L2 top 两次、$currentOp
     override: 加 {ignorePressure: true} 照样执行：只跳过压力保护，maxTimeMS、maxColls / budgetMs、打开文件数、maxEntries 等限制照旧

-- db.adminCommand({top: 1})，间隔 1 秒采样两次，带 /s 的是每秒的量; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}])
── 各集合的写入（top） ──
...
```

- **`{ignorePressure: true}` 照样执行**：只跳过压力保护，`maxTimeMS`、`maxColls` / `budgetMs`、打开文件数、`maxEntries`、`maxBytes` 这些限制照旧。`mt.desc()`、`mt.bigdocs()` 原有的 `force` 是跳过抽样前的检查，和这个无关，也不绕过压力保护。`mt.check()` 原来的 `{deep: true}` 还能用。
- **看的是连上的这个节点**：L3、L4 的命令也在它上面执行，所以到从节点上跑时看的是从节点的压力。mongos 上没有缓存和票据（它们在各分片上），只看得到连接数，8.0 起还有 mongos 自己的锁队列，看不到的在表头的 `unknown` 里写明没算，`scope` 一行写明看的只是这个 mongos：**它不代表各分片的压力**，而经 mongos 逐个集合的命令（`mt.colls()`、`mt.frag()` 等）会发到各分片。要看分片的压力，连到分片的成员上执行。`mt.shards()` 读的是配置服务器。
- **个别项拿不到的不拦**：老版本、mongos 上没有的项写在 `unknown` 里，按拿到的几项判断。
- **整个检查做不了时是 UNKNOWN，和 CRIT 一样处理**：`serverStatus` 失败（超时、网络错误、没有权限），或者五项一项都拿不到时，看不出压力，就不当作没有压力：能降级的降级，不能降级的不执行，表头的 `pressureGuard` 写 `UNKNOWN` 和原因。确实要执行时加 `{ignorePressure: true}`，其他限制照旧。
- 检查本身是一次 `serverStatus`（不取 `repl`、`metrics`、`locks` 这几段），开销是 L1；不在压力大的时候什么都不多打印。
- `mt.help('名字')` 的“开销”一段里有一行“压力大时”，写明这个命令会怎么做。

### mt.check()：一键体检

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
- SKIP 只表示不适用：单机上副本集相关的几项、存储引擎不是 WiredTiger 时的缓存两项。只能连 mongod，在 mongos 上只打印一行说明。
- `{issues: true}` 显示 WARN、CRIT 和 UNKNOWN。
- **领域的状态**取组内最坏的（CRIT > WARN > UNKNOWN > INFO > OK > SKIP）；组内有 UNKNOWN 或 SKIP 时，`detail` 另外写数量和原因，WARN 不会盖住 UNKNOWN。集合领域还写集合遍历查了几个集合，和检查项的个数分开。
- **下一步**只列 CRIT、WARN 的领域，先 CRIT；命令按检查项写死在一张表里（上表最后一列），都是只读的诊断命令，L1 / L2 的在前；压力保护触发时 L3 的命令注明等压力缓解后再执行。会改东西的操作（`db.fsyncUnlock()`、`setParameter` 等）只在 `advice` 列里，带着前提，不进下一步。MongoTab 从不自动执行这些命令。
- **结论**：全部没问题时写“没有发现问题”；有 UNKNOWN，或者因为 quick、压力保护没执行的 SKIP 时，写“检查不完整”，不说没有问题。不适用的 SKIP（比如单机上的复制）不算没查。
- **`{domain}`**：只显示选中的领域，最后一行的计数也只算这些领域（`{issues: true}` 过滤之前）；不含 `collections` 时不做逐个集合的遍历，和 `quick` 一样是 L2。选了 `collections` 照样受 quick、压力保护、文件数保护和 `maxColls` / `budgetMs` 的限制。名字写错时在发任何请求之前报错。
- 分组时 quick 或压力保护跳过的四项写成 SKIP，`value` 写原因；`{group: false}` 是原来的平铺表，不加 `domain` 列、不写各领域和下一步。
- `advice` 列是建议或者进一步看的只读命令。会改东西的（解除 fsyncLock、打开 TTL 线程、改 profiler 级别、调大 oplog、compact）都先写了前提，比如 fsyncLock 可能是备份在用，要先确认；MongoTab 自己从不执行它们。
- 逐个集合的四项（TTL 超期、冗余索引、没被用过的索引、可回收空间）共用一次遍历：每个库一次 `listCollections`，每个集合一次 `getIndexes`、一次 `$collStats`；运行满 7 天才查 `$indexStats`；每个 TTL 索引再查一次最老的文档。
- 默认最多查 1000 个集合（`maxColls`）、30 秒（`budgetMs`），可以用 `mt.config()` 改；打开的文件和连接快到上限的 80% 也会停（这一条不能关）。按库名、集合名的顺序，到了就停下。没查到的集合不能算没问题：这几项没发现问题时是 UNKNOWN，value 写“只查了前 1000/15000 个集合（maxColls 1000）”；有发现时照常 WARN 并附上这句。最后一行写实际查了几个集合。
- 缓存使用率、缓存脏数据、读写并发票据、等锁队列、连接数里有 CRIT 时，服务器已经很吃力，默认跳过逐个集合的检查，最后一行写明原因；`{ignorePressure: true}` 照样做（见[压力保护](#压力保护)）。
- 4.4 之前 profiler 这一项是 SKIP：`profile` 命令要拿库锁，库上有没提交的事务或长写入时会让写入排队（见 [mt.profile()](#mtprofileprofiler-设置)），`mt.check()` 出事时也要能放心跑，所以不查，用 `mt.profile()` 单独看。
- 读 oplog、列库、profile 和逐个集合的检查要用读票据，都带 `maxTimeMS`。有一条超时，后面的多半也一样：不再一条条等，直接标 UNKNOWN，value 写“没查：前面的 find local.oplog.rs 已经超过 maxTimeMS（10000 ms）”。读票据用完时 `mt.check()` 大约一个 `maxTimeMS` 就结束，不用票据的几项（成员、延迟、缓存、票据、连接数、长操作等）照常出结果。
- 集合很多时可以先 `{quick: true}`，再用 `mt.dupIdx('库')`、`mt.unusedIdx('库')`、`mt.ttl('库')`、`mt.frag('库')` 逐个库看。
- 表里的阈值是默认值，是常见的经验值，不一定适合每个场景（比如离线分析库的长操作、跨机房副本的复制延迟）；WARN 不代表一定有问题，按建议列的命令再细看。
- 阈值可以改：`mt.check({thresholds: {...}})` 只改这一次；`mt.config({checkThresholds: {...}})` 改本会话的默认值，重新 `load()` 会恢复。键见上表的“阈值键”，有 CRIT 的写 `[WARN, CRIT]`，只有 WARN 的写一个数；`oplog` 越低越坏，WARN 要大于等于 CRIT，其余 WARN 不能大于 CRIT；百分比不能超过 100。`mt.help('check')` 列出全部键、默认值和本会话改过的值。
- `mt.config({checkThresholds: ...})` 按键合并：再设一次只改给出的键，某个键给 `null` 恢复默认，`checkThresholds: null` 全部恢复。改过的阈值会列在结果最后一行之前，比如 `改过的阈值：lag 30 / 300 秒，oplog 48 / 6 小时`。
- 值不对（没有这个键、个数不对、顺序反了、不是数字）时只打印一行说明，不跑检查。

### mt.ps()：正在执行的操作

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

### mt.cursors()：打开着的游标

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

### mt.slow()：慢查询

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

### mt.profile()：profiler 设置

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

### mt.digest()：慢操作汇总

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

### mt.qstats()：查询效率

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

### mt.cmdstats()：命令分布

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
- **`failed` 不是业务失败**：是 MongoDB 自己记下的命令失败次数，不是所有返回 `ok: 0` 的。3.6～8.0 实测的结果见 [docs/cmdstats-failed.md](docs/cmdstats-failed.md)：
  - 写入里的错误（重复键、批量写部分失败，`ordered`、unordered 都一样）和 `writeConcernError`，命令返回 `ok: 1`，不算。
  - 没权限的命令 `total`、`failed` 都不加，在这里完全看不到。
  - 4.4 起 `aggregate` 用了不认识的阶段、8.0 上 `find` 的参数类型不对，`total`、`failed` 也都不加；3.6 上 `findAndModify`、`aggregate`、`createIndexes` 失败只加 `total`。
  - 超时、游标不存在、查询写错这类通常都算。
- 3.6、4.4 只列出启动以来用过的命令，5.0 起列出全部（几百个），默认只列这期间执行过的。
- 两次采样之间连到了别的节点或者重启过时，改用第二次的累计值并在开头写明；某个命令的计数变小了的不算进来，在最后列出。

### mt.bigops()：搬运大量数据的读写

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

### mt.explain()：执行计划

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

### mt.explainLog()：对慢日志里的查询做 explain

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

### mt.logQuery()：把慢日志转成查询语句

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

### mt.planCache()：计划缓存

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

### mt.top()：各集合读写耗时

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

### mt.latency()：读写延迟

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

### mt.locks()：谁在等锁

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

### mt.waits()：各种等待

出事时先看一眼都在等什么：锁、读写票据、flow control、写冲突、缓存、应用线程读写盘、WiredTiger 内部的锁放在一张表里。相当于 MySQL 的 `performance_schema.events_waits_summary_global_by_event_name`。执行的是两次 `db.serverStatus()`（默认间隔 1 秒）和一次 `$currentOp`。

```js
mt.waits()                 // 这 1 秒里的各种等待
mt.waits({interval: 5})    // 采样间隔 5 秒
mt.waits({interval: 0})    // 只取一次，启动以来的累计值
mt.waits({all: true})      // 没有等待的行也列出来
```

| 字段 | 说明 |
|---|---|
| `activeOps` / `waitingForLock` / `waitingForFlowControl`（表头） | 这一刻客户端连接上在执行的操作几个；在等锁、在等 flow control 的几个（包括内部线程） |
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

### mt.conflicts()：写冲突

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

### mt.hot()：热点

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

#### 最近一段时间：`{history: true}`

执行中的写操作只是一个瞬间，写入都很快时很难碰上。加上 `{history: true}` 再读最近 30 秒的 oplog，按文档数一数谁被写得最多：

```js
mt.hot('shop', {history: true})                      // 最近 30 秒被更新得最多的文档
mt.hot({history: true, op: 'write', seconds: 60})    // 插入、更新、删除合在一起，看最近 60 秒
```

| 选项 | 说明 |
|---|---|
| `seconds` | 读最近几秒的 oplog，默认 30 |
| `op` | 统计哪种写入：`'update'`（默认，热点更新最容易和写冲突有关）、`'insert'`、`'delete'`、`'write'`（合计，多一列 `writes`：更新、插入、删除各几次） |
| `maxEntries` | 最多读几条 oplog，默认 50000，读到就停 |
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

- **怎么读 oplog**：服务端只按时间读（从 `seconds` 秒前开始，4.4 之前带 `oplogReplay`，不会扫整个 oplog），集合和操作在 shell 里过滤，读到 `maxEntries` 条就停；不带集合条件，是因为目标集合只占一小部分时服务端还是要把整段时间读完。读到上限、超过 `maxTimeMS` 时，表下写明实际覆盖了多久。上面这次读了 2.8 万条，不到 1 秒。在主节点上也有开销，可以连从节点跑（oplog 一样）。
- **数的是文档级的写入**：一条 `updateMany` 改了几条文档，oplog 里就有几条；没改动的 update 不进 oplog；只有写成功了的，冲突重试、最后失败的看 `mt.conflicts()`。文档按 `_id` 算。
- **事务**：`applyOps` 展开，每一项算一次。4.2 起拆成多条的大事务照常算。跨分片事务（`prepare`）要在读到的范围里看到提交才算，回滚的不算，没看到提交的在表下写明有几次。
- **经 mongos** 看不了 oplog：连各分片的成员（最好是从节点）执行。

### mt.txns()：未提交的事务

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

### mt.repl()：副本集状态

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
-- rs.status(); local.oplog.rs first / last; db.serverStatus().metrics.repl，间隔 1 秒采样两次，带 /s 的是每秒的量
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
注意：回放跟不上拉取：buffer 每秒多 146.9 条。瓶颈在这个节点的回放（锁如 fsyncLock、磁盘、索引多、大事务），不在网络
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

- 从节点上按拉取、回放、buffer 判断延迟卡在哪一段，各给一行提示：buffer 在涨（回放跟不上拉取，瓶颈在这个节点的回放：锁、磁盘、索引多、大事务）；buffer 里有东西却一条也没回放、也不涨（这个节点卡住了，比如 `fsyncLock`；实测 8.0 上这时拉取也会停）；落后 10 秒以上 buffer 却是空的（拉取跟不上：网络或同步源的负载）；没有同步源；buffer 用了 80% 以上（满了会暂停拉取）。
- 延迟趋势：`optimeDate` 只精确到秒，所以 `interval` 至少 5 秒才算（建议 10），变化在 1 秒以内算 `STABLE`。远端成员的位置来自心跳，两次之间心跳没更新、状态或同步源变了、重启了、换主或 term 变了、位置倒退了，写 `UNKNOWN`。延迟成员按 `excessLag`（延迟 − 配置的延迟）算，追到配置的延迟就算追上。`catchUpIn` 假设主节点的写入量不变；主节点这段时间没写入时另有提示。采样时没指定 `cols` / `exclude` 就不列 `health`、`optime`、`pingMs`、`lastHeartbeat`，免得表格太宽。
- 余量按实际同步源算：同步源在别的节点的成员不算，提示到同步源上看。不预测多久会掉出窗口：窗口的起点移动多快取决于写入量，延迟变大不等于余量变小（上面 `db2` 的延迟没变，余量还在涨）。余量不到窗口的一半、而且落后 1 分钟以上时提示。
- 要不要重新初始同步不靠推算：成员是 `RECOVERING`、心跳消息里报 too stale 时，原样引用。
- 回放的条数用 `apply.batchSize`：各版本都和拉取的条数对得上（实测 8.0 的 `apply.ops` 是它的两倍）。
- 主节点上没有拉取和回放，只给多数派提交点和 oplog 余量，并提示连从节点看。

### mt.rsconf()：副本集配置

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
  - STARTUP2 能投票、不能确认写入。5.0 起新加的成员初始同步完成前不投票，`rs.conf()` 里看不出来，按 `rs.status()` 的投票成员数认出来；已有成员重新做初始同步时照样投票。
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

### mt.elections()：选举和换主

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

### mt.concern()：读写关注的各层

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

### mt.flow()：flow control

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

### mt.initialSync()：初始同步的进度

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

### mt.shards()：分片集群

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

### mt.balancer()：均衡器和块迁移

`sh.status()` 只告诉你“最近 24 小时成功迁了几次、失败几次”；`mt.balancer()` 把每次迁移列出来：哪个集合、从哪个分片到哪个分片、哪个范围、复制了多少文档、花了多久、成没成功。要连 mongos。

```js
mt.balancer()                      // 最近 24 小时的迁移，新的在前，最多 20 条
mt.balancer('shop.orders')         // 只看一个集合；传库名看这个库的所有集合
mt.balancer({hours: 168, n: 0})    // 最近 7 天的全部迁移
```

最多读最近 2 万条记录，超过时表下注明。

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
-- balancerStatus; config.settings / migrations / actionlog / changelog / collections {noBalance: true}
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

### mt.dbs()：各库大小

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

### mt.colls()：各集合大小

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

### mt.desc()：集合的字段结构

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
- 要抽的不少于集合的 5% 时，`$sample` 会扫描整个集合再随机排序；集合超过 10 万条或数据超过 64 MB 时不执行，提示一个少于 5% 的条数，加 `{force: true}` 才照样抽。只看条数不够：3000 条 1 MB 的文档抽 1000 条，就要扫 3 GB 再排序（3.6 上排序超过 100 MB 内存直接报错）。
- 抽到的文档一条条读，累计到 `maxBytes`（默认 64 MB，`0` = 不限）就停，表下写明实际分析了多少条：文档很大时 1000 条可能就是几个 GB，要从服务器读出来、传回来、放在 shell 的内存里。实测 3000 条 1 MB 的文档，默认读到 64.9 MB（68 条）就停。
- 视图和时序集合上 `$sample` 会全表扫描（实测 7.0：视图抽 1000 条扫了底层 5 万条，时序集合扫了全部 83 万个桶），所以默认改成取前 `sample` 条，表下注明不是随机抽样。视图的管道里（包括它依赖的视图）有 `$group`、`$sort` 等要读完全部数据的阶段时，取前几条也要先跑完整条管道，所以不执行，提示加 `{force: true}` 或者看底层集合。
- 字段按它在文档里的平均位置排，子字段紧跟在父字段后面。
- `$sample` 偏向大文档（实测见 [mt.bigdocs()](#mtbigdocs集合里的大文档)）：大文档和小文档的字段不一样时，`present` 的比例会偏向大文档的。
- `number` 是 int 和 double（shell 里分不出来），`long`、`decimal` 单独列出；同一个字段有多种类型（如上面 `amount` 有 13% 是 null）往往是数据问题的线索。

### mt.bigdocs()：集合里的大文档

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
- `$sample` 的检查同 `mt.desc()`：视图、时序集合默认取前几条；要抽的不少于集合的 5% 又是大集合时不执行。
- 数组有多长看 `mt.desc()` 的 `maxLen` 列。

### mt.frag()：可回收的磁盘空间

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

### mt.idx()：索引

相当于 `SHOW INDEX FROM t`。

```js
mt.idx('orders')          // 当前库的 orders
mt.idx('shop.orders')     // 指定库
mt.idx(db.orders)         // 集合对象
```

用 `getIndexes()` 拿索引定义，`$indexStats` 拿使用次数，`$collStats` 拿每个索引的大小。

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
```

### mt.unusedIdx()：没被用过的索引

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

### mt.dupIdx()：冗余索引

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

### mt.builds()：正在建的索引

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

### mt.conns()：连接来源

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

### mt.pool()：连出去的连接池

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

### mt.users()：用户和自定义角色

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

### mt.oplog()：oplog 窗口

相当于 `SHOW BINARY LOGS`，和 `rs.printReplicationInfo()` 看的是同一件事：oplog 能覆盖多长时间。只能在副本集成员上执行。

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
-- rs.printReplicationInfo()
 maxLogical: 1.4 GB
usedLogical: 9.5 MB
       fill: 0.7%
       disk: 1.4 MB
 firstEvent: 2026-11-22 10:32:04
  lastEvent: 2026-11-22 10:32:19
     window: 15s (0.00 h)
        now: 2026-11-22 10:32:31.489
oplog 还没写满（用了 0.7%）：窗口是从最早一条到现在，还会变长；不到 1 小时，估不出写满后能覆盖多久
```

示例是刚建好的副本集，所以窗口只有几十秒，`mt.check()` 里这一项是 INFO 而不是 CRIT。生产环境 oplog 写满以后，窗口一般要有几十个小时以上。

### mt.status()：关键指标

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

### mt.host()：机器和进程信息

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

### mt.vars()：运行参数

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

### mt.engine()：存储引擎状态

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

### mt.mem()：内存都花在哪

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

### mt.cache()：谁占着缓存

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

### mt.ttl()：TTL 索引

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

### mt.log()：最近的日志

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

### 也可以直接套原生命令

| MySQL 习惯 | mongosh + MongoTab |
|---|---|
| `SHOW PROCESSLIST` | `t(db.currentOp({active: true}).inprog, 'opid,secs_running,op,ns,client,desc')` |
| `SHOW SLAVE STATUS` | `t(rs.status().members, 'name,stateStr,health,optimeDate,syncSourceHost,lastHeartbeat')` |
| `SHOW DATABASES` | `t(db.adminCommand({listDatabases: 1}).databases)` |
| `SHOW INDEX FROM t` | `t(db.orders.getIndexes())` |
| `SHOW GLOBAL STATUS` | `t(db.serverStatus(), 'connections,opcounters,mem')` |

单个大文档（`rs.status()`、`serverStatus()`）先竖排列出普通字段，里面的文档数组（如 `members`）会单独成子表。
选列也能指到子表：`t(rs.status(), 'set,myState,members.name,members.stateStr')`。

想查更多 MySQL 命令在 MongoDB 里怎么写，可以用在线工具 [DBA Command Finder](https://www.solidstack.io/dba-command-finder)（打开网页就能用，不用安装）：输入 MySQL 命令或要做的事（比如 `SHOW SLAVE STATUS\G`、“锁等待”），就能看到对应的 mongosh 命令，以及各版本能不能用、字段怎么对应。每条命令都在真实数据库上逐个版本实测过，也覆盖 Redis、PostgreSQL、TiDB。查到的命令套上 `t()` / `g()`，结果就是表格。

源码、测试和数据在 [yinx0004/dba-command-finder](https://github.com/yinx0004/dba-command-finder)，发现缺的命令或者结果不对，欢迎[提 issue](https://github.com/yinx0004/dba-command-finder/issues/new)。

## 显示约定

| BSON | 显示 |
|---|---|
| ObjectId | hex 字符串 |
| Date | `2024-01-01 08:30:00[.123]`，默认 UTC，可配时区 |
| Long / Int32 / Double / Decimal128 | 数字，右对齐 |
| Timestamp | `2023-11-14 22:13:20 (1700000000:3)` |
| UUID / Binary subtype 3、4 | UUID 字符串 |
| 其他 Binary | `Binary(子类型, base64 前缀..., N bytes)` |
| 值为 null | `NULL` |
| 空字符串 `""` | 空白（和 MySQL 一样） |
| **文档里没有这个字段** | **`(无字段)`**，终端里变暗；英文为 `(missing)` |
| 字符串里的换行 / tab | `\n` / `\t` |

```
+-----+---------+--------+----------+----------+
| _id | orderNo | remark | coupon   | qty      |
+-----+---------+--------+----------+----------+
|   1 | SO1     | NULL   |          |        2 |
|   2 | SO2     |        | VIP10    | (无字段) |
+-----+---------+--------+----------+----------+
```

竖排（`g()`）里不存在的字段直接不显示。`mt.csv()` 的约定和表格相同：`NULL`、空、`(无字段)`。
贴进 Excel 后 `NULL` 和 `(无字段)` 是普通文字，不是空单元格。

中文按 2 列宽对齐。超过 `maxCol`（默认 40）的单元格截断为 `...`，竖排不截断。

## 配置项

各选项的默认值和说明见[选项一览](#选项一览)，会话里用 [`mt.config()`](#会话默认值mtconfig) 修改。

`missingText` 不设时跟随语言显示 `(无字段)` / `(missing)`；自己设了就固定用设的值，例如 `mt.config({missingText: '-'})`，设成 `''` 则留空。

环境变量（加载时读取）：

- `MONGOTAB_TZ=+08:00`：默认时区。写错了会回退到 UTC 并给出提示。
- `MONGOTAB_LANG=zh` 或 `en`：帮助和提示信息的语言。不设时跟随 `LC_ALL` / `LC_MESSAGES` / `LANG`（以 `zh` 开头为中文，其余为英文）。会话里也可以用 `mt.config({lang: 'zh'})` 切换。

## 兼容性

每个 PR 和每次推送到 main 都会在 GitHub Actions 里跑 [test/compat.js](test/compat.js)（连真实数据库）：

- mongosh：MongoDB 4.4、5.0、6.0、7.0、8.0 各配 mongosh 1.8.0 和 2.x 最新版；MongoDB 4.0 配 mongosh 1.8.0 和 1.10.6（mongosh 2.x 连不了 4.0）。共 12 组。
- 老的 mongo shell：MongoDB 3.6、4.0、4.2、4.4、5.0，各用自带的 `mongo` 连同版本的服务器。共 5 组。

都是单节点副本集。这些组里 `test/run.sh` 跑完 compat.js 后还做一次只读审计：把命令日志级别调成 1（每条命令都记日志），从一个单独的客户端容器把每个 `mt` 命令跑一遍（[test/audit.js](test/audit.js)），再读服务端日志，检查这个客户端发出的每条命令都在只读命令的清单里、没有写入的日志行（[test/audit-check.js](test/audit-check.js)）。按客户端的地址和服务端时间认出审计的连接（3.6 的老 shell 不发连接串里的 appName）；4.4 起的 JSON 日志和之前的文本日志都读。另外在一个分片集群（配置服务器、3 个分片、mongos，见 [test/shard.sh](test/shard.sh)）上跑 [test/shard.js](test/shard.js)，再停掉一个分片跑 [test/shard-down.js](test/shard-down.js)：MongoDB 3.6（老 `mongo`）、4.4（mongosh 1.8.0）、5.0、7.0、8.0（mongosh 2.x），共 5 组。在开了 `--auth` 的 mongod 上跑 [test/auth.js](test/auth.js)（见 [test/auth.sh](test/auth.sh)，以 root 和一个没有查看用户权限的用户登录）：3.6（老 `mongo`）、4.4（mongosh 1.8.0）、8.0（mongosh 2.x），共 3 组。在一个两成员的副本集上跑 [test/flow.js](test/flow.js)（见 [test/flow.sh](test/flow.sh)：正常时、从节点 `fsyncLock` 后主节点限流时、从节点追上之后，以及在从节点上）：4.2（老 `mongo`）、4.4（mongosh 1.8.0）、8.0（mongosh 2.x），共 3 组。让一个新成员做初始同步，用 failpoint 停在各个阶段跑 [test/isync.js](test/isync.js)（见 [test/isync.sh](test/isync.sh)：前两次尝试失败后复制到一半、在主节点上、快完成时、完成后）：3.6（老 `mongo`）、4.4（mongosh 1.8.0）、8.0（mongosh 2.x），共 3 组。在一个带仲裁节点的副本集（主节点打开了写关注计数）上跑 [test/concern.js](test/concern.js)（见 [test/concern.sh](test/concern.sh)：隐含默认值、各级别的计数、连接上的设置、用 `setDefaultRWConcern` 设置之后；之后再加一个延迟 30 秒的成员跑 [test/lag.js](test/lag.js)，看 `mt.check()` 的复制延迟只算超出设定的部分；最后让主节点退位，等它凭优先级把主抢回来，跑 [test/elect.js](test/elect.js) 看 `mt.elections()` 的当选原因、前任和换主历史）：4.2（老 `mongo`）、4.4（mongosh 1.8.0）、8.0（mongosh 2.x），共 3 组。还跑 [test/format.js](test/format.js)（不连数据库，只测排版、`load()` 路径和 `MONGOTAB_LANG` / `MONGOTAB_TZ` 环境变量）：Linux、macOS、Windows 上的 mongosh 1.8.0 和 2.14.2，以及上面 5 个版本的老 `mongo`。

本地跑（需要 Docker）：

```bash
test/run.sh mongo:7.0
```

```bash
# 第二个参数指定客户端镜像：mongo:6.0.4 带 mongosh 1.8.0
test/run.sh mongo:4.4 mongo:6.0.4
```

```bash
# 镜像里没有 mongosh 时自动用老的 mongo；两个都有时用 MONGO_SHELL=mongo 指定
test/run.sh mongo:4.0
MONGO_SHELL=mongo test/run.sh mongo:5.0
```

```bash
# 分片集群上的测试
test/shard.sh mongo:7.0
MONGO_SHELL=mongo test/shard.sh mongo:3.6
```

```bash
# 开了认证的 mongod 上的测试
test/auth.sh mongo:7.0
MONGO_SHELL=mongo test/auth.sh mongo:3.6
```

```bash
# 两成员副本集上的 flow control 测试
test/flow.sh mongo:7.0
MONGO_SHELL=mongo test/flow.sh mongo:4.2
```

```bash
# 初始同步的测试
test/isync.sh mongo:7.0
MONGO_SHELL=mongo test/isync.sh mongo:3.6
```

```bash
# 读写关注的测试（带仲裁节点的副本集）
test/concern.sh mongo:7.0
MONGO_SHELL=mongo test/concern.sh mongo:4.2
```

```bash
# metrics.commands 的 failed 算什么（测的是 MongoDB 本身，不在 CI 里，结果见 docs/cmdstats-failed.md）
test/cmdfail.sh mongo:3.6 mongo:4.4 mongo:8.0
```

```bash
# 只测排版，不连数据库
mongosh --nodb test/format.js
test/format.sh mongo:4.0
```

### 老的 mongo shell

从 [v0.2.0](https://github.com/yinx0004/mongosh-table/releases/tag/v0.2.0) 起，MongoDB 5.0 及更早版本自带的老 `mongo` 命令（提示符像 `rs0:PRIMARY>`）也能用，加载方法和 mongosh 一样，把命令里的 `mongosh` 换成 `mongo` 即可：

```js
load('/path/to/mongotab.js')
```

```bash
mongo "mongodb://user@host:27017/admin" /path/to/mongotab.js --shell
```

> **版本说明**：v0.1.x 不支持老 shell。v0.1.0 在老 shell 里加载会报 `TypeError: root is undefined`，v0.1.1 会提示“MongoTab 需要 mongosh”。遇到这两种情况，按[下载](#下载)换成最新版即可。改动和测试范围见 [v0.2.0 release 说明](https://github.com/yinx0004/mongosh-table/releases/tag/v0.2.0)。

表格、竖排、CSV 和各种 BSON 类型的显示和 mongosh 里一样，只有下面几点不同，因为老 shell 缺少 mongosh 自带的这些能力：

| | mongosh | 老 mongo shell |
|---|---|---|
| 时区 | `'UTC'`、`'local'`、`'+08:00'`、`'Asia/Shanghai'` | 不支持 `'Asia/Shanghai'` 这样的时区名，用 `'+08:00'` 这样的偏移 |
| `MONGOTAB_LANG` / `MONGOTAB_TZ` | 都能读 | 4.4、5.0 能读；3.6–4.2 读不到，默认英文、UTC，用 `mt.config({lang: 'zh', tz: '+08:00'})` 切换 |
| 终端宽度 | 自动检测 | 读不到，按 160 列算；终端较窄时用 `mt.config({width: 120})` |
| 颜色 | 终端里自动开启 | 默认关闭，用 `mt.config({color: true})` 打开 |

每次连接都要设的话，可以一起写在启动命令里：

```bash
mongo "mongodb://user@host:27017/admin" --eval "load('/path/to/mongotab.js'); mt.config({lang: 'zh', tz: '+08:00'})" --shell
```

### MongoDB 4.0

MongoDB 4.0 用老的 `mongo`（见上一节）或 **mongosh 1.x** 都可以；mongosh 2.x 不行，它最低要求 MongoDB 4.2，连 4.0 会报 `requires at least 8 (MongoDB 4.2)`。

想用 mongosh 的话，1.x 解压就能用，不需要 root，也不影响机器上原来的 `mongo`。以 Linux x64 为例（1.10.6 是 1.x 的最后一版）：

```bash
curl -fLO https://downloads.mongodb.com/compass/mongosh-1.10.6-linux-x64.tgz && tar xzf mongosh-1.10.6-linux-x64.tgz
```

```bash
./mongosh-1.10.6-linux-x64/bin/mongosh "mongodb://user@host:27017/admin" /path/to/mongotab.js --shell
```

其他系统把链接里的 `linux-x64.tgz` 换成 `darwin-arm64.zip`（Apple 芯片的 Mac）、`darwin-x64.zip`（Intel Mac）或 `win32-x64.zip`（Windows）。

## License

[MIT](LICENSE) © 2026 Sherry Yin
