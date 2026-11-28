#!/usr/bin/env bash
# Measures keystroke to pixel through the engine with a real client.
#
#   nix develop .#full --command \
#     ./packages/domicile-engine/scripts/under-wayland.sh /build/chromium/src \
#     ./packages/domicile-engine/scripts/guard-latency.sh /build/chromium/src
#
# On a console login with a panel, run it directly, not under under-wayland.sh:
#
#   PLATFORM=drm nix develop .#full --command \
#     ./packages/domicile-engine/scripts/guard-latency.sh /build/chromium/src
#
# Covers a key reaching the client, the client drawing, and the pixel reaching
# the page. See `latency.rs` and
# docs/architecture/ENGINE-FORK-MEASUREMENTS.md#keystroke-to-pixel.
#
# Asserts that `commit to draw`, a client's commit to viz starting the draw
# that shows it, is within `DRAW_FRAMES` display frames, so the embedding adds
# no stage of its own. A stage of its own moves every round by a frame.
#
# - Each round's key is pressed at a different point of the display frame
#   (`key_phase` in `latency.rs`), so the median covers every phase. A key
#   pressed at the same point each round reads the same whole number of frames
#   every round, and which number depends on where the run falls.
# - The probe still has to see each key's color, or the round is abandoned,
#   moved or late, and the run fails: the drawn frame is the client's answer,
#   on the page.
# - `commit to pixel`, timed by the probe, is reported but not asserted. The
#   probe is a blocking `CopyOutputRequest` and a readback, so it reads 15, 31
#   or 40 ms on the same code depending on where it lands in the frame.
# - The display frame is the interval viz reports with each presented frame.
#   The floor is checked against it, to catch a frame the display is not
#   running at.
# - `commit to present` and `commit to swap` are reported but not asserted.
#   Nested, presenting waits for the host compositor's next frame, whose phase
#   against viz's is set for the whole run: 12.06 and 22.99 ms on the same
#   code. The draw's start is the browser's alone.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=packages/domicile-engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=packages/domicile-engine/scripts/lib-latency.sh
. "$SCRIPTS/lib-latency.sh"
# shellcheck source=packages/domicile-engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=packages/domicile-engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-latency: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
RUNTIME="${XDG_RUNTIME_DIR:-/tmp}"
BROKER="${BROKER:-/tmp/domicile-latency-broker}"
PROFILE="${PROFILE:-/tmp/domicile-latency-profile}"
COMPOSITOR="$SCRIPTS/../../../target/debug/domicile-compositor"
APP_ID="${APP_ID:-app-1}"

# NEGATIVE=1 runs a client that ignores keys but still redraws. No round may
# produce a figure.
#
# The control is statistical. The wait bracket (`MIN_WAIT_FRAME_SHARE` to
# `MAX_WAIT_FRAMES` in `latency.rs`) trims implausible commits, but a stray
# redraw can land inside the range real answers occupy (about 1 to 2.7
# frames). A deterministic control would need to match the answer by color,
# as guard-client-window.sh does.
NEGATIVE="${NEGATIVE:-0}"
# How many display frames `commit to draw` may take. With the keys spread over
# the frame, a frame waits for viz's next draw, half a frame on average, and
# one stage more adds a whole frame.
DRAW_FRAMES="${DRAW_FRAMES:-1}"

# The engine's Ozone platform.
#
# - `wayland` (default, CI): nested in under-wayland.sh's headless wlroots, so
#   the frame is the nested compositor's.
# - `drm`: on a real panel, so the frame is a real CRTC's. See
#   `latency_window_flags` and `latency_platform_refusal`.
#
# The probe reads what viz drew; `commit to draw` is when viz started drawing
# it, and `commit to present` when the display showed it.
PLATFORM="${PLATFORM:-wayland}"

# Rounds, floor samples, polls per round. The control needs only three rounds;
# each poll costs a display frame, so a full budget would take minutes.
BUDGET="${BUDGET:-60,60,200}"
[ "$NEGATIVE" = "1" ] && BUDGET="${NEGATIVE_BUDGET:-3,8,6}"

