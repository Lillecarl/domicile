#!/usr/bin/env bash
# What an extension hears of the desk's tabs and windows, as in Chrome: a tab's
# new icon and its sound, which page opened a window, and which window took the
# focus. And tabs.remove answers an empty list.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-extension-hears-tabs.sh /build/chromium/src
#
# Why: Chrome sends these events from its browser windows and their tab strips,
# and a desk's tab is in neither, so the engine sends its own
# (DomicileWindowController). A tab list without them shows the last site's
# icon, and a tab manager can't tell which page a tab came from.
#
# Headless, with guard-extension-installer.sh's stand-in for the compositor
# naming the fixture as `unpacked`. The guard opens a page through the command
# socket and presses it as a person does: once to change its icon and start a
# tone, once to stop the tone, once to call window.open(), and with the middle
# button on a link. With all three pages loaded, the fixture moves the focus
# between two windows and removes an empty list of tabs
# (guard-extension-hears-tabs-extension/background.js says what it logs).
#
# THE READINGS.
#
#   installed  the fixture is installed and listening
#   shown      the pressed page and the two it opened loaded
#   icon       tabs.onUpdated named the page's first icon, then its new one
#   sound      tabs.onUpdated said the page was audible, then that it was not
#   opened     webNavigation.onCreatedNavigationTarget named the pressed page
#              as the opener of window.open()'s tab
#   middle     and of the middle click's
#   focus      windows.onFocusChanged named each window that took the focus,
#              once: not again for another tab of the same window, and once for
#              a focused tab moved to another window
#   removed    tabs.remove([]) was answered before the call after it
#
# Each reading is something heard, so it has no control and runs once
# (run-checks.sh ONCE).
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
  annotate "guard-extension-hears-tabs: no path to chromium/src was given"
  exit 1
fi

EXTENSION="$SCRIPTS/guard-extension-hears-tabs-extension"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-extension-hears-tabs-broker}"
CONTROL="${CONTROL:-/tmp/domicile-extension-hears-tabs-control}"
COMMAND="${COMMAND:-/tmp/domicile-extension-hears-tabs-command}"
PROFILE="${PROFILE:-/tmp/domicile-extension-hears-tabs-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-extension-hears-tabs-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-extension-hears-tabs-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-extension-hears-tabs-http.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"
# How long an event may take to follow what causes it. Each missing one costs
# this long, and the run goes on, so one run reads every event.
EVENT_SECONDS="${EVENT_SECONDS:-10}"
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"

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
  annotate "guard-extension-hears-tabs: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-extension-hears-tabs: no python3, and the pages, the compositor's end of the socket and the presses are all driven by one"
  exit 77
}

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF -- "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# Sends JSON line $1 to the engine's command socket, and prints its answer.
asked() {
  python3 - "$COMMAND" "$1" <<'PY' 2>&1
import socket, sys

path, line = sys.argv[1], sys.argv[2]
try:
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(15)
    connection.connect(path)
    connection.sendall((line + "\n").encode())
    print(connection.makefile().readline().strip())
except OSError as failure:
    print("no answer: %s" % failure)
PY
}

fresh_broker
rm -rf "$PROFILE"
mkdir -p "$PROFILE"
rm -f "$ENGINE_LOG" "$SOCKET_LOG" "$HTTP_LOG" "$COMMAND" "$CONTROL"

# 1. The pages.
python3 "$SCRIPTS/guard-extension-hears-tabs-server.py" --port 0 \
  >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-extension-hears-tabs: the page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-extension-hears-tabs: the page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 2. The compositor's end, naming the fixture.
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --unpacked "$EXTENSION" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-extension-hears-tabs: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 3. The engine.
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-extension-hears-tabs.js" \
  --domicile-control-socket="$CONTROL" \
  --domicile-command-socket="$COMMAND" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
EVENT_TRIES=$((EVENT_SECONDS * 4))

