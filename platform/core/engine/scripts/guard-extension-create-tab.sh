#!/usr/bin/env bash
# Guard: tabs.create opens a tab whatever placement an extension asks for, and
# with no address, a blank one, and the tab is in front when it answers unless
# the extension asks for it behind. Addresses it may not open are still refused.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-extension-create-tab.sh /build/chromium/src
#
# Runs headless; nothing here is measured in pixels.
#
# WHY THIS EXISTS. The shell places tabs, so DeskTabsCreateFunction refused a
# call naming `index`, `openerTabId`, `pinned` or `splitWithTabId`, or naming
# no `url`. GoFullPage, OneTab, Tampermonkey and Vimium name one in every call,
# so their main button did nothing.
#
# The fixture's worker makes each call once its page loads. The compositor
# stand-in names the fixture as `unpacked`.
#
# Assertions, in order:
#
#   the worker ran and made every call
#   each placement opened the address asked for (the claim)
#   no address opened about:blank (the claim)
#   the tab is active when tabs.create answers, and not with `active: false`
#   (the claim; AdGuard asks for the window's focus next, which its active tab
#   gets, so its settings opened behind)
#   tabs.update answered with a pin, an opener and autoDiscardable (the claim)
#   javascript:, chrome-untrusted: and devtools: addresses are refused in
#   Chrome's words (the control, in the same run: ignoring a placement opens
#   nothing more)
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
  annotate "guard-extension-create-tab: no path to chromium/src was given"
  exit 1
fi

EXTENSION="$SCRIPTS/guard-extension-create-tab-extension"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-extension-create-tab-broker}"
CONTROL="${CONTROL:-/tmp/domicile-extension-create-tab-control}"
COMMAND="${COMMAND:-/tmp/domicile-extension-create-tab-command}"
PROFILE="${PROFILE:-/tmp/domicile-extension-create-tab-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-extension-create-tab-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-extension-create-tab-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-extension-create-tab-http.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$COMMAND"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-extension-create-tab: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-extension-create-tab: no python3, and the page it opens is served by one"
  exit 77
}

fresh_broker
rm -f "$CONTROL" "$COMMAND"
rm -rf "$PROFILE"
mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. Serve the page.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-webview-content-script-server.py" \
  --still --port 0 --color 1C2E3A >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-extension-create-tab: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-extension-create-tab: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 2. The compositor's end, naming the fixture.
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --unpacked "$EXTENSION" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-extension-create-tab: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 3. The engine.
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-extension-create-tab.js" \
  --domicile-control-socket="$CONTROL" \
  --domicile-command-socket="$COMMAND" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# 4. The page's browser window, as `domicile open` opens one, once the fixture
#    listens. The rest is the fixture's.
TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" '"GUARD listening"' "$ENGINE_LOG"
python3 - "$COMMAND" "http://127.0.0.1:$PORT/page" <<'PY' >&2
import json, socket, sys

path, url = sys.argv[1], sys.argv[2]
try:
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(15)
    connection.connect(path)
    request = {"type": "open_url", "version": 1, "url": url}
    connection.sendall((json.dumps(request) + "\n").encode())
    print("open_url answered:", connection.makefile().readline().strip())
except OSError as failure:
    print("open_url had no answer: %s" % failure)
PY
wait_for_line "$TRIES" '"GUARD done"' "$ENGINE_LOG" ||
  echo "the worker never made every call" >&2

saw() { # $1 fixed string
  grep -qF -- "$1" "$ENGINE_LOG" 2>/dev/null && echo 1 || echo 0
}
opened() { # $1 the call's name
  saw "\"GUARD $1 opened http://127.0.0.1:$PORT/page"
}

RAN=$(saw '"GUARD listening"')
DONE=$(saw '"GUARD done"')
PLACED="$(opened index)$(opened opener)$(opened pinned)$(opened split)"
BLANK=$(saw '"GUARD no-url opened about:blank"')
FRONT="$(saw '"GUARD new active=true front=true"')\
$(saw '"GUARD behind active=false front=false"')"
UPDATED=$(saw '"GUARD update updated"')
SCRIPT=$(saw '"GUARD javascript refused JavaScript URLs are not allowed')
UNTRUSTED=$(saw '"GUARD untrusted refused Cannot navigate to a chrome-untrusted:// page')
DEVTOOLS=$(saw '"GUARD devtools refused Cannot navigate to a devtools:// page')

MEASURED="$RAN $DONE $PLACED $BLANK $FRONT $UPDATED $SCRIPT$UNTRUSTED$DEVTOOLS"
echo
echo "measured: $MEASURED"
echo "what the worker said:"
grep -F '"GUARD ' "$ENGINE_LOG" | tail -12 || true

# WHICH END TO BLAME. `platform/core/engine/tests/test-extension-create-tab-guard.sh`
# runs this block directly. MEASURED is "<ran> <done> <index, opener, pinned,
# split> <blank> <new in front, asked behind> <updated> <javascript, untrusted, devtools refused>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1111 1 11 1 111")
  PASSED="tabs.create opened a tab for every placement and for no address, in \
front unless asked behind, \
tabs.update answered, and the addresses no extension may open were refused"
  ;;
"0 "*)
  FAILURE="the fixture's worker never ran: the extension was not installed. \
The compositor stand-in's log says whether it named the fixture; the engine \
log, whether its manifest was refused"
  ;;
"1 0 "*)
  FAILURE="the worker never made every call: the page never opened, \
or a call never answered -- the GUARD lines above say which"
  ;;
"1 1 1111 1 11 1 "*)
  FAILURE="an extension opened an address it may not, or was refused it in \
other words: PrepareURLForNavigation must check every address"
  ;;
"1 1 1111 1 "[01][01]" 1 "*)
  FAILURE="a new tab was not the active one when tabs.create answered, or was \
with 'active: false': DomicileWindowController::Activate"
  ;;
"1 1 "*)
  FAILURE="a call was refused for what the shell decides: \
DeskTabsCreateFunction or DeskTabsUpdateFunction must ignore it -- the GUARD \
lines above say which"
  ;;
*)
  FAILURE="there is no measurement here of any kind ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-extension-create-tab: $FAILURE" "$ENGINE_LOG"
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
echo "what the server was asked for:" >&2
tail -20 "$HTTP_LOG" >&2
exit 1
