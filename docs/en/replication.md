# Replication and sharding

[中文](../zh/replication.md) | **English** · [← README](../../README.en.md)

Example output comes from a 3-node replica set (`db1` / `db2` / `db3`) with 20,000 orders in `shop.orders`; the output is real. For every option and output column of a command, run `mt.help('name')` in the shell; what all commands share, cost levels and the pressure guard are in [For DBAs](commands.md).

## mt.repl(): replica set status

Like `SHOW REPLICA STATUS`. The top part is the members' state (`rs.status()`); below it is the replication pipeline of the node you are connected to: on a secondary, how fast fetching, applying and the buffer in between are going, which tells where the lag sits. With `interval` 5 or more it also shows whether each member's lag grows or shrinks. It only works on a replica set member.

```js
mt.repl()                  // member state, plus this node's replication pipeline (sampled twice 1 s apart on a secondary)
mt.repl({interval: 10})    // also the lag trend: rs.status() again 10 s later (at least 5)
mt.repl({interval: 0})     // pipeline counts since startup, no waiting
```

| Column | Meaning |
|---|---|
| `name` | member address |
| `state` | `PRIMARY`, `SECONDARY`, `ARBITER`, `RECOVERING`... |
| `health` | 1 up, 0 unreachable |
| `lagSecs` | replication lag in seconds: the primary's optime minus this member's; without a primary, compared with the member with the newest optime |
| `optime` | time of the last operation this member applied |
| `syncSource` | the member it syncs from |
| `pingMs` | heartbeat round trip |
| `lastHeartbeat` | when the last heartbeat arrived |
| `self` | `*` marks the member you are connected to |
| `margin` | how far the member's position is past the oldest entry of its sync source's oplog. Only this member's own oplog can be read, so it is worked out only for members syncing from it; in parentheses, the position used: `written` (8.0+, written to the member's own oplog) or `applied` (conservative) |
| `lagChange/s` / `trend` / `catchUpIn` | from `interval` 5: lag change per second; `CATCHING_UP`, `STABLE` (within 1 second), `FALLING_BEHIND`, or `UNKNOWN` when it cannot be told this time; time until caught up (an estimate) |
| `targetDelay` / `excessLag` / `marginChange/s` | a delayed member's configured delay and the lag beyond it (the trend uses that); margin change between the samples, observed only, with no prediction of when it runs out |

Replication pipeline (the node you are connected to):

| Field | Meaning |
|---|---|
| `majorityLagSecs` | on the primary: how many seconds the latest write is ahead of the majority commit point, i.e. how long a `w: 'majority'` write waits |
| `oplogWindow` / `maxLagSecs` / `margin` | how long this node's oplog covers, the largest lag among members; `margin` is the smallest margin among members syncing from this one, with who it is, how many were counted and how many sync from another member |
| `fetchedOps` / `fetched` / `getMores` / `getMoreAvgMs` | secondary: entries, bytes and getMores fetched from the sync source per second, and the average getMore time (getMore waits for new data, so it is long when idle too) |
| `appliedOps` / `applyBatches` / `applyBatchAvgMs` | secondary: entries and batches applied per second, and the average batch time |
| `buffer` / `bufferGrowth/s` | secondary: entries fetched but not applied yet, their size and the limit (from 8.0 split into `writeBuffer` and `applyBuffer`), and how many it grows by per second |

Below is a three-member replica set on MongoDB 7.0: the primary keeps writing and `db3` is under `fsyncLock`. Connected to `db3`: it is 35 seconds behind, fetching goes on (about 150 entries a second), applying is 0, and the buffer grows by about 150 a second, so the bottleneck is applying on `db3` itself, not the network. Nobody syncs from `db3`, so there is no margin here. (The set was just created, so the oplog window is only a few seconds.)

```
> mt.repl()
-- rs.status(); local.oplog.rs first / last; db.serverStatus().metrics.repl; rs.conf() (read only when a margin is under half the window, for the configured delays); sampled twice 1 s apart, /s values are per second
 set: rs0
date: 2026-11-29 17:44:22.815
+-----------+-----------+--------+---------+---------------------+------------+--------+-------------------------+------+
| name      | state     | health | lagSecs | optime              | syncSource | pingMs | lastHeartbeat           | self |
+-----------+-----------+--------+---------+---------------------+------------+--------+-------------------------+------+
| db1:27017 | PRIMARY   |      1 |       0 | 2026-11-29 17:44:21 |            |      0 | 2026-11-29 17:44:21.342 |      |
| db2:27017 | SECONDARY |      1 |       0 | 2026-11-29 17:44:21 | db1:27017  |      0 | 2026-11-29 17:44:21.342 |      |
| db3:27017 | SECONDARY |      1 |      64 | 2026-11-29 17:43:17 | db1:27017  |        |                         | *    |
+-----------+-----------+--------+---------+---------------------+------------+--------+-------------------------+------+
3 rows in set

── replication pipeline (this node) ──
         state: SECONDARY
   oplogWindow: 17s
    maxLagSecs: 64
  fetchedOps/s: 172.2
     fetched/s: 140.6 KB
    getMores/s: 182.1
  getMoreAvgMs: 4.93
  appliedOps/s: 0
applyBatches/s: 0
        buffer: 11398 ops, 9.1 MB / 256.0 MB (3.5%)
bufferGrowth/s: 172.2
Note: applying cannot keep up with fetching: the buffer grows by 172.2 entries a second. The bottleneck may be applying on this node (a lock such as fsyncLock, disk, many indexes, large transactions) rather than the network
Note: these members sync from another member, so their margin is seen by running mt.repl() on that sync source: db2:27017 ← db1:27017
```

On the primary with `interval: 10`: `db3`'s lag grows by a second every second (`FALLING_BEHIND`) and only 17 seconds of margin are left; `db2` holds steady. Both secondaries sync from `db1`, so both get a margin:

```
> mt.repl({interval: 10})
-- rs.status(); local.oplog.rs first / last; db.serverStatus().metrics.repl; rs.conf(); sampled twice 10 s apart, /s values are per second
 set: rs0
date: 2026-11-29 17:44:43.210
+-----------+-----------+---------+------------+------+------------------+-------------+----------------+----------------+
| name      | state     | lagSecs | syncSource | self | margin           | lagChange/s | trend          | marginChange/s |
+-----------+-----------+---------+------------+------+------------------+-------------+----------------+----------------+
| db1:27017 | PRIMARY   |       0 |            | *    |                  |             |                |                |
| db2:27017 | SECONDARY |       1 | db1:27017  |      | 1m 42s (applied) |           0 | STABLE         |              1 |
| db3:27017 | SECONDARY |      86 | db1:27017  |      | 17s (applied)    |           1 | FALLING_BEHIND |              0 |
+-----------+-----------+---------+------------+------+------------------+-------------+----------------+----------------+
3 rows in set

── replication pipeline (this node) ──
          state: PRIMARY
majorityLagSecs: 0
    oplogWindow: 1m 33s
     maxLagSecs: 86
         margin: 17s (db3:27017; 2 members sync from this one, 0 sync from another member)
Note: lag is only accurate to the second: lagChange/s is over these 10 seconds and a change within 1 second counts as STABLE; delayed members use excessLag (lag − targetDelay)
Note: this is the primary: fetching, applying and the buffer are on the secondaries, so run mt.repl() on a secondary
Note: db3:27017 has only 17s of margin left, under half the oplog window (1m 33s): if it keeps falling behind it may drop out of its sync source's window and then need a new initial sync (its sync source is this node, worked out from this node's oplog); the margin uses the position it has applied, and it may already have written newer entries to its oplog, so this is a conservative estimate
```