# Must outlast the whole run, or a killed client reads as "never finished".
CLIENT_LIVES_FOR="${CLIENT_LIVES_FOR:-600}"

WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"
ENGINE_LOG=$(mktemp)
COMP_LOG=$(mktemp)
CLI_LOG=$(mktemp)
LOG_COPY="${LOG_COPY:-/tmp/domicile-latency$WHICH-compositor.log}"
ENGINE_LOG_COPY="${ENGINE_LOG_COPY:-/tmp/domicile-latency$WHICH-engine.log}"
STARTED=()
cleanup() {
  cp "$COMP_LOG" "$LOG_COPY" 2>/dev/null
  cp "$ENGINE_LOG" "$ENGINE_LOG_COPY" 2>/dev/null
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  rm -f "$ENGINE_LOG" "$COMP_LOG" "$CLI_LOG"
  remove_profile "$PROFILE"
}
trap cleanup EXIT

REFUSAL="$(latency_platform_refusal "$PLATFORM" "${WAYLAND_DISPLAY:-}")"
[ -z "$REFUSAL" ] || {
  annotate "guard-latency: $REFUSAL"
  exit 1
}

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-latency: no engine at $CHROMIUM/$OUT/chrome; build it with ./packages/domicile-engine/scripts/build.sh"
  exit 1
}
[ -f "$CHROMIUM/$OUT/libdomicile_engine.so" ] || {
  annotate "guard-latency: no libdomicile_engine.so in $CHROMIUM/$OUT; build it with autoninja -C $OUT domicile_engine"
  exit 1
}
[ -x "$COMPOSITOR" ] || {
  annotate "guard-latency: no compositor at $COMPOSITOR; build it with cargo build -p domicile-compositor"
  exit 1
}
if command -v kitty >/dev/null; then
  KITTY=(kitty)
