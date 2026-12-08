#!/usr/bin/env bash
# A subsurface that changes size with no commit after it is shown at its new
# size, not its old one stretched or squeezed into the new.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/under-wayland.sh /build/chromium/src \
#     ./platform/core/engine/scripts/guard-resized-bubble.sh /build/chromium/src
#
# `test-client --resized-bubble` opens a desync subsurface bubble 120 tall,
# a 40-row #C04020 band over #339966, and every eight seconds changes its
# height and then commits nothing: its viewport alone cuts it to 60, as
# Chromium shrinks its address bar's suggestions, then a new buffer draws it
# 120 again. The bubble's size reaches the engine only through its parent's
# frame, which embeds it at a new box, so a frame shown at the old box is
# stretched or squeezed until the client commits again. The shell
# (guard-resized-bubble.js) draws the window's one `<app>`; the compositor
# casts its monitor to PipeWire (`DOMICILE_CAST_MONITOR`), and
# `domicile-test-cast-reader` prints where both colors are in each frame.
# The claim: late in each height's hold, the band is 40 rows tall (a third of
# its width, at any scale) in every frame. Stretched to 60 the band is 60;
# squeezed into 60 it is 20.
#
# Control: NEGATIVE=1 runs the client with `--stretched-bubble`, which cuts
# the bubble short with a buffer whose band is stretched, as a stale frame
# shows it. The band must be the wrong height after that resize, so the claim
# can see one.
#
# See docs/architecture/WINDOW-COMPOSITING.md#subsurfaces.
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
  annotate "guard-resized-bubble: no path to chromium/src was given"
  exit 1
fi

ROOT="$(cd "$SCRIPTS/../../../.." && pwd)"

# `POPUP_COLOR` and `STRIPE_COLOR` in tools/testing/client/src/window.rs: the band
# at the bubble's top, and the rest of it.
BAND="C04020"
REST="339966"
# `RESIZED_BUBBLE_BAND` and `RESIZED_BUBBLE`'s width: shown at its size, the
# band is a third as tall as it is wide, whatever the screen's scale.
BAND_HEIGHT=40
BAND_WIDTH=120

# NEGATIVE=1 runs the control. See the header.
NEGATIVE="${NEGATIVE:-0}"
MODE="resized"
STRETCHED=()
[ "$NEGATIVE" = "1" ] && MODE="control" && STRETCHED=(--stretched-bubble)

# The client holds each height for eight seconds (`RESIZED_BUBBLE_HOLDS_FOR`):
# a cast sends a frame only when the screen changes, a few a second here.
# Each hold's frames are checked from its middle to a fifth before its end:
# long after the resize, and clear of the frames read between the next resize
# and the guard seeing it in the client's log. By share, not count, since the
# cast's frames come at their own rate. At least `SETTLED` frames.
SETTLED="${SETTLED:-3}"
# Most frames to read: the reader stops once both holds are seen.
FRAMES="${FRAMES:-3000}"
# Must outlast the whole run: the client is what keeps frames coming.
CLIENT_LIVES_FOR="${CLIENT_LIVES_FOR:-600}"
FOR_SECONDS="${FOR_SECONDS:-120}"

OUT="${OUT:-out/Domicile}"
WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"
# Not any other guard's paths.
BROKER="${BROKER:-/tmp/domicile-resized-bubble-broker}"
PROFILE="${PROFILE:-/tmp/domicile-resized-bubble-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-resized-bubble$WHICH-engine.log}"
COMP_LOG="${COMP_LOG:-/tmp/domicile-resized-bubble$WHICH-compositor.log}"
FRAMES_LOG="${FRAMES_LOG:-/tmp/domicile-resized-bubble$WHICH-frames.log}"
RUNTIME="${XDG_RUNTIME_DIR:-/tmp}"
COMPOSITOR="$ROOT/target/debug/domicile-compositor"
CLIENT="$ROOT/target/debug/test-client"
READER="$ROOT/target/debug/domicile-test-cast-reader"
# In /tmp, not the job's deep `$TMPDIR`: PipeWire's socket is in it, and a
# socket path has a 107-byte limit.
STAGE="$(mktemp -d /tmp/domicile-resized-bubble.XXXXXX)"
CLI_LOG="$STAGE/client.log"
PW_LOG="$STAGE/pipewire.log"
READER_LOG="$STAGE/reader.log"
# PipeWire's own runtime directory, so this run's daemon is the only one its
# clients find, whatever else runs on the machine.
export PIPEWIRE_RUNTIME_DIR="$STAGE/pipewire"
mkdir -p "$PIPEWIRE_RUNTIME_DIR"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -rf "$STAGE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-resized-bubble: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
[ -f "$CHROMIUM/$OUT/libdomicile_engine.so" ] || {
  annotate "guard-resized-bubble: no libdomicile_engine.so in $CHROMIUM/$OUT; build it with autoninja -C $OUT domicile_engine"
  exit 1
}
for binary in "$COMPOSITOR" "$CLIENT" "$READER"; do
  [ -x "$binary" ] || {
    annotate "guard-resized-bubble: no $binary; build it with cargo build -p domicile-compositor"
    exit 1
  }
