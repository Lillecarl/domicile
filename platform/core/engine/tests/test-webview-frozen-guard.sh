#!/usr/bin/env bash
# Tests how `guard-webview-frozen.sh` reads the engine's log and which results
# it passes.
#
# Runs the guard's own reading and verdict blocks, not copies. Key cases:
#
#   - Each step reads the page's last state before it.
#   - An empty box at the freezing step is not laid out.
#   - A frozen page still visible fails, and names the setter's route.
#   - An unfrozen page still hidden fails.
#   - A missing `frozen` property fails, and names the patch.
#   - The control passes only on a page visible throughout.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-webview-frozen.sh"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

READING="$(awk '/^STATES="\$\(awk/,/"\$ENGINE_LOG" 2>\/dev\/null\)"$/' "$GUARD")"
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

# Writes a log with one console line per argument, as the engine logs them.
log() { # lines...
  for line in "$@"; do
    printf '[1:1:INFO:CONSOLE(7)] "GUARD %s", source: http://127.0.0.1:9/page (7)\n' "$line"
  done >"$WORK/engine.log"
}

reads() { # lines...
  log "$@"
  (
    ENGINE_LOG="$WORK/engine.log"
    eval "$READING"
    echo "$STATES"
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
expect "the property, the state before each step, and the box" \
  "1 visible hidden visible 1" \
  "$(reads state=hidden attached property=yes state=visible "freezing 1024x768" \
    state=hidden thawing state=visible done)"
expect "a view without frozen reads no property" \
  "0 visible visible visible 1" \
  "$(reads state=visible attached property=no "freezing 1024x768" thawing done)"
expect "an empty box is not laid out" \
  "1 hidden hidden hidden 0" \
  "$(reads state=hidden attached property=yes "freezing 0x0" thawing done)"
expect "a state after the last step does not count" \
  "1 visible hidden hidden 1" \
  "$(reads state=visible property=yes "freezing 800x600" state=hidden thawing \
    done state=visible)"
expect "a log with no states reads none" \
  "1 none none none 1" \
  "$(reads property=yes "freezing 800x600" thawing done)"
expect "a log with no steps reads none for each" \
  "0 none none none 0" "$(reads state=visible state=hidden)"

# MEASURED is "<mode> <shell> <page> <steps> <property> <before> <frozen>
# <after> <laid-out>".
echo
echo "the claim — frozen, then unfrozen"
expect "visible, hidden, visible and laid out is the pass" "pass" \
  "$(verdict "frozen 1 1 1 1 visible hidden visible 1")"
expect "a frozen page still visible is a failure" "fail" \
  "$(verdict "frozen 1 1 1 1 visible visible visible 1")"
expect "and names the setter's route" "yes" \
  "$(says "frozen 1 1 1 1 visible visible visible 1" "FrozenChanged")"
expect "an unfrozen page still hidden is a failure" "fail" \
  "$(verdict "frozen 1 1 1 1 visible hidden hidden 1")"
expect "and names unfreezing" "yes" \
  "$(says "frozen 1 1 1 1 visible hidden hidden 1" "UNFROZEN")"
expect "no frozen property is a failure" "fail" \
  "$(verdict "frozen 1 1 1 0 visible visible visible 1")"
expect "and names the patch" "yes" \
  "$(says "frozen 1 1 1 0 visible visible visible 1" "0350")"
expect "an empty box is a failure" "fail" \
  "$(verdict "frozen 1 1 1 1 visible hidden visible 0")"
expect "and says the page was out of the viewport" "yes" \
  "$(says "frozen 1 1 1 1 visible hidden visible 0" "viewport")"
expect "a page hidden before freezing is a failure" "fail" \
  "$(verdict "frozen 1 1 1 1 hidden hidden visible 1")"
expect "and says the steps then mean nothing" "yes" \
  "$(says "frozen 1 1 1 1 hidden hidden visible 1" "say nothing")"
expect "steps that never ran are a failure" "fail" \
  "$(verdict "frozen 1 1 0 0 none none none 0")"
expect "and blame the attach" "yes" \
  "$(says "frozen 1 1 0 0 none none none 0" "AttachWindowTo")"
expect "a page that never loaded is a failure" "fail" \
  "$(verdict "frozen 1 0 0 0 none none none 0")"
expect "a shell that never ran is a failure" "fail" \
  "$(verdict "frozen 0 0 0 0 none none none 0")"
expect "a page that never said its state is a failure" "fail" \
  "$(verdict "frozen 1 1 1 1 none none none 1")"

echo
echo "the control — the same steps without frozen"
expect "visible throughout is the control's pass" "pass" \
  "$(verdict "control 1 1 1 1 visible visible visible 1")"
expect "a control page that went hidden is a failure" "fail" \
  "$(verdict "control 1 1 1 1 visible hidden visible 1")"
expect "and says the claim then means nothing" "yes" \
  "$(says "control 1 1 1 1 visible hidden visible 1" "says nothing")"
expect "a control without the property is a failure too" "fail" \
  "$(verdict "control 1 1 1 0 visible visible visible 1")"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the frozen-webview guard reads its log and blames the right end"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
