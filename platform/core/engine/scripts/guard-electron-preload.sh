#!/usr/bin/env bash
# An Electron window's preload and IPC: the preload runs in its own world
# before the page's scripts and exposes an API with contextBridge, the page's
# ipcRenderer.send and invoke reach the app over the Electron socket, and the
# app's webContents.send reaches the page; ipcRenderer.sendSync waits for the
# app's answer, and message ports carry messages both ways. See
# docs/architecture/ELECTRON-APPS.md.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-electron-preload.sh /build/chromium/src
#
# Set up as guard-electron-preload.sh is. A python client plays
# `electron-host`, opens window 1 with guard-electron-preload-app/preload.js,
# and asserts:
#
#   ready        the socket took the hello
#   preloaded    the page found the preload's API before its own script ran
#   isolated     the page sees neither `require` nor the preload's globals, and
#                cannot replace the exposed API
#   invoked      ipcRenderer.invoke reached the app and its reply came back
#   synced       ipcRenderer.sendSync returned the app's reply to the page
#   delivered    the app's ipc_send reached the page's ipcRenderer listener
#   ported       a port the app posted, and one the preload posted, each
#                carried a message to the preload and its answer back, and
#                one sent through the app's came back through it, while data
#                that only looks like a message naming a port arrived as data
#   unpreloaded  the control: window 2, opened without a preload, has no API
#   shaped       the preload's electron module has Electron's webFrame (its own
#                top, by frameToken; insertCSS and removeInsertedCSS),
#                webUtils and crashReporter, process.isMainFrame, the
#                hello's Electron and resources in process,
#                process.argv has the window's additionalArguments,
#                webFrame zooms the page as the app asks, and
#                process is an EventEmitter that says loaded,
#                document-start and document-end; require gives events,
#                timers and url, Buffer and setImmediate are there,
#                executeJavaScript and contextBridge.executeInMainWorld run
#                in the page's world, a Blob and an element cross
#                contextBridge, and a Date, Error, Map, Set, undefined and NaN
#                cross IPC as themselves
#   bytes        a Uint8Array the preload sent reached the app as bytes, and
#                bytes the app sent reached the preload as a Uint8Array
#   reads        window 3, a page from a file, started a worker from the file
#                beside it and read another origin's answer, as did window 4,
#                over http with "web_security" false; the control, window 5,
#                without it, was refused the answer
#   shared       window 6's preload, with "context_isolation" false, ran in its
#                page's own world, with a require the page doesn't get, and
#                its page's script that gave undefined answered without an
#                error, as one that threw didn't (patch 0423)
#   local        windows 7 and 8, pages from a public address with and without
#                "web_security" false, showed a picture from this machine, and
#                window 10, a secure one, opened a WebSocket and a frame there
#                too; the control, the same pages in browser windows, were held
#                to Local Network Access and didn't
#   leaving      window 9's page sent from its pagehide, once another site's had
#                replaced it, and each kind of message said which page sent it;
#                the control, what either sent while shown, didn't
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
  annotate "guard-electron-preload: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-electron-preload-broker}"
COMMAND="${COMMAND:-/tmp/domicile-electron-preload-command}"
ELECTRON="${ELECTRON:-/tmp/domicile-electron-preload-electron}"
CONTROL="${CONTROL:-/tmp/domicile-electron-preload-control}"
PROFILE="${PROFILE:-/tmp/domicile-electron-preload-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-electron-preload-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-electron-preload-socket.log}"
APP_LOG="${APP_LOG:-/tmp/domicile-electron-preload-app.log}"
FOR_SECONDS="${FOR_SECONDS:-120}"
PAGE_LOG="${PAGE_LOG:-/tmp/domicile-electron-preload-page.log}"
PUBLIC_LOG="${PUBLIC_LOG:-/tmp/domicile-electron-preload-public.log}"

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
  annotate "guard-electron-preload: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-electron-preload: no python3, and the compositor and the app are both driven by one"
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

# 0. The app's page, over http. From a host that isn't this machine's by name,
# so the page is no secure context, as a page on the user's network isn't.
# A second server is the same app at what the engine takes for a public address.
for log in "$PAGE_LOG" "$PUBLIC_LOG"; do
  rm -f "$log"
  python3 -u -m http.server 0 --bind 127.0.0.1 \
    --directory "$SCRIPTS/guard-electron-preload-app" >"$log" 2>&1 &
  STARTED+=($!)
  wait_for_line 240 "Serving HTTP" "$log" || {
    annotate_from "guard-electron-preload: the page's server never started" "$log"
    exit 1
  }
