#!/usr/bin/env bash
# An app module, run with `run_app`: its `main` runs in an app window and its
# system call reaches the compositor as an app's. See
# docs/architecture/APP-MODULES.md.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-app-module.sh /build/chromium/src
#
# Headless and software-composited like the other <webview> guards. A
# stand-in compositor (guard-app-module-compositor.py) answers the control
# socket. The guard sends `run_app` to the engine's command socket, naming
# guard-app-module-app/app.js. Then it asserts:
#
#   the engine answered `opened`   the command reached the engine
#   main ran once                  the app's document was served and DomicileApp
#                                  called its `main`
#   the desktop is narrow          `main` was handed the SDK layer's
#                                  AppDomicile, which has no `windows`, not
#                                  the shell's Domicile
#   the compositor heard app_hello the app's channel said it is an app
#   the answer reached the app     the call crossed both ways
#   the app fetched its own file   fetch() reads the app's origin (patch 0126)
#   and not the shell's            ShellURLLoaderFactory::MayReadFiles refuses
#                                  another origin
#   the app is isolated            crossOriginIsolated and SharedArrayBuffer,
#                                  with no COOP or COEP (patch 0225)
#   the app has <webview>,         DomicileApp turns DomicileWebView on, and
#   not <app>                      not DomicileExternalSurface (patch 0333)
#   its <webview> shows a page     the browser binds an app's own document a
#                                  guest (IsAppsOwnDocument), served by
#                                  guard-app-only-in-shell-server.py at the
#                                  address the window's fragment names
#   that page is sealed            it has neither element, and its own
#                                  <webview> never asks the server for /nested
#   the app is confined            its page is in storage of its own,
#                                  persist:app-<id>, and a <webview window>,
#                                  <webview extensionpopup> and <webview
#                                  profile> are refused it
#                                  (WebViewEmbedder::kApp): the engine logs
#                                  the partition and each refusal
#
# Control: NEGATIVE=1 also opens the app's address with `open_url`, in a
# window no app was opened in. That window must not run the app: an app's
# address follows from its path, so only the pin keeps any page from opening
# any directory as an app. `main` must still have run once.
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
  annotate "guard-app-module: no path to chromium/src was given"
  exit 1
fi

NEGATIVE="${NEGATIVE:-0}"
MODE="pinned"
[ "$NEGATIVE" = "1" ] && MODE="unpinned"

OUT="${OUT:-out/Domicile}"
WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"
BROKER="${BROKER:-/tmp/domicile-app-module$WHICH-broker}"
COMMAND="${COMMAND:-/tmp/domicile-app-module$WHICH-command}"
CONTROL="${CONTROL:-/tmp/domicile-app-module$WHICH-control}"
PROFILE="${PROFILE:-/tmp/domicile-app-module$WHICH-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-app-module$WHICH-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-app-module$WHICH-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-app-module$WHICH-http.log}"
FOR_SECONDS="${FOR_SECONDS:-120}"
# How long the control watches for the unpinned window to run the app, and how
# long to watch for the app's page to nest a <webview>. Bounded because each
# expects an absence.
WATCH_SECONDS="${WATCH_SECONDS:-10}"
APP_ROOT="$SCRIPTS/guard-app-module-app"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$COMMAND" "$CONTROL"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-app-module: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-app-module: no python3, and the compositor and the command are both driven by one"
  exit 77
}

fresh_broker
rm -f "$COMMAND" "$CONTROL"; rm -rf "$PROFILE"; mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF -- "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# Sends one command line to the engine and prints its answer.
command_line() { # $1 JSON line
  python3 - "$COMMAND" "$1" <<'PY' 2>&1
import socket, sys

path, line = sys.argv[1], sys.argv[2]
try:
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(10)
    connection.connect(path)
    connection.sendall((line + "\n").encode())
    print(connection.makefile().readline().strip())
except OSError as failure:
    print("no answer: %s" % failure)
PY
}

# 1. The compositor's end of the control socket.
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-app-module-compositor.py" --socket "$CONTROL" \
  >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-app-module: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 2. The page the app shows in its <webview>.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-app-only-in-shell-server.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG"
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-app-module: the page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 3. The engine, with the command socket `domicile open --app` uses.
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-app-module.js" \
  --domicile-control-socket="$CONTROL" \
  --domicile-command-socket="$COMMAND" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG" ||
  echo "the shell never loaded; the verdict below says what that means" >&2
sleep 1

# 4. Run the app, as `domicile open --app` does. The fragment is the page
# server's address, for the app's <webview>.
RUN="$(command_line "{\"type\":\"run_app\",\"version\":1,\"root\":\"$APP_ROOT\",\"module\":\"app.js\",\"fragment\":\"http://127.0.0.1:$PORT/page\"}")"
echo "run_app was answered: $RUN"
wait_for_line "$TRIES" "GUARD app-answered" "$ENGINE_LOG" ||
  echo "the app's call was never answered; the verdict below says what that means" >&2
