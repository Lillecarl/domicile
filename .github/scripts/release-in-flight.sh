#!/usr/bin/env bash
# The id of a publish-packages.yml release that is queued or running, or
# nothing. A push skips its alpha while one is, so it never queues behind the
# release's npm publish and evicts it (publish-packages.yml). Any dispatched
# run not named "Release dry run" counts, so one this can't tell apart counts
# as a release. Fails when GitHub doesn't answer.
set -euo pipefail
: "${GITHUB_REPOSITORY:?}"

# In flight are the newest, so the first page holds them.
gh api "repos/$GITHUB_REPOSITORY/actions/workflows/publish-packages.yml/runs?event=workflow_dispatch&per_page=100" \
  --jq '[.workflow_runs[] | select(.status != "completed" and .display_title != "Release dry run") | .id] | first // empty'
