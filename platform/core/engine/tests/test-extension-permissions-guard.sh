#!/usr/bin/env bash
# Tests the verdict of `guard-extension-permissions.sh`: which readings pass
# and which end a failure blames. Also holds the fixture to what the guard
# reads.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"
GUARD="$SCRIPTS/guard-extension-permissions.sh"
FIXTURE="$SCRIPTS/guard-extension-permissions-extension"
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

has() { # $1 file, $2 fixed string
  grep -qF -- "$2" "$1"
}

yes_if() { # a command; prints yes when it succeeds
  "$@" && echo yes || echo no
}

# MEASURED is "<shell, worker ran> <done> <no gesture, no tab refused> <asked>
# <nothing given> <given, removed>".
echo "the claims and their control"
expect "every request answered as it should is the pass" "pass" \
  "$(verdict "11 1 11 11111 11111111 11")"
expect "an engine that never asks blames the missing AskOverride" "yes" \
  "$(says "11 1 11 00000 00000000 00" "never asked")"
for asked in 01111 10111 11011 11101 11110; do
  expect "a permission not asked for ($asked) blames the order" "yes" \
    "$(says "11 1 11 $asked 11111111 11" "ahead of each way")"
done
for nothing in 01111111 10111111 11011111 11101111 11110111 11111011 \
  11111101 11111110; do
  expect "a no that gave something ($nothing) says so" "yes" \
    "$(says "11 1 11 11111 $nothing 11" "WITHOUT A YES")"
done
for given in 00 01 10; do
  expect "a yes that gave nothing ($given) blames the answer" "yes" \
    "$(says "11 1 11 11111 11111111 $given" "OnAskAnswered")"
done
for rules in 01 10; do
  expect "a request Chrome refuses let through ($rules) is a failure" "yes" \
    "$(says "11 1 $rules 11111 11111111 11" "in Chrome's words")"
done

echo
echo "the harness"
for ran in 00 01 10; do
  expect "a shell or worker that never ran ($ran) points at the install" "yes" \
    "$(says "$ran 0 00 00000 00000000 00" "stand-in")"
done
expect "a request never answered is a failure" "yes" \
  "$(says "11 0 11 11111 11111110 11" "never made every request")"
expect "an empty measurement is a failure" "fail" "$(verdict "")"

echo
echo "the fixture and the shell"
for name in no-tab dismissed unclaimed quiet twice accepted again locked \
  locked-meanwhile gone; do
  expect "the worker asks for $name" "yes" \
    "$(yes_if has "$FIXTURE/background.js" "[\"$name\", [")"
  expect "the shell clicks for $name" "yes" \
    "$(yes_if grep -qE ": \"$name\",$" "$SCRIPTS/guard-extension-permissions.js")"
done
expect "alarms and downloads are optional" "yes" \
  "$(yes_if has "$FIXTURE/manifest.json" '"optional_permissions": ["alarms", "downloads"]')"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the extension-permissions guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
