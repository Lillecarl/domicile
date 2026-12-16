#!/usr/bin/env bash
# Guard: clicking the shell after a browser window's page had focus leaves the
# focus in the shell. The page does not take it back.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-webview-focus-stays-in-shell.sh /build/chromium/src
#
# Runs headless with software compositing, on guard-webview-click.js with
# `?panel=`: a button in the shell's strip opens a stand-in panel and focuses
# it, as a bar's trigger does. Each round clicks into the page, then the
# button, and the shell's document reports any other focus within a second of
# the panel's.
#
# The shell's page regaining focus must not move focus into a <webview>'s
# guest (HTMLWebViewElement::SetFocused, FocusType::kPage). Whether that would
# happen depends on the order two messages reach the shell's renderer, so the
# guard runs ROUNDS rounds; one round catches it about one time in three.
#
# Assertions:
#
#   every round, the click in the window reached its page
#   every round, the panel opened
#   nothing took the focus from the panel (the claim)
#
# NEGATIVE=1 is the control: the shell focuses the element itself 50 ms after
# the panel opens, which must be reported.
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
  annotate "guard-webview-focus-stays-in-shell: no path to chromium/src was given"
  exit 1
fi

NEGATIVE="${NEGATIVE:-0}"
ROUNDS="${ROUNDS:-20}"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-focus-stays-broker}"
PROFILE="${PROFILE:-/tmp/domicile-focus-stays-profile}"
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"

# The strip's height in CSS pixels; both click points derive from it. Not
# `STRIP`: `nix develop .#full` exports STRIP=strip.
STRIP_HEIGHT="${STRIP_HEIGHT:-64}"
TRIGGER_X=100
TRIGGER_Y=$((STRIP_HEIGHT / 2))
WINDOW_X=$((WIDTH / 2))
WINDOW_Y=$((STRIP_HEIGHT + (HEIGHT - STRIP_HEIGHT) / 2))

FOR_SECONDS="${FOR_SECONDS:-90}"

WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-focus-stays$WHICH-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-focus-stays$WHICH-http.log}"
CLICK_LOG="${CLICK_LOG:-/tmp/domicile-focus-stays$WHICH-mouse.log}"

PANEL=open
[ "$NEGATIVE" = "1" ] && PANEL=snatch

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-webview-focus-stays-in-shell: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-webview-focus-stays-in-shell: no python3, which serves the page and drives the clicks"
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

# How many lines of `$1` the engine log has.
count() { # $1 pattern
  grep -cF "$1" "$ENGINE_LOG" 2>/dev/null
}

# Waits up to `$1` quarter-seconds for more than `$3` lines of `$2`.
wait_for_more() { # $1 tries, $2 pattern, $3 count before
  for _ in $(seq 1 "$1"); do
    [ "$(count "$2")" -gt "$3" ] && return 0
    sleep 0.25
  done
  return 1
}

click() { # $1 x, $2 y
  python3 "$SCRIPTS/guard-webview-click-mouse.py" \
    --port "$DEBUG_PORT" --x "$1" --y "$2" >>"$CLICK_LOG" 2>&1 ||
    echo "a click at $1,$2 could not be driven; see $CLICK_LOG" >&2
}

rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-webview-guest-page.py" --port 0 \
  >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-webview-focus-stays-in-shell: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-webview-focus-stays-in-shell: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}
SUBJECT="http://127.0.0.1:$PORT/page"

rm -f "$ENGINE_LOG" "$CLICK_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?strip=$STRIP_HEIGHT&panel=$PANEL&src=$SUBJECT" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-click.js" \
  --remote-debugging-port=0 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG" || {
  annotate_from "guard-webview-focus-stays-in-shell: the shell page never ran" "$ENGINE_LOG"
  tail -40 "$ENGINE_LOG" >&2
  exit 1
}
DEBUG_PORT="$(devtools_port "$PROFILE" "$TRIES")" || {
  annotate_from "guard-webview-focus-stays-in-shell: the engine never said which debugging port it took" "$ENGINE_LOG"
  exit 1
}
wait_for_line "$TRIES" "GUARD guest-loaded" "$ENGINE_LOG" ||
  echo "nothing ever loaded in the window" >&2

# Hit testing uses submitted frames, which may lag the load.
sleep 3

PRESSED_ROUNDS=0
OPENED_ROUNDS=0
for round in $(seq 1 "$ROUNDS"); do
  pressed="$(count "GUARD guest-mousedown")"
  click "$WINDOW_X" "$WINDOW_Y"
  wait_for_more 20 "GUARD guest-mousedown" "$pressed" &&
    PRESSED_ROUNDS=$((PRESSED_ROUNDS + 1))
  opened="$(count "GUARD panel-opened")"
  click "$TRIGGER_X" "$TRIGGER_Y"
  wait_for_more 20 "GUARD panel-opened" "$opened" &&
    OPENED_ROUNDS=$((OPENED_ROUNDS + 1))
  # The window the module reports a snatch in, so the next round's click into
  # the page is not one.
  sleep 1.5
  echo "round $round: $(count "GUARD panel-snatched") snatched so far"
done

SNATCHED="$(count "GUARD panel-snatched")"

echo
echo "rounds=$ROUNDS page-pressed=$PRESSED_ROUNDS panel-opened=$OPENED_ROUNDS snatched=$SNATCHED"
grep -F "GUARD panel-snatched" "$ENGINE_LOG" | head -5 | sed 's/^/  /'
echo

# `platform/core/engine/tests/test-webview-focus-stays-in-shell-guard.sh` tests
# this block.
FAILURE=""
PASSED=""
if [ "$PRESSED_ROUNDS" != "$ROUNDS" ]; then
  FAILURE="a click in the window did not reach its page in \
$((ROUNDS - PRESSED_ROUNDS)) of $ROUNDS rounds, so those rounds tested nothing: \
the press was hit-tested elsewhere"
elif [ "$OPENED_ROUNDS" != "$ROUNDS" ]; then
  FAILURE="a click on the shell's button did not open the panel in \
$((ROUNDS - OPENED_ROUNDS)) of $ROUNDS rounds: the press missed the button"
elif [ "$NEGATIVE" = "1" ]; then
  if [ "$SNATCHED" -gt 0 ]; then
    PASSED="the control is sharp: the shell focusing the element after the \
panel opened is reported"
  else
    FAILURE="the control's own focus of the element after the panel opened \
was not reported, so a clean positive run would mean nothing"
  fi
elif [ "$SNATCHED" -gt 0 ]; then
  FAILURE="the page took the focus from the panel right after the click \
that opened it, $SNATCHED times in $ROUNDS rounds. The shell's page regaining \
focus moved it into a <webview>'s guest (HTMLWebViewElement::SetFocused, \
FocusType::kPage)"
else
  PASSED="in all $ROUNDS rounds the panel kept the focus the click gave it"
fi

if [ -n "$FAILURE" ]; then
  annotate_from "guard-webview-focus-stays-in-shell: $FAILURE" "$ENGINE_LOG"
  last_words "$ENGINE_LOG"
  exit 1
fi
echo "PASS: $PASSED"