# Waits for what a press causes, long enough for an event but not a page.
hears() { # $1 fixed string
  wait_for_line "$EVENT_TRIES" "$1" "$ENGINE_LOG"
}

# Presses button $1 in band $2 of the page, counted from 0 at the top. Window
# `shell` is the path a person's click takes, hit-testing into the <webview> on
# the left half.
press() { # $1 button, $2 band
  for kind in mousePressed mouseReleased; do
    asked "{\"type\":\"devtools\",\"version\":1,\"window\":\"shell\",\
\"method\":\"Input.dispatchMouseEvent\",\"params\":{\"type\":\"$kind\",\
\"x\":$((WIDTH / 4)),\"y\":$((HEIGHT * (2 * $2 + 1) / 6)),\
\"button\":\"$1\",\"clickCount\":1}}" >/dev/null
  done
}

# The tab of the page at path $1, as the fixture first logged it.
tab_of() { # $1 path
  sed -n "s|.*\"GUARD page tab=\([0-9]*\) path=$1\".*|\1|p" "$ENGINE_LOG" | head -1
}

# 4. The page, as `domicile open` opens one, once the fixture is listening. Its
#    presses each wait for what the one before caused.
wait_for_line "$TRIES" '"GUARD installed"' "$ENGINE_LOG"
OPENED="$(asked "{\"type\":\"open_url\",\"version\":1,\"url\":\"http://127.0.0.1:$PORT/page\"}")"
wait_for_line "$TRIES" ' path=/page"' "$ENGINE_LOG"
hears '"GUARD heard icon=/before.png '
press left 2
hears '"GUARD heard icon=/after.png '
hears "\"GUARD heard audible=true tab=$(tab_of /page)\""
press left 2
hears "\"GUARD heard audible=false tab=$(tab_of /page)\""
press left 0
wait_for_line "$TRIES" ' path=/opened"' "$ENGINE_LOG"
press middle 1
wait_for_line "$TRIES" ' path=/middle"' "$ENGINE_LOG"

# 5. The fixture's own calls.
for _ in $(seq 1 "$TRIES"); do
  grep -qE '"GUARD (done"|failed )' "$ENGINE_LOG" 2>/dev/null && break
  sleep 0.25
done

# THE READINGS, each anchored on the quote Chromium puts after a console
# message -- see guard-windows-state.sh for why.
saw() { # $1 fixed string
  grep -qF -- "$1" "$ENGINE_LOG" 2>/dev/null && echo 1 || echo 0
}
# What follows $1 in each line of the input holding it, up to a space or quote,
# in order.
each() { # $1 fixed string
  sed -n "s|.*$1\([^ \"]*\).*|\1|p" | paste -sd' ' -
}

PAGE="$(tab_of /page)"
BY_SCRIPT="$(tab_of /opened)"
BY_CLICK="$(tab_of /middle)"
WINDOWS="$(grep -F '"GUARD windows desk=' "$ENGINE_LOG" | head -1)"
DESK="$(sed -n 's/.* desk=\([0-9]*\) .*/\1/p' <<<"$WINDOWS")"
MADE="$(sed -n 's/.* made=\([0-9]*\)".*/\1/p' <<<"$WINDOWS")"
# The page's own events. The shell's window is a tab to Chrome too, and sound
# in any page is sound in it.
PAGE_LOG="$(grep -F " tab=$PAGE\"" "$ENGINE_LOG")"

