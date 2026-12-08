#!/usr/bin/env bash
# The commit a branch points at on origin now.
#
#   crux-branch-head.sh <branch>   prints the sha; 0 found, 1 branch deleted,
#                                  3 could not ask
#
# Read live, never taken from an event: a push event's head is already stale
# when a later push lands before the workflow runs.
# engine-cancel-stale.yml keeps this commit's runs; crux-still-head.sh compares
# a run's commit with it.
#
# Not named `engine-*.sh`; see crux-stale-runs.sh.
set -u

[ $# -eq 1 ] || { echo "usage: $(basename "$0") <branch>" >&2; exit 2; }
branch="$1"

# ls-remote matches a pattern by its tail, so `a/refs/heads/<branch>` would
# match too: take only the exact ref. stderr stays out of the answer.
err="$(mktemp)"
trap 'rm -f "$err"' EXIT
refs="$(git ls-remote origin "refs/heads/$branch" 2>"$err")" || {
  echo "could not ask origin where $branch points: $(cat "$err")"
  exit 3
}
sha="$(printf '%s\n' "$refs" | awk -v ref="refs/heads/$branch" '$2 == ref { print $1 }')"
[ -n "$sha" ] || { echo "$branch no longer exists on origin"; exit 1; }
echo "$sha"
