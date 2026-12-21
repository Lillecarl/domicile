#!/usr/bin/env bash
# Tests the verdict of `guard-click-activates-tab.sh`: which readings pass and
# which component a failure blames.
#
# Runs the verdict block from the real guard. Key cases: a press answered with
# the page before, into a page an agent had focused or back into the other, is
# the failure the guard exists for, and an answer after the shell's spell, or
# an agent's focus that already found its page active, proves nothing either
# way.
#
# Also checks what the guard cannot check at runtime: the fixture asks as
# Bitwarden does, and badges its action only once it listens.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"
GUARD="$SCRIPTS/guard-click-activates-tab.sh"
FIXTURE="$SCRIPTS/guard-click-activates-tab-extension"
SHELL_MODULE="$SCRIPTS/guard-click-activates-tab.js"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

BLOCK="$(awk '/^FAILURE=""$/,/^esac$/' "$GUARD")"
[ -n "$BLOCK" ] || {
  echo "no verdict block in $GUARD — its markers moved. Fix this test with it." >&2
  exit 1
}

# The values the block's sentences quote.
AGENT_ACTIVE=1
AGENT_TAB=2
PRESS_ACTIVE=1
BACK_ACTIVE=2
BACK_TAB=1
LOADS=2
OPENED="{}"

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

# Prints pass, fail or neither. Sentences are not compared, since they change.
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

# Whether the failure message contains `$2`, i.e. blames the right component.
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

# MEASURED is "<shell ran> <installed> <loads> <loaded before the spell>
# <agent focused> <control sharp> <pressed> <pressed back> <covered> <active>
# <back>".
echo "the claim"
expect "every reading in place is the pass" "pass" \
  "$(verdict "1 1 2 1 1 1 1 1 1 1 1")"
expect "the page before answered after an agent's focus is a failure" "fail" \
  "$(verdict "1 1 2 1 1 1 1 1 1 0 1")"
expect "and says the page an agent had focused was not the active tab" "yes" \
  "$(says "1 1 2 1 1 1 1 1 1 0 1" "AN AGENT HAD FOCUSED WAS NOT THE ACTIVE TAB")"
expect "the page before answered on the press back is a failure" "fail" \
  "$(verdict "1 1 2 1 1 1 1 1 1 1 0")"
expect "and says the pressed page was not the active tab" "yes" \
  "$(says "1 1 2 1 1 1 1 1 1 1 0" "THE PRESSED PAGE WAS NOT THE ACTIVE TAB")"

echo
echo "readings that prove nothing"
expect "an answer after the spell is a failure, even a matching one" "fail" \
  "$(verdict "1 1 2 1 1 1 1 1 0 1 1")"
expect "and says it proves nothing" "yes" \
  "$(says "1 1 2 1 1 1 1 1 0 1 1" "proves nothing")"
expect "an agent's focus that found its page already active is a failure" "fail" \
  "$(verdict "1 1 2 1 1 0 1 1 1 1 1")"
expect "and says the control is not sharp" "yes" \
  "$(says "1 1 2 1 1 0 1 1 1 1 1" "not sharp")"
expect "a press back that focused nothing is a failure" "fail" \
  "$(verdict "1 1 2 1 1 1 1 0 0 0 0")"
expect "a person's press that focused nothing is a failure" "fail" \
  "$(verdict "1 1 2 1 1 1 0 1 0 0 1")"
expect "an agent's press that focused nothing is a failure" "fail" \
  "$(verdict "1 1 2 1 0 0 1 1 1 0 1")"
expect "a spell before both pages loaded is a failure" "fail" \
  "$(verdict "1 1 2 0 1 1 1 1 1 1 1")"
expect "one page reported is a failure" "fail" \
  "$(verdict "1 1 1 0 0 0 0 0 0 0 0")"
expect "a fixture never installed is a failure" "fail" \
  "$(verdict "1 0 0 0 0 0 0 0 0 0 0")"
expect "a shell that never ran is a failure" "fail" \
  "$(verdict "0 0 0 0 0 0 0 0 0 0 0")"
expect "an empty measurement is a failure" "fail" "$(verdict "")"

echo
echo "the fixture"
expect "its worker asks for the current window's active tab, as Bitwarden does" "yes" \
  "$(grep -qF 'query({ active: true, windowId: windows.WINDOW_ID_CURRENT })' \
    "$FIXTURE/background.js" && echo yes || echo no)"
expect "its content script asks as a field takes focus" "yes" \
  "$(grep -qF 'addEventListener("focusin"' "$FIXTURE/content.js" &&
    echo yes || echo no)"
LISTENS="$(grep -n 'runtime.onMessage.addListener' "$FIXTURE/background.js" | cut -d: -f1)"
BADGES="$(grep -n 'action.setBadgeText({ text: "on" })' "$FIXTURE/background.js" | cut -d: -f1)"
expect "it badges its action once it listens" "yes" \
  "$([ -n "$LISTENS" ] && [ -n "$BADGES" ] && [ "$BADGES" -gt "$LISTENS" ] &&
    echo yes || echo no)"
NAME="$(sed -n 's/^ *"name": "\([^"]*\)",$/\1/p' "$FIXTURE/manifest.json")"
expect "and the shell waits for that badge on the fixture by its name" "yes" \
  "$([ -n "$NAME" ] && grep -qF "const FIXTURE = \"$NAME\";" "$SHELL_MODULE" &&
    grep -qF 'extension.badgeText === "on"' "$SHELL_MODULE" &&
    echo yes || echo no)"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the click-activates-tab guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
