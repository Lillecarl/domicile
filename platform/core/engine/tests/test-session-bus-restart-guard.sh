#!/usr/bin/env bash
# Tests the verdict of `guard-session-bus-restart.sh`, by running that block
# itself on readings the guard could take.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-session-bus-restart.sh"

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

#                                           heard-before read-dconf alive notified heard-after shell-loads
verdict "a page that goes on passes" "1 1 1 1 1 1" ""
verdict "a server that never worked is the harness" "0 0 0 0 0 0" "This is the harness"
verdict "a key that read no settings is the harness" "1 0 1 1 1 1" "never had the engine read dconf"
verdict "an engine that ended fails" "1 1 0 0 0 1" "THE ENGINE ENDED"
verdict "an engine that ended after joining fails" "1 1 0 1 1 1" "THE ENGINE ENDED"
verdict "calls that never reach the new bus fail" "1 1 1 0 0 1" "did not join it"
verdict "signals that don't come back fail" "1 1 1 1 0 1" "left out the matches"
verdict "a page that restarted fails" "1 1 1 1 1 2" "loaded more than once"
verdict "no reading fails" "" "no measurement"

[ "$FAILED" -eq 0 ]
