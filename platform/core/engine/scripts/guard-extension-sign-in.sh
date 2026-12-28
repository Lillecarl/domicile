#!/usr/bin/env bash
# Checks that an extension's sign-in (chrome.identity.launchWebAuthFlow) is a
# window of the desk (patch 0473).
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-extension-sign-in.sh /build/chromium/src
#
# WHY THIS EXISTS. Chrome shows the sign-in in a popup window of its own, which
# the shell does not draw: a user could not sign in, and the call never ended.
#
# Headless. The compositor stand-in names the fixture as `unpacked`, and its
# worker signs in twice. Passes when:
#
# - the shell lists a window at the sign-in's address, with a size and no
#   `popupWindow`, so it draws the address the user is asked to trust
# - the page sends the user back to the extension, the call answers with the
#   address, and the window goes
# - the shell closes the second window, and the call fails as Chrome's does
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
  annotate "guard-extension-sign-in: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-extension-sign-in-broker}"
PROFILE="${PROFILE:-/tmp/domicile-extension-sign-in-profile}"
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"

# How long the engine has to start, install the fixture and sign in twice.
FOR_SECONDS="${FOR_SECONDS:-60}"

ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-extension-sign-in-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-extension-sign-in-http.log}"
CONTROL="${CONTROL:-/tmp/domicile-extension-sign-in-control}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-extension-sign-in-socket.log}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-extension-sign-in: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-extension-sign-in: no python3, and the site and the compositor stand-in are both one"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

# Waits for `$2` to appear in `$3`, for `$1` quarter-seconds.
wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. The site: one local server, because the harness reaches no other host.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-extension-sign-in-server.py" --port 0 \
  >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-extension-sign-in: its site never came up" "$HTTP_LOG"
  echo "the server said:" >&2
  tail -20 "$HTTP_LOG" >&2
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-extension-sign-in: its site never said which port it took" "$HTTP_LOG"
  exit 1
}
SITE="http://127.0.0.1:$PORT"

# 2. The compositor's end, naming the fixture.
rm -f "$CONTROL" "$SOCKET_LOG"
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --unpacked "$SCRIPTS/guard-extension-sign-in-extension" \
  >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-extension-sign-in: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 3. The engine, on a domicile:// document, because the browser binds
#    WebViewGuestHost for that origin only.
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?site=$SITE" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-extension-sign-in.js" \
  --domicile-control-socket="$CONTROL" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# 4. The readings, each `GUARD` line anchored on the quotes Chromium puts round
#    a console message.
#
#   loaded    the first sign-in's page ran, in a window or not
#   listed    the first sign-in's window was listed, with an address bar
#   answered  the call answered with the extension's address
#   gone      its window left the list
#   closed    the shell closed the second, and the call failed as Chrome's does
wait_for_line $((FOR_SECONDS * 4)) '"GUARD loaded allow"' "$ENGINE_LOG"
wait_for_line 60 '"GUARD allow ' "$ENGINE_LOG" &&
  wait_for_line 60 '"GUARD close ' "$ENGINE_LOG"
saw() { # $1 pattern
  grep -qF "$1" "$ENGINE_LOG" 2>/dev/null && echo 1 || echo 0
}
LOADED="$(saw '"GUARD loaded allow"')"
LISTED="$(saw '"GUARD window step=allow size=500x700 popup=null"')"
ANSWERED="$(saw '"GUARD allow answered"')"
GONE="$(saw '"GUARD gone step=allow"')"
CLOSED="$(saw '"GUARD close The user did not approve access."')"
MEASURED="$LOADED $LISTED $ANSWERED $GONE $CLOSED"

echo
echo "measured: $MEASURED"
grep -oE '"GUARD (window|loaded|seen|gone|allow|close) [^"]*"' "$ENGINE_LOG" || true

# platform/core/engine/tests/test-extension-sign-in-guard.sh runs this block directly.
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 1")
  PASSED="an extension's sign-in is a window of the desk that shows its \
address, ends when the page sends the user back, and fails when the user \
closes it"
  ;;
"0 "*)
  FAILURE="no sign-in page ever loaded: the fixture was not installed, the \
/start page's tab never reached it, or DeskOpener::MakeSignIn made no page, \
which the engine's log says"
  ;;
"1 0 "*)
  FAILURE="the sign-in was shown in no window of the desk, or not one with an \
address bar: WebAuthFlow opened a Chrome window (patch 0473)"
  ;;
"1 1 0 "*)
  FAILURE="the sign-in's window was listed and the call did not answer: with \
no GUARD seen line the user never saw its page (DeskOpener::ShowSignIn); with \
one, WebAuthFlow no longer hears its page's navigations"
  ;;
"1 1 1 0 "*)
  FAILURE="the call answered and the sign-in's window stayed open: \
WebAuthFlow does not close it (DeskOpener::CloseSignIn)"
  ;;
"1 1 1 1 0")
  FAILURE="the shell closed a sign-in's window and the call did not fail as \
Chrome's does: the closed window's page was never destroyed, or never reached \
its list"
  ;;
*)
  FAILURE="there is no measurement here of any kind ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate "guard-extension-sign-in: $FAILURE"
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
echo "the compositor stand-in said:" >&2
tail -20 "$SOCKET_LOG" >&2
exit 1
