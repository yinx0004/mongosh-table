# What metrics.commands counts as failed

[中文](../zh/cmdstats-failed.md)

The `failed` and `failed%` columns of `mt.cmdstats()` come from `db.serverStatus().metrics.commands.<command>.failed`. That is the number of command failures MongoDB records itself. It is not an application error rate, and not the failure rate of all requests. The results below were measured in Docker with [test/cmdfail.sh](../../test/cmdfail.sh) and [test/cmdfail.js](../../test/cmdfail.js): each case runs one `runCommand` and reads `metrics.commands` right before and right after it, to see how much `total` and `failed` went up. The write and write concern cases run on a one-node replica set. The Unauthorized cases run on a mongod started with `--auth`, logged in as a user with only `read` and `clusterMonitor`.

```bash
test/cmdfail.sh mongo:3.6 mongo:4.0 mongo:4.2 mongo:4.4 mongo:5.0 mongo:6.0 mongo:7.0 mongo:8.0
```

## Results

"counted" means `total` and `failed` each went up by 1; "total only" means `total` went up and `failed` did not; "neither" means neither went up, so the command does not show in `metrics.commands` at all.

| Case | Reply | 3.6 | 4.0 | 4.2 | 4.4 | 5.0 | 6.0 | 7.0 | 8.0 |
|---|---|---|---|---|---|---|---|---|---|
| insert, duplicate key (1 document) | `ok: 1` + `writeErrors` (11000) | total only | total only | total only | total only | total only | total only | total only | total only |
| insert 3, 2nd duplicate, `ordered: true` | same | total only | total only | total only | total only | total only | total only | total only | total only |
| insert 3, 2nd duplicate, `ordered: false` | same | total only | total only | total only | total only | total only | total only | total only | total only |
| update to a duplicate key | `ok: 1` + `writeErrors` (11000) | total only | total only | total only | total only | total only | total only | total only | total only |
| update with an unknown modifier | `ok: 1` + `writeErrors` (9) | total only | total only | total only | total only | total only | total only | total only | total only |
| delete with an unknown operator | `ok: 1` + `writeErrors` (2) | total only | total only | total only | total only | total only | total only | total only | total only |
| insert with `w: 5` (one node) | `ok: 1` + `writeConcernError` | total only | total only | total only | total only | total only | total only | total only | total only |
| insert with `w` set to an unknown tag | `ok: 1` + `writeConcernError` | total only | total only | total only | total only | total only | total only | total only | total only |
| findAndModify to a duplicate key | `ok: 0`, DuplicateKey | total only | counted | counted | counted | counted | counted | counted | counted |
| find over `maxTimeMS` | `ok: 0`, MaxTimeMSExpired (ExceededTimeLimit on 3.6) | mostly ¹ | counted | counted | counted | counted | counted | counted | counted |
| find with an unknown operator | `ok: 0`, BadValue | counted | counted | counted | counted | counted | counted | counted | counted |
| find with `limit` of the wrong type | `ok: 0`, FailedToParse / TypeMismatch | counted | counted | counted | counted | counted | counted | counted | neither |
| aggregate with an unknown stage | `ok: 0`, 40324 | total only | counted | counted | neither | neither | neither | neither | neither |
| getMore on a cursor that does not exist | `ok: 0`, CursorNotFound | counted | counted | counted | counted | counted | counted | counted | counted |
| createIndexes conflicting with an existing index | `ok: 0`, IndexOptionsConflict etc. | total only | counted | counted | counted | counted | counted | counted | counted |
| a command that does not exist | `ok: 0`, CommandNotFound | `<UNKNOWN>` +1 | same | same | same | same | same | same | same |
| no privilege (insert, find, dropDatabase) | `ok: 0`, Unauthorized | neither | neither | neither | neither | neither | neither | neither | neither |

¹ On 3.6 the same timed-out find run 20 times in a row added 19 to `failed`.

Versions measured: 3.6.23, 4.0.28, 4.2.24, 4.4.30, 5.0.33, 6.0.28, 7.0.48, 8.0.4; the legacy `mongo` on 3.6, 4.0, 4.2 and 4.4, mongosh from 5.0.

## What it means

- **Errors inside writes are not counted**: a duplicate key, or a bulk write where some documents fail (ordered or unordered), returns `ok: 1` with the errors in `writeErrors`, and `failed` does not go up. The same goes for a `writeConcernError`. The `failed` of `mt.cmdstats()` does not show these write failures.
- **Unauthorized is not counted, not even in `total`**: a command that is refused does not show in `metrics.commands` at all.
- **Some errors found while parsing are not counted either**: from 4.4 an aggregate with an unknown stage, and on 8.0 a find with a wrongly typed argument, add to neither `total` nor `failed`.
- **Versions differ**: on 3.6, findAndModify, aggregate and createIndexes that return `ok: 0` add to `total` only.
- **A command that does not exist** is counted under `<UNKNOWN>` only, as a bare count without `failed`.
- A command a driver retries is a new command each time, so each attempt counts on its own (not measured separately).
- `total` also includes commands mongod sends itself (session refreshes, for example), so a case sometimes shows one or two more.

So `failed%` is the ratio of command failures MongoDB records: it shows whether a command is returning `ok: 0` a lot, such as timeouts, missing cursors or malformed queries.

Failed writes and duplicate keys are nearly invisible on the server: in the profiler on 4.0 and 8.0 such an insert has no `errCode`, only an `ninserted` lower than the documents sent, so the `errors` column of `mt.digest()` does not show them either. For those, rely on the application's own logs or the `writeErrors` the driver returns. For privilege errors, see the audit log.
