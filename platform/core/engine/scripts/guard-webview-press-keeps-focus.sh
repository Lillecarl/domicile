#!/usr/bin/env bash
# A press on the shell that the shell does not let move the focus leaves it
# in the browser window's page.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-webview-press-keeps-focus.sh /build/chromium/src
#
# The shell (guard-webview-press-keeps-focus.js) draws a button over a
# `<webview>` and focuses the `<webview>`, so its guest has the focus. The
# guard then presses the button. The button cancels its `mousedown`, as a
# shell's Reload or Back button does, so Blink does not move the focus.
# Upstream's browser moves it anyway: OnInputEventPreDispatch answers every
# press with FocusOwningWebContents, which focuses the shell before its
# renderer sees the press. Then the page has lost the focus, the shell's
# document has it, and the shell has nothing in it to type into.
#
# It asserts, a second after the press:
#
#   has-focus=false   the shell's document does not have the focus
#   active=webview    and the `<webview>` is still its focused element
#
# Control: NEGATIVE=1 draws a text field in the button's place. The press must
# give the field the focus. That shows the positive run can see the focus
# move, and that a press on a control that takes text still takes it.
#
# Headless, with no compositor or client.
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
  annotate "guard-webview-press-keeps-focus: no path to chromium/src was given"
  exit 1
fi

# NEGATIVE=1 runs the control; see the header.
NEGATIVE="${NEGATIVE:-0}"
WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-webview-press-keeps-focus$WHICH-broker}"
PROFILE="${PROFILE:-/tmp/domicile-webview-press-keeps-focus$WHICH-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-webview-press-keeps-focus$WHICH-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-webview-press-keeps-focus$WHICH-http.log}"
CLICK_LOG="${CLICK_LOG:-/tmp/domicile-webview-press-keeps-focus$WHICH-mouse.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"
# The middle of the module's 100x40 button.
BUTTON_X=50
BUTTON_Y=20

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-webview-press-keeps-focus: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-webview-press-keeps-focus: no python3, which serves the page and drives the press"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"
rm -f "$ENGINE_LOG" "$HTTP_LOG" "$CLICK_LOG"

# Waits up to `$1` quarter-seconds for `$2` to appear in `$3`.
wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. The browser window's page; `crux` cannot reach external hosts.
python3 "$SCRIPTS/guard-webview-guest-page.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-webview-press-keeps-focus: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-webview-press-keeps-focus: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}
PAGE="http://127.0.0.1:$PORT/page"

# 2. The engine. The press goes in over `--remote-debugging-port`, since there
# is no pointer; see guard_webview_devtools.py.
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?control=$NEGATIVE&src=$PAGE" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-press-keeps-focus.js" \
  --remote-debugging-port=0 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG"
DEBUG_PORT="$(devtools_port "$PROFILE" "$TRIES")" || {
  annotate_from "guard-webview-press-keeps-focus: the engine never said which debugging port it took" "$ENGINE_LOG"
  exit 1
}

# 3. The module focuses the `<webview>` once its page has loaded.
wait_for_line "$TRIES" "GUARD ready " "$ENGINE_LOG"

# 4. Press the button. Pressed even when the page never said it was ready:
# the verdict below names that, and the press still proves the guard drives
# the engine it started.
python3 "$SCRIPTS/guard-webview-click-mouse.py" \
  --port "$DEBUG_PORT" --x "$BUTTON_X" --y "$BUTTON_Y" >"$CLICK_LOG" 2>&1 ||
  echo "the press could not be driven; see $CLICK_LOG" >&2
wait_for_line 40 "GUARD after " "$ENGINE_LOG"

saw() { # $1 pattern
  grep -qF "$1" "$ENGINE_LOG" && echo 1 || echo 0
}
SAW_SHELL=$(saw "GUARD shell-loaded")
READY="$(sed -n 's/.*GUARD ready has-focus=\([a-z]*\).*/\1/p' "$ENGINE_LOG" | tail -1)"
HAS_FOCUS="$(sed -n 's/.*GUARD after has-focus=\([a-z]*\).*/\1/p' "$ENGINE_LOG" | tail -1)"
ACTIVE="$(sed -n 's/.*GUARD after has-focus=[a-z]* active=\([a-z]*\).*/\1/p' "$ENGINE_LOG" | tail -1)"

echo "shell=$SAW_SHELL"
echo "the guest focused, the shell has the focus: ${READY:-never read}"
echo "after the press: the shell has the focus: ${HAS_FOCUS:-never read}, active=${ACTIVE:-never read}"

FAILURE=""
PASSED=""
if [ "$SAW_SHELL" != "1" ]; then
  FAILURE="the shell page never ran: the module did not load, or it threw"
elif [ -z "$READY" ]; then
  FAILURE="the <webview>'s page never loaded, so nothing was focused"
elif [ "$READY" != "false" ]; then
  FAILURE="focusing the <webview> left the shell's document with the focus, so the guest never had it to keep"
elif [ -z "$HAS_FOCUS" ]; then
  FAILURE="the button never heard the press (see $CLICK_LOG)"
elif [ "$NEGATIVE" = "1" ]; then
  if [ "$HAS_FOCUS" = "true" ] && [ "$ACTIVE" = "input" ]; then
    PASSED="the control is sharp: a press on the shell's text field gives it the focus, so the positive run can see the focus move"
  else
    FAILURE="a press on the shell's text field did not give it the focus (has-focus=$HAS_FOCUS, active=$ACTIVE), so a quiet positive run proves nothing"
  fi
elif [ "$HAS_FOCUS" != "false" ] || [ "$ACTIVE" != "webview" ]; then
  FAILURE="THE PRESS TOOK THE FOCUS FROM THE PAGE: the button canceled its mousedown, and after it the shell has the focus: $HAS_FOCUS, active=$ACTIVE. The browser focused the shell before its renderer saw the press"
else
  PASSED="a press the shell did not let move the focus left it in the browser window's page"
fi

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi
annotate_from "guard-webview-press-keeps-focus: $FAILURE" "$ENGINE_LOG"
echo "guard-webview-press-keeps-focus: $FAILURE" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
