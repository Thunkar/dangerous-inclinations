#!/usr/bin/env bash
# Build both images and push them to Docker Hub. The NAS runs them from
# eltaller-automation's compose.yaml, which pins each image by tag and digest.
# This script prints the two image lines to put there.
#
#   DOCKERHUB_USER=<you> scripts/publish.sh
#
# Settings (environment):
#   DOCKERHUB_USER  Docker Hub namespace the images are pushed to (required)
#   TAG             image tag (default the short commit, +"-dirty" with local changes)
#
# Needs `docker login` on this machine.
set -euo pipefail

: "${DOCKERHUB_USER:?set DOCKERHUB_USER to your Docker Hub namespace}"

cd "$(dirname "$0")/.."

if [[ -z "${TAG:-}" ]]; then
  TAG="$(git rev-parse --short HEAD)"
  [[ -n "$(git status --porcelain)" ]] && TAG="$TAG-dirty"
fi

lines=()
for target in server web; do
  image="$DOCKERHUB_USER/dangerous-inclinations-$target"
  echo "==> building $image:$TAG"
  docker build --platform linux/amd64 --target "$target" -t "$image:$TAG" .
  docker push "$image:$TAG"
  digest="$(docker image inspect --format '{{index .RepoDigests 0}}' "$image:$TAG")"
  lines+=("$image:$TAG@${digest#*@}")
done

echo
echo "Put these in eltaller-automation's compose.yaml, then deploy it:"
printf '  image: %s\n' "${lines[@]}"
