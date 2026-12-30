#!/usr/bin/env bash
# Checks that a shell fills a page's login form, and gets a login a password
# manager's extension fills in one of the engine's own.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-webview-login.sh /build/chromium/src
#
# - `loginForm()` finds the username and password of the page at /login, whose
#   http address it must not name, and `fillLogin()` fills only those two,
#   which the page hears. A username in a component's shadow tree is found by
#   the form around the component.
# - Both do so for the form at /login-components, whose username is in a web
#   component's open shadow root and whose password is in a closed one inside
#   it.
# - A login is filled only in the document its form was found in: not in another
#   site's page the view went to, nor in the page around a frame that is gone.
# - `askForLogin()` refuses an http address, answers null once a newer ask
#   replaces it, and serves its form at an address no server has. The
#   extension in `guard-webview-login-extension/` fills that form, and the
#   shell gets what it filled.
# - An ask answers null once its form's load is stopped, and once its form's
#   page crashes.
# - A call a removed `<webview>` had not answered is rejected. One left with no
#   answer kills the shell.
# - The form's address is not in the profile's history, where the page's is.
# - The engine never connects to the form's address, which would tell the
#   network which app is being signed in to. Its net log names the page's.
# - Headless: nothing here is read from the screen.
# - Control (`NEGATIVE=1`): the same without the extension. The ask must go
#   unanswered, or the positive run's login proves nothing.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-last-words.sh
. "$SCRIPTS/lib-last-words.sh"
# shellcheck source=platform/core/engine/scripts/lib-ports.sh
. "$SCRIPTS/lib-ports.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-webview-login: no path to chromium/src was given"
  exit 1
fi

NEGATIVE="${NEGATIVE:-0}"
EXTENSION=()
[ "$NEGATIVE" = "1" ] ||
  EXTENSION=("--load-extension=$SCRIPTS/guard-webview-login-extension")

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-webview-login-broker}"
PROFILE="${PROFILE:-/tmp/domicile-webview-login-profile}"
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"
FOR_SECONDS="${FOR_SECONDS:-90}"

# A run and its control keep separate logs so a failure can compare them.
WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-webview-login$WHICH-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-webview-login$WHICH-http.log}"
NET_LOG="${NET_LOG:-/tmp/domicile-webview-login$WHICH-net.json}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-webview-login: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-webview-login: no python3, and the page in the window is served by one"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. The page a browser window shows.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-webview-guest-page.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-webview-login: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-webview-login: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}
SUBJECT="http://127.0.0.1:$PORT/login"
# Another site to the browser, from the same server.
ELSEWHERE="http://localhost:$PORT/login"
FRAMED="http://127.0.0.1:$PORT/login-framed"
SHADOW="http://127.0.0.1:$PORT/login-shadow"
COMPONENTS="http://127.0.0.1:$PORT/login-components"

# 2. The engine, showing the shell module as a domicile:// document.
rm -f "$ENGINE_LOG" "$NET_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?src=$SUBJECT&elsewhere=$ELSEWHERE&framed=$FRAMED&shadow=$SHADOW&components=$COMPONENTS" \
  --host-resolver-rules="MAP localhost 127.0.0.1" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-login.js" \
  --disable-features=DisableLoadExtensionCommandLineSwitch \
  ${EXTENSION[@]+"${EXTENSION[@]}"} \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --log-net-log="$NET_LOG" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
ENGINE=$!
STARTED+=("$ENGINE")

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG" ||
  echo "the shell page never ran" >&2
for _ in $(seq 1 "$TRIES"); do
  grep -qE "GUARD (asked|unanswered|never-loaded|threw)" "$ENGINE_LOG" \
    2>/dev/null && break
  sleep 0.25
done
# The extension reads the history a few seconds after it fills the form.
[ "$NEGATIVE" = "1" ] || wait_for_line 60 "GUARD visits" "$ENGINE_LOG" ||
  echo "the extension never read the history" >&2
# The net log is written out as the engine exits.
kill "$ENGINE" 2>/dev/null
for _ in $(seq 1 80); do
  kill -0 "$ENGINE" 2>/dev/null || break
  sleep 0.25
