#!/usr/bin/env bash
# Tests the verdict of `guard-webview-empty-window.sh`: which readings pass and
# which part of the engine a failure blames.
#
# Runs the verdict block from the real guard, so moving it fails here.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-webview-empty-window.sh"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

# From `FAILURE=""` to the column-zero `fi` that ends the decision.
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

# Runs the block with every reading at its passing value; each case overrides
# one. Prints "pass", or the failure.
judge() { # $1 NEGATIVE, then NAME=value overrides
  (
    SAW_PAGE=1
    SAW_DRAWN=1
    SAW_LOADED=0
    SAW_FILE=1
    SAW_SAVED=1
    SAW_LEFT=1
    SAW_APP=1
    SAW_LAUNCHED=1
    SAW_BOTH_LEFT=1
    NEGATIVE="$1"
    shift
    for override in "$@"; do
      eval "$override"
    done
    eval "$BLOCK"
    if [ -n "$PASSED" ]; then
      echo "pass"
    else
      echo "$FAILURE"
    fi
  )
}

# "yes" if the verdict fails and names `$1`.
blames() {
  local word="$1"
  shift
  case "$(judge "$@")" in
  pass) echo no ;;
  *"$word"*) echo yes ;;
  *) echo no ;;
  esac
}

# The control's window shows a page, and stays.
control() { judge 1 SAW_LOADED=1 SAW_LEFT=0 SAW_APP=0 SAW_LAUNCHED=0 SAW_BOTH_LEFT=0; }

echo "the positive run"
expect "both asked, answered and closed is the pass" "pass" "$(judge 0)"
expect "no page blames the harness" "yes" "$(blames "no link to press" 0 SAW_PAGE=0)"
expect "no window blames the harness" "yes" "$(blames "the harness" 0 SAW_DRAWN=0)"
expect "a download never asked about blames AskOnceShown" "yes" \
  "$(blames "AskOnceShown" 0 SAW_FILE=0)"
expect "a file never saved blames the answer" "yes" \
  "$(blames "the answer was lost" 0 SAW_SAVED=0)"
expect "the file's window left open blames CloseIfNothingLoaded" "yes" \
  "$(blames "CloseIfNothingLoaded" 0 SAW_LEFT=0)"
expect "an app never asked about is a failure" "yes" \
  "$(blames "never asked the shell" 0 SAW_APP=0)"
expect "an app never launched is a failure" "yes" \
  "$(blames "no application was launched" 0 SAW_LAUNCHED=0)"
expect "the app's window left open blames patch 0444" "yes" \
  "$(blames "0444" 0 SAW_BOTH_LEFT=0)"

echo
echo "the control run"
expect "a window with a page that stays is the pass" "pass" "$(control)"
expect "a window with a page that closes is a failure" "yes" \
  "$(blames "THE CONTROL'S WINDOW CLOSED" 1 SAW_LOADED=1)"
expect "a window that loaded no page is no control" "yes" \
  "$(blames "not a control" 1 SAW_LEFT=0)"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the empty window guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
