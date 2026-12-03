#!/usr/bin/env bash
# Benchmark of the oplog history scans on a large oplog (issue #140):
#   bash test/bench/oplog.sh mongo:4.0 "mongo:4.0 mongo:6.0.4" bench-out/oplog-4.0 [MB]
# Starts a single-node replica set with --oplogSize MB (default 3072) and a
# 1 GB WiredTiger cache, fills the oplog until it wraps (oplog-fill.js: 16 KB
# $set updates, the collection stays small), then for each client image:
#   mt.elections({history: true, hours: 0}) with the default maxTimeMS and
#   with maxTimeMS: 0, three times each, and with hours: 0.02 (1.2 min);
# then inserts BIG x BIGMB MB documents followed by 256 MB of updates and, for
#   each client image, runs mt.hot({history: true, seconds: S}) with S reaching
#   back to the first big insert, and the same range read without a projection
#   for comparison.
# Each run is a fresh shell (oplog-run.js) and prints one JSON line to
# OUT/runs.jsonl. Containers and the network are mtel-op-*; removed at the end.
set -u
IMG=${1:?server image}; CLIENTS=${2:-$1}; OUT=${3:-bench-out/oplog-${IMG//[:\/]/-}}; MB=${4:-3072}
BIG=${BIG:-60}; BIGMB=${BIGMB:-10}
NET=mtel-op-net; SRV=mtel-op-srv
DIR=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$DIR/../.." && pwd)
mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
rmc() { for c in "$@"; do docker stop -t 1 "$c" >/dev/null 2>&1; docker container rm -v "$c" >/dev/null 2>&1; done; }
shell_of() { docker run --rm --entrypoint sh "$1" -c 'command -v mongosh >/dev/null && echo mongosh || echo mongo'; }
SSH=$(shell_of "$IMG")
srv() { docker exec "$SRV" "$SSH" --quiet "$@"; }
run() {   # client image, then var=value pairs for oplog-run.js
  local c=$1; shift
  local sh; sh=$(shell_of "$c")
  local ev="" kv; for kv in "$@"; do ev="${ev}var ${kv};"; done
  docker run --rm --network $NET -v "$ROOT":/w:ro --entrypoint "$sh" "$c" --quiet "mongodb://$SRV:27017/admin?directConnection=true" \
    --eval "$ev" /w/test/bench/oplog-run.js 2>&1 | grep '^{' | sed "s|^{|{\"server\":\"$IMG\",\"client\":\"$c\",\"shell\":\"$sh\",|" | tee -a "$OUT/runs.jsonl"
}

rmc $SRV
docker network create $NET >/dev/null 2>&1
docker run -d --name $SRV --network $NET "$IMG" --replSet rs0 --bind_ip_all --oplogSize "$MB" --wiredTigerCacheSizeGB 1 >/dev/null || exit 1
for i in $(seq 60); do srv --eval 'db.adminCommand({ping: 1}).ok' 2>/dev/null | grep -qx 1 && break; sleep 1; done
srv --eval 'rs.initiate({_id: "rs0", members: [{_id: 0, host: "'$SRV':27017"}]}).ok' >/dev/null
for i in $(seq 60); do srv --eval 'db.isMaster().ismaster' 2>/dev/null | grep -qx true && break; sleep 1; done
docker cp "$DIR/oplog-fill.js" $SRV:/tmp/fill.js
echo "server $IMG up, filling ${MB} MB of oplog"
t=$(date +%s); srv --eval "var MODE='fill', MB=$(( MB * 21 / 20 ));" /tmp/fill.js | tail -2; echo "fill took $(( $(date +%s) - t )) s"
srv --eval 'db.getSiblingDB("local").oplog.rs.stats().size' > "$OUT/oplog-size-$IMG.txt" 2>&1

for c in $CLIENTS; do
  for mto in default 0; do
    for k in 1 2 3; do
      if [ $mto = default ]; then run "$c" "CASE='el'" "HOURS=0"; else run "$c" "CASE='el'" "HOURS=0" "MTO=0"; fi
    done
  done
  run "$c" "CASE='el'" "HOURS=0.02"
done

t=$(date +%s)
srv --eval "var MODE='big', N=$BIG, SIZE=$BIGMB;" /tmp/fill.js | tail -2
srv --eval "var MODE='fill', MB=256;" /tmp/fill.js | tail -1
for c in $CLIENTS; do
  run "$c" "CASE='hot'" "FROM=$t"
  run "$c" "CASE='raw'" "FROM=$t"
done

rmc $SRV
docker network rm $NET >/dev/null 2>&1
echo "done $IMG"
