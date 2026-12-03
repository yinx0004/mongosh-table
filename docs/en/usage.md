# Usage

[中文](../zh/usage.md) | **English** · [← README](../../README.en.md)

Quick reference first; the sections below have the details.

```js
t(db.orders.find({status: 'PAID'}))          // table; switches to vertical when too wide
g(db.orders.findOne())                       // vertical, like \G
t(db.orders.find(), 'orderNo,customer,amount')   // pick columns; customer = all of customer.*
t(db.orders.find(), {exclude: 'items,raw.*'})    // exclude columns
t(db.orders.find(), {limit: 200})                // 50 rows by default
t(db.orders.find(), {tz: '+08:00'})              // show times in UTC+8 for this call
mt.csv(db.orders.find(), 'orderNo,amount')      // print CSV to paste into Excel
mt.config({tz: 'Asia/Shanghai', maxCol: 60})    // change defaults for this session
mt.ps() / mt.slow() / mt.colls() ...            // DBA commands, see commands.md
mt.help()                                       // help: usage, options (with current values), session settings; t() / g() with no arguments too
mt.cmds()                                       // every DBA command, by category
mt.check()                                      // health check: common problems in one table
mt.help('ps')                                   // detailed usage, options and output columns of one command
```

All examples below come from a 3-node replica set (`db1` / `db2` / `db3`) with 20,000 orders in `shop.orders`; the output is real.

## Tables and vertical output: t() / g()

```js
t(x)                 // table
t(x, 'a,b,c')        // a string as the second argument picks columns
t(x, {limit: 200})   // an object as the second argument sets options, see "All options"
g(x)                 // vertical; same arguments as t()
```

`x` can be:

| Input | Examples | Shown as |
|---|---|---|
| A cursor | `find()`, `aggregate()`, with or without `.sort()` / `.limit()` | One row per document, at most `limit` rows (50 by default) |
| An array | `toArray()`, `getIndexes()`, `currentOp().inprog`, `rs.status().members` | One row per element |
| A single document | `findOne()`, `rs.status()`, `serverStatus()`, `db.stats()` | Vertical `field: value`; arrays of documents inside become sub-tables |
| Anything else | a number, a string | Printed as is |

