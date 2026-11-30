#!/usr/bin/env bash
# Tests the verdict block of `guard-agent-fullscreen.sh`: which side it blames
# and what it passes. The block is read from the real script.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-agent-fullscreen.sh"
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

# A passing run; each case changes one value.
readings() { # $1 NEGATIVE, then NAME=value overrides
  SAW_SHELL=1
  SAW_PAGE=1
  SAW_PRESS=1
  SAW_ENTERED=0
  SAW_REFUSED=1
  ALIVE=1
  WINDOW=1
  OPENED='{"type":"opened","window":"1"}'
  NEGATIVE="$1"
  shift
  for override in "$@"; do
    eval "$override"
  done
}

verdict() {
  (
    readings "$@"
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

blames() { # $1 word, then the args verdict takes
  local word="$1"
  shift
  case "$(readings "$@"; eval "$BLOCK"; echo "$FAILURE")" in
  *"$word"*) echo yes ;;
  *) echo no ;;
  esac
}

echo "a run that never got as far as measuring anything"
expect "no shell is a failure" "fail" "$(verdict 0 SAW_SHELL=0)"
expect "no window is a failure" "fail" "$(verdict 0 WINDOW=)"
expect "no page is a failure" "fail" "$(verdict 0 SAW_PAGE=0)"
expect "a press the page never got is a failure, not a refusal" "fail" \
  "$(verdict 0 SAW_PRESS=0 SAW_REFUSED=0)"
expect "a press the page never got fails the control too" "fail" \
  "$(verdict 1 SAW_PRESS=0 SAW_REFUSED=0 SAW_ENTERED=1)"

echo
echo "the run — an agent's press, the user's focus in the shell"
expect "a refusal with the browser alive is the pass" "pass" "$(verdict 0)"
expect "a dead browser is a failure" "fail" "$(verdict 0 ALIVE=0 SAW_REFUSED=0)"
expect "a dead browser names the guest's check" "yes" \
  "$(blames "CanEnterFullscreenModeForTab" 0 ALIVE=0 SAW_REFUSED=0)"
expect "fullscreen on an agent's press is a failure" "fail" \
  "$(verdict 0 SAW_ENTERED=1 SAW_REFUSED=0)"
expect "a request neither granted nor refused is a failure" "fail" \
  "$(verdict 0 SAW_REFUSED=0)"

echo
echo "the control — a person's press"
expect "fullscreen on a person's press is the pass" "pass" \
  "$(verdict 1 SAW_ENTERED=1 SAW_REFUSED=0)"
expect "a person's press refused is a failure" "fail" "$(verdict 1)"
expect "a person's press with no fullscreen is a failure" "fail" \
  "$(verdict 1 SAW_REFUSED=0)"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the agent-fullscreen guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
