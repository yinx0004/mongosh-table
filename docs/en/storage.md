# Storage, indexes and memory

[中文](../zh/storage.md) | **English** · [← README](../../README.en.md)

Example output comes from a 3-node replica set (`db1` / `db2` / `db3`) with 20,000 orders in `shop.orders`; the output is real. For every option and output column of a command, run `mt.help('name')` in the shell; what all commands share, cost levels and the pressure guard are in [For DBAs](commands.md).

## mt.dbs(): database sizes

Like `SHOW DATABASES`. It runs `listDatabases`, sorts by name and ends with the total. `disk` is disk usage (`sizeOnDisk`).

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
Total 4.2 MB
```

## mt.colls(): collection sizes

Like `SHOW TABLE STATUS`.

```js
mt.colls()          // current database
mt.colls('shop')    // another database; a db object works too
```

It runs `$collStats` for each collection (views are skipped) and sorts by `disk + indexDisk` (disk usage), largest first.

| Column | Meaning |
|---|---|
| `count` | Number of documents |
| `avgDoc` | Average logical size of a document: `logical / count` (`avgObjSize`). Through mongos it is the shards' totals divided, so weighted by count; empty for an empty collection |
| `logical` | Logical data size (uncompressed BSON) |
| `disk` | Disk space used by the data (compressed) |
| `indexes` | Number of indexes |
| `indexDisk` | Disk space used by the indexes |

```
> mt.colls()
-- db.getSiblingDB('shop').getCollectionInfos(); each: aggregate([{$collStats: {storageStats: {}}}])
+----------------+-------+--------+---------+----------+---------+-----------+
| name           | count | avgDoc | logical | disk     | indexes | indexDisk |
+----------------+-------+--------+---------+----------+---------+-----------+
| orders         | 20000 |  189 B |  3.6 MB | 964.0 KB |       4 |    1.2 MB |
| users          |     2 |   34 B |    68 B |  20.0 KB |       1 |   20.0 KB |
| system.profile |     5 | 1.4 KB |  7.0 KB |   4.0 KB |       0 |       0 B |
+----------------+-------+--------+---------+----------+---------+-----------+
3 rows in set
```

### Finding the collection of a file: `mt.colls({file})`

When `iostat`, `lsof` or `du` shows files like `collection-38-1853….wt` or `index-40-….wt` and you want to know which collection or index they belong to:

```js
mt.colls({file: 'collection-38-1853230862393517226.wt'})
mt.colls({file: ['/data/db/index-40-1853230862393517226.wt', 'index-39-1853230862393517226']})
mt.colls({file: `<paste the output of ls -l or du>`})
mt.colls('shop', {file: '...'})    // look in one database only
```

- One file name, an array, or a whole `ls -l` / `du` output: it is split on white space and commas, and when that gives several words only those that look like data file names are kept (sizes, dates and permissions are skipped, and a note says how many). `.wt` and the path in front are optional. With `--directoryperdb --wiredTigerDirectoryForIndexes` the files are `shop/collection/7-….wt` and `shop/index/9-….wt`; the full path and the `7-….wt` that `ls` prints inside the directory both match.
- Without a database it looks through the whole instance, including `admin`, `config` and `local`.
- **From 6.0** it runs one `$listCatalog` (the server keeps only the files asked for), which opens no data files (18 ms with 10,000 collections, measured on 8.0.4). It needs the `readAnyDatabase` or `backup` role; without it a note says so and it does the following instead.
- **Before 6.0** (and without that role) it runs `$collStats` on each collection, with the same `maxColls`, `budgetMs` and open-file guard as `mt.colls()`, and stops once every file is found. Each collection looked at has its file and all its index files opened (300 collections with one secondary index each: open files went from 11 to 911, measured on 4.0–8.0.4).
- Files that are not collections, such as `WiredTiger.wt`, `WiredTigerHS.wt` (older versions, 4.4+), `WiredTigerLAS.wt` (older versions spilled out of the cache, 4.0–4.2), `_mdb_catalog.wt`, `sizeStorer.wt`, the journal `WiredTigerLog.*` and `internal-*.wt` (internal temporary tables), are explained without sending a command.
- **File names differ on each node**: the same collection has other file names on the primary and on a secondary, and collections created after a restart get a new suffix with the counter starting from 0 again. So look on the node whose disk holds the file; it does not run on a mongos. For files not found a note lists the possible reasons: a file of another node, not every collection looked at, or a collection dropped recently (the file stays on disk for a while after the drop: a few seconds on 4.0, until the next checkpoint on 4.2 and 4.4, and from 5.0 until the first checkpoint after `minSnapshotHistoryWindowInSeconds`, 300 seconds by default; it cannot be looked up meanwhile).

```
> mt.colls({file: 'collection-38-1853230862393517226.wt index-40-1853230862393517226.wt WiredTigerHS.wt'})
-- db.getSiblingDB('admin').aggregate([{$listCatalog: {}}, {$match: ident / idxIdent}])
+--------------------------------------+-------------+------------+-----------+--------------------------------------+
| file                                 | ns          | kind       | index     | note                                 |
+--------------------------------------+-------------+------------+-----------+--------------------------------------+
| collection-38-1853230862393517226.wt | shop.orders | collection |           |                                      |
| index-40-1853230862393517226.wt      | shop.orders | index      | orderNo_1 |                                      |
| WiredTigerHS.wt                      |             | internal   |           | older versions (history store, 4.4+) |
+--------------------------------------+-------------+------------+-----------+--------------------------------------+
3 rows in set
```

## mt.desc(): field structure of a collection

Like MySQL's `DESC t`. MongoDB has no fixed schema, so it samples documents and shows what type each field actually has and how many documents have it.

```js
mt.desc('orders')                          // orders in the current database, 1000 documents sampled
mt.desc('shop.orders', {sample: 10000})    // sample more to catch rare fields
mt.desc(db.orders, {depth: 1})             // top-level fields only
```

The lines on top describe the collection: type (collection / view / timeseries / capped / clustered), document count, `avgDoc` (average document size of the whole collection, from `$collStats`), documents sampled, `sampledAvg` / `sampledBytes` (average size of the sampled documents and how much was read in all), validator, collation and indexes. The collection's and the sample's averages are listed apart and never mixed.

| Column | Meaning |
|---|---|
| `field` | Field path; nested documents as `customer.name`, fields in arrays of documents as `items.sku` |
| `types` | Types, with shares when there are several; arrays as `array<element types>` |
| `maxLen` | Array fields: the most items seen in one array (large arrays make documents big and updates slow); not shown when there are no arrays |
| `present` | Share of sampled documents that have the field |
| `example` | An example value |

```
> mt.desc('orders')
-- db.getSiblingDB('shop').getCollection('orders').aggregate([{$sample: {size: 1000}}]); getCollectionInfos; getIndexes
          ns: shop.orders
        type: collection
       count: 3000
      avgDoc: 221 B
     sampled: 1000
  sampledAvg: 221 B
