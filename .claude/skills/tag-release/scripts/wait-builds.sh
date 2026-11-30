#!/usr/bin/env bash
# Wait until CI and Build have finished for a commit. Exit 0 only if both succeeded.
# Polls instead of `gh run watch`, so a network blip is retried rather than read as a failure.
set -uo pipefail
sha=$(git rev-parse "$1")
deadline=$(( $(date +%s) + 60 * 60 ))
while :; do
  runs=$(gh run list --commit "${sha}" --json workflowName,status,conclusion,databaseId 2>/dev/null) || { sleep 20; continue; }
  ci=$(jq -r '[.[] | select(.workflowName=="CI")][0] | "\(.status)/\(.conclusion)"' <<<"${runs}")
  build=$(jq -r '[.[] | select(.workflowName=="Build")][0] | "\(.status)/\(.conclusion)"' <<<"${runs}")
  if [[ ${ci} == completed/* && ${build} == completed/* ]]; then
    echo "CI=${ci#completed/} Build=${build#completed/}"
    jq -r '.[] | "\(.workflowName)\t\(.conclusion)\t\(.databaseId)"' <<<"${runs}"
    [[ ${ci} == completed/success && ${build} == completed/success ]]
    exit
  fi
  if (( $(date +%s) > deadline )); then
    echo "timed out: CI=${ci} Build=${build}"; exit 2
  fi
  sleep 30
done
