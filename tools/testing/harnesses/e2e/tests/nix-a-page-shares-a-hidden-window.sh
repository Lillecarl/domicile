#!/usr/bin/env bash
# Checks a browser page can share a native window that is hidden, picked in
# manganese's share picker, as Meet sharing a background tab must, and that the
# share goes on once the window is shown. The share carries the window's sound,
# and adds no microphone to those the page can list.
#
#   tools/testing/harnesses/e2e/tests/nix-a-page-shares-a-hidden-window.sh
#
# Runs the real desk: this checkout's `.#manganese`, on the pinned engine, on
# ozone headless, with its own session bus, PipeWire, WirePlumber and
# xdg-desktop-portal, which routes ScreenCast to the desk.
#
# - The window: the test client, hidden behind a second one, which manganese
#   opens as a tab over it.
# - The sharer: a browser window's page that calls `getDisplayMedia()` and
#   writes how many frames it got, and their size, into its title, then its
#   sound tracks and the microphones it can list. The desk here has none, so any
#   it lists is the cast's sound: a call may switch to a microphone that
#   arrives, which mutes the person sharing.
# - Then the window is shown, and the share must go on. Hidden again, it is
#   shared twice more while each share before is live, as lyra's engine
#   crashed doing.
# - The Shared tag on the window's edge: its Stop ends the share, and the page
#   hears its track end. So it does for a browser window the page shares, which
#   the engine captures itself, with no cast.
# - The pick: the radio for the window and Share, in the shell's picker,
#   clicked through `domicile call-devtools --window shell`.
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
# From Nix, as the VM tests take it: nix-build.yml, which runs this, has no
# cargo.
nix_build TEST_CLIENT "$ROOT#test-client"
TEST_CLIENT="$TEST_CLIENT/bin/test-client"

# In /tmp: the engine puts a socket beside its profile, and a deep path passes
# the 107-byte socket path limit.
WORK="$(mktemp -d /tmp/domicile-share-hidden.XXXXXX)"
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
    grep -aiE 'restore|persist|token|transient|screencast|screen cast|failed to close' "$WORK/portal.log" |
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

# --- The session: a bus, PipeWire, its session manager and its PulseAudio
# server, which the engine records through ---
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

"$PIPEWIRE/bin/pipewire-pulse" >"$WORK/pipewire-pulse.log" 2>&1 &
STARTED+=($!)
for _ in $(seq 1 100); do
  [ -S "$XDG_RUNTIME_DIR/pulse/native" ] && break
  sleep 0.1
done
[ -S "$XDG_RUNTIME_DIR/pulse/native" ] || early "FAIL: the PulseAudio server made no socket"

# The sharer, served on loopback: a secure context without a certificate.
mkdir -p "$WORK/site"
cat >"$WORK/site/share.html" <<'EOF'
<!doctype html><title>sharing</title>
<button style="position: fixed; inset: 200px 0 0 0">Share again</button>
<script>
// Each share's number, frames and size go in the title. A new share replaces
// the one before once its first frame arrives, as Meet's "present something
// else" does. Frames are read off the track, not a <video>: showing the shared
// window puts this page behind it in the tab group, and a page in the
// background draws no video.
let shares = 0;
let before;
const share = () =>
  navigator.mediaDevices.getDisplayMedia({ audio: true, video: true }).then(
    async (stream) => {
      shares += 1;
      const number = shares;
      const [track] = stream.getVideoTracks();
      const frames = new MediaStreamTrackProcessor({ track }).readable.getReader();
      const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(
        ({ kind }) => kind === "audioinput",
      );
      const heard = `${stream.getAudioTracks().length} sound, ${inputs.length} microphones`;
      let counted = 0;
      for (;;) {
        const { value, done } = await frames.read();
        if (done) {
          if (before === track) {
            document.title = "ended by the desk";
          }
          return;
        }
        if (counted === 0) {
          before?.stop();
          before = track;
        }
        counted += 1;
        document.title = `shared ${number} ${counted} ${value.displayWidth}x${value.displayHeight} ${heard}`;
        value.close();
      }
    },
    (error) => {
      document.title = `refused ${error.name}: ${error.message}`;
    },
  );
