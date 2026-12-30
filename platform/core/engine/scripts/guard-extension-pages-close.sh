#!/usr/bin/env bash
# An extension's pages close when it is switched off, in ordinary and private
# windows, and stay when it crashed, as in Chrome.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-extension-pages-close.sh /build/chromium/src
#
# Why: Chrome closes an unloaded extension's tabs from each browser window's tab
# strip, which holds no desk tab. A page left open fails every chrome.* call. So
# each profile's desk closes them itself
# (DomicileWindowController::OnExtensionUnloaded).
#
# Headless, with guard-extension-installer.sh's stand-in for the compositor
# naming the fixture as `unpacked`. The engine reloads the private profile's
# copy as it installs it, so one start of the engine installs it and the next
# reads. The guard opens the fixture's page in the default and the private
# profile, and an empty page. Through the command socket it switches the fixture
# off in one profile and then the other. Then it switches the default profile's
# back on, opens its page again and kills its process. Where a page has to stay,
# it opens one more window: the list has that one after any page closed first.
#
# THE READINGS.
#
#   installed  the private profile's copy of the fixture was installed
#   shown      at the next start, the fixture's page loaded in both profiles
#   closed     switched off in the default profile, its page there closed
#   apart      and the private profile's stayed, until
#   private    it was switched off there too, and its page closed
#   others     the empty page never closed
#   crashed    the fixture ran again with its page open, and its process's death
#              stopped it
#   kept       and the page stayed. `closed` is its control: the same list
#              shows a page that closes
#
# Its control is in the same run, so it runs once (run-checks.sh ONCE).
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
  annotate "guard-extension-pages-close: no path to chromium/src was given"
  exit 1
fi

EXTENSION="$SCRIPTS/guard-extension-pages-close-extension"
# The id Chrome gives an unpacked extension: the first 16 bytes of its
# directory's SHA-256, spelled a-p.
ID="$(cd "$EXTENSION" && printf '%s' "$(pwd -P)" | sha256sum | cut -c1-32 |
  tr '0-9a-f' 'a-p')"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-extension-pages-close-broker}"
CONTROL="${CONTROL:-/tmp/domicile-extension-pages-close-control}"
COMMAND="${COMMAND:-/tmp/domicile-extension-pages-close-command}"
PROFILE="${PROFILE:-/tmp/domicile-extension-pages-close-profile}"
LOGS="${LOGS:-/tmp/domicile-extension-pages-close}"
FOR_SECONDS="${FOR_SECONDS:-60}"
# How long an event may take to follow what causes it.
EVENT_SECONDS="${EVENT_SECONDS:-10}"
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
    wait "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$COMMAND"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-extension-pages-close: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-extension-pages-close: no python3, and the compositor's end of the socket is served by one"
  exit 77
}

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF -- "$2" "$3" 2>/dev/null && return 0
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

TRIES=$((FOR_SECONDS * 4))
rm -rf "$PROFILE" "$LOGS"
mkdir -p "$PROFILE" "$LOGS"

# The desk's profiles, with no extensions named, so the guard switches them.
PROFILES="{\"profiles\": [\
{\"id\": \"default\", \"name\": \"Default\", \"color\": \"#0d9488\", \
\"private\": false, \"extensions\": null}, \
{\"id\": \"private\", \"name\": \"Private\", \"color\": \"#a78bfa\", \
\"private\": true, \"extensions\": null}], \
\"default_profile\": \"default\", \"default_private_profile\": \"private\", \
\"sites\": {}}"

