#!/usr/bin/env bash
# A spelling suggestion an Electron app offers in its own context menu
# replaces the word, and the app's Edit commands edit the page, while a menu
# the shell draws has focus: the app hears the page's `context-menu` with the
# misspelled word and its suggestions, pops them up as a menu (`Menu.popup`),
# and calls `webContents.replaceMisspelling` with the one chosen, as Slack and
# Claude do; an Edit menu in the shell's menu bar sends `edit` the same way.
# The engine does them at the page's last focused frame (ElectronPage::
# EditedFrame, mojom::FrameEditor), not at WebContents' focused frame, which
# is none then. See "Menus" in docs/architecture/ELECTRON-APPS.md.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-electron-spellcheck.sh /build/chromium/src
#
# Set up as guard-electron-menu-bar.sh is, with the page of
# guard-webview-spellcheck-server.py and a shell of its own
# (guard-electron-spellcheck-module.js) that draws the window, focuses a button
# of its own when the popup comes and never gives the page focus back, and
# chooses "receive". A python client plays `electron-host`: on the choice it
# sends the replace, then `select_all` and a plain `replace` with "done". It
# asserts:
#
#   ready      the socket took the hello
#   suggested  the app heard a context menu over "recieve" with "receive"
#              among its suggestions
#   took       the shell's button took focus from the page
#   chose      the app heard "receive" chosen from its popup
#   replaced   the page's text then read "receive|zorblax"
#   edited     and then read "done": select_all took the whole field
#
# No control run: `took` is the condition the edits are made under, checked
# in the run itself, and an edit that lands is its own reading.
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
  annotate "guard-electron-spellcheck: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-electron-spellcheck-broker}"
COMMAND="${COMMAND:-/tmp/domicile-electron-spellcheck-command}"
ELECTRON="${ELECTRON:-/tmp/domicile-electron-spellcheck-electron}"
CONTROL="${CONTROL:-/tmp/domicile-electron-spellcheck-control}"
PROFILE="${PROFILE:-/tmp/domicile-electron-spellcheck-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-electron-spellcheck-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-electron-spellcheck-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-electron-spellcheck-http.log}"
APP_LOG="${APP_LOG:-/tmp/domicile-electron-spellcheck-app.log}"
CLICK_LOG="${CLICK_LOG:-/tmp/domicile-electron-spellcheck-mouse.log}"
FOR_SECONDS="${FOR_SECONDS:-120}"
WIDTH=1024
HEIGHT=768

# The page's field fills the window, one 80px line per word, from the top
# left; the window fills the shell.
WORD_X=40
WORD_Y=40

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$COMMAND" "$CONTROL" "$ELECTRON"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-electron-spellcheck: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-electron-spellcheck: no python3, and the compositor, the page and the app are all driven by one"
  exit 77
}

fresh_broker
rm -f "$COMMAND" "$CONTROL" "$ELECTRON"; rm -rf "$PROFILE"; mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF -- "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}
TRIES=$((FOR_SECONDS * 4))

# 1. The page.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-webview-spellcheck-server.py" --port 0 \
  >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-electron-spellcheck: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-electron-spellcheck: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 2. The compositor's end of the control socket.
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-app-module-compositor.py" --socket "$CONTROL" \
  >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-electron-spellcheck: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 3. The engine, with the Electron socket. `--lang` pins the dictionary to
#    en-US whatever the runner's locale.
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --lang=en-US \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-electron-spellcheck-module.js" \
  --domicile-control-socket="$CONTROL" \
  --domicile-command-socket="$COMMAND" \
  --domicile-electron-socket="$ELECTRON" \
  --remote-debugging-port=0 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG" ||
  echo "the shell never loaded; the verdict below says what that means" >&2
DEBUG_PORT="$(devtools_port "$PROFILE" "$TRIES")" || {
  annotate_from "guard-electron-spellcheck: the engine never said which debugging port it took" "$ENGINE_LOG"
  exit 1
}
sleep 1

