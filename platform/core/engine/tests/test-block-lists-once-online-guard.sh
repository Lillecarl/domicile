#!/usr/bin/env bash
# Tests how `guard-block-lists-once-online.sh` reads the engine's log and which
# results it passes.
#
# Runs the guard's own reading and verdict blocks, not copies. Key cases:
#
#   - A page blocked by the user's rule alone before the network came up, and
#     by the list too after, passes.
#   - The same page unchanged after it fails, and names OnConnectionChanged.
#   - A list that was there from the start proves nothing, and fails.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-block-lists-once-online.sh"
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
FAILED_LINE='[1:1:WARNING:domicile_ad_blocking.cc(560)] domicile: block list https://127.0.0.1:1/list.txt could not be fetched (ERR_HTTP_RESPONSE_CODE_FAILURE); trying again within 3600 s'
page() { echo "[1:1:INFO:CONSOLE(75)] \"GUARD ads as=$1 third=$2 first=loaded mine=blocked allowed=loaded ok=loaded consent=loaded listjs=none bannerjs=none\", source: x (75)"; }

expect "reads the shell, the failed fetch and both pages" "1 1 LLBLL BLBLL" \
  "$(reads "$SHELL_LINE" "$FAILED_LINE" "$(page before loaded)" "$(page after blocked)")"
expect "reads no failed fetch and no pages as 0 and ?" "1 0 ????? ?????" \
  "$(reads "$SHELL_LINE")"

expect "a list fetched once the network came up passes" "yes" \
  "$(says "1 1 LLBLL BLBLL" pass)"
expect "no shell fails" "yes" "$(says "0 1 LLBLL BLBLL" "shell page never ran")"
expect "a first fetch that worked fails" "yes" \
  "$(says "1 0 BLBLL BLBLL" "never failed")"
expect "a list there before the network fails" "yes" \
  "$(says "1 1 BLBLL BLBLL" "proved nothing")"
expect "a list never fetched fails, naming who hears the network" "yes" \
  "$(says "1 1 LLBLL LLBLL" "OnConnectionChanged")"
expect "no page after the network fails" "yes" \
  "$(says "1 1 LLBLL ?????" "was not blocked by the list")"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the once-online guard reads its log and blames the right end"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
