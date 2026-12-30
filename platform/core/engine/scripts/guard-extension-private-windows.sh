#!/usr/bin/env bash
# An extension allowed in private windows closes them and opens its popup over
# a private page, from a service worker outside them, as in Chrome.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-extension-private-windows.sh /build/chromium/src
#
# Why: a private profile's pages are on a desk of their own, beside the desk of
# the profile their extensions run in. windows.remove and action.openPopup have
# to look on both (WindowNamed and LastFocusedDeskOf in
# domicile_desk_functions.cc), as windows.get does.
#
# Headless, with guard-extension-installer.sh's stand-in for the compositor
# naming the fixture as `unpacked`, and a private profile that turns it on.
# The engine reloads the private profile's copy as it installs it, which would
# cut its worker short, so one start of the engine installs it and the next
# reads. The guard opens two private pages through the command socket. The
# fixture's worker moves the first into a private window of its own and closes it, opens its popup
# over the second, and focuses the second in a private window of its own
# (guard-extension-private-windows-extension/background.js says what it logs).
#
# THE READINGS.
#
#   installed  the private profile's copy of the fixture was installed
#   seen       at the next start, that copy saw the two private pages
#   named      windows.remove took a private window's id, and windows.onRemoved
#              named it
#   popup      action.openPopup with no window took the popup set on the
#              focused private page alone, and the shell was asked for it.
#              Control: before the fixture set one, it was refused
#   focus      windows.onFocusChanged named the private pages' window, then the
#              private window the fixture focused, once each
#
# windows.remove(WINDOW_ID_CURRENT) is not tried: Chrome's schema refuses any id
# below 0 before the engine hears of the call.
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
  annotate "guard-extension-private-windows: no path to chromium/src was given"
  exit 1
fi

EXTENSION="$SCRIPTS/guard-extension-private-windows-extension"
# The id Chrome gives an unpacked extension: the first 16 bytes of its
# directory's SHA-256, spelled a-p.
ID="$(cd "$EXTENSION" && printf '%s' "$(pwd -P)" | sha256sum | cut -c1-32 |
  tr '0-9a-f' 'a-p')"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-extension-private-windows-broker}"
CONTROL="${CONTROL:-/tmp/domicile-extension-private-windows-control}"
COMMAND="${COMMAND:-/tmp/domicile-extension-private-windows-command}"
PROFILE="${PROFILE:-/tmp/domicile-extension-private-windows-profile}"
LOGS="${LOGS:-/tmp/domicile-extension-private-windows}"
FOR_SECONDS="${FOR_SECONDS:-60}"
# How long an event may take to follow the call that causes it.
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
  annotate "guard-extension-private-windows: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-extension-private-windows: no python3, and the pages and the compositor's end of the socket are served by one"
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

TRIES=$((FOR_SECONDS * 4))
rm -rf "$PROFILE" "$LOGS"
mkdir -p "$PROFILE" "$LOGS"
HTTP_LOG="$LOGS/http.log"
rm -f "$HTTP_LOG"

# 1. The page. `--still`: one that reloads itself is not always loaded.
python3 "$SCRIPTS/guard-webview-content-script-server.py" \
  --port 0 --color 25A8F9 --still >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-extension-private-windows: the page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-extension-private-windows: the page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# The desk's profiles, the private one turning the fixture on.
PROFILES="{\"profiles\": [\
{\"id\": \"default\", \"name\": \"Default\", \"color\": \"#0d9488\", \
\"private\": false, \"extensions\": null}, \
{\"id\": \"private\", \"name\": \"Private\", \"color\": \"#a78bfa\", \
\"private\": true, \"extensions\": [\"$ID\"]}], \
\"default_profile\": \"default\", \"default_private_profile\": \"private\", \
\"sites\": {}}"

# Starts the compositor stand-in and the engine on $PROFILE, and waits for the
# fixture's badge. $1 names the start's logs.
start() {
  SOCKET_LOG="$LOGS/$1-socket.log"
  ENGINE_LOG="$LOGS/$1-engine.log"
  fresh_broker
  rm -f "$CONTROL" "$COMMAND" "$SOCKET_LOG" "$ENGINE_LOG"
  python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
    --socket "$CONTROL" --unpacked "$EXTENSION" --browser-profiles "$PROFILES" \
    >"$SOCKET_LOG" 2>&1 &
  STAND_IN=$!
  STARTED+=("$STAND_IN")
  wait_for_line 240 "listening on" "$SOCKET_LOG" || {
    annotate_from "guard-extension-private-windows: the compositor stand-in never listened on $CONTROL ($1 start)" "$SOCKET_LOG"
    exit 1
  }
  "$CHROMIUM/$OUT/chrome" \
    --ozone-platform=headless \
    --disable-gpu \
    --app="domicile://shell/" \
    --domicile-shell-root="$SCRIPTS" \
    --domicile-shell-module="guard-extension-private-windows.js" \
    --domicile-control-socket="$CONTROL" \
    --domicile-command-socket="$COMMAND" \
    --no-sandbox --password-store=basic --no-first-run --disable-component-update \
    --user-data-dir="$PROFILE" \
    --window-size="$WIDTH,$HEIGHT" \
    --enable-logging=stderr --log-level=0 \
    --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
  ENGINE=$!
  STARTED+=("$ENGINE")
  wait_for_line "$TRIES" '"GUARD installed"' "$ENGINE_LOG"
}

