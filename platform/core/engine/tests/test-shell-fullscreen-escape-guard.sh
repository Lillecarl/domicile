#!/usr/bin/env bash
# Tests the verdict block of `guard-shell-fullscreen-escape.sh`: which side it
# blames and what it passes. The block is read from the real script.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-shell-fullscreen-escape.sh"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

BLOCK="$(awk '/^FAILURE=""$/,/^fi$/' "$GUARD")"
[ -n "$BLOCK" ] || {
  echo "no verdict block in $GUARD — its markers moved. Fix this test with it." >&2
  exit 1
}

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

# A passing run; each case changes one value.
readings() { # $1 NEGATIVE, then NAME=value overrides
  SAW_LOADED=1
  SAW_ENTERED=1
  SAW_REFUSED=0
  SAW_LEFT=1
  SAW_OTHER=0
  ESCAPES=1
  NEGATIVE="$1"
  shift
  for override in "$@"; do
    eval "$override"
  done
}

verdict() {
  (
    readings "$@"
    eval "$BLOCK"
    if [ -n "$PASSED" ]; then
      echo "pass"
    elif [ -n "$FAILURE" ]; then
      echo "fail"
    else
      echo "neither"
    fi
  )
}

blames() { # $1 word, then the args verdict takes
  local word="$1"
  shift
  case "$(readings "$@"; eval "$BLOCK"; echo "$FAILURE")" in
  *"$word"*) echo yes ;;
  *) echo no ;;
  esac
}

echo "a run that never got as far as measuring anything"
expect "no shell is a failure" "fail" "$(verdict 0 SAW_LOADED=0)"
expect "no shell is a failure in the control too" "fail" "$(verdict 1 SAW_LOADED=0)"
expect "no fullscreen is a failure, not a pass for Escape" "fail" \
  "$(verdict 0 SAW_ENTERED=0 SAW_LEFT=0)"
expect "no fullscreen fails the control too" "fail" \
  "$(verdict 1 SAW_ENTERED=0 SAW_LEFT=0 ESCAPES=0 SAW_OTHER=1)"

echo
echo "the run — Escape in a fullscreen shell page"
expect "leaving on Escape, with the next Escape the page's, is the pass" "pass" \
  "$(verdict 0)"
expect "staying fullscreen is a failure" "fail" "$(verdict 0 SAW_LEFT=0 ESCAPES=2)"
expect "staying fullscreen names the patch" "yes" \
  "$(blames "Patch 0306" 0 SAW_LEFT=0 ESCAPES=2)"
expect "an Escape the page never gets afterward is a failure" "fail" \
  "$(verdict 0 ESCAPES=0)"
expect "the Escape that left reaching the page too is a failure" "fail" \
  "$(verdict 0 ESCAPES=2)"

echo
echo "the control — A instead of Escape"
expect "fullscreen kept through A is the pass" "pass" \
  "$(verdict 1 SAW_LEFT=0 ESCAPES=0 SAW_OTHER=1)"
expect "fullscreen left on A is a failure" "fail" \
  "$(verdict 1 SAW_LEFT=1 ESCAPES=0 SAW_OTHER=1)"
expect "an A the page never got is a failure" "fail" \
  "$(verdict 1 SAW_LEFT=0 ESCAPES=0 SAW_OTHER=0)"
expect "an A the page never got blames the harness" "yes" \
  "$(blames "harness" 1 SAW_LEFT=0 ESCAPES=0 SAW_OTHER=0)"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the shell-fullscreen-escape guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
