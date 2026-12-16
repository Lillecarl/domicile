#!/usr/bin/env bash
# Tests the verdict of `guard-webview-focus-stays-in-shell.sh`. Easy to get
# backward: in the control a snatch is the pass, and a round whose press missed
# the page tested nothing, so it fails rather than passes.
#
# Runs the verdict block from the real guard, so moving it fails here.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-webview-focus-stays-in-shell.sh"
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

# A clean positive run of 20 rounds; each case overrides readings by name.
verdict() { # $1 NEGATIVE, then NAME=value overrides
  (
    ROUNDS=20
    PRESSED_ROUNDS=20
    OPENED_ROUNDS=20
    SNATCHED=0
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

expect "no snatch in any round passes" "pass" "$(verdict 0)"
expect "one snatch fails" "fail" "$(verdict 0 SNATCHED=1)"
expect "a press that missed the page fails" "fail" "$(verdict 0 PRESSED_ROUNDS=19)"
expect "a panel that never opened fails" "fail" "$(verdict 0 OPENED_ROUNDS=19)"
expect "the control passes on a snatch" "pass" "$(verdict 1 SNATCHED=20)"
expect "the control fails with no snatch" "fail" "$(verdict 1)"
expect "the control fails on a press that missed the page" "fail" \
  "$(verdict 1 SNATCHED=20 PRESSED_ROUNDS=0)"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the focus-stays guard's verdict is right in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
