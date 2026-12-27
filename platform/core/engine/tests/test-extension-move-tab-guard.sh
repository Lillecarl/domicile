#!/usr/bin/env bash
# Tests the verdict of `guard-extension-move-tab.sh`: which readings pass and
# which component a failure blames.
#
# Runs the verdict block from the real guard, and checks that the fixture makes
# the calls the guard reads and logs the lines it looks for.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"
GUARD="$SCRIPTS/guard-extension-move-tab.sh"
MODULE="$SCRIPTS/guard-extension-move-tab.js"
FIXTURE="$SCRIPTS/guard-extension-move-tab-extension"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

BLOCK="$(awk '/^FAILURE=""$/,/^esac$/' "$GUARD")"
[ -n "$BLOCK" ] || {
  echo "no verdict block in $GUARD: its markers moved. Fix this test with it." >&2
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

# Fails when reading $1 is 0 and blames $2.
blames() { # $1 what, $2 MEASURED, $3 what the sentence must contain
  expect "$1 is a failure" "fail" "$(verdict "$2")"
  expect "and blames $3" "yes" "$(says "$2" "$3")"
}

# MEASURED is "<installed> <shown> <moved> <heard> <told> <kept> <back>
# <untold> <closed> <refused> <captured>", each 0 or 1, as the guard's header names them.
echo "the verdict"
expect "a tab moved there and back is the pass" "pass" \
  "$(verdict "1 1 1 1 1 1 1 1 1 1 1")"
blames "a fixture never installed" "0 0 0 0 0 0 0 0 0 0 0" "installer"
blames "a page never heard from" "1 0 0 0 0 0 0 0 0 0 0" "open_url"
blames "a tab that did not move" "1 1 0 0 0 0 0 0 0 0 0" "windows.create"
blames "a missing event" "1 1 1 0 1 1 1 1 1 1 1" "event"
blames "a shell never told" "1 1 1 1 0 1 1 0 1 1 1" "ListMovedBrowserWindow"
blames "a page opened again" "1 1 1 1 1 0 1 1 1 1 1" "mark"
blames "a tab that did not go back" "1 1 1 1 1 1 0 0 0 0 0" "tabs.move"
blames "a shell not told it went back" "1 1 1 1 1 1 1 0 1 1 1" \
  "ListMovedBrowserWindow"
blames "an emptied window left open" "1 1 1 1 1 1 1 1 0 1 1" "windows.onRemoved"
blames "a move into a popup window" "1 1 1 1 1 1 1 1 1 0 1" "control"
blames "a capture left waiting" "1 1 1 1 1 1 1 1 1 1 0" \
  "CopyDomicileViewAfterRedraw"
expect "an empty measurement is a failure" "fail" "$(verdict "")"

echo
echo "the fixture"
has() { # $1 what, $2 fixed string, $3 file
  expect "$1" "yes" "$(grep -qF -- "$2" "$3" && echo yes || echo no)"
}
WORKER="$FIXTURE/background.js"
has "opens the window as Detach Tab does" \
  'windows.create({ state: "maximized", tabId: tab })' "$WORKER"
has "moves the tab back to the end of the desk's window" \
  'tabs.move(tab, { index: -1, windowId: desk })' "$WORKER"
has "is named as the shell looks for it" \
  '"name": "Domicile move-tab guard"' "$FIXTURE/manifest.json"
has "and the shell looks for that name" \
  'FIXTURE = "Domicile move-tab guard"' "$MODULE"
for event in created removed detached attached; do
  has "logs the $event event" "\`heard $event " "$WORKER"
  has "and the guard reads it" "GUARD heard $event " "$GUARD"
done

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the extension-move-tab guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
