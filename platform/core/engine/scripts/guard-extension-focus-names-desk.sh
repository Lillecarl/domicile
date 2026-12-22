#!/usr/bin/env bash
# windows.onFocusChanged names only a desk's windows, so an extension that
# follows Bitwarden's rules hears a new page's load.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-extension-focus-names-desk.sh /build/chromium/src
#
# WHY THIS EXISTS. The shell's browser window had Chrome's window controller,
# visible to extensions. Its activation at startup reached
# windows.onFocusChanged with its id. Bitwarden keeps that id and skips
# tabs.onUpdated for any other window's tabs, so a page opened from the
# launcher offered no logins until focus left it and came back. Patch 0356
# hides every browser window from extensions on a desk.
#
# Headless. The engine installs the fixture and stops. It starts again on that
# profile, so the fixture's worker is listening as the shell's window
# activates, as an installed Bitwarden is. A browser window then opens a local
# page.
#
# WHAT IT ASSERTS. That no window windows.onFocusChanged named was missing
# from windows.getAll, and that the fixture heard the page's load.
#
# HOW IT CAN FAIL. NEGATIVE=1 runs the control: the page is at `#control`,
# and the fixture names a window the tab is not in just before it checks the
# load, so it must skip it.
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
  annotate "guard-extension-focus-names-desk: no path to chromium/src was given"
  exit 1
fi

NEGATIVE="${NEGATIVE:-0}"
EXTENSION="$SCRIPTS/guard-extension-focus-names-desk-extension"
FOR_SECONDS="${FOR_SECONDS:-60}"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-extension-focus-names-desk-broker}"
CONTROL="${CONTROL:-/tmp/domicile-extension-focus-names-desk-control}"
COMMAND="${COMMAND:-/tmp/domicile-extension-focus-names-desk-command}"
PROFILE="${PROFILE:-/tmp/domicile-extension-focus-names-desk-profile}"
LOGS="${LOGS:-/tmp/domicile-extension-focus-names-desk}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
    wait "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-extension-focus-names-desk: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-extension-focus-names-desk: no python3, and the page and the compositor's end of the socket are served by one"
  exit 77
}

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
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

# The page. `crux` cannot reach external hosts.
python3 "$SCRIPTS/guard-click-activates-tab-page.py" --port 0 \
  >"$LOGS/http.log" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$LOGS/http.log" || {
  annotate_from "guard-extension-focus-names-desk: its page server never came up" "$LOGS/http.log"
  exit 1
}
PORT="$(served_port "$LOGS/http.log")" || {
  annotate_from "guard-extension-focus-names-desk: its page server never said which port it took" "$LOGS/http.log"
  exit 1
}
if [ "$NEGATIVE" = "1" ]; then
  LEG=control
  PAGE="http://127.0.0.1:$PORT/page#control"
else
  LEG=claim
  PAGE="http://127.0.0.1:$PORT/page"
fi

# Starts the compositor stand-in and the engine on $PROFILE, and waits for the
# fixture's badge. $1 names the start's logs.
start() {
  local socket_log="$LOGS/$1-socket.log" engine_log="$LOGS/$1-engine.log"
  fresh_broker
  rm -f "$CONTROL" "$COMMAND" "$socket_log" "$engine_log"
  python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
    --socket "$CONTROL" --unpacked "$EXTENSION" >"$socket_log" 2>&1 &
  STAND_IN=$!
  STARTED+=("$STAND_IN")
  wait_for_line 240 "listening on" "$socket_log" || {
    annotate_from "guard-extension-focus-names-desk: the compositor stand-in never listened on $CONTROL ($1 start)" "$socket_log"
    exit 1
  }
  "$CHROMIUM/$OUT/chrome" \
    --ozone-platform=headless \
    --ozone-override-screen-size=1024,768 \
    --window-size=1024,768 \
    --disable-gpu \
    --app="domicile://shell/" \
    --domicile-shell-root="$SCRIPTS" \
    --domicile-shell-module="guard-extension-focus-names-desk.js" \
    --domicile-control-socket="$CONTROL" \
    --domicile-command-socket="$COMMAND" \
    --no-sandbox --password-store=basic --no-first-run --disable-component-update \
    --user-data-dir="$PROFILE" \
    --enable-logging=stderr --log-level=0 \
    --domicile-broker-socket="$BROKER" >"$engine_log" 2>&1 &
  ENGINE=$!
  STARTED+=("$ENGINE")
  wait_for_line "$TRIES" "GUARD installed" "$engine_log" ||
    echo "the $1 start never badged the fixture; the verdict below says what that means" >&2
}

