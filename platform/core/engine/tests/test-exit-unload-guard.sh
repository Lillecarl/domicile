#!/usr/bin/env bash
# Tests the verdict of `guard-exit-unload.sh`, by running that block itself on
# readings the guard could take, and its page server's late visit.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-exit-unload.sh"
SERVER="$ROOT/platform/core/engine/scripts/guard-exit-unload-server.py"

BLOCK="$(awk '/^PASSED=""$/,/^fi$/' "$GUARD")"
[[ "$BLOCK" == *fi ]] || {
  echo "no verdict block in $GUARD: its markers moved. Fix this test with it." >&2
  exit 1
}

FAILED=0
expect() { # what, wanted, got
  if [ "$3" = "$2" ] || [[ "$2" != passed && "$3" == *"$2"* ]]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

# A good run's readings, then the ones that differ, as NAME=value.
verdict() { # what, words of the failure or `passed`, readings...
  local what="$1" wanted="$2"
  shift 2
  expect "$what" "$wanted" "$(
    NEGATIVE=0 SAW_SHELL=1 SAW_HUNG=1 SAW_HIDING=1 SAW_LATE=1 CLOSED=0
    FIRST=free SECOND=free STATUS=0 TO_EXIT_SECONDS=15
    LATE_BEFORE=0 LATE_AFTER=1
    [ $# -gt 0 ] && declare "$@"
    eval "$BLOCK"
    if [ -n "$PASSED" ]; then echo passed; else echo "$FAILURE"; fi
  )"
}

echo "the claim"
verdict "a clean exit passes" passed
verdict "no shell fails" "the shell never ran" SAW_SHELL=0
verdict "a lock from the start fails" "its profile was not new" FIRST=held
verdict "no second page fails" "second engine's page never loaded" SECOND=
verdict "no late visit fails" "never moved to /late" SAW_LATE=0
verdict "a late visit already written fails" "before the end" LATE_BEFORE=1
verdict "an unread history fails" "before the end" LATE_BEFORE=unread
verdict "a killed engine fails" "SIGTERM did not end the engine" STATUS=137
verdict "a page that never hung fails" "never entered its pagehide" SAW_HIDING=0
verdict "a kept lock fails" "THE PAGE KEPT ITS LOCK" SECOND=held
verdict "a lost visit fails" "THE HISTORY LOST THE LAST PAGE" LATE_AFTER=0
verdict "a history gone after the exit fails" "THE HISTORY LOST" LATE_AFTER=unread
verdict "a closed window fails" "closed a window" CLOSED=1

echo "the control"
verdict "a held lock and a lost visit pass" passed \
  NEGATIVE=1 SECOND=held LATE_AFTER=0 STATUS=137
verdict "a free lock fails" "FOUND NO LOCK" NEGATIVE=1 LATE_AFTER=0
verdict "a kept visit fails" "FOUND THE LATE VISIT" NEGATIVE=1 SECOND=held

echo "the page server"
LOG="$(mktemp)"
python3 "$SERVER" --port 0 >"$LOG" 2>&1 &
PID=$!
trap 'kill "$PID" 2>/dev/null; rm -f "$LOG"' EXIT
for _ in $(seq 1 40); do
  grep -q serving "$LOG" && break
  sleep 0.25
done
PORT="$(sed -n 's/^serving .*:\([0-9]*\)$/\1/p' "$LOG")"
expect "holds /released back until /release, then answers it" "held answered" "$(
  python3 - "$PORT" <<'PY'
import sys, threading, urllib.request

def ask(path):
    return urllib.request.urlopen(
        "http://127.0.0.1:%s%s" % (sys.argv[1], path), timeout=20
    ).status

answers = []
page = threading.Thread(target=lambda: answers.append(ask("/released")))
page.start()
page.join(0.5)
print("early" if answers else "held", end=" ")
ask("/release")
page.join(20)
print("answered" if answers == [204] else "not answered: %s" % answers)
PY
)"

[ "$FAILED" -eq 0 ]
