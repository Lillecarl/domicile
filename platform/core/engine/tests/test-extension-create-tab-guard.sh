#!/usr/bin/env bash
# Tests the verdict of `guard-extension-create-tab.sh`: which readings pass
# and which end a failure blames. Also holds the fixture to what the guard
# reads.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"
GUARD="$SCRIPTS/guard-extension-create-tab.sh"
FIXTURE="$SCRIPTS/guard-extension-create-tab-extension"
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

# MEASURED is "<ran> <done> <index, opener, pinned, split> <blank> <new in
# front, asked behind> <updated> <javascript, untrusted, devtools refused>".
echo "the claims and their control"
expect "every call answered as it should is the pass" "pass" \
  "$(verdict "1 1 1111 1 11 1 111")"
for placed in 0111 1011 1101 1110; do
  expect "a refused placement ($placed) blames the desk's function" "yes" \
    "$(says "1 1 $placed 1 1 111" "DeskTabsCreateFunction")"
done
expect "a refused call with no address is a failure" "fail" \
  "$(verdict "1 1 1111 0 11 1 111")"
for front in 01 10; do
  expect "a tab in the wrong place ($front) blames Activate" "yes" \
    "$(says "1 1 1111 1 $front 1 111" "DomicileWindowController::Activate")"
done
expect "a refused tabs.update is a failure" "fail" \
  "$(verdict "1 1 1111 1 11 0 111")"
for refused in 011 101 110; do
  expect "an address let through ($refused) blames the address check" "yes" \
    "$(says "1 1 1111 1 11 1 $refused" "PrepareURLForNavigation")"
done

echo
echo "the harness"
expect "a worker that never ran points at the install" "yes" \
  "$(says "0 0 0000 0 11 0 000" "compositor stand-in")"
expect "a call that never answered is a failure" "fail" \
  "$(verdict "1 0 1111 1 11 1 000")"
expect "an empty measurement is a failure" "fail" "$(verdict "")"

echo
echo "the fixture"
for call in \
  'create("index", { index: 0, url })' \
  'create("opener", { openerTabId: id, url })' \
  'create("pinned", { pinned: true, url })' \
  'create("split", { splitWithTabId: id, url })' \
  'create("no-url", {})' \
  'create("javascript", { index: 0, url: "javascript:void 0" })' \
  'url: "chrome-untrusted://terminal/"'; do
  expect "the worker calls $call" "yes" \
    "$(yes_if has "$FIXTURE/background.js" "$call")"
done

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the extension-create-tab guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
