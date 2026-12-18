#!/usr/bin/env bash
# A <select> an agent opens grabs nothing of the user's: their next click and
# key go where they always go, and the agent keeps its list.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-agent-popup.sh /build/chromium/src
#
# The shell (guard-agent-input-keeps-focus.js) has the user's text field
# focused in a strip, and draws a browser window under it whose page has a
# <select> at its top left (guard-agent-popup-page.py). A stand-in compositor
# (guard-agent-seat-in-pages-compositor.py) presses the <select> as an agent
# seat, which opens its list. Then domicile_desk_probe, standing in for the
# user's own pointer and keyboard on a headless desk, clicks the user's field
# and types a key. Upstream the list took the mouse capture and the shell's
# keys, so that click only closed the list and focused the agent's page. It
# asserts:
#
#   pressed     the user's click reached their field
#   typed       the user's key reached their field, not the agent's list
#   kept        the user's field is still the shell's activeElement, and no
#               browser window's page took the focus
#   unclaimed   the browser never said the user's input reached the agent's
#               window (`person_in_agents_window`)
#   open        the agent's list is still open: its Down key only moves the
#               list's highlight, which a closed <select> takes as a change,
#               and its Return then picks "two"
#
# UNSEEN=1 checks instead that the list of a page nobody sees is not drawn
# (patch 0335): the shell draws the browser window with `unseen`, as a shell
# lays out a window on a workspace nobody is looking at under its wallpaper.
# The user clicks where the agent's list opened, 36px into it, and it asserts:
#
#   undrawn     the engine said the list's page is unseen
#   through     the click reached the page under the list (a second
#               `guest-mousedown`, after the agent's) and picked nothing from
#               it: no `guest-select`
#
# Its control, NEGATIVE=1 with UNSEEN=1, draws the window without `unseen`:
# the same click must take the agent's window back (`person_in_agents_window`)
# and pick from the drawn list ("two", not the agent's "one"), never reaching
# the page under it. So the positive run's click went through a list that is
# not drawn, not past one that opened elsewhere; and the user's press taking
# the window back leaves the agent's list open for their pick to land.
#
# Control: NEGATIVE=1 clicks in the agent's page instead, away from the
# <select>. The probe's click must reach that page (a second
# `guest-mousedown`, after the agent's), and the browser must say the user
# reached the agent's window (`person_in_agents_window`). So the probe's input
# is real desk input that reaches pages, and the positive run's click reaching
# the user's field is the fix. Without it the open list takes that click, and
# `pressed` fails.
#
# Headless, with no real compositor or client. See patch 0311.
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
  annotate "guard-agent-popup: no path to chromium/src was given"
  exit 1
fi

# NEGATIVE=1 runs the control; see the header.
NEGATIVE="${NEGATIVE:-0}"
# UNSEEN=1 checks the list of a page nobody sees; see the header.
UNSEEN="${UNSEEN:-0}"
WHICH=""
[ "$UNSEEN" = "1" ] && WHICH="-unseen"
[ "$NEGATIVE" = "1" ] && WHICH="$WHICH-negative"

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-agent-popup$WHICH-broker}"
COMMAND="${COMMAND:-/tmp/domicile-agent-popup$WHICH-command}"
CONTROL="${CONTROL:-/tmp/domicile-agent-popup$WHICH-control}"
DRIVE="${DRIVE:-/tmp/domicile-agent-popup$WHICH-drive}"
CLICK_NOW="${CLICK_NOW:-/tmp/domicile-agent-popup$WHICH-click-now}"
PROFILE="${PROFILE:-/tmp/domicile-agent-popup$WHICH-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-agent-popup$WHICH-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-agent-popup$WHICH-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-agent-popup$WHICH-http.log}"
PROBE_LOG="${PROBE_LOG:-/tmp/domicile-agent-popup$WHICH-probe.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"
WIDTH=1024
HEIGHT=768
# The user's strip, in CSS pixels. Not named `STRIP`: `nix develop .#full`
# exports STRIP=strip.
STRIP_HEIGHT="${STRIP_HEIGHT:-64}"
# Where the agent presses, on the desk: the <select>, 10px into the page under
# the strip and 30px tall.
SELECT_X=40
SELECT_Y=$((STRIP_HEIGHT + 25))
# Where the user clicks: their field, or in the control the agent's page, far
# from the <select> and its list. With UNSEEN=1, 36px into the list, which
# opens under the <select> (40px into the page): a later option than the
# picked one, whose rows are at least 20px tall.
SHELL_QUERY="strip=$STRIP_HEIGHT"
USER_KEY=(--key=30)
if [ "$UNSEEN" = "1" ]; then
  USER_X=40
  USER_Y=$((STRIP_HEIGHT + 40 + 36))
  USER_KEY=()
  [ "$NEGATIVE" = "1" ] || SHELL_QUERY="$SHELL_QUERY&unseen"