# Stops the engine as a person quitting it does, so it writes its profiles.
stop() {
  kill -TERM "$ENGINE" 2>/dev/null
  wait "$ENGINE" 2>/dev/null
  kill "$STAND_IN" 2>/dev/null
  wait "$STAND_IN" 2>/dev/null
}

# Opens private page $1, and prints the engine's answer.
open_private() {
  asked "{\"type\":\"open_url\",\"version\":1,\"profile\":\"private\",\
\"url\":\"http://127.0.0.1:$PORT/page?$1\"}"
}

saw() { # $1 fixed string
  grep -qF -- "$1" "$ENGINE_LOG" 2>/dev/null && echo 1 || echo 0
}

# 2. The install. A private profile loads, with its copy, for its first page.
start first
open_private 1 >/dev/null
wait_for_line "$TRIES" '"GUARD allowed"' "$ENGINE_LOG"
INSTALLED=$(saw '"GUARD allowed"')
stop

# 3. The private pages. The rest is the fixture's.
start second
OPENED="$(open_private 1) $(open_private 2)"
for _ in $(seq 1 "$TRIES"); do
  grep -qE '"GUARD (done"|failed )' "$ENGINE_LOG" 2>/dev/null && break
  sleep 0.25
done

field() { # $1 first words of a line, $2 key
  sed -n "s/.*\"GUARD $1 .*\b$2=\([0-9]*\).*/\1/p" "$ENGINE_LOG" | head -1
}
DESK="$(field before desk)"
CLOSED_WINDOW="$(field named window)"
FOCUSED_WINDOW="$(field focused window)"

# The events come by another path than the calls' answers, and a closed page
# takes a second to go.
EVENT_TRIES=$((EVENT_SECONDS * 4))
wait_for_line "$EVENT_TRIES" "\"GUARD heard removed window=$CLOSED_WINDOW\"" "$ENGINE_LOG"
wait_for_line "$EVENT_TRIES" "\"GUARD heard focus window=$FOCUSED_WINDOW\"" "$ENGINE_LOG"
wait_for_line "$EVENT_TRIES" '"GUARD asked popup=/popup.html"' "$ENGINE_LOG"

# THE READINGS, each anchored on the quote Chromium puts after a console
# message -- see guard-windows-state.sh for why.
both() { # $1 $2 readings
  [ "$1" = 1 ] && [ "$2" = 1 ] && echo 1 || echo 0
}

SEEN=0
[ -n "$DESK" ] && SEEN=1
NAMED=$(both "$(saw "\"GUARD named window=$CLOSED_WINDOW removed\"")" \
  "$(saw "\"GUARD heard removed window=$CLOSED_WINDOW\"")")
POPUP=$(both \
  "$(both "$(saw '"GUARD popup opened"')" "$(saw '"GUARD asked popup=/popup.html"')")" \
  "$(saw '"GUARD unset Extension does not have a popup on the active tab."')")
# From the fixture's first line on: before it, the default profile's copy hears
# the shell's own window take the focus, as none of the desk's.
FOCUSES="$(sed -n '/"GUARD before desk=/,$s/.*"GUARD heard focus window=\([-0-9]*\)".*/\1/p' "$ENGINE_LOG" |
  paste -sd' ' -)"
FOCUS=0
[ -n "$FOCUSED_WINDOW" ] && [ "$FOCUSES" = "$DESK $FOCUSED_WINDOW" ] && FOCUS=1

MEASURED="$INSTALLED $SEEN $NAMED $POPUP $FOCUS"
echo
echo "measured: $MEASURED"
echo "  (installed seen named popup focus)"
echo "what the extension and the shell said:"
grep -F '"GUARD ' "$ENGINE_LOG" | sed -E 's/.*"(GUARD [^"]*)".*/  \1/' || true

# WHICH END TO BLAME. `platform/core/engine/tests/test-extension-private-windows-guard.sh`
# runs this block directly. MEASURED is "<installed> <seen> <named>
# <popup> <focus>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 1")
  PASSED="an extension closed a private window by its id, opened the popup it \
set on a private page, and heard which private window took the focus"
  ;;
"0 "*)
  FAILURE="the private profile's copy of the fixture never ran in the first \
start: the control channel, the installer, or the private profile's switches"
  ;;
"1 0 "*)
  FAILURE="the fixture never saw two private pages: open_url answered \
${OPENED:-nothing}, the private profile's copy did not load again, or \
tabs.query lists no private page"
  ;;
"1 1 0 "*)
  FAILURE="windows.remove did not close a private window named by its id: \
DeskWindowsRemoveFunction looked only on the ordinary desk"
  ;;
"1 1 1 0 "*)
  FAILURE="action.openPopup with no window did not take the focused private \
page's popup, or opened one before the page had any: \
DeskActionOpenPopupFunction read the ordinary desk's tab"
  ;;
"1 1 1 1 0")
  FAILURE="windows.onFocusChanged did not name each private window that took \
the focus, once (it named '${FOCUSES:-none}', not \
'${DESK:-none} ${FOCUSED_WINDOW:-none}'): \
DomicileWindowController::BroadcastFocus"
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

annotate_from "guard-extension-private-windows: $FAILURE" "$ENGINE_LOG"
echo "guard-extension-private-windows: $FAILURE" >&2
echo "the compositor stand-in said:" >&2
tail -20 "$SOCKET_LOG" >&2
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
echo "what the server was asked for:" >&2
tail -20 "$HTTP_LOG" >&2
exit 1
