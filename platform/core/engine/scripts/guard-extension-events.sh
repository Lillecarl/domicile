#!/usr/bin/env bash
# An extension hears Chrome's tab and window events for a desk's browser
# windows, each once.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-extension-events.sh /build/chromium/src
#
# Why: Chromium sends them from its tab strips, and no desk's window is in one,
# so the desk sends its own. What it leaves out, an extension never hears. See
# EXTENSIONS.md.
#
# Headless, with guard-extension-installer.sh's stand-in for the compositor
# naming the fixture as `unpacked`. The guard opens a browser window through
# the command socket. Its content script wakes the fixture's service worker,
# which does the rest (guard-extension-events-extension/background.js says what
# it logs).
#
# THE READINGS.
#
#   installed  the fixture is installed and listening
#   shown      its page loaded, and its window was heard to open and take focus
#   icon       the page's icon
#   sound      a tone in it starting and stopping
#   changed    its mute, its zoom and its group
#   opened     the page it opened, and which page that was
#   active     that page becoming the active tab as it opened, and the first
#              one as it closed
#   removed    that page closing
#   options    the shell drew the extension's options page
#   closed     it closed as the extension was unloaded
#
# It has no failing leg of its own: every event it waits for is one it would
# miss, so it runs once (run-checks.sh ONCE).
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
  annotate "guard-extension-events: no path to chromium/src was given"
  exit 1
fi

EXTENSION="$SCRIPTS/guard-extension-events-extension"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-extension-events-broker}"
CONTROL="${CONTROL:-/tmp/domicile-extension-events-control}"
COMMAND="${COMMAND:-/tmp/domicile-extension-events-command}"
PROFILE="${PROFILE:-/tmp/domicile-extension-events-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-extension-events-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-extension-events-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-extension-events-http.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
    wait "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$COMMAND"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-extension-events: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-extension-events: no python3, and the page and the compositor's end of the socket are served by one"
  exit 77
}

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

fresh_broker
rm -rf "$PROFILE"
mkdir -p "$PROFILE"
rm -f "$ENGINE_LOG" "$SOCKET_LOG" "$HTTP_LOG" "$COMMAND" "$CONTROL"

# 1. The pages.
python3 "$SCRIPTS/guard-extension-events-server.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 60 "serving" "$HTTP_LOG" || {
  annotate_from "guard-extension-events: the page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-extension-events: the page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 2. The compositor's end, naming the fixture.
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --unpacked "$EXTENSION" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-extension-events: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 3. The engine. The fixture's page plays with no press, which the autoplay
#    switch allows.
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-extension-events.js" \
  --domicile-control-socket="$CONTROL" \
  --domicile-command-socket="$COMMAND" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --autoplay-policy=no-user-gesture-required \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# 4. The browser window, as `domicile open` opens one, once the fixture is
#    listening. The rest is the fixture's.
TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" '"GUARD installed"' "$ENGINE_LOG"
python3 - "$COMMAND" "http://127.0.0.1:$PORT/page" <<'PY' >&2
import json, socket, sys

path, url = sys.argv[1], sys.argv[2]
try:
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(15)
    connection.connect(path)
    request = {"type": "open_url", "version": 1, "url": url}
    connection.sendall((json.dumps(request) + "\n").encode())
    print("open_url answered:", connection.makefile().readline().strip())
except OSError as failure:
    print("open_url had no answer: %s" % failure)
PY
for _ in $(seq 1 "$TRIES"); do
  grep -qE '"GUARD (done"|failed )' "$ENGINE_LOG" 2>/dev/null && break
  sleep 0.25
done
# The extension reloads after `done`, and the shell's list follows.
sleep 2

# THE READINGS, each anchored on the quote Chromium puts after a console
# message -- see guard-windows-state.sh for why.
saw() { # $1 fixed string
  grep -qF -- "$1" "$ENGINE_LOG" 2>/dev/null && echo 1 || echo 0
}
# 1 when the fixture heard each event exactly once.
heard() { # $@ events
  local event
  for event in "$@"; do
    [ "$(grep -cF -- "\"GUARD heard $event\"" "$ENGINE_LOG" 2>/dev/null)" = 1 ] || {
      echo 0
      return
    }
  done
  echo 1
}
PAGE="$(sed -n 's/.*"GUARD page tab=\([0-9]*\) window=.*/\1/p' "$ENGINE_LOG" | head -1)"
DESK="$(sed -n 's/.*"GUARD page tab=[0-9]* window=\([0-9]*\)".*/\1/p' "$ENGINE_LOG" | head -1)"
CHILD="$(sed -n 's/.*"GUARD child tab=\([0-9]*\)".*/\1/p' "$ENGINE_LOG" | head -1)"

