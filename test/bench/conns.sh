#!/usr/bin/env bash
# Benchmark of the ways mt.conns() can enumerate connections (see variants.js)
# on one MongoDB image, for every connection count in NS and active share in RS.
#   bash test/bench/conns.sh mongo:4.0 [OUT]
# For each (N, r): hold N(1-r) idle connections (hold.js) and K = rN running
# operations (active.js), start the application load (load.js), then ROUNDS
# rounds of the segments base (10 s, load only), old, A, B, C (each >= ITER
# runs and >= MINMS ms, back to back), 3 s apart, rotated one place each round
# so periodic server work (checkpoints) does not always hit the same segment. The server's CPU (cgroup usage_usec) and RSS (VmRSS) are
# sampled every 0.5 s inside its container. Raw data go to OUT
# (events.jsonl, variants.jsonl, load-N-r.jsonl, samp.txt); report.py reads them.
# Containers and the network are mtel-bf-*; all removed at the end.
set -u
IMG=${1:?image}; OUT=${2:-bench-out/${IMG//[:\/]/-}}
NS=${NS:-"1000 5000 10000 20000"}; RS=${RS:-"0.01 0.1 0.5"}
ITER=${ITER:-10}; MINMS=${MINMS:-10000}; ROUNDS=${ROUNDS:-3}; VARIANTS=${VARIANTS:-"old A B C"}
NET=mtel-bf-net; SRV=mtel-bf-srv; SH=mongo:8.0.4   # mongosh 2.x from this image drives every server
DIR=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
now() { python3 -c 'import time; print(int(time.time()*1000))'; }
ev() { echo "{\"img\":\"$IMG\",\"N\":$N,\"r\":$R,\"ev\":\"$1\",\"start\":$2,\"end\":$3${4:+,$4}}" >> "$OUT/events.jsonl"; }
rmc() { for c in "$@"; do docker stop -t 1 "$c" >/dev/null 2>&1; docker container rm -v "$c" >/dev/null 2>&1; done; }
sh_eval() { docker run --rm --network $NET $SH mongosh --quiet "mongodb://$SRV:27017/?directConnection=true&appName=bench-ctl" --eval "$1" 2>/dev/null | tail -1; }
client() {   # name, script, env...
  local n=$1 s=$2; shift 2
  local e=(); for kv in "$@"; do e+=(-e "$kv"); done
  docker run -d --name "$n" --network $NET -v "$DIR":/b:ro -e HOST=$SRV:27017 "${e[@]}" $SH mongosh --quiet --nodb "/b/$s" >/dev/null
}

rmc mtel-bf-hold mtel-bf-act mtel-bf-load $SRV
docker network create $NET >/dev/null 2>&1
docker run -d --name $SRV --network $NET --ulimit nofile=65536:65536 "$IMG" \
  --maxConns 30000 --bind_ip_all --wiredTigerCacheSizeGB 1 --setParameter enableTestCommands=1 >/dev/null || exit 1
for i in $(seq 60); do [ "$(sh_eval 'db.adminCommand({ping:1}).ok')" = 1 ] && break; sleep 1; done
sh_eval 'var c=db.getSiblingDB("bench").items; c.drop(); var d=[]; for (var i=0;i<10000;i++) d.push({_id:i,n:0,pad:"x".repeat(200)}); c.insertMany(d).insertedIds ? 1 : 0' >/dev/null
docker exec -d $SRV bash -c 'while true; do echo $(date +%s%3N) $(awk "/^usage_usec/{print \$2}" /sys/fs/cgroup/cpu.stat) $(awk "/^VmRSS/{print \$2}" /proc/1/status); sleep 0.5; done > /tmp/samp.txt'
echo "server $IMG up; out $OUT"

for N in $NS; do for R in $RS; do
  K=$(python3 -c "print(max(1, round($N*$R)))"); IDLE=$((N - K))
  rmc mtel-bf-hold mtel-bf-act mtel-bf-load
  # a running sleep outlives its client's connection: end the previous combination's ones
  sh_eval 'var a=db.getSiblingDB("admin"); a.aggregate([{$currentOp:{allUsers:true}},{$match:{appName:"bench-active"}}]).forEach(function(o){a.killOp(o.opid)}); 1' >/dev/null
  for i in $(seq 120); do [ "$(sh_eval 'db.serverStatus().connections.current')" -lt 50 ] 2>/dev/null && break; sleep 2; done
  t0=$(now)
  client mtel-bf-hold hold.js N=$IDLE APPS=20
  client mtel-bf-act active.js K=$K
  cur=0; act=0
  for i in $(seq 180); do
    sleep 5
    cur=$(sh_eval 'db.serverStatus().connections.current'); act=$(sh_eval 'db.getSiblingDB("admin").aggregate([{$currentOp:{allUsers:true}},{$match:{appName:"bench-active",active:true}},{$count:"n"}]).toArray().concat([{n:0}])[0].n')
    [ "${cur:-0}" -ge "$N" ] 2>/dev/null && [ "${act:-0}" -ge "$K" ] 2>/dev/null && break
  done
  ev setup "$t0" "$(now)" "\"conns\":${cur:-0},\"active\":${act:-0},\"K\":$K"
  echo "N=$N r=$R K=$K: conns $cur active $act ($(( ($(now) - t0) / 1000 )) s)"
  client mtel-bf-load load.js WORKERS=8
  sleep 8
  SEGS=(base $VARIANTS)
  for ((rd = 0; rd < ROUNDS; rd++)); do
    for ((j = 0; j < ${#SEGS[@]}; j++)); do
      V=${SEGS[$(( (j + rd) % ${#SEGS[@]} ))]}; t=$(now)
      if [ "$V" = base ]; then sleep 10; else
        docker run --rm --network $NET -v "$DIR":/b:ro -e HOST=$SRV:27017 -e V=$V -e ITER=$ITER -e MINMS=$MINMS $SH mongosh --quiet --nodb /b/variants.js 2>&1 \
          | sed "s/^{/{\"img\":\"$IMG\",\"N\":$N,\"r\":$R,\"round\":$rd,/" > "$OUT/v.tmp"
        grep '^{"img"' "$OUT/v.tmp" >> "$OUT/variants.jsonl" || { echo "variant $V failed:"; tail -3 "$OUT/v.tmp"; }
      fi
      ev "$V" "$t" "$(now)" "\"round\":$rd"; sleep 3
    done
  done
  docker logs mtel-bf-load 2>/dev/null | grep '^{' > "$OUT/load-$N-$R.jsonl"
  docker exec $SRV cat /tmp/samp.txt > "$OUT/samp.txt"   # after every combination, so report.py works mid-run
done; done
docker exec $SRV cat /tmp/samp.txt > "$OUT/samp.txt"
rmc mtel-bf-hold mtel-bf-act mtel-bf-load $SRV
docker network rm $NET >/dev/null 2>&1
rm -f "$OUT/v.tmp"
echo "done $IMG"
