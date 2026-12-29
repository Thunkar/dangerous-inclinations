#!/usr/bin/env bash
# Build both images, start them with a Redis, and check that the game answers
# through the web image: a page, the server's health and a new player, which
# the server keeps in Redis. It pushes nothing. CI runs it. Needs only docker.
#
#   scripts/check-images.sh                    build them as dangerous-inclinations-<target>:check
#   scripts/check-images.sh <prefix> <tag>     build them as <prefix>-<target>:<tag> (scripts/publish.sh)
set -euo pipefail
cd "$(dirname "$0")/.."

prefix="${1:-dangerous-inclinations}"
tag="${2:-check}"
name="di-check-$$"
cleanup() {
  local rc=$?
  if [[ $rc != 0 ]]; then
    for c in server web; do
      echo "==> logs of $c"
      docker logs --tail 40 "$name-$c" 2>&1 || true
    done
  fi
  docker rm -fv "$name-redis" "$name-server" "$name-web" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

for target in server web; do
  echo "==> building $target"
  docker build --target "$target" -t "$prefix-$target:$tag" .
done

echo "==> starting them"
docker network create "$name" >/dev/null
docker run -d --name "$name-redis" --network "$name" --network-alias redis redis:7-alpine >/dev/null
docker run -d --name "$name-server" --network "$name" --network-alias server -e REDIS_HOST=redis "$prefix-server:$tag" >/dev/null
docker run -d --name "$name-web" --network "$name" -p 127.0.0.1::80 "$prefix-web:$tag" >/dev/null
url="http://$(docker port "$name-web" 80/tcp)"

# nginx answers 502 until the server listens.
curl -fsS --retry 30 --retry-delay 1 --retry-all-errors -o /dev/null "$url/api/health"
curl -fsS "$url/api/health" | grep '"status":"ok"'
curl -fsS "$url/play" | grep -q '<div id="root">'
curl -fsS -H 'content-type: application/json' -d '{"playerName":"CI"}' "$url/api/players" | grep '"playerId"'
echo "==> both images work"