# Stops the engine as a person quitting it does, so it writes its profile.
stop() {
  kill -TERM "$ENGINE" 2>/dev/null
  wait "$ENGINE" 2>/dev/null
  kill "$STAND_IN" 2>/dev/null
  wait "$STAND_IN" 2>/dev/null
}

saw() { # $1 fixed string, $2 file
  grep -qF -- "$1" "$2" 2>/dev/null && echo 1 || echo 0
}

# 1. The install.
start first
FIRST=$(saw "GUARD installed" "$LOGS/first-engine.log")
stop

# 2. The next start, with the fixture listening as the shell's window
#    activates, then a browser window, as the launcher opens one.
start second
SECOND_LOG="$LOGS/second-engine.log"
SECOND=$(saw "GUARD installed" "$SECOND_LOG")
for _ in $(seq 1 "$TRIES"); do
  [ -S "$COMMAND" ] && break
  sleep 0.25
done
OPENED="$(asked "{\"type\":\"open_url\",\"version\":1,\"url\":\"$PAGE\"}")"
for _ in $(seq 1 "$TRIES"); do
  grep -qE "GUARD (heard|skipped) url=" "$SECOND_LOG" 2>/dev/null && break
  sleep 0.25
done

FOREIGN=$(saw "GUARD focus id=" "$SECOND_LOG")
[ "$FOREIGN" = "1" ] && FOREIGN=$(saw "desk=0" "$SECOND_LOG")
if grep -qF "GUARD heard url=$PAGE\"" "$SECOND_LOG"; then
  HEARD=heard
elif grep -qF "GUARD skipped url=$PAGE " "$SECOND_LOG"; then
  HEARD=skipped
else
  HEARD=none
fi

MEASURED="$LEG $FIRST $SECOND $FOREIGN $HEARD"

echo
echo "measured: $MEASURED"
echo "what the fixture said the second time:"
grep -E 'GUARD (focus|heard|skipped)' "$SECOND_LOG" | sed -E 's/.*(GUARD)/\1/; s/", source.*//' | tail -8 || true

# WHICH END TO BLAME. `platform/core/engine/tests/test-extension-focus-names-desk-guard.sh`
# runs this block directly. MEASURED is "<claim|control> <first> <second>
# <foreign> <heard|skipped|none>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"claim 1 1 0 heard")
  PASSED="windows.onFocusChanged named no window but a desk's, and an \
extension following Bitwarden's rules heard a new page's load"
  ;;
"control 1 1 0 skipped")
  PASSED="the control is sharp: with a window named that the tab is not in, \
the fixture skipped the page's load"
  ;;
*" 1 1 1 "*)
  FAILURE="windows.onFocusChanged named a window windows.getAll does not \
list, such as the shell's browser window: \
BrowserExtensionWindowController::IsVisibleToTabsAPIForExtension (patch 0356)"
  ;;
"claim 0 "* | "control 0 "*)
  FAILURE="the first start never badged the fixture, so it was never \
installed: guard-extension-installer.sh blames the end"
  ;;
"claim 1 0 "* | "control 1 0 "*)
  FAILURE="the second start never badged the fixture: the installed \
extension did not load again from its profile"
  ;;
*" 1 1 0 none")
  FAILURE="the page never reported its load to the fixture: the window did \
not open (open_url answered: ${OPENED:-nothing}), or the desk sent no \
tabs.onUpdated for it"
  ;;
"claim 1 1 0 skipped")
  FAILURE="the fixture skipped the page's load with no foreign window named: \
the page's tab was not active as it loaded, though the shell focused it"
  ;;
"control 1 1 0 heard")
  FAILURE="the control is blunt: the fixture heard a load it should have \
skipped, so it does not follow Bitwarden's rule"
  ;;
*)
  FAILURE="there is no measurement here of any kind ($MEASURED) -- the run did \
not get as far as reading"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-extension-focus-names-desk: $FAILURE" "$SECOND_LOG"
echo "the engine's last words, the first time ($LOGS/first-engine.log):" >&2
last_words "$LOGS/first-engine.log" >&2
echo "the engine's last words, the second time ($SECOND_LOG):" >&2
last_words "$SECOND_LOG" >&2
exit 1
