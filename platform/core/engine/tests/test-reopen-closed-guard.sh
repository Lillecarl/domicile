#!/usr/bin/env bash
# Tests how `guard-reopen-closed.sh` reads the engine's log and which results
# it passes.
#
# Runs the guard's own reading and verdict blocks, not copies. Key cases:
#
#   - A window restored once, at step 2 with its back entry, passes.
#   - One restored at step 1, without its back entry, twice, or a private one
#     fails, and names where.
#   - A window still open restoring nothing passes the control.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-reopen-closed.sh"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

READING="$(awk '/^READ="\$\(awk/,/"\$ENGINE_LOG" 2>\/dev\/null\)"$/' "$GUARD")"
BLOCK="$(awk '/^FAILURE=""$/,/^esac$/' "$GUARD")"
[ -n "$READING" ] && [ -n "$BLOCK" ] || {
  echo "no reading or verdict block in $GUARD — its markers moved. Fix this test with it." >&2
  exit 1
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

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

# Writes a log with one line per argument: `private` as the browser logs
# keeping nothing of a private window, anything else as a console line from
# the shell or the page.
log() { # lines...
  for line in "$@"; do
    case "$line" in
    private)
      printf '[1:1:INFO:domicile_browser_windows.cc(1383)] domicile: kept nothing of closed browser window 3; it is private.\n'
      ;;
    *)
      printf '[1:1:INFO:CONSOLE(7)] "GUARD %s", source: http://127.0.0.1:9/page (7)\n' "$line"
      ;;
    esac
  done >"$WORK/engine.log"
}

reads() { # lines...
  log "$@"
  (
    ENGINE_LOG="$WORK/engine.log"
    eval "$READING"
    echo "$READ"
  )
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

echo "reading the log"
expect "a window restored once at step 2" "1 1 1 1 2 2 none none 1" \
  "$(reads shell-loaded "page step=1 history=1" "page step=2 history=2" \
    closed "restored as=2" listed "page step=2 history=2" again=none \
    private private=none settled)"
expect "one restored without its back entry" "1 1 1 1 2 1 none none 0" \
  "$(reads shell-loaded "page step=1 history=1" "page step=2 history=2" \
    closed "restored as=2" listed "page step=2 history=1" again=none \
    private=none settled)"
expect "one restored twice" "1 1 1 1 2 2 id none 0" \
  "$(reads shell-loaded "page step=1 history=1" "page step=2 history=2" \
    closed "restored as=2" listed "page step=2 history=2" again=4 \
    private=none settled)"
expect "the control" "1 0 0 1 1 2 - - 0" \
  "$(reads shell-loaded "page step=1 history=1" "page step=2 history=2" \
    "restored as=none" closed settled)"
expect "a shell that never settled did not finish" "0 0 0 1 0 none - - 0" \
  "$(reads shell-loaded "page step=1 history=1")"
expect "an empty log reads nothing" "0 0 0 0 0 none - - 0" "$(reads)"

# MEASURED is "<mode> <shell> <restored> <listed> <step 1> <step 2>
# <history> <again> <private> <kept nothing for being private>".
echo
echo "the claim — the window was closed"
expect "restored once with its list is the pass" "pass" \
  "$(verdict "closed 1 1 1 1 2 2 none none 1")"
expect "restoring nothing is a failure" "fail" \
  "$(verdict "closed 1 0 0 1 1 2 none none 1")"
expect "and names KeepClosed" "yes" \
  "$(says "closed 1 0 0 1 1 2 none none 1" "DeskWindows::KeepClosed")"
expect "step 1 loaded again is a failure" "fail" \
  "$(verdict "closed 1 1 1 2 2 2 none none 1")"
expect "and names RestoreHistory" "yes" \
  "$(says "closed 1 1 1 2 2 2 none none 1" "WebViewGuest::RestoreHistory")"
expect "a lost back entry is a failure" "fail" \
  "$(verdict "closed 1 1 1 1 2 1 none none 1")"
expect "restored twice is a failure" "fail" \
  "$(verdict "closed 1 1 1 1 2 2 id none 1")"
expect "and names TakeClosed" "yes" \
  "$(says "closed 1 1 1 1 2 2 id none 1" "TakeClosed")"
expect "a private window restored is a failure" "fail" \
  "$(verdict "closed 1 1 1 1 2 2 none id 1")"
expect "and names WhyNotKept" "yes" \
  "$(says "closed 1 1 1 1 2 2 none id 1" "WhyNotKept")"
expect "a private window not kept for another reason is a failure" "fail" \
  "$(verdict "closed 1 1 1 1 2 2 none none 0")"
expect "and says its none was not for being private" "yes" \
  "$(says "closed 1 1 1 1 2 2 none none 0" "not for being private")"
expect "a shell that never ran is a failure" "fail" \
  "$(verdict "closed 0 0 0 0 0 none - - 0")"

echo
echo "the control — asked while open"
expect "nothing restored and step 2 loaded once is the control's pass" "pass" \
  "$(verdict "open 1 0 0 1 1 2 - - 0")"
expect "an open window restored is the control's failure" "fail" \
  "$(verdict "open 1 1 1 1 2 2 - - 0")"
expect "and says the claim then proves nothing" "yes" \
  "$(says "open 1 1 1 1 2 2 - - 0" "proves nothing")"
expect "step 2 never loaded is the control's failure" "fail" \
  "$(verdict "open 1 0 0 1 0 none - - 0")"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the reopen-closed guard reads its log and blames the right end"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
