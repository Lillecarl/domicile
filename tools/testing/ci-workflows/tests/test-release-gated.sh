#!/usr/bin/env bash
# Tests `release-gated.sh`, which says which commit of a branch a release may
# build: only one on main.
#
# Uses a fake `gh` that answers from files.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPT="$ROOT/.github/scripts/release-gated.sh"
[ -x "$SCRIPT" ] || { echo "no $SCRIPT" >&2; exit 1; }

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

mkdir "$WORK/bin" "$WORK/api"
cat >"$WORK/bin/gh" <<'GH'
#!/usr/bin/env bash
# `gh api <path> [--jq <filter>]`, answered from FAKE_GH/<path with / as _>.
echo "$2" >>"$FAKE_GH_CALLS"
file="$FAKE_GH/$(printf '%s' "$2" | tr '/' '_')"
[ -f "$file" ] || { echo "gh: 404 $2" >&2; exit 1; }
if [ "${3:-}" = --jq ]; then jq -r "$4" "$file"; else cat "$file"; fi
GH
chmod +x "$WORK/bin/gh"
export PATH="$WORK/bin:$PATH" GITHUB_REPOSITORY=o/r FAKE_GH="$WORK/api" FAKE_GH_CALLS="$WORK/calls"

MAIN=ffffffffffffffffffffffffffffffffffffffff
COMMIT=1111111111111111111111111111111111111111
api() { printf '%s' "$2" >"$WORK/api/$(printf '%s' "$1" | tr '/' '_')"; }
api repos/o/r/git/ref/heads/main "{\"object\":{\"sha\":\"$MAIN\"}}"
branch() { # name sha status-against-main
  api "repos/o/r/git/ref/heads/$1" "{\"object\":{\"sha\":\"$2\"}}"
  api "repos/o/r/compare/$2...$MAIN" "{\"status\":\"$3\"}"
}

run() { "$SCRIPT" "$@" 2>"$WORK/err"; echo "exit $?"; }

branch stable "$COMMIT" ahead
expect "releases a branch whose commit main has" "$COMMIT
exit 0" "$(run stable)"
branch stable "$MAIN" identical
expect "or main's own commit" "$MAIN
exit 0" "$(run stable)"

branch evil "$COMMIT" diverged
expect "refuses a branch off main" "exit 1" "$(run evil)"
expect "saying why" yes "$(grep -q 'not on main' "$WORK/err" && echo yes || echo no)"
: >"$WORK/calls"
run evil >/dev/null
expect "without asking about the branch's rules" no "$(grep -q rules "$WORK/calls" && echo yes || echo no)"

branch behind "$COMMIT" behind
expect "refuses a commit main is behind of" "exit 1" "$(run behind)"

expect "refuses a branch that isn't there" "exit 1" "$(run missing)"

branch 'a#b' "$COMMIT" ahead
: >"$WORK/calls"
run 'a#b' >/dev/null
expect "names the branch in the path encoded" "repos/o/r/git/ref/heads/a%23b" "$(head -1 "$WORK/calls")"

api repos/o/r/git/ref/heads/main '{"object":{"sha":"main"}}'
expect "refuses when main isn't a commit" "exit 1" "$(run stable)"

expect "wants a branch" "exit 2" "$(run)"

[ "$FAILED" -eq 0 ] || { echo "$FAILED failed"; exit 1; }
echo "all ok"
