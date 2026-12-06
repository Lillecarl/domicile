#!/usr/bin/env bash
# Tests `release-dry-run.sh`, which names the dry run whose packages a release
# of the same commit reuses.
#
# Uses a fake `gh` that answers the artifacts query from a file.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPT="$ROOT/.github/scripts/release-dry-run.sh"
[ -x "$SCRIPT" ] || { echo "no $SCRIPT" >&2; exit 1; }
command -v jq >/dev/null 2>&1 || { echo "  SKIP: no jq"; exit 77; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

mkdir "$WORK/bin"
cat >"$WORK/bin/gh" <<'GH'
#!/usr/bin/env bash
# `gh api <path> --jq <filter>`: the artifacts from FAKE_GH_ANSWER, a run from
# FAKE_GH_RUNS/<id>, and a commit compared with main from FAKE_GH_RUNS/<sha>.
echo "$2" >>"$FAKE_GH_CALLS"
case "$2" in
  */git/ref/heads/main) jq -r "$4" "$FAKE_GH_RUNS/main.json" ;;
  */actions/runs/*) jq -r "$4" "$FAKE_GH_RUNS/${2##*/}.json" ;;
  */compare/*) jq -r "$4" "$FAKE_GH_RUNS/$(basename "${2%%...*}").json" ;;
  *) jq -r "$4" "$FAKE_GH_ANSWER" ;;
esac
GH
chmod +x "$WORK/bin/gh"
mkdir "$WORK/runs"
export PATH="$WORK/bin:$PATH" GITHUB_REPOSITORY=o/r FAKE_GH_CALLS="$WORK/calls" \
  FAKE_GH_ANSWER="$WORK/answer" FAKE_GH_RUNS="$WORK/runs"

answer() { printf '%s' "$1" >"$WORK/answer"; }
# A run: id, then what differs from a dry run dispatched on main here.
run() { # id [jq update]
  local sha
  sha="$(printf '%040d' "$1")"
  jq -n --arg id "$1" --arg sha "$sha" '{id: ($id | tonumber), path: ".github/workflows/publish-packages.yml",
    event: "workflow_dispatch", conclusion: "success", head_branch: "main", head_sha: $sha,
    repository: {full_name: "o/r"}, head_repository: {full_name: "o/r"}}' |
    jq "${2:-.}" >"$WORK/runs/$1.json"
  # How main compares with the run's commit.
  printf '{"status":"%s"}' "${3:-ahead}" >"$WORK/runs/$sha.json"
}
for id in 5 7; do run "$id"; done
MAIN=ffffffffffffffffffffffffffffffffffffffff
printf '{"object":{"sha":"%s"}}' "$MAIN" >"$WORK/runs/main.json"

answer '{"artifacts":[{"expired":false,"workflow_run":{"id":7}},{"expired":false,"workflow_run":{"id":5}}]}'
expect "names the newest dry run of the commit" 7 "$("$SCRIPT" find abc)"
expect "asks for the branch main, the commit's marker, that run, then whether the branch has its commit" \
  "repos/o/r/git/ref/heads/main
repos/o/r/actions/artifacts?name=release-dry-run-abc
repos/o/r/actions/runs/7
repos/o/r/compare/0000000000000000000000000000000000000007...$MAIN" "$(tail -4 "$WORK/calls")"
run 7 . identical
expect "names one whose commit main is at" 7 "$("$SCRIPT" find abc)"
run 7

answer '{"artifacts":[{"expired":true,"workflow_run":{"id":7}},{"expired":false,"workflow_run":{"id":5}}]}'
expect "skips an expired one" 5 "$("$SCRIPT" find abc)"

answer '{"artifacts":[{"expired":false,"workflow_run":{"id":9}},{"expired":false,"workflow_run":{"id":5}}]}'
for case in \
  'another workflow|.path = ".github/workflows/security-gate.yml"' \
  'a pull request run|.event = "pull_request"' \
  'a run of another branch|.head_branch = "evil"' \
  "a fork's run|.head_repository.full_name = \"fork/r\"" \
  'a failed run|.conclusion = "failure"'
do
  run 9 "${case#*|}"
  expect "skips ${case%%|*}'s marker for the next dry run" 5 "$("$SCRIPT" find abc)"
done
for status in behind diverged; do
  run 9 . "$status"
  expect "skips a run of a commit main is $status of, such as on a tag named main" 5 "$("$SCRIPT" find abc)"
done

run 5 '.event = "pull_request"'
expect "prints nothing when no marker is a dry run's" "" "$("$SCRIPT" find abc)"
run 5

answer '{"artifacts":[]}'
expect "prints nothing when there is none" "" "$("$SCRIPT" find abc)"

expect "names the marker" release-dry-run-abc "$("$SCRIPT" marker abc)"

"$SCRIPT" find >/dev/null 2>&1
expect "wants a commit" 2 "$?"

[ "$FAILED" -eq 0 ] || { echo "$FAILED failed"; exit 1; }
echo "all ok"