# Starts the compositor stand-in and the engine on $PROFILE, and waits for the
# default profile's copy of the fixture. $1 names the start's logs.
start() {
  SOCKET_LOG="$LOGS/$1-socket.log"
  ENGINE_LOG="$LOGS/$1-engine.log"
  fresh_broker
  rm -f "$CONTROL" "$COMMAND" "$SOCKET_LOG" "$ENGINE_LOG"
  python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
    --socket "$CONTROL" --unpacked "$EXTENSION" --browser-profiles "$PROFILES" \
    >"$SOCKET_LOG" 2>&1 &
  STAND_IN=$!
  STARTED+=("$STAND_IN")
  wait_for_line 240 "listening on" "$SOCKET_LOG" || {
    annotate_from "guard-extension-pages-close: the compositor stand-in never listened on $CONTROL ($1 start)" "$SOCKET_LOG"
    exit 1
  }
  "$CHROMIUM/$OUT/chrome" \
    --ozone-platform=headless \
    --disable-gpu \
    --app="domicile://shell/" \
    --domicile-shell-root="$SCRIPTS" \
    --domicile-shell-module="guard-extension-pages-close.js" \
    --domicile-control-socket="$CONTROL" \
    --domicile-command-socket="$COMMAND" \
    --no-sandbox --password-store=basic --no-first-run --disable-component-update \
    --user-data-dir="$PROFILE" \
    --window-size="$WIDTH,$HEIGHT" \
    --enable-logging=stderr --log-level=0 \
    --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
  ENGINE=$!
  STARTED+=("$ENGINE")
  wait_for_line "$TRIES" '"GUARD running"' "$ENGINE_LOG"
}

# Stops the engine as a person quitting it does, so it writes its profiles.
stop() {
  kill -TERM "$ENGINE" 2>/dev/null
  wait "$ENGINE" 2>/dev/null
  kill "$STAND_IN" 2>/dev/null
  wait "$STAND_IN" 2>/dev/null
}

# Kills each process the engine runs extensions in: renderers, which are the
# zygote's children.
kill_extensions() {
  local dir pid at
  for dir in /proc/[0-9]*; do
    pid="${dir#/proc/}"
    tr '\0' ' ' <"$dir/cmdline" 2>/dev/null | grep -qF -- "--extension-process" ||
      continue
    at="$pid"
    while [ -n "$at" ] && [ "$at" -gt 1 ] && [ "$at" != "$ENGINE" ]; do
      at="$(awk '/^PPid:/ { print $2 }' "/proc/$at/status" 2>/dev/null)"
    done
    [ "$at" = "$ENGINE" ] && kill -KILL "$pid"
  done
}

# Switches the fixture on or off ($2, true or false) in browser profile $1.
switch() {
  ANSWERS="$ANSWERS $(asked "{\"type\":\"set_extension_enabled\",\"version\":1,\
\"id\":\"$ID\",\"enabled\":$2,\"profile\":\"$1\"}")"
}

# Opens address $2 in browser profile $1, and sets OPENED to its window's id.
open_in() {
  local answer
  answer="$(asked "{\"type\":\"open_url\",\"version\":1,\"profile\":\"$1\",\"url\":\"$2\"}")"
  ANSWERS="$ANSWERS $answer"
  OPENED="$(sed -n 's/.*"window":"\([0-9]*\)".*/\1/p' <<<"$answer")"
}

# The readings are anchored on the quote Chromium puts after a console message
# -- see guard-windows-state.sh for why.
saw() { # $1 fixed string
  grep -qF -- "$1" "$ENGINE_LOG" 2>/dev/null && echo 1 || echo 0
}
both() { # $1 $2 readings
  [ "$1" = 1 ] && [ "$2" = 1 ] && echo 1 || echo 0
}
# Whether window $1 is still open.
stays() {
  [ "$(saw "\"GUARD gone window=$1\"")" = 0 ] && echo 1 || echo 0
}
# Whether window $1 closes, waiting for it.
closes() {
  wait_for_line "$((EVENT_SECONDS * 4))" "\"GUARD gone window=$1\"" \
    "$ENGINE_LOG" && echo 1 || echo 0
}
# Whether the shell says $1 of window $2, waiting for it.
says() {
  wait_for_line "$TRIES" "\"GUARD $1 window=$2\"" "$ENGINE_LOG" &&
    echo 1 || echo 0
}
# Whether the shell says the fixture $1, `running` or `stopped`, a second time.
again() {
  for _ in $(seq 1 "$TRIES"); do
    [ "$(grep -cF "\"GUARD $1\"" "$ENGINE_LOG")" -ge 2 ] && echo 1 && return
    sleep 0.25
  done
  echo 0
}
ANSWERS=""
ITS_PAGE="chrome-extension://$ID/page.html"

# 1. The install. A private profile loads, with its copy, for its first page.
start first
switch private true
open_in private about:blank
wait_for_line "$TRIES" '"GUARD allowed"' "$ENGINE_LOG"
INSTALLED=$(saw '"GUARD allowed"')
stop

