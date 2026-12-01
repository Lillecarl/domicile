#!/usr/bin/env bash
# An agent's press on a fullscreen button in a browser window the user is not
# in is refused, and the browser lives.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-agent-fullscreen.sh /build/chromium/src
#
# The shell is guard-agent-input-keeps-focus.js: the user's field focused in a
# strip, and the browser window under it. The window's page is
# guard-webview-fullscreen-server.py's, whose bottom half is a button that
# calls `requestFullscreen()`. The guard presses it as an agent does, with
# `devtools <window>` on the engine's command socket.
#
# The press activates the page but leaves the user's focus in the shell
# (patch 0276). Content CHECKs that a page entering fullscreen is in the
# focused WebContents, and every browser window shares the shell's one
# focused frame tree, so granting the request killed the browser.
# WebViewGuest::CanEnterFullscreenModeForTab refuses it instead.
#
# Asserts, in order:
#
#   the shell ran, a window loaded the page, the press reached it
#   the browser lives      it still answers its command socket
#   no fullscreen          the page never entered fullscreen
#   refused                the page's request was refused
#
# Control: NEGATIVE=1 sends the same press to window `shell` at the button's
# place on the desk, a person's path, which moves the focus to the window. The
# page must enter fullscreen, so the positive run's refusal is the focus check
# and not a button that cannot ask.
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
  annotate "guard-agent-fullscreen: no path to chromium/src was given"
  exit 1
fi

# NEGATIVE=1 runs the control; see the header.
NEGATIVE="${NEGATIVE:-0}"
WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-agent-fullscreen$WHICH-broker}"
COMMAND="${COMMAND:-/tmp/domicile-agent-fullscreen$WHICH-command}"
PROFILE="${PROFILE:-/tmp/domicile-agent-fullscreen$WHICH-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-agent-fullscreen$WHICH-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-agent-fullscreen$WHICH-http.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"
# Time for a crash or a fullscreen that must not come to show.
SETTLE_SECONDS="${SETTLE_SECONDS:-4}"
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"
# The user's strip, in CSS pixels. Not named `STRIP`: `nix develop .#full`
# exports STRIP=strip.
STRIP_HEIGHT="${STRIP_HEIGHT:-64}"
# The middle of the page's button, its bottom half, in the page.
BUTTON_X=$((WIDTH / 2))
BUTTON_Y=$((3 * (HEIGHT - STRIP_HEIGHT) / 4))

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$COMMAND"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-agent-fullscreen: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-agent-fullscreen: no python3, and the page and the agent are both driven by one"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"
rm -f "$ENGINE_LOG" "$COMMAND" "$HTTP_LOG"

# Waits up to `$1` quarter-seconds for `$2` to appear in `$3`.
wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# Sends JSON line $1 to the engine's command socket, and prints its answer.
asked() {
  python3 - "$COMMAND" "$1" <<'PY' 2>&1
import socket, sys

path, line = sys.argv[1], sys.argv[2]
try:
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(15)
    connection.connect(path)
    connection.sendall((line + "\n").encode())
    print(connection.makefile().readline().strip())
except OSError as failure:
    print("no answer: %s" % failure)
PY
}

# `devtools` for window $1, method $2, params $3.
devtools() {
  asked "{\"type\":\"devtools\",\"version\":1,\"window\":\"$1\",\"method\":\"$2\",\"params\":$3}"
}

# 1. The browser window's page; `crux` cannot reach external hosts.
python3 "$SCRIPTS/guard-webview-fullscreen-server.py" --port 0 \
  >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-agent-fullscreen: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-agent-fullscreen: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}
PAGE="http://127.0.0.1:$PORT/page"

# 2. The engine, with the user's field focused.
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?strip=$STRIP_HEIGHT" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-agent-input-keeps-focus.js" \
  --domicile-command-socket="$COMMAND" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
ENGINE=$!
STARTED+=("$ENGINE")

TRIES=$((FOR_SECONDS * 4))
for _ in $(seq 1 "$TRIES"); do
  grep -qF "GUARD shell-loaded" "$ENGINE_LOG" 2>/dev/null && [ -S "$COMMAND" ] && break
  sleep 0.25
done

