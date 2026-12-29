#!/usr/bin/env bash
# Checks a browser page that shares an Electron app's window, picked in
# manganese's share picker, gets the whole window: the view the app draws over
# its page (Claude's chat) among it, as Meet sharing Claude's window must.
#
#   tools/testing/harnesses/e2e/tests/nix-a-shared-electron-window-shows-its-views.sh
#
# Runs the real desk: this checkout's `.#manganese`, on the pinned engine, on
# ozone headless, with its own session bus, PipeWire, WirePlumber and
# xdg-desktop-portal, which routes ScreenCast to the desk.
#
# - The window: an Electron app on the engine, its page blue (#3366cc), and a
#   `WebContentsView` over all of it, orange (#cc6633).
# - The sharer: a browser window's page that calls `getDisplayMedia()` and
#   writes the middle pixel of what it gets into its title.
# - The pick: the radio for the window and Share, in the shell's picker,
#   clicked through `domicile call-devtools --window shell`.
#
# A share of the window's page alone (a tab capture) shows blue; the whole
# window shows orange.
set -u
ROOT="$(cd "$(dirname "$0")/../../../../.." && pwd)"
# shellcheck source=tools/testing/harnesses/e2e/lib/harness.sh
. "$ROOT/tools/testing/harnesses/e2e/lib/harness.sh"
# shellcheck source=tools/testing/harnesses/e2e/lib/nix-build.sh
. "$ROOT/tools/testing/harnesses/e2e/lib/nix-build.sh"

command -v nix >/dev/null || {
  echo "SKIP: no nix here, which builds the desk on the pinned engine"
  exit 77
}

# The tools come from the flake's own nixpkgs, as every other nixpkgs tool here.
# Each by the output its programs are in: the first one printed can be `man`.
tool() { # variable, attr^output
  nix_build "$1" --inputs-from "$ROOT" "nixpkgs#$2"
}
echo "== building the desk and its tools =="
nix_build DESK "$ROOT#manganese"
nix_build DOMICILE "$ROOT#domicile"
tool DBUS dbus^out
tool PIPEWIRE pipewire^out
tool WIREPLUMBER wireplumber^out
tool PORTAL xdg-desktop-portal^out
tool JQ jq^bin
JQ="$JQ/bin/jq"
tool PYTHON python3^out
PYTHON="$PYTHON/bin/python3"

# In /tmp: the engine puts a socket beside its profile, and a deep path passes
# the 107-byte socket path limit.
WORK="$(mktemp -d /tmp/domicile-share-views.XXXXXX)"
export XDG_RUNTIME_DIR="$WORK/run"
export HOME="$WORK/home"
export XDG_CONFIG_HOME="$WORK/config"
export XDG_DATA_HOME="$WORK/home/.local/share"
export XDG_STATE_HOME="$WORK/state"
export XDG_CURRENT_DESKTOP=domicile
export XDG_SESSION_TYPE=wayland
mkdir -p "$XDG_RUNTIME_DIR" "$HOME" "$XDG_CONFIG_HOME/domicile" \
  "$XDG_CONFIG_HOME/xdg-desktop-portal" "$XDG_DATA_HOME/applications" "$XDG_STATE_HOME"
