# Reading history from a large oplog (2026-12-03)

[中文](../zh/bench-oplog.md) | **English** · [← Compatibility tests](testing.md)

How long `mt.elections({history: true, hours: 0})` (scans the whole oplog) and `mt.hot({history: true})` (reads the recent oplog) take on a 3 GB oplog, how many entries the server scans, how much memory the client uses, and whether a cursor is left open. See issue #140. The scripts are in `test/bench/`:

```bash
bash test/bench/oplog.sh mongo:4.0 "mongo:4.0 mongo:6.0.4" bench-out/oplog-4.0 3072
bash test/bench/oplog.sh mongo:8.0.4 mongo:8.0.4 bench-out/oplog-8.0.4 3072
```

## Conclusions

- **`mt.elections({history: true, hours: 0})`**: scanning 3 GB (about 200,000 entries) takes 1.2 to 10 s, and runs on the same server can differ several times over (cold or warm cache). With the default `maxTimeMS` (10 s), the first run on 8.0.4 timed out: as designed, it lists nothing, says why, and the cursor is closed. No change to the implementation: `hours` defaults to 24, the whole oplog is scanned only with an explicit `hours: 0`, and the help already marks that as L4.
- **On 3.6 to 4.2 the projection of `mt.hot({history: true})` has no effect**: to jump to the start, the find carries `oplogReplay: true`, and on these versions the server then **ignores the projection** and returns every oplog entry whole. With sixty 10 MB documents in the range, the client's peak memory on 4.0 went from 41 MB to 915 MB (legacy `mongo`) and from 537 MB to 2034 MB (mongosh 1.8.0); on 8.0.4 the same data added 37 MB. This is now fixed; see the last section.
- **Cursors**: `metrics.cursor.open.total` was 0 before and after every run, including the one that timed out.

## Setup and method

- Docker on OrbStack: 10 cores, 16 GB. A single-node replica set with `--oplogSize 3072 --wiredTigerCacheSizeGB 1`, so the oplog is much larger than the cache.
- Filling (`oplog-fill.js`): `$set` updates to 1000 documents, each writing a random 16 KB string, half of them to 10 hot documents, until the oplog has wrapped. The collection stays small; the oplog is 3 GB.
- Each measurement is a freshly started shell (`oplog-run.js`), recording: run time, the increase in the server's `metrics.queryExecutor.scannedObjects`, open cursors before and after, and the shell process's peak memory (VmHWM in `/proc/self/status`, once after loading mongotab.js and once after the run).
- `mt.elections()`: three runs each with the default `maxTimeMS` and with `maxTimeMS: 0`, one after another, so the first is often cold.
- `mt.hot()`: sixty 10 MB documents are inserted first, then 256 MB of updates; `seconds` reaches back to the first large document. For comparison, the same range is read without a projection, one batch at a time (not kept in memory), counting the bytes returned.
- mongosh peaks at 520 to 600 MB just from starting; that is mongosh itself, so only the difference before and after counts.

## mt.elections({history: true, hours: 0})

| Server | Client | Oplog entries | Default maxTimeMS (10 s) | `maxTimeMS: 0` | Entries scanned | Client memory added |
|---|---|---|---|---|---|---|
| 4.0.28 | legacy `mongo` 4.0 | 207,508 | 9718, 7725, 1525 ms | 1256, 1263, 1251 ms | all | 0 |
| 4.0.28 | mongosh 1.8.0 | 207,508 | 4344, 4655, 4576 ms | 3843, 1591, 3544 ms | all | ≤ 3 MB |
| 8.0.4 | mongosh 2.x | 191,084 | **10186 ms (timed out)**, 6512, 9366 ms | 3706, 4316, 3721 ms | all | ≤ 3 MB |

