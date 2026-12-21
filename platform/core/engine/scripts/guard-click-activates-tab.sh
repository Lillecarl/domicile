#!/usr/bin/env bash
# A press into a page that is not the active tab makes it the active tab
# before the page's own focus handlers run, also when an agent's input had
# focused that page first.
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
# An agent's input gives a page focus of its own (patch 0276). When the
# person's press then gives that page theirs, its page focus does not change,
# so the browser used to tell nobody, and the tab waited on the shell again.
# Patch 0342 tells the page's observers whenever it becomes the person's
# focused page.
#
# Headless, with guard-extension-installer.sh's stand-in for the compositor
# naming the fixture as `unpacked`. The fixture's content script messages its
# service worker as each page loads and as its field takes focus; the worker
# asks for the current window's active tab and logs it beside the page that
# asked. The page is a login form (guard-click-activates-tab-page.py). The
# shell (guard-click-activates-tab.js) draws two browser windows side by side,
# focuses the left one, then keeps its main thread busy for SPIN_MS. During
# that spell the guard:
#
#   1. presses into the right window's user field as an agent does
#      (`devtools <window>`), which focuses it but leaves the active tab;
#   2. presses into the right window's password field through window
#      `shell`, a person's path;
#   3. presses back into the left window's password field the same way.
#
# THE READINGS.
#
#   control   the agent's focus in the right page found the left page active:
#             the press after it can say "another tab"
#   covered   the worker's answer to each person's press came before the
#             spell ended, so before the shell's renderer could have passed
#             on any focus
#   active    the answer to the press into the right page named it
#   back      the answer to the press back into the left page named it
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

# 1. The page: a login form, a field in each half. `crux` cannot reach
#    external hosts.
python3 "$SCRIPTS/guard-click-activates-tab-page.py" --port 0 \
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

# 5. The presses, during the spell. Window `shell` is the path a person's
#    click takes, hit-testing into a <webview> and focusing its page; window
#    $RIGHT is an agent's, at the page's own coordinates.
PRESS_ANSWERS=""
press() { # $1 window, $2 x, $3 y
  for kind in mousePressed mouseReleased; do
    PRESS_ANSWERS="$PRESS_ANSWERS $(devtools "$1" Input.dispatchMouseEvent \
      "{\"type\":\"$kind\",\"x\":$2,\"y\":$3,\"button\":\"left\",\"buttons\":1,\"clickCount\":1}")"
  done
}
wait_for_line "$TRIES" "GUARD spinning" "$ENGINE_LOG"
press "$RIGHT" $((WIDTH / 4)) $((HEIGHT / 4))
wait_for_line "$TRIES" "GUARD focus-user sender=" "$ENGINE_LOG"
press shell $((WIDTH * 3 / 4)) $((HEIGHT * 3 / 4))
wait_for_line "$TRIES" "GUARD focus-password sender=" "$ENGINE_LOG"
press shell $((WIDTH / 4)) $((HEIGHT * 3 / 4))
for _ in $(seq 1 "$TRIES"); do
  [ "$(grep -cF '"GUARD focus-password sender=' "$ENGINE_LOG")" -ge 2 ] && break
  sleep 0.25
done
# The spell's end, and the shell hearing the focus after it.
wait_for_line "$TRIES" "GUARD reached id=$RIGHT" "$ENGINE_LOG"

# THE READINGS, each anchored on the quote Chromium puts after a console
# message -- see guard-windows-state.sh for why.
field() { # $1 line, $2 key
  sed -n "s/.* $2=\([^ \"]*\).*/\1/p" <<<"$1"
}
# Each focus message the worker logged for field $1 ("user" or "password").
focus_lines() { # $1 field
  grep -F "\"GUARD focus-$1 sender=" "$ENGINE_LOG"
}
AGENT_LINE="$(focus_lines user | head -1)"
AGENT_TAB="$(field "$AGENT_LINE" sender)"
AGENT_ACTIVE="$(field "$AGENT_LINE" active)"
PRESS_LINE=""
BACK_LINE=""
if [ -n "$AGENT_TAB" ]; then
  PRESS_LINE="$(focus_lines password | grep -F " sender=$AGENT_TAB " | head -1)"
  BACK_LINE="$(focus_lines password | grep -vF " sender=$AGENT_TAB " | head -1)"
fi
PRESS_ACTIVE="$(field "$PRESS_LINE" active)"
PRESS_AT="$(field "$PRESS_LINE" at)"
BACK_TAB="$(field "$BACK_LINE" sender)"
BACK_ACTIVE="$(field "$BACK_LINE" active)"
BACK_AT="$(field "$BACK_LINE" at)"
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
AGENT_FOCUSED=0
[ -n "$AGENT_LINE" ] && AGENT_FOCUSED=1
case "$AGENT_ACTIVE" in
"" | "$AGENT_TAB") CONTROL_SHARP=0 ;;
*) CONTROL_SHARP=1 ;;
esac
PRESSED=0
[ -n "$PRESS_LINE" ] && PRESSED=1
PRESSED_BACK=0
[ -n "$BACK_LINE" ] && PRESSED_BACK=1
COVERED=0
[ -n "$PRESS_AT" ] && [ -n "$BACK_AT" ] && [ -n "$SPUN_AT" ] &&
  [ "$PRESS_AT" -lt "$SPUN_AT" ] && [ "$BACK_AT" -lt "$SPUN_AT" ] && COVERED=1
