#!/usr/bin/env bash
# Asserts the extension-focus-names-desk guard's verdict and which end each
# failure blames.
#
# Runs the verdict block from `guard-extension-focus-names-desk.sh` itself, as
# `test-extension-kept-key-guard.sh` does.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-extension-focus-names-desk.sh"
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

expect "a heard load passes" "pass" "$(verdict "claim 1 1 0 heard")"
expect "a sharp control passes" "pass" "$(verdict "control 1 1 0 skipped")"
expect "the shell's window named blames patch 0356" "yes" \
  "$(says "claim 1 1 1 skipped" "patch 0356")"
expect "a foreign window in the control blames patch 0356 too" "yes" \
  "$(says "control 1 1 1 skipped" "patch 0356")"
expect "a foreign window that was not skipped still fails" "fail" \
  "$(verdict "claim 1 1 1 heard")"
expect "no install blames the installer" "yes" \
  "$(says "claim 0 0 0 none" "guard-extension-installer.sh")"
expect "no second load blames the reload" "yes" \
  "$(says "claim 1 0 0 none" "did not load again")"
expect "no load heard blames the window or the desk" "yes" \
  "$(says "claim 1 1 0 none" "tabs.onUpdated")"
expect "a skip with no foreign window blames the active tab" "yes" \
  "$(says "claim 1 1 0 skipped" "not active")"
expect "a blunt control fails" "yes" \
  "$(says "control 1 1 0 heard" "blunt")"
expect "an unknown leg fails" "fail" "$(verdict "")"

[ "$FAILED" -eq 0 ] || exit 1
echo "ok"
