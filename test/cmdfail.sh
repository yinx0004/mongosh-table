#!/usr/bin/env bash
# Run test/cmdfail.js in Docker: what serverStatus().metrics.commands counts as
# failed for write errors, write concern errors, Unauthorized, parse errors and
# so on. First against a one-node replica set, then against a mongod started
# with --auth, logged in as a user with only read (and clusterMonitor for
# serverStatus). Not part of test/run.sh or CI: it checks MongoDB itself, and the
# results are kept in docs/en/cmdstats-failed.md.
#
#   test/cmdfail.sh <mongodb image>...
#   test/cmdfail.sh mongo:3.6 mongo:4.0 mongo:4.4 mongo:8.0
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
[ $# -gt 0 ] || { echo 'usage: test/cmdfail.sh <mongodb image>...' >&2; exit 2; }
rs=mtcf-rs-$$
au=mtcf-auth-$$
cleanup() { docker rm -f -v "$rs" "$au" >/dev/null 2>&1 || true; }
trap cleanup EXIT

for image in "$@"; do
  cleanup
  docker run -d --name "$rs" -v "$root/test:/t:ro" "$image" mongod --replSet rs0 --bind_ip_all >/dev/null
  # test values for a throwaway container
  docker run -d --name "$au" -v "$root/test:/t:ro" -e MONGO_INITDB_ROOT_USERNAME=root -e MONGO_INITDB_ROOT_PASSWORD=rootpw "$image" >/dev/null
  shell=$(docker exec "$rs" sh -c 'command -v mongosh >/dev/null && echo mongosh || echo mongo')

  # initiate once the server answers (code 94 = NotYetInitialized), then wait for PRIMARY
  for _ in $(seq 90); do
    # mongosh throws where the legacy shell returns {ok: 0}
    out=$(docker exec "$rs" "$shell" --quiet --eval 'var s; try { s = rs.status() } catch (e) { s = e } if (s.code == 94) rs.initiate(); print("primary=" + db.isMaster().ismaster)' 2>/dev/null || true)
    case "$out" in *primary=true*) break ;; esac
    sleep 1
  done
  docker exec "$rs" "$shell" --quiet /t/cmdfail.js

  for _ in $(seq 90); do
    out=$(docker exec "$au" "$shell" --quiet -u root -p rootpw --authenticationDatabase admin --eval \
      'var c = db.getSiblingDB("cmdfail"); if (!c.getUser("reader")) c.createUser({user: "reader", pwd: "readerpw", roles: ["read", {role: "clusterMonitor", db: "admin"}]}); print("user=ok")' 2>/dev/null || true)
    case "$out" in *user=ok*) break ;; esac
    sleep 1
  done
  docker exec "$au" "$shell" --quiet -u reader -p readerpw --authenticationDatabase cmdfail --eval 'var cmdfailAuth = true' /t/cmdfail.js
done