- On a secondary it infers where lag builds up, one note each, and says where the bottleneck may be rather than stating it: the buffer is growing (applying cannot keep up; maybe locks, disk, many indexes, big transactions on this node); the buffer has entries but nothing is applied and it does not grow (this node may be stuck, e.g. `fsyncLock`; measured on 8.0, fetching stops too); 10+ seconds behind with an empty buffer (fetching cannot keep up; maybe the network or sync source load); no sync source; the buffer is 80%+ full (fetching pauses when full).
- Lag trend: `optimeDate` is only accurate to the second, so it needs `interval` of at least 5 (10 recommended), and a change within 1 second counts as `STABLE`. Remote members' positions come from heartbeats; when no new heartbeat arrived, the state or sync source changed, the member restarted, the primary or term changed, or the position went back, it is `UNKNOWN`. Delayed members use `excessLag` (lag − configured delay), so reaching the configured delay counts as caught up. `catchUpIn` assumes the primary keeps writing as much; there is a note when the primary had no writes. While sampling, without `cols` / `exclude`, `health`, `optime`, `pingMs` and `lastHeartbeat` are left out so the table stays narrow.
- Margin follows the actual sync source: members syncing from elsewhere are not counted, with a note to look on their sync source. There is no prediction of when a member drops out of the window: how fast the window start moves depends on the write volume, and growing lag does not mean a shrinking margin (above, `db2`'s lag is flat while its margin grows). Each member whose margin is under half the window is looked at:
  - A member that is not delayed gets a note when it is a minute or more behind: if it keeps falling behind it may drop out of the window and then need a new initial sync. When the margin uses the `applied` position, the note says it is a conservative estimate.
  - A delayed member is behind by its configured delay anyway, so two things are judged separately: when the configured delay is half the window or more, a note says this is about the size of the oplog and the delay (make the oplog larger or the delay shorter), not a replication problem; only when the lag beyond the delay (`excessLag`) is a minute or more is it reported as replication not keeping up. A small margin alone is not taken to mean the delay takes up most of the window.
  - `rs.status()` has no delay settings (measured on 4.0 and 8.0.4), so `rs.conf()` is read: always when sampling, otherwise only when some margin is under half the window. If it cannot be read, the note is the one for a member that is not delayed and says it is not known whether the member is delayed.
- Whether a member needs a new initial sync is not guessed: a `RECOVERING` member whose heartbeat message says too stale is quoted.
- Applied entries come from `apply.batchSize`, which matches the fetched count on every version (measured: 8.0's `apply.ops` is twice that).
- On the primary there is no fetching or applying; it shows the majority commit point and oplog margin, and says to connect to a secondary.

## mt.rsconf(): replica set configuration

`rs.conf()` as a table, with each member's current state (`rs.status()`) and the default read/write concern (4.4+); roughly `SHOW SLAVE HOSTS` plus the replication settings. The header also works out how many members elections, majority writes and data copies can each lose; with a simulation option it lists what happens when a member or a site becomes unavailable, or after members are removed.

```js
mt.rsconf()                                            // members, election settings, tolerance
mt.rsconf({failures: 1})                               // each member failing on its own
mt.rsconf({unavailable: ['db2:27017', 'db3:27017']})   // these down at once (crash, network, maintenance)
mt.rsconf({remove: 'db4:27017'})                       // after removing it from the configuration (worked out in memory)
mt.rsconf({domain: 'dc'})                              // group by tags.dc, each site unavailable as a whole
mt.rsconf({cols: 'host,priority,votes'})               // only some columns of the member table
```

| Field | Meaning |
|---|---|
| header | set, version, term (4.4+), chainingAllowed, election and heartbeat timeouts, `majorityJournalDefault` (`writeConcernMajorityJournalDefault`), custom write concern modes, default read/write concern (4.4+, with the source in parentheses: `implicit`, or `global` if set with setDefaultRWConcern) |
| `electionMajority` | votes needed to elect a primary / voting members |
| `writeMajority` | acknowledgements a `w: 'majority'` write needs / voting data-bearing members (arbiters excluded). The number needed is the smaller of the voting majority and the voting data-bearing members, the same as `writeMajorityCount` in `rs.status()` |
| `electable` | members that can be elected by configuration (priority > 0), and the eligible candidates now (online, PRIMARY / SECONDARY); "same as configured" when nothing changed; only the count when there are many members or the addresses are long (e.g. IPv6) |
| `tolerance` | how many more members can fail and it still works, configured (all healthy) and now. Elections: how many can fail, with the limit by votes (enough voters for a majority) and by candidates (someone left to elect) in parentheses, the smaller one counting; then majority writes and data copies. UNAVAILABLE with the reason when it already fails |
| `id` / `host` | member id, address |
| `state` | current state (from `rs.status()`) |
| `priority` / `votes` | election priority, whether it votes |
| `arbiter` / `hidden` / `delay` / `buildIndexes` / `tags` | arbiter, hidden, replication delay, no index builds, tags; each column shows only when some member uses it |

Below is a set with 3 data-bearing members and an arbiter; `db3` is a hidden backup member delayed by an hour that still votes. `tolerance` says majority writes cannot lose a single member, and the last three lines point out these configuration problems:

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
              electable: configured: 2 (db1:27017, db2:27017); now: same as configured
              tolerance: configured: election can lose 1 (by votes 1, by candidates 1), majority writes can lose 0, data copies can lose 1; now: same as configured
+----+-----------+-----------+----------+-------+---------+--------+-------+--------------+
| id | host      | state     | priority | votes | arbiter | hidden | delay | tags         |
+----+-----------+-----------+----------+-------+---------+--------+-------+--------------+
|  0 | db1:27017 | PRIMARY   |        2 |     1 |         |        |       |              |
|  1 | db2:27017 | SECONDARY |        1 |     1 |         |        |       |              |
|  2 | db3:27017 | SECONDARY |        0 |     1 |         | true   | 1h 0m | {dc: backup} |
|  3 | arb:27017 | ARBITER   |        0 |     1 | true    |        |       |              |
+----+-----------+-----------+----------+-------+---------+--------+-------+--------------+
4 rows in set
Note: an even number of voting members (4): it tolerates no more failures than one member fewer would; use an odd number
Note: there is an arbiter and only 3 voting data-bearing members, while w: 'majority' writes need 3 acknowledgements: with any data-bearing member down or behind, majority writes cannot be acknowledged, the majority commit point stalls and cache pressure grows; a data-bearing member in place of the arbiter is better
Note: delayed members can vote (db3:27017): w: 'majority' writes need 3 voting data-bearing members, only 2 of which are not delayed, so every majority write waits for a delayed member, at least 1h 0m longer; consider votes: 0
```

`failures: 1` lists the outcome of each member failing on its own, worst first. With `db1` or `db2` down, a majority write needs 3 acknowledgements and only 2 members can give one (UNAVAILABLE); even now every write waits for `db3`, delayed by an hour (DELAYED):

```
> mt.rsconf({failures: 1})
...
── each member unavailable on its own (failures: 1) ──
+---------------------------------+----------------+----------------------+--------------------------------------+----------------+-----------+
| scenario                        | quorum         | electable            | majorityWrite                        | copies         | tolerance |
+---------------------------------+----------------+----------------------+--------------------------------------+----------------+-----------+
| now                             | OK (4, need 3) | db1:27017, db2:27017 | DELAYED (waits for db3:27017, 1h 0m) | 2 (+1 delayed) | 1 / 0 / 1 |
| db1:27017 unavailable           | OK (3, need 3) | db2:27017            | UNAVAILABLE (acks 2 / 3)             | 1 (+1 delayed) | 0 / — / 0 |
| db2:27017 unavailable           | OK (3, need 3) | db1:27017            | UNAVAILABLE (acks 2 / 3)             | 1 (+1 delayed) | 0 / — / 0 |
| db3:27017 (delayed) unavailable | OK (3, need 3) | db1:27017, db2:27017 | UNAVAILABLE (acks 2 / 3)             | 2              | 0 / — / 1 |
| arb:27017 (arbiter) unavailable | OK (3, need 3) | db1:27017, db2:27017 | DELAYED (waits for db3:27017, 1h 0m) | 2 (+1 delayed) | 0 / 0 / 1 |
+---------------------------------+----------------+----------------------+--------------------------------------+----------------+-----------+
5 rows in set
Note: an even number of voting members (4): it tolerates no more failures than one member fewer would; use an odd number
Note: there is an arbiter and only 3 voting data-bearing members, while w: 'majority' writes need 3 acknowledgements: with any data-bearing member down or behind, majority writes cannot be acknowledged, the majority commit point stalls and cache pressure grows; a data-bearing member in place of the arbiter is better
Note: delayed members can vote (db3:27017): w: 'majority' writes need 3 voting data-bearing members, only 2 of which are not delayed, so every majority write waits for a delayed member, at least 1h 0m longer; consider votes: 0
Note: tolerance is how many more members can fail in that scenario: election / majority writes / data copies; — means already UNAVAILABLE, a～b is the range when some member is uncertain
Note: OK is worked out from the configuration and the votes, assuming the remaining members reach each other: it does not guarantee a primary is elected or a write gets through
```

| Scenario column | Meaning |
|---|---|
| `scenario` | now first, then each scenario, ordered UNAVAILABLE → UNKNOWN → DELAYED → OK |
| `quorum` | members that can vote, votes needed |
| `electable` | eligible candidates; just the count above 3 |
| `majorityWrite` | OK; DELAYED: goes through but waits for delayed members (at least the K-th smallest delay among those needed to make up the majority); UNAVAILABLE: no primary, or not enough members to acknowledge; UNKNOWN: depends on an uncertain member |
| `copies` | online, PRIMARY / SECONDARY, non-delayed data copies (votes 0 and hidden members count), delayed ones in parentheses; the number of copies says nothing about RPO |
| `tolerance` | how many more members elections / majority writes / data copies can lose in that scenario; `—` means already UNAVAILABLE, `a～b` is the range when some member is uncertain |

- The simulation sends no extra commands and works everything out in the client; it never runs reconfig or stepDown. It is static: the remaining members are assumed to reach each other, and oplog positions, catch-up and partitions are not considered. "Cannot" is certain; "can" is only a necessary condition. One option at a time.
- Four abilities per member, worked out separately: votes, is an eligible candidate, acknowledges majority writes, is an online non-delayed data copy. As measured on 3.6 to 8.0:
  - RECOVERING votes. In maintenance mode it still replicates and acknowledges writes; when too stale it does not, and the state alone does not tell them apart, so whether it acknowledges is taken as unknown. ROLLBACK is treated the same way.
  - STARTUP2 votes but does not acknowledge writes. From 5.0 a newly added member does not vote until its initial sync finishes; `rs.conf()` does not show it, so it is recognised from the voting member count in `rs.status()` (`votingMembersCount`). An existing member going through initial sync again still votes. When the count is short by exactly as many voting members as are in STARTUP2, those are the new ones; otherwise (for example a new member and a re-syncing one at the same time) they cannot be told apart, and the current election and majority writes are UNKNOWN.
  - `votingMembersCount` exists from 4.4: 3.6 to 4.2 have no such field and no newly added non-voting members, so the configuration is used. On 4.4 or later without the field, or when the server version is unknown (only then is `db.version()` read), new members cannot be recognised and the result is UNKNOWN as well.
- It first checks that `rs.conf()` and `rs.status()` describe the same configuration: if this member's `configVersion` in `rs.status()` differs from `rs.conf()`'s `version` (a reconfig happened between the two reads) or is missing, the current election, majority writes and the scenarios are UNKNOWN and a note says to look again shortly; the two counts are not compared.
- Uncertain members (missing from `rs.status()`, another config version, an unrecognised state) are worked out both ways; where the results differ it shows UNKNOWN or a range. Without `rs.status()` the scenarios use the configuration.
- `remove` changes only an in-memory copy of the configuration, then checks the result: no member, no voting member, only arbiters, no priority > 0, or no member left with a tag a write concern mode uses (MongoDB rejects it) is INVALID; too few tag values (the reconfig goes through but writes with that mode fail), several voting members at once from 4.4 (one reconfig each), removing the primary (step it down first) and a change of the implicit default write concern from 5.0 (set one with setDefaultRWConcern first) are noted.
- `domain` has no default (deployments name the tag differently: dc, region, zone, rack). Members without the tag each count as a failure domain of their own, with a note that the result may be optimistic; when no member has it, it fails and lists the tag keys in the configuration.
- Notes at the end, worked out from `electionMajority` / `writeMajority`:
  - An even number of voting members: it tolerates no more failures than one member fewer would.
  - An arbiter with voting data-bearing members no more than the voting majority (PSA, or the 3 data-bearing members plus an arbiter above): not even one data-bearing member may be down.
  - A delayed member that votes: when the non-delayed data-bearing members are fewer than `writeMajority` needs, every majority write waits for a delayed member (as above, at least an hour longer); otherwise the note says after how many non-delayed members are down it has to.
- Replication lag is in `mt.repl()`. The delay field is `secondaryDelaySecs` since 5.0 and `slaveDelay` before; both show as `delay`.
- Replica sets only; on a standalone or a mongos it prints a one-line explanation. On a secondary, "now" is that member's view (the header shows `seenFrom`).

## mt.elections(): elections and primary changes

Who became primary when, why there was an election, how soon writes were possible after it, and the elections this member called since startup, by cause; roughly the failover history of MHA / orchestrator on the MySQL side.

```js
mt.elections()                                // the current primary, the last election, this member's vote, elections since startup
mt.elections({history: true})                 // plus the primary changes in the last 24 hours (successful elections recorded in the oplog)
mt.elections({history: true, hours: 168})     // the last 7 days; hours: 0 is the whole oplog
```

| Part | Meaning |
|---|---|
| header | `term` (the current term: each real election round adds 1, failed ones too, dry runs not; it is not the number of primary changes), `primary`, `electedAt` / `primaryFor` (when the primary was elected, for how long), `voters` (voting members, votes needed), `electionTimeout`, `uptime` (the counts below start here) |
| last election | only on the primary: `reason` (with an explanation), `priorPrimary`, `votesNeeded`, `catchUpOps` (oplog entries caught up after the election), `writableAfter` / `majorityWritableAfter` (how soon writes, and `w: 'majority'` writes, were possible) |
| this member's last vote | for whom, whether it voted yes, and why not |
| elections called since startup | by cause: `electionTimeout` no primary seen for a while, `priorityTakeover` a higher-priority member taking over, `catchUpTakeover` taken over while the new primary was catching up, `stepUpCmd` a handover on step-down or by hand, `freezeTimeout`; below that, how catch-up went after elections, and how often it was pushed out as primary by a higher term |
| primary changes | only with `{history: true}`, the last 24 hours by default (`hours` changes it): the oplog entry written on each successful election (`{op: 'n', o: {msg: 'new primary'}}`), `term`, `primary` (which member), `source` (the evidence for it), `untilNext` (time until the next primary change) |

Below, a 3-member replica set where `db1` has priority 2. `db1` stalled for a while (`docker pause`) and `db3` was elected; once `db1` came back and caught up, it took the primary back on priority:

```
> mt.elections({history: true})
-- rs.status(); rs.conf(); db.serverStatus().electionMetrics; getLog global; local.oplog.rs.find({ts: {$gte: Timestamp(1795534836, 0)}, op: 'n', 'o.msg': 'new primary'})
            set: rs
          state: PRIMARY
           term: 3
        primary: db1:27017
      electedAt: 2026-11-25 15:39:27
     primaryFor: 1m 5s
         voters: 3 voting, 2 votes needed to elect
electionTimeout: 10s
         uptime: 4m 2s

── last election (this primary was elected) ──
              elected: 2026-11-25 15:39:27.748
                 term: 3
               reason: priorityTakeover — higher priority than the primary, took over once caught up
         priorPrimary: db3:27017
          votesNeeded: 2
             priority: 2
           catchUpOps: 0
        writableAfter: 19 ms
majorityWritableAfter: 29 ms

── elections this member called since startup ──
+------------------+--------+------------+-----------------------------------------------------------------------+
| cause            | called | successful | meaning                                                               |
+------------------+--------+------------+-----------------------------------------------------------------------+
| electionTimeout  |      1 |          1 | no primary seen (down, stuck, network cut, or a new or restarted set) |
| priorityTakeover |      1 |          1 | higher priority than the primary, took over                           |
| catchUpTakeover  |      0 |          0 | newer data while the new primary was catching up                      |
| stepUpCmd        |      0 |          0 | got replSetStepUp: a handover on step-down, or by hand                |
| freezeTimeout    |      0 |          0 | stood after rs.freeze() ran out                                       |
+------------------+--------+------------+-----------------------------------------------------------------------+
5 rows in set
             catchUps: 2 (2 already up to date, 0 caught up, 0 skipped, 0 timed out, 0 failed)
stepDownsByHigherTerm: 1

── primary changes in the last 24 hours (successful elections recorded in the oplog, newest first) ──
+-------------------------+------+-----------+--------------+----------------+
| time                    | term | primary   | source       | untilNext      |
+-------------------------+------+-----------+--------------+----------------+
| 2026-11-25 15:39:27.767 |    3 | db1:27017 | status       | 1m 5s (so far) |
| 2026-11-25 15:39:13.525 |    2 | db3:27017 | priorPrimary | 14s            |
| 2026-11-25 15:36:44.373 |    1 |           |              | 2m 29s         |
+-------------------------+------+-----------+--------------+----------------+
3 rows in set
Note: elections this member called and won because it saw no primary for a while: 1. A newly created set or a restart of the whole set counts here too; otherwise the primary went down, stalled or lost the network, so check the logs from then
Note: priority takeovers (a higher-priority member taking over once caught up): 1. One failure then means two primary changes; give members equal priority unless a fixed primary is needed
Note: step-downs of this member as primary on seeing a higher term: 1. Another member called an election while it was primary, possibly a network partition or a stall
```

- Reads `replSetGetStatus`, `replSetGetConfig`, `serverStatus().electionMetrics` and `getLog`. The last election, the vote and the counts by cause need late 4.0 versions or later; 3.6 shows the header and the primary changes only.
- The counts by cause only cover elections this member called, and reset on restart. `electionTimeout` also includes the election right after the set was created or fully restarted (the 1 for `db1` above is that one), so compare with the primary changes and the logs from then.
- The primary changes are off by default. When on, only the last `hours` hours (24 by default) of the oplog are scanned: `find` with a `ts` lower bound, oldest first, so the server jumps straight to the start (automatically from 4.4; 3.6 to 4.2 with `oplogReplay`). Measured: with 200,000 oplog entries and a bound at the newest 20,000, only those 20,000 were scanned. How many entries are examined grows with the write volume in that range, so use fewer `hours` on a busy primary. `hours: 0` scans the whole oplog (no usable index). Running it on a secondary (same oplog) keeps the load off the primary, but it still reads that secondary's disk and uses its cache, which can make it fall behind a little. Both use `maxTimeMS` (10 seconds by default), and on timeout nothing is listed; when the range asked for is longer than the oplog window, a note says when the oplog starts.
- Only successful elections are here: failed elections, dry runs, step-downs with no new primary and config changes are not in the oplog (this member's failed elections show in `called` / `successful`), nor is an entry that was rolled back, which is why this is called primary changes and not election history. `term` is the current term; each real election round adds 1 (failed ones too, dry runs not), so it is not a count of primary changes.
- The oplog has only the term and time, not the member: the current primary and the predecessor the primary remembers are filled in directly, others by matching the term in the log in memory (only the last 1024 lines; before 4.4 voters do not log vote requests), and left blank when nothing matches, like term 1 above.
- `source` says what each row is based on, keeping inference apart from direct evidence: `status` = the current primary; `priorPrimary` = the predecessor the primary remembers (`electionCandidateMetrics`); `log` = "Election succeeded" in the winner's own log; `vote` = the candidate this member voted yes for, which is an inference, since with more members another candidate may have won that term with a majority. The member index in a vote request refers to the config at that time, so it is not used when the config version has changed since (members added or removed), to avoid naming the wrong member.
- `untilNext` is the time until the next primary change, not how long that primary served: there may have been a stretch with no primary in between (a step-down with no one elected). The newest row says so far only when it is confirmed to still be the primary (same term); otherwise it says no later change is recorded and it is not the primary now.
- A note is printed at the end when the last election happened because the primary could not be reached, `w: 'majority'` writes took 10 seconds or more after an election, elections were called because no primary was seen, by priority takeover or catch-up takeover, catch-up did not finish (writes on the old primary that were not replicated may be rolled back; whether they were shows as rollback in that member's log), the member was pushed out as primary by a higher term, the primary changed 3 or more times in 24 hours (not counting the set's first election), or this is not the primary (the details of the last election are only there).
- Replica sets only; on a standalone server or a mongos it prints a one-line explanation. An arbiter has no oplog, so no primary changes there. For the election timeout and priorities in the configuration see `mt.rsconf()`.

## mt.concern(): read and write concern at each level

Read and write concern can be set at several levels: the server default, the replica set configuration, the connection string, and each operation. `mt.concern()` lists them from top to bottom, plus how often each level was actually used since startup, to see what applications really use. Like checking semi-sync replication settings and the transaction isolation level in MySQL.

```js
mt.concern()
```

| Part | Meaning |
|---|---|
| header | `defaultWriteConcern` / `defaultReadConcern`: the server's default read and write concern, with where they come from in brackets: `global` (set with `setDefaultRWConcern`), `implicit` (never set, the implicit default, 5.0+), `getLastErrorDefaults` (the replica set's default write concern before 4.4), or built-in default. Also when they were set, custom write concern modes and `writeConcernMajorityJournalDefault` |
| this connection | this shell's write concern, read concern and read preference; mongosh takes `w`, `readConcernLevel` and `readPreference` from the connection string |
| write concerns used | per write operation since startup: how many used `majority`, `w: number` and tags, and how many set none; from 5.0 also whether those took the global default (`default`) or the implicit one (`implicit`) |
| read concerns used | per read concern level since startup; from 5.0 split into outside and inside transactions |
| running operations | operations that set their own read or write concern; hidden when there are none |

Below is a MongoDB 7.0 replica set with an arbiter (`db1` started with write concern counts on). The order service has `w=majority` in its connection string; an old report service sets nothing and gets the implicit `w: 1`; a tracking batch job uses `w: 0`; a reconciliation job reads with `snapshot` in transactions:

```
> mt.concern()
-- db.adminCommand({getDefaultRWConcern: 1}); rs.conf(); db.getMongo() write / read concern, read preference; serverStatus().opWriteConcernCounters / readConcernCounters; currentOp
   defaultWriteConcern: {w: 1} (implicit)
    defaultReadConcern: {level: local} (implicit)
majorityJournalDefault: true

── this connection (this shell) ──
  writeConcern: not set; the server default applies
   readConcern: not set; the server default applies
readPreference: primary

── write concerns used (since startup) ──
+--------+----------+-----+-------+------------------+
| op     | majority | w:0 | unset | unsetUsed        |
+--------+----------+-----+-------+------------------+
| insert |      120 |  80 |   307 | implicit w:1 307 |
| update |       40 |   0 |     0 |                  |
| delete |        0 |   0 |     1 | implicit w:1 1   |
+--------+----------+-----+-------+------------------+
3 rows in set

── read concerns used (since startup) ──
+-------------+-------+-----------+----------+----------+--------------+-------+--------------------+
| scope       | local | available | majority | snapshot | linearizable | unset | unsetUsed          |
+-------------+-------+-----------+----------+----------+--------------+-------+--------------------+
| outside txn |     9 |         0 |       81 |        0 |            0 |   165 | implicit local 165 |
| in txn      |     0 |           |        0 |        5 |              |     0 |                    |
+-------------+-------+-----------+----------+----------+--------------+-------+--------------------+
2 rows in set
Note: with 1 arbiter(s) the implicit default write concern is w: 1: acknowledged writes can be rolled back if the primary fails; set one explicitly with setDefaultRWConcern (with majority, writes cannot be acknowledged while a data-bearing member is down)
Note: 80 writes used w: 0: they wait for no acknowledgement, so the application never learns if they failed
```

- Write concern counts need 4.4+ and mongod started with `--setParameter reportOpWriteConcernCountersInServerStatus=true`; it cannot be changed at runtime, and without it that part prints one line.
- From 5.0, with no default write concern set the implicit default applies: `w: 1` when there are arbiters and the data-bearing voting members are no more than the voting majority (half the voting members rounded down, plus 1), as in PSA or PSSA; otherwise `w: majority`, as in PSSSA or a set without arbiters. What is shown is what the server returns (`getDefaultRWConcern`), not worked out here. With `w: 1`, acknowledged writes can be rolled back if the primary fails; a note says so.
- The legacy mongo shell ignores read and write concern options in the connection string; set them with `db.getMongo().setWriteConcern()` and the like.
- A note is printed at the end when the implicit default write concern is `w: 1` (arbiters), there were `w: 0` writes, or `writeConcernMajorityJournalDefault` is false.

## mt.flow(): flow control

When secondaries cannot keep up, the primary throttles writes itself (flow control, 4.2+) so the majority commit point does not fall further and further behind. When writes suddenly slow down while the primary's own CPU and disk are not busy, check whether this is throttling them. Like flow control in MySQL Group Replication.

```js
mt.flow()                // samples twice 1 second apart, wait time per second
mt.flow({interval: 0})   // one read, totals since startup only
```

| Field | Meaning |
|---|---|
| `state` | this node's state; flow control only acts on the primary |
| `enabled` / `isLagged` | whether it is on, and whether it is throttling now (at the second sample) |
| `targetLag` / `threshold` | the target lag (`flowControlTargetLagSeconds`, 10 seconds by default), and the lag at which throttling starts (times `flowControlThresholdLagPercentage`, half by default) |
| `majorityLag` | how far the majority commit point is behind the primary |
| `rateLimit` | write tickets handed out per second while throttling; hidden otherwise |
| `waitMs/s` / `waitTotal` | between the two samples, milliseconds per second writes spent waiting for tickets (summed over writes, so it can exceed 1000; not the wait of each write); total time waited since startup |
| `laggedCount` / `laggedTime` | times throttling started since startup; how long the periods that ended lasted in total |
| `waitingOps` | operations waiting for a ticket now |
| members table | how many seconds each member is behind the primary (`lagSecs`), and whether it votes: voting members decide the majority commit point |
| operations held up | operations waiting or that waited for tickets: `waits` times waited, `waitMs` time waited in total; hidden when there are none |

Below is a two-member replica set on MongoDB 7.0: `db2` is `fsyncLock`'ed and stops applying the oplog while two programs keep writing on `db1`. Once the majority commit point is more than 5 seconds behind, throttling starts, and the two writes together wait almost 2 seconds per second:

```
> mt.flow()
-- db.serverStatus().flowControl; getParameter flowControl*; rs.status(); currentOp → waitingForFlowControl, flowControlStats; sampled twice 1 s apart, /s values are per second
      state: PRIMARY
    enabled: true
   isLagged: true
  targetLag: 10s
  threshold: 5s
majorityLag: 40.1s
  rateLimit: 117/s
   waitMs/s: 1937
  waitTotal: 56s
laggedCount: 1
 laggedTime: 0s
 waitingOps: 2

── how far each member is behind the primary ──
+-----------+-----------+-------+---------+------+
| name      | state     | votes | lagSecs | self |
+-----------+-----------+-------+---------+------+
| db1:27017 | PRIMARY   |     1 |       0 | *    |
| db2:27017 | SECONDARY |     1 |      40 |      |
+-----------+-----------+-------+---------+------+
2 rows in set

── operations held up by flow control ──
+-------+------+--------+-------------+-----------------+---------+-------+--------+
| opid  | secs | op     | ns          | client          | waiting | waits | waitMs |
+-------+------+--------+-------------+-----------------+---------+-------+--------+
| 93426 |    0 | update | shop.stock  | 127.0.0.1:48040 | true    |     1 |      0 |
| 93427 |    0 | insert | shop.orders | 127.0.0.1:48008 | true    |     1 |      0 |
+-------+------+--------+-------------+-----------------+---------+-------+--------+
2 rows in set
Note: throttling now: the majority commit point is 40.1s behind, more than 5s; the primary hands out only 117 write tickets per second. Voting members behind: db2:27017 (40s). During the sample, writes waited 1937 ms per second for tickets (summed over writes)
```

- The server keeps no count of waits overall; the number of waits is per operation (`flowControlStats` in `currentOp`). Slow query log lines and the profiler also have `flowControl` figures per operation.
- Common causes: a voting secondary on a slow machine (disk, CPU), a slow network, a long operation or `fsyncLock` on a secondary.
- `isLagged` is the state at the second sample and `waitMs/s` covers the time between the samples, so read them separately: while throttling, writes are not necessarily waiting (there may be no writes), and when not throttling some may just have waited (throttling ended mid-sample).
- A note is printed at the end when this is not the primary, flow control is off, it is throttling now (listing voting members more than `threshold` behind, and whether writes waited for tickets while sampling), writes waited for tickets while sampling but throttling had ended by the second sample, or it has throttled since startup.
- Replica sets only; on a standalone or a mongos it prints one line.

## mt.initialSync(): initial sync progress

A new member, or one whose data was wiped, first copies all the data (initial sync), staying in STARTUP2 meanwhile. When STARTUP2 goes on for a long time or the disk keeps growing, this shows how far it has got. Like the progress of MySQL's CLONE plugin (`performance_schema.clone_status`).

```js
mt.initialSync()                 // run on the member that is syncing
mt.initialSync({interval: 10})   // sample 10 s more: disk, buffer, copy and apply rates, how long the disk lasts, any progress
mt.initialSync({all: true})      // every collection, not only the ones being copied
```

Connect to the member that is syncing (`mongosh "mongodb://host:port/?directConnection=true"`). On other members it only lists who is in initial sync.

| Field | Meaning |
|---|---|
| `phase` | the step it is at: preparing, copying data (the collections being copied), applying the oplog from while it copied, this attempt done and finishing up, finished, or the sync source cannot be reached |
| `syncSource` | the member it copies from |
| `copied` / `remaining` | data copied / total, and the estimated time left (4.2+) |
| `databases` / `collections` | databases and collections copied / total |
| `oplogStart` / `oplogEnd` / `appliedOps` | the oplog range to catch up on, and how many entries were applied |
| `oplogBuffer` | oplog entries in `local.temp_oplog_buffer` not applied yet: writes on the sync source during the copy are kept here; the size is logical, with the size on disk in parentheses |
| `disk` | when this member is doing initial sync: used / total of the file system `local` is on (`fsUsedSize` / `fsTotalSize` from `dbStats`; in STARTUP2 only `local` can run `dbStats`) |
| `diskGrowth/s` / `bufferGrowth/s` / `copied/s` / `appliedOps/s` | with `interval`: how fast the file system and the oplog buffer grow, how much is copied per second (bytes from 4.4, documents before: `copiedDocs/s`), oplog entries applied per second |
| `diskRunway` / `progress` | how long the disk lasts at this rate (an estimate); `progress` is `progressing`, `NO_PROGRESS_OBSERVED` (nothing seen in this window) or `PHASE_CHANGED` (the phase changed, not judged) |
| `failedAttempts` | attempts of this initial sync that failed / the most allowed |
| `unreachable` | time the sync source could not be reached (4.4+) |
| `sinceStartup` | initial syncs completed, attempts failed and initial syncs failed since this node started |
| databases / collections being copied | status, collections, documents, data size (4.2+), percent, seconds taken |
| attempts so far | each attempt's seconds, result (why it failed) and sync source |

Below, on MongoDB 7.0, a new member `db4` is in initial sync, part way through `shop.c2` (held at this step with a failpoint), with `interval: 10`. Writes keep coming in on the primary and pile up in the oplog buffer (about 150 KB a second); nothing was copied in these 10 seconds, so it is `NO_PROGRESS_OBSERVED`:

```
> mt.initialSync({interval: 10})
-- db.adminCommand({replSetGetStatus: 1, initialSync: 1}).initialSyncStatus; serverStatus().metrics.repl.initialSync; local.temp_oplog_buffer; local dbStats; sampled twice 10 s apart, /s values are per second
         state: STARTUP2
         phase: copying data: shop.c2
    syncSource: db3:27017
        method: logical
       started: 2026-11-29 17:44:44.558
       elapsed: 34s
        copied: 24.4 MB / 86.5 MB (28.2%)
     remaining: ~1m 26s
     databases: 3 / 4
   collections: 13 / 17
    oplogStart: 2026-11-29 17:44:44
    appliedOps: 0
   oplogBuffer: 5946 ops, 4.9 MB (168.0 KB on disk)
failedAttempts: 0 / 10
  sinceStartup: completed 0, failedAttempts 0, failures 0
          disk: 35.0 GB / 81.2 GB used (43.1%), the file system local is on
  diskGrowth/s: -8.6 MB
bufferGrowth/s: 153.0 KB
      copied/s: 0 B
  appliedOps/s: 0
      progress: NO_PROGRESS_OBSERVED

── databases ──
+--------+---------+-------------+-------------------+------+
| db     | status  | collections | size              | secs |
+--------+---------+-------------+-------------------+------+
| admin  | done    | 2 / 2       |     229 B / 229 B |    0 |
| app    | done    | 1 / 1       |   8.4 MB / 8.4 MB |    0 |
| config | done    | 10 / 10     |     332 B / 332 B |    0 |
| shop   | copying | 0 / 4       | 16.0 MB / 19.5 MB |   34 |
+--------+---------+-------------+-------------------+------+
4 rows in set

── collections being copied ──
+---------+---------+---------------+-------------------+-------+---------+------+
| ns      | status  | docs          | size              | pct   | indexes | secs |
+---------+---------+---------------+-------------------+-------+---------+------+
| shop.c2 | copying | 16384 / 20000 | 16.0 MB / 19.5 MB | 81.9% |       1 |   34 |
+---------+---------+---------------+-------------------+-------+---------+------+
1 row in set
Note: NO_PROGRESS_OBSERVED: no progress seen in these 10 seconds (nothing copied while copying, or nothing applied while the buffer has entries). It covers only this window and does not mean it is stuck; sample longer and check the load on the sync source and on this machine
Note: diskGrowth is the whole file system, so other writes on it (logs, other processes) count too
```

- STARTUP2 that never ends: look at `phase` and the collections being copied first; a rising `failedAttempts` means it keeps failing and starting over, with the reasons under attempts so far.
- A disk that keeps growing: besides the data being copied, writes on the sync source during the copy are kept in `local.temp_oplog_buffer` and applied only after the copy; with many writes and a slow copy it keeps growing, and a note is printed above 1 GB.
- Will the disk last until the sync finishes: use `interval: 10`. A note when at this rate it fills within an hour (a tool threshold, every version), and when it fills before the server's estimate for the sync to finish (4.4+); both are estimates. 90% used or more is noted separately. `disk` is the file system `local` is on; `directoryPerDB`, `directoryForIndexes` and similar settings can put data elsewhere (noted when set); `diskGrowth` includes other writes on the same file system.
- `NO_PROGRESS_OBSERVED` covers only the window watched: nothing copied while copying, or nothing applied while the buffer has entries; it does not mean stuck. When the phase changed while sampling it shows `PHASE_CHANGED` and is not judged; when the sync retried, stopped or the file system size changed, those rates are dropped.
- On 3.6 `initialSyncStatus` stays after the sync finishes and shows as finished; from 4.2 it is gone once done, leaving only the `sinceStartup` counts.
- A note is printed at the end when attempts have failed (with the latest reason), the sync source cannot be reached now, the oplog buffer is over 1 GB, or other members are in initial sync.

## mt.oplog(): oplog window

Like `SHOW BINARY LOGS`; it answers the same question as `rs.printReplicationInfo()`: how much time the oplog covers. Then it lists the state and parameters that affect oplog truncation. Only works on a replica set member.

| Field | Meaning |
|---|---|
| `maxLogical` | Oplog size limit (in logical size, i.e. `--oplogSize`) |
| `usedLogical` | How much is used (logical size) |
| `disk` | Disk space the oplog takes (compressed) |
| `firstEvent` / `lastEvent` | Times of the oldest and newest entries |
| `fill` | How much of the limit is used |
| `window` | The difference. Once the oplog is full, this is how much time it covers: when a secondary's last synced position is no longer in its sync source's oplog (down or behind for longer than this), it needs a full resync. Before it is full, the window only runs from the oldest entry to now and keeps growing |
| `estWindow` | When the oplog is not full and has run at least an hour, how much a full oplog would cover at the average write rate so far; it breaks when the write rate changes, so take it as a guide only |
| `now` | Current time |

```
> mt.oplog()
-- rs.printReplicationInfo(); rs.status(); db.serverStatus(); getCmdLineOpts; getParameter: '*'; local dbStats
 maxLogical: 50.0 MB
usedLogical: 1.3 KB
       fill: 0.0%
       disk: 32.0 KB
 firstEvent: 2026-12-05 09:35:44
  lastEvent: 2026-12-05 09:35:56
     window: 12s (0.00 h)
        now: 2026-12-05 09:36:04.695
the oplog is not full yet (0.0% used): the window runs from the oldest entry to now and keeps growing; under an hour is too short to estimate how much a full oplog would cover

── oplog truncation ──
        commitPoint: 2026-12-05 09:35:56 (0s behind the newest entry)
   stableCheckpoint: 2026-12-05 09:35:56 (0s behind the newest entry)
majorityReadConcern: on
        truncations: 0 times, 0 ms in all (since startup, up 28s)
                 fs: 46.8 GB / 84.6 GB used (55.3%); the oplog takes 32.0 KB on disk (0.0%)
startup.oplogSizeMB: 50
```

The example is a freshly created replica set (`--oplogSize 50`), so the window is only seconds long, and the item in `mt.check()` is INFO rather than CRIT. Once a production oplog is full, the window is usually dozens of hours or more.

### Oplog truncation

Once full, the oplog should lose its oldest entries and `fill` should stay around 100%. When it keeps growing past the limit and the window keeps getting longer, something is holding back truncation. This section is always listed; each item is read on its own, and one that cannot be read (no privilege, the command failed) says why on its line:

| Field | Meaning |
|---|---|
| `commitPoint` | The majority commit point (`optimes.lastCommittedOpTime` in `rs.status()`) and how far it is behind the newest entry |
| `stableCheckpoint` | The stable checkpoint (`lastStableCheckpointTimestamp` on 4.0, `lastStableRecoveryTimestamp` from 4.2; not on 3.6) and how far it is behind the newest entry |
| `majorityReadConcern` | Whether majority read concern is on (`serverStatus().storageEngine.supportsCommittedReads`) |
| `minRetentionHours` | From 4.4, only when `oplogMinRetentionHours` is set: the current value, including one set with `replSetResizeOplog` |
| `truncations` | How many times the oplog was truncated since startup and how long it took (`serverStatus().oplogTruncation`). Every official 3.6 to 8.0 build has it; says so when it is missing |
| `fs` | Used / total of the file system that holds `local` (`dbStats` on `local`), and how much of it the oplog takes |
| `startup.oplogSizeMB` | The size set at startup (`getCmdLineOpts`); when not set, how the default is worked out; when it differs from the current limit, that it was changed with `replSetResizeOplog` |
| `params.*` | Official truncation parameters changed from their defaults (`minOplogTruncationPoints` and others, 4.2+) |
| `otherParams.*` | Parameters with oplog in the name that are not in the official 3.6 to 8.0 list, as they are. Most likely added by a custom build, and they may change how the oplog is capped; there are none on official builds |

With `fill` over 110%, a note says what holds back truncation, in this order:

1. **The commit point**: more than half the window (and at least 10 seconds) behind the newest entry. From 4.0 the oplog keeps every entry after the commit point, so when it is held, what is left is roughly the entries after that point. The usual cause is too few voting, data-bearing members for a majority, such as a PSA set with its secondary down; see `majorityLagSecs` in `mt.repl()` and `mt.rsconf()`.
2. **The stable checkpoint**: the same. With a recent commit point and an old checkpoint, look for checkpoint errors in the mongod log.
3. **The minimum retention** (4.4+): `oplogMinRetentionHours` is set and the window is within it.
4. **None of these**: it says the reasons on official builds do not apply. With `otherParams` not empty, these parameters may change how the oplog is capped and `fill`, measured against `maxSize`, may not be the real limit; with no `oplogTruncation` in `serverStatus`, truncation may have been changed; with neither, truncation only runs once another truncation point (1/100 to 1/10 of the limit) is written, so after a burst of writes and nothing since the oplog stays over for a while, and if it stays that way, look at the mongod log.

WiredTiger truncates a whole truncation point at a time, so a little over the limit is normal, hence 110%. When the oplog is not over its limit but, from 4.0, the commit point or the stable checkpoint is an hour or more behind, a note says the oplog will grow past its limit. 3.6 does not wait for the commit point when truncating, so neither check is made there.

With the commit point stuck (a three-member PSA set, the secondary stopped, then 95 MB written, 4.0):

```
> mt.oplog()
-- rs.printReplicationInfo(); rs.status(); db.serverStatus(); getCmdLineOpts; getParameter: '*'; local dbStats
 maxLogical: 50.0 MB
usedLogical: 95.0 MB
       fill: 190.0%
       disk: 5.6 MB
 firstEvent: 2026-12-05 09:35:44
  lastEvent: 2026-12-05 09:36:35
     window: 51s (0.01 h)
        now: 2026-12-05 09:36:39.324

── oplog truncation ──
        commitPoint: 2026-12-05 09:35:56 (39s behind the newest entry)
   stableCheckpoint: 2026-12-05 09:35:56 (39s behind the newest entry)
majorityReadConcern: on
        truncations: 0 times, 0 ms in all (since startup, up 1m 3s)
                 fs: 46.5 GB / 84.6 GB used (54.9%); the oplog takes 5.6 MB on disk (0.0%)
startup.oplogSizeMB: 50
Note: the oplog is 1.9 times its configured limit; the commit point is 39s behind the newest entry: from 4.0 the oplog keeps every entry after the commit point; see majorityLagSecs in mt.repl(), and mt.rsconf() for whether enough voting, data-bearing members are up for a majority
```

## mt.shards(): sharded cluster

Like `sh.status()`, as two tables: the shards, and the chunk distribution of each sharded collection. Needs a mongos.

```js
mt.shards()          // balancer, shards, every sharded collection
mt.shards('shop')    // one database's sharded collections; a db object works too
```

With a database it reads only the chunks of that database's collections (using the `config.chunks` indexes), and the shard table counts only those. Without one it reads every chunk, so pass a database on clusters with many chunks.

| Field | Meaning |
|---|---|
| header | `balancer` (mode: `full` on, `off` off), `inRound` (whether a balancing round is running right now), `activeWindow` (only if set), `chunkSizeMB` (only if set), number of shards and sharded collections |
| `skew.size` / `docs` / `chunks` | max/min and max/avg across shards of data size, documents (6.0.3+) and chunks, with the number of shards counted in parentheses (draining shards excluded); `UNKNOWN` when it cannot be told, `—` when all are 0 |
| shards: `shard` / `host` | shard name, replica set address |
| `draining` | `true`: being drained after removeShard |
| `zones` | zones the shard belongs to |
| `chunks` / `size` | chunks on the shard; data size (6.0.3+, from `$shardedDataDistribution`) |
| `primaryFor` | databases whose primary shard it is (unsharded collections live there) |
| sharded collections: `ns` / `key` / `unique` / `noBalance` | collection, shard key, whether it is unique, whether automatic balancing is off (`sh.disableBalancing`) |
| `chunks` / `distribution` | total chunks; chunks per shard (with data size in parentheses on 6.0.3+) |
| `sizeSkew` / `chunkSkew` | max/avg of this collection across shards: by data size on 6.0.3+, by chunks before |
| `jumbo` / `orphans` | jumbo chunks; orphaned documents (6.0.3+, left behind by migrations and not yet deleted) |

Below is a MongoDB 7.0 cluster of 3 shards: the balancer is off, `sh3` is draining, `shop.orders` has just moved two chunks to `sh2`, leaving 2000 orphaned documents on `sh1` waiting to be cleaned up, and `shop.events` has automatic balancing turned off:

```
> mt.shards()
-- listShards, balancerStatus, config.settings / databases / collections / chunks, $shardedDataDistribution
          balancer: off
           inRound: false
            shards: 3
shardedCollections: 2
         skew.size: max/min 1, max/avg 1 (2 / 3 shards)
         skew.docs: max/min 1, max/avg 1 (2 / 3 shards)
       skew.chunks: max/min 1.5, max/avg 1.2 (2 / 3 shards)

── shards ──
+-------+------------------+----------+-------+--------+----------+------------+
| shard | host             | draining | zones | chunks | size     | primaryFor |
+-------+------------------+----------+-------+--------+----------+------------+
| sh1   | sh1/db-sh1:27017 |          |       |      4 | 134.8 KB | shop       |
| sh2   | sh2/db-sh2:27017 |          | EU    |      6 | 134.8 KB | crm        |
| sh3   | sh3/db-sh3:27017 | true     |       |      0 | 0 B      |            |
+-------+------------------+----------+-------+--------+----------+------------+
3 rows in set

── sharded collections ──
+-------------+-----------------+-----------+--------+------------------------------------+----------+---------+
| ns          | key             | noBalance | chunks | distribution                       | sizeSkew | orphans |
+-------------+-----------------+-----------+--------+------------------------------------+----------+---------+
| shop.orders | {customerId: 1} |           |      4 | sh1 2 (134.8 KB), sh2 2 (134.8 KB) |        1 | 2000    |
| shop.events | {_id: hashed}   | true      |      6 | sh1 2 (29 B), sh2 4 (58 B)         |     1.33 |         |
+-------------+-----------------+-----------+--------+------------------------------------+----------+---------+
2 rows in set
Note: the balancer is off: chunks are not migrated, so data can drift out of balance; turn it on with sh.startBalancer()
Note: sh3 draining (after removeShard): the shard cannot be removed until its chunks move off; nothing moves while the balancer is off
Note: skew counts only shards that are not draining (2 / 3): a draining shard is moving its data off and would pull the minimum down
Note: skew is how data is spread: sharded collections only, orphaned documents excluded, zone placement not considered; size is the uncompressed logical data size (ownedSizeBytes), not disk usage. It says nothing about read or write load skew and does not mean the balancer is broken; nothing here is judged abnormal. sizeSkew / chunkSkew in the collections table is max/avg for that collection. From 6.0.3 the balancer balances by data size, so uneven chunk counts are normal
```

- A note is printed at the end when the balancer is off, when a shard is draining, or when there are jumbo chunks.
- Since 6.0.3 the balancer balances data size per shard rather than chunk counts, so uneven chunk counts are not necessarily a problem; look at `size` and `skew.size`.
- `skew` only describes how data is spread: sharded collections only, orphaned documents excluded, and `size` is the uncompressed logical data size (`ownedSizeBytes`), not disk usage. Zone placement is not considered, it says nothing about read or write load skew or a broken balancer, and nothing is judged abnormal. A shard missing from the `$shardedDataDistribution` result counts as 0 when `config.chunks` also has no chunk of that collection on it; anything else that cannot be told is `UNKNOWN`.
- Chunks are matched to collections by uuid since 5.0 and by ns before; both are handled.
- Needs a mongos; on a mongod it prints a one-line explanation.

## mt.balancer(): balancer and chunk migrations

`sh.status()` only says how many migrations succeeded and failed in the last 24 hours; `mt.balancer()` lists each one: which collection, from which shard to which, which range, how many documents were copied, how long it took and whether it succeeded. Needs a mongos.

```js
mt.balancer()                      // migrations in the last 24 hours, newest first, up to 20
mt.balancer('shop.orders')         // one collection; a database name gives all its collections
mt.balancer({hours: 168, n: 0})    // every migration in the last 7 days
```

`config.changelog` and `config.actionlog` have only the `_id` index, so querying them by time scans the whole collection. They are read newest first in insertion order, and the read stops at the first entry before the period and closes the cursor (with a 60-second margin, as each process writes `time` with its own clock), so the server scans only one extra batch. At most 20,000 records are read; when there are more, the oldest are left out and a note says so.

| Field | Meaning |
|---|---|
| header | `balancer` (mode: `full` on, `off` off), `inRound` (whether a balancing round is running right now), `activeWindow` (only if set), `rounds` (balancer rounds in the period and chunks moved; only when `config.actionlog` has entries), `migrations` (count, how many succeeded and failed), `migrationRecords` (records in `config.migrations`), `noBalance` (collections with automatic balancing off) |
| collections excluded from balancing | collections with `noBalance: true` in `config.collections` and their shard keys (shown only if any) |
| migrating now | migrations in progress, from `config.migrations` (shown only if any) |
| `time` | when the migration ended |
| `from` / `to` | source and destination shard |
| `range` | chunk range (just the values when the shard key has one field) |
| `docs` / `size` | documents and bytes copied; not for failed migrations |
| `ms` | milliseconds from start to end |
| `result` | `success`; `aborted` (did not succeed); followed by the error message if there is one |

On MongoDB 7.0, after two chunks of `shop.orders` moved to `sh2` and a manual move to the draining `sh3` was aborted; `shop.events` has automatic balancing turned off:

```
> mt.balancer()
-- balancerStatus; config.settings / migrations / collections {noBalance: true}; config.actionlog / changelog (newest first)
        balancer: off
         inRound: false
      migrations: 3 (success 2, failed 1)
migrationRecords: 0
       noBalance: 1

── collections excluded from balancing (noBalance) ──
+-------------+---------------+
| ns          | key           |
+-------------+---------------+
| shop.events | {_id: hashed} |
+-------------+---------------+
1 row in set

── migrations in the last 24 hours ──
+-------------------------+-------------+------+-----+--------------+------+---------+-----+---------+
| time                    | ns          | from | to  | range        | docs | size    | ms  | result  |
+-------------------------+-------------+------+-----+--------------+------+---------+-----+---------+
| 2026-11-30 01:55:32.152 | shop.orders | sh1  | sh3 | 100 → 200    |      |         | 227 | aborted |
| 2026-11-30 01:55:18.909 | shop.orders | sh1  | sh2 | 300 → MaxKey | 1000 | 68.2 KB | 200 | success |
| 2026-11-30 01:55:18.694 | shop.orders | sh1  | sh2 | 200 → 300    | 1000 | 68.2 KB | 312 | success |
+-------------------------+-------------+------+-----+--------------+------+---------+-----+---------+
3 rows in set
Note: the balancer is off: chunks are not migrated, so data can drift out of balance; turn it on with sh.startBalancer()
Note: the balancer does not move chunks of noBalance collections (sh.disableBalancing); manual moveChunk and other migrations still work. If data is uneven, check whether this was intended; sh.enableBalancing() turns it back on
Note: migrations that did not succeed: 1; the reason is in the log of the source (from) shard primary; search for moveChunk
```

- Reads `config.changelog` (`moveChunk.start` / `commit` / `from` / `error`), `config.actionlog` and `config.migrations`, and runs `balancerStatus`.
- Manual `moveChunk` / `moveRange` are recorded too, not just the balancer's migrations.
- `config.changelog` is a 200 MB capped collection, so with many migrations older entries get overwritten.
- A note is printed at the end when the balancer is off, when it is off but migration records remain, when collections have automatic balancing off, when migrations did not succeed (the reason is in the source shard primary's log), or when balancer rounds failed.
- `balancer`, `inRound` and `migrationRecords` are three separate facts: on does not mean a round is running, and a round does not mean a migration is under way. `noBalance` only stops the balancer from moving that collection's chunks; manual `moveChunk` and other migrations still work.
