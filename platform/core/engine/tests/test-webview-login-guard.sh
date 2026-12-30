#!/usr/bin/env bash
# Which end the login guard blames, and which runs it calls a pass.
#
# The unit is the verdict block in `guard-webview-login.sh`, run out of
# the real script rather than copied, so a rewrite that moves it fails here.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-webview-login.sh"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

BLOCK="$(awk '/^FAILURE=""$/,/^fi$/' "$GUARD")"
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

# A positive run in which everything is true; each case changes one reading.
# Prints the verdict, then the failing sentence.
run_block() { # $1 NEGATIVE, then NAME=value overrides
  (
    SAW_SHELL=1
    FOUND=1
    FILLED=1
    HEARD_USERNAME=1
    HEARD_PASSWORD=1
    HEARD_OTHERS=0
    COMPONENTS_FILLED=1
    HEARD_COMPONENTS_USERNAME=1
    HEARD_COMPONENTS_PASSWORD=1
    MOVED=1
    UNFRAMED=1
    HEARD_LATE=0
    SHADOWED=1
    HEARD_SHADOW=1
    REFUSED_HTTP=1
    REPLACED=1
    REMOVED=1
    STOPPED=1
    CRASHED=1
    ASKED=1
    UNANSWERED=0
    LOGIN_VISITS=0
    SITE_VISITS=1
    FORM_ASKS=0
    PAGE_ASKS=1
    NEGATIVE="$1"
    [ "$NEGATIVE" = "1" ] && ASKED=0 && UNANSWERED=1 && LOGIN_VISITS="" &&
      SITE_VISITS=""
    shift
    for override in "$@"; do
      eval "$override"
    done
    eval "$BLOCK"
    if [ -n "$PASSED" ]; then
      echo "pass"
    elif [ -n "$FAILURE" ]; then
      echo "fail"
    else
      echo "neither"
    fi
    echo "$FAILURE"
  )
}

verdict() {
  run_block "$@" | head -1
}

blames() { # $1 word, then the args verdict takes
  local word="$1"
  shift
  case "$(run_block "$@" | tail -n +2)" in
  *"$word"*) echo yes ;;
  *) echo no ;;
  esac
}

echo "the page's own login"
expect "a shell that never ran is a failure" "fail" "$(verdict 0 SAW_SHELL=0)"
expect "and blames the harness" "yes" "$(blames "harness" 0 SAW_SHELL=0)"
expect "a form not found is a failure" "fail" "$(verdict 0 FOUND=0)"
expect "and names the agent's patch" "yes" "$(blames "patch 0401" 0 FOUND=0)"
expect "a fill refused is a failure" "fail" "$(verdict 0 FILLED=0)"
expect "a password the page never heard is a failure" "fail" \
  "$(verdict 0 HEARD_PASSWORD=0)"
expect "filling another field is a failure" "fail" "$(verdict 0 HEARD_OTHERS=1)"
expect "and names FindLoginFields" "yes" \
  "$(blames "FindLoginFields" 0 HEARD_OTHERS=1)"
expect "a form of web components not filled is a failure" "fail" \
  "$(verdict 0 COMPONENTS_FILLED=0)"
expect "and names what looks in shadow trees" "yes" \
  "$(blames "MatchesInShadowTrees" 0 COMPONENTS_FILLED=0)"
expect "a web component that never heard its password is a failure" "fail" \
  "$(verdict 0 HEARD_COMPONENTS_PASSWORD=0)"
expect "filling another site's page is a failure" "fail" "$(verdict 0 MOVED=0)"
expect "filling the page around a frame that went is a failure" "fail" \
  "$(verdict 0 UNFRAMED=0)"
expect "a page hearing a login for another is a failure" "fail" \
  "$(verdict 0 HEARD_LATE=1)"
expect "and names FillLogin" "yes" "$(blames "WebViewGuest::FillLogin" 0 MOVED=0)"
expect "a username in a shadow tree not filled is a failure" "fail" \
  "$(verdict 0 SHADOWED=0)"
expect "one the page never heard is a failure" "fail" \
  "$(verdict 0 HEARD_SHADOW=0)"
expect "and names what reads the form" "yes" \
  "$(blames "FindInputs" 0 SHADOWED=0)"

echo
echo "the engine's login form"
expect "the extension's login is the pass" "pass" "$(verdict 0)"
expect "an http address taken is a failure" "fail" "$(verdict 0 REFUSED_HTTP=0)"
expect "a replaced ask left waiting is a failure" "fail" \
  "$(verdict 0 REPLACED=0)"
expect "a removed page's call left waiting is a failure" "fail" \
  "$(verdict 0 REMOVED=0)"
expect "and names what answers it" "yes" \
  "$(blames "RejectUnanswered" 0 REMOVED=0)"
expect "a stopped ask left waiting is a failure" "yes" \
  "$(blames "DidStopLoading" 0 STOPPED=0)"
expect "a crashed page's ask left waiting is a failure" "yes" \
  "$(blames "PrimaryMainFrameRenderProcessGone" 0 CRASHED=0)"
expect "no login is a failure" "fail" "$(verdict 0 ASKED=0 UNANSWERED=1)"
expect "and names the interceptor" "yes" \
  "$(blames "LoginPageInterceptorFor" 0 ASKED=0)"
expect "a visit of the form is a failure" "fail" "$(verdict 0 LOGIN_VISITS=1)"
expect "a history never read is a failure" "fail" \
  "$(verdict 0 LOGIN_VISITS= SITE_VISITS=)"
expect "and blames the harness" "yes" \
  "$(blames "the harness" 0 LOGIN_VISITS= SITE_VISITS=)"
expect "a connection to the form's address is a failure" "fail" \
  "$(verdict 0 FORM_ASKS=1)"
expect "and names what stops it" "yes" \
  "$(blames "ShouldPreconnectNavigation" 0 FORM_ASKS=1)"
expect "a net log without the page is a failure" "fail" \
  "$(verdict 0 PAGE_ASKS=0)"

echo
echo "the control run -- no extension"
expect "no answer is the pass" "pass" "$(verdict 1)"
expect "an answer is the control's failure" "fail" "$(verdict 1 UNANSWERED=0)"
expect "the control's page is filled too" "fail" "$(verdict 1 FILLED=0)"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the login guard's verdict names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) blamed the wrong end" >&2
exit 1
