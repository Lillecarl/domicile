#!/usr/bin/env bash
# Guard: a tab an extension opens with tabs.create is the profile's, with its
# content scripts, whatever page has the desk's focus.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-extension-tab-partition.sh /build/chromium/src
#
# Runs headless; nothing here is measured in pixels.
#
# WHY THIS EXISTS. DeskTabsCreateFunction asks the desk's active tab to open
# the new one. With an app focused, such as Claude or Gmail, that tab is in
# the app's own partition, and the new tab opened there too, where no
# extension's content scripts run. Claude in Chrome opens its tabs this way,
# so read_page and find, which call a function its content script defines,
# answered "Page script returned empty result". WebViewGuest::RequestWindow
# now opens in the profile's own storage.
#
# The shell shows one page in its own partition, `persist:guard-app`, as an
# app's window is, and every browser window the engine lists. The fixture's
# worker opens a tab from it with tabs.create, then asks each page's isolated
# world whether its content script ran. The compositor stand-in names the
# fixture as `unpacked`, as guard-webview-tabs.sh's does.
#
# Assertions, in order:
#
#   the worker ran
#   tabs.create answered
#   the new tab is listed in no partition (the claim)
#   the content script ran in it (the claim, as Claude in Chrome needs it)
#   the content script did not run in the app's page (the control, in the
#   same run: content scripts stay out of a partition, so the claim's tab is
#   the profile's, not the app's)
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
  annotate "guard-extension-tab-partition: no path to chromium/src was given"
  exit 1
fi

EXTENSION="$SCRIPTS/guard-extension-tab-partition-extension"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-extension-tab-partition-broker}"
CONTROL="${CONTROL:-/tmp/domicile-extension-tab-partition-control}"
PROFILE="${PROFILE:-/tmp/domicile-extension-tab-partition-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-extension-tab-partition-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-extension-tab-partition-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-extension-tab-partition-http.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-extension-tab-partition: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-extension-tab-partition: no python3, and the page it opens is served by one"
  exit 77
}

fresh_broker
rm -f "$CONTROL"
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
  --port 0 --color 1C2E3A >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-extension-tab-partition: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-extension-tab-partition: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 2. The compositor's end, naming the fixture.
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --unpacked "$EXTENSION" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-extension-tab-partition: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 3. The engine, showing the page in its own partition.
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?src=http://127.0.0.1:$PORT/page" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-extension-tab-partition.js" \
  --domicile-control-socket="$CONTROL" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" '"GUARD content-script as=created ' "$ENGINE_LOG" ||
  echo "the created tab's content script was never asked about" >&2

saw() { # $1 fixed string
  grep -qF -- "$1" "$ENGINE_LOG" 2>/dev/null && echo 1 || echo 0
}

RAN=$(saw '"GUARD listening"')
CREATED=$(saw '"GUARD created"')
UNPARTITIONED=$(saw '"GUARD window as=created partition=none"')
CREATED_RAN=$(saw '"GUARD content-script as=created ran=true"')
APP_RAN=$(saw '"GUARD content-script as=app ran=true"')

MEASURED="$RAN $CREATED $UNPARTITIONED $CREATED_RAN $APP_RAN"
echo
echo "measured: $MEASURED"
echo "what the shell and the worker said:"
grep -F '"GUARD ' "$ENGINE_LOG" | tail -8 || true

# WHICH END TO BLAME. `platform/core/engine/tests/test-extension-tab-partition-guard.sh`
# runs this block directly. MEASURED is "<ran> <created> <unpartitioned>
# <created-ran> <app-ran>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 0")
  PASSED="the tab tabs.create opened from an app's page is the profile's, \
and its content script ran; the app's page ran none"
  ;;
"0 "*)
  FAILURE="the fixture's worker never ran: the extension was not installed. \
The compositor stand-in's log says whether it named the fixture; the engine \
log, whether its manifest was refused"
  ;;
"1 0 "*)
  FAILURE="tabs.create never answered: the app's page never loaded, or \
DeskTabsCreateFunction refused -- the GUARD lines above say which"
  ;;
"1 1 0 "*)
  FAILURE="the created tab opened in the app's partition, or was never \
listed: WebViewGuest::RequestWindow must open in the profile's partition"
  ;;
"1 1 1 0 "*)
  FAILURE="the created tab is the profile's and its content script did not \
run: content scripts do not reach a tab the desk opened for an extension"
  ;;
"1 1 1 1 1")
  FAILURE="the content script ran in the app's partition too, so this run \
cannot tell the profile's tab from the app's"
  ;;
*)
  FAILURE="there is no measurement here of any kind ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-extension-tab-partition: $FAILURE" "$ENGINE_LOG"
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
echo "what the server was asked for:" >&2
tail -20 "$HTTP_LOG" >&2
exit 1