done
for tool in pipewire pw-link; do
  command -v "$tool" >/dev/null || {
    skip "guard-resized-bubble: no $tool, and the frames are read through PipeWire"
    exit 77
  }
done

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -aqF -- "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. PipeWire, with no session manager: the guard links the reader itself.
rm -f "$PW_LOG"
pipewire >"$PW_LOG" 2>&1 &
STARTED+=($!)
for _ in $(seq 1 100); do
  [ -S "$PIPEWIRE_RUNTIME_DIR/pipewire-0" ] && break
  sleep 0.05
done
[ -S "$PIPEWIRE_RUNTIME_DIR/pipewire-0" ] || {
  annotate_from "guard-resized-bubble: pipewire made no socket" "$PW_LOG"
  exit 1
}

# 2. The engine on the guard's shell.
export XDG_RUNTIME_DIR="$RUNTIME"
COMP_SOCK="$RUNTIME/domicile-resized-bubble.sock"
fresh_broker
rm -f "$COMP_SOCK" "$COMP_SOCK.session" "$ENGINE_LOG" "$COMP_LOG" "$FRAMES_LOG"
rm -rf "$PROFILE"; mkdir -p "$PROFILE"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=wayland \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module=guard-resized-bubble.js \
  --domicile-control-socket="$COMP_SOCK" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size=1024,768 \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

for _ in $(seq 1 240); do [ -S "$BROKER" ] && break; sleep 0.5; done
[ -S "$BROKER" ] || {
  annotate_from "guard-resized-bubble: the engine never opened its broker socket at $BROKER" "$ENGINE_LOG"
  last_words "$ENGINE_LOG" >&2
  exit 1
}

# 3. The compositor, casting its one monitor: nested, that is the engine's
#    window.
LD_LIBRARY_PATH="$CHROMIUM/$OUT${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
RUST_LOG="${RUST_LOG:-info,domicile_compositor=debug}" \
DOMICILE_CAST_MONITOR=domicile-0 \
  "$COMPOSITOR" \
    --chrome-socket "$COMP_SOCK" \
    --session "$COMP_SOCK.session" \
    --engine-socket "$BROKER" >"$COMP_LOG" 2>&1 &
COMP=$!
STARTED+=("$COMP")

# The host announces windows only after the shell agrees the protocol, so a
# client started earlier is announced to nobody.
wait_for_line 360 "chrome agreed the protocol" "$COMP_LOG" || {
  annotate_from "guard-resized-bubble: the shell never joined the compositor" "$COMP_LOG"
  tail -20 "$COMP_LOG" >&2
  exit 1
}
# Only the apps' display: under `under-wayland.sh` another is the host's.
CLIENT_DISPLAY=$(grep -a "apps connect here" "$COMP_LOG" | grep -aoE "wayland-[0-9]+" | head -1)
[ -n "$CLIENT_DISPLAY" ] || {
  annotate_from "guard-resized-bubble: the compositor never named its Wayland display" "$COMP_LOG"
  exit 1
}

# 4. The client: its window and the bubble over it.
rm -f "$CLI_LOG"
echo "driving test-client --resized-bubble"
WAYLAND_DISPLAY="$CLIENT_DISPLAY" timeout "$CLIENT_LIVES_FOR" \
  "$CLIENT" --title resized --resized-bubble --trace "${STRETCHED[@]}" >"$CLI_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