done
port_of() { # $1 a server's log
  sed -n 's/.*port \([0-9]*\).*/\1/p' "$1" | head -1
}
PORT="$(port_of "$PAGE_LOG")"
PUBLIC_PORT="$(port_of "$PUBLIC_LOG")"
PAGE="http://guard.test:$PORT/index.html"

# 1. The compositor's end of the control socket.
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-app-module-compositor.py" --socket "$CONTROL" \
  >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-electron-preload: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 2. The engine, with the Electron socket.
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --host-resolver-rules="MAP guard.test 127.0.0.1,MAP localhost 127.0.0.1" \
  --ip-address-space-overrides="127.0.0.1:$PUBLIC_PORT=public" \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-app-module.js" \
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
python3 - "$ELECTRON" "$PAGE" "$FOR_SECONDS" \
  "$SCRIPTS/guard-electron-preload-app" \
  "http://guard.test:$PUBLIC_PORT/local.html" "$COMMAND" "$ENGINE_LOG" \
  >"$APP_LOG" 2>&1 <<'PY'
import base64, hashlib, json, os, re, socket, sys, threading, time

path, page, seconds, app_dir, public, command, engine_log = (
    sys.argv[1], sys.argv[2], float(sys.argv[3]), *sys.argv[4:])
with open(app_dir + "/preload.js", encoding="utf-8") as preload_file:
    preload = preload_file.read()
heard = []

def send(request):
    connection.sendall((json.dumps(request) + "\n").encode())

def hear_until(wanted):
    """Reads events until one matches `wanted` or time runs out. Answers each
    invoke of "double" on the way, as an ipcMain handler would, and each file
    a page asks for."""
    for event in heard:
        if wanted(event):
            return event
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        connection.settimeout(max(0.1, deadline - time.monotonic()))
        try:
            line = reader.readline()
        except (OSError, ValueError):
            return None
        if not line:
            return None
        event = json.loads(line)
        print("heard: %s" % line.strip(), flush=True)
        heard.append(event)
        if event.get("type") == "ipc_invoke" and event.get("channel") == "double":
            send({"type": "ipc_reply", "invoke": event["invoke"],
                  "result": event["args"][0] * 2})
        if (event.get("type") == "ipc_send_sync" and
                event.get("channel") == "triple"):
            send({"type": "ipc_reply", "invoke": event["invoke"],
                  "result": event["args"][0] * 3})
        if (event.get("type") == "ipc_send_sync" and
                event.get("channel") == "echo"):
            send({"type": "ipc_reply", "invoke": event["invoke"],
                  "result": event["args"][0]})
        if event.get("type") == "protocol_request":
            name = os.path.basename(event["url"].split("?")[0])
            with open(os.path.join(app_dir, name), "rb") as asked:
                send({"type": "protocol_response", "request": event["request"],
                      "status": 200, "headers": [["content-type",
                          "text/javascript" if name.endswith(".js")
                          else "text/html"]],
                      "body": base64.b64encode(asked.read()).decode()})
        if wanted(event):
            return event
    return None

def message(window, channel):
    return lambda e: (e.get("type") == "ipc_message" and
                      e.get("window") == window and
                      e.get("channel") == channel)

try:
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(10)
    connection.connect(path)
except OSError as failure:
    print("no socket: %s" % failure, flush=True)
    print("measured: 0 0 0 0 0 0 0 0 0 0 0 0 0 0", flush=True)
    sys.exit(0)
reader = connection.makefile("r", encoding="utf-8")

send({"type": "hello", "version": 1, "app_id": "guard.electron",
      "partition": "persist:electron-guard",
      "electron_version": "45.2.1", "resources_path": "/opt/guard/resources"})
ready = hear_until(lambda e: e["type"] in ("ready", "refused"))
send({"type": "open_window", "window": 1, "url": page, "preload": preload,
      "arguments": ["--guard-argument=1"]})
said = hear_until(message(1, "page"))
seen = said["args"][0] if said and said.get("args") else {}
answered = hear_until(message(1, "answered"))
shaped = hear_until(message(1, "shaped"))
synced = hear_until(message(1, "synced"))
send({"type": "ipc_send", "window": 1, "channel": "ping", "args": ["back"]})
pinged = hear_until(lambda e: e.get("type") == "title_changed" and
                    e.get("window") == 1 and e.get("title") == "pinged back")

