#!/usr/bin/env bash
# Guard: the shell can take the keyboard back from a browser window after its
# own focus request crossed one of the browser's, and as the window takes it. And
# a browser window it opens and focuses gets the keyboard, however late the shell
# hears of the focus.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-webview-focus-crossing.sh /build/chromium/src
#
# Runs headless with software compositing, on guard-webview-focus-crossing.js.
# Each round the page has the keyboard and the shell is busy as a press lands
# on it. The browser gives the shell the focus; the shell handles the press
# first and gives the focus back to the page; only then does it hear the
# browser. Without patch 0403 the shell then thinks it has the focus itself, so
# focusing a field asks the browser for nothing and typing stays in the page.
#
# Then, each round, a press gives the page the keyboard and the shell focuses
# its field from inside the event that says so. Without patch 0420 the field
# looks focused and the page keeps the keyboard. A shell that focuses the
# pressed page itself there must leave it the keyboard.
#
# Last, each round, the shell opens a browser window and focuses it while
# guard-webview-focus-crossing-hold.py holds its compositor thread still. The
# browser gives the shell the focus on the way to the window, and the word of
# that waits on the thread until the window's page is attached. Without patch
# 0441 the shell then focuses itself and takes the keyboard from the page for
# good.
#
# Assertions:
#
#   every round ran, with the press made while the shell was busy
#   the shell's field took the keyboard in every round (the first claim)
#   and has it after every press it was focused inside of (the second)
#   a page focused inside of its own press kept the keyboard
#   the page of every window opened with a thread held still has it (the third)
#
# NEGATIVE=1 is the control: the shell never focuses the field or a new window,
# so no round may report that it has the keyboard.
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
  annotate "guard-webview-focus-crossing: no path to chromium/src was given"
  exit 1
fi

NEGATIVE="${NEGATIVE:-0}"
ROUNDS="${ROUNDS:-4}"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-focus-crossing-broker}"
PROFILE="${PROFILE:-/tmp/domicile-focus-crossing-profile}"
FOR_SECONDS="${FOR_SECONDS:-90}"

WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-focus-crossing$WHICH-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-focus-crossing$WHICH-http.log}"
CLICK_LOG="${CLICK_LOG:-/tmp/domicile-focus-crossing$WHICH-mouse.log}"

ASKS=yes
[ "$NEGATIVE" = "1" ] && ASKS=no

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-webview-focus-crossing: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-webview-focus-crossing: no python3, which serves the page and presses"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

count() { # $1 pattern
  grep -cF "$1" "$ENGINE_LOG" 2>/dev/null
}

rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-webview-guest-page.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-webview-focus-crossing: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-webview-focus-crossing: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}
SUBJECT="http://127.0.0.1:$PORT/page"

: >"$ENGINE_LOG"
python3 "$SCRIPTS/guard-webview-focus-crossing-hold.py" --log "$ENGINE_LOG" -- \
  "$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?rounds=$ROUNDS&asks=$ASKS&src=$SUBJECT" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-focus-crossing.js" \
  --remote-debugging-port=0 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size=1024,768 \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >>"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG" || {
  annotate_from "guard-webview-focus-crossing: the shell page never ran" "$ENGINE_LOG"
  exit 1
}
DEBUG_PORT="$(devtools_port "$PROFILE" "$TRIES")" || {
  annotate_from "guard-webview-focus-crossing: the engine never said which debugging port it took" "$ENGINE_LOG"
  exit 1
}

rm -f "$CLICK_LOG"
WAIT=$TRIES # For the first round, which comes after the page loads.
press_every_round() { # $1 the line that starts a round, $2 where to press
  for round in $(seq 1 "$ROUNDS"); do
    wait_for_line "$WAIT" "GUARD $1 $round" "$ENGINE_LOG" ||
      echo "the shell never said $1 round $round had started" >&2
    WAIT=20
    python3 "$SCRIPTS/guard-webview-click-mouse.py" \
      --port "$DEBUG_PORT" --x "$2" --y 400 >>"$CLICK_LOG" 2>&1 ||
      echo "$1 round $round's press could not be made; see $CLICK_LOG" >&2
  done
}
press_every_round busy 200 # The shell's half, below the field.
press_every_round aim 700  # The page's half.
press_every_round aim-again 700
wait_for_line $((60 + ROUNDS * 24)) "GUARD done" "$ENGINE_LOG" ||
  echo "the rounds never finished" >&2