# 2. The pages, then the fixture off in each profile.
start second
open_in default about:blank
EMPTY="$OPENED"
open_in default "$ITS_PAGE"
ORDINARY="$OPENED"
open_in private "$ITS_PAGE"
PRIVATE="$OPENED"
SHOWN=$(both "$(says ready "$ORDINARY")" "$(says ready "$PRIVATE")")
switch default false
CLOSED=$(closes "$ORDINARY")
# A window opened after it is listed after anything it closed.
open_in default about:blank
APART=$(both "$(says drawn "$OPENED")" "$(stays "$PRIVATE")")
switch private false
CLOSED_IN_PRIVATE=$(closes "$PRIVATE")

# 3. The crash, then a window opened after it.
switch default true
RAN_AGAIN=$(again running)
open_in default "$ITS_PAGE"
CRASHED_PAGE="$OPENED"
RAN_AGAIN=$(both "$RAN_AGAIN" "$(says ready "$CRASHED_PAGE")")
kill_extensions
CRASHED=$(both "$RAN_AGAIN" "$(again stopped)")
open_in default about:blank
KEPT=$(both "$(says drawn "$OPENED")" "$(stays "$CRASHED_PAGE")")
OTHERS=$(stays "$EMPTY")

MEASURED="$INSTALLED $SHOWN $CLOSED $APART $CLOSED_IN_PRIVATE $OTHERS $CRASHED $KEPT"
echo
echo "measured: $MEASURED"
echo "  (installed shown closed apart private others crashed kept)"
echo "windows: empty=$EMPTY ordinary=$ORDINARY private=$PRIVATE crashed=$CRASHED_PAGE after=$OPENED"
echo "what the shell said:"
grep -F '"GUARD ' "$ENGINE_LOG" | sed -E 's/.*"(GUARD [^"]*)".*/  \1/' || true

# WHICH END TO BLAME. `platform/core/engine/tests/test-extension-pages-close-guard.sh`
# runs this block directly. MEASURED is "<installed> <shown> <closed> <apart>
# <private> <others> <crashed> <kept>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 1 1 1 1")
  PASSED="an extension switched off in a browser profile took its pages there \
with it, private ones too, and no other page, and one that crashed kept its own"
  ;;
"0 "*)
  FAILURE="the private profile's copy of the fixture never ran in the first \
start: the control channel, the installer, or set_extension_enabled"
  ;;
"1 0 "*)
  FAILURE="the fixture's page did not load in both profiles, so there was \
nothing to close: open_url, or the private profile's copy did not load again"
  ;;
"1 1 0 "*)
  FAILURE="THE EXTENSION'S PAGE OUTLIVED IT: switched off in the default \
profile, its page stayed open, where every chrome.* call fails \
(DomicileWindowController::OnExtensionUnloaded)"
  ;;
"1 1 1 0 "*)
  FAILURE="the private profile's page closed as the default profile's copy was \
switched off: OnExtensionUnloaded closed pages of another profile's copy"
  ;;
"1 1 1 1 0 "*)
  FAILURE="THE EXTENSION'S PRIVATE PAGE OUTLIVED IT: OnExtensionUnloaded did \
not look on the private profile's desk"
  ;;
"1 1 1 1 1 0 "*)
  FAILURE="a page that is not the extension's closed with it: \
OnExtensionUnloaded's check of the page's origin"
  ;;
"1 1 1 1 1 1 0 "*)
  FAILURE="the crash was never tried: the fixture did not run again with its \
page open, or killing its process did not stop it"
  ;;
"1 1 1 1 1 1 1 0")
  FAILURE="a crashed extension's page closed, or no window opened after the \
crash: OnExtensionUnloaded keeps the pages of one unloaded for TERMINATE"
  ;;
*)
  FAILURE="there is no measurement here of any kind ($MEASURED): the run did \
not get as far as reading"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-extension-pages-close: $FAILURE" "$ENGINE_LOG"
echo "guard-extension-pages-close: $FAILURE" >&2
echo "the engine answered:$ANSWERS" >&2
echo "the compositor stand-in said:" >&2
tail -20 "$SOCKET_LOG" >&2
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
exit 1
