#!/usr/bin/env bash
# An agent's `devtools` reads whether a browser window's page still loads, and
# closes the window as the shell's close does.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-agent-load-and-close.sh /build/chromium/src
#
# The shell (guard-agent-input-keeps-focus.js) draws a browser window whose
# page (guard-agent-load-and-close-server.py's /slow) the server holds half
# sent. The guard sends Domicile's own methods to it on the engine's command
# socket, as `domicile agent-pipe` does, and asserts:
#
#   loading   Domicile.loading answers true while the server holds the page
#   loaded    and false once the server lets it finish
#   closed    Domicile.close answers, then the window is gone: a method sent
#             to it is refused as not open
#
# The held page is the control for `loaded`: an answer of false for any page
# fails `loading`. Domicile.close on window `shell` must be refused, so a close
# that answers for any window can't pass.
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
  annotate "guard-agent-load-and-close: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-agent-load-and-close-broker}"
COMMAND="${COMMAND:-/tmp/domicile-agent-load-and-close-command}"
PROFILE="${PROFILE:-/tmp/domicile-agent-load-and-close-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-agent-load-and-close-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-agent-load-and-close-http.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"
# Not named `STRIP`: `nix develop .#full` exports STRIP=strip.
STRIP_HEIGHT="${STRIP_HEIGHT:-64}"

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
  annotate "guard-agent-load-and-close: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-agent-load-and-close: no python3, and the page and the agent are both driven by one"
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

# `devtools` for window $1, method $2, params $3.
devtools() {
  asked "{\"type\":\"devtools\",\"version\":1,\"window\":\"$1\",\"method\":\"$2\",\"params\":$3}"
}

# Asks `devtools` $1 $2 '{}' up to `$3` quarter-seconds until its answer
# holds `$4`, and prints the last answer.
until_answered() { # $1 window, $2 method, $3 tries, $4 pattern
  local answer=""
  for _ in $(seq 1 "$3"); do
    answer="$(devtools "$1" "$2" '{}')"
    case "$answer" in *"$4"*) break ;; esac
    sleep 0.25
  done
  echo "$answer"
}

# 1. The held page; `crux` cannot reach external hosts.
python3 "$SCRIPTS/guard-agent-load-and-close-server.py" --port 0 \
  >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-agent-load-and-close: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-agent-load-and-close: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 2. The engine.
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?strip=$STRIP_HEIGHT" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-agent-input-keeps-focus.js" \
  --domicile-command-socket="$COMMAND" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
for _ in $(seq 1 "$TRIES"); do
  grep -qF "GUARD shell-loaded" "$ENGINE_LOG" 2>/dev/null && [ -S "$COMMAND" ] && break
  sleep 0.25
done

# 3. A browser window at the held page, as `domicile open` opens one.
OPENED="$(asked "{\"type\":\"open_url\",\"version\":1,\"url\":\"http://127.0.0.1:$PORT/slow\"}")"
wait_for_line "$TRIES" "GUARD window id=" "$ENGINE_LOG"
WINDOW="$(sed -n 's/.*GUARD window id=\([^" ]*\).*/\1/p' "$ENGINE_LOG" | head -1)"
wait_for_line "$TRIES" "held" "$HTTP_LOG"

# 4. Loading while held, loaded once let go.
LOADING="$(devtools "$WINDOW" Domicile.loading '{}')"
python3 -c "import urllib.request, sys; urllib.request.urlopen(sys.argv[1], timeout=15).read()" \
  "http://127.0.0.1:$PORT/release" >>"$HTTP_LOG" 2>&1
LOADED="$(until_answered "$WINDOW" Domicile.loading 80 '"loading":false')"

# 5. Closed.
SHELL_CLOSE="$(devtools shell Domicile.close '{}')"
CLOSED="$(devtools "$WINDOW" Domicile.close '{}')"
GONE="$(until_answered "$WINDOW" Domicile.loading 40 'is open')"

contains() { # $1 text, $2 pattern
  case "$1" in *"$2"*) echo 1 ;; *) echo 0 ;; esac
}

echo "opened: $OPENED, window $WINDOW"
echo "held: $LOADING"
echo "let go: $LOADED"
echo "shell Domicile.close: $SHELL_CLOSE"
echo "closed: $CLOSED"
echo "after: $GONE"

FAILURE=""
if ! grep -qF "GUARD shell-loaded" "$ENGINE_LOG"; then
  FAILURE="the shell page never ran: the module did not load, or it threw"
elif [ -z "$WINDOW" ] || ! grep -qF "held" "$HTTP_LOG"; then
  FAILURE="no browser window asked for the held page (open_url answered $OPENED)"
elif [ "$(contains "$SHELL_CLOSE" refused)" != "1" ]; then
  FAILURE="the control failed: Domicile.close on window shell was answered ($SHELL_CLOSE), so a close that answers proves nothing"
elif [ "$(contains "$LOADING" '"loading":true')" != "1" ]; then
  FAILURE="Domicile.loading did not answer true while the server held the page: ${LOADING:0:200}"
elif [ "$(contains "$LOADED" '"loading":false')" != "1" ]; then
  FAILURE="Domicile.loading never answered false once the page finished: ${LOADED:0:200}"
elif [ "$(contains "$CLOSED" '"devtools"')" != "1" ]; then
  FAILURE="Domicile.close was not answered: ${CLOSED:0:200}"
elif [ "$(contains "$GONE" 'is open')" != "1" ]; then
  FAILURE="the window stayed open after Domicile.close: ${GONE:0:200}"
fi

if [ -z "$FAILURE" ]; then
  echo "PASS: an agent read that a held page still loads and then that it loaded, and closed its window"
  exit 0
fi
annotate_from "guard-agent-load-and-close: $FAILURE" "$ENGINE_LOG"
echo "guard-agent-load-and-close: $FAILURE" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