- **Table or vertical**: `t()` builds a table and switches to vertical output when it is wider than the terminal; `{table: true}` always keeps the table (the terminal wraps long lines). `g()` is always vertical, the same as `t(x, {vertical: true})`.
- **Nested documents** become `a.b` columns such as `customer.name`; `{depth: 1}` expands one level only and puts anything deeper in a single cell, like `{city: Shanghai, zip: 200000}`.
- **Plain arrays** show as `[a, b]` and arrays of documents as `[{...}, {...}]`; inside a single document, an array of documents (such as `members` in `rs.status()`) becomes its own sub-table.
- **Column order** follows the order in which fields first appear; a document without a field shows `(missing)`, see [Display conventions](#display-conventions).
- Numbers are right-aligned; CJK characters count as two columns; cells longer than `maxCol` (40 by default) are cut to `...` in tables, never in vertical output.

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
          _id: 6b02a27307cd0862525ce7b2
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

## Picking and excluding columns

```js
t(x, 'orderNo,customer,amount')            // a comma-separated string
t(x, ['orderNo', 'customer', 'amount'])    // or an array
t(x, {cols: 'orderNo,amount', limit: 10})  // use cols together with other options
t(x, {exclude: '_id,items,raw.*'})         // exclude columns
```

- Columns appear in the order you list them.
- `customer` means `customer` plus all of `customer.*`.
- Wildcards: `*` matches any characters and `?` matches one, e.g. `'*.name'`, `'customer.*'`, `'item?'`.
- `cols` and `exclude` work together: pick first, then exclude.
- For a single document, columns can reach into sub-tables: `'members.name'` shows only the `name` column of `members`; if nothing about `members` is listed, that sub-table is left out.

```
> t(db.orders.find().sort({_id: 1}).limit(2), {exclude: '_id,items'})
+---------------+--------+--------+---------------+--------------+---------------------+-----------+-----------+-----------+
| orderNo       | status | amount | customer.name | customer.vip | createdAt           | level     | coupon    | remark    |
+---------------+--------+--------+---------------+--------------+---------------------+-----------+-----------+-----------+
| SO20240101000 | NEW    |    0.5 | 张三          | true         | 2024-01-01 08:30:00 | gold      | (missing) | (missing) |
| SO20240101001 | PAID   |    1.5 | Alice         | false        | 2024-01-01 08:31:00 | (missing) |           | NULL      |
+---------------+--------+--------+---------------+--------------+---------------------+-----------+-----------+-----------+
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

## Row limit

- Cursors show at most 50 rows by default. When there are more, the footer tells you how to see them:

```
> t(db.orders.find().sort({_id: 1}), {cols: 'orderNo,status', limit: 3})
+---------------+--------+
| orderNo       | status |
+---------------+--------+
| SO20240101000 | NEW    |
| SO20240101001 | PAID   |
| SO20240101002 | PAID   |
+---------------+--------+
3 rows in set  (showing the first 3 rows, more available; use t(x, {limit: 200}) to see more)
```

- `{limit: 0}` means no limit; `mt.config({limit: 200})` changes the default for the session.
- Arrays are cut at `limit` too, and the footer says "showing the first M of N rows".
- To fetch less from the server, put `.limit(n)` on the cursor itself; that saves traffic compared with `{limit: n}`.

## Dates and time zones

Dates show in UTC as `2024-01-01 08:30:00`, with `.123` when there are milliseconds.

```js
t(x, {tz: '+08:00'})          // UTC+8 for this call
t(x, {tz: 'Asia/Shanghai'})   // an IANA name (not in the legacy mongo shell; use an offset there)
t(x, {tz: 'local'})           // the time zone of the machine running the shell
mt.config({tz: '+08:00'})     // default for this session
```

You can also set `MONGOTAB_TZ=+08:00` before starting the shell, see [Options](#options).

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

## CSV export: mt.csv()

```js
mt.csv(db.orders.find({status: 'PAID'}), 'orderNo,customer.name,amount')
```

- Same arguments as `t()`: columns, `exclude`, `limit` and `tz` all work. Cursors stop at `limit` rows; arrays are printed in full.
- Values with commas, quotes or line breaks are quoted by CSV rules; there are no colors or footer, so you can paste the output straight into Excel.
- Of the control characters only TAB and line breaks are kept (quoted by CSV rules); the rest (ESC...) are written as `\xNN`, so the terminal never runs them.
- Formula injection mitigation: a string (value or header) that starts with `=` `+` `-` `@` (also after leading spaces, and the full-width `＝＋－＠`), or with a TAB, carriage return or line feed, gets a leading `'` so a spreadsheet does not run it as a formula. Numbers, dates and other non-string values are left alone. This is a mitigation, not a guarantee for every spreadsheet program or for files saved and opened again.
- So CSV is not a lossless export: a value with a leading `'` or an escape differs from the original string (strings such as `-5` or `+86 138...` become `'-5`, `'+86 138...`); use `mongoexport` for the raw data.
- `NULL`, empty strings and `(missing)` follow the same conventions as tables.

```
> mt.csv(db.orders.find().sort({_id: 1}).limit(3), 'orderNo,customer.name,amount,remark')
orderNo,customer.name,amount,remark
SO20240101000,张三,0.5,(missing)
SO20240101001,Alice,1.5,NULL
SO20240101002,Bob,2.5,(missing)
```

## All options

Every option can be passed to a single call (`t(x, {maxCol: 80})`) or set as the session default with `mt.config()`.

| Option | Default | Meaning |
|---|---|---|
| `cols` | all | Only these columns, see "Picking and excluding columns" |
| `exclude` | none | Leave these columns out |
| `limit` | `50` | Max rows for cursors and arrays; `0` = no limit |
| `table` | `false` | Always a table, never switch to vertical |
| `vertical` | `false` | Always vertical; `g()` is `vertical: true` |
| `tz` | `'UTC'` | Time zone: `'UTC'`, `'local'`, `'+08:00'`, `'Asia/Shanghai'` |
| `maxCol` | `40` | Max width of a table cell; longer values are cut to `...`; `0` = never cut |
| `width` | auto | Terminal width; wider tables switch to vertical. 160 when it cannot be detected |
| `depth` | all | How many levels of nested documents to expand |
| `color` | auto | `true` / `false`: bold headers, dimmed `(missing)` and so on; off when not a terminal |
| `nullText` | `'NULL'` | What a null value shows as |
| `missingText` | follows `lang` | What a missing field shows as: `(missing)` / `(无字段)` by default |
| `lang` | auto | `'en'` / `'zh'`: language of messages and help |
| `showCmd` | `true` | DBA commands print the native command first |
| `maxTimeMS` | `10000` | time limit in ms for each command that needs a read ticket (listing databases, collections and indexes, oplog reads, per-collection stats, sampling...) and for `$currentOp`; `0` = none; see "Production safeguards" in [For DBAs](commands.md) |
| `maxColls` | `1000` | how many collections the per-collection commands (`mt.cache()`, `mt.unusedIdx()`...) look at; `0` = all |
| `budgetMs` | `30000` | how long the per-collection commands may take, in ms, counted from when they start listing collections (the listing counts too); `0` = no limit; also covers reading `$currentOp` results in `mt.conns()` (a soft budget, checked between batches) |
| `enumLimit` | `10000` | at this many current connections `mt.conns()` does not enumerate them; `{all: true}` does anyway; a positive integer |
| `checkThresholds` | `null` | `mt.check()` thresholds, e.g. `{lag: [30, 300]}`, merged by key; see [mt.check()](activity.md#mtcheck-health-check) |

DBA commands have their own options too (`secs`, `ns`, `sort`, `interval`...); see each command ([the command list in the README](../../README.en.md#commands)).

## Session defaults: mt.config()

```js
mt.config()                                  // show the current settings
mt.config({tz: '+08:00', limit: 100})        // change them for this session
```

```
> mt.config()
{"limit":50,"maxCol":40,"tz":"UTC","nullText":"NULL","missingText":null,"color":null,"width":200,"depth":null,"showCmd":true,"maxTimeMS":10000,"maxColls":1000,"budgetMs":30000,"enumLimit":10000,"checkThresholds":null,"lang":"en"}
```

- Settings last for the current shell session only; running `load()` again also resets them.
- To make them stick, use the `MONGOTAB_TZ` and `MONGOTAB_LANG` environment variables, see [Options](#options).
- If the names `t`, `g` or `mt` are already taken by another script, MongoTab leaves them alone and says so when it loads; use `mongotab.table()`, `mongotab.vertical()`, `mongotab.ps()` and so on instead, which work the same way.

## Or wrap the native commands yourself

| MySQL habit | mongosh + MongoTab |
|---|---|
| `SHOW PROCESSLIST` | `t(db.currentOp({active: true}).inprog, 'opid,secs_running,op,ns,client,desc')` |
| `SHOW REPLICA STATUS` | `t(rs.status().members, 'name,stateStr,health,optimeDate,syncSourceHost,lastHeartbeat')` |
| `SHOW DATABASES` | `t(db.adminCommand({listDatabases: 1}).databases)` |
| `SHOW INDEX FROM t` | `t(db.orders.getIndexes())` |
| `SHOW GLOBAL STATUS` | `t(db.serverStatus(), 'connections,opcounters,mem')` |

A single large document (`rs.status()`, `serverStatus()`) is shown as vertical key/value pairs, and any array of documents inside it (such as `members`) becomes its own sub-table.
Column selection can reach into sub-tables too: `t(rs.status(), 'set,myState,members.name,members.stateStr')`.

To look up more MySQL commands and their MongoDB equivalents, try the online tool [DBA Command Finder](https://www.solidstack.io/dba-command-finder) (runs in your browser, nothing to install; in Chinese): type a MySQL command or what you want to do (e.g. `SHOW SLAVE STATUS\G`) and it shows the matching mongosh command, which versions support it and how the fields map. Every command is tested on real databases version by version, and it also covers Redis, PostgreSQL and TiDB. Wrap what you find in `t()` / `g()` to get a table.

The source, tests and data are in [yinx0004/dba-command-finder](https://github.com/yinx0004/dba-command-finder); if a command is missing or wrong, please [open an issue](https://github.com/yinx0004/dba-command-finder/issues/new).

## Display conventions

| BSON | Shown as |
|---|---|
| ObjectId | hex string |
| Date | `2024-01-01 08:30:00[.123]`, UTC by default, time zone configurable |
| Long / Int32 / Double / Decimal128 | number, right-aligned |
| Timestamp | `2023-11-14 22:13:20 (1700000000:3)` |
| UUID / Binary subtype 3, 4 | UUID string |
| Other Binary | `Binary(subtype, base64 prefix..., N bytes)` |
| Value is null | `NULL` |
| Empty string `""` | blank (same as MySQL) |
| **Field missing from the document** | **`(missing)`**, dimmed in a terminal; `(无字段)` in Chinese |
| Newline / tab inside a string | `\n` / `\t` |
| Other control characters (ESC, BEL...), in field names too | escapes such as `\x1b`, `\x07`; the terminal never runs them |

```
+-----+---------+--------+-----------+-----------+
| _id | orderNo | remark | coupon    | qty       |
+-----+---------+--------+-----------+-----------+
|   1 | SO1     | NULL   |           |         2 |
|   2 | SO2     |        | VIP10     | (missing) |
+-----+---------+--------+-----------+-----------+
```

Vertical output (`g()`) simply leaves missing fields out. `mt.csv()` follows the same rules as the table: `NULL`, empty, `(missing)`.
Once pasted into Excel, `NULL` and `(missing)` are plain text, not empty cells.

CJK characters count as 2 columns, so tables stay aligned. Cells longer than `maxCol` (default 40) are cut with `...`; vertical output is never cut.

## Options

Defaults and meanings of every option are in [All options](#all-options); change them in a session with [`mt.config()`](#session-defaults-mtconfig).

When `missingText` is unset it shows `(missing)` / `(无字段)` depending on the language; once you set it, that value is used in every language, e.g. `mt.config({missingText: '-'})`, and `''` leaves the cell blank.

Environment variables, read when the script loads:

- `MONGOTAB_TZ=+08:00`: default time zone. An invalid value falls back to UTC with a warning.
- `MONGOTAB_LANG=en` or `zh`: language of help text and messages. If unset, it follows `LC_ALL` / `LC_MESSAGES` / `LANG` (`zh*` means Chinese, anything else English). You can also switch in the session with `mt.config({lang: 'en'})`.
