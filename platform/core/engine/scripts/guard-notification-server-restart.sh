#!/usr/bin/env bash
# Checks that a page's notifications close when the notification server that
# shows them goes, as when the compositor restarts.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-notification-server-restart.sh /build/chromium/src
#
# Why: the engine outlives the compositor, and nothing closed what the last one
# showed. `registration.getNotifications()` went on giving it (patch 0424).
#
# Headless, on a private bus. guard-notification-window-server.py is the
# notification server. A browser window's page shows one notification itself
# and one through its service worker, and counts what getNotifications() gives
# (guard-notification-server-restart-page.py). The server is stopped and another
# started on the same bus.
#
# THE READINGS.
#
#   shown    the first server was sent both, and the page counted one
#   kept     the control: neither closed while that server ran
#   closed   the page's own heard `close` once the server had gone
#   gone     getNotifications() gave none
#   again    the next server was sent the one the page then showed, and it
#            stayed
#
# Its control is in the same run, so it runs once (run-checks.sh ONCE).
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
  annotate "guard-notification-server-restart: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-notification-server-restart-broker}"
COMMAND="${COMMAND:-/tmp/domicile-notification-server-restart-command}"
PROFILE="${PROFILE:-/tmp/domicile-notification-server-restart-profile}"
BUS="${BUS:-/tmp/domicile-notification-server-restart-bus}"
BUS_CONFIG="${BUS_CONFIG:-/tmp/domicile-notification-server-restart-bus.conf}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-notification-server-restart-engine.log}"
FIRST_LOG="${FIRST_LOG:-/tmp/domicile-notification-server-restart-first.log}"
SECOND_LOG="${SECOND_LOG:-/tmp/domicile-notification-server-restart-second.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-notification-server-restart-http.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"
# How long to watch for a notification that closes and should not. Bounded
# because it expects an absence.
WATCH_SECONDS="${WATCH_SECONDS:-3}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$BUS" "$BUS_CONFIG" "$COMMAND"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-notification-server-restart: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
for tool in dbus-daemon python3; do
  command -v "$tool" >/dev/null || {
    skip "guard-notification-server-restart: no $tool here; run inside nix develop .#full"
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

saw() { # $1 fixed string, $2 file
  grep -qF -- "$1" "$2" 2>/dev/null && echo 1 || echo 0
}

# 1. The bus, and the first server on it.
rm -f "$BUS" "$ENGINE_LOG" "$FIRST_LOG" "$SECOND_LOG" "$HTTP_LOG" "$COMMAND"
dbus-daemon --config-file="$BUS_CONFIG" --nofork --nopidfile >/dev/null 2>&1 &
STARTED+=($!)
for _ in $(seq 1 40); do
  [ -S "$BUS" ] && break
  sleep 0.25
done
[ -S "$BUS" ] || {
  annotate "guard-notification-server-restart: the private bus never came up at $BUS"
  exit 1
}
export DBUS_SESSION_BUS_ADDRESS="unix:path=$BUS"

start_server() { # $1 log; sets NOTIFIER
  python3 "$SCRIPTS/guard-notification-window-server.py" --port 0 >"$1" 2>&1 &
  NOTIFIER=$!
  STARTED+=("$NOTIFIER")
  wait_for_line 15 "took org.freedesktop.Notifications" "$1" || {
    annotate_from "guard-notification-server-restart: the notification server never came up" "$1"
    exit 1
  }
}
start_server "$FIRST_LOG"

# 2. The page.
python3 "$SCRIPTS/guard-notification-server-restart-page.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 15 "serving" "$HTTP_LOG"
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-notification-server-restart: the page server never said which port it took" "$HTTP_LOG"
  exit 1
}
SITE="http://127.0.0.1:$PORT"