elif command -v nix >/dev/null; then
  KITTY=(nix shell --inputs-from "$SCRIPTS/../../.." nixpkgs#kitty --command kitty)
else
  skip "guard-latency: no kitty to draw with, and no nix to fetch one"
  exit 77
fi

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

# One <app>, so the client's window is under the probe at the center.
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform="$PLATFORM" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  "$(latency_window_flags "$PLATFORM")" \
  --domicile-shell-root="$SCRIPTS" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" \
  "domicile://shell/spike-page.html?app=$APP_ID" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

for _ in $(seq 1 240); do [ -S "$BROKER" ] && break; sleep 0.5; done
[ -S "$BROKER" ] || {
  annotate_from "guard-latency: the engine never opened its broker socket at $BROKER" "$ENGINE_LOG"
  exit 1
}

export XDG_RUNTIME_DIR="$RUNTIME"
COMP_SOCK="$RUNTIME/domicile-latency.sock"
rm -f "$COMP_SOCK" "$COMP_SOCK.session"
LD_LIBRARY_PATH="$CHROMIUM/$OUT${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
RUST_LOG="${RUST_LOG:-info,domicile_compositor=debug}" \
DOMICILE_SPIKE_LATENCY=center \
DOMICILE_SPIKE_LATENCY_BUDGET="$BUDGET" \
DOMICILE_SPIKE_LATENCY_FRAME_MS="$(latency_frame_of_mode "${UNDER_WAYLAND_OUTPUT_MODE:-}")" \
  "$COMPOSITOR" \
    --chrome-socket "$COMP_SOCK" \
    --session "$COMP_SOCK.session" \
    --engine-socket "$BROKER" >"$COMP_LOG" 2>&1 &
COMP=$!
STARTED+=("$COMP")

for _ in $(seq 1 120); do
  grep -aq "wayland-[0-9]" "$COMP_LOG" 2>/dev/null && break
  kill -0 $COMP 2>/dev/null || break
  sleep 0.5
done
if ! kill -0 $COMP 2>/dev/null; then
  annotate_from "guard-latency: the compositor did not start" "$COMP_LOG"
  exit 1
fi
CLIENT_DISPLAY=$(grep -aoE "wayland-[0-9]+" "$COMP_LOG" | head -1)
[ -n "$CLIENT_DISPLAY" ] || {
  annotate "guard-latency: the compositor never named its Wayland display"
  exit 1
}

# The client flips its whole background between two colors on each Enter
# (OSC 11), so the change covers the probe pixel.
#
# `cursor_blink_interval=0`: the floor needs the screen to hold still, and a
# blinking cursor would keep it from settling (`NeverSettled`). See
# `drive_latency`.
#
# No keep-alive dots: each key press causes the next redraw.
BLINK=(-o cursor_blink_interval=0)
if [ "$NEGATIVE" = "1" ]; then
  # Redraws on its own so rounds start. Dots go top-left, away from the probe.
  CLIENT_CMD='while :; do printf .; sleep 0.2; done'
  echo "negative control: a client that answers no keys"
else
  # `stty -echo`: the flip is the only thing a key redraws, so the one
  # commit after a key is its answer.
  CLIENT_CMD='stty -echo; a=1B3A5F; b=5F1B3A; c=$a; while read -r _; do
      if [ "$c" = "$a" ]; then c=$b; else c=$a; fi
      printf "\033]11;#%s\007" "$c"
    done'
  echo "driving kitty, flipping its background on every Enter"
fi

NO_COLOR=1 WAYLAND_DISPLAY="$CLIENT_DISPLAY" timeout "$CLIENT_LIVES_FOR" \
  "${KITTY[@]}" --config NONE -o confirm_os_window_close=0 \
        "${BLINK[@]}" \
        -o background=#1B3A5F \
        -o initial_window_width=640 -o initial_window_height=480 \
        sh -c "$CLIENT_CMD" >>"$CLI_LOG" 2>&1 &
STARTED+=($!)

# The run reports once, when it ends.
for _ in $(seq 1 300); do
  [ -n "$(latency_ended "$COMP_LOG")" ] && break
  kill -0 $COMP 2>/dev/null || break
  sleep 1
done

ENDED="$(latency_ended "$COMP_LOG")"
echo
if [ -z "$ENDED" ]; then
  # Only a commit advances a round, so a client that never redraws leaves the
  # run waiting. A terminal ignoring OSC 11 ends up here.
  # `annotate_from` takes exactly two arguments, so keep the title one string.
  annotate_from "guard-latency: the run never finished. Either the client never \
committed a frame after a key — check that it takes OSC 11 for its background \
— or the compositor stopped before it could report" "$COMP_LOG"
  echo "what the compositor said:" >&2
  grep -aE "latency|engine|frame sink|ERROR" "$COMP_LOG" | tail -15 | sed 's/^/  /' >&2
  exit 1
fi

# Each round's events, in ms after its key, so a figure out of range shows
# which stage held the frame: the probes asked and answered, the commits and
# the presentations and draws.
rounds_timeline() {
  echo "each round, in ms after its key:" >&2
  grep -aoE "latency round [0-9]+, in ms after its key: .*" "$COMP_LOG" \
    | sed 's/, in ms after its key//; s/^/  /' >&2
}

FRAME="$(latency_display_frame "$COMP_LOG")"
FLOOR="$(latency_median floor "$COMP_LOG")"
OURS="$(latency_median "commit to pixel" "$COMP_LOG")"
PRESENT="$(latency_median "commit to present" "$COMP_LOG")"
DRAW="$(latency_median "commit to draw" "$COMP_LOG")"
THEIRS="$(latency_median "key to commit" "$COMP_LOG")"
WHOLE="$(latency_median "key to pixel" "$COMP_LOG")"
ABANDONED="$(latency_abandoned "$COMP_LOG")"
MOVED="$(latency_moved "$COMP_LOG")"
LATE="$(latency_late "$COMP_LOG")"
SOON="$(latency_soon "$COMP_LOG")"
ANSWERED_SOON="$(latency_answered_soon "$COMP_LOG")"
UNDELIVERED="$(latency_undelivered "$COMP_LOG")"
REDREW="$(latency_redrew "$COMP_LOG")"
echo "ended: $ENDED; display frame ${FRAME:-none} ms; floor ${FLOOR:-none} ms;"
echo "commit to pixel ${OURS:-none} ms; commit to draw ${DRAW:-none} ms;"
echo "commit to present ${PRESENT:-none} ms;"
echo "key to commit ${THEIRS:-none} ms; key to pixel ${WHOLE:-none} ms;"
echo "abandoned ${ABANDONED:-none}; moved before the answer ${MOVED:-none};"
echo "answered too late ${LATE:-none}; passed over too soon ${SOON:-none};"
echo "answered by a commit passed over as too soon ${ANSWERED_SOON:-none};"
echo "undelivered ${UNDELIVERED:-none};"
echo "drew again while polling ${REDREW:-none}"

if [ "$NEGATIVE" = "1" ]; then
  # The run must complete and measure the floor, or the control proves nothing.
  if [ "$ENDED" != "completed" ]; then
    annotate "guard-latency negative control: the run ended as '$ENDED' rather" \
         "than completing, so it never got as far as measuring nothing"
    exit 1
  fi
  if [ -z "$FLOOR" ]; then
    annotate "guard-latency negative control: no floor, so the probe was never" \
         "priced and the run measured nothing rather than finding nothing"
    exit 1
  fi
  if [ -n "$OURS" ]; then
    annotate "guard-latency negative control: a client that answers no keys" \
         "still produced a commit-to-pixel figure of $OURS ms — the run is" \
         "measuring something other than its own keystrokes"
    exit 1
  fi
  # Any give-up counts; which kind depends on when the client's redraw falls.
  # A commit passed over as too soon is not a give-up: the round kept waiting.
  GAVE_UP=$(( ${ABANDONED:-0} + ${MOVED:-0} + ${LATE:-0} ))
  if [ "$GAVE_UP" -lt 1 ]; then
    annotate "guard-latency negative control: no round was given up, so the" \
         "guard would not have noticed a client that answers nothing"
    exit 1
  fi
  echo "PASS: negative control: correct, a client that answers no keys is not a measurement"
  exit 0
fi

if [ "$ENDED" != "completed" ]; then
  case "$ENDED" in
    unsettled) annotate "guard-latency: the screen at the probe point never held" \
         "still, so the probe could not be priced. A client redrawing on its own" \
         "— a blinking cursor — does this; see cursor_blink_interval in this script" ;;
    dark) annotate "guard-latency: the probe stopped answering, so nothing could" \
         "be read. Either the page never embedded or the browser is not compositing" ;;
  esac
  grep -aE "latency|domicile:|ERROR" "$COMP_LOG" | tail -15 | sed 's/^/  /' >&2
  exit 1
