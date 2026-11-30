#!/usr/bin/env bash
# Show whether a commit of main is ready to release: version, tag, notes, runs.
set -euo pipefail
git fetch -q origin --tags
sha=$(git rev-parse "${1:-origin/main}")
version=$(git show "${sha}:apps/desktop/src-tauri/tauri.conf.json" | jq -r .version)
last=$(git describe --tags --abbrev=0 --match 'v*' "${sha}" 2>/dev/null || true)

echo "commit:   $(git log -1 --format='%h %s' "${sha}")"
echo "version:  ${version}"
if git rev-parse -q --verify "refs/tags/v${version}" >/dev/null; then
  echo "tag:      v${version} ALREADY EXISTS"
else
  echo "tag:      v${version} free"
fi
echo "tree:     $(git status --porcelain | wc -l | tr -d ' ') changed files, $(git rev-list --count origin/main..HEAD) unpushed commits"
echo
echo "== notes at ${sha:0:7} =="
git show "${sha}:apps/desktop/src/lib/changelog.ts" \
  | awk '/^export const UNRELEASED_SUMMARY/ {print; next} /^export const UNRELEASED:/ {p=1} p {print} p && /^\];/ {exit}'
echo
echo "== commits since ${last:-start} =="
git log --oneline ${last:+"${last}..${sha}"} | head -30
echo
echo "== runs =="
gh run list --commit "${sha}" --json workflowName,status,conclusion,databaseId \
  -q '.[] | "\(.workflowName)\t\(.status)\t\(.conclusion)\t\(.databaseId)"'
