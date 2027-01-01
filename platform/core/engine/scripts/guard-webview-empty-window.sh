#!/usr/bin/env bash
# Checks a link that opens a new window but loads no page in it, a download or
# a link for an application, still asks the shell, and its window closes.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-webview-empty-window.sh /build/chromium/src
#
# Runs headless with software compositing: nothing is measured in pixels.
#
# A new window's page loads before the shell draws it, so it can ask before
# any <webview> can hear. WebViewGuest::AskOnceShown holds the question. The
# shell here draws each window a second late, so the question always comes
# first. Chrome closes a tab left empty this way but finds no tab for a guest,
# so WebViewGuest::CloseIfNothingLoaded does (patch 0444 for the app).
#
# Asserts, in order:
#
#   - the shell page ran, and a page loaded in its window
#   - the file's link opened a window, which was drawn
#   - the shell was asked where to save, and the file is there
#   - the window left the desk's list
#   - the app's link opened a second window, and the shell was asked
#   - the application was launched: an `xdg-open` of this guard's, first on
#     the PATH, so nothing starts on this machine
#   - that window left the list too
#
# NEGATIVE=1 is the control: the window loads a page, which then downloads the
# file. The shell is asked and the window stays, so a window that closes after
# any download cannot pass the positive run.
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
  annotate "guard-webview-empty-window: no path to chromium/src was given"
  exit 1
fi

NEGATIVE="${NEGATIVE:-0}"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-webview-empty-window-broker}"
PROFILE="${PROFILE:-/tmp/domicile-webview-empty-window-profile}"
HOME_DIR="${HOME_DIR:-/tmp/domicile-webview-empty-window-home}"
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"
FOR_SECONDS="${FOR_SECONDS:-90}"
PICK="saved.txt"

WHICH=""
OPENER="opener"
if [ "$NEGATIVE" = "1" ]; then
  WHICH="-negative"
  OPENER="control"
fi
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-webview-empty-window$WHICH-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-webview-empty-window$WHICH-http.log}"
CLICK_LOG="${CLICK_LOG:-/tmp/domicile-webview-empty-window$WHICH-mouse.log}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -rf "$HOME_DIR"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-webview-empty-window: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-webview-empty-window: no python3, and the pages and the clicks are both driven by one"
  exit 77
}

fresh_broker
rm -rf "$PROFILE" "$HOME_DIR"
mkdir -p "$PROFILE" "$HOME_DIR/bin"
printf '#!/bin/sh\nprintf "%%s\\n" "$1" >>"%s"\n' "$HOME_DIR/launched" \
  >"$HOME_DIR/bin/xdg-open"
chmod +x "$HOME_DIR/bin/xdg-open"

# Waits for `$2` to appear `$4` times in `$3`, for `$1` quarter-seconds.
wait_for_line() { # $1 tries, $2 pattern, $3 file, $4 count (1 by default)
  for _ in $(seq 1 "$1"); do
    [ "$(grep -cF "$2" "$3" 2>/dev/null)" -ge "${4:-1}" ] && return 0
    sleep 0.25
  done
  return 1
}

rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-webview-empty-window-server.py" --port 0 \
  >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-webview-empty-window: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-webview-empty-window: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

rm -f "$ENGINE_LOG"
HOME="$HOME_DIR" PATH="$HOME_DIR/bin:$PATH" "$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?src=http://127.0.0.1:$PORT/$OPENER&pick=$PICK" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-empty-window.js" \
  --remote-debugging-port=0 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG" || {
  annotate_from "guard-webview-empty-window: the shell page never ran, so nothing here was ever set up" "$ENGINE_LOG"
  exit 1
}
DEBUG_PORT="$(devtools_port "$PROFILE" "$TRIES")" || {
  annotate_from "guard-webview-empty-window: the engine never said which debugging port it took" "$ENGINE_LOG"
  exit 1
}
wait_for_line "$TRIES" "GUARD opener-loaded" "$ENGINE_LOG" ||
  echo "nothing ever loaded in the window" >&2
# Hit testing uses submitted compositor frames, so wait for the first.
sleep 3

: >"$CLICK_LOG"
press() { # $1 y
  python3 "$SCRIPTS/guard-webview-click-mouse.py" \
    --port "$DEBUG_PORT" --x $((WIDTH / 2)) --y "$1" >>"$CLICK_LOG" 2>&1 ||
    echo "a click could not be driven; see $CLICK_LOG" >&2
}

