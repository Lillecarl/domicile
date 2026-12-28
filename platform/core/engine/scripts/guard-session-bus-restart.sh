#!/usr/bin/env bash
# Checks that the engine outlives its session bus. When the bus stops and
# another starts at the same address, the engine joins it and its page goes on.
# A second loss, after another key, must not end it either.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-session-bus-restart.sh /build/chromium/src
#
# On a headless desk, on a private bus with a stand-in notification server,
# which closes each notification it is sent. The shell shows one a second.
# domicile_desk_probe presses a key before each loss: on the way of one, the
# engine reads GNOME's settings, and GSettings' dconf backend then keeps GLib's
# own session bus connection, which ends the process with the bus unless told
# not to (session_bus_hold.h). After the bus has been gone for three seconds, on
# the second bus:
#
#   dconf was read                       the key had the engine join the bus
#                                        through GLib, or nothing is measured
#   the server is sent a notification    the engine's calls reach the new bus
#   the page hears it close              the engine's signal matches are on the
#                                        new bus, and it knows the server by
#                                        its new unique name
#   the shell loaded once                the engine never restarted its page
#
# Needs dconf's GIO module and the org.gnome.desktop.interface schema, from the
# system or through `nix`.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-last-words.sh
. "$SCRIPTS/lib-last-words.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-session-bus-restart: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-session-bus-restart-broker}"
PROFILE="${PROFILE:-/tmp/domicile-session-bus-restart-profile}"
BUS="${BUS:-/tmp/domicile-session-bus-restart-bus}"
BUS_CONFIG="${BUS_CONFIG:-/tmp/domicile-session-bus-restart-bus.conf}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-session-bus-restart-engine.log}"
FIRST_LOG="${FIRST_LOG:-/tmp/domicile-session-bus-restart-first.log}"
SECOND_LOG="${SECOND_LOG:-/tmp/domicile-session-bus-restart-second.log}"
PROBE_LOG="${PROBE_LOG:-/tmp/domicile-session-bus-restart-probe.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"
# How long the engine has to join the second bus: it waits up to eight seconds
# between its tries by then.
JOIN_SECONDS="${JOIN_SECONDS:-30}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$BUS" "$BUS_CONFIG"
}
trap cleanup EXIT

for binary in chrome domicile_desk_probe; do
  [ -x "$CHROMIUM/$OUT/$binary" ] || {
    annotate "guard-session-bus-restart: no $binary at $CHROMIUM/$OUT; build it with ./platform/core/engine/scripts/build.sh"
    exit 1
  }
done
for tool in dbus-daemon dbus-send python3; do
  command -v "$tool" >/dev/null || {
    skip "guard-session-bus-restart: no $tool here; run inside nix develop .#full"
    exit 77
  }
done

# dconf for the engine's GSettings, where the system may have none. Without it
# the guard fails as a harness that measured nothing.
if command -v nix >/dev/null; then
  NIXPKGS=(nix build --inputs-from "$SCRIPTS/../../../.." --no-link --print-out-paths)
  DCONF="$("${NIXPKGS[@]}" 'nixpkgs#dconf.lib')" &&
    export GIO_EXTRA_MODULES="$DCONF/lib/gio/modules"
  SCHEMAS="$("${NIXPKGS[@]}" 'nixpkgs#gsettings-desktop-schemas')" && {
    SCHEMAS="$(echo "$SCHEMAS"/share/gsettings-schemas/*)"
    export XDG_DATA_DIRS="$SCHEMAS:${XDG_DATA_DIRS:-/usr/local/share:/usr/share}"
  }
fi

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
export DBUS_SESSION_BUS_ADDRESS="unix:path=$BUS"

