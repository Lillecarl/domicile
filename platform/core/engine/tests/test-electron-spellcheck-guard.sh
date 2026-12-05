#!/usr/bin/env bash
# Tests which end the Electron spellcheck guard blames and which results it
# passes.
#
# Runs the verdict block from `guard-electron-spellcheck.sh` itself, not a
# copy, like the other guards' tests. Key cases: a replace or an edit that
# did nothing while the shell's menu had focus is a failure, and so is a run
# whose menu never took focus.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-electron-spellcheck.sh"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

BLOCK="$(awk '/^FAILURE=""$/,/^esac$/' "$GUARD")"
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

verdict() { # $1 MEASURED
  (
    MEASURED="$1"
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

says() { # $1 MEASURED, $2 what the sentence must contain
  case "$(
    MEASURED="$1"
    eval "$BLOCK"
    echo "$FAILURE"
  )" in
  *"$2"*) echo yes ;;
  *) echo no ;;
  esac
}

# MEASURED is "<ready> <suggested> <took> <chose> <replaced> <edited>".
echo "the claim — an Electron app's edits land while the shell's menu has focus"
expect "everything landed is the pass" "pass" "$(verdict "1 1 1 1 1 1")"
expect "no hello is a failure" "fail" "$(verdict "0 0 0 0 0 0")"
expect "and points at the socket's guard" "yes" \
  "$(says "0 0 0 0 0 0" "guard-electron-socket.sh")"
expect "no suggestions heard is a failure" "fail" "$(verdict "1 0 0 0 0 0")"
expect "and names AsElectronContextMenu" "yes" \
  "$(says "1 0 0 0 0 0" "AsElectronContextMenu")"
expect "edits landing with focus never taken is a failure" "fail" \
  "$(verdict "1 1 0 1 1 1")"
expect "and blames the harness" "yes" "$(says "1 1 0 1 1 1" "harness")"
expect "a choice the app never heard is a failure" "fail" \
  "$(verdict "1 1 1 0 0 0")"
expect "a word left as it was is a failure" "fail" "$(verdict "1 1 1 1 0 0")"
expect "and names ElectronPage::Replace" "yes" \
  "$(says "1 1 1 1 0 0" "ElectronPage::Replace")"
expect "an edit that did nothing is a failure" "fail" \
  "$(verdict "1 1 1 1 1 0")"
expect "and names ElectronPage::Edit" "yes" \
  "$(says "1 1 1 1 1 0" "ElectronPage::Edit")"
expect "an empty measurement is a failure" "fail" "$(verdict "")"

[ "$FAILED" -eq 0 ] && echo "all ok"
exit "$FAILED"
