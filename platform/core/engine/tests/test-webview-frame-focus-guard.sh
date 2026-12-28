#!/usr/bin/env bash
# Tests the verdict of `guard-webview-frame-focus.sh`. Easy to get backward: in
# the control no field with the keyboard is the pass, and a field that was never
# pressed or never lost the keyboard tested nothing, so it fails.
#
# Runs the verdict block from the real guard, so moving it fails here.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-webview-frame-focus.sh"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

BLOCK="$(awk '/^ALL=/,/^fi$/' "$GUARD")"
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

# A clean positive run; each case overrides readings by name.
verdict() { # $1 NEGATIVE, then NAME=value overrides
  (
    PRESSED=" page same cross"
    LEFT=" page same cross"
    BACK=" page same cross"
    NEGATIVE="$1"
    shift
    for override in "$@"; do
      printf -v "${override%%=*}" '%s' "${override#*=}"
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

expect "every field with the keyboard again passes" "pass" "$(verdict 0)"
expect "frames that did not get it back fail" "fail" \
  "$(verdict 0 "BACK= page")"
expect "a cross-site frame that did not fails" "fail" \
  "$(verdict 0 "BACK= page same")"
expect "a press that missed fails" "fail" "$(verdict 0 "PRESSED= page")"
expect "a field that kept the keyboard throughout fails" "fail" \
  "$(verdict 0 "LEFT= page same")"
expect "the control passes when no field has it" "pass" "$(verdict 1 "BACK=")"
expect "the control fails when a field has it" "fail" \
  "$(verdict 1 "BACK= same")"
expect "the control fails when its presses missed" "fail" \
  "$(verdict 1 "BACK=" "PRESSED=")"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the frame-focus guard's verdict is right in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
