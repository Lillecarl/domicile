#!/usr/bin/env bash
# An extension moves a tab into a window of its own and back
# (windows.create({tabId}), tabs.move({windowId})): the page is not reloaded,
# Chrome's events fire, and the shell is told where the tab is.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-extension-move-tab.sh /build/chromium/src
#
# Why: Detach Tab, Vimium's `W` and tab managers move tabs between windows. On
# a desk the engine keeps which window a tab is in, moves the browser window's
# tab, and lists it with `extensionWindow`, which the shell draws as it likes.
# See EXTENSIONS.md and src/components/domicile/mojom/browser_windows.mojom.
#
# Headless, with guard-extension-installer.sh's stand-in for the compositor
# naming the fixture as `unpacked`. The guard opens a browser window through
# the command socket. Its content script wakes the fixture's service worker,
# which marks the page, moves its tab as Detach Tab does, and moves it back
# (guard-extension-move-tab-extension/background.js says what it logs).
#
# THE READINGS.
#
#   installed  the fixture is installed and listening
#   shown      its page loaded, in the desk's own window
#   moved      windows.create resolved with another window, a `normal` one,
#              holding the tab
#   heard      windows.onCreated, tabs.onDetached and tabs.onAttached named them
#   told       the shell's list had the tab in that window
#   kept       the page still had its mark
#   back       tabs.move resolved with the tab in the desk's own window
#   untold     the shell's list had it back there too
#   closed     windows.onRemoved named the emptied window
#   refused    the control: a move into a popup window failed in Chrome's
#              words, and the tab stayed
#   captured   tabs.captureVisibleTab answered though its tab closed under it:
#              left unanswered, it stops a checked engine and hangs the
#              extension on others
#
# Its control is in the same run, so it runs once (run-checks.sh ONCE).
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
  annotate "guard-extension-move-tab: no path to chromium/src was given"
  exit 1
fi

EXTENSION="$SCRIPTS/guard-extension-move-tab-extension"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-extension-move-tab-broker}"
CONTROL="${CONTROL:-/tmp/domicile-extension-move-tab-control}"
COMMAND="${COMMAND:-/tmp/domicile-extension-move-tab-command}"
PROFILE="${PROFILE:-/tmp/domicile-extension-move-tab-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-extension-move-tab-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-extension-move-tab-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-extension-move-tab-http.log}"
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
  annotate "guard-extension-move-tab: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-extension-move-tab: no python3, and the page and the compositor's end of the socket are served by one"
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

# 1. The page. `--still`: a page that reloads itself would drop the mark.
python3 "$SCRIPTS/guard-webview-content-script-server.py" \
  --port 0 --color 25A8F9 --still >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 60 "serving" "$HTTP_LOG" || {
  annotate_from "guard-extension-move-tab: the page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-extension-move-tab: the page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 2. The compositor's end, naming the fixture.
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --unpacked "$EXTENSION" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-extension-move-tab: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 3. The engine.
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-extension-move-tab.js" \
  --domicile-control-socket="$CONTROL" \
  --domicile-command-socket="$COMMAND" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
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
# The events and the shell's list come by other paths than the calls' answers.
sleep 1

# THE READINGS, each anchored on the quote Chromium puts after a console
# message -- see guard-windows-state.sh for why.
saw() { # $1 fixed string
  grep -qF -- "$1" "$ENGINE_LOG" 2>/dev/null && echo 1 || echo 0
}
once() { # $1 fixed string
  [ "$(grep -cF -- "$1" "$ENGINE_LOG" 2>/dev/null)" = 1 ] && echo 1 || echo 0
}
both() { # $1 $2 readings
  [ "$1" = 1 ] && [ "$2" = 1 ] && echo 1 || echo 0
}

TAB="$(sed -n 's/.*"GUARD before tab=\([0-9]*\) window=.*/\1/p' "$ENGINE_LOG" | head -1)"
DESK="$(sed -n 's/.*"GUARD before tab=[0-9]* window=\([0-9]*\)".*/\1/p' "$ENGINE_LOG" | head -1)"
MADE="$(sed -n 's/.*"GUARD moved window=\([0-9]*\) .*/\1/p' "$ENGINE_LOG" | head -1)"

INSTALLED=$(saw '"GUARD installed"')
SHOWN=0
[ -n "$TAB" ] && [ -n "$DESK" ] && SHOWN=1
MOVED=0
[ -n "$MADE" ] && [ "$MADE" != "$DESK" ] &&
  MOVED=$(saw "\"GUARD moved window=$MADE type=normal tabs=$TAB\"")
HEARD=$(both "$(once "\"GUARD heard created window=$MADE\"")" \
  "$(both "$(saw "\"GUARD heard detached tab=$TAB window=$DESK\"")" \
    "$(saw "\"GUARD heard attached tab=$TAB window=$MADE\"")")")
