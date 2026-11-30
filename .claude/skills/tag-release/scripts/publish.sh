#!/usr/bin/env bash
# Tag a commit v<its version>, push the tag, wait for release.yml, confirm latest.json.
set -euo pipefail
sha=$(git rev-parse "$1")
version=$(git show "${sha}:apps/desktop/src-tauri/tauri.conf.json" | jq -r .version)
tag="v${version}"

if git rev-parse -q --verify "refs/tags/${tag}" >/dev/null; then
  echo "${tag} already exists"; exit 1
fi
git tag "${tag}" "${sha}"
git push -q origin "${tag}"
echo "pushed ${tag} -> ${sha:0:7}"

# Find this tag's release run, then poll it.
id=""
for _ in $(seq 1 20); do
  id=$(gh run list --workflow release.yml --limit 5 --json databaseId,headBranch \
        -q ".[] | select(.headBranch==\"${tag}\") | .databaseId" 2>/dev/null | head -1) || true
  [[ -n ${id} ]] && break
  sleep 6
done
[[ -n ${id} ]] || { echo "release run for ${tag} not found"; exit 1; }

for _ in $(seq 1 120); do
  state=$(gh run view "${id}" --json status,conclusion -q '"\(.status)/\(.conclusion)"' 2>/dev/null) || { sleep 10; continue; }
  [[ ${state} == completed/* ]] && break
  sleep 10
done
echo "release run ${id}: ${state}"
[[ ${state} == completed/success ]] || exit 1

repo=$(gh repo view --json nameWithOwner -q .nameWithOwner)
served=$(curl -sL "https://github.com/${repo}/releases/latest/download/latest.json" | jq -r .version)
echo "latest.json: ${served}"
[[ ${served} == "${version}" ]]