INSTALLED=$(saw '"GUARD installed"')
SHOWN=0
[ -n "$PAGE" ] && [ -n "$BY_SCRIPT" ] && [ -n "$BY_CLICK" ] && SHOWN=1
ICONS="$(each '"GUARD heard icon=' <<<"$PAGE_LOG")"
ICON=0
[ "$ICONS" = "/before.png /after.png" ] && ICON=1
SOUNDS="$(each '"GUARD heard audible=' <<<"$PAGE_LOG")"
SOUND=0
[ "$SOUNDS" = "true false" ] && SOUND=1
OPENER=$(saw "\"GUARD heard opened from=$PAGE frame=0 tab=$BY_SCRIPT path=/opened\"")
MIDDLE=$(saw "\"GUARD heard opened from=$PAGE frame=0 tab=$BY_CLICK path=/middle\"")
FOCUSES="$(sed -n '/"GUARD windows desk=/,$p' "$ENGINE_LOG" |
  each '"GUARD heard focus window=')"
FOCUS=0
[ -n "$MADE" ] && [ "$FOCUSES" = "$MADE $DESK $MADE $DESK" ] && FOCUS=1
REMOVED=$(saw '"GUARD removed answered"')

MEASURED="$INSTALLED $SHOWN $ICON $SOUND $OPENER $MIDDLE $FOCUS $REMOVED"
echo
echo "measured: $MEASURED"
echo "  (installed shown icon sound opened middle focus removed)"
echo "what the extension and the shell said:"
grep -F '"GUARD ' "$ENGINE_LOG" | sed -E 's/.*"(GUARD [^"]*)".*/  \1/' || true

# WHICH END TO BLAME. `platform/core/engine/tests/test-extension-hears-tabs-guard.sh`
# runs this block directly. MEASURED is "<installed> <shown> <icon> <sound>
# <opened> <middle> <focus> <removed>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 1 1 1 1")
  PASSED="an extension heard a tab's new icon, its sound start and stop, which \
page opened a window by window.open() and by a middle click, and each window \
that took the focus, once, and tabs.remove answered an empty list"
  ;;
"0 "*)
  FAILURE="the fixture was never installed and listening: the control \
channel, the installer, or ExtensionTray"
  ;;
"1 0 "*)
  FAILURE="the pressed page or one it opened never loaded: open_url answered \
${OPENED:-nothing}, the shell drew no window, or a press missed the page"
  ;;
"1 1 0 "*)
  FAILURE="tabs.onUpdated did not name the page's icons in order (it named \
'${ICONS:-none}'): DomicileWindowController::Tab::OnFaviconUpdated"
  ;;
"1 1 1 0 "*)
  FAILURE="tabs.onUpdated did not say the page's sound started, then stopped \
(it said '${SOUNDS:-nothing}'): \
DomicileWindowController::Tab::OnAudioStateChanged"
  ;;
"1 1 1 1 0 "*)
  FAILURE="webNavigation.onCreatedNavigationTarget did not name the page that \
called window.open(): WebNavigationTabObserver::DidOpenRequestedURL waits for \
a tab strip no desk tab joins (patch 0426)"
  ;;
"1 1 1 1 1 0 "*)
  FAILURE="webNavigation.onCreatedNavigationTarget did not name the page whose \
link was middle-clicked: WebViewGuest::OpenURLFromTab returned no page for \
Chromium to tell its observers of"
  ;;
"1 1 1 1 1 1 0 "*)
  FAILURE="windows.onFocusChanged did not name each window that took the \
focus, once (it named '${FOCUSES:-none}', after \
'${WINDOWS:-nothing}', not the made window and the desk's, twice): \
DomicileWindowController::BroadcastFocus, or a 'GUARD failed' line above"
  ;;
"1 1 1 1 1 1 1 0")
  FAILURE="tabs.remove([]) was not answered: DeskTabsRemoveFunction waited for \
a last tab to close, and there is none. A checked engine stops there, on \
extension_function.cc's DCHECK"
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

annotate_from "guard-extension-hears-tabs: $FAILURE" "$ENGINE_LOG"
echo "guard-extension-hears-tabs: $FAILURE" >&2
echo "the compositor stand-in said:" >&2
tail -20 "$SOCKET_LOG" >&2
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
echo "what the server was asked for:" >&2
tail -20 "$HTTP_LOG" >&2
exit 1
