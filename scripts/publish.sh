#!/usr/bin/env bash
# Build and check both images (scripts/check-images.sh), then push them to
# GitHub's registry. CI runs it on main (.github/workflows/main.yaml). The NAS
# runs the images from eltaller-automation's compose.yaml, which pins each one
# by tag and digest. This script prints the two image lines to put there, and CI
# shows them on the run's page.
#
#   scripts/publish.sh <tag>
#
# Needs docker, logged in to ghcr.io. OWNER is the account the images belong to
# (default: the repo's owner in CI, else thunkar).
set -euo pipefail

tag="${1:?usage: scripts/publish.sh <tag>}"
cd "$(dirname "$0")/.."

# The registry takes only lower case.
owner="$(tr '[:upper:]' '[:lower:]' <<<"${OWNER:-${GITHUB_REPOSITORY_OWNER:-thunkar}}")"
prefix="ghcr.io/$owner/dangerous-inclinations"

# What the NAS runs, also when this runs on a Mac.
export DOCKER_DEFAULT_PLATFORM=linux/amd64
scripts/check-images.sh "$prefix" "$tag"

lines=()
for target in server web; do
  image="$prefix-$target:$tag"
  echo "==> pushing $image"
  docker push "$image"
  digest="$(docker image inspect --format '{{index .RepoDigests 0}}' "$image")"
  lines+=("image: $image@${digest#*@}")
done

{
  echo "Put these in eltaller-automation's compose.yaml:"
  echo
  printf '    %s\n' "${lines[@]}"
} | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
