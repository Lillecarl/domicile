#!/usr/bin/env bash
# A press into a page that is not the active tab makes it the active tab
# before the page's own focus handlers run.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-click-activates-tab.sh /build/chromium/src
#
# WHY THIS EXISTS. Bitwarden's content script tells its background when a
# login field takes focus, and the background asks for the current window's
# active tab to pick the logins it offers. A desk's active tab is the
# <webview> last focused. It used to move only when the shell's element took
# focus, which the browser hears after a trip through the shell's renderer,
# while the page's focus handler runs as soon as the press reaches the page.
# So clicking a login field in a page that was not the active tab often
# offered the logins of the page before. Now the tab takes the browser's own
# focus change, which comes before the press reaches the page
# (DomicileWindowController::Tab::OnWebContentsFocused).
#
# Headless, with guard-extension-installer.sh's stand-in for the compositor
# naming the fixture as `unpacked`. The fixture's content script messages its
# service worker as each page loads and as its field takes focus; the worker
# asks for the current window's active tab and logs it beside the page that
# asked. The shell (guard-click-activates-tab.js) draws two browser
# windows side by side, focuses the left one, then keeps its main thread
# busy for SPIN_MS. During that spell the guard presses into the right
# window's field through window `shell`, a person's path.
#
# THE READINGS.
#
#   control   the right page's `loaded` message, before any press, found the
#             left page active: the reading can say "another tab"
#   covered   the worker's answer to the press came before the spell ended,
#             so before the shell's renderer could have passed on any focus
#   active    that answer named the right page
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
  annotate "guard-click-activates-tab: no path to chromium/src was given"
  exit 1
fi

EXTENSION="$SCRIPTS/guard-click-activates-tab-extension"

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-click-activates-tab-broker}"
CONTROL="${CONTROL:-/tmp/domicile-click-activates-tab-control}"
COMMAND="${COMMAND:-/tmp/domicile-click-activates-tab-command}"
PROFILE="${PROFILE:-/tmp/domicile-click-activates-tab-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-click-activates-tab-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-click-activates-tab-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-click-activates-tab-http.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"
# The shell's busy spell. Long beside a press and a worker's answer, which
# take well under a second, so the answer always lands inside it.
SPIN_MS="${SPIN_MS:-15000}"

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
  annotate "guard-click-activates-tab: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-click-activates-tab: no python3, and the page, the compositor's end of the socket and the press are all driven by one"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"
rm -f "$ENGINE_LOG" "$SOCKET_LOG" "$HTTP_LOG" "$COMMAND" "$CONTROL"

# Waits up to `$1` quarter-seconds for `$2` to appear in `$3`.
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

# `devtools` for window $1, method $2, params $3.
devtools() {
  asked "{\"type\":\"devtools\",\"version\":1,\"window\":\"$1\",\"method\":\"$2\",\"params\":$3}"
}

# 1. The page: one text field filling it, so a press anywhere lands in it.
#    `crux` cannot reach external hosts.
python3 "$SCRIPTS/guard-agent-input-keeps-focus-page.py" --port 0 \
  >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-click-activates-tab: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-click-activates-tab: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}
PAGE="http://127.0.0.1:$PORT/page"

# 2. The compositor's end, naming the fixture.
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --unpacked "$EXTENSION" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-click-activates-tab: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 3. The engine.
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?spin=$SPIN_MS" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-click-activates-tab.js" \
  --domicile-control-socket="$CONTROL" \
  --domicile-command-socket="$COMMAND" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
for _ in $(seq 1 "$TRIES"); do
  grep -qF "GUARD shell-loaded" "$ENGINE_LOG" 2>/dev/null && [ -S "$COMMAND" ] && break
  sleep 0.25
done
wait_for_line "$TRIES" "GUARD installed" "$ENGINE_LOG"

# 4. Two browser windows, as `domicile open` opens them. The first opened is
#    the left one, and the active tab until something else takes focus.
OPENED="$(asked "{\"type\":\"open_url\",\"version\":1,\"url\":\"$PAGE\"}")"
wait_for_line "$TRIES" "side=left" "$ENGINE_LOG"
asked "{\"type\":\"open_url\",\"version\":1,\"url\":\"$PAGE\"}" >/dev/null
wait_for_line "$TRIES" "side=right" "$ENGINE_LOG"
RIGHT="$(sed -n 's/.*GUARD window id=\([^" ]*\) side=right.*/\1/p' "$ENGINE_LOG" | head -1)"

# 5. The press, during the spell, at the middle of the right window, through
#    window `shell`: the path a person's click takes, hit-testing into the
#    <webview> and focusing its page.
wait_for_line "$TRIES" "GUARD spinning" "$ENGINE_LOG"
PRESS_ANSWERS=""
for kind in mousePressed mouseReleased; do
  PRESS_ANSWERS="$PRESS_ANSWERS $(devtools shell Input.dispatchMouseEvent \
    "{\"type\":\"$kind\",\"x\":$((WIDTH * 3 / 4)),\"y\":$((HEIGHT / 2)),\"button\":\"left\",\"buttons\":1,\"clickCount\":1}")"
done
wait_for_line "$TRIES" "GUARD focus sender=" "$ENGINE_LOG"
# The spell's end, and the shell hearing the focus after it.
wait_for_line "$TRIES" "GUARD reached id=$RIGHT" "$ENGINE_LOG"