fi

if [ "${ABANDONED:-0}" -gt 0 ]; then
  annotate "guard-latency: $ABANDONED round(s) went unanswered — the client did" \
       "not change color when a key was pressed, so what was measured is not" \
       "a keystroke reaching a pixel"
  grep -aE "latency" "$COMP_LOG" | grep -avF "latency round" | tail -8 | sed 's/^/  /' >&2
  rounds_timeline
  exit 1
fi

# The client's answer cannot show before its commit, so a probe pixel that
# changed earlier came from a frame committed before the key. The run gives
# those rounds up.
if [ "${MOVED:-0}" -gt 0 ]; then
  annotate "guard-latency: $MOVED round(s) had the probe point change color" \
       "before the client answered, so a frame from before the keystroke is" \
       "what changed it and the run measured fewer rounds than it set out to"
  grep -aE "latency" "$COMP_LOG" | grep -avF "latency round" | tail -8 | sed 's/^/  /' >&2
  rounds_timeline
  exit 1
fi

# A commit long after the key is the client's own redraw, not an answer. See
# `MAX_WAIT_FRAMES` in `latency.rs`.
if [ "${LATE:-0}" -gt 0 ]; then
  annotate "guard-latency: $LATE round(s) had the client commit too long after" \
       "the key for the key to have caused it, so what would have been timed" \
       "is a redraw of the client's own and the run measured fewer rounds than" \
       "it set out to"
  grep -aE "latency" "$COMP_LOG" | grep -avF "latency round" | tail -8 | sed 's/^/  /' >&2
  rounds_timeline
  exit 1
