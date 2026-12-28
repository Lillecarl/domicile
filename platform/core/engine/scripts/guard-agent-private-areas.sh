#!/usr/bin/env bash
# Checks that `private_areas` says where private pages are drawn, so an
# agent's screenshot can black them out.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-agent-private-areas.sh /build/chromium/src
#
# The shell (guard-agent-private-areas.js) places a private <webview> at
# 100,50 and a normal one at 500,50, both 320x200, and marks boxes
# `data-domicile-private`: 200x40 at 100,300, holding an input hidden at 0,0
# with `clip-path: inset(50%)`; 50x20 at 300,400 inside an open shadow root;
# 40x20 at 600,300 with a dot ringed past its corner, which draws 46x26; text
# cut to a 50x20 box at 700,300; and two not drawn, under `opacity: 0` at 0,0
# and `visibility: hidden` at 800,400. Once both pages have drawn in a 1024x768
# window, the guard sends `private_areas` to the engine's command socket, as
# `domicile screenshot --hide-private` does, and asserts it answers exactly the
# private page and what the drawn marks draw.
# Its controls are in the same run: the normal page, drawn the same way, and
# the undrawn marks must be left out, so an answer that lists every page or
# every mark can't pass. See FindShellPrivateAreas.
#
# Headless, with no compositor or client.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-agent-private-areas: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-agent-private-areas-broker}"
COMMAND="${COMMAND:-/tmp/domicile-agent-private-areas-command}"
PROFILE="${PROFILE:-/tmp/domicile-agent-private-areas-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-agent-private-areas-engine.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"
# A real viewport: with none, headless gives the shell 0x0, both pages are
# out of view, and the engine rightly hides them a moment after they draw.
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
  annotate "guard-agent-private-areas: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-agent-private-areas: no python3, and the command is sent by one"
  exit 77
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"
rm -f "$ENGINE_LOG" "$COMMAND"

"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-agent-private-areas.js" \
  --domicile-command-socket="$COMMAND" \
  --window-size="$WIDTH,$HEIGHT" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 --vmodule='*/domicile/*=1' \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# Both pages have drawn, so the engine shows them at their size: asking
# sooner would race their first frame. No early exit when it never comes: the
# verdict below says why, with the engine's log.
for _ in $(seq 1 $((FOR_SECONDS * 4))); do
  grep -qF "GUARD private-areas private page drawn" "$ENGINE_LOG" 2>/dev/null &&
    grep -qF "GUARD private-areas normal page drawn" "$ENGINE_LOG" 2>/dev/null &&
    [ -S "$COMMAND" ] && break
  sleep 0.25
done

# The engine's `private_areas` answer, its areas sorted, as one line.
ANSWER="$(python3 - "$COMMAND" <<'PY' 2>&1
import json, socket, sys

try:
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(15)
    connection.connect(sys.argv[1])
    connection.sendall(b'{"type":"private_areas","version":1}\n')
    reply = json.loads(connection.makefile().readline())
except (OSError, ValueError) as failure:
    print("no answer: %s" % failure)
    sys.exit()
if reply.get("type") != "private_areas":
    print("refused: %s" % json.dumps(reply))
    sys.exit()
print(" ".join(sorted("%(x)d,%(y)d,%(width)dx%(height)d" % area
                      for area in reply["areas"])))
PY
)"

# An agent's picture of the shell's page, which shows a private page now.
PICTURE="$(python3 - "$COMMAND" <<'PY' 2>&1
import json, socket, sys

try:
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(15)
    connection.connect(sys.argv[1])
    connection.sendall(b'{"type":"devtools","version":1,"window":"shell",'
                       b'"method":"Page.captureScreenshot","params":{}}\n')
    reply = json.loads(connection.makefile().readline())
except (OSError, ValueError) as failure:
    print("no answer: %s" % failure)
    sys.exit()
print("%s: %s" % (reply.get("type"), reply.get("why", "an image")))
PY
)"

EXPECTED="100,300,200x40 100,50,320x200 300,400,50x20 600,300,46x26 700,300,50x20"
case "$PICTURE" in
"refused: the shell's page is not pictured while it shows a private window"*) ;;
*) FAILURE="the shell's page was pictured while it showed a private page ($PICTURE)" ;;
esac

[ -n "${FAILURE:-}" ] || case "$ANSWER" in
*"500,50,320x200"*) FAILURE="the control failed: the normal page at 500,50 was answered as private ($ANSWER)" ;;
"0,0,"* | *" 0,0,"* | *"800,400,"*) FAILURE="a mark that is not drawn was answered as private ($ANSWER)" ;;
"$EXPECTED") FAILURE="" ;;
"no answer"*) FAILURE="the command socket did not answer ($ANSWER)" ;;
*) FAILURE="private_areas answered \"$ANSWER\", not \"$EXPECTED\"" ;;
esac

echo "private_areas: $ANSWER"
echo "shell picture: $PICTURE"

if [ -n "$FAILURE" ]; then
  annotate_from "guard-agent-private-areas: $FAILURE" "$ENGINE_LOG"
  echo "guard-agent-private-areas: $FAILURE" >&2
  echo "the engine said:" >&2
  tail -40 "$ENGINE_LOG" >&2
  exit 1
fi
echo "PASS: private_areas answers the private page and what the shell's marks draw, and not the normal page or an undrawn mark; the shell's page is not pictured meanwhile"
