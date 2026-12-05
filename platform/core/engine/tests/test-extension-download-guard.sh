#!/usr/bin/env bash
# Tests the verdict of `guard-extension-download.sh`: which readings pass and
# which end a failure blames. Also holds the guard's file names to the
# fixture's.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"
GUARD="$SCRIPTS/guard-extension-download.sh"
FIXTURE="$SCRIPTS/guard-extension-download-extension"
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
    QUIET="quiet.html"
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
    QUIET="quiet.html"
    eval "$BLOCK"
    echo "$FAILURE"
  )" in
  *"$2"*) echo yes ;;
  *) echo no ;;
  esac
}

# MEASURED is "<ran> <started> <quiet-done> <quiet-saved> <asked-saved>".
echo "the claim and its control"
expect "quiet saved and asked held is the pass" "pass" "$(verdict "1 1 1 1 0")"
expect "a quiet download that asked is a failure" "fail" "$(verdict "1 1 0 0 0")"
expect "and blames the confirmation" "yes" \
  "$(says "1 1 0 0 0" "NeedsConfirmation")"
expect "an asked download that saved anyway is a failure" "fail" \
  "$(verdict "1 1 1 1 1")"
expect "and blames the prompt the function sets" "yes" \
  "$(says "1 1 1 1 1" "set_prompt")"
expect "a quiet download saved elsewhere is a failure" "fail" \
  "$(verdict "1 1 1 0 0")"

echo
echo "the harness"
expect "a worker that never ran is a failure" "fail" "$(verdict "0 0 0 0 0")"
expect "and points at the install" "yes" \
  "$(says "0 0 0 0 0" "compositor stand-in")"
expect "downloads that never started are a failure" "fail" \
  "$(verdict "1 0 0 0 0")"
expect "an empty measurement is a failure" "fail" "$(verdict "")"

echo
echo "the fixture"
expect "the quiet download says saveAs false" "yes" \
  "$(grep -qF 'download(tab.url, QUIET, { saveAs: false });' \
    "$FIXTURE/background.js" && echo yes || echo no)"
expect "and the asked one names no saveAs" "yes" \
  "$(grep -qF 'download(tab.url, ASKED, {});' "$FIXTURE/background.js" &&
    echo yes || echo no)"
expect "with the guard's file names" "yes" \
  "$(grep -qF 'const QUIET = "quiet.html";' "$FIXTURE/background.js" &&
    grep -qF 'const ASKED = "asked.html";' "$FIXTURE/background.js" &&
    grep -qF 'readonly QUIET="quiet.html"' "$GUARD" &&
    grep -qF 'readonly ASKED="asked.html"' "$GUARD" && echo yes || echo no)"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the extension-download guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
