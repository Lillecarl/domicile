#!/usr/bin/env bash
# Tests the verdict of `guard-extension-tab-partition.sh`: which readings pass
# and which end a failure blames. Also holds the fixture to what the guard
# reads.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"
GUARD="$SCRIPTS/guard-extension-tab-partition.sh"
FIXTURE="$SCRIPTS/guard-extension-tab-partition-extension"
SHELL_MODULE="$SCRIPTS/guard-extension-tab-partition.js"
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

# MEASURED is "<ran> <created> <unpartitioned> <created-ran> <app-ran>".
echo "the claim and its control"
expect "the profile's tab with its content script is the pass" "pass" \
  "$(verdict "1 1 1 1 0")"
expect "a tab in the app's partition is a failure" "fail" \
  "$(verdict "1 1 0 0 0")"
expect "and blames RequestWindow" "yes" \
  "$(says "1 1 0 0 0" "WebViewGuest::RequestWindow")"
expect "the profile's tab with no content script is a failure" "fail" \
  "$(verdict "1 1 1 0 0")"
expect "a content script in the app's partition too is a failure" "fail" \
  "$(verdict "1 1 1 1 1")"

echo
echo "the harness"
expect "a worker that never ran is a failure" "fail" "$(verdict "0 0 0 0 0")"
expect "and points at the install" "yes" \
  "$(says "0 0 0 0 0" "compositor stand-in")"
expect "a tabs.create that never answered is a failure" "fail" \
  "$(verdict "1 0 0 0 0")"
expect "an empty measurement is a failure" "fail" "$(verdict "")"

echo
echo "the fixture"
expect "the worker opens the tab with tabs.create" "yes" \
  "$(yes_if has "$FIXTURE/background.js" 'tabs.create({ url: created.href })')"
expect "from the app's page" "yes" \
  "$(yes_if has "$FIXTURE/background.js" 'if (as === "app") {')"
expect "the content script marks the isolated world the worker reads" "yes" \
  "$(has "$FIXTURE/content.js" 'globalThis.guardContentScript = true;' &&
    has "$FIXTURE/background.js" 'globalThis.guardContentScript === true' &&
    echo yes || echo no)"
expect "the shell's page is in a partition of its own" "yes" \
  "$(yes_if has "$SHELL_MODULE" 'app.setAttribute("partition", "persist:guard-app");')"
expect "and the guard reads the lines the fixture and shell print" "yes" \
  "$(has "$GUARD" '"GUARD window as=created partition=none"' &&
    has "$SHELL_MODULE" 'GUARD window as=${as} partition=' &&
    has "$GUARD" '"GUARD content-script as=created ran=true"' &&
    has "$FIXTURE/background.js" 'content-script as=${as} ran=' &&
    echo yes || echo no)"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the extension-tab-partition guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