done

saw() { # $1 pattern
  grep -qF "$1" "$ENGINE_LOG" && echo 1 || echo 0
}
heard() { # $1 field
  grep -o "GUARD page-heard input $1=" "$ENGINE_LOG" | wc -l
}

SAW_SHELL=$(saw "GUARD shell-loaded")
FOUND=$(saw "GUARD found username=true password=true url=.")
FILLED=$(saw "GUARD filled=true")
HEARD_USERNAME=$(saw "GUARD page-heard input user=alex")
HEARD_PASSWORD=$(saw 'GUARD page-heard change secret=pä$$ <1>')
HEARD_OTHERS=$(($(heard search) + $(heard step) + $(heard remark)))
COMPONENTS_FILLED=$(saw "GUARD components found=true filled=true.")
HEARD_COMPONENTS_USERNAME=$(saw "GUARD page-heard input inner-user=inner alex")
HEARD_COMPONENTS_PASSWORD=$(saw "GUARD page-heard change inner-secret=inner pass")
MOVED=$(saw "GUARD moved found=true filled=false.")
UNFRAMED=$(saw "GUARD unframed found=true filled=false.")
HEARD_LATE=$(grep -c "GUARD page-heard [a-z]* [a-z]*=late" "$ENGINE_LOG")
SHADOWED=$(saw "GUARD shadow username=true filled=true")
HEARD_SHADOW=$(saw "GUARD page-heard input user=shadowed")
REFUSED_HTTP=$(saw "GUARD bad-address name=TypeError")
REPLACED=$(saw "GUARD replaced login=null")
REMOVED=$(saw "GUARD removed loginForm=InvalidStateError \
fillLogin=InvalidStateError askForLogin=InvalidStateError \
elementAt=InvalidStateError.")
STOPPED=$(saw "GUARD ended stopped=null ")
CRASHED=$(grep -c "GUARD ended .* crashed=null\." "$ENGINE_LOG")
ASKED=$(saw 'GUARD asked username=alex password=pä$$ <1>.')
UNANSWERED=$(saw "GUARD unanswered")
LOGIN_VISITS="$(grep -o 'GUARD visits login=[0-9]*' "$ENGINE_LOG" | head -1 | cut -d= -f2)"
FORM_ASKS="$(grep -oF '"url":"https://mail.example' "$NET_LOG" | wc -l)"
PAGE_ASKS="$(grep -oF "\"url\":\"$SUBJECT" "$NET_LOG" | wc -l)"
SITE_VISITS="$(grep -o 'GUARD visits .*site=[0-9]*' "$ENGINE_LOG" | head -1 | sed 's/.*site=//')"

echo
echo "shell=$SAW_SHELL found=$FOUND filled=$FILLED"
echo "the page heard username=$HEARD_USERNAME password=$HEARD_PASSWORD \
others=$HEARD_OTHERS (want 0)"
echo "web components' form filled=$COMPONENTS_FILLED \
heard username=$HEARD_COMPONENTS_USERNAME password=$HEARD_COMPONENTS_PASSWORD"
echo "refused on another site=$MOVED after its frame went=$UNFRAMED \
heard late=$HEARD_LATE (want 0)"
echo "filled across a shadow tree=$SHADOWED heard=$HEARD_SHADOW"
echo "http refused=$REFUSED_HTTP replaced=$REPLACED removed=$REMOVED asked=$ASKED \
unanswered=$UNANSWERED"
echo "null once stopped=$STOPPED once crashed=$CRASHED"
echo "visits of the form=${LOGIN_VISITS:-?} (want 0) of the page=${SITE_VISITS:-?}"
echo "asks of the network for the form=$FORM_ASKS (want 0) for the page=$PAGE_ASKS"
echo