sampledBytes: 215.8 KB
     indexes: _id_, status_1_createdAt_-1, customer.name_1
+---------------+-----------------------+--------+---------+--------------------------+
| field         | types                 | maxLen | present | example                  |
+---------------+-----------------------+--------+---------+--------------------------+
| _id           | objectId              |        |  100.0% | 6b0afba9606f3f7e1fa0154b |
| orderNo       | string                |        |  100.0% | SO2730                   |
| status        | string                |        |  100.0% | NEW                      |
| amount        | decimal 88%, null 13% |        |  100.0% | 65.5                     |
| customer      | object                |        |  100.0% |                          |
| customer.name | string                |        |  100.0% | c30                      |
| customer.vip  | bool                  |        |  100.0% | true                     |
| items         | array<object>         |      4 |  100.0% |                          |
| items.sku     | string                |        |  100.0% | A3                       |
| items.n       | number                |        |  100.0% | 1                        |
| createdAt     | date                  |        |  100.0% | 2024-01-31 06:00:00      |
| coupon        | string                |        |   24.2% | VIP2                     |
| tags          | array<string>         |      3 |    8.7% | [x]                      |
+---------------+-----------------------+--------+---------+--------------------------+
13 rows in set
```

- Plain collections are sampled with `$sample`, which reads random positions instead of scanning; rare fields may be missed, so raise `sample`.
- `$sample` uses a random cursor only when it is the first stage, samples less than 5% of the collection and the collection has more than 100 documents; otherwise it scans and sorts the whole collection. Sampling 5% or more of a collection with more than 100,000 documents or more than 64 MB of data does not run; it suggests a count under 5% and needs `{force: true}` to go ahead. The count alone is not enough: sampling 1000 of 3000 documents of 1 MB scans and sorts 3 GB (and fails on 3.6, past the 100 MB sort memory limit).
- Through mongos every shard samples the full count (measured on 4.0: a shard with 100,000 documents used a random cursor, one with 3000 scanned everything and sorted it), so each shard is checked, not only the total; a refusal names the shard.
- When the collection count and size are not available (`$collStats` has no count / size), they are not taken as 0: the first `sample` documents are read instead, with a note that they are not random, and `mt.bigdocs()` finding no large documents there does not mean the collection has none. When the type is not available (listCollections failed), or the views behind a view cannot all be read or go over 20 deep, nothing is sampled unless you pass `{force: true}`. `{force: true}` skips only these checks, not the pressure guard.
- Sampled documents are read one by one and reading stops at `maxBytes` (64 MB by default, `0` = no limit); the note under the table says how many were analysed: with big documents 1000 can be several GB to read on the server, send over the network and keep in the shell's memory. Measured with 3000 documents of 1 MB: by default it stopped at 64.9 MB (68 documents).
- On views and time series collections `$sample` scans everything (measured on 7.0: sampling 1000 from a view read all 50,000 underlying documents, and a time series collection read all 833,000 buckets), so the first `sample` documents are read instead, with a note that they are not random. When a view's pipeline (or a view it is built on) has `$group`, `$sort` or another stage that needs all its input, even the first few documents need the whole pipeline, so it does not run and suggests `{force: true}` or the underlying collection.
- Fields are ordered by their average position in the documents, children right after their parent.
- `$sample` favours large documents (measured in [mt.bigdocs()](#mtbigdocs-large-documents-in-a-collection)): when large and small documents have different fields, `present` leans toward the large ones.
- `number` covers int and double (the shell cannot tell them apart); `long` and `decimal` are listed separately. A field with several types (like `amount` above, null in 13% of documents) is often a hint of a data problem.

## mt.bigdocs(): large documents in a collection

Whether a collection has unusually large documents, and roughly how large. It only samples and never scans the collection.

```js
mt.bigdocs('orders')                       // sample 200 documents for the size distribution (p50, p95, largest) and the 10 largest
mt.bigdocs('orders', {sample: 1000})       // sample more
mt.bigdocs('orders', {minKB: 512})         // list only sampled documents of 512 KB or more
```

The header shows what reading the sample was estimated to cost from the average size (`estimatedReadBytes`) apart from what the sampled documents actually add up to (`sampledDocBytes`); with a long tail of large documents the latter is much larger. Below it, how many sampled documents fall in 0–16 KB, 16–64 KB, 64–256 KB, 256 KB–1 MB, 1–8 MB and 8–16 MB, and the largest `_id`s, with those over 8 MB marked (the document limit is 16 MB).

This collection has 8000 documents, most of them 2 KB, with 250 of 300 KB and 50 of 2 MB, written in shuffled order:

```
> mt.bigdocs('events')
-- db.getSiblingDB('shop').getCollection('events').aggregate([{$sample: {size: 200}}, {$project: {_id: 1, size: {$bsonSize: '$$ROOT'}}}])
                ns: shop.events
             count: 8000
            avgDoc: 27.5 KB
           sampled: 200
          maxBytes: 32.0 MB
