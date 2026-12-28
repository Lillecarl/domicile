#!/usr/bin/env bash
# Tests the verdict of `guard-worker-open-window.sh`: which readings pass and
# which end a failure blames.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"
GUARD="$SCRIPTS/guard-worker-open-window.sh"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

BLOCK="$(awk '/^FAILURE=""$/,/^esac$/' "$GUARD")"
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

# Whether the failure message contains `$2`, i.e. blames the right end.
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

# MEASURED is "<both notified> <the app's address in an app window> <the other
# in a browser window> <both pages ran> <both given to the worker>".
echo "the claim"
expect "all five is the pass" "pass" "$(verdict "1 1 1 1 1")"
expect "pages in no window of the desk blame the patch" "yes" \
  "$(says "1 0 0 1 1" "patch 0472")"
expect "a click that opens nothing blames the refusal" "yes" \
  "$(says "1 0 0 0 0" "refused")"
expect "an app's address in a browser window blames the scope" "yes" \
  "$(says "1 0 1 1 1" "InAppScope")"
expect "another address in no browser window blames the scope" "yes" \
  "$(says "1 1 0 1 1" "InAppScope")"
expect "a worker given no page blames the answer" "yes" \
  "$(says "1 1 1 1 0" "must return the page")"

echo
echo "the harness"
expect "a worker that never notified blames the harness" "yes" \
  "$(says "0 0 0 0 0" "harness")"
expect "an empty measurement is a failure" "fail" "$(verdict "")"

echo
echo "the fixture"
SERVER="$SCRIPTS/guard-notification-window-server.py"
for address in 'inside: "/app/opened"' 'outside: "/opened"'; do
  expect "its worker opens $address" "yes" \
    "$(grep -qF "$address" "$SERVER" && echo yes || echo no)"
done

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the worker window guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
