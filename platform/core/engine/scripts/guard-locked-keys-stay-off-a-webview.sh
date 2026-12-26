#!/usr/bin/env bash
# A key typed at a locked desk stays off a focused <webview>.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-locked-keys-stay-off-a-webview.sh /build/chromium/src
#
# WHY THIS EXISTS. The browser process sends keys straight to a focused guest,
# not through the shell's document. A locked desk's keys are the lock screen's,
# so WebViewGuest::PreHandleKeyboardEvent keeps them from the guest. The sibling
# guard-locked-keys-stay-on-the-page.sh covers <app>.
#
# WHAT IT ASSERTS. With the desk locked and a guest focused, a typed `a`
# fires no `domicile-key-delivered`, and the engine logs an error that the key
# is refused to the focused guest.
#
# HOW IT CAN FAIL. NEGATIVE=1 is the control: the same desk, unlocked. The key
# must reach the guest (`domicile-key-delivered` fires), or the locked run
# proves nothing.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-ports.sh
. "$SCRIPTS/lib-ports.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

NAME="guard-locked-keys-stay-off-a-webview"
# The compositor stand-in and the key driver are the <app> guard's: one answers
# `hello` and reports the lock state, the other types `a` at the shell. The shell
# is guard-webview-keyboard.sh's, which holds the focus on a <webview>.
COMPOSITOR="guard-locked-keys-stay-on-the-page-compositor.py"
DRIVE="guard-locked-keys-stay-on-the-page-drive.py"
CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "$NAME: no path to chromium/src was given"
  exit 1
fi

NEGATIVE="${NEGATIVE:-0}"
WHICH=""
UNLOCKED_FLAG=()
if [ "$NEGATIVE" = "1" ]; then
  WHICH="-unlocked"
  UNLOCKED_FLAG=(--unlocked)
fi

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-locked-webview-broker}"
CONTROL="${CONTROL:-/tmp/domicile-locked-webview-control}"
PROFILE="${PROFILE:-/tmp/domicile-locked-webview-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-locked-webview$WHICH-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-locked-webview$WHICH-socket.log}"
DRIVE_LOG="${DRIVE_LOG:-/tmp/domicile-locked-webview$WHICH-drive.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"

# <body><input autofocus><script>console.log("GUARD guest-loaded")</script>
SUBJECT="data:text/html,%3Cbody%3E%3Cinput%20autofocus%3E%3Cscript%3Econsole.log(%22GUARD%20guest-loaded%22)%3C%2Fscript%3E"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "$NAME: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "$NAME: no python3, and the compositor's end of the control socket and the key are both driven by one"
  exit 77
}

fresh_broker
rm -f "$CONTROL"; rm -rf "$PROFILE"; mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/$COMPOSITOR" --socket "$CONTROL" "${UNLOCKED_FLAG[@]}" \
  >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "$NAME: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?kind=webview&src=$SUBJECT" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-keyboard.js" \
  --domicile-control-socket="$CONTROL" \
  --remote-debugging-port=0 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size=1024,768 \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD guest-loaded" "$ENGINE_LOG" || {
  annotate_from "$NAME: no page ever loaded in the <webview>" "$ENGINE_LOG"
  tail -40 "$ENGINE_LOG" >&2
  exit 1
}
# The key must land in the guest, so wait until the guest holds the focus.
# Otherwise it reaches the shell document and the control proves nothing.
wait_for_line "$TRIES" "GUARD window-focused" "$ENGINE_LOG" || {
  annotate_from "$NAME: the guest never took focus, so no key would route to it" "$ENGINE_LOG"
  tail -40 "$ENGINE_LOG" >&2
  exit 1
}
DEBUG_PORT="$(devtools_port "$PROFILE" "$TRIES")" || {
  annotate_from "$NAME: the engine never said which debugging port it took" "$ENGINE_LOG"
  exit 1
}

rm -f "$DRIVE_LOG"
python3 "$SCRIPTS/$DRIVE" --port "$DEBUG_PORT" >"$DRIVE_LOG" 2>&1 || {
  annotate_from "$NAME: the key could not be driven" "$DRIVE_LOG"
  exit 1
}
sleep 2

# The closing quote is Chromium's and keeps each match on the message.
PAGE=$(grep -oE '"GUARD [a-z-]+[^"]*"' "$ENGINE_LOG" | tr '\n' ' ')
LOCKED_LINE='the desk is locked; the key is refused to the focused guest'

FAILURE=""
if [ "$NEGATIVE" = "1" ]; then
  if ! grep -qF '"GUARD key-delivered"' "$ENGINE_LOG"; then
    FAILURE="on an unlocked desk the key never reached the focused guest, so the locked run proves nothing ($PAGE)"
  elif grep -qF "$LOCKED_LINE" "$ENGINE_LOG"; then
    FAILURE="the engine refused the key on an unlocked desk ($PAGE)"
  fi
else
  if grep -qF '"GUARD key-delivered"' "$ENGINE_LOG"; then
    FAILURE="the locked desk delivered the key to the focused guest ($PAGE)"
  elif ! grep -qF "$LOCKED_LINE" "$ENGINE_LOG"; then
    FAILURE="the engine kept the key off the guest without saying the desk was locked, so the desk may not have been ($PAGE)"
  fi
fi

echo "page: $PAGE"

if [ -n "$FAILURE" ]; then
  annotate_from "$NAME: $FAILURE" "$ENGINE_LOG"
  echo "$NAME: $FAILURE" >&2
  echo "the compositor stand-in said:" >&2
  tail -40 "$SOCKET_LOG" >&2
  echo "the engine said:" >&2
  tail -40 "$ENGINE_LOG" >&2
  exit 1
fi
if [ "$NEGATIVE" = "1" ]; then
  echo "PASS (control): on an unlocked desk the key reaches the focused guest"
else
  echo "PASS: a locked desk's key stays off a focused guest"
fi
