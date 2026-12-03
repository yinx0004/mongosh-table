#!/usr/bin/env bash
# Checks the timeout boundaries in docs/{zh,en}/commands.md on one server image
# (single-node replica set), with bounds.js run from a client image:
#   bash test/bench/bounds.sh mongo:4.0 mongo:6.0.4
# Containers and the network are mtel-tb-*; removed at the end. Not in CI.
set -u
IMG=${1:?server image}; CLIENT=${2:-$1}
NET=mtel-tb-net; SRV=mtel-tb-srv
DIR=$(cd "$(dirname "$0")" && pwd)
rmc() { for c in "$@"; do docker stop -t 1 "$c" >/dev/null 2>&1; docker container rm -v "$c" >/dev/null 2>&1; done; }
SH=$(docker run --rm --entrypoint sh "$CLIENT" -c 'command -v mongosh >/dev/null && echo mongosh || echo mongo')
msh() { docker run --rm --network $NET -v "$DIR":/b:ro --entrypoint "$SH" "$CLIENT" --quiet "mongodb://$SRV:27017/admin?directConnection=true" "$@"; }
rmc $SRV
docker network create $NET >/dev/null 2>&1
docker run -d --name $SRV --network $NET "$IMG" --replSet rs0 --bind_ip_all >/dev/null || exit 1
for i in $(seq 60); do msh --eval 'db.adminCommand({ping: 1}).ok' 2>/dev/null | grep -qx 1 && break; sleep 1; done
msh --eval 'rs.initiate({_id: "rs0", members: [{_id: 0, host: "'$SRV':27017"}]}).ok' >/dev/null
for i in $(seq 60); do msh --eval 'db.isMaster().ismaster' 2>/dev/null | grep -qx true && break; sleep 1; done
msh --eval "var HOST='$SRV:27017';" /b/bounds.js
rmc $SRV
docker network rm $NET >/dev/null 2>&1