share();
document.querySelector("button").addEventListener("click", share);
</script>
EOF
echo '<!doctype html><title>Notes</title>' >"$WORK/site/notes.html"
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
# Up once the page has agreed the protocol and the compositor has published
# its session. The page's connection is answered off the compositor's main
# thread, so on a loaded runner it agrees before the compositor publishes.
session() { ls "$XDG_RUNTIME_DIR"/domicile-*/session.json 2>/dev/null | head -1; }
for _ in $(seq 1 360); do
  grep -aq "chrome agreed the protocol" "$LOG" && [ -n "$(session)" ] && break
  kill -0 "$DESK_PID" 2>/dev/null || early "FAIL: the desk exited as it started"
  sleep 0.5
done
grep -aq "chrome agreed the protocol" "$LOG" || fail "FAIL: the desk never came up"
SESSION="$(session)"
[ -n "$SESSION" ] || fail "FAIL: the desk published no session in $XDG_RUNTIME_DIR"
# `domicile <verb>` finds the desk by this, as an app inside it would.
SOCK="$(ls "$XDG_RUNTIME_DIR"/domicile-ipc.*.sock 2>/dev/null | head -1)"
[ -n "$SOCK" ] || fail "FAIL: the desk made no control socket in $XDG_RUNTIME_DIR"
export DOMICILE_SOCK="$SOCK"
passed "the desk is up"

# The portal frontend, once the desk serves its backend: Domicile's portal
# file and the config that routes every interface to it.
cp "$DOMICILE/share/xdg-desktop-portal/domicile-portals.conf" "$XDG_CONFIG_HOME/xdg-desktop-portal/"
XDG_DESKTOP_PORTAL_DIR="$DOMICILE/share/xdg-desktop-portal/portals" \
  "$PORTAL/libexec/xdg-desktop-portal" --replace --verbose >"$WORK/portal.log" 2>&1 &
STARTED+=($!)
# Up once it owns its name: a page that asks sooner is refused, NotReadableError.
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
focused() { "$D" list-windows --json 2>/dev/null | "$JQ" -r 'first(.[] | select(.focused) | .title) // empty'; }
# Waits for the shell to focus the window titled `$1`: it has placed it. A
# window the compositor lists may not be placed yet, and a loaded runner's
# shell can place windows opened back to back in either order.
wait_for_focus() { # title seconds
  for _ in $(seq 1 $(($2 * 2))); do
    [ "$(focused)" = "$1" ] && return 0
    sleep 0.5
  done
  return 1
}
# Waits for the compositor to hold the frames of app `$1` because the page
# hides it: the last word on it is "hidden", not "shown". The page draws a tab
# under the window that arrives over it until that one is in, which takes a
# loaded runner's shell a while.
wait_until_hidden() { # app id seconds
  for _ in $(seq 1 $(($2 * 2))); do
    grep -aE "(hidden: frames held|shown: frames released) app_id=$1\b" "$LOG" | tail -1 |
      grep -aq "hidden: frames held" && return 0
    sleep 0.5
  done
  return 1
}

WAYLAND_DISPLAY="$("$JQ" -r .wayland_display "$SESSION")" \
  "$TEST_CLIENT" --title Hidden >"$WORK/hidden.log" 2>&1 &
STARTED+=($!)
wait_for_title Hidden 60 || fail "FAIL: the test client's window never opened" \
  "  It said: $(tail -5 "$WORK/hidden.log")" "  Windows: $(titles | tr '\n' '|')"
wait_for_focus Hidden 60 || fail "FAIL: the shell never focused the test client's window" \
  "  Focused: $(focused)"
# The compositor's id for it: the desk's first toplevel.
HIDDEN_APP="$(grep -aom1 "Windows::app_created app_id=[^ ]*" "$LOG" | cut -d= -f2)"
[ -n "$HIDDEN_APP" ] || fail "FAIL: the compositor never logged the window's app id"
WAYLAND_DISPLAY="$("$JQ" -r .wayland_display "$SESSION")" \
  "$TEST_CLIENT" --title Front >"$WORK/front.log" 2>&1 &