wait_for_line "$TRIES" "GUARD app-fetch" "$ENGINE_LOG" ||
  echo "the app never said what it fetched; the verdict below says what that means" >&2
wait_for_line "$TRIES" "GUARD app-isolated" "$ENGINE_LOG" ||
  echo "the app never said whether it is isolated; the verdict below says what that means" >&2
# The absence is watched for from the page's nested request.
if wait_for_line "$TRIES" "GUARD guest nested-asked" "$ENGINE_LOG"; then
  sleep "$WATCH_SECONDS"
else
  echo "the app's <webview> never showed its page, or the page never asked for its own; the verdict below says what that means" >&2
fi

ANSWERED=0
[ "$RUN" = '{"type":"opened"}' ] && ANSWERED=1

# 5. The control: the app's address in a window no app was opened in.
if [ "$NEGATIVE" = "1" ]; then
  ADDRESS="domicile://app-$(printf '%s' "$APP_ROOT" | sha256sum | cut -c1-32)/"
  OPEN="$(command_line "{\"type\":\"open_url\",\"version\":1,\"url\":\"$ADDRESS\",\"app\":true}")"
  echo "open_url $ADDRESS was answered: $OPEN"
  # open_url names the window it opened.
  case "$OPEN" in
    '{"type":"opened","window":"'*'"}') ;;
    *) ANSWERED=0 ;;
  esac
  sleep "$WATCH_SECONDS"
fi

# The readings. A console line ends in Chromium's closing quote; see
# guard-windows-state.sh.
MAINS="$(grep -cE '"GUARD app-main narrow=' "$ENGINE_LOG")"
NARROW=0
grep -qE '"GUARD app-main narrow=true"' "$ENGINE_LOG" && NARROW=1
HELLO=0
grep -qx "app-hello" "$SOCKET_LOG" && HELLO=1
REPLIED=0
grep -qE '"GUARD app-answered written=true"' "$ENGINE_LOG" && REPLIED=1
FETCHED=0
grep -qE '"GUARD app-fetch own=read shell=(empty|refused)"' "$ENGINE_LOG" && FETCHED=1
ISOLATED=0
grep -qE '"GUARD app-isolated isolated=true shared=true"' "$ENGINE_LOG" && ISOLATED=1
ELEMENTS=0
grep -qE '"GUARD app-elements element=unknown interface=undefined embed=undefined webview=webview webview-interface=defined"' "$ENGINE_LOG" && ELEMENTS=1
SHOWN=0
grep -qF '"GUARD guest ' "$ENGINE_LOG" && SHOWN=1
# The page's own <webview> asks the server for /nested if it nests one.
SEALED=0
grep -qE '"GUARD guest element=unknown interface=undefined embed=undefined webview=unknown webview-interface=undefined"' "$ENGINE_LOG" &&
  ! grep -qF '"GET /nested ' "$HTTP_LOG" && SEALED=1

# Without the refusals, the window's request logs that no such window is open,
# and the popup and the profile each make a page.
APP_ID="$(printf '%s' "$APP_ROOT" | sha256sum | cut -c1-32)"
CONFINED=0
grep -qF "made a guest in partition persist:app-$APP_ID." "$ENGINE_LOG" &&
  grep -qF "an app's <webview> asked for a browser window, which only the shell shows" "$ENGINE_LOG" &&
  grep -qF "an app's <webview> asked for an extension's popup, which only the shell shows" "$ENGINE_LOG" &&
  grep -qF "an app's <webview> asked for a browser profile, which only the shell shows" "$ENGINE_LOG" &&
  CONFINED=1

MEASURED="$MODE $ANSWERED $MAINS $NARROW $HELLO $REPLIED $FETCHED $ISOLATED $ELEMENTS $SHOWN $SEALED $CONFINED"
echo
echo "measured: $MEASURED"
echo "  (mode answered mains narrow app-hello replied fetched isolated elements shown sealed confined)"

# Which end to blame. `platform/core/engine/tests/test-app-module-guard.sh` runs this block
# directly. MEASURED is "<mode> <answered> <mains> <narrow> <hello>
# <replied> <fetched> <isolated> <elements> <shown> <sealed> <confined>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"pinned 1 1 1 1 1 1 1 1 1 1 1")
  PASSED="an app module ran: run_app opened its window, its main was handed \
the layer's AppDomicile, its system call crossed to the compositor as an \
app's and back, it is cross-origin isolated, and it has <webview> but not \
<app>, its <webview> showed a page that has neither and nests nothing, and \
it was kept to storage of its own and refused the shell's browser windows, \
extension popups and browser profiles"
  ;;
