#!/usr/bin/env bash
#
# The container smoke check (frontend-architecture-refactor FR-066, SC-062).
#
# ─────────────────────────────────────────────────────────────────────────────
# Why this exists when there are already three test tiers.
#
# None of them reaches the container. The acceptance suite builds a production
# build and serves it — with `bun run start`, from the working tree — but it
# never starts the IMAGE. So `CMD ["bun", "server.js"]` against Next's standalone
# output, running as the `bun` user, is exercised nowhere except in deployment,
# on the payment path.
#
# That is the gap Principle VIII requires be covered or justified in writing.
# This covers it.
#
# It deliberately requests a STATIC route. `/tickets` is prerendered (see
# scripts/route-modes.json), so the check proves the container starts and serves
# without needing Postgres, Redis or the Go API alongside it. A check that needs
# the whole stack up is a check people stop running.
# ─────────────────────────────────────────────────────────────────────────────

set -euo pipefail

IMAGE="${IMAGE:-ticketing-frontend:smoke}"
NAME="ticketing-frontend-smoke-$$"
PORT="${PORT:-3999}"
ROUTE="${ROUTE:-/tickets}"

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

fail() { echo "smoke: FAIL — $1" >&2; exit 1; }

echo "smoke: building $IMAGE"
docker build -t "$IMAGE" . >/dev/null || fail "image did not build"

echo "smoke: starting container on :$PORT"
docker run -d --name "$NAME" -p "$PORT:3000" \
  -e API_BASE_URL="http://api.invalid/api/v1" \
  "$IMAGE" >/dev/null || fail "container did not start"

# Wait for the server to answer rather than sleeping a guessed interval.
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null "http://localhost:$PORT$ROUTE" 2>/dev/null; then
    ready=1
    break
  fi
  if ! docker ps -q --filter "name=$NAME" | grep -q .; then
    echo "--- container log ---" >&2
    docker logs "$NAME" 2>&1 | tail -20 >&2
    fail "container exited before serving"
  fi
  sleep 1
done
[ "${ready:-0}" = "1" ] || { docker logs "$NAME" 2>&1 | tail -20 >&2; fail "no response from $ROUTE within 60s"; }

status=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:$PORT$ROUTE")
[ "$status" = "200" ] || fail "$ROUTE answered $status, expected 200"
echo "smoke: $ROUTE → 200"

# It must not run as root. The Bun images create uid 1000 `bun` and then run as
# root unless told otherwise, so this asserts the Dockerfile's USER line is
# actually in effect rather than trusting that it is (research R37).
uid=$(docker exec "$NAME" id -u)
[ "$uid" != "0" ] || fail "container runs as root (uid 0)"
echo "smoke: running as uid $uid, not root"

echo "smoke: PASS"
