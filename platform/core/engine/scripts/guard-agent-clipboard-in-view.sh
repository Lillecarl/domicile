#!/usr/bin/env bash
# A person who clicks in an Electron app's view gets their own clipboard there,
# after an agent copied in it.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-agent-clipboard-in-view.sh /build/chromium/src
#
# A view (WebContentsView) is a page of its own inside its app's window, as
# Claude's chat is. A python client plays `electron-host`: it opens a window, and
# another with a view over it, each page one text field
# (guard-agent-input-keeps-focus-page.py). The shell
# (guard-agent-clipboard-in-view-module.js) draws the two windows side by side.
# The user copies in the first. An agent types in the view, copies, types over it and pastes. Then
# domicile_desk_probe clicks in the view as the user's own pointer on a headless
# desk, and the user pastes there. It asserts:
#
#   agent's     the agent's paste in the view gets the agent's copy
#   user's      the user's paste in the view gets the user's copy, never the
#               agent's
#
# The agent drives the view through `devtools <window>`, as `domicile mcp`
# does. SEAT=1 drives it with an agent seat's pointer and keys at desk
# positions instead, which a stand-in compositor sends
# (guard-agent-seat-in-pages-compositor.py).
#
# No control run: the agent's paste shows the view was on the agent's clipboard
# before the user's click, and a copy that went to the user's clipboard is what
# the user then pastes.
#
# See docs/architecture/AGENT-SEATS.md#clipboard.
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
  annotate "guard-agent-clipboard-in-view: no path to chromium/src was given"
  exit 1
fi

# SEAT=1 drives the view with an agent seat; see the header.
SEAT="${SEAT:-0}"
WHICH=""
[ "$SEAT" = "1" ] && WHICH="-seat"

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BASE="/tmp/domicile-agent-clipboard-in-view$WHICH"
BROKER="${BROKER:-$BASE-broker}"
COMMAND="${COMMAND:-$BASE-command}"
CONTROL="${CONTROL:-$BASE-control}"
DRIVE="${DRIVE:-$BASE-drive}"
ELECTRON="${ELECTRON:-$BASE-electron}"
CLICK_NOW="${CLICK_NOW:-$BASE-click-now}"
PROFILE="${PROFILE:-$BASE-profile}"
ENGINE_LOG="${ENGINE_LOG:-$BASE-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-$BASE-socket.log}"
HTTP_LOG="${HTTP_LOG:-$BASE-http.log}"
APP_LOG="${APP_LOG:-$BASE-app.log}"
PROBE_LOG="${PROBE_LOG:-$BASE-probe.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"
WIDTH=1024
HEIGHT=768
# Where the shell draws the window that holds the view: USERS_WIDTH in the
# shell's module.
APP_X=600
# Where the app places its view, in its window.
VIEW_X=20
VIEW_Y=100
VIEW_WIDTH=300
VIEW_HEIGHT=200
# Where the agent presses in the view's page, and where that is on the desk.
PAGE_X=40
PAGE_Y=40
DESK_X=$((APP_X + VIEW_X + PAGE_X))
DESK_Y=$((VIEW_Y + PAGE_Y))
# evdev codes, from linux/input-event-codes.h. The stand-in's keymap has b on
# KEY_A and a on KEY_B.
BTN_LEFT=272
KEY_LEFTCTRL=29
TYPES_B=30
TYPES_A=48
KEY_C=46
KEY_V=47

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$COMMAND" "$CONTROL" "$DRIVE" "$ELECTRON" "$CLICK_NOW"
}
trap cleanup EXIT

for binary in chrome domicile_desk_probe; do
  [ -x "$CHROMIUM/$OUT/$binary" ] || {
    annotate "guard-agent-clipboard-in-view: no $binary in $CHROMIUM/$OUT; build it with ./platform/core/engine/scripts/build.sh"
    exit 1
  }