STARTED+=($!)
wait_for_title Front 60 || fail "FAIL: the second test client's window never opened" \
  "  It said: $(tail -5 "$WORK/front.log")" "  Windows: $(titles | tr '\n' '|')"
wait_for_focus Front 60 || fail "FAIL: the shell never focused the second window" \
  "  Focused: $(focused)"
wait_until_hidden "$HIDDEN_APP" 30 ||
  fail "FAIL: the page still draws the window behind the other's tab"
passed "a window is up, hidden behind another's tab"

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

# Picks the window titled `$1` in the share picker that is up or coming.
pick() { # title
  local at="" share=""
  for _ in $(seq 1 120); do
    refused="$(titled refused)" && fail "FAIL: the sharer's getDisplayMedia() was $refused"
    at="$(spot radio "$1")" && [ -n "$at" ] && break
    sleep 0.5
  done
  [ -n "$at" ] || fail "FAIL: the share picker never offered the window titled $1" \
    "  The shell's radios: $("$D" call-devtools --window shell Accessibility.getFullAXTree '{}' 2>/dev/null |
      "$JQ" -c '[.nodes[] | select(.role.value == "radio") | .name.value]')"
  # shellcheck disable=SC2086 # "x y"
  click $at || fail "FAIL: the click on the window's choice did not go through"
  for _ in $(seq 1 20); do
    share="$(spot button Share)" && [ -n "$share" ] && break
    sleep 0.5
  done
  [ -n "$share" ] || fail "FAIL: the picker has no Share button"
  # shellcheck disable=SC2086 # "x y"
  click $share || fail "FAIL: the click on Share did not go through"
  # Gone before the next pick: a picker animating out still lists its radios,
  # and a pick that clicked those would leave the next picker unanswered.
  for _ in $(seq 1 60); do
    picker_gone "$1" && return
    sleep 0.5
  done
  fail "FAIL: the share picker stayed up after Share"
}
# Whether the shell lists no picker's choice of the window titled `$1`. Fails
# the check when the shell's tree cannot be read, rather than taking that for
# gone.
picker_gone() { # title
  local tree
  tree="$("$D" call-devtools --window shell Accessibility.getFullAXTree '{}')" ||
    fail "FAIL: the shell's accessibility tree could not be read"
  "$JQ" -e --arg title "$1" 'all(.nodes[]; .ignored == true or .role.value != "radio" or
    ((.name.value // "") | contains($title) | not))' <<<"$tree" >/dev/null
}
# The sharer's tab arrives over the front one, and the shell redraws the
# tabs: the window must be hidden when the share starts.
wait_for_title shar 60 || fail "FAIL: the sharer's page never opened. Windows: $(titles | tr '\n' '|')"
wait_until_hidden "$HIDDEN_APP" 30 ||
  fail "FAIL: the page draws the window since the sharer's tab arrived"
pick Hidden
passed "picked the hidden window in the share picker"

wait_for_title "shared \|refused" 60 ||
  fail "FAIL: the sharer never got a frame. Windows: $(titles | tr '\n' '|')" \
    "  The shell's buttons and radios now (a picker up again?): $("$D" call-devtools --window shell \
      Accessibility.getFullAXTree '{}' 2>/dev/null |
      "$JQ" -c '[.nodes[] | select(.ignored != true) |
        select(.role.value == "radio" or .role.value == "button") | .name.value]')"
refused="$(titled refused)" && fail "FAIL: the sharer's getDisplayMedia() was $refused"
case "$(titled shared)" in
  *" 1 sound, 0 microphones") passed "the share carries the window's sound, and adds no microphone" ;;
  *) fail "FAIL: want one sound track and no microphone: $(titled shared)" ;;
