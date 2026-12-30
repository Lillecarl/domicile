#!/usr/bin/env bash
# Tests the verdict of `guard-webview-focus-crossing.sh`. Easy to get backward:
# in the control a field without the keyboard is the pass, and rounds whose
# press came too late tested nothing, so they fail rather than pass.
#
# Runs the verdict block from the real guard, so moving it fails here.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-webview-focus-crossing.sh"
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

# A clean positive run of 4 rounds; each case overrides readings by name.
verdict() { # $1 NEGATIVE, then NAME=value overrides
  (
    ROUNDS=4
    RAN=4
    CROSSED=4
    TOOK=4
    INSIDE=4
    KEPT=4
    AGAIN=4
    STAYED=4
    OPENED=4
    HELD=4
    REACHED=4
    ENGINE_LOG=/dev/null
    NEGATIVE="$1"
    shift
    for override in "$@"; do
      eval "$override"
    done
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

expect "the field taking the keyboard every round passes" "pass" "$(verdict 0)"
expect "a round without it fails" "fail" "$(verdict 0 TOOK=3)"
expect "a press after the shell was free fails" "fail" "$(verdict 0 CROSSED=3)"
expect "rounds that never ran fail" "fail" "$(verdict 0 RAN=2)"
expect "presses on the page that never came fail" "fail" "$(verdict 0 INSIDE=2)"
expect "a press on the page that kept the keyboard fails" "fail" \
  "$(verdict 0 KEPT=3)"
expect "a pressed page that lost the keyboard fails" "fail" \
  "$(verdict 0 STAYED=3)"
expect "presses on a page focused again that never came fail" "fail" \
  "$(verdict 0 AGAIN=2)"
expect "a new window that did not get the keyboard fails" "fail" \
  "$(verdict 0 REACHED=3)"
expect "windows that never opened fail" "fail" "$(verdict 0 OPENED=2)"
expect "a window opened with no thread held still fails" "fail" \
  "$(verdict 0 HELD=3)"
expect "the control passes when nothing took it" "pass" \
  "$(verdict 1 TOOK=0 KEPT=0 REACHED=0)"
expect "the control fails when a new window had it" "fail" \
  "$(verdict 1 TOOK=0 KEPT=0 REACHED=1)"
expect "the control fails when a field took it" "fail" \
  "$(verdict 1 TOOK=1 KEPT=0 REACHED=0)"
expect "the control fails when a field kept it" "fail" \
  "$(verdict 1 TOOK=0 KEPT=1 REACHED=0)"
expect "the control fails when its press came late" "fail" \
  "$(verdict 1 TOOK=0 KEPT=0 CROSSED=0 REACHED=0)"
expect "the control fails when its rounds never ran" "fail" \
  "$(verdict 1 TOOK=0 KEPT=0 RAN=0 REACHED=0)"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the focus-crossing guard's verdict is right in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
