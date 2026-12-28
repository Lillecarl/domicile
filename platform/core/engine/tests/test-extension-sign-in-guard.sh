#!/usr/bin/env bash
# Tests the verdict of `guard-extension-sign-in.sh`: which readings pass and
# which end a failure blames.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"
GUARD="$SCRIPTS/guard-extension-sign-in.sh"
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

# MEASURED is "<the page ran> <its window listed> <the call answered> <the
# window went> <a closed window failed the call>".
echo "the claim"
expect "all five is the pass" "pass" "$(verdict "1 1 1 1 1")"
expect "a page in no window of the desk blames the patch" "yes" \
  "$(says "1 0 0 0 0" "patch 0473")"
expect "even when the call answered" "yes" "$(says "1 0 1 0 0" "patch 0473")"
expect "a call that never answers blames the page or the flow" "yes" \
  "$(says "1 1 0 0 0" "GUARD seen")"
expect "a window that stays blames the close" "yes" \
  "$(says "1 1 1 0 0" "CloseSignIn")"
expect "a closed window that fails nothing is a failure" "fail" \
  "$(verdict "1 1 1 1 0")"

echo
echo "the harness"
expect "a page that never loaded blames the fixture" "yes" \
  "$(says "0 0 0 0 0" "fixture was not installed")"
expect "an empty measurement is a failure" "fail" "$(verdict "")"

echo
echo "the engine"
WINDOWS="$ROOT/platform/core/engine/src/chrome/browser/domicile/domicile_browser_windows.cc"
expect "a sign-in opens at the size the guard reads" "yes" \
  "$(grep -qF 'kSignInSize(500, 700)' "$WINDOWS" &&
    grep -qF 'size=500x700' "$GUARD" && echo yes || echo no)"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the sign-in guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