done
command -v python3 >/dev/null || {
  skip "guard-agent-clipboard-in-view: no python3, and the page, the app and the compositor are each stood in by one"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"
rm -f "$ENGINE_LOG" "$SOCKET_LOG" "$HTTP_LOG" "$APP_LOG" "$PROBE_LOG" \
  "$COMMAND" "$ELECTRON" "$CLICK_NOW"

# Waits up to `$1` quarter-seconds for `$2` to appear in `$3`.
wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF -- "$2" "$3" 2>/dev/null && return 0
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

# `devtools` for window $1, method $2, params $3, for no agent seat, as a
# person's script sends it.
devtools() {
  said_to "$COMMAND" "{\"type\":\"devtools\",\"version\":1,\"window\":\"$1\",\"method\":\"$2\",\"params\":$3}"
}

# `devtools` as `domicile mcp` sends it for agent seat agent-1.
agent_devtools() {
  said_to "$COMMAND" "{\"type\":\"devtools\",\"version\":1,\"window\":\"$1\",\"agent\":\"agent-1\",\"method\":\"$2\",\"params\":$3}"
}

# Presses Ctrl and a key that runs an editing command.
shortcut() { # $1 devtools function, $2 window, $3 key, $4 code, $5 key code, $6 command
  "$1" "$2" Input.dispatchKeyEvent \
    "{\"type\":\"rawKeyDown\",\"modifiers\":2,\"key\":\"$3\",\"code\":\"$4\",\"windowsVirtualKeyCode\":$5,\"commands\":[\"$6\"]}" >/dev/null
  "$1" "$2" Input.dispatchKeyEvent \
    "{\"type\":\"keyUp\",\"modifiers\":2,\"key\":\"$3\",\"code\":\"$4\",\"windowsVirtualKeyCode\":$5}" >/dev/null
}
select_all() { shortcut "$1" "$2" a KeyA 65 selectAll; }
copy() { shortcut "$1" "$2" c KeyC 67 copy; }
paste() { shortcut "$1" "$2" v KeyV 86 paste; }

# The agent seat's input $1.
seat() { # $1 input
  said_to "$DRIVE" "{\"seat\":\"agent-1\",\"input\":$1}"
}
seat_key() { # $1 evdev code, $2 pressed
  seat "{\"kind\":\"key\",\"keycode\":$1,\"pressed\":$2}"
}
seat_types() { # $1 evdev code
  seat_key "$1" true
  seat_key "$1" false >/dev/null
}
seat_shortcut() { # $1 evdev code
  seat_key "$KEY_LEFTCTRL" true
  seat_types "$1"
  seat_key "$KEY_LEFTCTRL" false >/dev/null
}

# The last value the field of the app's window $1 took, by the app's own number. The app hears its
# pages' console, each line with the window it is from.
last_value() { # $1 1 for the user's window, 3 for the view
  sed -n "s/.*GUARD guest-input value=\\([^\"]*\\)\".*\"window\":$1}.*/\\1/p" "$APP_LOG" | tail -1
}

# How many presses the view's page got.
view_presses() {
  grep -F "GUARD guest-mousedown" "$APP_LOG" | grep -cF '"window":3}'
}

# Waits up to 10 seconds for window $1's field to hold $2.
wait_for_value() { # $1 1 for the user's window, 3 for the view, $2 value
  for _ in $(seq 1 40); do
    [ "$(last_value "$1")" = "$2" ] && return 0
    sleep 0.25
  done
  return 1
}

TRIES=$((FOR_SECONDS * 4))

# 1. The pages' server; `crux` cannot reach external hosts.
python3 "$SCRIPTS/guard-agent-input-keeps-focus-page.py" --port 0 \
  >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-agent-clipboard-in-view: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-agent-clipboard-in-view: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}
PAGE="http://127.0.0.1:$PORT/page"

# 2. The compositor's end of the control socket.
python3 "$SCRIPTS/guard-agent-seat-in-pages-compositor.py" \
  --socket "$CONTROL" --drive "$DRIVE" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "driving on" "$SOCKET_LOG" || {
  annotate_from "guard-agent-clipboard-in-view: the compositor stand-in never listened" "$SOCKET_LOG"
  exit 1
}

# 3. The engine on a headless desk, which takes the user's own click from the
# probe.
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --domicile-headless-desk \
  --ozone-override-screen-size="$WIDTH,$HEIGHT" \
  --start-fullscreen \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-agent-clipboard-in-view-module.js" \
  --domicile-command-socket="$COMMAND" \
  --domicile-control-socket="$CONTROL" \
  --domicile-electron-socket="$ELECTRON" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

for _ in $(seq 1 "$TRIES"); do
  [ -S "$BROKER" ] && break
  sleep 0.25