wait_for_line() { # $1 seconds, $2 pattern, $3 file
  for _ in $(seq 1 $(($1 * 4))); do
    grep -qF -- "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# Starts a bus with a notification server on it, and sets BUS_PIDS.
start_bus() { # $1 the server's log
  rm -f "$BUS" "$1"
  dbus-daemon --config-file="$BUS_CONFIG" --nofork --nopidfile >/dev/null 2>&1 &
  BUS_PIDS=($!)
  STARTED+=($!)
  for _ in $(seq 1 40); do
    [ -S "$BUS" ] && break
    sleep 0.25
  done
  # The second bus names its connections as the first did, from :1.0. This
  # takes a name from the second, so its server is not the first one's namesake.
  [ "$1" = "$SECOND_LOG" ] && dbus-send --session --print-reply \
    --dest=org.freedesktop.DBus / org.freedesktop.DBus.GetId >/dev/null 2>&1
  python3 "$SCRIPTS/guard-notification-window-server.py" --port 0 --close >"$1" 2>&1 &
  BUS_PIDS+=($!)
  STARTED+=($!)
  wait_for_line 15 "took org.freedesktop.Notifications" "$1" || {
    annotate_from "guard-session-bus-restart: the notification server never came up" "$1"
    exit 1
  }
}

stop_bus() {
  kill "${BUS_PIDS[@]}" 2>/dev/null
  wait "${BUS_PIDS[@]}" 2>/dev/null
}

# Presses the A key at the desk, as a keyboard would. Only a component build
# gives executables an `$ORIGIN` rpath, so the out directory goes on
# LD_LIBRARY_PATH for libdomicile_engine.so.
press_a_key() {
  (cd "$CHROMIUM/$OUT" &&
    LD_LIBRARY_PATH="$CHROMIUM/$OUT${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
      ./domicile_desk_probe --domicile-broker-socket="$BROKER" \
      --desk=1024x768 --click-at=100,100 --key=30 \
      --for-seconds=20) >>"$PROBE_LOG" 2>&1
}

start_bus "$FIRST_LOG"

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"
rm -f "$ENGINE_LOG" "$PROBE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --domicile-headless-desk \
  --ozone-override-screen-size=1024,768 \
  --start-fullscreen \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-session-bus-restart.js" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
ENGINE=$!
STARTED+=("$ENGINE")

read=0 alive=0 notified=0 heard=0 loaded=0
if wait_for_line "$FOR_SECONDS" "GUARD closed" "$ENGINE_LOG"; then
  BEFORE=1
  press_a_key
  # The thread dconf's backend joins the bus on.
  for _ in $(seq 1 40); do
    grep -qsx "dconf worker" "/proc/$ENGINE/task/"*/comm && read=1 && break
    sleep 0.25
  done
  stop_bus
  sleep 3
  start_bus "$SECOND_LOG"
  wait_for_line "$JOIN_SECONDS" "NOTIFY guard-" "$SECOND_LOG" && notified=1
  NOTIFIED="$(sed -n 's/^NOTIFY \(guard-[0-9]*\) .*/\1/p' "$SECOND_LOG" | head -1)"
  [ "$notified" = "1" ] &&
    wait_for_line 10 "GUARD closed $NOTIFIED." "$ENGINE_LOG" && heard=1
  # The second bus's connection must not end the engine either.
  press_a_key
  stop_bus
  sleep 3
  kill -0 "$ENGINE" 2>/dev/null && alive=1
  loaded="$(grep -c "GUARD shell loaded" "$ENGINE_LOG")"
else
  BEFORE=0
fi
MEASURED="$BEFORE $read $alive $notified $heard $loaded"
echo
echo "measured: $MEASURED"
echo "  (heard-before read-dconf alive notified heard-after shell-loads)"

# platform/core/engine/tests/test-session-bus-restart-guard.sh runs this block directly.
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 1 1")
  PASSED="the engine joined the bus that replaced its session bus, with its \
signal matches, and its page went on"
  ;;
"0 "*)
  FAILURE="the page never heard a notification close on the first bus, so \
nothing was measured. This is the harness"
  ;;
"1 0 "*)
  FAILURE="the key never had the engine read dconf, so GLib's connection was \
not measured. This is the harness: the key did not arrive, or \
dconf's GIO module or the org.gnome.desktop.interface schema is missing"
  ;;
"1 1 0 "*)
  FAILURE="THE ENGINE ENDED WITH ITS SESSION BUS, and every window with it: \
it ends when its shared session bus closes (dbus_thread_linux.cc) or GLib's \
does (KeepSessionBus), or a call on the closed one crashed it \
(object_proxy.cc)"
  ;;
"1 1 1 0 "*)
  FAILURE="the engine lived on but never called the second bus's \
notification server: Bus::Rejoin() did not join it"
  ;;
"1 1 1 1 0 "*)
  FAILURE="the engine's calls reach the second bus but its signals do not: \
Bus::Rejoin() left out the matches or the filters, or a proxy still knows the \
server by its old unique name (ObjectProxy::OnRejoined)"
  ;;
"1 1 1 1 1 "*)
  FAILURE="the shell loaded more than once, so its page was restarted"
  ;;
*)
  FAILURE="there is no measurement here of any kind ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi
annotate "guard-session-bus-restart: $FAILURE"
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
exit 1
