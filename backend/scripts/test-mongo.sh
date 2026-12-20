#!/usr/bin/env bash
# Runs a command against a disposable MongoDB replica set (transactions need
# one), exporting MONGO_TEST_URI for it.
#
#   scripts/test-mongo.sh node --test
#
# - If MONGO_TEST_URI is already set (e.g. in CI), Docker is not used.
# - Otherwise a container named $FLEETLY_TEST_MONGO_CONTAINER (default
#   fleetly-test-mongo) is created, or reused if it already exists, and left
#   running for the next run. Remove it with: docker rm -f fleetly-test-mongo
# - Tests create and drop their own databases, so the container holds no state.
set -euo pipefail

CONTAINER="${FLEETLY_TEST_MONGO_CONTAINER:-fleetly-test-mongo}"
PORT="${FLEETLY_TEST_MONGO_PORT:-27018}"
IMAGE="${FLEETLY_TEST_MONGO_IMAGE:-mongo:7}"

fail() {
  echo "test-mongo: $*" >&2
  exit 1
}

[ "$#" -gt 0 ] || fail "usage: $0 <command> [args...]"

if [ -n "${MONGO_TEST_URI:-}" ]; then
  exec "$@"
fi

command -v docker >/dev/null 2>&1 || fail "docker is required (or set MONGO_TEST_URI to an existing replica set)"
docker info >/dev/null 2>&1 || fail "the Docker daemon is not reachable"

mongosh_eval() {
  docker exec "$CONTAINER" mongosh --quiet --eval "$1"
}

state="$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || echo missing)"
case "$state" in
  true)
    echo "test-mongo: reusing running container $CONTAINER"
    ;;
  false)
    echo "test-mongo: starting existing container $CONTAINER"
    docker start "$CONTAINER" >/dev/null
    ;;
  *)
    echo "test-mongo: creating container $CONTAINER ($IMAGE, port $PORT)"
    docker run -d --name "$CONTAINER" -p "127.0.0.1:${PORT}:27017" "$IMAGE" \
      --replSet rs0 --bind_ip_all >/dev/null
    ;;
esac

# Use the port the container actually publishes (an existing container may
# have been created with another one).
PORT="$(docker port "$CONTAINER" 27017/tcp | head -n1 | sed 's/.*://')"
[ -n "$PORT" ] || fail "container $CONTAINER does not publish port 27017"

for _ in $(seq 1 60); do
  mongosh_eval 'db.adminCommand({ ping: 1 }).ok' >/dev/null 2>&1 && break
  sleep 1
done
mongosh_eval 'db.adminCommand({ ping: 1 }).ok' >/dev/null 2>&1 || fail "MongoDB did not start in $CONTAINER"

# Initiate the replica set once; the member host is the in-container address,
# which works from the host through directConnection=true.
mongosh_eval '
  try { rs.status(); }
  catch (e) { rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27017" }] }); }
' >/dev/null

for _ in $(seq 1 60); do
  [ "$(mongosh_eval 'db.hello().isWritablePrimary' 2>/dev/null)" = "true" ] && break
  sleep 1
done
[ "$(mongosh_eval 'db.hello().isWritablePrimary' 2>/dev/null)" = "true" ] || fail "replica set rs0 has no primary"

export MONGO_TEST_URI="mongodb://127.0.0.1:${PORT}/?replicaSet=rs0&directConnection=true"
exec "$@"