estimatedReadBytes: 5.4 MB
   sampledDocBytes: 15.1 MB
        sampledAvg: 77.5 KB
               p50: 2.0 KB
               p95: 300.0 KB
         sampleMax: 2.0 MB

── size distribution (of the sample) ──
+-------------+------+------+
| range       | docs | %    |
+-------------+------+------+
| 0–16 KB     |  153 | 76.5 |
| 16–64 KB    |   16 |    8 |
| 64–256 KB   |    0 |    0 |
| 256 KB–1 MB |   28 |   14 |
| 1–8 MB      |    3 |  1.5 |
| 8–16 MB     |    0 |    0 |
+-------------+------+------+
6 rows in set

── largest sampled documents ──
+------+----------+
| _id  | size     |
+------+----------+
| 1623 |   2.0 MB |
| 3041 |   2.0 MB |
| 6407 |   2.0 MB |
| 2537 | 300.0 KB |
| 3883 | 300.0 KB |
| 6703 | 300.0 KB |
| 3485 | 300.0 KB |
| 2536 | 300.0 KB |
| 3157 | 300.0 KB |
| 4669 | 300.0 KB |
+------+----------+
10 rows in set  (showing the first 10 of 200 rows)
Note: the sample average (77.5 KB) is 2.8 times the collection average (27.5 KB): $sample favours large documents, so the distribution, p50 and p95 above are skewed upward; good for finding large documents, not for estimating how many there are
Note: sampleMax and p95 are of the sample only, not the largest in the collection; a sample can miss a few rare large documents, so sample more or query by condition
```

- **Only a sample**: `sampleMax` and `p95` are of the sample only, so a few rare large documents may be missed; sample more or query by condition.
- **`$sample` favours large documents**: it uses WiredTiger's random cursor. Measured on 8.0, in a collection where documents of 300 KB or more are 3.7%, about 15% of the sample were that large when written in shuffled order, and about 35% when written in order of size. In the example above the sample average is over 4 times the collection average (`avgDoc` from `$collStats`), and the distribution, p50 and p95 run high. So it is good for **finding** large documents, not for estimating their share; when the two averages differ a lot, a note says so.
- **How much it reads**: 200 documents by default, but at most `maxBytes` (32 MB by default) ÷ the average size. An average cannot bound what is actually read, so it stops once the sample adds up to `maxBytes` (reading at most one batch more), and says so under the table; what the server already read cannot be undone. From 4.4 the server sizes documents with `$bsonSize` and sends back only `_id` and size (it still reads the documents), 10 per batch; before 4.4 documents are read back and sized in the shell.
- The `$sample` checks are those of `mt.desc()`: views and time series collections take the first few documents by default; sampling 5% or more of a large collection (through mongos, of any one shard) is refused; without the count and size it reads the first few documents, and finding no large ones there does not mean the collection has none.
- For array lengths, see the `maxLen` column of `mt.desc()`.

## mt.frag(): reusable disk space

Like `DATA_FREE` in MySQL's `information_schema.TABLES`: after deleting a lot of data, which collections have space in their files that can be reclaimed.

```js
mt.frag()          // current database
mt.frag('shop')    // another database; a db object works too
```

WiredTiger does not shrink files when data is deleted; the freed blocks stay in the file for later writes. It runs `$collStats` for each collection and reads `wiredTiger['block-manager']['file bytes available for reuse']`, for indexes too; rows are sorted by reusable data plus indexes, most first, and the last line is the total.

| Column | Meaning |
|---|---|
| `disk` | Size of the data file on disk |
| `reusable` | Space in it that can be reused |
| `pct` | Reusable as a share of the data file |
| `indexDisk` / `indexReusable` | Size of the index files on disk and reusable space in them |

```
> mt.frag('shop')
-- db.getSiblingDB('shop').getCollectionInfos(); each: aggregate([{$collStats: {storageStats: {}}}]) → wiredTiger['block-manager']
+----------------+---------+----------+-------+-----------+---------------+
| name           | disk    | reusable | pct   | indexDisk | indexReusable |
+----------------+---------+----------+-------+-----------+---------------+
| orders         |  2.0 MB | 956.0 KB | 46.0% |    3.6 MB |        1.2 MB |
| system.profile | 20.0 KB |      0 B |  0.0% |       0 B |           0 B |
| users          | 20.0 KB |      0 B |  0.0% |   20.0 KB |           0 B |
+----------------+---------+----------+-------+-----------+---------------+
3 rows in set
Total reusable 2.1 MB (data 956.0 KB, indexes 1.2 MB)
```

- New writes use the reusable space first. To give it back to the operating system, run `compact` on the collection (it no longer blocks reads and writes since 4.4, but it does use I/O), or resync a secondary from scratch.
- The numbers are as of WiredTiger's last checkpoint (every 60 seconds by default), so data you just deleted takes a moment to show up.

## mt.idx(): indexes

Like `SHOW INDEX FROM t`.

```js
mt.idx('orders')          // orders in the current database
mt.idx('shop.orders')     // another database
mt.idx(db.orders)         // a collection object
```

It uses `getIndexes()` for the definitions, `$indexStats` for usage and `$collStats` for each index's size and for the data files of the collection and its indexes.

| Column | Meaning |
|---|---|
| `name` | Index name |
| `key` | Index key |
| `disk` | Disk usage |
| `ops` | Times queries used it since `since`; an index that stays at 0 may be worth dropping |
| `since` | When counting started (reset when mongod restarts or the index is rebuilt) |
| `options` | `unique`, `sparse`, `ttl=seconds`, `partial=filter`, `hidden`, `collation=locale` |

```
> mt.idx('orders')
-- db.getSiblingDB('shop').getCollection('orders').getIndexes(); aggregate([{$indexStats: {}}])
+-----------------------+----------------------------+----------+-----+-------------------------+----------------+
| name                  | key                        | disk     | ops | since                   | options        |
+-----------------------+----------------------------+----------+-----+-------------------------+----------------+
| _id_                  | {_id: 1}                   | 508.0 KB |   6 | 2026-11-22 10:33:40.712 |                |
| orderNo_1             | {orderNo: 1}               | 248.0 KB |   1 | 2026-11-22 10:33:40.948 | unique         |
| status_1_createdAt_-1 | {status: 1, createdAt: -1} | 232.0 KB |  32 | 2026-11-22 10:33:41.037 |                |
| ttl_createdAt         | {createdAt: 1}             | 232.0 KB |   0 | 2026-11-22 10:33:41.121 | ttl=315360000s |
+-----------------------+----------------------------+----------+-----+-------------------------+----------------+
4 rows in set

