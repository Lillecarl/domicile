#!/usr/bin/env bash
# Tests the verdict of `guard-extension-events.sh`: which readings pass and
# which component a failure blames.
#
# Runs the verdict block from the real guard, and checks that the fixture logs
# the lines the guard looks for.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"
GUARD="$SCRIPTS/guard-extension-events.sh"
MODULE="$SCRIPTS/guard-extension-events.js"
FIXTURE="$SCRIPTS/guard-extension-events-extension"
SERVER="$SCRIPTS/guard-extension-events-server.py"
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

# MEASURED is "<installed> <shown> <icon> <sound> <changed> <opened> <active>
# <removed> <options> <closed>", each 0 or 1, as the guard's header names them.
echo "the verdict"
expect "every event heard once is the pass" "pass" \
  "$(verdict "1 1 1 1 1 1 1 1 1 1")"
blames "a fixture never installed" "0 0 0 0 0 0 0 0 0 0" "installer"
blames "a page never heard to open" "1 0 0 0 0 0 0 0 0 0" "open_url"
blames "an icon never heard" "1 1 0 1 1 1 1 1 1 1" "icon"
blames "a sound never heard" "1 1 1 0 1 1 1 1 1 1" "tone"
blames "a change never heard" "1 1 1 1 0 1 1 1 1 1" "zoom"
blames "an opener never heard" "1 1 1 1 1 0 1 1 1 1" "onCreatedNavigationTarget"
blames "an active tab never heard" "1 1 1 1 1 1 0 1 1 1" "active tab"
blames "a closing never heard" "1 1 1 1 1 1 1 0 1 1" "closing"
blames "an options page not on the desk" "1 1 1 1 1 1 1 1 0 0" \
  "DeskRuntimeOpenOptionsPageFunction"
blames "an options page left open" "1 1 1 1 1 1 1 1 1 0" "OnExtensionUnloaded"
expect "an empty measurement is a failure" "fail" "$(verdict "")"

echo
echo "the fixture"
has() { # $1 what, $2 fixed string, $3 file
  expect "$1" "yes" "$(grep -qF -- "$2" "$3" && echo yes || echo no)"
}
WORKER="$FIXTURE/background.js"
has "is named as the shell looks for it" \
  '"name": "Domicile extension-events guard"' "$FIXTURE/manifest.json"
has "and the shell looks for that name" \
  'FIXTURE = "Domicile extension-events guard"' "$MODULE"
has "opens its options page as a tab" '"open_in_tab": true' \
  "$FIXTURE/manifest.json"
has "plays the page's own tone" "guardPlay" "$WORKER"
has "and the page has it" "guardPlay" "$SERVER"
for event in created removed activated focus icon audible muted zoom grouped \
  opened; do
  has "hears $event" "heard(\`$event " "$WORKER"
  has "and the guard reads it" "\"$event " "$GUARD"
done

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the extension-events guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