RAN="$(count "GUARD round ")"
CROSSED="$(count "crossed=true")"
TOOK="$(count "took=true")"
INSIDE="$(count "GUARD inside ")"
KEPT="$(count "kept=true")"
AGAIN="$(count "GUARD again ")"
STAYED="$(count "stayed=true")"
OPENED="$(count "GUARD opened ")"
HELD="$(grep -cE "^HELD [0-9]+ threads=[1-9]" "$ENGINE_LOG" 2>/dev/null)"
REACHED="$(count "reached=true")"

echo
echo "rounds=$ROUNDS ran=$RAN crossed=$CROSSED took=$TOOK inside=$INSIDE kept=$KEPT again=$AGAIN stayed=$STAYED opened=$OPENED held=$HELD reached=$REACHED"
echo

# `platform/core/engine/tests/test-webview-focus-crossing-guard.sh` tests
# this block.
FAILURE=""
PASSED=""
if [ "$RAN" != "$ROUNDS" ] || [ "$INSIDE" != "$ROUNDS" ] ||
  [ "$AGAIN" != "$ROUNDS" ] || [ "$OPENED" != "$ROUNDS" ]; then
  FAILURE="only $RAN, $INSIDE, $AGAIN and $OPENED of $ROUNDS rounds ran: the page never \
loaded, or the shell's module stopped"
elif [ "$CROSSED" != "$ROUNDS" ]; then
  FAILURE="the press came while the shell was busy in only $CROSSED of \
$ROUNDS rounds, so nothing crossed in the others"
elif [ "$HELD" != "$ROUNDS" ]; then
  FAILURE="a compositor thread was held still in only $HELD of $ROUNDS \
rounds, so nothing crossed in the others: \
$(grep -m 1 "^not held" "$ENGINE_LOG")"
elif [ "$NEGATIVE" = "1" ]; then
  if [ "$TOOK" -eq 0 ] && [ "$KEPT" -eq 0 ] && [ "$REACHED" -eq 0 ]; then
    PASSED="the control is sharp: a field or a window the shell never focused \
is not reported as having the keyboard"
  else
    FAILURE="the control's field or window was reported to have the keyboard in \
$((TOOK + KEPT + REACHED)) rounds without being focused, so a clean positive run would mean nothing"
  fi
elif [ "$TOOK" != "$ROUNDS" ]; then
  FAILURE="the shell's field did not take the keyboard in $((ROUNDS - TOOK)) \
of $ROUNDS rounds: the shell followed a focus message older than its own \
request (Frame::FocusImpl)"
elif [ "$KEPT" != "$ROUNDS" ]; then
  FAILURE="the shell's field, focused as the page took the focus, did not have \
the keyboard after $((ROUNDS - KEPT)) of $ROUNDS presses: the page's focus was \
finished over it (FocusController::SetFocusedFrame)"
elif [ "$STAYED" != "$ROUNDS" ]; then
  FAILURE="a pressed page the shell also focused lost the keyboard after \
$((ROUNDS - STAYED)) of $ROUNDS presses (FocusController::SetFocusedFrame)"
elif [ "$REACHED" != "$ROUNDS" ]; then
  FAILURE="the page of a window the shell opened and focused did not have the \
keyboard in $((ROUNDS - REACHED)) of $ROUNDS rounds: attaching it left the shell \
with no focused frame, so the shell took the focus itself (Frame::SwapImpl)"
else
  PASSED="in all $ROUNDS rounds of each kind what the shell focused has the \
keyboard"
fi

if [ -n "$FAILURE" ]; then
  annotate_from "guard-webview-focus-crossing: $FAILURE" "$ENGINE_LOG"
  last_words "$ENGINE_LOG"
  exit 1
fi
echo "PASS: $PASSED"