# The window's `<app>` is on the page.
for _ in $(seq 1 "$TRIES"); do
  [ "$(grep -ac "GUARD drawn" "$ENGINE_LOG")" -ge 1 ] && break
  sleep 0.25
done
wait_for_line "$TRIES" "cast ready" "$COMP_LOG" || {
  annotate_from "guard-resized-bubble: the compositor never said its monitor cast was ready" "$COMP_LOG"
  grep -aE "cast|PipeWire|capture" "$COMP_LOG" | tail -12 | sed 's/^/  /' >&2
  exit 1
}

# 5. The reader, linked to the cast once: the cast ends when its consumer
#    leaves.
rm -f "$READER_LOG"
timeout "$FOR_SECONDS" "$READER" "$FRAMES" "$BAND" "$REST" >"$FRAMES_LOG" 2>"$READER_LOG" &
READING=$!
STARTED+=("$READING")
for _ in $(seq 1 100); do
  pw-link -i 2>/dev/null | grep -q "domicile-test-cast-reader:" && break
  sleep 0.05
done
pw-link "domicile-cast:capture_1" "domicile-test-cast-reader:input_1" ||
  echo "pw-link could not link the cast to the reader; the verdict says what that cost" >&2

# 6. Where each hold ends: the frames read when the client says it changed
#    height again. Short is the first hold, tall the second.
frames_when() { # the client's trace line, how many times it is said
  for _ in $(seq 1 "$TRIES"); do
    if [ "$(grep -acF -- "$1" "$CLI_LOG")" -ge "$2" ]; then
      grep -ac '^frame ' "$FRAMES_LOG"
      return 0
    fi
    sleep 0.25
  done
  annotate_from "guard-resized-bubble: the client never said $1 $2 time(s)" "$CLI_LOG"
  return 1
}
SHORT_STARTS="$(frames_when "resized_to(60)" 1)" || exit 1
SHORT_ENDS="$(frames_when "resized_to(120)" 1)" || exit 1
TALL_ENDS="$(frames_when "resized_to(60)" 2)" || exit 1
kill "$READING" 2>/dev/null
wait "$READING"
echo "the reader read $(grep -c '^frame ' "$FRAMES_LOG") frame(s); the short hold was frames $SHORT_STARTS to $SHORT_ENDS, the tall to $TALL_ENDS"

# Of the frames from the middle of a hold to a fifth before its end: how many
# were read, how many show the band, and in how many of those it is not a
# third as tall as it is wide, give or take a row and a half of rounding.
#
# `platform/core/engine/tests/test-resized-bubble-guard.sh` runs this function directly.
measure() { # the reader's frames, the frames read when the hold began and ended
  awk -v band="#$BAND" -v height="$BAND_HEIGHT" -v width="$BAND_WIDTH" \
    -v first="$(($2 + ($3 - $2) / 2 + 1))" -v last="$(($3 - ($3 - $2) / 5))" '
    /^frame / { lines[++frames] = $0 }
    END {
      for (n = first; n <= last; n++) {
        if (n < 1 || n > frames) continue
        seen++
        count = split(lines[n], field, " ")
        shown = ""
        for (i = 1; i + 3 <= count; i++) {
          if (field[i] != band || field[i + 1] != "at") continue
          shown = field[i + 3]
        }
        if (shown == "") continue
        with++
        split(shown, size, "x")
        apart = size[2] * width - size[1] * height
        if (apart < -1.5 * width || apart > 1.5 * width) off++
      }
      print seen + 0, with + 0, off + 0
    }
  ' "$1"
}

MEASURED="$MODE $(measure "$FRAMES_LOG" "$SHORT_STARTS" "$SHORT_ENDS") $(measure "$FRAMES_LOG" "$SHORT_ENDS" "$TALL_ENDS")"
echo
echo "measured: $MEASURED"
echo "  (mode, then frames with-the-band off late in the short hold and the tall)"

