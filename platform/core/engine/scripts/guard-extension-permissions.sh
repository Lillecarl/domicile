#!/usr/bin/env bash
# Guard: permissions.request asks the user through the shell, for each
# permission by name, and nothing but the shell's yes gives one.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-extension-permissions.sh /build/chromium/src
#
# Runs headless; nothing here is measured in pixels.
#
# WHY THIS EXISTS. A desk's windows have no native window, so Chrome refused
# every request with "Could not find an active window." Chrome also gives some
# permissions unasked; on a desk each one is asked for (patch 0442).
#
# The fixture's worker makes one request per click of its button, and the shell
# answers each its own way. The compositor stand-in names the fixture as
# `unpacked`, and locks the desk when the shell asks.
#
# Assertions, in order:
#
#   the worker ran, and answered every request
#   a request with no click, and one with no tab to ask on, are refused in
#   Chrome's words
#   the shell was asked, by the extension's name and each permission's (the
#   claim), also for a permission Chrome has no warning for, and for one given
#   before and removed
#   nothing was given when the shell dismissed the prompt, left it unclaimed,
#   or removed the tab it was on; when the desk was locked before the request
#   or before the yes; or to a second request made over the first (the claim)
#   the shell's yes gave what was asked for (the claim)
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
  annotate "guard-extension-permissions: no path to chromium/src was given"
  exit 1
fi

EXTENSION="$SCRIPTS/guard-extension-permissions-extension"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-extension-permissions-broker}"
CONTROL="${CONTROL:-/tmp/domicile-extension-permissions-control}"
COMMAND="${COMMAND:-/tmp/domicile-extension-permissions-command}"
PROFILE="${PROFILE:-/tmp/domicile-extension-permissions-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-extension-permissions-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-extension-permissions-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-extension-permissions-http.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"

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
  annotate "guard-extension-permissions: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-extension-permissions: no python3, and the page it opens is served by one"
  exit 77
}

fresh_broker
rm -f "$CONTROL" "$COMMAND"
rm -rf "$PROFILE"
mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. Serve the page.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-webview-content-script-server.py" \
  --still --port 0 --color 1C2E3A >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-extension-permissions: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-extension-permissions: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 2. The compositor's end, naming the fixture.
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --unpacked "$EXTENSION" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-extension-permissions: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 3. The engine.
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-extension-permissions.js" \
  --domicile-control-socket="$CONTROL" \
  --domicile-command-socket="$COMMAND" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# 4. The page's browser window, as `domicile open` opens one, once the request
#    with no tab was answered. The rest is the shell's and the fixture's.
TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" '"GUARD no-tab ' "$ENGINE_LOG"
python3 - "$COMMAND" "http://127.0.0.1:$PORT/page" <<'PY' >&2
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
wait_for_line "$TRIES" '"GUARD gone ' "$ENGINE_LOG" ||
  echo "the worker never made every request" >&2

saw() { # $1 fixed string
  grep -qF -- "$1" "$ENGINE_LOG" 2>/dev/null && echo 1 || echo 0
}
PAGES="http://127.0.0.1/*"
asked() { # $1 the request's name; for all three, once
  local prompts
  prompts="$(grep -F "\"GUARD prompt $1 kind=extension-permissions subject=Domicile permissions guard details=" "$ENGINE_LOG")"
  [ "$(grep -c . <<<"$prompts")" = 1 ] &&
    grep -qF 'Use the "alarms" feature' <<<"$(unescaped "$prompts")" &&
    grep -qF "Manage your downloads" <<<"$prompts" &&
    grep -qF "$PAGES" <<<"$prompts" && echo 1 || echo 0
}
unescaped() { # a console line, in which the engine escapes a quote
  printf '%s' "${1//\\\"/\"}"
}
asked_quiet() { # for alarms alone
  unescaped "$(cat "$ENGINE_LOG")" |
    grep -qF 'GUARD prompt quiet kind=extension-permissions subject=Domicile permissions guard details=Use the "alarms" feature"' &&
    echo 1 || echo 0
}
refused_to() { # $1 the request's name: a no, and nothing held
  saw "\"GUARD $1 false has=nothing\""
}

RAN=$(saw '"GUARD listening"')$(saw '"GUARD no-gesture ')
DONE=$(saw '"GUARD gone ')
RULES="$(saw '"GUARD no-gesture refused: This function must be called during a user gesture')\
$(saw '"GUARD no-tab refused: Could not find an active window. has=nothing"')"
ASKED="$(asked dismissed)$(asked_quiet)$(asked twice)$(asked accepted)$(asked again)"
NOTHING="$(refused_to dismissed)$(refused_to unclaimed)$(refused_to quiet)\
$(refused_to "twice false")$(refused_to again)$(refused_to locked)\
$(refused_to locked-meanwhile)$(refused_to gone)"
GIVEN="$(saw "\"GUARD accepted true has=alarms,downloads,$PAGES\"")\
$(saw '"GUARD accepted removed has=nothing"')"

MEASURED="$RAN $DONE $RULES $ASKED $NOTHING $GIVEN"
echo
echo "measured: $MEASURED"
echo "what the shell and the worker said:"
grep -F '"GUARD ' "$ENGINE_LOG" | tail -40 || true

# WHICH END TO BLAME. `platform/core/engine/tests/test-extension-permissions-guard.sh`
# runs this block directly. MEASURED is "<shell, worker ran> <done> <no gesture,
# no tab refused> <asked: all, quiet, twice, accepted, again> <nothing given:
# dismissed, unclaimed, quiet, twice, again, locked, locked meanwhile, gone>
# <given, removed>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"11 1 11 11111 11111111 11")
  PASSED="permissions.request asked the shell for each permission by name, \
gave them for its yes, and gave nothing for anything else"
  ;;
"0"* | "10 "*)
  FAILURE="the shell or the fixture's worker never ran. The compositor \
stand-in's log says whether it named the fixture; the engine log, whether its \
manifest was refused"
  ;;
"11 1 11 00000 00000000 00")
  FAILURE="the shell was never asked: permissions.request must call Domicile's \
AskOverride (patch 0442), not look for a native window"
  ;;
"11 0 "*)
  FAILURE="the worker never made every request: the page never opened, or a \
request was never answered -- the GUARD lines above say which"
  ;;
"11 1 11 11111 11111111 "*)
  FAILURE="the shell's yes did not give what was asked for: \
PermissionsRequestFunction::OnAskAnswered"
  ;;
"11 1 11 11111 "*)
  FAILURE="A PERMISSION WAS GIVEN WITHOUT A YES, or a no was not answered as \
one: AskForPermissions in domicile_prompts.cc -- the GUARD lines above say which"
  ;;
"11 1 11 "*)
  FAILURE="a permission was not asked for by name, or was given unasked: \
AskOverride must run ahead of each way Chrome gives one -- the GUARD lines \
above say which"
  ;;
"11 1 "*)
  FAILURE="a request with no click, or with no tab to ask on, was not refused \
in Chrome's words"
  ;;
*)
  FAILURE="there is no measurement here of any kind ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-extension-permissions: $FAILURE" "$ENGINE_LOG"
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
exit 1