press $((HEIGHT / 4))
wait_for_line 60 "GUARD file-chooser name=" "$ENGINE_LOG" ||
  echo "the file's window never asked where to save" >&2
if [ "$NEGATIVE" = "1" ]; then
  # Long enough for a window to close, because the control checks it does not.
  sleep 5
else
  wait_for_line 40 "GUARD window-left" "$ENGINE_LOG" ||
    echo "the file's window never closed" >&2
  press $((3 * HEIGHT / 4))
  wait_for_line 60 "GUARD external-app url=" "$ENGINE_LOG" ||
    echo "the app's window never asked" >&2
  wait_for_line 40 "GUARD window-left" "$ENGINE_LOG" 2 ||
    echo "the app's window never closed" >&2
fi

saw() { # $1 pattern, $2 count (1 by default)
  [ "$(grep -cF "$1" "$ENGINE_LOG")" -ge "${2:-1}" ] && echo 1 || echo 0
}
SAW_PAGE=$(saw "GUARD opener-loaded")
SAW_DRAWN=$(saw "GUARD window-drawn")
SAW_LOADED=$(saw "GUARD page-loaded")
SAW_FILE=$(saw "GUARD file-chooser name=guard-empty-window.txt")
SAW_SAVED=0
grep -qF "a file" "$HOME_DIR/$PICK" 2>/dev/null && SAW_SAVED=1
SAW_LEFT=$(saw "GUARD window-left")
SAW_APP=$(saw "GUARD external-app url=domicile-guard:hello")
SAW_LAUNCHED=0
grep -qF "domicile-guard:hello" "$HOME_DIR/launched" 2>/dev/null && SAW_LAUNCHED=1
SAW_BOTH_LEFT=$(saw "GUARD window-left" 2)

echo "page=$SAW_PAGE drawn=$SAW_DRAWN loaded=$SAW_LOADED"
echo "file: asked=$SAW_FILE saved=$SAW_SAVED left=$SAW_LEFT"
echo "app: asked=$SAW_APP launched=$SAW_LAUNCHED left=$SAW_BOTH_LEFT"

# Ordered by dependency: each arm assumes the readings before it held.
FAILURE=""
PASSED=""
if [ "$SAW_PAGE" != "1" ]; then
  FAILURE="nothing loaded in the window, so there was no link to press"
elif [ "$SAW_DRAWN" != "1" ]; then
  FAILURE="the press on the file's link opened no window the shell drew. This \
is the harness or guard-webview-new-window.sh's subject"
elif [ "$SAW_FILE" != "1" ]; then
  FAILURE="THE DOWNLOAD WAS LOST: its window opened and the shell was never \
asked where to save it. The question came before a <webview> showed the window \
and was not held (WebViewGuest::AskOnceShown)"
elif [ "$SAW_SAVED" != "1" ]; then
  FAILURE="the shell answered and no file was saved: the answer was lost"
elif [ "$NEGATIVE" = "1" ]; then
  if [ "$SAW_LOADED" != "1" ]; then
    FAILURE="the control's window loaded no page, so it is not a control"
  elif [ "$SAW_LEFT" = "1" ]; then
    FAILURE="THE CONTROL'S WINDOW CLOSED: it showed a page, and a download \
from it closed it"
  else
    PASSED="the control is sharp: a window that shows a page stays open after \
a download from it"
  fi
elif [ "$SAW_LEFT" != "1" ]; then
  FAILURE="THE FILE'S WINDOW STAYED OPEN with nothing in it \
(WebViewGuest::CloseIfNothingLoaded, run by DeskDownloads' settled)"
elif [ "$SAW_APP" != "1" ]; then
  FAILURE="the app's window never asked the shell to open the link"
elif [ "$SAW_LAUNCHED" != "1" ]; then
  FAILURE="the shell said to open the link and no application was launched"
elif [ "$SAW_BOTH_LEFT" != "1" ]; then
  FAILURE="THE APP'S WINDOW STAYED OPEN with nothing in it (patch 0444's \
SetLaunched)"
else
  PASSED="a download and an app's link, each opened in a new window, asked the \
shell though it had not drawn the window yet, did what it said, and left no \
empty window"
fi

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate "guard-webview-empty-window: $FAILURE"
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
echo "what the clicks did:" >&2
tail -20 "$CLICK_LOG" >&2
exit 1
