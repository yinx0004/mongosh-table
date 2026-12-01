# metrics.commands 的 failed 算什么

[English](../en/cmdstats-failed.md)

`mt.cmdstats()` 的 `failed`、`failed%` 来自 `db.serverStatus().metrics.commands.<命令>.failed`。这是 MongoDB 自己记下的“命令失败”次数，不是业务失败率，也不是全部请求的失败率。下面是在 Docker 里实测的结果，脚本是 [test/cmdfail.sh](../../test/cmdfail.sh) 和 [test/cmdfail.js](../../test/cmdfail.js)：每个场景执行一次 `runCommand`，前后各读一次 `metrics.commands`，看 `total`、`failed` 加了多少。写入和 write concern 的场景在单节点副本集上，没权限的场景在开了 `--auth` 的 mongod 上，用只有 `read` 和 `clusterMonitor` 的用户登录。

```bash
test/cmdfail.sh mongo:3.6 mongo:4.0 mongo:4.2 mongo:4.4 mongo:5.0 mongo:6.0 mongo:7.0 mongo:8.0
```

## 结果

“算”是 `total`、`failed` 各加 1；“只加 total”是 `total` 加 1、`failed` 不加；“都不加”是 `total`、`failed` 都不加，这条命令在 `metrics.commands` 里看不到。

| 场景 | 返回 | 3.6 | 4.0 | 4.2 | 4.4 | 5.0 | 6.0 | 7.0 | 8.0 |
|---|---|---|---|---|---|---|---|---|---|
| insert 重复键（1 条） | `ok: 1` + `writeErrors`（11000） | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total |
| insert 3 条，第 2 条重复，`ordered: true` | 同上 | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total |
| insert 3 条，第 2 条重复，`ordered: false` | 同上 | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total |
| update 改出重复键 | `ok: 1` + `writeErrors`（11000） | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total |
| update 用了不认识的修改符 | `ok: 1` + `writeErrors`（9） | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total |
| delete 用了不认识的操作符 | `ok: 1` + `writeErrors`（2） | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total |
| insert `w: 5`（只有 1 个节点） | `ok: 1` + `writeConcernError` | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total |
| insert `w` 是不存在的 tag | `ok: 1` + `writeConcernError` | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total | 只加 total |
| findAndModify 改出重复键 | `ok: 0`，DuplicateKey | 只加 total | 算 | 算 | 算 | 算 | 算 | 算 | 算 |
| find 超过 `maxTimeMS` | `ok: 0`，MaxTimeMSExpired（3.6 是 ExceededTimeLimit） | 大多算 ¹ | 算 | 算 | 算 | 算 | 算 | 算 | 算 |
| find 用了不认识的操作符 | `ok: 0`，BadValue | 算 | 算 | 算 | 算 | 算 | 算 | 算 | 算 |
| find 的 `limit` 类型不对 | `ok: 0`，FailedToParse / TypeMismatch | 算 | 算 | 算 | 算 | 算 | 算 | 算 | 都不加 |
| aggregate 用了不认识的阶段 | `ok: 0`，40324 | 只加 total | 算 | 算 | 都不加 | 都不加 | 都不加 | 都不加 | 都不加 |
| getMore 的游标不存在 | `ok: 0`，CursorNotFound | 算 | 算 | 算 | 算 | 算 | 算 | 算 | 算 |
| createIndexes 和已有索引冲突 | `ok: 0`，IndexOptionsConflict 等 | 只加 total | 算 | 算 | 算 | 算 | 算 | 算 | 算 |
| 不存在的命令 | `ok: 0`，CommandNotFound | `<UNKNOWN>` 加 1 | 同左 | 同左 | 同左 | 同左 | 同左 | 同左 | 同左 |
| 没权限（insert、find、dropDatabase） | `ok: 0`，Unauthorized | 都不加 | 都不加 | 都不加 | 都不加 | 都不加 | 都不加 | 都不加 | 都不加 |

¹ 3.6 上同一个超时的 find 连跑 20 次，`failed` 加了 19 次。

实测版本：3.6.23、4.0.28、4.2.24、4.4.30、5.0.33、6.0.28、7.0.48、8.0.4。3.6、4.0、4.2、4.4 用老 `mongo`，5.0 起用 mongosh。

## 结论

- **写入里的错误不算**：重复键、批量写部分失败（不管 ordered 还是 unordered），命令都返回 `ok: 1`，错误在 `writeErrors` 里，`failed` 不加。`writeConcernError` 也一样。`mt.cmdstats()` 的 `failed` 看不出这些写入失败。
- **没权限的不算，`total` 也不加**：被拒绝的命令在 `metrics.commands` 里完全看不到。
- **一部分在解析阶段就出错的也不算**：4.4 起 aggregate 用了不认识的阶段、8.0 上 find 的参数类型不对，`total`、`failed` 都不加。
- **版本之间不一样**：3.6 上 findAndModify、aggregate、createIndexes 返回 `ok: 0` 时只加 `total`。
- **不存在的命令**只记在 `<UNKNOWN>` 下，只有次数，没有 `failed`。
- 驱动自动重试的命令，每次重试都是一条新的命令，各算一次（没有单独实测）。
- `total` 里还有 mongod 自己发的命令（比如会话刷新），实测时偶尔会多出一两次。

所以 `failed%` 是“MongoDB 记下的命令失败比例”：只能看出某个命令有没有在大量返回 `ok: 0`，比如超时、游标找不到、查询写错了。

写入失败、重复键在服务端几乎看不到：实测 4.0、8.0 的 profiler 里，这样的 insert 没有 `errCode`，只是 `ninserted` 比要插的少，所以 `mt.digest()` 的 `errors` 列里也没有。要看这些，靠应用自己的日志或者驱动返回的 `writeErrors`。没权限的看审计日志。
