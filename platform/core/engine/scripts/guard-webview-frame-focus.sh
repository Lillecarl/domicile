#!/usr/bin/env bash
# Guard: a shell that takes the keyboard from a browser window and gives it back
# gives it to the field that had it, also when that field is in a frame.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-webview-frame-focus.sh /build/chromium/src
#
# Runs headless with software compositing, on guard-webview-frame-focus.js and
# the page of guard-webview-frame-focus-server.py: a field of its own, one in a
# frame of its site and one in a cross-site frame. A press gives each the
# keyboard in turn, the shell focuses a field of its own, then the <webview>.
# Without patch 0440 the browser focuses the page's main frame, so the field in
# a frame loses the caret and typing goes nowhere.
#
# Assertions, for each field:
#
#   the press gave it the keyboard
#   the shell's field took the keyboard from it
#   it has the keyboard again once the shell focuses the <webview> (the claim)
#
# NEGATIVE=1 is the control: the shell never focuses the <webview>, so no field
# may report that it has the keyboard again.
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
  annotate "guard-webview-frame-focus: no path to chromium/src was given"
  exit 1
fi

NEGATIVE="${NEGATIVE:-0}"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-frame-focus-broker}"
PROFILE="${PROFILE:-/tmp/domicile-frame-focus-profile}"
FOR_SECONDS="${FOR_SECONDS:-90}"
WIDTH=1024
HEIGHT=768
# The shell's strip above the page, in CSS pixels. Not `STRIP`, which
# `nix develop .#full` exports.
STRIP_HEIGHT=64

WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-frame-focus$WHICH-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-frame-focus$WHICH-http.log}"
CLICK_LOG="${CLICK_LOG:-/tmp/domicile-frame-focus$WHICH-mouse.log}"

RETURNS=yes
[ "$NEGATIVE" = "1" ] && RETURNS=no

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-webview-frame-focus: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-webview-frame-focus: no python3, which serves the page and presses"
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

# Whether field `$1` said it has the keyboard, or no longer has it (`$2`),
# between the shell's lines `$3` and `$4` about it.
said() {
  awk -v from="GUARD $3 $1\"" -v to="GUARD $4 $1\"" -v line="GUARD caret $1=$2\"" '
    index($0, from) { within = 1 }
    index($0, to) { within = 0 }
    within && index($0, line) { found = 1 }
    END { print found + 0 }
  ' "$ENGINE_LOG"
}

rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-webview-frame-focus-server.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-webview-frame-focus: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-webview-frame-focus: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}
SUBJECT="http://127.0.0.1:$PORT/page"

rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?strip=$STRIP_HEIGHT&returns=$RETURNS&src=$SUBJECT" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-frame-focus.js" \
  --host-resolver-rules="MAP localhost 127.0.0.1" \
  --remote-debugging-port=0 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG" || {
  annotate_from "guard-webview-frame-focus: the shell page never ran" "$ENGINE_LOG"
  exit 1
}
DEBUG_PORT="$(devtools_port "$PROFILE" "$TRIES")" || {
  annotate_from "guard-webview-frame-focus: the engine never said which debugging port it took" "$ENGINE_LOG"
  exit 1
}

rm -f "$CLICK_LOG"
THIRD=$(((HEIGHT - STRIP_HEIGHT) / 3))
WAIT=$TRIES # For the first field, which comes after the page loads.
press() { # $1 field, $2 which third of the page it fills, from 0
  wait_for_line "$WAIT" "GUARD press $1" "$ENGINE_LOG" ||
    echo "the shell never asked for the press on $1" >&2
  WAIT=80
  python3 "$SCRIPTS/guard-webview-click-mouse.py" \
    --port "$DEBUG_PORT" --x $((WIDTH / 2)) \
    --y $((STRIP_HEIGHT + THIRD * $2 + THIRD / 2)) >>"$CLICK_LOG" 2>&1 ||
    echo "the press on $1 could not be made; see $CLICK_LOG" >&2
}
press page 0
press same 1
press cross 2
wait_for_line 80 "GUARD done" "$ENGINE_LOG" ||
  echo "the shell never finished" >&2

PRESSED=""
LEFT=""
BACK=""
for field in page same cross; do
  [ "$(said "$field" true press leaving)" = "1" ] && PRESSED="$PRESSED $field"
  [ "$(said "$field" false leaving returning)" = "1" ] && LEFT="$LEFT $field"
  [ "$(said "$field" true returning returned)" = "1" ] && BACK="$BACK $field"
done

echo
echo "pressed:$PRESSED | left:$LEFT | back:$BACK"
echo

# `platform/core/engine/tests/test-webview-frame-focus-guard.sh` tests this
# block.
ALL=" page same cross"
FAILURE=""
PASSED=""
if [ "$PRESSED" != "$ALL" ]; then
  FAILURE="a press gave only these fields the keyboard:$PRESSED. The page never \
loaded, or the presses missed"
elif [ "$LEFT" != "$ALL" ]; then
  FAILURE="the shell's field took the keyboard only from:$LEFT. Nothing was \
given back to the others"
elif [ "$NEGATIVE" = "1" ]; then
  if [ -z "$BACK" ]; then
    PASSED="the control is sharp: no field has the keyboard while the shell \
keeps it"
  else
    FAILURE="the shell kept the keyboard and these fields were reported to \
have it:$BACK, so a clean positive run would mean nothing"
  fi
elif [ "$BACK" != "$ALL" ]; then
  FAILURE="the shell gave the page the keyboard back and only these fields got \
it:$BACK. The browser focused the page's main frame, not the frame that had the \
focus (WebContentsImpl::SetFocusedFrame)"
else
  PASSED="each field had the keyboard again, in the page and in both frames"
fi

if [ -n "$FAILURE" ]; then
  annotate_from "guard-webview-frame-focus: $FAILURE" "$ENGINE_LOG"
  last_words "$ENGINE_LOG"
  exit 1
fi
echo "PASS: $PASSED"