── Data files (under dbPath, on this node: the same collection has other file names on other members) ──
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

The last section lists the files of the collection and its indexes under dbPath (the `uri` from `$collStats` without `statistics:table:`, plus `.wt`). It sends no extra command, and file names are not cut short. The names are **this node's**; other members use other names. Through a mongos there is a `shard` column, with the files on each shard's primary. To go the other way, from a file name to the collection, use `mt.colls({file})`.

## mt.unusedIdx(): unused indexes

Like MySQL's `sys.schema_unused_indexes`: indexes that no query has used, candidates for dropping to save disk, cache and write time.

```js
mt.unusedIdx()              // every user database (admin, local and config are skipped)
mt.unusedIdx('shop')        // one database only; a db object works too
mt.unusedIdx({days: 30})    // only indexes counted for 30+ days (default 7); 0 lists new ones too
```

It runs `$indexStats` for each collection and lists indexes whose `accesses.ops` is 0 and whose counting started (`since`) at least 7 days ago, largest on disk first. Indexes that were just built or restarted have not been counted long enough; they are not listed, and a line under the table says how many there are. `node` on top is where the counts come from, `uptime` how long mongod has been running.

| Column | Meaning |
|---|---|
| `ns` / `index` / `key` | database.collection, index name, index key |
| `disk` | Disk space the index takes, i.e. what dropping it would save |
| `since` | When counting started (mongod startup or when the index was built) |
| `options` | `unique`, `ttl=seconds`, `partial=filter`, `sparse`, `hidden`, `collation=locale`, `shardKey` (starts with the shard key; sharding needs it, it cannot be dropped) |

