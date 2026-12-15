#!/usr/bin/env bash
# Tests which end the <app>-only-in-the-shell guard blames and which results it
# passes.
#
# Runs the verdict block from `guard-app-only-in-shell.sh` itself, not a copy,
# like the other guards' tests. Key cases: a nested page loading fails in
# either mode, and the control passes only when the browser refused the guest.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-app-only-in-shell.sh"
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

verdict() { # $1 MEASURED
  (
    MEASURED="$1" SHELL_SAID="the shell's line" GUEST_SAID="the page's line"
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

says() { # $1 MEASURED, $2 what the sentence must contain
  case "$(
    MEASURED="$1" SHELL_SAID="the shell's line" GUEST_SAID="the page's line"
    eval "$BLOCK"
    echo "$FAILURE"
  )" in
  *"$2"*) echo yes ;;
  *) echo no ;;
  esac
}

SHELL='"GUARD shell element=app interface=defined embed=defined webview=webview webview-interface=defined"'
SHELL_LACKS='"GUARD shell element=app interface=defined embed=defined webview=unknown webview-interface=undefined"'
LACKS='"GUARD guest element=unknown interface=undefined embed=undefined webview=unknown webview-interface=undefined"'
FLAGGED='"GUARD guest element=unknown interface=undefined embed=undefined webview=webview webview-interface=defined"'
HAS_APP='"GUARD guest element=app interface=defined embed=defined webview=unknown webview-interface=undefined"'

# MEASURED is "<gated|open> <shell line> <guest line> nested=<loaded|unloaded>
# refused=<yes|no>".
echo "the claim — gated"
expect "a page with neither element that nests nothing is the pass" "pass" \
  "$(verdict "gated $SHELL $LACKS nested=unloaded refused=no")"
expect "a page that nested one is a failure" "fail" \
  "$(verdict "gated $SHELL $LACKS nested=loaded refused=no")"
expect "and blames the binder" "yes" \
  "$(says "gated $SHELL $LACKS nested=loaded refused=no" "IsAppsOwnDocument")"
expect "a page with <app> is a failure" "fail" \
  "$(verdict "gated $SHELL $HAS_APP nested=unloaded refused=no")"
expect "and names the features" "yes" \
  "$(says "gated $SHELL $HAS_APP nested=unloaded refused=no" "DomicileExternalSurface or DomicileWebView")"
expect "a page with <webview> is a failure" "fail" \
  "$(verdict "gated $SHELL $FLAGGED nested=unloaded refused=no")"
expect "a page that never reported is a failure" "fail" \
  "$(verdict "gated $SHELL  nested=unloaded refused=no")"
expect "and says so" "yes" \
  "$(says "gated $SHELL  nested=unloaded refused=no" "never reported")"
expect "a shell without <webview> is a failure" "fail" \
  "$(verdict "gated $SHELL_LACKS $LACKS nested=unloaded refused=no")"
expect "and blames DomicileShell" "yes" \
  "$(says "gated $SHELL_LACKS $LACKS nested=unloaded refused=no" "DomicileShell")"
expect "a shell that never ran is a failure" "fail" \
  "$(verdict "gated   nested=unloaded refused=no")"

echo
echo "the control — <webview> on everywhere by a flag"
expect "a refused guest is the control's pass" "pass" \
  "$(verdict "open $SHELL $FLAGGED nested=unloaded refused=yes")"
expect "a nested page that loaded is a failure" "fail" \
  "$(verdict "open $SHELL $FLAGGED nested=loaded refused=no")"
expect "and blames the binder" "yes" \
  "$(says "open $SHELL $FLAGGED nested=loaded refused=no" "WebViewGuestHost binder must refuse")"
expect "no refusal is a blunt control" "fail" \
  "$(verdict "open $SHELL $FLAGGED nested=unloaded refused=no")"
expect "and says so" "yes" \
  "$(says "open $SHELL $FLAGGED nested=unloaded refused=no" "blunt")"
expect "a flag that gave no element is a blunt control" "fail" \
  "$(verdict "open $SHELL $LACKS nested=unloaded refused=no")"
expect "the gated pass is not the control's" "fail" \
  "$(verdict "open $SHELL $LACKS nested=unloaded refused=yes")"

[ "$FAILED" -eq 0 ] && echo "all ok"
exit "$FAILED"