- The run that timed out printed: "scanning the oplog exceeded maxTimeMS (10000 ms), so nothing is listed: use fewer hours, or a larger maxTimeMS on a secondary". The scan goes from old to new, so what it read before the timeout are the earlier terms; they are not listed so that they are not taken for the latest.
- A short range reads only that range: `hours: 0.02` (1.2 minutes, only a few no-op entries in it) scanned 8 to 9 entries in 44 to 60 ms on both 4.0 and 8.0.4.
- It matches only the small "new primary" no-op entries, so the projection being ignored on 3.6 to 4.2 does not matter here.

## mt.hot({history: true})

About 17,500 oplog entries in the range (sixty 10 MB inserts and 16,500 updates of 16 KB), 861 MB in all as stored.

| Server | Client | Run time | Client peak (before → after) | For comparison: no projection, nothing kept |
|---|---|---|---|---|
| 4.0.28 | legacy `mongo` 4.0 | 6311 ms | 41 → **915 MB** | 41 → 906 MB |
| 4.0.28 | mongosh 1.8.0 | 6946 ms | 537 → **2034 MB** | 521 → 567 MB |
| 8.0.4 | mongosh 2.x | 4826 ms | 552 → 589 MB | 551 → 681 MB |

On 4.0, `mt.hot()` uses even more than the comparison read: every batch is kept in an array until the read is finished, and with the projection ignored what is kept is the 861 MB of whole entries. `maxEntries` (50,000 by default) limits the count, not the size of each entry: 50,000 entries of 16 MB could in theory reach hundreds of GB.

## oplogReplay ignores the projection on 3.6 to 4.2

The same oplog range with the same projection (only `ts`, `op`, `ns`, `o._id`, `o2._id`), with and without `oplogReplay: true`:

| Version | With oplogReplay | Without |
|---|---|---|
| 3.6.23 | 50 entries 849 KB, all of `o` returned | 50 entries 3.7 KB |
| 4.0.28 | 2502 entries 24 MB | 2502 entries 193 KB |
| 4.2.24 | 50 entries 829 KB | 50 entries 3.7 KB |
| 4.4.30 | 50 entries 3.7 KB | 50 entries 3.7 KB |
| 8.0.4 | 1504 entries 115 KB | 1504 entries 115 KB |

From 4.4 the server ignores this flag and decides for itself whether to jump to the start; the projection applies as usual.

## The fix: mt.hot({history: true}) on 3.6 to 4.2

Ways to read the latest 2502 entries on 4.0 (23,010 in the oplog):

| Method | Returned | Entries scanned |
|---|---|---|
| find with `oplogReplay` (now) | 24 MB | 2503 |
| find or aggregate without `oplogReplay` | 193 KB | 23,010 (the whole oplog) |
| read newest first with `$natural: -1` and no filter, stop just before the start and close the cursor | 231 KB | 3000 (the range plus the last batch) |

The last one applies the projection and scans only one extra batch on both 4.0 and 8.0.4, so `mt.hot({history: true})` on 3.6 to 4.2 now reads this way. When it reaches `maxEntries`, what it keeps is the newest entries, and the covered time is from the earliest one read to now. From 4.4 it still reads forward. `mt.elections()` does not need it: its filter matches only small no-op entries.

After the change, the `mt.hot()` runs above repeated on 4.0 (the same sixty 10 MB documents and 16,500 updates):

| Client | Client peak (before → after) | Run time | Entries scanned |
|---|---|---|---|
| legacy `mongo` 4.0 | 41 → 57 MB (was 915 MB) | 2957 ms (was 6311) | 18,001 (17,564 in the range plus the last batch) |
| mongosh 1.8.0 | 540 → 682 MB (was 2034 MB) | 3423 ms (was 6946) | 18,001 |

compat.js `mt.hot history newest first` runs this read on every version: with eight 1 MB documents in the range, the bytes the server sends (the increase in `network.bytesOut`) must stay under 4 MB, a cut keeps the newest entries, and the cursor is closed. It also checks that a forward read with `oplogReplay` sends more than 8 MB on 3.6 to 4.2 and under 4 MB from 4.4.