chmod 700 "$XDG_RUNTIME_DIR"
LOG="$WORK/domicile.log"
# What the harness shows of the desk once it is gone.
COMPOSITOR_LOG="$LOG"
STARTED=()
cleanup() {
  [ ${#STARTED[@]} -gt 0 ] && kill "${STARTED[@]}" 2>/dev/null
  wait 2>/dev/null
  rm -rf "$WORK"
}
trap cleanup EXIT

# What the desk and its daemons said last, for a failure. The runner keeps a
# failure's last 100 lines, so each part is short.
said() {
  echo "  the desk's last lines:"
  grep -aiE 'cast|portal|pipewire|picker|screen|capture|restore|session|electron|error|fatal' "$LOG" 2>/dev/null |
    grep -avE 'RealtimeKit|media_stream_manager' | tail -20 | cut -c1-240 | sed 's/^/    /'
  echo "  the compositor's portal and casting said:"
  grep -aE 'domicile_compositor::(portals|casting)' "$LOG" 2>/dev/null |
    tail -12 | cut -c1-240 | sed 's/^/    /'
  if [ -s "$WORK/portal-bus.log" ]; then
    # One line a message, with the restore and persist options it carries.
    echo "  the portal's bus traffic:"
    awk '
      /^(method call|signal|method return|error)/ {
        if (line != "") print line
        match($0, /member=[A-Za-z]+/); member = substr($0, RSTART + 7, RLENGTH - 7)
        match($0, /sender=[^ ]+ -> destination=[^ ]+/); who = substr($0, RSTART, RLENGTH)
        iface = ($0 ~ /impl\.portal/) ? "impl." : ""
        line = iface member " " who; key = ""; next
      }
      key != "" && /variant/ { sub(/.*variant[ \t]+/, ""); line = line " " key "=" $0; key = ""; next }
      /string "(restore_token|restore_data|persist_mode|types)"/ { match($0, /"[a-z_]+"/); key = substr($0, RSTART + 1, RLENGTH - 2); next }
      member == "Response" && /^ +uint32/ && line !~ / response=/ { line = line " response=" $2 }
      END { if (line != "") print line }
    ' "$WORK/portal-bus.log" | tail -24 | cut -c1-240 | sed 's/^/    /'
  fi
  if [ -s "$WORK/portal.log" ]; then
    echo "  the portal frontend said:"
    grep -aiE 'restore|persist|token|transient|screencast|screen cast' "$WORK/portal.log" |
      tail -12 | cut -c1-240 | sed 's/^/    /'
  fi
  for daemon in wireplumber; do
    [ -s "$WORK/$daemon.log" ] || continue
    echo "  $daemon said:"
    grep -av RTKit "$WORK/$daemon.log" | tail -4 | cut -c1-240 | sed 's/^/    /'
  done
}

# Fails the desk, before it has a pid to check.
early() { # line...
  for line in "$@"; do echo "$line"; done
  said
  exit 1
}

# Fails the desk with `line`s and what it said.
fail() { # line...
  compositor_verdict "$DESK_PID" "$@" "$(said)"
}

# --- The session: a bus, PipeWire and its session manager ---
"$DBUS/bin/dbus-daemon" --config-file="$DBUS/share/dbus-1/session.conf" \
  --address="unix:path=$XDG_RUNTIME_DIR/bus" --nofork --nopidfile \
  >"$WORK/bus.log" 2>&1 &
STARTED+=($!)
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
"$PIPEWIRE/bin/pipewire" >"$WORK/pipewire.log" 2>&1 &
STARTED+=($!)
for _ in $(seq 1 100); do
  [ -S "$XDG_RUNTIME_DIR/bus" ] && [ -S "$XDG_RUNTIME_DIR/pipewire-0" ] && break
  sleep 0.1
done
[ -S "$XDG_RUNTIME_DIR/bus" ] || early "FAIL: no session bus came up"
[ -S "$XDG_RUNTIME_DIR/pipewire-0" ] || early "FAIL: PipeWire made no socket"
# The portal's traffic, for a failure: which session asked what, with which
# restore token, and what each Start answered.
"$DBUS/bin/dbus-monitor" --session \
  "interface='org.freedesktop.portal.ScreenCast'" \
  "interface='org.freedesktop.impl.portal.ScreenCast'" \
  "interface='org.freedesktop.portal.Request'" >"$WORK/portal-bus.log" 2>&1 &
STARTED+=($!)
"$WIREPLUMBER/bin/wireplumber" >"$WORK/wireplumber.log" 2>&1 &
STARTED+=($!)

# --- The apps: an Electron app with a view over its page ---
# Laid out as an Electron install: its program beside `resources/app`. The
# program never runs; the desk runs the app on its engine.
APP="$WORK/viewed"
mkdir -p "$APP/resources/app"
printf '#!/bin/sh\nexit 1\n' >"$APP/viewed"
chmod +x "$APP/viewed"
cat >"$APP/resources/app/package.json" <<'EOF'
{"name":"viewed","productName":"Viewed","version":"1.0.0","main":"main.js"}
EOF
cat >"$APP/resources/app/main.js" <<'EOF'
const { app, BrowserWindow, WebContentsView } = require("electron");
app.whenReady().then(() => {
  const window = new BrowserWindow({ width: 640, height: 480 });
  window.loadFile("index.html");
  const view = new WebContentsView();
  window.contentView.addChildView(view);
  const fill = () => {
    const { width, height } = window.getContentBounds();
    view.setBounds({ x: 0, y: 0, width, height });
  };
  fill();
  window.on("resize", fill);
  view.webContents.loadURL(
    "data:text/html,<style>html,body{margin:0;height:100%25;background:%23cc6633}</style>",
  );
});
EOF
cat >"$APP/resources/app/index.html" <<'EOF'
<!doctype html><title>Viewed</title>
<style>html, body { margin: 0; height: 100%; background: #3366cc; }</style>
EOF
cat >"$XDG_DATA_HOME/applications/viewed.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Viewed
Exec=$APP/viewed %U
EOF
echo '{"electron":{"apps":["viewed.desktop"]}}' >"$XDG_CONFIG_HOME/domicile/domicile.json"

# The sharer, served on loopback: a secure context without a certificate.
mkdir -p "$WORK/site"
cat >"$WORK/site/share.html" <<'EOF'
<!doctype html><title>sharing</title>
<video autoplay muted></video><canvas width="1" height="1"></canvas>
<script>
navigator.mediaDevices.getDisplayMedia({ video: true }).then(
  (stream) => {
    const video = document.querySelector("video");
    const context = document.querySelector("canvas").getContext("2d", { willReadFrequently: true });
    video.srcObject = stream;
    setInterval(() => {
      const { videoWidth: width, videoHeight: height } = video;
      if (width === 0) {
        return;
      }
      context.drawImage(video, width / 2, height / 2, 1, 1, 0, 0, 1, 1);
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
      document.title = `shared ${r} ${g} ${b} ${width}x${height}`;
    }, 250);
  },
  (error) => {
    document.title = `refused ${error.name}: ${error.message}`;
  },
);
</script>
EOF
PORT=8737
"$PYTHON" -m http.server --bind 127.0.0.1 --directory "$WORK/site" "$PORT" \
  >"$WORK/sharer-server.log" 2>&1 &
STARTED+=($!)

# --- The desk ---
echo "== starting the desk =="
# The engine's capture says what it decided, and webrtc's PipeWire capturer
# what the portal and PipeWire answered.
OZONE=headless \
DOMICILE_ENGINE_ARGS="--no-sandbox --disable-component-update --enable-logging=stderr --vmodule=*web_view_guest*=1,*screen_c*=1,*portal_picker*=1,*/desktop_capture/*=2,*desktop_capture*=1,*media_stream*=1" \
RUST_LOG="info,domicile_compositor=debug,domicile_portal=debug" \
  "$DESK/bin/manganese" >"$LOG" 2>&1 &
DESK_PID=$!
STARTED+=("$DESK_PID")
for _ in $(seq 1 360); do
  grep -aq "chrome agreed the protocol" "$LOG" && break
  kill -0 "$DESK_PID" 2>/dev/null || early "FAIL: the desk exited as it started"
  sleep 0.5
done
grep -aq "chrome agreed the protocol" "$LOG" || fail "FAIL: the desk never came up"
# `domicile <verb>` finds the desk by this, as an app inside it would.
SOCK="$(ls "$XDG_RUNTIME_DIR"/domicile-ipc.*.sock 2>/dev/null | head -1)"
[ -n "$SOCK" ] || fail "FAIL: the desk made no control socket in $XDG_RUNTIME_DIR"
export DOMICILE_SOCK="$SOCK"
# The engine makes it once the shell's page is up, or after 60 s without one
# (`kShellPatience`), which can be after the log line above.
for _ in $(seq 1 180); do
  ELECTRON_SOCK="$(ls "$XDG_RUNTIME_DIR"/domicile-*/electron.sock 2>/dev/null | head -1)"
  [ -n "$ELECTRON_SOCK" ] && break
  kill -0 "$DESK_PID" 2>/dev/null || fail "FAIL: the desk exited before it made its Electron socket"
  sleep 0.5
done
[ -n "$ELECTRON_SOCK" ] || fail "FAIL: the desk made no Electron socket in $XDG_RUNTIME_DIR"
export DOMICILE_ELECTRON_SOCK="$ELECTRON_SOCK"
passed "the desk is up"

# The portal frontend, once the desk serves its backend: Domicile's portal
# file and the config that routes every interface to it.
cp "$DOMICILE/share/xdg-desktop-portal/domicile-portals.conf" "$XDG_CONFIG_HOME/xdg-desktop-portal/"
XDG_DESKTOP_PORTAL_DIR="$DOMICILE/share/xdg-desktop-portal/portals" \
  "$PORTAL/libexec/xdg-desktop-portal" --replace --verbose >"$WORK/portal.log" 2>&1 &
STARTED+=($!)
# Up once it owns its name: the Electron host reads the settings portal as it
# starts, and fails if the name has no owner yet.
portal_up() {
  "$DBUS/bin/dbus-send" --session --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus \
    org.freedesktop.DBus.NameHasOwner string:org.freedesktop.portal.Desktop 2>/dev/null |
    grep -q "boolean true"
}
for _ in $(seq 1 120); do
  portal_up && break
  sleep 0.5
done
portal_up || fail "FAIL: the portal frontend never took its name on the bus"

D="$DOMICILE/bin/domicile"
titles() { "$D" list-windows --json 2>/dev/null | "$JQ" -r '.[].title'; }
titled() { titles | grep -m1 "^$1"; }
wait_for_title() { # prefix seconds
  for _ in $(seq 1 $(($2 * 2))); do
    titled "$1" >/dev/null && return 0
    sleep 0.5
  done
  return 1
}

"$D" open --electron viewed.desktop >"$WORK/viewed.log" 2>&1 &
STARTED+=($!)
wait_for_title Viewed 120 || fail "FAIL: the Electron app's window never opened" \
  "  It said: $(tail -5 "$WORK/viewed.log")" "  Windows: $(titles | tr '\n' '|')"
passed "the Electron app's window is up"

"$D" open "http://127.0.0.1:$PORT/share.html" >"$WORK/sharer.log" 2>&1 \
  || fail "FAIL: the sharer's page would not open: $(cat "$WORK/sharer.log")"

# The middle of the shell's element of role `$1` whose name holds `$2`, in the
# shell page's CSS pixels, or nothing.
spot() { # role name
  local node
  node="$("$D" call-devtools --window shell Accessibility.getFullAXTree '{}' 2>/dev/null |
    "$JQ" --arg role "$1" --arg name "$2" 'first(.nodes[] | select(.ignored != true) |
      select(.role.value == $role and ((.name.value // "") | contains($name))) |
      .backendDOMNodeId) // empty')"
  [ -n "$node" ] || return 1
  "$D" call-devtools --window shell DOM.getContentQuads "{\"backendNodeId\":$node}" |
    "$JQ" -r '.quads[0] | "\((.[0] + .[4]) / 2) \((.[1] + .[5]) / 2)"'
}
click() { # x y
  "$D" call-devtools --window shell Input.dispatchMouseEvent \
    "{\"type\":\"mouseMoved\",\"x\":$1,\"y\":$2}" >/dev/null &&
  "$D" call-devtools --window shell Input.dispatchMouseEvent \
    "{\"type\":\"mousePressed\",\"x\":$1,\"y\":$2,\"button\":\"left\",\"buttons\":1,\"clickCount\":1}" >/dev/null &&
  "$D" call-devtools --window shell Input.dispatchMouseEvent \
    "{\"type\":\"mouseReleased\",\"x\":$1,\"y\":$2,\"button\":\"left\",\"buttons\":0,\"clickCount\":1}" >/dev/null
}

AT=""
for _ in $(seq 1 120); do
  refused="$(titled refused)" && fail "FAIL: the sharer's getDisplayMedia() was $refused"
  AT="$(spot radio Viewed)" && [ -n "$AT" ] && break
  sleep 0.5
done
[ -n "$AT" ] || fail "FAIL: the share picker never offered the Electron app's window" \
  "  The shell's radios: $("$D" call-devtools --window shell Accessibility.getFullAXTree '{}' 2>/dev/null |
    "$JQ" -c '[.nodes[] | select(.role.value == "radio") | .name.value]')"
# shellcheck disable=SC2086 # "x y"
click $AT || fail "FAIL: the click on the window's choice did not go through"
SHARE=""
for _ in $(seq 1 20); do
  SHARE="$(spot button Share)" && [ -n "$SHARE" ] && break
  sleep 0.5
done
[ -n "$SHARE" ] || fail "FAIL: the picker has no Share button"
# shellcheck disable=SC2086 # "x y"
click $SHARE || fail "FAIL: the click on Share did not go through"
passed "picked the Electron app's window in the share picker"

wait_for_title "shared \|refused" 60 ||
  fail "FAIL: the sharer never got a frame. Windows: $(titles | tr '\n' '|')" \
    "  The shell's buttons and radios now (a picker up again?): $("$D" call-devtools --window shell \
      Accessibility.getFullAXTree '{}' 2>/dev/null |
      "$JQ" -c '[.nodes[] | select(.ignored != true) |
        select(.role.value == "radio" or .role.value == "button") | .name.value]')"
refused="$(titled refused)" && fail "FAIL: the sharer's getDisplayMedia() was $refused"
# A few frames in, so the first one's size and color have settled.
sleep 3
read -r _ r g b size <<<"$(titled shared)"
# The view's orange, through the capture's YUV round trip: red high, blue low.
# The page's blue alone is the reverse.
if [ "$r" -gt 150 ] && [ "$b" -lt 120 ]; then
  passed "the share shows the window's view: rgb($r, $g, $b) at its middle, $size"
else
  fail "FAIL: the share's middle is rgb($r, $g, $b) ($size), not the view's orange (#cc6633)." \
    "  #3366cc is the window's page alone, as a tab capture of it shows."
fi
every_check_ran 4