"unpinned 1 1 1 1 1 1 1 1 1 1 1")
  PASSED="the control is sharp: the app's address in a window no app was \
opened in ran nothing, so only the pinned window runs the app"
  ;;
"unpinned 1 2 "*)
  FAILURE="AN UNPINNED WINDOW RAN THE APP: open_url showed the app's address \
in a window run_app did not open. WebViewGuest::Navigate must refuse it \
(MayShowInWebView with the guest's app_host)"
  ;;
"pinned 0 "* | "unpinned 0 "*)
  FAILURE="the engine did not answer opened: the command socket was not \
bound (--domicile-command-socket), or it refused run_app or open_url -- the \
answers are printed above"
  ;;
"pinned 1 0 "* | "unpinned 1 0 "*)
  FAILURE="the app's main never ran: the app's document was not served \
(ShellURLLoaderFactory::ServeApp, AppRoots), the window was refused it, or \
DomicileApp did not run the module -- the engine log has its console"
  ;;
"pinned 1 1 0 "* | "unpinned 1 1 0 "*)
  FAILURE="main was handed a host with spawn: the app got the shell's \
DomicileHost instead of a DomicileAppHost"
  ;;
"pinned 1 1 1 0 "* | "unpinned 1 1 1 0 "*)
  FAILURE="the compositor never heard app_hello: the app's channel was not \
bound (the AppChannel binder refused it, or the window was not pinned), or it \
said hello as a shell"
  ;;
"pinned 1 1 1 1 0 "* | "unpinned 1 1 1 1 0 "*)
  FAILURE="the app's call was not answered: AppChannel dropped the \
system_reply, or DomicileAppHost did not dispatch it"
  ;;
"pinned 1 1 1 1 1 0 "* | "unpinned 1 1 1 1 1 0 "*)
  FAILURE="the app did not fetch its own file, or read the shell's -- its \
app-fetch line is in the engine log. Blink refuses fetch() on a scheme not \
registered as supporting the Fetch API (patch 0126); \
ShellURLLoaderFactory::MayReadFiles serves a file only to its own origin"
  ;;
"pinned 1 1 1 1 1 1 0 "* | "unpinned 1 1 1 1 1 1 0 "*)
  FAILURE="the app is not cross-origin isolated, or has no \
SharedArrayBuffer -- its app-isolated line is in the engine log. \
NavigationRequest::ComputeCrossOriginIsolationKey isolates an origin \
IsCrossOriginIsolatedOrigin names (patch 0225)"
  ;;
"pinned 1 1 1 1 1 1 1 0 "* | "unpinned 1 1 1 1 1 1 1 0 "*)
  FAILURE="the app lacks <webview> or has part of <app> -- its app-elements \
line is in the engine log. DomicileApp must turn DomicileWebView on and \
never DomicileExternalSurface, which is the shell's (patch 0333)"
  ;;
"pinned 1 1 1 1 1 1 1 1 0 "* | "unpinned 1 1 1 1 1 1 1 1 0 "*)
  FAILURE="the app's <webview> never showed its page: the WebViewGuestHost \
binder refused the app's own document (IsAppsOwnDocument), or the app's \
guest host refused the request -- the engine log says which"
  ;;
"pinned 1 1 1 1 1 1 1 1 1 0 "* | "unpinned 1 1 1 1 1 1 1 1 1 0 "*)
  FAILURE="THE PAGE IN AN APP'S <webview> HAS PART OF <app> OR <webview>, OR \
NESTED A <webview> -- its guest line is in the engine log, and a request for \
/nested is in the page server's. Both features are on only in the shell's \
and an app's documents, and the WebViewGuestHost binder refuses the rest"
  ;;
"pinned 1 1 1 1 1 1 1 1 1 1 0" | "unpinned 1 1 1 1 1 1 1 1 1 1 0")
  FAILURE="AN APP'S <webview> WAS NOT CONFINED: its page was not in \
persist:app-<id>, or it was not refused a browser window, an extension's \
popup or a browser profile -- the engine log lacks a line. \
WebViewGuestHost::CreateGuest must give WebViewEmbedder::kApp its own \
storage (AppsWebViewPartition) and refuse the rest: they are the shell's"
  ;;
*)
  FAILURE="there is no measurement here this guard can place ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-app-module: $FAILURE" "$ENGINE_LOG"
echo "what the engine died of, if it did:" >&2
grep -n -A45 -E "FATAL|Check failed|Received signal" "$ENGINE_LOG" | head -150 >&2
echo "the compositor stand-in heard:" >&2
tail -20 "$SOCKET_LOG" >&2
echo "the page server was asked for:" >&2
tail -20 "$HTTP_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
