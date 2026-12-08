#!/usr/bin/env bash
# An Electron app hears whether its page has the keyboard (`page_state`'s
# `focused`), for BrowserWindow.isFocused(), `focus` and `blur`, and the
# engine's refusal of a focus request made believing it still had it. See
# "Focus" in docs/architecture/ELECTRON-APPS.md.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-electron-focus.sh /build/chromium/src
#
# Set up as guard-electron-focus.sh is, with a shell of its own
# (guard-electron-focus-module.js) that draws the app's two windows beside an
# <input>, and moves the keyboard: to window 1's page, to window 2's (the user
# picking another tab), back, then to the shell. A python client plays
# `electron-host` and asserts of window 1:
#
#   ready    the socket took the hello
#   took     the app heard its page took the keyboard
#   page     ... and lost it to the other page
#   shell    ... and, having taken it back, lost it to the shell
#
# An Electron page is a <webview>'s, an inner WebContents, whose view tells
# its observers nothing of focus; the engine's patch
# 0315-domicile-a-webview-s-page-hears-its-own-focus does.
#
# No control run: nothing is heard until the shell moves the keyboard.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-last-words.sh
. "$SCRIPTS/lib-last-words.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-electron-focus: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-electron-focus-broker}"
COMMAND="${COMMAND:-/tmp/domicile-electron-focus-command}"
ELECTRON="${ELECTRON:-/tmp/domicile-electron-focus-electron}"
CONTROL="${CONTROL:-/tmp/domicile-electron-focus-control}"
PROFILE="${PROFILE:-/tmp/domicile-electron-focus-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-electron-focus-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-electron-focus-socket.log}"
APP_LOG="${APP_LOG:-/tmp/domicile-electron-focus-app.log}"
FOR_SECONDS="${FOR_SECONDS:-120}"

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
  annotate "guard-electron-focus: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-electron-focus: no python3, and the compositor and the app are both driven by one"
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

# 1. The compositor's end of the control socket.
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-app-module-compositor.py" --socket "$CONTROL" \
  >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-electron-focus: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 2. The engine, with the Electron socket.
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-electron-focus-module.js" \
  --domicile-control-socket="$CONTROL" \
  --domicile-command-socket="$COMMAND" \
  --domicile-electron-socket="$ELECTRON" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG" ||
  echo "the shell never loaded; the verdict below says what that means" >&2
sleep 1

# 3. The app: one connection, as `electron-host` holds one. Prints each event
# it hears, then what it measured.
python3 - "$ELECTRON" "$FOR_SECONDS" >"$APP_LOG" 2>&1 <<'PY'
import http.server, json, select, socket, sys, threading, time

path, seconds = sys.argv[1], float(sys.argv[2])
pending = [b""]

class Server(http.server.BaseHTTPRequestHandler):
    """The network: the page, with a field to have the keyboard."""
    def do_GET(self):
        if self.path == "/index.html":
            body = b"<!doctype html><title>focus</title><input autofocus>"
            self.send_response(200)
            self.send_header("content-type", "text/html")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_error(404)

    def log_message(self, *args):
        pass

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Server)
threading.Thread(target=server.serve_forever, daemon=True).start()
page = "http://127.0.0.1:%d/index.html" % server.server_address[1]

def send(request):
    connection.sendall((json.dumps(request) + "\n").encode())

def hear(within):
    """The next event, or None once `within` seconds pass."""
    deadline = time.monotonic() + within
    while b"\n" not in pending[0]:
        left = deadline - time.monotonic()
        if left <= 0 or not select.select([connection], [], [], left)[0]:
            return None
        chunk = connection.recv(65536)
        if not chunk:
            return None
        pending[0] += chunk
    line, pending[0] = pending[0].split(b"\n", 1)
    print("heard: %s" % line.decode(), flush=True)
    return json.loads(line)

try:
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(10)
    connection.connect(path)
except OSError as failure:
    print("no socket: %s" % failure, flush=True)
    print("measured: 0 0 0 0", flush=True)
    sys.exit(0)
connection.settimeout(None)

send({"type": "hello", "version": 1, "app_id": "guard.electron.focus",
      "partition": "persist:electron-guard-focus",
      "electron_version": "45.2.1", "resources_path": "/opt/guard/resources"})
ready = None
while ready is None or ready["type"] not in ("ready", "refused"):
    ready = hear(seconds)
    if ready is None:
        break
send({"type": "open_window", "window": 1, "url": page})
send({"type": "open_window", "window": 2, "url": page})

# What the app heard of the page's focus, each change once. The shell moves
# the keyboard four times, 2 s apart, once it draws the window.
heard = []
deadline = time.monotonic() + min(seconds, 30)
while time.monotonic() < deadline:
    event = hear(deadline - time.monotonic())
    if event is None:
        break
    if event.get("type") == "page_state" and event.get("window") == 1:
        focused = bool(event.get("focused"))
        if not heard or heard[-1] != focused:
            heard.append(focused)
            print("focused: %s" % focused, flush=True)
    if heard[1:] == [True, False, True, False]:
        break

# From the first True: took, lost to the other page, took back, lost to the
# shell.
since = heard[heard.index(True):] if True in heard else []
print("measured: %d %d %d %d" % (
    ready is not None and ready["type"] == "ready",
    len(since) >= 1,
    since[:3] == [True, False, True],
    since[:4] == [True, False, True, False]),
    flush=True)
server.shutdown()
PY

APP_MEASURED="$(sed -n 's/^measured: //p' "$APP_LOG")"
MEASURED="${APP_MEASURED:-0 0 0 0}"
echo
echo "measured: $MEASURED"
echo "  (ready took page shell)"

# Which end to blame. `platform/core/engine/tests/test-electron-focus-guard.sh`
# runs this block directly. MEASURED is "<ready> <took> <page> <shell>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1")
  PASSED="the app heard its page take the keyboard, lose it to another \\
page, take it back and lose it to the shell"
  ;;
"0 "*)
  FAILURE="the Electron socket did not take the app's hello -- \\
guard-electron-socket.sh is the guard for that"
  ;;
"1 0 "*)
  FAILURE="THE APP NEVER HEARD ITS PAGE TAKE THE KEYBOARD: a <webview>'s \\
page is an inner WebContents, and RenderWidgetHostImpl::SetPageFocus must \\
tell WebContentsImpl::DomicilePageFocusChanged, which tells \\
ElectronPage::OnWebContentsFocused"
  ;;
"1 1 0 "*)
  FAILURE="the app never heard its page lose the keyboard to another page, \\
as when the user picks another tab: ElectronPage::OnWebContentsLostFocus \\
must hear it from WebContentsImpl::DomicilePageFocusChanged"
  ;;
"1 1 1 0")
  FAILURE="the app never heard its page lose the keyboard to the shell: \\
the shell taking focus must blur the page through SetPageFocus too"
  ;;
*)
  FAILURE="there is no measurement here this guard can place ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-electron-focus: $FAILURE" "$ENGINE_LOG"
echo "what the shell did:" >&2
grep -F "GUARD" "$ENGINE_LOG" >&2 || echo "  nothing" >&2
echo "what the engine died of, if it did:" >&2
grep -n -A45 -E "FATAL|Check failed|Received signal" "$ENGINE_LOG" | head -150 >&2
echo "the app heard:" >&2
grep -E "^(focused|measured|no socket)" "$APP_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