```
> mt.unusedIdx({days: 0})
-- every user db: each collection getIndexes() + aggregate([{$indexStats: {}}]) → accesses.ops = 0
  node: db1
uptime: 18s
+-------------+-----------------+---------------------+----------+-------------------------+----------------+
| ns          | index           | key                 | disk     | since                   | options        |
+-------------+-----------------+---------------------+----------+-------------------------+----------------+
| shop.orders | ttl_createdAt   | {createdAt: 1}      | 232.0 KB | 2026-11-23 01:29:50.315 | ttl=315360000s |
| shop.orders | customer.name_1 | {customer.name: 1}  | 168.0 KB | 2026-11-23 01:29:50.179 |                |
| shop.orders | status_1        | {status: 1}         | 116.0 KB | 2026-11-23 01:29:49.921 |                |
| shop.users  | email_1_name_1  | {email: 1, name: 1} |  20.0 KB | 2026-11-23 01:29:50.609 |                |
+-------------+-----------------+---------------------+----------+-------------------------+----------------+
4 rows in set
counts are from this node db1 only: an index used only by secondary reads shows 0 here too; check every replica set member
once no member uses it, db.coll.hideIndex('name') and watch for a while before dropIndex
```

Before dropping one, check:

- **Has it been counting long enough?** Counts reset when mongod restarts or the index is rebuilt, so each index is judged by its own `since`, 7 days by default. For monthly or yearly reports, `{days: 30}` or longer is safer.
- **Check every member.** Counts are per node; with reads on secondaries, those queries are counted only there. A line under the table names the node the counts come from; run it on each member. Through mongos the counts come from the node each shard routed to (usually the primary).
- **`unique` indexes** enforce uniqueness even if no query uses them, and **`ttl` indexes** drive expiry; do not drop those.
- **Shard key indexes** (`shardKey` in `options`) are needed by sharding and cannot be dropped. The shard key is read from `config.collections` through mongos and from `config.cache.collections` on a shard's mongod.
- When unsure, hide it first with `db.orders.hideIndex('status_1')` (4.4+) and watch for a while; `unhideIndex` brings it back if queries slow down. That is safer than dropping it. The last line under the table gives this advice for your version.
- The `_id_` index cannot be dropped and is not listed.

## mt.dupIdx(): redundant indexes

Like MySQL's `sys.schema_redundant_indexes`: an index whose key is a leading prefix of another index's key (same fields, same directions). Whatever `{status: 1}` can do, `{status: 1, createdAt: -1}` can do too, so the former is redundant.

```js
mt.dupIdx()          // every user database (admin, local and config are skipped)
mt.dupIdx('shop')    // one database only; a db object works too
```

| Column | Meaning |
|---|---|
| `ns` / `index` / `key` | The redundant index |
| `disk` | Disk space it takes |
| `coveredBy` / `coveredKey` | The index that can replace it; the one with the shortest key if there are several |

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

To avoid false alarms, these are never reported:

- The prefix index is `unique`, `ttl`, `partial`, `sparse` or `hidden`: it does something extra, or is not in use anyway.
- The longer index is `partial` or `sparse`: it does not cover every document, so it cannot replace the other.
- The two indexes have different collations, or one is a special index such as `text`, `2dsphere` or `hashed`.
- Directions differ, e.g. `{d: -1}` and `{d: 1, e: 1}`.

Hiding a redundant index with `hideIndex` before dropping it is a good idea here too.

## mt.builds(): index builds in progress

Like watching the progress of MySQL online DDL (`ALTER TABLE ... ADD INDEX`): building an index on a big collection takes a while, so see which phase it is in and how far along it is.

```js
mt.builds()
```

It runs the `$currentOp` aggregation (with idle connections and internal threads) and picks the operations that are building indexes.

| Column | Meaning |
|---|---|
| `ns` / `index` / `key` | database.collection, index name, index key (comma-separated when several are built together) |
| `phase` | `scanning collection`, `inserting keys from external sorter into index` (writing the sorted keys into the index), `draining writes received during build` (applying writes that arrived during the build); `background` and similar on old versions |
| `done` / `total` / `pct` | Progress of the current phase; empty for phases that do not report progress |
| `secs` | Seconds it has been running |
| `opid` / `client` | Operation ID and the client that started the build |

```
> mt.builds()
-- db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}]) → msg /Index Build/ or command.createIndexes
+-------------+------------------------------+-----------------------------------+------------------------------------------+---------+---------+-------+------+------+---------------------+
| ns          | index                        | key                               | phase                                    | done    | total   | pct   | secs | opid | client              |
+-------------+------------------------------+-----------------------------------+------------------------------------------+---------+---------+-------+------+------+---------------------+
| shop.orders | customer.name_1_createdAt_-1 | {customer.name: 1, createdAt: -1} | inserting keys from external sorter i... | 1447924 | 3000000 | 48.3% |    4 | 1048 | 192.168.107.3:39170 |
+-------------+------------------------------+-----------------------------------+------------------------------------------+---------+---------+-------+------+------+---------------------+
1 row in set
```

- Since 4.4 indexes are built on a background thread while the client's `createIndexes` waits alongside; the two are shown as one row.
- A client `createIndexes` with no build thread shows as `waiting`: it either has not started yet (waiting for a lock, say) or has finished building and is waiting to commit (since 4.4 a majority of members must finish first).
- To stop one: since 4.4 drop it with `db.orders.dropIndex('name')`; on earlier versions use `db.killOp(opid)`.
- On a replica set, secondaries build the index too (at the same time since 4.4); connect to a secondary to see its progress.

