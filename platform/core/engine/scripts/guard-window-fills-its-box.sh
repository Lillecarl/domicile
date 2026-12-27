#!/usr/bin/env bash
# A window whose shell sets no states is told to fill its `<app>` box.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-window-fills-its-box.sh /build/chromium/src
#
# A client told no states may keep its own shape: mpv keeps its film's, and the
# engine then stretches it over the box. The page (spike-page.html) draws one
# window and never calls `domicile.windows.setStates`. test-client opens it and
# traces every configure.
#
# The claims: a client is told it is tiled on every edge, and one bound below
# `xdg_wm_base` version 2, which has no tiled states, that it is maximized.
#
# Only the engine sends boxes, so the compositor's own tests cannot check this.
# What a shell sets is theirs: platform/core/compositor/tests/window_states.rs.
#
# NEGATIVE=1 runs the control: the page draws another window, so this one has
# no box and must be told neither.
#
# Headless and composited on the CPU, so it needs no card.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-window-fills-its-box: no path to chromium/src was given"
  exit 1
fi

ROOT="$(cd "$SCRIPTS/../../../.." && pwd)"
OUT="${OUT:-out/Domicile}"
BUILT="${BUILT:-$ROOT/target/debug}"
NEGATIVE="${NEGATIVE:-0}"
# How long the client has to hear its states, in half seconds.
LOOKS="${LOOKS:-120}"

WORK="$(mktemp -d /tmp/domicile-fills-its-box.XXXXXX)"
STARTED=()
stop_the_desk() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
    wait "${STARTED[@]}" 2>/dev/null
  fi
  STARTED=()
}
cleanup() {
  stop_the_desk
  remove_profile "$WORK"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-window-fills-its-box: no engine at $CHROMIUM/$OUT/chrome; build it with ./scripts/build.sh"
  exit 1
}
for binary in domicile-compositor test-client; do
  [ -x "$BUILT/$binary" ] || {
    annotate "guard-window-fills-its-box: no $binary in $BUILT; build it with cargo build -p domicile-compositor"
    exit 1
  }
done

# Waits until `$2` is true, or fails naming `$1` and quoting `$3`.
wait_until() { # what, command, log
  local _
  for _ in $(seq 1 "$LOOKS"); do
    eval "$2" && return 0
    sleep 0.5
  done
  annotate_from "guard-window-fills-its-box: $1" "$3"
  tail -20 "$3" >&2
  exit 1
}

# Starts a desk whose page draws the window `$2` names, opens one window with
# the arguments after it, and leaves the client's trace in `$1/client.log`.
open_a_window() { # directory, drawn app id, test-client arguments...
  local desk="$1" drawn="$2"
  shift 2
  mkdir -p "$desk/profile" "$desk/run"
  chmod 700 "$desk/run"
  touch "$desk/client.log"

  "$CHROMIUM/$OUT/chrome" \
    --ozone-platform=headless --disable-gpu \
    --no-sandbox --password-store=basic --no-first-run \
    --disable-component-update \
    --user-data-dir="$desk/profile" \
    --window-size=1024,768 \
    --domicile-shell-root="$SCRIPTS" \
    --enable-logging=stderr --log-level=0 \
    --domicile-broker-socket="$desk/broker" \
    "domicile://shell/spike-page.html?app=$drawn" >"$desk/engine.log" 2>&1 &
  STARTED+=($!)
  wait_until "the page never asked to embed" "[ -S '$desk/broker' ]" \
    "$desk/engine.log"

  XDG_RUNTIME_DIR="$desk/run" \
  LD_LIBRARY_PATH="$CHROMIUM/$OUT${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
  RUST_LOG="info,domicile_compositor=debug" \
    "$BUILT/domicile-compositor" \
      --chrome-socket "$desk/run/chrome.sock" \
      --session "$desk/run/session" \
      --engine-socket "$desk/broker" \
      --expect-a-page no \
      --software-compositing yes >"$desk/compositor.log" 2>&1 &
  STARTED+=($!)
  wait_until "the compositor never bound its sockets" \
    "grep -q 'chrome protocol socket up' '$desk/compositor.log'" \
    "$desk/compositor.log"

  XDG_RUNTIME_DIR="$desk/run" \
  WAYLAND_DISPLAY="$(grep -oE "wayland-[0-9]+" "$desk/compositor.log" | head -1)" \
    "$BUILT/test-client" --title film --trace "$@" >"$desk/client.log" 2>&1 &
  STARTED+=($!)
}

# The last states the client in `$1` was told, such as `tiled_left`.
last_states() { # directory
  grep -oE "\.states\([^)]*\)" "$1/client.log" | tail -1
}

TILED=".states(tiled_left tiled_right tiled_top tiled_bottom)"

if [ "$NEGATIVE" = "1" ]; then
  open_a_window "$WORK/undrawn" "app-other"
  wait_until "the window never reached the compositor" \
    "grep -q 'app-1' '$WORK/undrawn/compositor.log'" \
    "$WORK/undrawn/compositor.log"
  sleep 3
  SAID="$(last_states "$WORK/undrawn")"
  if [ "$SAID" = ".states()" ]; then
    echo "PASS: negative control: a window no page draws is told no states"
    exit 0
  fi
  annotate "guard-window-fills-its-box negative control: a window with no box was told ${SAID:-nothing}"
  exit 1
fi

open_a_window "$WORK/tiled" "app-1"
wait_until "a window no shell set states for was never told it is tiled" \
  "[ '$TILED' = \"\$(last_states '$WORK/tiled')\" ]" "$WORK/tiled/client.log"
stop_the_desk

open_a_window "$WORK/old" "app-1" --xdg-wm-base-v1
wait_until "a client too old for tiled states was never maximized" \
  "[ '.states(maximized)' = \"\$(last_states '$WORK/old')\" ]" \
  "$WORK/old/client.log"

echo "PASS: a window whose shell sets no states is told to fill its box"
