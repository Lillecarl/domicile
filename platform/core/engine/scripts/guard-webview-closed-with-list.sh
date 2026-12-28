#!/usr/bin/env bash
# A page whose <select> list is open closes, and the engine keeps running.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-webview-closed-with-list.sh /build/chromium/src
#
# Headless and software-composited like the other <webview> guards. It reads
# the engine's log only.
#
# Why: an open list is a widget that owns itself and points at its page's
# FrameTree. Closing the page left the list to the renderer, which closed it
# only after the tree was freed, and a checked engine ends at such a pointer
# (patch 0471). An extension's popup that closes itself did this.
#
# A press opens the list of a page in a <webview>, the page closes itself, and
# the shell removes the <webview>. Another page of the site keeps their renderer
# running: one that goes with its page takes the list along in time.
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
  annotate "guard-webview-closed-with-list: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-webview-closed-with-list-broker}"
PROFILE="${PROFILE:-/tmp/domicile-webview-closed-with-list-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-webview-closed-with-list-engine.log}"
CLICK_LOG="${CLICK_LOG:-/tmp/domicile-webview-closed-with-list-click.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-webview-closed-with-list-http.log}"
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
  annotate "guard-webview-closed-with-list: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-webview-closed-with-list: no python3, which serves the page and presses"
  exit 77
}

rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-webview-closed-with-list-server.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
for _ in $(seq 1 240); do
  grep -qF "serving" "$HTTP_LOG" 2>/dev/null && break
  sleep 0.25
done
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-webview-closed-with-list: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

fresh_broker
rm -rf "$PROFILE"
rm -f "$ENGINE_LOG"
mkdir -p "$PROFILE"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?src=http://127.0.0.1:$PORT" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-closed-with-list.js" \
  --remote-debugging-port=0 \
  --window-size=800,600 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
ENGINE=$!
STARTED+=("$ENGINE")

said() { grep -qF "GUARD $1" "$ENGINE_LOG" 2>/dev/null && echo 1 || echo 0; }

wait_for() { # $1 what the guard's pages say
  for _ in $(seq 1 $((FOR_SECONDS * 4))); do
    [ "$(said "$1")" = 1 ] && return
    kill -0 "$ENGINE" 2>/dev/null || return
    sleep 0.25
  done
}

wait_for loaded
rm -f "$CLICK_LOG"
if DEBUG_PORT="$(devtools_port "$PROFILE" $((FOR_SECONDS * 4)))"; then
  python3 "$SCRIPTS/guard-webview-click-mouse.py" \
    --port "$DEBUG_PORT" --x 400 --y 100 >"$CLICK_LOG" 2>&1 ||
    echo "the press on the list could not be made; see $CLICK_LOG" >&2
fi
wait_for outlived
RUNNING=1
kill -0 "$ENGINE" 2>/dev/null || RUNNING=0

MEASURED="$RUNNING $(said loaded) $(said list-open) $(said closed) $(said outlived)"
echo "measured: $MEASURED"
echo "  (running loaded list-open closed outlived)"

# `platform/core/engine/tests/test-webview-closed-with-list-guard.sh` runs this
# block.
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 1")
  PASSED="a page closed with its list open, and the engine kept running"
  ;;
"0 1 1 "*)
  FAILURE="A PAGE THAT CLOSED WITH ITS LIST OPEN ENDED THE ENGINE: the list \
outlived the page's FrameTree (patch 0471, ~WebContentsImpl)"
  ;;
"0 "*) FAILURE="the engine ended before the list opened" ;;
"1 0 "*) FAILURE="the pages never loaded" ;;
"1 1 0 "*) FAILURE="the press opened no list" ;;
"1 1 1 0 "*) FAILURE="the shell never heard the page close" ;;
*) FAILURE="the shell stopped once the page was gone" ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi
annotate_from "guard-webview-closed-with-list: $FAILURE" "$ENGINE_LOG"
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