# Which end to blame. `platform/core/engine/tests/test-resized-bubble-guard.sh` runs this block
# directly. MEASURED is "<mode> <frames> <with> <off> <frames> <with> <off>".
FAILURE=""
PASSED=""
read -r MODE_READ SHORT_FRAMES SHORT_WITH SHORT_OFF TALL_FRAMES TALL_WITH TALL_OFF <<<"$MEASURED"
if [ "${MODE_READ:-}" != "resized" ] && [ "${MODE_READ:-}" != "control" ]; then
  FAILURE="there is no measurement here this guard can place ($MEASURED): \
the run did not get as far as reading, or ran a mode this guard does not know"
elif [ "$SHORT_FRAMES" -lt "$SETTLED" ] || [ "$TALL_FRAMES" -lt "$SETTLED" ]; then
  FAILURE="the cast sent too few frames late in each hold ($SHORT_FRAMES and \
$TALL_FRAMES, of at least $SETTLED) to see it settle: the reader was never \
linked, or the compositor captured nothing (the reader's and the \
compositor's logs say which)"
elif [ "$SHORT_WITH" -lt "$SHORT_FRAMES" ] || [ "$TALL_WITH" -lt "$TALL_FRAMES" ]; then
  FAILURE="only $SHORT_WITH of $SHORT_FRAMES and $TALL_WITH of $TALL_FRAMES \
frames late in each hold show the bubble's band: the window's frame did not \
draw it, or the client never opened it"
elif [ "$MODE_READ" = "resized" ] && [ "$SHORT_OFF" -gt 0 ]; then
  FAILURE="THE BUBBLE STAYED STRETCHED: seconds after its viewport cut it \
short, its band was the wrong height in $SHORT_OFF of $SHORT_FRAMES frames \
late in the hold. Its frame was shown at its old size"
elif [ "$MODE_READ" = "resized" ] && [ "$TALL_OFF" -gt 0 ]; then
  FAILURE="THE BUBBLE STAYED SQUEEZED: seconds after it was drawn tall \
again, its band was the wrong height in $TALL_OFF of $TALL_FRAMES frames \
late in the hold. Its frame was shown at its old size"
elif [ "$MODE_READ" = "resized" ]; then
  PASSED="late in each hold, the band is its height in all $SHORT_FRAMES and \
$TALL_FRAMES frames: the bubble is shown at its new size"
elif [ "$SHORT_OFF" -eq 0 ]; then
  FAILURE="the control cut its bubble short with a stretched band, yet the \
band was its height in all $SHORT_FRAMES frames late in the hold, so the \
guard cannot see a stretched bubble"
else
  PASSED="the control is sharp: a stretched band is the wrong height in \
$SHORT_OFF of $SHORT_FRAMES frames late in the hold"
fi

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-resized-bubble: $FAILURE" "$COMP_LOG"
for end in "${SHORT_ENDS:-0}" "${TALL_ENDS:-0}"; do
  echo "the frames read up to the end of the hold at frame $end:" >&2
  grep '^frame ' "$FRAMES_LOG" | head -n "$end" | tail -n 5 | sed 's/^/  /' >&2
done
echo "the reader said:" >&2
tail -10 "$READER_LOG" | sed 's/^/  /' >&2
echo "the page said:" >&2
grep -aE "GUARD|domicile:" "$ENGINE_LOG" | tail -12 | cut -c1-200 | sed 's/^/  /' >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
echo "the compositor's last words:" >&2
grep -aE "cast|engine|frame sink|subsurface|ERROR|WARN" "$COMP_LOG" | tail -30 | sed 's/^/  /' >&2
echo "the client said:" >&2
grep -av "release()" "$CLI_LOG" | tail -8 | sed 's/^/  /' >&2
# Last, since a check's report keeps only the tail of its output.
echo "the band in each frame read, by hold, as <frame> <band>:" >&2
awk -v band="#$BAND" -v short="${SHORT_STARTS:-0}" -v tall="${SHORT_ENDS:-0}" '
  /^frame / {
    frames++
    shown = "nowhere"
    for (i = 1; i + 3 <= NF; i++) if ($i == band && $(i + 1) == "at") shown = $(i + 3)
    hold = frames <= short ? "before" : frames <= tall ? "short" : "tall"
    if (shown != last[hold]) printf "  %s %d %s\n", hold, frames, shown
    last[hold] = shown
  }
' "$FRAMES_LOG" | tail -20 >&2
echo "measured: $MEASURED (frames $SHORT_STARTS, $SHORT_ENDS, $TALL_ENDS)" >&2
echo "guard-resized-bubble: $FAILURE" >&2
exit 1