esac
# The live share's number and frame count, from the sharer's title.
share_number() { titled shared | cut -d' ' -f2; }
frames() { titled shared | cut -d' ' -f3; }
# Fails unless the share gets frames over the next `$1` seconds, with the desk
# and its first engine up throughout (each engine says it agreed the
# protocol), and viz letting go of every frame the window replaced.
goes_on() { # seconds what
  local before after
  before="$(frames)"
  for _ in $(seq 1 "$1"); do
    kill -0 "$DESK_PID" 2>/dev/null || fail "FAIL: the desk died sharing a $2 window"
    [ "$(grep -ac "chrome agreed the protocol" "$LOG")" -eq 1 ] ||
      fail "FAIL: the engine died sharing a $2 window"
    sleep 1
  done
  after="$(frames)"
  ! grep -aq "viz kept a copy" "$LOG" ||
    fail "FAIL: viz kept the frames of a $2 window: $(grep -ac "viz kept a copy" "$LOG") times, first at" \
      "  $(grep -am1 "viz kept a copy" "$LOG" | cut -c1-240)" \
      "  Buffers viz gave back in time whose GPU reads ran late, not counted: $(grep -ac "its GPU reads of it ended past" "$LOG")"
  [ "$after" -gt "$before" ] ||
    fail "FAIL: the share of a $2 window stopped at frame $before: $(titled shared)"
  passed "the share of a $2 window goes on: frame $before to $after, $(titled shared | cut -d' ' -f4)"
}
# The compositor lets a window it holds hidden draw while it is cast.
grep -aq "hidden but cast: frames released" "$LOG" ||
  fail "FAIL: the shared window was not hidden behind the other's tab"
# Lyra's engine died 18 s into such a share.
goes_on 20 hidden

id_of() { # title prefix
  "$D" list-windows --json | "$JQ" -r --arg title "$1" \
    'first(.[] | select(.title | startswith($title)) | .id)'
}
"$D" focus-window "$(id_of Hidden)" || fail "FAIL: the hidden window would not be shown"
goes_on 10 shown

# Hidden again, then shared anew twice, each while the share before is live.
"$D" focus-window "$(id_of Front)" || fail "FAIL: the front window would not be shown"
SHARER="$(id_of shared)"
# Shares the window titled `$2` anew, the page's share number `$1`.
share_again() { # number title
  # The page's button is below its 200 px top.
  for type in mousePressed mouseReleased; do
    "$D" call-devtools --window "$SHARER" Input.dispatchMouseEvent \
      "{\"type\":\"$type\",\"x\":10,\"y\":210,\"button\":\"left\",\"clickCount\":1}" >/dev/null ||
      fail "FAIL: the click on the sharer's Share again did not go through"
  done
  pick "$2"
  for _ in $(seq 1 60); do
    [ "$(share_number)" = "$1" ] && break
    sleep 0.5
  done
  [ "$(share_number)" = "$1" ] ||
    fail "FAIL: share $1, of the window titled $2, never showed a frame: $(titled shared)"
}
for number in 2 3; do
  share_again "$number" Hidden
done
goes_on 20 "hidden, shared again,"

# Ends the share from the tag on the shared window, which is on screen.
stop_from_its_tag() { # what
  local stop=""
  for _ in $(seq 1 40); do
    stop="$(spot button "Stop sharing")" && [ -n "$stop" ] && break
    sleep 0.5
  done
  [ -n "$stop" ] || fail "FAIL: a shared $1 window has no Shared tag with a Stop"
  # shellcheck disable=SC2086 # "x y"
  click $stop || fail "FAIL: the click on the tag's Stop did not go through"
  wait_for_title "ended by the desk" 30 ||
    fail "FAIL: the tag's Stop left the page sharing a $1 window: $(titled shared)"
  passed "the Shared tag's Stop ends the share of a $1 window"
}
"$D" focus-window "$(id_of Hidden)" || fail "FAIL: the shared window would not be shown"
stop_from_its_tag native

"$D" open "http://127.0.0.1:$PORT/notes.html" || fail "FAIL: the second page would not open"
wait_for_title Notes 60 || fail "FAIL: the second page never opened"
share_again 4 Notes
stop_from_its_tag browser
every_check_ran 9
