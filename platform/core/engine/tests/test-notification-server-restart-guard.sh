#!/usr/bin/env bash
# Tests the verdict of `guard-notification-server-restart.sh`, by running that block itself on
# readings the guard could take.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-notification-server-restart.sh"

BLOCK="$(awk '/^FAILURE=""$/,/^esac$/' "$GUARD")"
[[ "$BLOCK" == *esac ]] || {
  echo "no verdict block in $GUARD: its markers moved. Fix this test with it." >&2
  exit 1
}

FAILED=0
verdict() { # what, readings, words of the failure, or "" for a pass
  local got
  got="$(
    MEASURED="$2"
    eval "$BLOCK"
    if [ -n "$PASSED" ]; then echo passed; else echo "$FAILURE"; fi
  )"
  if [ "$got" = "${3:-passed}" ] || [[ -n "$3" && "$got" == *"$3"* ]]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "${3:-passed}" "$got"
    FAILED=$((FAILED + 1))
  fi
}

# The readings: shown kept closed gone again.
verdict "notifications that go with their server pass" "1 1 1 1 1" ""
verdict "none sent is the harness" "0 0 0 0 0" "This is the harness"
verdict "one that closes early fails the control" "1 0 1 1 1" "control failed"
verdict "one that never hears close fails" "1 1 0 1 1" "NEVER HEARD"
verdict "one still given fails" "1 1 1 0 1" "STILL GIVES"
verdict "a next server never sent one fails" "1 1 1 1 0" "the next server"
verdict "no reading fails" "" "no measurement"

[ "$FAILED" -eq 0 ]
