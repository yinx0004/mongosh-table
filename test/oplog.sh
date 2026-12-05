#!/usr/bin/env bash
# Run test/oplog.js in Docker: the truncation section of mt.oplog() against a
# real replica set whose oplog really grows past its limit. Three members with
# a 50 MB oplog: m1 primary, m2 secondary, m3 arbiter. Phases:
#   healthy    80 MB written: the oplog is truncated and stays near its limit,
#              with no note
#   stuck      m2 stopped, so the commit point stops: 80 MB more is over the
#              limit, held by the commit point (4.0+). 3.6 truncates anyway
#   retention  (4.4+) m2 back and caught up, minRetentionHours 1 set on m1 with
#              replSetResizeOplog, 80 MB more: over the limit, held by
#              oplogMinRetentionHours, with the commit point recent
# Checkpoints every 5 seconds (--syncdelay 5): from 4.0 truncation waits for
# the stable checkpoint, every 60 seconds by default. Truncation also only runs
# when a new truncation point is written, so each phase writes 1 MB at a time
# after the 80 MB. The script writes and stops members; mt.oplog() only reads.
#
#   test/oplog.sh <mongodb image> [client image]
#   test/oplog.sh mongo:8.0
#   test/oplog.sh mongo:4.4 mongo:6.0.4          # mongosh 1.8.0
#   MONGO_SHELL=mongo test/oplog.sh mongo:4.0    # legacy shell
set -euo pipefail

server=${1:?usage: test/oplog.sh <mongodb image> [client image]}
client=${2:-$server}
root=$(cd "$(dirname "$0")/.." && pwd)
name=mtopl-$$
net=$name-net
members="m1 m2 m3"

shell=${MONGO_SHELL:-$(docker run --rm --entrypoint sh "$client" -c 'command -v mongosh >/dev/null && echo mongosh || echo mongo')}

cleanup() {
  for m in $members; do docker rm -f -v "$name-$m" >/dev/null 2>&1 || true; done
  docker network rm "$net" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create "$net" >/dev/null
for m in $members; do docker run -d --name "$name-$m" --network "$net" "$server" mongod --replSet rs --bind_ip_all --oplogSize 50 --syncdelay 5 >/dev/null; done

srvshell=$(docker exec "$name-m1" sh -c 'command -v mongosh >/dev/null && echo mongosh || echo mongo')
srv() { local m=$1; shift; docker exec "$name-$m" "$srvshell" --quiet "$@"; }
wait_true() {
  local m=$1 cond=$2 secs=${3:-90}
  for _ in $(seq 1 "$secs"); do
    [ "$(srv "$m" --eval "print($cond)" 2>/dev/null | tail -n 1)" = true ] && return 0
    sleep 1
  done
  echo "timed out waiting on $m for: $cond" >&2
  return 1
}
for m in $members; do wait_true "$m" 'db.adminCommand({ping: 1}).ok === 1'; done
h() { echo "$name-$1:27017"; }
srv m1 --eval "print(rs.initiate({_id: 'rs', members: [{_id: 1, host: '$(h m1)', priority: 2}, {_id: 2, host: '$(h m2)'}, {_id: 3, host: '$(h m3)', arbiterOnly: true}]}).ok)" >/dev/null
healthy='db.isMaster().ismaster && rs.status().members.every(function (m) { return m.state === 1 || m.state === 2 || m.state === 7; })'
wait_true m1 "$healthy"

msh() {
  local uri="mongodb://$name-m1:27017/test"
  [ "$shell" = mongosh ] && uri="$uri?directConnection=true"
  docker run --rm -i --network "$net" -v "$root":/w -w /w --entrypoint "$shell" "$client" --quiet "$uri" "$@"
}
# 80 x 1 MB documents, w: 1
write80() { srv m1 --eval "var d = db.getSiblingDB('mtoplog'), s = new Array(1024 * 1024).join('x'); for (var i = 0; i < 80; i++) d.c.insertOne({s: s}, {writeConcern: {w: 1}}); print('ok')" >/dev/null; }
# 1 MB at a time until the oplog is back under 110% of its limit (truncation
# only runs when a new truncation point is written), or n times (default 40)
more() { srv m1 --eval "var d = db.getSiblingDB('mtoplog'), s = new Array(1024 * 1024).join('x'), l = db.getSiblingDB('local').oplog.rs;
  for (var i = 0; i < ${1:-40}; i++) { d.c.insertOne({s: s}, {writeConcern: {w: 1}}); sleep(500); var st = l.stats(); if (${2:-true} && st.size / st.maxSize <= 1.1) break; }
  var st = l.stats(); print(st.size / st.maxSize <= 1.1)" | tail -n 1; }
v44=$(srv m1 --eval "var v = db.version().split('.').map(Number); print(v[0] > 4 || (v[0] === 4 && v[1] >= 4))" | tail -n 1)

write80
[ "$(more 40)" = true ] || { echo 'the oplog was not truncated back under 110%' >&2; exit 1; }
msh --eval "var MT_PHASE = 'healthy'" test/oplog.js

docker stop -t 1 "$name-m2" >/dev/null
wait_true m1 "rs.status().members.filter(function (m) { return m._id === 2; })[0].health === 0"
write80
more 15 false >/dev/null
msh --eval "var MT_PHASE = 'stuck'" test/oplog.js

if [ "$v44" = true ]; then
  docker start "$name-m2" >/dev/null
  wait_true m1 "$healthy && (function () { var o = rs.status().optimes; return JSON.stringify(o.lastCommittedOpTime.ts) === JSON.stringify(o.appliedOpTime.ts); })()" 120
  srv m1 --eval "printjson(db.adminCommand({replSetResizeOplog: 1, minRetentionHours: 1}).ok)" >/dev/null
  write80
  more 15 false >/dev/null
  msh --eval "var MT_PHASE = 'retention'" test/oplog.js
fi