elif [ "$NEGATIVE" = "1" ]; then
  USER_X=700
  USER_Y=$((STRIP_HEIGHT + 500))
else
  USER_X=40
  USER_Y=$((STRIP_HEIGHT / 2))
fi
SEAT="agent-guard"
# evdev codes, from linux/input-event-codes.h. The user's key, KEY_A (30), is
# in USER_KEY above.
BTN_LEFT=272
KEY_DOWN=108
KEY_ENTER=28

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$COMMAND" "$CONTROL" "$DRIVE" "$CLICK_NOW"
}
trap cleanup EXIT

for binary in chrome domicile_desk_probe; do
  [ -x "$CHROMIUM/$OUT/$binary" ] || {
    annotate "guard-agent-popup: no $binary in $CHROMIUM/$OUT; build it with ./platform/core/engine/scripts/build.sh"
    exit 1
  }
done
command -v python3 >/dev/null || {
  skip "guard-agent-popup: no python3, and the page and the compositor are both stood in by one"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"
rm -f "$ENGINE_LOG" "$SOCKET_LOG" "$HTTP_LOG" "$PROBE_LOG" "$COMMAND" "$CLICK_NOW"

# Waits up to `$1` quarter-seconds for `$2` to appear in `$3`.
wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# Sends JSON line $2 to unix socket $1, and prints its answer.
said_to() {
  python3 - "$1" "$2" <<'PY' 2>&1
import socket, sys

path, line = sys.argv[1], sys.argv[2]
try:
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(30)
    connection.connect(path)
    connection.sendall((line + "\n").encode())
    print(connection.makefile().readline().strip())
except OSError as failure:
    print("no answer: %s" % failure)
PY
}

# The agent seat's input $1.
agent() { # $1 input
  said_to "$DRIVE" "{\"seat\":\"$SEAT\",\"input\":$1}"
}

# The agent seat presses and releases key $1.
agent_key() { # $1 evdev code
  agent "{\"kind\":\"key\",\"keycode\":$1,\"pressed\":true}"
  agent "{\"kind\":\"key\",\"keycode\":$1,\"pressed\":false}" >/dev/null
}

TRIES=$((FOR_SECONDS * 4))

# 1. The browser window's page; `crux` cannot reach external hosts.
python3 "$SCRIPTS/guard-agent-popup-page.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-agent-popup: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-agent-popup: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}
PAGE="http://127.0.0.1:$PORT/page"

# 2. The compositor's end of the control socket.
python3 "$SCRIPTS/guard-agent-seat-in-pages-compositor.py" \
  --socket "$CONTROL" --drive "$DRIVE" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "driving on" "$SOCKET_LOG" || {
  annotate_from "guard-agent-popup: the compositor stand-in never listened" "$SOCKET_LOG"
  exit 1
}

# 3. The engine on a headless desk, which takes the user's own input from the
# probe, with the user's field focused. `--vmodule` shows which popups were
# an agent's.
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --domicile-headless-desk \
  --ozone-override-screen-size="$WIDTH,$HEIGHT" \
  --start-fullscreen \
  --disable-gpu \
  --app="domicile://shell/?$SHELL_QUERY" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-agent-input-keeps-focus.js" \
  --domicile-command-socket="$COMMAND" \
  --domicile-control-socket="$CONTROL" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 --vmodule="domicile_agent_input=1" \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

for _ in $(seq 1 "$TRIES"); do
  [ -S "$BROKER" ] && break
  sleep 0.25
done
[ -S "$BROKER" ] || {
  annotate_from "guard-agent-popup: the engine never opened its broker socket at $BROKER" "$ENGINE_LOG"
  exit 1
}

# 4. The user's devices: the probe lays the desk out now, and clicks once the
# agent's list is open. Only a component build gives executables an `$ORIGIN`
# rpath, so the out directory goes on LD_LIBRARY_PATH for
# libdomicile_engine.so.
(cd "$CHROMIUM/$OUT" && \
  LD_LIBRARY_PATH="$CHROMIUM/$OUT${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
  ./domicile_desk_probe \
  --domicile-broker-socket="$BROKER" \
  --desk="${WIDTH}x$HEIGHT" \
  --click-at="$USER_X,$USER_Y" "${USER_KEY[@]}" \
  --click-when="$CLICK_NOW" \
  --for-seconds="$((FOR_SECONDS * 3))") >"$PROBE_LOG" 2>&1 &
PROBE=$!
STARTED+=("$PROBE")
wait_for_line "$TRIES" "the desk is on its display" "$PROBE_LOG"

for _ in $(seq 1 "$TRIES"); do
  grep -qF "GUARD shell-loaded" "$ENGINE_LOG" 2>/dev/null && [ -S "$COMMAND" ] && break
  sleep 0.25
done

# 5. A browser window, as `domicile open` opens one.
OPENED="$(said_to "$COMMAND" "{\"type\":\"open_url\",\"version\":1,\"url\":\"$PAGE\"}")"
wait_for_line "$TRIES" "GUARD guest-loaded" "$ENGINE_LOG"
# The shell logs the window's id from its own renderer, so the line can come
# after the page's: wait for it too.
wait_for_line "$TRIES" "GUARD window id=" "$ENGINE_LOG"
WINDOW="$(sed -n 's/.*GUARD window id=\([^" ]*\).*/\1/p' "$ENGINE_LOG" | head -1)"
# Hit testing uses submitted compositor frames, and the page's first frame may
# lag its load.
sleep 3