# 3. A browser window, as `domicile open` opens one.
OPENED="$(asked "{\"type\":\"open_url\",\"version\":1,\"url\":\"$PAGE\"}")"
wait_for_line "$TRIES" "GUARD page-loaded" "$ENGINE_LOG"
wait_for_line "$TRIES" "GUARD window id=" "$ENGINE_LOG"
WINDOW="$(sed -n 's/.*GUARD window id=\([^" ]*\).*/\1/p' "$ENGINE_LOG" | head -1)"
# Hit testing uses submitted compositor frames, and the page's first frame may
# lag its load.
sleep 3

# 4. The press on the button. The control presses as a person does.
press() { # $1 window, $2 x, $3 y
  for kind in mousePressed mouseReleased; do
    devtools "$1" Input.dispatchMouseEvent \
      "{\"type\":\"$kind\",\"x\":$2,\"y\":$3,\"button\":\"left\",\"buttons\":1,\"clickCount\":1}"
  done
}
if [ "$NEGATIVE" = "1" ]; then
  PRESSED="$(press shell "$BUTTON_X" $((STRIP_HEIGHT + BUTTON_Y)))"
  wait_for_line 40 "GUARD page-fullscreen element=yes" "$ENGINE_LOG"
else
  PRESSED="$(press "$WINDOW" "$BUTTON_X" "$BUTTON_Y")"
  wait_for_line 40 "GUARD page-fullscreen refused" "$ENGINE_LOG"
  sleep "$SETTLE_SECONDS"
fi

# 5. Whether the browser lives: its process, and an answer on its socket.
AFTER="$(asked '{"type":"open_url","version":1,"url":"about:blank"}')"
ALIVE=0
if kill -0 "$ENGINE" 2>/dev/null; then
  case "$AFTER" in
  "no answer"*) ;;
  *) ALIVE=1 ;;
  esac
fi

saw() { # $1 pattern
  grep -qF "$1" "$ENGINE_LOG" && echo 1 || echo 0
}
SAW_SHELL=$(saw "GUARD shell-loaded")
SAW_PAGE=$(saw "GUARD page-loaded")
SAW_PRESS=$(saw "GUARD page-mousedown")
SAW_ENTERED=$(saw "GUARD page-fullscreen element=yes")
SAW_REFUSED=$(saw "GUARD page-fullscreen refused")

echo "opened: $OPENED, window $WINDOW"
echo "pressed: ${PRESSED:0:200}"
echo "after: ${AFTER:0:200}"
echo "shell=$SAW_SHELL page=$SAW_PAGE press=$SAW_PRESS alive=$ALIVE entered=$SAW_ENTERED refused=$SAW_REFUSED"

# platform/core/engine/tests/test-agent-fullscreen-guard.sh runs this block
# directly.
FAILURE=""
PASSED=""
if [ "$SAW_SHELL" != "1" ]; then
  FAILURE="the shell page never ran: the module did not load, or it threw"
elif [ -z "$WINDOW" ] || [ "$SAW_PAGE" != "1" ]; then
  FAILURE="no browser window loaded the page (open_url answered $OPENED), so nothing was pressed"
elif [ "$SAW_PRESS" != "1" ]; then
  FAILURE="the press never reached the browser window's page, so there was no request to refuse"
elif [ "$NEGATIVE" = "1" ]; then
  if [ "$SAW_ENTERED" = "1" ]; then
    PASSED="the control is sharp: a person's press on the button makes the page fullscreen, so the positive run's refusal is the focus check"
  else
    FAILURE="the control's press, a person's, did not make the page fullscreen (refused=$SAW_REFUSED, alive=$ALIVE), so a refusal in the positive run proves nothing"
  fi
elif [ "$ALIVE" != "1" ]; then
  FAILURE="THE BROWSER DIED on an agent's press on a fullscreen button: content CHECKs that the page is in the focused WebContents. WebViewGuest::CanEnterFullscreenModeForTab must refuse a guest without the shell's focus"
elif [ "$SAW_ENTERED" = "1" ]; then
  FAILURE="the page entered fullscreen on an agent's press while the user's focus was in the shell"
elif [ "$SAW_REFUSED" != "1" ]; then
  FAILURE="the page's request was neither granted nor refused, so the page waits on it"
else
  PASSED="an agent's press on a fullscreen button in a window the user is not in was refused, and the browser lives"
fi

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi
annotate_from "guard-agent-fullscreen: $FAILURE" "$ENGINE_LOG"
echo "guard-agent-fullscreen: $FAILURE" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
