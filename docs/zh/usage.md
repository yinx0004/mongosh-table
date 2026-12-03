# 用法

**中文** | [English](../en/usage.md) · [← README](../../README.md)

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
mt.ps() / mt.slow() / mt.colls() ...            // DBA 常用命令，见 commands.md
mt.help()                                       // 帮助：用法、选项（显示当前值）、会话设置；t() / g() 不带参数也是帮助
mt.cmds()                                       // 按类别列出全部 DBA 命令
mt.check()                                      // 一键体检：常见问题汇成一张表
mt.help('ps')                                   // 某个命令的详细用法、选项和输出的每一列
```

下面的示例都来自一个 3 节点副本集（`db1` / `db2` / `db3`），`shop.orders` 里有 2 万条订单，输出是真实跑出来的。

## 表格和竖排：t() / g()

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

## 选列和排除列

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

## 行数：limit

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

## 时间和时区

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

## 导出 CSV：mt.csv()

```js
mt.csv(db.orders.find({status: 'PAID'}), 'orderNo,customer.name,amount')
```

- 参数和 `t()` 一样：选列、排除列、`limit`、`tz` 都能用。游标最多取 `limit` 行，数组全部输出。
- 含逗号、引号、换行的值按 CSV 规则加引号；不输出颜色和页脚，可以直接复制进 Excel。
- 控制字符只留 TAB 和换行（按 CSV 规则放在引号里），其余的（ESC 等）写成 `\xNN`，终端不会执行。
- 公式注入的缓解：字符串（值和表头）以 `=` `+` `-` `@` 开头（前面有空白、全角的 `＝＋－＠` 也算），或者以 TAB、回车、换行开头时，前面加一个 `'`，免得电子表格把它当成公式执行。数字、日期等不是字符串的不动。这只是缓解，不保证所有电子表格软件、以及保存后再打开的情况都安全。
- 所以 CSV 不是无损导出：加了 `'` 或转义的值和原来的字符串不一样（比如 `-5`、`+86 138...` 这样的字符串会变成 `'-5`、`'+86 138...`）；要原样的数据用 `mongoexport`。
- `NULL`、空字符串、`(无字段)` 的约定和表格相同。

```
> mt.csv(db.orders.find().sort({_id: 1}).limit(3), 'orderNo,customer.name,amount,remark')
orderNo,customer.name,amount,remark
SO20240101000,张三,0.5,(无字段)
SO20240101001,Alice,1.5,NULL
SO20240101002,Bob,2.5,(无字段)
```

## 选项一览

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
| `maxTimeMS` | `10000` | 要读票据的命令（列库、列集合和索引、读 oplog、逐集合统计、抽样等）和 `$currentOp` 每次最多执行多久（毫秒），`0` 不限，见 [DBA 常用命令](commands.md) 里的“生产上的保护” |
| `maxColls` | `1000` | 逐个集合查的命令（`mt.cache()`、`mt.unusedIdx()` 等）最多查几个集合，`0` 不限 |
| `budgetMs` | `30000` | 逐个集合查的命令最多花多少毫秒，从开始列集合算起（列集合也算在里面），`0` 不限；`mt.conns()` 取 `$currentOp` 的结果也算在里面（软预算，只在两批结果之间检查） |
| `enumLimit` | `10000` | `mt.conns()` 当前连接数到了这么多就不枚举连接，`{all: true}` 照样枚举；必须是正整数 |
| `checkThresholds` | `null` | `mt.check()` 的阈值，如 `{lag: [30, 300]}`，按键合并，见 [mt.check()](activity.md#mtcheck一键体检) |

DBA 命令另有自己的选项（`secs`、`ns`、`sort`、`interval`...），见各命令的说明（[README 的命令一览](../../README.md#命令一览)）。

## 会话默认值：mt.config()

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

## 也可以直接套原生命令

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
| 其他控制字符（ESC、BEL 等），字段名里的也一样 | `\x1b`、`\x07` 这样的转义，终端不会执行 |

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