# 3. The engine. The page's origin may notify, as guard-notification-window.sh
#    seeds it. The shell draws each browser window, which is all that
#    guard-app-module.js does.
fresh_broker
rm -rf "$PROFILE"
mkdir -p "$PROFILE/Default"
printf '{"profile":{"content_settings":{"exceptions":{"notifications":{"%s,*":{"setting":1}}}}}}\n' \
  "$SITE" >"$PROFILE/Default/Preferences"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-app-module.js" \
  --domicile-command-socket="$COMMAND" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)
wait_for_line "$FOR_SECONDS" '"GUARD shell-loaded"' "$ENGINE_LOG"
python3 - "$COMMAND" "$SITE/" <<'PY' >&2
import json, socket, sys

path, url = sys.argv[1], sys.argv[2]
try:
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(15)
    connection.connect(path)
    request = {"type": "open_url", "version": 1, "url": url}
    connection.sendall((json.dumps(request) + "\n").encode())
    print("open_url answered:", connection.makefile().readline().strip())
except OSError as failure:
    print("open_url had no answer: %s" % failure)
PY

# 4. THE READINGS. The page's lines end in the quote Chromium puts after a
#    console message.
SHOWN=0 KEPT=0 CLOSED=0 GONE=0 AGAIN=0
if wait_for_line "$FOR_SECONDS" "NOTIFY from-the-page " "$FIRST_LOG" &&
  wait_for_line 15 "NOTIFY from-the-worker " "$FIRST_LOG" &&
  wait_for_line 15 '"GUARD given=1"' "$ENGINE_LOG"; then
  SHOWN=1
  sleep "$WATCH_SECONDS"
  [ "$(saw '"GUARD closed"' "$ENGINE_LOG")" = 0 ] &&
    [ "$(saw '"GUARD given=0"' "$ENGINE_LOG")" = 0 ] && KEPT=1
  kill "$NOTIFIER"
  wait "$NOTIFIER" 2>/dev/null
  start_server "$SECOND_LOG"
  wait_for_line 15 '"GUARD closed"' "$ENGINE_LOG" && CLOSED=1
  wait_for_line 15 '"GUARD given=0"' "$ENGINE_LOG" && GONE=1
  python3 -c 'import sys, urllib.request; urllib.request.urlopen(sys.argv[1])' \
    "$SITE/again"
  if wait_for_line 15 "NOTIFY from-the-worker-again " "$SECOND_LOG"; then
    sleep "$WATCH_SECONDS"
    grep -F '"GUARD given=' "$ENGINE_LOG" | tail -1 | grep -qF 'given=1"' && AGAIN=1
  fi
fi
MEASURED="$SHOWN $KEPT $CLOSED $GONE $AGAIN"
echo
echo "measured: $MEASURED"
echo "  (shown kept closed gone again)"

# platform/core/engine/tests/test-notification-server-restart-guard.sh runs this block directly.
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 1")
  PASSED="a page's notifications close with the server that showed them, and \
the next server shows its new one"
  ;;
"0 "*)
  FAILURE="the notifications never reached the first server, or the page never \
counted its own, so nothing was measured. This is the harness"
  ;;
"1 0 "*)
  FAILURE="the control failed: a notification closed while its server ran"
  ;;
"1 1 0 "*)
  FAILURE="THE PAGE NEVER HEARD ITS NOTIFICATION CLOSE when the server went: \
OnServerRestarted() in notification_platform_bridge_linux.cc (patch 0424)"
  ;;
"1 1 1 0 "*)
  FAILURE="GETNOTIFICATIONS() STILL GIVES A NOTIFICATION THAT WENT with its \
server: OnServerRestarted() left it in notifications_ (patch 0424)"
  ;;
"1 1 1 1 0")
  FAILURE="the next server was not sent the page's new notification, or it \
closed too"
  ;;
*)
  FAILURE="there is no measurement here of any kind ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate "guard-notification-server-restart: $FAILURE"
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
for log in "$FIRST_LOG" "$SECOND_LOG" "$HTTP_LOG"; do
  echo "the end of $log:" >&2
  tail -20 "$log" >&2
done
exit 1