# 6. The agent seat opens the <select>.
POINTED="$(agent "{\"kind\":\"pointer\",\"x\":$SELECT_X,\"y\":$SELECT_Y}")"
PRESSED="$(agent "{\"kind\":\"button\",\"button\":$BTN_LEFT,\"pressed\":true}")"
agent "{\"kind\":\"button\",\"button\":$BTN_LEFT,\"pressed\":false}" >/dev/null
wait_for_line 40 "an agent's popup opened" "$ENGINE_LOG"
OPENED_LIST=$(grep -qF "an agent's popup opened" "$ENGINE_LOG" && echo 1 || echo 0)

# 7. The user clicks and types, as their own devices do.
touch "$CLICK_NOW"
wait "$PROBE"
PROBE_STATUS=$?
sleep 2

# What the user's click picked from the list, if anything, before the agent's
# keys below can pick.
USER_PICKED="$(sed -n 's/.*GUARD guest-select value=\([^" ]*\).*/\1/p' "$ENGINE_LOG" | head -1)"

# 8. The agent's list: Down moves its highlight, and Return picks it. A
# closed <select> takes Down as a change at once. With UNSEEN=1 the user's
# click closed or picked from the list, so there is nothing to drive.
DOWN="not sent"
RETURN="not sent"
CHANGED_ON_DOWN=0
if [ "$UNSEEN" != "1" ]; then
  DOWN="$(agent_key "$KEY_DOWN")"
  sleep 2
  CHANGED_ON_DOWN=$(grep -qF "GUARD guest-select" "$ENGINE_LOG" && echo 1 || echo 0)
  RETURN="$(agent_key "$KEY_ENTER")"
  wait_for_line 20 "GUARD guest-select value=two" "$ENGINE_LOG"
fi

# The shell's last activeElement, as its module reports it.
ACTIVE="$(sed -n 's/.*GUARD active=\([^" ]*\).*/\1/p' "$ENGINE_LOG" | tail -1)"

saw() { # $1 pattern
  grep -qF "$1" "$ENGINE_LOG" && echo 1 || echo 0
}
SAW_SHELL=$(saw "GUARD shell-loaded")
SAW_PAGE=$(saw "GUARD guest-loaded")
SAW_AGENT_PRESS=$(saw "GUARD guest-mousedown")
PAGE_PRESSES=$(grep -cF "GUARD guest-mousedown" "$ENGINE_LOG")
SAW_USER_PRESS=$(saw "GUARD user-pressed")
SAW_USER_INPUT=$(saw "GUARD user-input")
SAW_REACHED=$(saw "GUARD window-reached")
SAW_PICKED=$(saw "GUARD guest-select value=two")
SAW_UNSEEN=$(saw "GUARD unseen id=")
UNDRAWN=$(saw "is unseen; its popup is not drawn")
CLAIMED=$(grep -qF "person_in_agents_window" "$SOCKET_LOG" && echo 1 || echo 0)
case "$ACTIVE" in
user) KEPT=1 ;;
*) KEPT=0 ;;
esac

echo "opened: $OPENED, window $WINDOW"
echo "agent pointed: $POINTED"
echo "agent pressed: $PRESSED"
echo "agent's list opened: $OPENED_LIST"
echo "agent's keys: down $DOWN, return $RETURN"
echo "shell's activeElement: ${ACTIVE:0:200}"
echo "user: pressed=$SAW_USER_PRESS typed=$SAW_USER_INPUT; window-reached=$SAW_REACHED kept=$KEPT claimed=$CLAIMED"
echo "agent's <select>: changed-on-down=$CHANGED_ON_DOWN picked=$SAW_PICKED"
echo "unseen: shell drew it unseen=$SAW_UNSEEN, engine left its list undrawn=$UNDRAWN, user's click picked '$USER_PICKED', page presses $PAGE_PRESSES"
grep -F "GUARD guest-select" "$ENGINE_LOG" | tail -3

FAILURE=""
PASSED=""
if [ "$SAW_SHELL" != "1" ]; then
  FAILURE="the shell page never ran: the module did not load, or it threw"