TOLD=$(saw "\"GUARD listed extension=$MADE\"")
KEPT=$(saw '"GUARD kept mark=kept"')
BACK=$(saw "\"GUARD back window=$DESK\"")
LAST="$(grep -F '"GUARD listed extension=' "$ENGINE_LOG" | tail -1)"
UNTOLD=0
[ "$TOLD" = 1 ] && [[ "$LAST" == *'extension=null"'* ]] && UNTOLD=1
CLOSED=$(once "\"GUARD heard removed window=$MADE\"")
REFUSED=$(both \
  "$(saw '"GUARD refused Tabs can only be moved to and from normal windows."')" \
  "$(saw "\"GUARD stayed window=$DESK\"")")
CAPTURED=0
grep -F '"GUARD captured ' "$ENGINE_LOG" | grep -qvF '"GUARD captured nothing"' &&
  CAPTURED=1

MEASURED="$INSTALLED $SHOWN $MOVED $HEARD $TOLD $KEPT $BACK $UNTOLD $CLOSED \
$REFUSED $CAPTURED"
echo
echo "measured: $MEASURED"
echo "what the extension and the shell said:"
grep -F '"GUARD ' "$ENGINE_LOG" | tail -30 || true

# WHICH END TO BLAME. `platform/core/engine/tests/test-extension-move-tab-guard.sh`
# runs this block directly. MEASURED is "<installed> <shown> <moved> <heard>
# <told> <kept> <back> <untold> <closed> <refused> <captured>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 1 1 1 1 1 1 1")
  PASSED="an extension moved a tab into a window of its own and back, its \
page was not reloaded, Chrome's events and the shell's list followed it, a \
move into a popup window was refused, and a capture of it answered as it closed"
  ;;
"0 "*)
  FAILURE="the fixture was never installed and listening: the control \
channel, the installer, or ExtensionTray"
  ;;
"1 0 "*)
  FAILURE="the fixture never heard from the page: the command socket's \
open_url opened no browser window, the shell did not draw it, or no content \
script ran"
  ;;
"1 1 0 "*)
  FAILURE="windows.create({tabId}) did not resolve with a normal window \
holding the tab: it was refused (a 'GUARD failed' line above has the error; \
DeskOpensWindow, WhyTabStays), or DomicileWindowController::MoveTab"
  ;;
"1 1 1 0 "*)
  FAILURE="the tab moved and an event is missing, or windows.onCreated came \
twice: Chrome's WindowsEventRouter sends that one, and MoveTab sends \
tabs.onDetached and tabs.onAttached"
  ;;
"1 1 1 1 0 "*)
  FAILURE="the tab moved and the shell's list never had it in the \
extension's window: ListMovedBrowserWindow, or extension_window on its way to \
the page"
  ;;
"1 1 1 1 1 0 "*)
  FAILURE="the page lost its mark: the tab was opened again, not moved"
  ;;
"1 1 1 1 1 1 0 "*)
  FAILURE="tabs.move did not resolve with the tab in the desk's own window: \
DeskTabsMoveFunction"
  ;;
"1 1 1 1 1 1 1 0 "*)
  FAILURE="the tab went back and the shell's list still had it in the \
extension's window: ListMovedBrowserWindow"
  ;;
"1 1 1 1 1 1 1 1 0 "*)
  FAILURE="the extension's window was emptied and windows.onRemoved did not \
come once: MoveTab closes the window, and Chrome's WindowsEventRouter sends \
the event"
  ;;
"1 1 1 1 1 1 1 1 1 0 "*)
  FAILURE="the control failed: a move into a popup window was not refused in \
Chrome's words, or moved the tab anyway, or no popup window opened to try it"
  ;;
"1 1 1 1 1 1 1 1 1 1 0")
  FAILURE="tabs.captureVisibleTab never answered once its tab closed: \
CopyDomicileViewAfterRedraw dropped its callback with the page's view"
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

annotate_from "guard-extension-move-tab: $FAILURE" "$ENGINE_LOG"
echo "the compositor stand-in said:" >&2
tail -20 "$SOCKET_LOG" >&2
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
echo "what the server was asked for:" >&2
tail -20 "$HTTP_LOG" >&2
exit 1