done
[ -S "$BROKER" ] || {
  annotate_from "guard-agent-clipboard-in-view: the engine never opened its broker socket at $BROKER" "$ENGINE_LOG"
  exit 1
}

# 4. The user's pointer: the probe lays the desk out now, and clicks in the
# view once the agent is done. Only a component build gives executables an
# `$ORIGIN` rpath, so the out directory goes on LD_LIBRARY_PATH for
# libdomicile_engine.so.
(cd "$CHROMIUM/$OUT" && \
  LD_LIBRARY_PATH="$CHROMIUM/$OUT${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
  exec ./domicile_desk_probe \
  --domicile-broker-socket="$BROKER" \
  --desk="${WIDTH}x$HEIGHT" \
  --click-at="$DESK_X,$DESK_Y" \
  --click-when="$CLICK_NOW" \
  --for-seconds="$((FOR_SECONDS * 3))") >"$PROBE_LOG" 2>&1 &
PROBE=$!
STARTED+=("$PROBE")
wait_for_line "$TRIES" "the desk is on its display" "$PROBE_LOG"
wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG"

# 5. The app: one connection, held open as `electron-host` holds one, with the
# user's window, and a window with a view over it.
python3 - "$ELECTRON" "$PAGE" "$VIEW_X" "$VIEW_Y" "$VIEW_WIDTH" "$VIEW_HEIGHT" \
  >"$APP_LOG" 2>&1 <<'PY' &
import json, socket, sys

path, page = sys.argv[1:3]
x, y, width, height = map(int, sys.argv[3:7])
connection = socket.socket(socket.AF_UNIX)
connection.connect(path)
for request in (
    {"type": "hello", "version": 1, "app_id": "guard.electron.clipboard",
     "partition": "persist:electron-guard-clipboard",
     "electron_version": "45.2.1", "resources_path": "/opt/guard/resources"},
    {"type": "open_window", "window": 1, "url": page},
    {"type": "open_window", "window": 2, "url": page},
    {"type": "open_window", "window": 3, "url": page, "view": True},
    {"type": "set_views", "window": 2, "views": [
        {"window": 3, "x": x, "y": y, "width": width, "height": height}]},
):
    connection.sendall((json.dumps(request) + "\n").encode())
for line in connection.makefile("r", encoding="utf-8"):
    print("heard: %s" % line.strip(), flush=True)
PY
STARTED+=($!)

wait_for_line "$TRIES" "GUARD view id=" "$ENGINE_LOG"
for _ in $(seq 1 "$TRIES"); do
  [ "$(grep -cF "GUARD guest-loaded" "$ENGINE_LOG")" -ge 3 ] && break
  sleep 0.25
done
VIEW="$(sed -n 's/.*GUARD view id=\([^" ]*\).*/\1/p' "$ENGINE_LOG" | head -1)"
WINDOW="$(sed -n 's/.*GUARD user id=\([^" ]*\).*/\1/p' "$ENGINE_LOG" | head -1)"
# Hit testing uses submitted compositor frames, and the page's first frame may
# lag its load.
sleep 3

# 6. The user copies in their window.
USERS="the user's copy"
for kind in mousePressed mouseReleased; do
  devtools "$WINDOW" Input.dispatchMouseEvent \
    "{\"type\":\"$kind\",\"x\":$PAGE_X,\"y\":$PAGE_Y,\"button\":\"left\",\"buttons\":1,\"clickCount\":1}" >/dev/null
done
devtools "$WINDOW" Input.insertText "{\"text\":\"$USERS\"}" >/dev/null
wait_for_value 1 "$USERS"
select_all devtools "$WINDOW"
copy devtools "$WINDOW"

# 7. The agent types in the view, copies, types over its text and pastes it
# back.
if [ "$SEAT" = "1" ]; then
  AGENTS="b"
  OVER="a"
  seat "{\"kind\":\"pointer\",\"x\":$DESK_X,\"y\":$DESK_Y}"
  seat "{\"kind\":\"button\",\"button\":$BTN_LEFT,\"pressed\":true}"
  seat "{\"kind\":\"button\",\"button\":$BTN_LEFT,\"pressed\":false}" >/dev/null
  seat_types "$TYPES_B"
  wait_for_value 3 "$AGENTS"
  seat_shortcut "$TYPES_A"
  seat_shortcut "$KEY_C"
  seat_types "$TYPES_A"
  wait_for_value 3 "$OVER"
  AGENT_TYPED="$(last_value 3)"
  seat_shortcut "$TYPES_A"
  seat_shortcut "$KEY_V"