def on_port(name):
    return lambda e: (e.get("type") == "port_message" and
                      e.get("window") == 1 and e.get("port") == name)

# Each message on a port, as wire-values.ts has it: its data, and the names of
# the ports sent with it.
def through(data, names):
    return {"$domicileValue": ["message", [data, names]]}

# The app's port: posted to the page, then a number on it.
send({"type": "ipc_post", "window": 1, "channel": "port", "message": None,
      "ports": ["m1"]})
send({"type": "port_post", "window": 1, "port": "m1",
      "data": through(1, [])})
from_mine = hear_until(on_port("m1"))
# A port through that port, which the data holds too, and back.
FIRST_PORT = {"$domicileValue": ["port", 0]}
if from_mine is not None:
    heard.remove(from_mine)
send({"type": "port_post", "window": 1, "port": "m1",
      "data": through({"port": FIRST_PORT}, ["m2"])})
returned = hear_until(on_port("m1"))
# Data that looks like a message with a port, on which the page sent none.
if returned is not None:
    heard.remove(returned)
send({"type": "port_post", "window": 1, "port": "m1",
      "data": through("a lookalike", [])})
lookalike = hear_until(on_port("m1"))
# The preload's port: it posted one as the page started.
posted = hear_until(lambda e: e.get("type") == "ipc_post" and
                    e.get("window") == 1 and e.get("channel") == "mine")
theirs = (posted or {}).get("ports") or [""]
send({"type": "port_post", "window": 1, "port": theirs[0],
      "data": through(5, [])})
from_theirs = hear_until(on_port(theirs[0]))
# Bytes both ways, as VS Code's IPC is: the preload's arrive as base64 beside
# the JSON, and the app's go back the same way, to arrive as a Uint8Array.
bytes_sent = hear_until(message(1, "bytes"))
send({"type": "ipc_send", "window": 1, "channel": "bytes-back",
      "args": [{"$domicileBytes": "AQL/"}]})
bytes_back = hear_until(message(1, "bytes-checked"))
send({"type": "open_window", "window": 2, "url": page})
control = hear_until(lambda e: e.get("type") == "title_changed" and
                     e.get("window") == 2 and e.get("title") == "no preload")
# What each page may read: another origin's answer, which has no CORS header.
beside = page.replace("index.html", "reads.html")
other = "?from=" + page.replace("guard.test", "localhost")

def reads(window, url, keys):
    send({"type": "open_window", "window": window, "url": url + other, **keys})
    titled = hear_until(lambda e: e.get("type") == "title_changed" and
                        e.get("window") == window and
                        e.get("title", "").startswith("reads "))
    return titled["title"] if titled else None

send({"type": "handle_protocol", "session": "", "scheme": "file"})
from_file = reads(3, "file://%s/reads.html" % app_dir, {})
unheld = reads(4, beside, {"web_security": False})
held = reads(5, beside, {})
print("reads: %s, %s, %s" % (from_file, unheld, held), flush=True)

# A preload in its page's own world: what it leaves on window, the page sees.
send({"type": "open_window", "window": 6, "url": page,
      "context_isolation": False,
      "preload": "window.left = 'left';"
                 "require('electron').ipcRenderer.send('here', typeof require);"})
here = hear_until(message(6, "here"))
send({"type": "execute_javascript", "window": 6, "call": 1,
      "code": "`${window.left} ${typeof require}`", "user_gesture": False})
shared = hear_until(lambda e: e.get("type") == "javascript_result" and
                    e.get("window") == 6)
# One that gives undefined ran, unlike one that threw (patch 0423).
given = {}
for call, code in ((2, "undefined"), (3, "throw 1")):
    send({"type": "execute_javascript", "window": 6, "call": call,
          "code": code, "user_gesture": False})
    given[call] = hear_until(lambda e: e.get("type") == "javascript_result" and
                             e.get("call") == call)
print("shared: %s, %s, %s" % (here, shared, given), flush=True)

