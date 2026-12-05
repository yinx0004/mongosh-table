# Compatibility tests

[中文](../zh/testing.md) | **English** · [← README](../../README.en.md)

Every PR and every push to main runs [test/compat.js](../../test/compat.js) against a real database in GitHub Actions:

- mongosh: MongoDB 4.4, 5.0, 6.0, 7.0 and 8.0, each with mongosh 1.8.0 and the newest 2.x; MongoDB 4.0 with mongosh 1.8.0 and 1.10.6 (mongosh 2.x cannot connect to 4.0). 12 jobs.
- Legacy mongo shell: MongoDB 3.6, 4.0, 4.2, 4.4 and 5.0, each with its own `mongo` against a server of the same version. 5 jobs.

All on single-node replica sets. In these jobs `test/run.sh` then runs a read-only audit: it sets the command log level to 1 (every command is logged), runs every `mt` command once from a client container of its own ([test/audit.js](../../test/audit.js)), and reads the server log to check that every command that client sent is on a list of read-only commands, with no write log lines ([test/audit-check.js](../../test/audit-check.js)). The audit's connections are found by the client's address and the server's clock (the 3.6 legacy shell does not send the appName from the connection string); both the JSON log of 4.4+ and the text log before it are read. [test/shard.js](../../test/shard.js) also runs on a sharded cluster (config server, 3 shards, mongos; see [test/shard.sh](../../test/shard.sh)), followed by [test/shard-down.js](../../test/shard-down.js) with one shard stopped, with MongoDB 3.6 (legacy `mongo`), 4.0 (legacy `mongo` and mongosh 1.8.0), 4.4 (mongosh 1.8.0), 5.0, 7.0 and 8.0 (mongosh 2.x): 7 jobs. [test/auth.js](../../test/auth.js) runs against a mongod started with `--auth` (see [test/auth.sh](../../test/auth.sh); logged in as root and as a user that may not list users) with 3.6 (legacy `mongo`), 4.4 (mongosh 1.8.0) and 8.0 (mongosh 2.x): 3 jobs. At the end, compat.js, shard.js and auth.js each run every command once, on the replica set, the mongos and the standalone, to check the runsOn labels of `mt.cmds()` (see [Where commands run](commands.md#where-commands-run-runson)). [test/flow.js](../../test/flow.js) runs on a two-member replica set (see [test/flow.sh](../../test/flow.sh): normal, throttled while the secondary is `fsyncLock`'ed, after it caught up, and on the secondary) with 4.2 (legacy `mongo`), 4.4 (mongosh 1.8.0) and 8.0 (mongosh 2.x): 3 jobs. [test/isync.js](../../test/isync.js) runs while a new member goes through initial sync, held at each step with failpoints (see [test/isync.sh](../../test/isync.sh): part way through copying after two failed attempts, on the primary, just before it finishes, and after) with 3.6 (legacy `mongo`), 4.4 (mongosh 1.8.0) and 8.0 (mongosh 2.x): 3 jobs. [test/concern.js](../../test/concern.js) runs on a replica set with an arbiter whose primary counts write concerns (see [test/concern.sh](../../test/concern.sh): implicit defaults, counts per level, the connection's settings, and after `setDefaultRWConcern`; then a member delayed by 30 seconds is added for [test/lag.js](../../test/lag.js), checking that `mt.check()` counts only the lag beyond the delay; finally the primary steps down and takes the primary back on priority, and [test/elect.js](../../test/elect.js) checks the reason, the predecessor and the primary changes in `mt.elections()`) with 4.2 (legacy `mongo`), 4.4 (mongosh 1.8.0) and 8.0 (mongosh 2.x): 3 jobs. It also runs [test/format.js](../../test/format.js) (no database; covers formatting, `load()` paths and the `MONGOTAB_LANG` / `MONGOTAB_TZ` variables) with mongosh 1.8.0 and 2.14.2 on Linux, macOS and Windows, and with the legacy `mongo` from the 5 versions above.

To run them locally (needs Docker):

```bash
test/run.sh mongo:7.0
```

```bash
# the second argument picks the client image: mongo:6.0.4 ships mongosh 1.8.0
test/run.sh mongo:4.4 mongo:6.0.4
```

```bash
# images without mongosh use the legacy mongo; where both exist, pick it with MONGO_SHELL=mongo
test/run.sh mongo:4.0
MONGO_SHELL=mongo test/run.sh mongo:5.0
```

```bash
# on a sharded cluster
test/shard.sh mongo:7.0
MONGO_SHELL=mongo test/shard.sh mongo:3.6
```

```bash
# against a mongod with authentication on
test/auth.sh mongo:7.0
MONGO_SHELL=mongo test/auth.sh mongo:3.6
```

```bash
# flow control on a two-member replica set
test/flow.sh mongo:7.0
MONGO_SHELL=mongo test/flow.sh mongo:4.2
```

```bash
# initial sync
test/isync.sh mongo:7.0
MONGO_SHELL=mongo test/isync.sh mongo:3.6
```

```bash
# read and write concern (replica set with an arbiter)
test/concern.sh mongo:7.0
MONGO_SHELL=mongo test/concern.sh mongo:4.2
```

```bash
# oplog truncation (three-member PSA set, 50 MB oplog): normal truncation, the commit point stuck with the secondary stopped, oplogMinRetentionHours from 4.4
test/oplog.sh mongo:8.0
MONGO_SHELL=mongo test/oplog.sh mongo:4.0
```

```bash
# what metrics.commands counts as failed (tests MongoDB itself, not run in CI; results in docs/en/cmdstats-failed.md)
test/cmdfail.sh mongo:3.6 mongo:4.4 mongo:8.0
```

```bash
# connection storm (1000 idle connections + one idle transaction): bytes and time per $currentOp-based command (not in CI)
test/storm.sh mongo:4.0
git show main:mongotab.js > /tmp/mt-main.js && test/storm.sh mongo:4.0 1000 /tmp/mt-main.js   # compare with main
```

```bash
# formatting only, no database
mongosh --nodb test/format.js
test/format.sh mongo:4.0
```

```bash
# timeout boundaries: maxTimeMS across getMores, listCollections / $currentOp building their result in the first command (not in CI; results in docs/en/commands.md)
bash test/bench/bounds.sh mongo:4.0 mongo:6.0.4
```

```bash
# reading history from a large oplog (not in CI; results in docs/en/bench-oplog.md)
bash test/bench/oplog.sh mongo:4.0 "mongo:4.0 mongo:6.0.4" bench-out/oplog-4.0 3072
```

## PR review criteria

Every PR is checked against the six criteria below. The PR description says which ones it touches, how it meets them and which tests show it.

| Criterion | Requirement | How MongoTab does it |
|---|---|---|
| Bounded Execution | Heavy work on a default path has a clear limit on time and on the amount of work | Commands that take a read ticket carry `maxTimeMS`; the per-collection commands have `maxColls` and `budgetMs`; oplog and `$currentOp` reads have `maxEntries`; L3 and L4 go through the pressure guard first. A new server call says which limit covers it, or why it has none (for example an L1 status command that takes no read ticket). What the time limits do not cover is under "Production safeguards" in [DBA commands](commands.md) |
| Bounded Memory | What the client holds cannot grow without limit | Cut by count (`maxEntries`, `enumLimit`, `maxColls`) and by bytes (`maxBytes`); filter and project on the server so only the fields used come back, and check on the oldest supported version that the server really applies the projection |
| Fail-closed | When a key safety check cannot be done, assume the worst | When the pressure guard cannot get `serverStatus` it is UNKNOWN and handled like CRIT (downgrade or do not run); the profiler is not read when `$currentOp` came back incomplete; no sampling when the check before it cannot be done |
| Explicit Scope | Say what the diagnosis covered and what it did not | Notes such as "checked only the first N/M collections", "read only the first N entries", which databases were not fully listed; the `scope` line on mongos; it is about the node connected to |
| Honest Results | An incomplete result is not presented as a complete conclusion, and an inference not as a fact | `mt.check()` says UNKNOWN, not OK, when something was cut, timed out or skipped; a total from an incomplete listing is written `M+`; an inferred bottleneck says "may" |
| Safe Output | Database content cannot be taken as terminal control sequences or spreadsheet formulas | Control characters are shown as `\xNN` (in field names, database names and error messages too); in `mt.csv()`, strings a spreadsheet could take as a formula get a leading `'` |

Beyond these six the ground rules stay: strictly read-only (the read-only audit in CI), no new commands, no dependencies.
