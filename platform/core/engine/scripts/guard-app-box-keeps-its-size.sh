#!/usr/bin/env bash
# An `<app>`'s layer is the size its client draws at, wherever it is on the
# page.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-app-box-keeps-its-size.sh /build/chromium/src
#
# A layer a pixel taller or shorter than the client's frame stretches it, and
# blurs every line of text in the window. The page lays out `<app>`s 20.5 and
# 20.25 pixels tall at whole, quarter, half and three-quarter pixels, as a
# fractional display scale does. DevTools must show every layer 21 and 20
# pixels tall: the height `LayoutAppSurface` configures the client at. Snapping
# the edges where they land makes some 20 and 21.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-ports.sh
. "$SCRIPTS/lib-ports.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-app-box-keeps-its-size: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-app-box-keeps-its-size-broker}"
PROFILE="${PROFILE:-/tmp/domicile-app-box-keeps-its-size-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-app-box-keeps-its-size-engine.log}"
LAYERS_LOG="${LAYERS_LOG:-/tmp/domicile-app-box-keeps-its-size-layers.log}"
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
  annotate "guard-app-box-keeps-its-size: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-app-box-keeps-its-size: no python3, which reads the layers"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-app-box-keeps-its-size.js" \
  --remote-debugging-port=0 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size=1024,768 \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
for _ in $(seq 1 "$TRIES"); do
  grep -qF "GUARD laid-out" "$ENGINE_LOG" && break
  sleep 0.25
done
# The closing quote is Chromium's and keeps the match on the message: see
# guard-windows-state.sh.
read -r _ _ TALLER SHORTER < <(grep -oE '"GUARD laid-out [^"]*"' "$ENGINE_LOG" | tr -d '"')
[ -n "${SHORTER:-}" ] || {
  annotate_from "guard-app-box-keeps-its-size: the shell module never laid the windows out" "$ENGINE_LOG"
  tail -40 "$ENGINE_LOG" >&2
  exit 1
}
DEBUG_PORT="$(devtools_port "$PROFILE" "$TRIES")" || {
  annotate_from "guard-app-box-keeps-its-size: the engine never said which debugging port it took" "$ENGINE_LOG"
  exit 1
}

# shellcheck disable=SC2046 # One argument a width.
timeout "$FOR_SECONDS" python3 "$SCRIPTS/guard-app-box-keeps-its-size-layers.py" \
  --port "$DEBUG_PORT" $(tr ',' ' ' <<<"$TALLER,$SHORTER") >"$LAYERS_LOG" 2>&1 || {
  annotate_from "guard-app-box-keeps-its-size: DevTools never showed a layer for every window" "$LAYERS_LOG"
  cat "$LAYERS_LOG" >&2
  exit 1
}
HEIGHTS="$(cut -d' ' -f2 "$LAYERS_LOG" | xargs)"
WANTED="21 21 21 21 20 20 20 20"

echo "layers: $HEIGHTS"
if [ "$HEIGHTS" != "$WANTED" ]; then
  FAILURE="the layers are $HEIGHTS pixels tall where the clients draw $WANTED, so a window blurs at some places on the page"
  annotate_from "guard-app-box-keeps-its-size: $FAILURE" "$LAYERS_LOG"
  echo "guard-app-box-keeps-its-size: $FAILURE" >&2
  exit 1
fi
echo "PASS: a window's layer keeps its size wherever it is on the page"