INSTALLED=$(saw '"GUARD installed"')
SHOWN=0
[ -n "$PAGE" ] && SHOWN=$(heard "created tab=$PAGE" "focus window=$DESK")
ICON=$(heard "icon tab=$PAGE path=/icon.png")
SOUND=$(heard "audible tab=$PAGE audible=true" "audible tab=$PAGE audible=false")
CHANGED=$(heard "muted tab=$PAGE muted=true" "zoom tab=$PAGE from=1 to=1.5" \
  "grouped tab=$PAGE")
OPENED=0
[ -n "$CHILD" ] &&
  OPENED=$(heard "created tab=$CHILD" "opened tab=$CHILD by=$PAGE")
# The first page is the active tab twice: as it opens, and as the other closes.
# What the options page does to it is not counted.
ACTIVE=$(heard "activated tab=$CHILD")
[ "$(sed '/"GUARD options"/q' "$ENGINE_LOG" |
  grep -cF "\"GUARD heard activated tab=$PAGE\"")" = 2 ] || ACTIVE=0
REMOVED=$(heard "removed tab=$CHILD")
# The third window: the page's, the one it opened, the options page's.
THIRD="$(sed -n 's/.*"GUARD drawn window=\([^"]*\)".*/\1/p' "$ENGINE_LOG" | sed -n 3p)"
OPTIONS=0
[ -n "$THIRD" ] && OPTIONS=$(saw '"GUARD done"')
CLOSED=0
[ "$OPTIONS" = 1 ] && CLOSED=$(saw "\"GUARD gone window=$THIRD\"")

MEASURED="$INSTALLED $SHOWN $ICON $SOUND $CHANGED $OPENED $ACTIVE $REMOVED \
$OPTIONS $CLOSED"
echo
echo "measured: $MEASURED"
echo "what the extension and the shell said:"
grep -F '"GUARD ' "$ENGINE_LOG" | sed -E 's/.*"(GUARD [^"]*)".*/\1/' | tail -40 || true

# WHICH END TO BLAME. `platform/core/engine/tests/test-extension-events-guard.sh`
# runs this block directly. MEASURED is "<installed> <shown> <icon> <sound>
# <changed> <opened> <active> <removed> <options> <closed>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 1 1 1 1 1 1")
  PASSED="an extension heard a window's tabs open, take focus, change and \
close, each event once, and its options \
page opened on the desk and closed with it"
  ;;
"0 "*)
  FAILURE="the fixture was never installed and listening: the control \
channel, the installer, or ExtensionTray"
  ;;
"1 0 "*)
  FAILURE="the page's tab or its window's focus was not heard once: \
the command socket's open_url opened no browser window, or \
DomicileWindowController::Add or BroadcastFocus"
  ;;
"1 1 0 "*)
  FAILURE="the page's icon was not heard once: the desk hears it from the \
favicon driver domicile_tab_helpers.cc makes"
  ;;
"1 1 1 0 "*)
  FAILURE="a tone starting or stopping was not heard once: \
DomicileWindowController's OnAudioStateChanged"
  ;;
"1 1 1 1 0 "*)
  FAILURE="the tab's mute, zoom from 1 to 1.5, or group was not heard once: \
WebViewGuest::ZoomTo and DomicileWindowController::Updated"
  ;;
"1 1 1 1 1 0 "*)
  FAILURE="the page it opened, or which page opened it, was not heard once: \
webNavigation.onCreatedNavigationTarget (patch 0426)"
  ;;
"1 1 1 1 1 1 0 "*)
  FAILURE="the active tab was not heard to change as a page opened and \
closed: DomicileWindowController::NotifyActiveTabChanged"
  ;;
"1 1 1 1 1 1 1 0 "*)
  FAILURE="the page's closing was not heard once: DomicileWindowController's Tab"
  ;;
"1 1 1 1 1 1 1 1 0 "*)
  FAILURE="the shell never drew the extension's options page: \
DeskRuntimeOpenOptionsPageFunction. Chrome's own opens a browser window \
outside the shell"
  ;;
"1 1 1 1 1 1 1 1 1 0"*)
  FAILURE="the extension reloaded and its options page stayed open: \
DomicileWindowController::OnExtensionUnloaded"
  ;;
*)
  FAILURE="there is no measurement here of any kind ($MEASURED): the run did \
not get as far as reading"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-extension-events: $FAILURE" "$ENGINE_LOG"
echo "the compositor stand-in said:" >&2
tail -20 "$SOCKET_LOG" >&2
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
exit 1
