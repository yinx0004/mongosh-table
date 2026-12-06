#!/usr/bin/env bash
# Run test/files.js in Docker: data file names in mt.idx() and mt.colls({file})
# checked against the files really on disk. Two members: m1 primary with the
# default layout, m2 secondary with --directoryperdb
# --wiredTigerDirectoryForIndexes (shop/collection/7-….wt). The same
# collection has other file names on each member, so each is checked on its
# own node, and a file of the other node is not found.
#
#   test/files.sh <mongodb image> [client image]
#   test/files.sh mongo:8.0
#   test/files.sh mongo:4.4 mongo:6.0.4          # mongosh 1.8.0
#   MONGO_SHELL=mongo test/files.sh mongo:4.0    # legacy shell
set -euo pipefail

server=${1:?usage: test/files.sh <mongodb image> [client image]}
client=${2:-$server}
root=$(cd "$(dirname "$0")/.." && pwd)
name=mtfile-$$
net=$name-net

shell=${MONGO_SHELL:-$(docker run --rm --entrypoint sh "$client" -c 'command -v mongosh >/dev/null && echo mongosh || echo mongo')}

cleanup() {
  docker rm -f -v "$name-m1" "$name-m2" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create "$net" >/dev/null
docker run -d --name "$name-m1" --network "$net" "$server" mongod --replSet rs --bind_ip_all >/dev/null
docker run -d --name "$name-m2" --network "$net" "$server" mongod --replSet rs --bind_ip_all --directoryperdb --wiredTigerDirectoryForIndexes >/dev/null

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
for m in m1 m2; do wait_true "$m" 'db.adminCommand({ping: 1}).ok === 1'; done
h() { echo "$name-$1:27017"; }
srv m1 --eval "print(rs.initiate({_id: 'rs', members: [{_id: 1, host: '$(h m1)', priority: 2}, {_id: 2, host: '$(h m2)'}]}).ok)" >/dev/null
wait_true m1 "db.isMaster().ismaster && rs.status().members.every(function (m) { return m.state === 1 || m.state === 2; })"
srv m1 --eval "var d = db.getSiblingDB('shop'); d.orders.insertOne({a: 1}, {writeConcern: {w: 2}}); d.orders.createIndex({a: 1}); d.users.insertOne({b: 1}, {writeConcern: {w: 2}}); print('ok')" >/dev/null
secok='if (typeof rs.secondaryOk === "function") rs.secondaryOk(); else rs.slaveOk();'
wait_true m2 "(function () { $secok return db.getSiblingDB('shop').orders.getIndexes().length === 2 && db.getSiblingDB('shop').users.count() === 1; })()"
# The .wt files under dbPath of each member, relative to it, one line each
files() { docker exec "$name-$1" sh -c 'cd /data/db && find . -name "*.wt" | sed "s|^\./||" | sort'; }

msh() {
  local m=$1; shift
  local uri="mongodb://$(h "$m")/test"
  [ "$shell" = mongosh ] && uri="$uri?directConnection=true"
  docker run --rm -i --network "$net" -v "$root":/w -w /w --entrypoint "$shell" "$client" --quiet "$uri" "$@"
}
js() { printf '%s' "$1" | sed "s/'/\\\\'/g" | tr '\n' ' '; }
f1=$(js "$(files m1)"); f2=$(js "$(files m2)")
msh m1 --eval "var MT_NODE = 'm1', MT_FILES = '$f1', MT_OTHER = '$f2'" test/files.js
msh m2 --eval "var MT_NODE = 'm2', MT_FILES = '$f2', MT_OTHER = '$f1'" test/files.js