fi

# A commit too soon after the key (`SOON`) is not a failure: the round keeps
# waiting, and if the pixel changes with no commit since, that commit was the
# answer (`ANSWERED_SOON`). See `MIN_WAIT_FRAME_SHARE`.

# An undelivered key is a compositor failure, and would leave the median over
# fewer rounds.
if [ "${UNDELIVERED:-0}" -gt 0 ]; then
  annotate "guard-latency: $UNDELIVERED round(s) never had their key delivered," \
       "so the run measured fewer rounds than it set out to and the compositor" \
       "is what failed, not the client"
  grep -aE "latency|no surface" "$COMP_LOG" | tail -8 | sed 's/^/  /' >&2
  exit 1
fi

if [ -z "$OURS" ] || [ -z "$FLOOR" ] || [ -z "$FRAME" ]; then
  annotate "guard-latency: the run completed without all of a floor, a display" \
       "frame and a commit-to-pixel figure, so there is nothing to compare"
  exit 1
fi

# Check viz's frame against the sampled floor. Load only raises the floor, so a
# frame far above the floor means the reported frame is wrong.
if ! latency_within "$FRAME" 2 "$FLOOR"; then
  annotate "guard-latency: the run reports a display frame of ${FRAME}ms and" \
       "priced its probe at ${FLOOR}ms — a probe round trip is at least one" \
       "display frame, so the frame this would be measured against is not the" \
       "one this desktop is drawing at"
  grep -aE "latency" "$COMP_LOG" | grep -avF "latency round" | tail -8 | sed 's/^/  /' >&2
  rounds_timeline
  exit 1
fi

# The assertion.
if [ -z "$DRAW" ]; then
  annotate "guard-latency: the run completed with no draw times for the" \
       "client's frames, so there is no commit-to-draw figure to check"
  grep -aE "latency" "$COMP_LOG" | grep -avF "latency round" | tail -8 | sed 's/^/  /' >&2
  rounds_timeline
  exit 1
fi
if latency_within "$DRAW" "$DRAW_FRAMES" "$FRAME"; then
  echo "PASS: a client's frame is drawn ${DRAW}ms after its commit, within ${DRAW_FRAMES} display frames of ${FRAME}ms. $(latency_spread "commit to draw" "$COMP_LOG"); commit to swap $(latency_spread "commit to swap" "$COMP_LOG"), commit to present $(latency_spread "commit to present" "$COMP_LOG"), commit to pixel $(latency_spread "commit to pixel" "$COMP_LOG"), floor $(latency_spread floor "$COMP_LOG")."
  exit 0
fi
annotate "guard-latency: commit to draw is ${DRAW}ms, more than" \
     "${DRAW_FRAMES} display frames of ${FRAME}ms — a client's frame is" \
     "waiting on a stage of its own somewhere between the commit and viz's" \
     "draw"
echo "commit to draw $(latency_spread "commit to draw" "$COMP_LOG"); commit to swap $(latency_spread "commit to swap" "$COMP_LOG"); commit to present $(latency_spread "commit to present" "$COMP_LOG"); commit to pixel $(latency_spread "commit to pixel" "$COMP_LOG")" >&2
grep -aE "latency" "$COMP_LOG" | grep -avF "latency round" | tail -8 | sed 's/^/  /' >&2
  rounds_timeline
exit 1