# THE READINGS, each anchored on the quote Chromium puts after a console
# message -- see guard-windows-state.sh for why.
field() { # $1 line, $2 key
  sed -n "s/.* $2=\([^ \"]*\).*/\1/p" <<<"$1"
}
FOCUS_LINE="$(grep -F '"GUARD focus sender=' "$ENGINE_LOG" | head -1)"
PRESSED_TAB="$(field "$FOCUS_LINE" sender)"
FOCUS_ACTIVE="$(field "$FOCUS_LINE" active)"
FOCUS_AT="$(field "$FOCUS_LINE" at)"
LOADED_LINE=""
[ -n "$PRESSED_TAB" ] &&
  LOADED_LINE="$(grep -F "\"GUARD loaded sender=$PRESSED_TAB " "$ENGINE_LOG" | head -1)"
LOADED_ACTIVE="$(field "$LOADED_LINE" active)"
SPUN_AT="$(sed -n 's/.*"GUARD spun at=\([0-9]*\).*/\1/p' "$ENGINE_LOG" | head -1)"
LOADS="$(grep -cF '"GUARD loaded sender=' "$ENGINE_LOG")"

# Both pages loaded before the spell: line order in the log.
LOADED_FIRST=0
SPINNING_LINE="$(grep -nF '"GUARD spinning"' "$ENGINE_LOG" | head -1 | cut -d: -f1)"
LAST_LOAD_LINE="$(grep -nF '"GUARD loaded sender=' "$ENGINE_LOG" | sed -n 2p | cut -d: -f1)"
[ -n "$SPINNING_LINE" ] && [ -n "$LAST_LOAD_LINE" ] &&
  [ "$LAST_LOAD_LINE" -lt "$SPINNING_LINE" ] && LOADED_FIRST=1

SHELL_RAN=0
grep -qF "GUARD shell-loaded" "$ENGINE_LOG" && SHELL_RAN=1
INSTALLED=0
grep -qF "GUARD installed" "$ENGINE_LOG" && INSTALLED=1
case "$LOADED_ACTIVE" in
"" | "$PRESSED_TAB") CONTROL_SHARP=0 ;;
*) CONTROL_SHARP=1 ;;
esac
COVERED=0
[ -n "$FOCUS_AT" ] && [ -n "$SPUN_AT" ] && [ "$FOCUS_AT" -lt "$SPUN_AT" ] && COVERED=1
ACTIVE=0
[ -n "$PRESSED_TAB" ] && [ "$FOCUS_ACTIVE" = "$PRESSED_TAB" ] && ACTIVE=1
PRESSED=0
[ -n "$FOCUS_LINE" ] && PRESSED=1

echo "opened: $OPENED, right window $RIGHT"
echo "loaded: ${LOADED_LINE:0:200}"
echo "focus:  ${FOCUS_LINE:0:200}"
echo "spell ended at ${SPUN_AT:-never}"
echo "the press was answered: ${PRESS_ANSWERS:0:300}"

MEASURED="$SHELL_RAN $INSTALLED $LOADS $LOADED_FIRST $PRESSED $CONTROL_SHARP $COVERED $ACTIVE"
echo "measured: $MEASURED"

# WHICH END TO BLAME. MEASURED is "<shell ran> <installed> <loads> <loaded
# before the spell> <pressed> <control sharp> <covered> <active>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 2 1 1 1 1 1")
  PASSED="a press into a page that was not the active tab made it the active \
tab before its own focus handler asked, while the shell's renderer was busy"
  ;;
"1 1 2 1 1 1 1 0")
  FAILURE="THE PRESSED PAGE WAS NOT THE ACTIVE TAB when its field's focus \
asked (active=$FOCUS_ACTIVE, pressed $PRESSED_TAB): the active tab still waits \
on the shell's element taking focus. Bitwarden offers the page before's logins"
  ;;
"1 1 2 1 1 1 0 "*)
  FAILURE="the worker answered after the shell's spell ended, so the shell \
could have passed the focus on first and the reading proves nothing. A slow \
worker or press; raise SPIN_MS"
  ;;
"1 1 2 1 1 0 "*)
  FAILURE="the control is not sharp: before any press the right page's own \
load already found itself active (${LOADED_ACTIVE:-no answer}), so a match \
after the press is not the press's doing"
  ;;
"1 1 2 1 0 "*)
  FAILURE="the press never focused the right page's field: no focus message \
reached the worker. The press, its hit test, or the content script"
  ;;
"1 1 2 0 "*)
  FAILURE="the shell's spell began before both pages had loaded, so the \
press may have met a page still loading. Raise the shell's LOAD_MS"
  ;;
"1 1 "*)
  FAILURE="the fixture's content script did not report both pages ($LOADS \
of 2): the windows did not open (open_url answered $OPENED), or the content \
script did not run in them"
  ;;
"1 0 "*)
  FAILURE="the fixture never reached the tray with its badge: the installer \
or its service worker never ran"
  ;;
*)
  FAILURE="the shell page never ran: the module did not load, or it threw"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi
annotate_from "guard-click-activates-tab: $FAILURE" "$ENGINE_LOG"
echo "guard-click-activates-tab: $FAILURE" >&2
echo "what the fixture was refused, if anything:" >&2
grep -F 'GUARD refused' "$ENGINE_LOG" | tail -3 >&2 || true
echo "the compositor stand-in said:" >&2
tail -20 "$SOCKET_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