# What a page from a public address reaches on this machine: a picture, and,
# from a secure page, a WebSocket and a frame, which a page that isn't secure
# can't ask for.
def take_sockets(listener):
    """Answers each WebSocket's handshake, and holds it open."""
    held = []
    while True:
        taken = listener.accept()[0]
        asked = b""
        while b"\r\n\r\n" not in asked:
            read = taken.recv(4096)
            if not read:
                break
            asked += read
        key = re.search(rb"(?i)sec-websocket-key: *(\S+)", asked)
        if key:
            accept = base64.b64encode(hashlib.sha1(
                key[1] + b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest())
            taken.sendall(b"HTTP/1.1 101 Switching Protocols\r\n"
                          b"Upgrade: websocket\r\nConnection: Upgrade\r\n"
                          b"Sec-WebSocket-Accept: " + accept + b"\r\n\r\n")
        held.append(taken)

listener = socket.create_server(("127.0.0.1", 0))
threading.Thread(target=take_sockets, args=(listener,), daemon=True).start()
plain = public + "?picture=" + page.replace("index.html", "picture.svg")
secure = (plain.replace("guard.test", "localhost", 1) +
          "&socket=ws://127.0.0.1:%d/" % listener.getsockname()[1] +
          "&frame=" + page.replace("index.html", "local-frame.html"))

def reaches(window, url, keys):
    send({"type": "open_window", "window": window, "url": url, **keys})
    titled = hear_until(lambda e: e.get("type") == "title_changed" and
                        e.get("window") == window and
                        e.get("title", "").startswith("local "))
    return titled["title"] if titled else None

def reaches_in_browser(name, url):
    """The same, in a browser window: the page logs it, to the engine's log."""
    with socket.socket(socket.AF_UNIX) as asking:
        asking.settimeout(10)
        asking.connect(command)
        asking.sendall((json.dumps({"type": "open_url", "version": 1,
                                    "url": url + "&as=" + name}) +
                        "\n").encode())
        print("open_url: %s" % asking.makefile().readline().strip(), flush=True)
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        with open(engine_log, encoding="utf-8", errors="replace") as log:
            said = re.search(r'"GUARD %s (local [^"]*)"' % name, log.read())
        if said:
            return said[1]
        time.sleep(0.25)
    return None

reached = [reaches(7, plain, {"web_security": False}), reaches(8, plain, {}),
           reaches(10, secure, {})]
in_browser = [reaches_in_browser("plain", plain),
              reaches_in_browser("secure", secure)]
print("local: %s, %s" % (reached, in_browser), flush=True)

# A page that sends each way it can as another site's replaces it: its pagehide
# runs once that one has committed.
def of_nine(kind, **keys):
    return lambda e: (e.get("type") == kind and e.get("window") == 9 and
                      all(e.get(key) == value for key, value in keys.items()))

next_page = page.replace("guard.test", "localhost")
send({"type": "open_window", "window": 9, "url": page, "preload":
      "const { ipcRenderer } = require('electron');"
      "ipcRenderer.send('shown', location.href);"
      "addEventListener('pagehide', () => {"
      "  ipcRenderer.send('left', 1);"
      "  ipcRenderer.postMessage('left', 2);"
      "  ipcRenderer.invoke('double', 3);"
      "  ipcRenderer.sendSync('echo', 4);"
      "});"})
shown_first = hear_until(of_nine("ipc_message", args=[page]))
first = hear_until(of_nine("navigation_committed", url=page)) or {}
send({"type": "load_url", "window": 9, "url": next_page})
hear_until(of_nine("navigation_committed", url=next_page))
last_words = [hear_until(of_nine(kind, channel=channel))
              for kind, channel in (("ipc_message", "left"),
                                    ("ipc_post", "left"),
                                    ("ipc_invoke", "double"),
                                    ("ipc_send_sync", "echo"))]
shown_next = hear_until(of_nine("ipc_message", args=[next_page]))
left = {"frame": first.get("frame"), "origin": first.get("origin"),
        "url": page}
print("leaving: %s, %s" % (left, last_words), flush=True)

print("measured: %d %d %d %d %d %d %d %d %d %d %d %d %d %d" % (
    ready is not None and ready["type"] == "ready",
    said is not None,
    seen == {"earlySecond": True, "require": "undefined",
             "secret": "undefined", "kept": True, "emitted": 7},
    answered is not None and answered.get("args") == [4],
    synced is not None and synced.get("args") == [9],
    pinged is not None,
    from_mine is not None and from_mine.get("data") == through(2, []) and
    returned is not None and returned["data"] in [
        through({"back": FIRST_PORT, "same": True}, ["r%d" % n])
        for n in range(1, 9)] and
    lookalike is not None and
    lookalike["data"] == through(through("hi", ["r1"]), []) and
    posted is not None and posted.get("message") == "a port" and
    from_theirs is not None and from_theirs.get("data") == through(50, []),
    control is not None,
    shaped is not None and shaped.get("args") == [{
        "argv": True, "awaited": "awaited", "awaitedUndefined": None,
        "blob": True, "crash": "kept", "element": True,
        "electron": "45.2.1", "executed": "2 undefined undefined",
        "kinds": True, "modules": True,
        "pathless": True, "ran": "objectundefined",
        "mainFrame": True, "resources": "/opt/guard/resources",
        "routingId": True, "token": True,
        "top": True, "webUtils": "function", "zoom": 1, "zoomRead": True, "zooms": True,
        "heard": ["loaded", "document-start", "document-end"],
        "styled": True, "unstyled": True, "uncarried": "refused"}],
    bytes_sent is not None and
    bytes_sent.get("args") == [{"$domicileBytes": "AQL/"}] and
    bytes_back is not None and bytes_back.get("args") == ["1,2,255"],
    from_file == "reads worked read" and unheld == "reads worked read" and
    held == "reads worked refused",
    here is not None and here.get("args") == ["function"] and
    shared is not None and shared.get("result") == "left undefined" and
    given[2] is not None and "error" not in given[2] and
    given[3] is not None and "error" in given[3],
    reached == ["local loaded", "local loaded",
                "local loaded loaded loaded"] and
    in_browser == ["local blocked", "local blocked blocked blocked"],
    all(word is not None and word.get("leaving") == left
        for word in last_words) and
    shown_first is not None and "leaving" not in shown_first and
    shown_next is not None and "leaving" not in shown_next),
    flush=True)
PY

MEASURED="$(sed -n 's/^measured: //p' "$APP_LOG")"
echo
echo "measured: $MEASURED"
echo "  (ready preloaded isolated invoked synced delivered ported unpreloaded shaped bytes reads shared local leaving)"

# Which end to blame. `platform/core/engine/tests/test-electron-preload-guard.sh`
# runs this block directly. MEASURED is "<ready> <preloaded> <isolated>
# <invoked> <synced> <delivered> <ported> <unpreloaded> <shaped> <bytes>
# <reads> <shared> <local> <leaving>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 1 1 1 1 1 1 1 1 1 1")
  PASSED="an Electron window's preload ran before its page in its own world, \
its exposed API reached the app with send, invoke and sendSync, the app's \
send reached the page, ports carried messages both ways, a window \
without a preload had none, the preload had Electron's webFrame, \
webUtils, crashReporter, the window's additionalArguments and process's \
document events, bytes crossed both ways, only a page from a file or \
without web_security read another origin's answer, one without \
context_isolation shared its world with its preload, one from a public \
address reached this machine as no browser window's did, and what a page \
sent as another replaced it said which page sent it"
  ;;
"0 "*)
  FAILURE="the Electron socket did not take the app's hello -- \
guard-electron-socket.sh is the guard for that"
  ;;