## mt.ttl(): TTL indexes

Like checking MySQL's scheduled cleanup EVENTs (`information_schema.EVENTS`): which collections delete expired data automatically, and whether the deletes keep up.

```js
mt.ttl()                    // every database: TTL indexes and expiry, plus the TTL thread's state
mt.ttl('shop')              // one database only; a db object works too
mt.ttl({detail: true})      // also the oldest document of each index and how overdue it is
mt.ttl({interval: 60})      // read metrics.ttl again 60 s later for the instance's deletes per second
```

The lines on top are the TTL background thread: `ttlMonitorEnabled` whether it runs, `ttlMonitorSleepSecs` how often it scans (60 seconds by default), `passes` how many scans it made and `deletedDocuments` how many documents it deleted (both since startup). Below, one row per TTL:

| Column | Meaning |
|---|---|
| `ns` | database.collection |
| `index` | TTL index name; `(timeseries)` for time series collections and `(clustered)` for clustered collections, whose expiry is set on the collection rather than an index |
| `field` | The date field expiry is based on |
| `expireAfterSeconds` / `expire` | Expiry in seconds and as a duration |
| `oldest` | With `detail`: the oldest value of that field (read along the TTL index, explained first and read only when the plan is a bounded index scan) |
| `overdueSecs` | With `detail`: how many seconds the oldest document is past its expiry |
| `deleted/s` / `passes+` / `subPasses+` | With `interval` (header): deletes per second for the whole instance, and passes during the window |
| `options` | `partial=filter`, `hidden` |

**The oldest document of each index is no longer read by default** (earlier versions did): with many TTL indexes the explains and reads add up. Use `{detail: true}` for `oldest` / `overdueSecs`.

Below is the `shop` database on MongoDB 7.0: the TTL thread is paused, and 30,000 `sessions` and one `carts` document have expired. By default only the indexes are listed:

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
Note: the oldest document of each TTL index is not read by default; for oldest and overdueSecs use mt.ttl({detail: true}) (each TTL index is explained first and read only when the plan is bounded)
```

With the TTL thread back on and `detail: true, interval: 60`: the partial index on `carts` gets its filter merged and its oldest document read; the index on `events` is multikey (one `at` is an array), so sorting by it would read the whole date range and it is skipped, with the reason at the end. The TTL thread ran one pass in these 60 seconds and deleted 30,000 documents:

```
> mt.ttl('shop', {detail: true, interval: 60})
-- db.getSiblingDB('shop'): getCollectionInfos() + each getIndexes() → expireAfterSeconds; each TTL index: explain, then the oldest document through it; getParameter ttlMonitor*; serverStatus().metrics.ttl; sampled twice 60 s apart, /s values are per second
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
Note: the oldest document was not read for these TTL indexes (it would read too much): shop.events.at_1 (multikey, would read the whole date range)
Note: deleted/s is for the whole instance: it does not tell which collection is being cleaned or which one is behind
```

- `overdueSecs` should normally be 0 or about the TTL thread interval (60 seconds). Much more means TTL cannot keep up (too much expired data), or the thread is not running (`ttlMonitorEnabled: false` as above). Documents whose field is not a date are never deleted by TTL and are not counted in `oldest`.
- With `detail`, each TTL index is explained first (`explain('queryPlanner')`, not executed) and its oldest document read only when the plan is a bounded index scan: a multikey index cannot return its sort order from the index and would read the whole date range (measured), so it is skipped; a hidden one cannot be hinted (measured on 4.4 and 8.0) and is skipped; one with `partialFilterExpression` gets the filter merged with `$and`; time series and clustered collections (expiry set on the collection) are left blank. Skipped ones are listed at the end with the reason.
- `interval` reads `serverStatus().metrics.ttl` once more without walking the indexes again; with `detail` too, the indexes are walked first (`oldest` is as of the start) and then it waits out the rest. `deleted/s` is for the whole instance and does not say which collection is being cleaned or is behind. A delta of 0 shows as 0 with a note that no deletes were seen in the window, which does not mean there is no backlog or that the TTL thread is stuck; when `interval` is shorter than `ttlMonitorSleepSecs` the window may catch no pass at all, which is noted too.
- Cost: listing TTL indexes walks the collections (L3, with the pressure guard, `maxColls` and `budgetMs`); `interval` adds one `serverStatus`.
- Secondaries do not delete on their own; the deletes replicate from the primary.

## mt.engine(): storage engine status

Like `SHOW ENGINE INNODB STATUS`: the WiredTiger cache, eviction, checkpoints and read/write tickets. It runs `db.serverStatus()` and reads its `wiredTiger` section; by default it samples twice 1 second apart and shows I/O and eviction per second.

```js
mt.engine()                     // sampled twice 1 s apart
mt.engine({interval: 5})        // 5 s apart
mt.engine({interval: 0})        // one snapshot, totals since startup
mt.engine('cache,checkpoint')   // only some groups
```

| Field | Meaning |
|---|---|
| `cache.max` / `used` / `dirty` / `updates` | cache limit, used, dirty data, updates (4.4+), with the share of the limit in parentheses |
| `cache.read` / `written` | bytes read into and written from the cache |
| `cache.evicted` / `appEvicted` | pages evicted; `appEvicted` counts those evicted by application threads serving requests, normally 0 |
| `cache.aggressive` | whether eviction is in aggressive mode |
| `checkpoint.*` | checkpoint count, whether one is running (not on 8.0+), last / longest / average duration (ms) |
| `historyStore.disk` | disk used by the history store (4.4+); long transactions and snapshot reads make it grow |
| `tickets.read` / `write` | read/write tickets: in use / total; the total adjusts itself since 7.0 |
| `journal.syncs` / `written` | journal syncs, bytes written |
| `disk.read` / `written` | bytes the storage engine read from and wrote to disk |
| `thresholds.used` / `dirty` / `updates` / `checkpoint` | thresholds the notes use and their source: `CONFIGURED` (configuration that was read, not a guarantee of the value in effect), `VERSION_DEFAULT` (the default for this version, assumed when nothing was configured), `TOOL_THRESHOLD` (MongoTab's own line) |
| `handles.data` / `files` | open data handles and files |

Below is MongoDB 7.0 with a 256 MB cache under a steady bulk insert: application threads are evicting pages too, and the second-to-last line points that out; `thresholds` are the thresholds the notes use, all defaults for this version since nothing was set.

```
> mt.engine()
-- db.serverStatus().wiredTiger; sampled twice 1 s apart, /s values are per second
            cache.max: 256.0 MB
           cache.used: 182.9 MB (71.5%)
          cache.dirty: 13.6 MB (5.3%)
        cache.updates: 12.5 MB (4.9%)
         cache.read/s: 57.9 KB
      cache.written/s: 220.7 MB
      cache.evicted/s: 575.7
   cache.appEvicted/s: 4.9
     cache.aggressive: false
     checkpoint.count: 0
   checkpoint.running: false
    checkpoint.lastMs: 0
     checkpoint.maxMs: 0
    historyStore.disk: 0 B
         tickets.read: 0 / 10
        tickets.write: 0 / 10
      journal.syncs/s: 9.9
    journal.written/s: 12.3 MB
          disk.read/s: 67.3 KB
       disk.written/s: 16.6 MB
         handles.data: 25
        handles.files: 16
      thresholds.used: 95% VERSION_DEFAULT
     thresholds.dirty: 20% VERSION_DEFAULT
   thresholds.updates: 10% VERSION_DEFAULT, half of eviction_dirty_trigger