# 4. The app: one connection, as `electron-host` holds one. Opens the page,
# pops up the suggestions of the first context menu over a misspelled word,
# and replaces the word with the one chosen at once, as Electron apps do.
# Prints each event it hears, then what it measured.
rm -f "$APP_LOG"
python3 - "$ELECTRON" "$FOR_SECONDS" "http://127.0.0.1:$PORT/page" \
  >"$APP_LOG" 2>&1 <<'PY' &
import json, select, socket, sys, time

path, seconds, page = sys.argv[1], float(sys.argv[2]), sys.argv[3]
heard = []
pending = [b""]

def send(request):
    connection.sendall((json.dumps(request) + "\n").encode())

def hear_until(wanted):
    """Reads events until one matches `wanted` or time runs out."""
    for event in heard:
        if wanted(event):
            return event
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        while b"\n" not in pending[0]:
            left = deadline - time.monotonic()
            if left <= 0 or not select.select([connection], [], [], left)[0]:
                return None
            chunk = connection.recv(65536)
            if not chunk:
                return None
            pending[0] += chunk
        line, pending[0] = pending[0].split(b"\n", 1)
        event = json.loads(line)
        print("heard: %s" % line.decode(), flush=True)
        heard.append(event)
        if wanted(event):
            return event
    return None

try:
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(10)
    connection.connect(path)
except OSError as failure:
    print("no socket: %s" % failure, flush=True)
    print("measured: 0 0 0", flush=True)
    sys.exit(0)
connection.settimeout(None)

send({"type": "hello", "version": 1, "app_id": "guard.electron.spellcheck",
      "partition": "persist:electron-guard-spellcheck",
      "electron_version": "45.2.1", "resources_path": "/opt/guard/resources"})
ready = hear_until(lambda e: e["type"] in ("ready", "refused"))
send({"type": "open_window", "window": 1, "url": page})
hear_until(lambda e: e.get("type") == "window_loaded")
print("app: loaded", flush=True)

menu = hear_until(lambda e: e.get("type") == "context_menu" and
                  e.get("misspelled_word") == "recieve")
suggestions = [] if menu is None else menu.get("dictionary_suggestions", [])
suggested = "receive" in suggestions
chose = None
if suggested:
    entries = [{"id": 100 + index, "type": "normal", "label": word,
                "enabled": True, "visible": True, "checked": False}
               for index, word in enumerate(suggestions)]
    send({"type": "popup_menu", "window": 1, "popup": 1,
          "x": menu["x"], "y": menu["y"], "menu": entries})
    closed = hear_until(lambda e: e.get("type") == "popup_menu_closed" and
                        e.get("popup") == 1)
    if closed is not None and closed.get("command", 0) >= 100:
        chose = suggestions[closed["command"] - 100]
        # As the app's click handler does, and then an Edit menu's two
        # entries, all while the shell has focus.
        send({"type": "replace", "window": 1, "misspelling": True,
              "text": chose})
        send({"type": "edit", "window": 1, "command": "select_all"})
        send({"type": "replace", "window": 1, "misspelling": False,
              "text": "done"})
        print("app: replaced with %s, then selected all and replaced it" %
              chose, flush=True)

print("measured: %d %d %d" % (
    ready is not None and ready["type"] == "ready", suggested,
    chose == "receive"), flush=True)
# Holds the connection, and so the window, until the guard has read the page.
hear_until(lambda e: False)
PY
APP=$!
STARTED+=("$APP")

wait_for_line "$TRIES" "app: loaded" "$APP_LOG" ||
  echo "the app's window never loaded" >&2
wait_for_line "$TRIES" "GUARD page-loaded" "$ENGINE_LOG" ||
  echo "the page never ran in the window" >&2
sleep 2