"1 0 "*)
  FAILURE="the page never sent what it saw: the preload did not run before \
the page's script (ElectronPage::ReadyToCommitNavigation must send Preload, \
ElectronPreload::RunAtDocumentStart run it), contextBridge did not expose \
the API, or ipcRenderer.send did not reach the app (ElectronFrameHost Send, \
ElectronApp::PageSent) -- the engine's log has any console error"
  ;;
"1 1 0 "*)
  FAILURE="THE PAGE SAW INTO THE PRELOAD'S WORLD, or could replace its API: \
the preload must run in its own isolated world and ExposeAcrossWorlds define \
a read-only, permanent copy, or ipcRenderer.emit did not reach the preload's \
own listener (the bootstrap in electron_preload.cc) -- the app's log has what \
the page saw"
  ;;
"1 1 1 0 "*)
  FAILURE="ipcRenderer.invoke never came back with the app's reply: \
ElectronApp::PageInvoked, ipc_reply, or ElectronPreload::Answered and the \
bootstrap's settle"
  ;;
"1 1 1 1 0 "*)
  FAILURE="ipcRenderer.sendSync never returned the app's reply: \
ElectronFrameHost SendSync, ElectronApp::PageInvoked's ipc_send_sync, or \
ElectronPreload::SendSync"
  ;;
"1 1 1 1 1 0 "*)
  FAILURE="the app's ipc_send never reached the page's listener: \
ElectronPageOf, ElectronPage::Deliver, or ElectronPreload::Deliver"
  ;;