thresholds.checkpoint: 60s TOOL_THRESHOLD
Note: application threads evict 4.9 pages per second: the cache is under pressure and requests are making room, and that time counts toward their own duration; mt.latency() shows whether latency went up
Note: VERSION_DEFAULT is the WiredTiger default for this version, assumed when no explicit setting was read (checked against the source of each version from 3.6 to 8.0)
```

- A note is printed at the end when the cache, dirty data or updates (4.4+) reach WiredTiger's eviction triggers (`eviction_trigger`, `eviction_dirty_trigger`, `eviction_updates_trigger`; 95%, 20% and half of dirty by default), past which the threads serving requests may have to help evict, so reads and writes may slow down; when application threads evicted pages while sampling; and when the last checkpoint took over 60 s (the default checkpoint interval).
- Sources, in order: `wiredTigerEngineRuntimeConfig` from a runtime `setParameter` (only the last string is kept); the startup config string (`storage.wiredTiger.engineConfig.configString` from `getCmdLineOpts`) and, from 6.0, `wiredTigerEvictionDirtyMaxGB`; when both are set and differ, both are listed and neither is claimed to apply. With everything read, nothing set and a 3.6 to 8.0 release (checked against each version's WiredTiger source) it is `VERSION_DEFAULT`; when something cannot be read or the version was not checked it is `TOOL_THRESHOLD`. Values above 100 are bytes (`k` / `m` / `g` suffixes allowed), converted to a share of the cache limit. `CONFIGURED` is configuration that was read, not a guarantee of the value in effect.
- Reaching a trigger only means the threshold was reached: `appEvicted` shows how many pages application threads actually evicted, and `mt.latency()` whether requests got slower.
- `/s` values are the difference between the two samples divided by the interval; with `{interval: 0}` there is no `/s` and the values are totals since startup.
- Since 8.0 the checkpoint statistics moved to `wiredTiger.checkpoint` and the tickets to `serverStatus().queues.execution`; both are handled per version.
- Must run on a mongod; a mongos has no storage engine, so it prints a one-line explanation. `mt.status()` also shows the three cache figures, and `mt.cache()` shows how much of the cache each collection uses.

## mt.mem(): where memory goes

Like MySQL's `sys.memory_global_by_current_bytes`: mongod's resident memory (RSS) split into parts, and how big each one is. Look here first when resident memory is far above the cache size, or a container is close to being OOM-killed.

```js
mt.mem()
```

The lines on top: `memory` is the machine's memory, `memLimit` the container limit when there is one, `limitMinusResident` the container limit minus resident memory (only when the limit is visible), `resident` resident memory and `cacheMax` the cache size (in brackets, their share of the memory available), `virtual` virtual memory, `connections` current connections. The table splits resident memory into:

| Row | Meaning |
|---|---|
| `WiredTiger cache` | data in the cache now; `detail` has its share of the cache size and the share of dirty data |
| `other in use` | memory mongod allocated outside the cache: connections, query execution, sorts / aggregations, index builds, metadata...; from 8.0 the plan cache too |
| `tcmalloc free` | memory already freed but kept by the allocator, tcmalloc, for reuse: page heap plus caches |
| `outside tcmalloc` | resident memory minus the rows above: thread stacks, program code, allocator metadata... |
| `released to OS` | memory tcmalloc returned to the OS; it uses no physical memory and has no share |

`share` is the share of resident memory.

Below is MongoDB 7.0 in a container limited to 6 GB, after loading about 2.4 GB of data: nine tenths of resident memory is cache; `limitMinusResident` is 6 GB minus resident memory, and the last line notes that it is not the memory available.

```
> mt.mem()
-- db.serverStatus({tcmalloc: 1}) → mem, tcmalloc, wiredTiger.cache, connections; hostInfo
            memory: 15.7 GB
          memLimit: 6.0 GB
