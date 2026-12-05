#!/usr/bin/env bash
# Tests how `guard-ad-blocking-before-config.sh` reads the engine's log and
# which results it passes.
#
# Runs the guard's own reading and verdict blocks, not copies. Key cases:
#
#   - A page whose requests waited for the first blocker and were blocked as
#     on any page passes.
#   - A page that loaded before the config with nothing waiting fails, and
#     names AdBlocking's readiness.
#   - Requests that waited and then loaded fail, and name where they start.
#   - No blocker built, or no shell, fails.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-ad-blocking-before-config.sh"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

READING="$(awk '/^READ="\$\(awk/,/"\$ENGINE_LOG" 2>\/dev\/null\)"$/' "$GUARD")"
BLOCK="$(awk '/^FAILURE=""$/,/^fi$/' "$GUARD")"
[ -n "$READING" ] && [ -n "$BLOCK" ] || {
  echo "no reading or verdict block in $GUARD — its markers moved. Fix this test with it." >&2
  exit 1
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
expect() {
  local what="$1" want="$2" got="$3"
  if [ "$got" = "$want" ]; then
    printf '  ok    %s\n' "$what"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$what" "$want" "$got"
    FAILED=$((FAILED + 1))
  fi
}

# The engine's log, one line per argument, as the engine writes each.
reads() { # lines...
  : >"$WORK/engine.log"
  for line in "$@"; do
    printf '%s\n' "$line" >>"$WORK/engine.log"
  done
  (
    ENGINE_LOG="$WORK/engine.log"
    eval "$READING"
    echo "$READ"
  )
}

says() { # $1 MEASURED, $2 what the verdict must contain, or `pass`
  local got
  got="$(
    MEASURED="$1"
    eval "$BLOCK"
    if [ -n "$PASSED" ]; then echo pass; else echo "$FAILURE"; fi
  )"
  case "$got" in
  *"$2"*) echo yes ;;
  *) echo no ;;
  esac
}

SHELL_LINE='[1:1:INFO:CONSOLE(7)] "GUARD shell-loaded", source: domicile://shell/x.js (7)'
built() { echo "[1:1:VERBOSE1:domicile_ad_blocking.cc(416)] domicile: ad blocking: blocking; $1 requests waited for it"; }
page() { echo "[1:1:INFO:CONSOLE(75)] \"GUARD ads as=early third=$1 first=loaded mine=$2 allowed=loaded ok=loaded consent=loaded listjs=none bannerjs=none\", source: x (75)"; }

expect "reads the shell, the requests that waited and the page" "1 4 BLBLL" \
  "$(reads "$SHELL_LINE" "$(built 4)" "$(page blocked blocked)")"
expect "reads only the first blocker's count" "1 4 BLBLL" \
  "$(reads "$SHELL_LINE" "$(built 4)" "$(page blocked blocked)" "$(built 0)")"
expect "reads no blocker and no page as ?" "1 ? ?????" "$(reads "$SHELL_LINE")"

expect "a page that waited and was blocked passes" "yes" "$(says "1 4 BLBLL" pass)"
expect "no shell fails" "yes" "$(says "0 4 BLBLL" "shell page never ran")"
expect "no blocker fails" "yes" "$(says "1 ? LLLLL" "never built")"
expect "nothing waiting fails, naming the readiness" "yes" \
  "$(says "1 0 LLLLL" "NO REQUEST WAITED")"
expect "requests that waited and loaded fail" "yes" \
  "$(says "1 4 LLLLL" "NOT BLOCKED AS ONE AFTER")"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the before-config guard reads its log and blames the right end"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
