#!/usr/bin/env bash
# Tests the verdict of `guard-extension-private-windows.sh`: which readings pass and
# which component a failure blames.
#
# Runs the verdict block from the real guard, and checks that the fixture makes
# the calls the guard reads and logs the lines it looks for.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"
GUARD="$SCRIPTS/guard-extension-private-windows.sh"
MODULE="$SCRIPTS/guard-extension-private-windows.js"
FIXTURE="$SCRIPTS/guard-extension-private-windows-extension"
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

# MEASURED is "<installed> <seen> <named> <popup> <focus>", each
# 0 or 1, as the guard's header names them.
echo "the verdict"
expect "a private window closed, a popup and the focus is the pass" "pass" \
  "$(verdict "1 1 1 1 1")"
blames "a fixture never installed" "0 0 0 0 0" \
  "installer"
blames "private pages never seen" "1 0 1 1 1" \
  "open_url"
blames "a private window left open" "1 1 0 1 1" \
  "windows.remove"
blames "a popup not opened" "1 1 1 0 1" \
  "action.openPopup"
blames "a focus not named once" "1 1 1 1 0" \
  "BroadcastFocus"
expect "an empty measurement is a failure" "fail" "$(verdict "")"

echo
echo "the fixture"
has() { # $1 what, $2 fixed string, $3 file
  expect "$1" "yes" "$(grep -qF -- "$2" "$3" && echo yes || echo no)"
}
WORKER="$FIXTURE/background.js"
has "asks for its popup with no window" 'action.openPopup()' "$WORKER"
has "is named as the shell looks for it" \
  '"name": "Domicile private-windows guard"' "$FIXTURE/manifest.json"
has "and the shell looks for that name" \
  'FIXTURE = "Domicile private-windows guard"' "$MODULE"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the extension-private-windows guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
