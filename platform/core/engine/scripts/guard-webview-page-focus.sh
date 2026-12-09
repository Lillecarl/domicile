#!/usr/bin/env bash
# When the shell takes the focus from a browser window's page, the page does
# not take it back.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-webview-page-focus.sh /build/chromium/src
#
# The shell (guard-webview-page-focus.js) draws a browser window, focuses its
# `<webview>` so the page has the focus, then calls `window.focus()` in its own
# document. That makes the shell the focused page, as a press the shell
# handles outside every `<webview>` does. The `<webview>` is still the shell's
# focused element then, and Blink's page-focus restore
# (DispatchEventsOnWindowAndFocusedElement) calls its SetFocused, which for a
# frame owner focuses the frame: the guest would take the focus straight back
# and announce `domicile-guest-focus`. A shell raises the browser window on
# that announcement, under a press meant for a native window, and nothing
# ends up focused.
#
# It asserts, after `window.focus()`:
#
#   announced=0     no `domicile-guest-focus`
#   has-focus=true  the shell's document has the focus
#
# Control: NEGATIVE=1 gives the guest the focus again instead, with `blur()`
# and `focus()` on the `<webview>`. The shell must hear the announcement and
# lose the focus, so the positive run can see the guest take it.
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
  annotate "guard-webview-page-focus: no path to chromium/src was given"
  exit 1
fi

# NEGATIVE=1 runs the control; see the header.
NEGATIVE="${NEGATIVE:-0}"
WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-webview-page-focus$WHICH-broker}"
COMMAND="${COMMAND:-/tmp/domicile-webview-page-focus$WHICH-command}"
PROFILE="${PROFILE:-/tmp/domicile-webview-page-focus$WHICH-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-webview-page-focus$WHICH-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-webview-page-focus$WHICH-http.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"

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
  annotate "guard-webview-page-focus: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-webview-page-focus: no python3, which serves the page and asks the engine for a window"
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

# 1. The browser window's page; `crux` cannot reach external hosts.
python3 "$SCRIPTS/guard-webview-guest-page.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-webview-page-focus: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-webview-page-focus: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}
PAGE="http://127.0.0.1:$PORT/page"

# 2. The engine. The module ignores `src`; it names the page for
# test-the-webview-guards-take-free-ports.sh, whose stand-in engine fetches it.
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?control=$NEGATIVE&src=$PAGE" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-page-focus.js" \
  --domicile-command-socket="$COMMAND" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
for _ in $(seq 1 "$TRIES"); do
  grep -qF "GUARD shell-loaded" "$ENGINE_LOG" 2>/dev/null && [ -S "$COMMAND" ] && break
  sleep 0.25
done

# 3. A browser window, as `domicile open` opens one. The shell module does the
# rest once its page has loaded.
OPENED="$(asked "{\"type\":\"open_url\",\"version\":1,\"url\":\"$PAGE\"}")"
wait_for_line "$TRIES" "GUARD after " "$ENGINE_LOG"

saw() { # $1 pattern
  grep -qF "$1" "$ENGINE_LOG" && echo 1 || echo 0
}
SAW_SHELL=$(saw "GUARD shell-loaded")
SAW_PAGE=$(saw "GUARD guest-loaded")
FOCUSED="$(sed -n 's/.*GUARD focused-the-guest has-focus=\([a-z]*\).*/\1/p' "$ENGINE_LOG" | tail -1)"
ANNOUNCED="$(sed -n 's/.*GUARD after announced=\([0-9]*\).*/\1/p' "$ENGINE_LOG" | tail -1)"
HAS_FOCUS="$(sed -n 's/.*GUARD after announced=[0-9]* has-focus=\([a-z]*\).*/\1/p' "$ENGINE_LOG" | tail -1)"

echo "opened: $OPENED"
echo "shell=$SAW_SHELL page=$SAW_PAGE"
echo "the guest focused, the shell has the focus: ${FOCUSED:-never read}"
echo "after: announced=${ANNOUNCED:-never read} the shell has the focus: ${HAS_FOCUS:-never read}"

FAILURE=""
PASSED=""
if [ "$SAW_SHELL" != "1" ]; then
  FAILURE="the shell page never ran: the module did not load, or it threw"
elif [ "$SAW_PAGE" != "1" ]; then
  FAILURE="no browser window loaded the page (open_url answered $OPENED), so nothing was focused"
elif [ "$FOCUSED" != "false" ]; then
  FAILURE="focusing the <webview> left the shell's document with the focus (${FOCUSED:-never read}), so its guest never had it to take back"
elif [ -z "$ANNOUNCED" ]; then
  FAILURE="the shell module never read the focus after its second step"
elif [ "$NEGATIVE" = "1" ]; then
  if [ "$ANNOUNCED" != "0" ] && [ "$HAS_FOCUS" = "false" ]; then
    PASSED="the control is sharp: the guest taking the focus again is announced and leaves the shell without it, so the positive run can see it"
  else
    FAILURE="the guest taking the focus again was not seen (announced=$ANNOUNCED, the shell has the focus: $HAS_FOCUS), so a quiet positive run proves nothing"
  fi
elif [ "$ANNOUNCED" != "0" ] || [ "$HAS_FOCUS" != "true" ]; then
  FAILURE="THE PAGE TOOK THE FOCUS BACK: after the shell's window.focus(), the <webview> announced its guest $ANNOUNCED time(s) and the shell has the focus: $HAS_FOCUS. The page-focus restore handed the focus to the guest"
else
  PASSED="the shell took the focus from the browser window's page, and the page did not take it back"
fi

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi
annotate_from "guard-webview-page-focus: $FAILURE" "$ENGINE_LOG"
echo "guard-webview-page-focus: $FAILURE" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