elif [ -z "$WINDOW" ] || [ "$SAW_PAGE" != "1" ]; then
  FAILURE="no browser window loaded the page (open_url answered $OPENED), so nothing was driven"
elif [ "$SAW_AGENT_PRESS" != "1" ]; then
  FAILURE="the agent's press on the <select> never reached the page (pressed: $PRESSED)"
elif [ "$OPENED_LIST" != "1" ]; then
  FAILURE="the agent's press never opened the <select>'s list as an agent's popup: no \"an agent's popup opened\" line"
elif [ "$PROBE_STATUS" != "0" ]; then
  FAILURE="domicile_desk_probe could not click as the user (exit $PROBE_STATUS)"
elif [ "$UNSEEN" = "1" ] && [ "$NEGATIVE" = "1" ]; then
  if [ "$SAW_UNSEEN" = "1" ] || [ "$UNDRAWN" = "1" ]; then
    FAILURE="the control's window was drawn unseen (shell said so=$SAW_UNSEEN, engine said so=$UNDRAWN), so it shows nothing about a drawn list"
  elif [ "$CLAIMED" = "1" ] && [ "$PAGE_PRESSES" = "1" ] && [ "$USER_PICKED" = "two" ]; then
    PASSED="the control is sharp: the user's click where the list opened took the agent's window back and picked 'two' from the drawn list, never reaching its page, and the positive run's click went through a list that is not drawn"
  elif [ "$CLAIMED" = "1" ] && [ "$PAGE_PRESSES" = "1" ]; then
    FAILURE="THE USER'S PICK WAS LOST: their click in the agent's drawn list took the window back but picked '$USER_PICKED', not 'two': taking it back closed the list before the click landed"
  else
    FAILURE="the user's click where the list opened: claimed=$CLAIMED, and the page saw $PAGE_PRESSES presses (the agent's alone makes 1): it never landed in the drawn list, so the positive run cannot tell an undrawn list from one elsewhere"
  fi
elif [ "$UNSEEN" = "1" ]; then
  if [ "$SAW_UNSEEN" != "1" ]; then
    FAILURE="the shell never drew the window with \`unseen\`"
  elif [ -n "$USER_PICKED" ] || [ "$PAGE_PRESSES" -lt 2 ]; then
    FAILURE="THE LIST OF A PAGE NOBODY SEES WAS DRAWN: the user's click where it opened picked '$USER_PICKED', and the page under it saw $PAGE_PRESSES presses (the agent's and the user's make 2)"
  elif [ "$UNDRAWN" != "1" ]; then
    FAILURE="the user's click went through the list, but the engine never said it left the list of an unseen page undrawn"
  else
    PASSED="the list an agent opened in a page drawn unseen was not drawn: the user's click where it opened reached the page under it and picked nothing"
  fi
elif [ "$NEGATIVE" = "1" ]; then
  if [ "$CLAIMED" = "1" ] && [ "$PAGE_PRESSES" -ge 2 ]; then
    PASSED="the control is sharp: the user's click in the agent's page reached it and the browser said so, so the positive run's input is real"
  else
    FAILURE="the user's click in the agent's page never reached it: claimed=$CLAIMED, the page saw $PAGE_PRESSES presses (the agent's and the user's make 2), so the positive run cannot tell a fixed grab from input that never arrived"
  fi
elif [ "$SAW_USER_PRESS" != "1" ]; then
  FAILURE="THE USER'S CLICK WAS LOST: the agent's open list took it, so it never reached the user's field"
elif [ "$SAW_USER_INPUT" != "1" ]; then
  FAILURE="THE USER'S KEY NEVER REACHED THEIR FIELD: the agent's open list took it"
elif [ "$CLAIMED" = "1" ] || [ "$SAW_REACHED" = "1" ] || [ "$KEPT" != "1" ]; then
  FAILURE="THE USER'S CLICK ELSEWHERE TOOK THE AGENT'S WINDOW: claimed=$CLAIMED, window-reached=$SAW_REACHED, the shell's activeElement is ${ACTIVE:0:120}"
elif [ "$CHANGED_ON_DOWN" = "1" ] || [ "$SAW_PICKED" != "1" ]; then
  FAILURE="THE AGENT LOST ITS LIST: after the user's click elsewhere, its Down changed the <select> at once (changed-on-down=$CHANGED_ON_DOWN) or its Return picked nothing (picked=$SAW_PICKED)"
else
  PASSED="the user's click and key reached their field while the agent's <select> was open, the agent kept its window and its list, and picked from it"
fi

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi
annotate_from "guard-agent-popup: $FAILURE" "$ENGINE_LOG"
echo "guard-agent-popup: $FAILURE" >&2
echo "the compositor stand-in's log:" >&2
tail -30 "$SOCKET_LOG" >&2
echo "--- domicile_desk_probe ---" >&2
cat "$PROBE_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
