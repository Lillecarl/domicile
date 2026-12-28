#!/usr/bin/env bash
# Checks that a window a site's service worker opens is a window of the desk
# (patch 0472).
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-worker-open-window.sh /build/chromium/src
#
# WHY THIS EXISTS. A web app answers a click on its notification with
# clients.openWindow() when none of its pages is open. Chrome's own answer is a
# tab of a Chrome window, which the shell does not draw: the page loaded where
# nobody could see it.
#
# Headless, on a private bus. guard-notification-window-server.py is the
# notification server, which clicks what it is sent, and serves a web app
# at /app/ whose worker shows two notifications. A click on one opens an address
# of the app's, and on the other one of the same site outside the app. The
# shell opens the app in an app window. Passes when it lists an app window at
# the first address and a browser window at the second, both pages load, and the
# worker is given both as clients.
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
  annotate "guard-worker-open-window: no path to chromium/src was given"
  exit 1
fi

# How long the engine has to start, open the app and answer both clicks.
FOR_SECONDS="${FOR_SECONDS:-60}"

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-worker-open-window-broker}"
PROFILE="${PROFILE:-/tmp/domicile-worker-open-window-profile}"
BUS="${BUS:-/tmp/domicile-worker-open-window-bus}"
BUS_CONFIG="${BUS_CONFIG:-/tmp/domicile-worker-open-window-bus.conf}"
SERVER_LOG="${SERVER_LOG:-/tmp/domicile-worker-open-window-server.log}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-worker-open-window-engine.log}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$BUS" "$BUS_CONFIG"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-worker-open-window: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
for tool in dbus-daemon python3; do
  command -v "$tool" >/dev/null || {
    skip "guard-worker-open-window: no $tool here; run inside nix develop .#full"
    exit 77
  }
done

# No <servicedir>: a notification daemon installed on the host must not be
# started in the server's place.
cat >"$BUS_CONFIG" <<EOF
<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:path=$BUS</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*"/>
    <allow own="*"/>
    <allow receive_sender="*"/>
  </policy>
</busconfig>
EOF

wait_for_line() { # $1 seconds, $2 pattern, $3 file
  for _ in $(seq 1 $(($1 * 4))); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. The bus, and the server on it.
rm -f "$BUS"
dbus-daemon --config-file="$BUS_CONFIG" --nofork --nopidfile >/dev/null 2>&1 &
STARTED+=($!)
for _ in $(seq 1 40); do
  [ -S "$BUS" ] && break
  sleep 0.25
done
[ -S "$BUS" ] || {
  annotate "guard-worker-open-window: the private bus never came up at $BUS"
  exit 1
}
export DBUS_SESSION_BUS_ADDRESS="unix:path=$BUS"

rm -f "$SERVER_LOG"
python3 "$SCRIPTS/guard-notification-window-server.py" --port 0 --click >"$SERVER_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 15 "serving" "$SERVER_LOG"
PORT="$(served_port "$SERVER_LOG")" || {
  annotate_from "guard-worker-open-window: the server never said which port it took" "$SERVER_LOG"
  tail -20 "$SERVER_LOG" >&2
  exit 1
}
SITE="http://127.0.0.1:$PORT"
wait_for_line 15 "took org.freedesktop.Notifications" "$SERVER_LOG" || {
  annotate_from "guard-worker-open-window: the server never took org.freedesktop.Notifications" "$SERVER_LOG"
  exit 1
}

# 2. The engine. The page's origin may notify: a site's own setting, which
#    patch 0105's reset of the default to ask leaves alone.
fresh_broker
rm -rf "$PROFILE"
mkdir -p "$PROFILE/Default"
printf '{"profile":{"content_settings":{"exceptions":{"notifications":{"%s,*":{"setting":1}}}}}}\n' \
  "$SITE" >"$PROFILE/Default/Preferences"

rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?site=$SITE" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-worker-open-window.js" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# 3. The readings, each `GUARD` line anchored on the quote Chromium ends a
#    console message with.
#
#   notified  both notifications reached the server, which clicked them
#   app       the shell listed the app's address as an app window of the app
#   browser   the shell listed the other address as a browser window
#   loaded    both pages ran
#   answered  the worker was given both pages as clients
saw() { # $1 pattern, $2 file
  grep -qF "$1" "$2" 2>/dev/null && echo 1 || echo 0
}
both() { # $1 and $2, each 1 or 0
  [ "$1$2" = "11" ] && echo 1 || echo 0
}
wait_for_line "$FOR_SECONDS" '"GUARD answer inside ' "$ENGINE_LOG"
wait_for_line 10 '"GUARD answer outside ' "$ENGINE_LOG"
# The list reaches the shell apart from the worker's answer.
sleep 1
NOTIFIED="$(both "$(saw "NOTIFY inside " "$SERVER_LOG")" "$(saw "NOTIFY outside " "$SERVER_LOG")")"
IN_APP="$(saw "\"GUARD window url=$SITE/app/opened app=guard-app\"" "$ENGINE_LOG")"
IN_BROWSER="$(saw "\"GUARD window url=$SITE/opened app=none\"" "$ENGINE_LOG")"
LOADED="$(both "$(saw '"GUARD opened /app/opened"' "$ENGINE_LOG")" "$(saw '"GUARD opened /opened"' "$ENGINE_LOG")")"
ANSWERED="$(both "$(saw "\"GUARD answer inside $SITE/app/opened\"" "$ENGINE_LOG")" "$(saw "\"GUARD answer outside $SITE/opened\"" "$ENGINE_LOG")")"
MEASURED="$NOTIFIED $IN_APP $IN_BROWSER $LOADED $ANSWERED"

echo
echo "measured: $MEASURED"
grep -oE '"GUARD (window|opened|answer|failed) [^"]*"' "$ENGINE_LOG" || true

# platform/core/engine/tests/test-worker-open-window-guard.sh runs this block directly.
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 1")
  PASSED="a service worker's new windows are the desk's: the app's address in \
an app window, the other in a browser window"
  ;;
"0 "*)
  FAILURE="the worker's notifications never reached the server: the app did \
not open, its worker did not start, the site may not notify, or the bridge did \
not connect. This is the harness, not the windows"
  ;;
"1 0 0 1 "*)
  FAILURE="the pages the worker opened loaded in no window of the desk: \
ChromeContentBrowserClient::OpenURL opened a Chrome window (patch 0472)"
  ;;
"1 0 0 "*)
  FAILURE="a click opened nothing: OpenWindowForWorker refused, which the \
engine's log says, or the click never reached the worker"
  ;;
"1 0 1 "*)
  FAILURE="the app's own address did not open in an app window of the app \
(AppAt, InAppScope)"
  ;;
"1 1 0 "*)
  FAILURE="an address outside the app did not open in a browser window \
(AppAt, InAppScope)"
  ;;
"1 1 1 "*)
  FAILURE="the windows opened, and a page did not load or the worker was not \
given it: OpenWindowForWorker must return the page it opened"
  ;;
*)
  FAILURE="there is no measurement here of any kind ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate "guard-worker-open-window: $FAILURE"
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
echo "what the server heard ($SERVER_LOG):" >&2
tail -20 "$SERVER_LOG" >&2
exit 1
