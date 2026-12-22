#!/usr/bin/env bash
# An iframe's renderer outlives its frame by a second, then exits.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-iframe-renderer-lingers.sh /build/chromium/src
#
# Headless and software-composited like the other <webview> guards.
#
# Why: a renderer that exits takes the images its last frame shows with it, and
# viz may draw that frame again before the page's next one lands. It then draws
# the iframe white, and logs "ProduceSkia: Trying to Produce a Skia
# representation from a non-existent mailbox" for each image (#3445). That race
# needs a GPU and a busy page, so this guard times the exit instead.
#
# A page in a <webview> adds an iframe from another site, waits for it to load
# and navigates it to a third site; then the same with one it removes. Asserted,
# for each: its renderer exits, and no sooner than LINGER_MS after the page took
# the iframe away (patch 0355).
#
# Control: NEGATIVE=1 kills each renderer as its iframe goes. Both must be seen
# to exit sooner than LINGER_MS, so the guard can tell an early exit.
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
  annotate "guard-iframe-renderer-lingers: no path to chromium/src was given"
  exit 1
fi

# kSubframeRendererLinger in patch 0355.
LINGER_MS=1000

# NEGATIVE=1 kills the renderers. See the header.
NEGATIVE="${NEGATIVE:-0}"
WHICH=""
KILL=()
[ "$NEGATIVE" = "1" ] && WHICH="-negative" && KILL=(--kill)

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-iframe-renderer-lingers$WHICH-broker}"
PROFILE="${PROFILE:-/tmp/domicile-iframe-renderer-lingers$WHICH-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-iframe-renderer-lingers$WHICH-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-iframe-renderer-lingers$WHICH-http.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-iframe-renderer-lingers: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-iframe-renderer-lingers: no python3, which serves the page and times the renderers"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF -- "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. The page and its iframes, and the watch on their renderers.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-iframe-renderer-lingers.py" --port 0 \
  --profile "$PROFILE" "${KILL[@]}" >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-iframe-renderer-lingers: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-iframe-renderer-lingers: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 2. The engine. With no spare renderer, the one an iframe adds is its own.
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --disable-features=SpareRendererForSitePerProcess \
  --host-resolver-rules="MAP *.test 127.0.0.1" \
  --app="domicile://shell/?src=http://page.test:$PORT/page" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-iframe-renderer-lingers.js" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

for FRAME in navigated removed; do
  wait_for_line $((FOR_SECONDS * 4)) " frame=$FRAME" "$HTTP_LOG" ||
    echo "nothing was said of the $FRAME iframe's renderer" >&2
done

# How long a frame's renderer stayed: `early`, `lingered`, `never` (it did not
# exit) or `unseen`.
stay() { # $1 frame
  local after
  after="$(sed -n "s/^GUARD exit frame=$1 after_ms=//p" "$HTTP_LOG")"
  case "$after" in
  "") echo unseen ;;
  never) echo never ;;
  *) [ "$after" -ge "$LINGER_MS" ] && echo lingered || echo early ;;
  esac
}

SAW_SHELL=0
grep -qF "GUARD shell-loaded" "$ENGINE_LOG" && SAW_SHELL=1
MEASURED="$NEGATIVE $SAW_SHELL $(stay navigated) $(stay removed)"
echo
echo "measured: $MEASURED"
echo "  (negative shell navigated removed)"
grep "^GUARD" "$HTTP_LOG"

case "$MEASURED" in
"0 1 lingered lingered")
  echo "PASS: the renderer of an iframe that navigated or was removed stayed \
$LINGER_MS ms, then exited"
  exit 0
  ;;
"1 1 early early")
  echo "PASS: the control is sharp: a renderer killed as its iframe went was \
seen to exit early"
  exit 0
  ;;
*" 0 "*)
  FAILURE="the shell page never ran, so nothing here was set up"
  ;;
*unseen*)
  FAILURE="an iframe's renderer was never timed: the page did not get that \
far, or the iframe did not get one renderer of its own"
  ;;
*never*)
  FAILURE="AN IFRAME'S RENDERER NEVER EXITED once its frame went, so it leaks"
  ;;
"0 1 "*)
  FAILURE="AN IFRAME'S RENDERER EXITED AS ITS FRAME WENT, so viz draws the \
frame white if it draws it again (patch 0355)"
  ;;
*)
  FAILURE="the control's killed renderers were not seen to exit early"
  ;;
esac

annotate_from "guard-iframe-renderer-lingers: $FAILURE" "$HTTP_LOG"
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