press() { # $1 button
  python3 "$SCRIPTS/guard-webview-click-mouse.py" \
    --port "$DEBUG_PORT" --x "$WORD_X" --y "$WORD_Y" --button "$1" \
    >>"$CLICK_LOG" 2>&1 ||
    echo "a $1 click could not be driven; see $CLICK_LOG" >&2
}

# 5. Focus the field, give Blink's idle checker time to mark its words once
#    the dictionary has loaded (a menu only carries a word already marked),
#    then ask for the menu over the first.
rm -f "$CLICK_LOG"
press left
sleep 6
press right
wait_for_line "$TRIES" "measured: " "$APP_LOG" ||
  echo "the app never said what it measured" >&2
# The edits' own readings, as the page says them; absent on a failure, so
# these are where a failing run spends its time.
wait_for_line 40 "GUARD page-text done" "$ENGINE_LOG"

APP_MEASURED="$(sed -n 's/^measured: //p' "$APP_LOG")"
read -r READY SUGGESTED CHOSE <<<"${APP_MEASURED:-0 0 0}"
TOOK=0
grep -qF "took-focus=true" "$ENGINE_LOG" && TOOK=1
REPLACED=0
grep -qF "GUARD page-text receive|zorblax" "$ENGINE_LOG" && REPLACED=1
EDITED=0
grep -qF "GUARD page-text done" "$ENGINE_LOG" && EDITED=1
MEASURED="$READY $SUGGESTED $TOOK $CHOSE $REPLACED $EDITED"
echo
echo "measured: $MEASURED"
echo "  (ready suggested took chose replaced edited)"

# Which end to blame. `platform/core/engine/tests/test-electron-spellcheck-guard.sh`
# runs this block directly. MEASURED is "<ready> <suggested> <took> <chose>
# <replaced> <edited>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 1 1")
  PASSED="with the shell's menu holding focus, a suggestion chosen from the \
app's popup replaced the misspelled word, and the app's select_all and \
replace edited the page"
  ;;
"0 "*)
  FAILURE="the Electron socket did not take the app's hello -- \
guard-electron-socket.sh is the guard for that"
  ;;
"1 0 "*)
  FAILURE="the app never heard a context menu over \"recieve\" with \
\"receive\" among its suggestions: AsElectronContextMenu must carry the \
misspelled word and dictionary_suggestions, or the page's field was never \
checked (guard-webview-spellcheck.sh covers the dictionary)"
  ;;
"1 1 0 "*)
  FAILURE="the shell's button never took focus from the page, so this run \
says nothing about edits made while the shell has it. This is the harness"
  ;;
"1 1 1 0 "*)
  FAILURE="the app never heard \"receive\" chosen from its popup: \
answerBrowserWindowPopupMenu must reach the app as popup_menu_closed \
(guard-electron-menu-bar.sh)"
  ;;
"1 1 1 1 0 "*)
  FAILURE="THE APP'S replaceMisspelling LEFT THE WORD AS IT WAS while the \
shell's menu had focus: ElectronPage::Replace must send it to EditedFrame, \
the page's last focused frame, and FrameEditorAgent::ReplaceMisspelling \
replace the word the context menu selected"
  ;;
"1 1 1 1 1 0")
  FAILURE="THE APP'S select_all AND replace DID NOT EDIT THE PAGE while the \
shell had focus, though the misspelling was replaced: ElectronPage::Edit \
must send select_all to EditedFrame, and FrameEditorAgent::Edit run it"
  ;;
*)
  FAILURE="there is no measurement here this guard can place ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-electron-spellcheck: $FAILURE" "$ENGINE_LOG"
echo "what the shell did:" >&2
grep -F "GUARD " "$ENGINE_LOG" >&2 || echo "  nothing" >&2
echo "what the engine died of, if it did:" >&2
grep -n -A45 -E "FATAL|Check failed|Received signal" "$ENGINE_LOG" | head -150 >&2
echo "the app heard:" >&2
tail -20 "$APP_LOG" >&2
echo "what the clicks did:" >&2
tail -20 "$CLICK_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