# The verdict. `platform/core/engine/tests/test-webview-login-guard.sh` runs this block.
FAILURE=""
PASSED=""
if [ "$SAW_SHELL" != "1" ]; then
  FAILURE="the shell page never ran: the harness did not load the module, or \
it threw"
elif [ "$FOUND" != "1" ]; then
  FAILURE="loginForm() did not find the page's username and password with no \
address: PageLoginAgent::Find (patch 0401 attaches it), or \
WebViewGuest::FindLogin named an http page's address"
elif [ "$FILLED" != "1" ] || [ "$HEARD_USERNAME" != "1" ] ||
  [ "$HEARD_PASSWORD" != "1" ]; then
  FAILURE="fillLogin() did not fill the page's username and password, or the \
page did not hear it: PageLoginAgent::Fill"
elif [ "$HEARD_OTHERS" != "0" ]; then
  FAILURE="fillLogin() filled a field that is not the login's: \
FindLoginFields picked the wrong ones"
elif [ "$COMPONENTS_FILLED" != "1" ] ||
  [ "$HEARD_COMPONENTS_USERNAME" != "1" ] ||
  [ "$HEARD_COMPONENTS_PASSWORD" != "1" ]; then
  FAILURE="a login form in web components' shadow trees was not found or not \
filled: PageLoginAgent's FindInputs must ask MatchesInShadowTrees for the \
inputs"
elif [ "$MOVED" != "1" ] || [ "$UNFRAMED" != "1" ] ||
  [ "$HEARD_LATE" != "0" ]; then
  FAILURE="fillLogin() filled a document its form was not found in, or the \
harness could not show one: WebViewGuest::FillLogin, whose connection \
PrimaryPageChanged and PageLoginAgent::DidCreateNewDocument end"
elif [ "$SHADOWED" != "1" ] || [ "$HEARD_SHADOW" != "1" ]; then
  FAILURE="fillLogin() did not fill a username in a shadow tree whose password \
is outside it: FindInputs in page_login_agent.cc read the two as two forms"
elif [ "$REFUSED_HTTP" != "1" ]; then
  FAILURE="askForLogin() took an http address: \
HTMLWebViewElement::askForLogin must throw a TypeError"
elif [ "$REPLACED" != "1" ]; then
  FAILURE="an ask a newer one replaced did not answer null: \
WebViewGuest::AskForLogin"
elif [ "$REMOVED" != "1" ]; then
  FAILURE="a call a removed <webview> had not answered was not rejected: \
HTMLWebViewElement must bind its answer with RejectUnanswered"
elif [ "$STOPPED" != "1" ]; then
  FAILURE="an ask whose form's load was stopped was never answered: \
WebViewGuest::DidStopLoading"
elif [ "$CRASHED" != "1" ]; then
  FAILURE="an ask whose form's page crashed was never answered: \
WebViewGuest::PrimaryMainFrameRenderProcessGone"
elif [ "$PAGE_ASKS" = "0" ]; then
  FAILURE="the net log has no request for the ordinary page, so the form's \
missing one proves nothing: the harness, not the engine"
elif [ "$FORM_ASKS" != "0" ]; then
  FAILURE="the engine connected to the login form's address, which no server \
has: ChromeContentBrowserClient::ShouldPreconnectNavigation (patch 0412)"
elif [ "$NEGATIVE" = "1" ]; then
  if [ "$UNANSWERED" = "1" ]; then
    PASSED="with no extension to fill the form, the ask goes unanswered"
  else
    FAILURE="askForLogin() answered with nothing to fill its form, so an \
answer proves nothing: NextLoginScript in login_page.cc"
  fi
elif [ "$ASKED" != "1" ]; then
  FAILURE="askForLogin() did not answer what the extension filled: the form \
was not served (LoginPageInterceptorFor, patch 0401), its content script did \
not run, or NextLoginScript never settled. The engine log has the shell's \
last line"
elif [ "${SITE_VISITS:-0}" = "0" ]; then
  FAILURE="the profile's history has no visit of the ordinary page, so the \
form's missing one proves nothing: the harness, not the engine"
elif [ "$LOGIN_VISITS" != "0" ]; then
  FAILURE="the login form's address is in the profile's history: \
BrowserWindowHost::LoginPageOpening did not stop its visits"
else
  PASSED="the page's login is filled, and the extension's login reaches the shell"
fi

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate "guard-webview-login: $FAILURE"
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