ACTIVE=0
[ -n "$AGENT_TAB" ] && [ "$PRESS_ACTIVE" = "$AGENT_TAB" ] && ACTIVE=1
BACK=0
[ -n "$BACK_TAB" ] && [ "$BACK_ACTIVE" = "$BACK_TAB" ] && BACK=1

echo "opened: $OPENED, right window $RIGHT"
echo "agent:  ${AGENT_LINE:0:200}"
echo "press:  ${PRESS_LINE:0:200}"
echo "back:   ${BACK_LINE:0:200}"
echo "spell ended at ${SPUN_AT:-never}"
echo "the presses were answered: ${PRESS_ANSWERS:0:400}"

MEASURED="$SHELL_RAN $INSTALLED $LOADS $LOADED_FIRST $AGENT_FOCUSED $CONTROL_SHARP $PRESSED $PRESSED_BACK $COVERED $ACTIVE $BACK"
echo "measured: $MEASURED"

# WHICH END TO BLAME. MEASURED is "<shell ran> <installed> <loads> <loaded
# before the spell> <agent focused> <control sharp> <pressed> <pressed back>
# <covered> <active> <back>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 2 1 1 1 1 1 1 1 1")
  PASSED="a person's press into a page an agent had focused, then back into \
the other, made each the active tab before its own focus handler asked, while \
the shell's renderer was busy"
  ;;
"1 1 2 1 1 1 1 1 1 0 "*)
  FAILURE="THE PAGE AN AGENT HAD FOCUSED WAS NOT THE ACTIVE TAB when the \
person's press focused its field (active=$PRESS_ACTIVE, pressed $AGENT_TAB): \
its page focus did not change, so the browser told no one it became the \
person's (patch 0342). Bitwarden offers the page before's logins"
  ;;
"1 1 2 1 1 1 1 1 1 1 0")
  FAILURE="THE PRESSED PAGE WAS NOT THE ACTIVE TAB when its field's focus \
asked (active=$BACK_ACTIVE, pressed $BACK_TAB): the active tab still waits \
on the shell's element taking focus. Bitwarden offers the page before's logins"
  ;;
"1 1 2 1 1 1 1 1 0 "*)
  FAILURE="the worker answered after the shell's spell ended, so the shell \
could have passed the focus on first and the reading proves nothing. A slow \
worker or press; raise SPIN_MS"
  ;;
"1 1 2 1 1 1 1 0 "*)
  FAILURE="the press back never focused the left page's password field: no \
focus message from it reached the worker. The press or its hit test"
  ;;
"1 1 2 1 1 1 0 "*)
  FAILURE="the person's press never focused the right page's password field: \
no focus message from it reached the worker. The press or its hit test"
  ;;
"1 1 2 1 1 0 "*)
  FAILURE="the control is not sharp: the agent's focus already found the \
right page active (${AGENT_ACTIVE:-no answer}), so a match after the person's \
press is not the press's doing. An agent's focus must not move the active tab"
  ;;
"1 1 2 1 0 "*)
  FAILURE="the agent's press never focused the right page's user field: no \
focus message reached the worker. The agent's devtools press, or the content \
script"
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
