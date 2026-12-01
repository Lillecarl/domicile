#!/usr/bin/env bash
# Checks that Escape takes the shell's page out of fullscreen when the page
# does not handle it.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-shell-fullscreen-escape.sh /build/chromium/src
#
# Headless and software-composited; nothing is measured in pixels.
#
# A video's fullscreen button in the shell's page, such as a file browser's
# preview, makes the page fullscreen and keeps the focus on the button.
# Chromium sends no key to a page while the focus is on a media control, so
# the page cannot leave by itself. Chrome leaves on Escape in its
# ExclusiveAccessManager, which patch 0047 skips by leaving every key
# unhandled. Patch 0306 handles Escape while the page is fullscreen.
#
# Asserts, in order:
#
#   the shell loaded
#   the page entered fullscreen       the click reached the button and the
#                                     request was granted
#   Escape left fullscreen            the claim
#   Escape was not the page's         the engine took it, as Chrome does
#   a later Escape is the page's      Escape outside fullscreen stays the page's
#
# NEGATIVE=1 presses A instead of the first Escape. A must reach the page and
# fullscreen must stay, so the positive run's exit comes from Escape and not
# from the window.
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
  annotate "guard-shell-fullscreen-escape: no path to chromium/src was given"
  exit 1
fi

NEGATIVE="${NEGATIVE:-0}"

# Each key is `code key evdev vkey`; see guard-shell-shortcuts.sh for why each
# form is needed.
ESCAPE="Escape Escape 1 27"
OTHER="KeyA a 30 65"

OUT="${OUT:-out/Domicile}"
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"
FOR_SECONDS="${FOR_SECONDS:-60}"
# Time for a fullscreen change that must not come to show.
SETTLE_SECONDS="${SETTLE_SECONDS:-3}"

WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-shell-fullscreen-escape$WHICH-broker}"
PROFILE="${PROFILE:-/tmp/domicile-shell-fullscreen-escape$WHICH-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-shell-fullscreen-escape$WHICH-engine.log}"
INPUT_LOG="${INPUT_LOG:-/tmp/domicile-shell-fullscreen-escape$WHICH-input.log}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-shell-fullscreen-escape: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-shell-fullscreen-escape: no python3, and the click and keys are driven by one"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"
mkdir -p "$PROFILE"
rm -f "$ENGINE_LOG"
: >"$INPUT_LOG"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# `--app`, as `domicile` runs it: its delegate is the one under test.
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-shell-fullscreen-escape.js" \
  --remote-debugging-port=0 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD loaded" "$ENGINE_LOG" ||
  echo "the shell never loaded" >&2
DEBUG_PORT="$(devtools_port "$PROFILE" "$TRIES")" || {
  annotate_from "guard-shell-fullscreen-escape: the engine never said which debugging port it took" "$ENGINE_LOG"
  exit 1
}
# Hit testing uses submitted compositor frames, which may lag the load.
sleep 2

press() { # a key, word-split
  # shellcheck disable=SC2086
  set -- $1
  python3 "$SCRIPTS/guard-webview-keyboard-key.py" \
    --port "$DEBUG_PORT" --code "$1" --key "$2" \
    --evdev "$3" --windows-key-code "$4" >>"$INPUT_LOG" 2>&1
}

python3 "$SCRIPTS/guard-webview-click-mouse.py" \
  --port "$DEBUG_PORT" --x $((WIDTH / 2)) --y $((HEIGHT / 2)) \
  >>"$INPUT_LOG" 2>&1 || echo "the click could not be driven; see $INPUT_LOG" >&2
wait_for_line 40 "GUARD fullscreen=yes" "$ENGINE_LOG" ||
  echo "the page never entered fullscreen" >&2

if [ "$NEGATIVE" = "1" ]; then
  press "$OTHER" || echo "pressing A came back an error; see $INPUT_LOG" >&2
  sleep "$SETTLE_SECONDS"
else
  press "$ESCAPE" || echo "pressing Escape came back an error; see $INPUT_LOG" >&2
  wait_for_line 40 "GUARD fullscreen=no" "$ENGINE_LOG" ||
    echo "the page never left fullscreen" >&2
  sleep 1
  press "$ESCAPE" || echo "pressing Escape again came back an error; see $INPUT_LOG" >&2
  wait_for_line 20 "GUARD keydown code=Escape" "$ENGINE_LOG" ||
    echo "the second Escape never reached the page" >&2
fi

saw() { # $1 pattern
  grep -qF "$1" "$ENGINE_LOG" && echo 1 || echo 0
}
SAW_LOADED=$(saw "GUARD loaded")
SAW_ENTERED=$(saw "GUARD fullscreen=yes")
SAW_REFUSED=$(saw "GUARD refused")
SAW_LEFT=$(saw "GUARD fullscreen=no")
SAW_OTHER=$(saw "GUARD keydown code=KeyA")
ESCAPES=$(grep -c "GUARD keydown code=Escape" "$ENGINE_LOG")

echo
echo "loaded=$SAW_LOADED entered=$SAW_ENTERED refused=$SAW_REFUSED left=$SAW_LEFT escapes=$ESCAPES other=$SAW_OTHER"
echo

# platform/core/engine/tests/test-shell-fullscreen-escape-guard.sh runs this
# block directly.
FAILURE=""
PASSED=""
if [ "$SAW_LOADED" != "1" ]; then
  FAILURE="the shell never loaded, so nothing was pressed at one. That is the \
engine or the harness, not fullscreen"
elif [ "$SAW_ENTERED" != "1" ]; then
  FAILURE="the page never entered fullscreen (refused=$SAW_REFUSED), so \
Escape had nothing to leave. The click did not reach the button, or the \
browser refused the request"
elif [ "$NEGATIVE" = "1" ]; then
  if [ "$SAW_OTHER" != "1" ]; then
    FAILURE="the control's A never reached the page, so its reading of \
fullscreen staying is about a key nobody pressed. That is the harness"
  elif [ "$SAW_LEFT" = "1" ]; then
    FAILURE="the page left fullscreen on A, or by itself, so the positive \
run's exit may not come from Escape"
  else
    PASSED="the control is sharp: a key other than Escape leaves the page \
fullscreen"
  fi
elif [ "$SAW_LEFT" != "1" ]; then
  FAILURE="Escape did not take the shell's page out of fullscreen, so a video \
made fullscreen by its button keeps the person in. Patch 0306's \
PreHandleKeyboardEvent in BrowserWebContentsDelegate is what leaves it"
elif [ "$ESCAPES" = "0" ]; then
  FAILURE="no Escape reached the page after it left fullscreen: the delegate \
takes every Escape, not only one that leaves fullscreen"
elif [ "$ESCAPES" != "1" ]; then
  FAILURE="the Escape that left fullscreen reached the page too, so the page \
acts on a key the engine already used"
else
  PASSED="Escape took the shell's page out of fullscreen before the page saw \
it, and the next Escape was the page's"
fi

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate "guard-shell-fullscreen-escape: $FAILURE"
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
echo "what the input did:" >&2
tail -20 "$INPUT_LOG" >&2
exit 1