"1 1 1 1 1 1 0 "*)
  FAILURE="a message port did not carry a message both ways: ipc_post and \
ElectronPage::DeliverPost, the bootstrap's relay, port_post and \
ElectronPreload::DeliverToPort, or ElectronFrameHost PostToPort, or a page's \
data named a port the page never sent, as each message's names must be apart \
from its data (the bootstrap's relay) -- the app's log has what it heard"
  ;;
"1 1 1 1 1 1 1 0 "*)
  FAILURE="A WINDOW OPENED WITHOUT A PRELOAD GOT ONE, or its page never \
loaded: ElectronPage must send Preload only for its own window, and only \
when the app gave one"
  ;;
"1 1 1 1 1 1 1 1 0 "*)
  FAILURE="the preload's electron module is not shaped as Electron's: \
webFrame (its frameToken, top, insertCSS and removeInsertedCSS, \
getZoomFactor, and setZoomLevel and setZoomFactor zooming the page: \
ElectronPreload::SetZoomLevel, ElectronFrameHost SetZoomLevel), \
webUtils, crashReporter or process.isMainFrame in the \
bootstrap in electron_preload.cc, process.versions.electron or \
process.resourcesPath without the hello's (ElectronHello, ElectronPage, \
Preload's app), process.argv without the window's \
\"arguments\" (ElectronOpenWindow, ElectronPage, Preload's arguments), or \
process not saying loaded, document-start and document-end (the bootstrap's \
emitter, ElectronPreload::RunAtDocumentEnd from RunScriptsAtDocumentEnd in \
patch 0218), or no events, timers, url, Buffer or setImmediate, \
executeJavaScript (RunPreloadScripts), a Blob or an element lost in contextBridge (BlobOf, ElementOf), \
or toWire and fromWire losing a Date, Error, Map or undefined -- \
the app's log has what the preload saw"
  ;;
"1 1 1 1 1 1 1 1 1 0 "*)
  FAILURE="BYTES DID NOT CROSS IPC AS BYTES: the bootstrap's toWire and \
fromWire in electron_preload.cc must carry each ArrayBuffer and typed array \
as one \$domicileBytes key of base64, and give the app's back as a \
Uint8Array -- VS Code's IPC is nothing but bytes, and stalls without them"
  ;;
"1 1 1 1 1 1 1 1 1 1 0 "*)
  FAILURE="A PAGE READ WHAT IT MAY NOT, OR NOT WHAT IT MAY: a page from a file \
must start a worker from the file beside it and read another origin's answer, \
one with \"web_security\" false read it too, and any other be refused: \
ElectronPage::OverrideWebPreferences and OverrideURLLoaderFactoryParams (patch \
0399) -- the app's log has what each read"
  ;;
"1 1 1 1 1 1 1 1 1 1 1 0 "*)
  FAILURE="A PRELOAD DID NOT SHARE ITS PAGE'S WORLD, or gave the page its \
require: \"context_isolation\" false must reach ElectronPreload::Run \
(ElectronOpenWindow, ElectronPage, ElectronFrame's Preload), which then runs \
the preload in the main world, inside a function"
  ;;
"1 1 1 1 1 1 1 1 1 1 1 1 0 "*)
  FAILURE="LOCAL NETWORK ACCESS HELD THE WRONG PAGE: an Electron window's from \
a public address must reach this machine with a picture \
(ElectronPage::OverrideURLLoaderFactoryParams, \
local_network_access_request_policy), a WebSocket and a frame \
(CheckedByAppFor in domicile_permissions.cc), and a browser window's must not, \
or this measures nothing -- the app's log has what each reached"
  ;;
"1 1 1 1 1 1 1 1 1 1 1 1 1 0")
  FAILURE="A REPLACED PAGE SENT AS THE ONE THAT REPLACED IT, or a page shown \
was taken for one replaced: each message a document's unload sends must have \
\"leaving\", with that document's frame, origin and URL \
(ElectronPage::Document::Left) -- the app's log has what each said"
  ;;
*)
  FAILURE="there is no measurement here this guard can place ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-electron-preload: $FAILURE" "$ENGINE_LOG"
echo "what the engine died of, if it did:" >&2
grep -n -A45 -E "FATAL|Check failed|Received signal" "$ENGINE_LOG" | head -150 >&2
echo "the app heard:" >&2
tail -20 "$APP_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
