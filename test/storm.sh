#!/usr/bin/env bash
# Connection storm: how much the $currentOp-based commands pull from the server.
# Not run in CI (it opens a thousand connections); run it when changing curOps().
#
#   test/storm.sh <mongodb image> [connections] [mongotab.js]
#   test/storm.sh mongo:4.0
#   test/storm.sh mongo:8.0.4 1000
#   git show main:mongotab.js > /tmp/mt-main.js && test/storm.sh mongo:4.0 1000 /tmp/mt-main.js   # compare with main
#
# One single-node replica set with N idle connections (from the shell in the
# container) and one idle transaction that holds a write lock. For each command
# it prints the bytes the server sent back (serverStatus network.bytesOut, minus
# the serverStatus calls themselves), the time, and whether the result was cut
# short. The idle transaction must still show up in mt.txns() and mt.check().
set -euo pipefail

server=${1:?usage: test/storm.sh <mongodb image> [connections] [mongotab.js]}
n=${2:-1000}
mt=${3:-mongotab.js}
root=$(cd "$(dirname "$0")/.." && pwd)
name=${MT_NAME:-mtstorm-$$}
case "$mt" in /*) mtdir=$(dirname "$mt"); mtfile=$(basename "$mt");; *) mtdir=$root/$(dirname "$mt"); mtfile=$(basename "$mt");; esac

shell=${MONGO_SHELL:-$(docker run --rm --entrypoint sh "$server" -c 'command -v mongosh >/dev/null && echo mongosh || echo mongo')}

cleanup() { docker rm -f -v "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "$name" -v "$root/test":/t:ro -v "$mtdir":/m:ro "$server" mongod --replSet rs0 --bind_ip_all >/dev/null
ok=0
for i in $(seq 1 90); do
  st=$(docker exec "$name" "$shell" --quiet --eval 'try { print(db.adminCommand({replSetGetStatus: 1}).myState) } catch (e) { print("x") }' 2>/dev/null | tail -1 || true)
  if [ "$st" = "1" ]; then ok=1; break; fi
  docker exec "$name" "$shell" --quiet --eval 'try { rs.initiate() } catch (e) {}' >/dev/null 2>&1 || true
  sleep 1
done
[ "$ok" = 1 ] || { echo "replica set did not become primary"; exit 1; }
sleep 2
docker exec "$name" "$shell" --quiet --eval "var NCONN = $n, MTFILE = '/m/$mtfile'; load('/t/storm.js')"