limitMinusResident: 3.9 GB (container limit 6.0 GB − resident 2.1 GB)
          resident: 2.1 GB (35.4%)
           virtual: 2.5 GB
          cacheMax: 2.5 GB (41.7%)
       connections: 5

── where resident memory goes ──
+------------------+----------+-------+------------------------------------------------+
| part             | size     | share | detail                                         |
+------------------+----------+-------+------------------------------------------------+
| WiredTiger cache |   1.9 GB | 90.7% | 77.1% of max, dirty 2.5%                       |
| other in use     |      0 B |  0.0% | 5 connections, queries, sorts, index builds... |
| tcmalloc free    | 168.7 MB |  7.8% | page heap 155.8 MB, caches 12.8 MB             |
| outside tcmalloc |  69.1 MB |  3.2% | thread stacks, code, allocator metadata...     |
| released to OS   |  36.0 KB |       | returned to the OS, not resident               |
+------------------+----------+-------+------------------------------------------------+
5 rows in set
Note: limitMinusResident is not the memory actually available: other processes and the page cache in the same container use memory too, and memory may be held by other things
```

- Runs `serverStatus({tcmalloc: 1})` and `hostInfo`. 8.0+ uses the new tcmalloc with different field names; they are mapped to the same rows.
- Memory available is the container limit when there is one, otherwise the machine's memory; 3.6 and 4.0 cannot see container limits (4.2+ can), so `memLimit` equal to the machine's memory does not prove there is no limit.
- `limitMinusResident` appears only when the container limit is visible, and is not the memory actually available: other processes and the page cache in the same container use memory too; without a visible limit no headroom is computed from the machine's memory.
- A note is printed at the end when resident memory is over 80% of the memory available, the cache size is over 80% of it, dirty data is over 20% of the cache size (MongoTab's own line; `mt.engine()` shows the actual eviction thresholds), tcmalloc keeps more than 1 GB free and over 20% of resident memory, or allocations outside the cache are more than 1 GB and over half of resident memory.
- A mongos has no WiredTiger cache, only the other rows. To see which collections fill the cache, use `mt.cache()`.

## mt.cache(): what is in the cache

Like MySQL's `sys.innodb_buffer_stats_by_table`: which collections take up the WiredTiger cache.

```js
mt.cache()          // every database
mt.cache('shop')    // one database only; a db object works too
```

The lines on top come from `serverStatus().wiredTiger.cache`: `used` (in parentheses, the share of the maximum), `max` (by default half of RAM minus 1 GB, at least 256 MB) and `dirty`, data not yet written back to disk. The table runs `$collStats` for each collection and reads `wiredTiger.cache['bytes currently in the cache']`.

| Column | Meaning |
|---|---|
| `ns` | database.collection |
| `cached` | Data plus indexes in the cache |
| `dataCached` / `indexCached` | Of which data / indexes |
| `share` | Share of the cache in use |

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
| shop.system.profile       | 10.5 KB |    10.5 KB |         0 B |  0.0% |
| config.system.indexBuilds |  6.2 KB |     4.5 KB |      1.7 KB |  0.0% |
| local.startup_log         |  4.7 KB |     3.5 KB |      1.2 KB |  0.0% |
+---------------------------+---------+------------+-------------+-------+
6 rows in set  (showing the first 6 of 25 rows)
These collections hold 32.8 MB in the cache, 96.1% of the cache in use
```

- The cache holds uncompressed data, so a collection can take more cache than its file takes on disk.
- The collections add up to a little less than `used`; the rest is WiredTiger's own metadata and so on.
- It runs `$collStats` once per collection, which is slow with thousands of collections; use `mt.cache('shop')` to look at one database.
- It must run on a mongod; a mongos has no cache.
- `dirty` staying above roughly 20% of the maximum means writes are coming in faster than they can be written back.