else
  AGENTS="an agent's copy"
  OVER="typed over"
  for kind in mousePressed mouseReleased; do
    agent_devtools "$VIEW" Input.dispatchMouseEvent \
      "{\"type\":\"$kind\",\"x\":$PAGE_X,\"y\":$PAGE_Y,\"button\":\"left\",\"buttons\":1,\"clickCount\":1}" >/dev/null
  done
  agent_devtools "$VIEW" Input.insertText "{\"text\":\"$AGENTS\"}" >/dev/null
  wait_for_value 3 "$AGENTS"
  select_all agent_devtools "$VIEW"
  copy agent_devtools "$VIEW"
  agent_devtools "$VIEW" Input.insertText "{\"text\":\"$OVER\"}" >/dev/null
  wait_for_value 3 "$OVER"
  AGENT_TYPED="$(last_value 3)"
  select_all agent_devtools "$VIEW"
  paste agent_devtools "$VIEW"
fi
wait_for_value 3 "$AGENTS"
AGENT_PASTED="$(last_value 3)"
PRESSES=$(view_presses)

# 8. The user clicks in the view and pastes over what is there. Their keys go
# through the shell's page to the page they focused: DevTools for the view's own
# window would give the view back to them itself.
touch "$CLICK_NOW"
wait "$PROBE"
PROBE_STATUS=$?
for _ in $(seq 1 40); do
  [ "$(view_presses)" -gt "$PRESSES" ] && break
  sleep 0.25
done
USER_PRESSED=$(($(view_presses) - PRESSES))
devtools shell Input.insertText '{"text":"the user typed "}' >/dev/null
sleep 1
USER_TYPED="$(last_value 3)"
select_all devtools shell
paste devtools shell
wait_for_value 3 "$USERS"
USER_PASTED="$(last_value 3)"

echo "user's window $WINDOW, view $VIEW; the user's window has: $(last_value 1)"
echo "agent: typed \"$AGENT_TYPED\", pasted \"$AGENT_PASTED\""
echo "user: pressed=$USER_PRESSED, typed \"$USER_TYPED\", pasted \"$USER_PASTED\""

FAILURE=""
PASSED=""
if [ -z "$VIEW" ] || [ -z "$WINDOW" ]; then
  FAILURE="the shell never drew the user's window and the app's view: guard-electron-views.sh is the guard for the listing"
elif [ "$(last_value 1)" != "$USERS" ]; then
  FAILURE="the user's text never reached their window's field, so they copied nothing"
elif [ "$AGENT_TYPED" != "$OVER" ]; then
  FAILURE="the agent's text never reached the view's field, so it copied nothing"
elif [ "$AGENT_PASTED" != "$AGENTS" ]; then
  FAILURE="the agent's paste in the view did not get its own copy: the field has \"$AGENT_PASTED\""
elif [ "$PROBE_STATUS" != "0" ] || [ "$USER_PRESSED" -lt 1 ]; then
  FAILURE="the user's click never reached the view (domicile_desk_probe exited $PROBE_STATUS)"
elif [ "$USER_TYPED" = "$AGENT_PASTED" ]; then
  FAILURE="the user's keys never reached the view they clicked in"
elif [ "$USER_PASTED" = "$AGENTS" ]; then
  FAILURE="THE USER PASTED THE AGENT'S COPY: either their click left the view on the agent's clipboard, or the agent's copy went to theirs. See NoteInputIn in domicile_agent_input.cc"
elif [ "$USER_PASTED" != "$USERS" ]; then
  FAILURE="the user's paste in the view did not get their own copy: the field has \"$USER_PASTED\""
else
  PASSED="the agent copied and pasted its own text in the app's view, and the user's paste there got the user's copy"
fi

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi
annotate_from "guard-agent-clipboard-in-view: $FAILURE" "$ENGINE_LOG"
echo "guard-agent-clipboard-in-view: $FAILURE" >&2
echo "the app heard:" >&2
tail -20 "$APP_LOG" >&2
echo "the compositor stand-in's log:" >&2
tail -30 "$SOCKET_LOG" >&2
echo "--- domicile_desk_probe ---" >&2
cat "$PROBE_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
