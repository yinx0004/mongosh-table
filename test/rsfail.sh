#!/usr/bin/env bash
# Run test/rsfail.js in Docker: mt.rsconf() failure simulation against a real
# replica set, checking that what it calls UNAVAILABLE really is. Five members,
# as in the design: m1 primary (priority 2), m2 secondary, m3 arbiter, m4 hidden
# and delayed 5 seconds with a vote, m5 votes 0. Phases:
#   all    everyone up: the header, the failures: 1 table, and a w: 'majority'
#          write that waits for the delayed member but gets through
#   m2     m2 stopped: majority writes UNAVAILABLE (acks 2 / 3), and a real
#          w: 'majority' write fails with WriteConcernFailed
#   m2m4   m4 stopped too: the election is UNAVAILABLE (2 can vote, need 3), and
#          the primary steps down, leaving no primary
#   m1     everyone back, then m1 stopped: the table said m2 can be elected,
#          and it is (a necessary condition only, so this is a sanity check)
# The script stops members; mt.rsconf() itself only reads.
#
#   test/rsfail.sh <mongodb image> [client image]
#   test/rsfail.sh mongo:8.0
#   test/rsfail.sh mongo:4.4 mongo:6.0.4          # mongosh 1.8.0
#   MONGO_SHELL=mongo test/rsfail.sh mongo:3.6    # legacy shell
set -euo pipefail

server=${1:?usage: test/rsfail.sh <mongodb image> [client image]}
client=${2:-$server}
root=$(cd "$(dirname "$0")/.." && pwd)
name=mtrsf-$$
net=$name-net
members="m1 m2 m3 m4 m5"

shell=${MONGO_SHELL:-$(docker run --rm --entrypoint sh "$client" -c 'command -v mongosh >/dev/null && echo mongosh || echo mongo')}

cleanup() {
  for m in $members; do docker rm -f -v "$name-$m" >/dev/null 2>&1 || true; done
  docker network rm "$net" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create "$net" >/dev/null
for m in $members; do docker run -d --name "$name-$m" --network "$net" "$server" mongod --replSet rs --bind_ip_all >/dev/null; done

srvshell=$(docker exec "$name-m1" sh -c 'command -v mongosh >/dev/null && echo mongosh || echo mongo')
srv() { local m=$1; shift; docker exec "$name-$m" "$srvshell" --quiet "$@"; }
wait_true() {
  local m=$1 cond=$2
  for _ in $(seq 1 90); do
    [ "$(srv "$m" --eval "print($cond)" 2>/dev/null | tail -n 1)" = true ] && return 0
    sleep 1
  done
  echo "timed out waiting on $m for: $cond" >&2
  return 1
}
for m in $members; do wait_true "$m" 'db.adminCommand({ping: 1}).ok === 1'; done
h() { echo "$name-$1:27017"; }
# the delay field is secondaryDelaySecs from 5.0, slaveDelay before
srv m1 --eval "
  var dl = Number(db.version().split('.')[0]) >= 5 ? {secondaryDelaySecs: 5} : {slaveDelay: 5};
  print(rs.initiate({_id: 'rs', members: [{_id: 1, host: '$(h m1)', priority: 2}, {_id: 2, host: '$(h m2)'}, {_id: 3, host: '$(h m3)', arbiterOnly: true},
    Object.assign({_id: 4, host: '$(h m4)', priority: 0, hidden: true}, dl), {_id: 5, host: '$(h m5)', priority: 0, votes: 0}]}).ok)" >/dev/null
healthy='db.isMaster().ismaster && rs.status().members.every(function (m) { return m.state === 1 || m.state === 2 || m.state === 7; })'
wait_true m1 "$healthy"

msh() {
  local m=$1; shift
  local uri="mongodb://$name-$m:27017/test"
  [ "$shell" = mongosh ] && uri="$uri?directConnection=true"
  docker run --rm -i --network "$net" -v "$root":/w -w /w --entrypoint "$shell" "$client" --quiet "$uri" "$@"
}
vars="var MT_HOSTS = ['$(h m1)', '$(h m2)', '$(h m3)', '$(h m4)', '$(h m5)']"

msh m1 --eval "var MT_PHASE = 'all'; $vars" test/rsfail.js

docker stop -t 1 "$name-m2" >/dev/null
wait_true m1 "rs.status().members.filter(function (m) { return m._id === 2; })[0].health === 0"
msh m1 --eval "var MT_PHASE = 'm2'; $vars" test/rsfail.js

docker stop -t 1 "$name-m4" >/dev/null
wait_true m1 "rs.status().members.filter(function (m) { return m._id === 4; })[0].health === 0 && !db.isMaster().ismaster"
msh m1 --eval "var MT_PHASE = 'm2m4'; $vars" test/rsfail.js

docker start "$name-m2" "$name-m4" >/dev/null
wait_true m1 "$healthy"
msh m1 --eval "var MT_PHASE = 'm1'; $vars" test/rsfail.js
docker kill "$name-m1" >/dev/null
wait_true m2 'db.isMaster().ismaster'
msh m2 --eval "var MT_PHASE = 'm1-after'; $vars" test/rsfail.js
