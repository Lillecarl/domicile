#!/usr/bin/env bash
# `searchFiles()` resolves with the compositor's answer, a newer search rejects
# the one it supersedes, and a search the compositor died with is answered by
# the next compositor.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-asks-promise.sh /build/chromium/src
#
# WHY THIS EXISTS. The engine settles the ask an answer is for, and nothing
# else. The page asks for
# `old` and then `new` files, so `old` must reject with an AbortError; the
# stand-in answers `old` first anyway, which must not settle `new`. See
# platform/sdk/core/README.md.
#
# Then the page asks for `crash` files. The stand-in exits on that search
# without answering, and the guard starts another at the same socket. The page
# hears `compositorreplaced`, and its search must resolve with what the second
# one answers.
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
  annotate "guard-asks-promise: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-asks-promise-broker}"
CONTROL="${CONTROL:-/tmp/domicile-asks-promise-control}"
PROFILE="${PROFILE:-/tmp/domicile-asks-promise-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-asks-promise-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-asks-promise-socket.log}"
NEXT_LOG="${NEXT_LOG:-/tmp/domicile-asks-promise-next-socket.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-asks-promise: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-asks-promise: no python3, and the compositor's end of the control socket is one"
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

rm -f "$SOCKET_LOG" "$NEXT_LOG"
python3 "$SCRIPTS/guard-asks-promise-compositor.py" --socket "$CONTROL" \
  --dies-on crash >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-asks-promise: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-asks-promise.js" \
  --domicile-control-socket="$CONTROL" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD listening" "$ENGINE_LOG" || {
  annotate_from "guard-asks-promise: the shell module never ran" "$ENGINE_LOG"
  tail -40 "$ENGINE_LOG" >&2
  exit 1
}
wait_for_line "$TRIES" "GUARD asks " "$ENGINE_LOG"

# The next compositor, once the first died with the page's search.
if wait_for_line 40 "died on: crash" "$SOCKET_LOG"; then
  python3 "$SCRIPTS/guard-asks-promise-compositor.py" --socket "$CONTROL" \
    >"$NEXT_LOG" 2>&1 &
  STARTED+=($!)
  wait_for_line "$TRIES" "GUARD replaced" "$ENGINE_LOG"
  # The page asks again before it says `replaced`.
  wait_for_line 40 "GUARD across-restart " "$ENGINE_LOG"
fi

# The closing quote is Chromium's and keeps each match on the message: see
# guard-windows-state.sh.
ASKS=$(grep -oE '"GUARD asks [^"]*"' "$ENGINE_LOG" | head -1)
WANTED='"GUARD asks old=AbortError new=new.txt"'
ACROSS=$(grep -oE '"GUARD across-restart [^"]*"' "$ENGINE_LOG" | head -1)
WANTED_ACROSS='"GUARD across-restart crash=crash.txt"'
saw() { # $1 pattern, $2 file
  grep -qF "$1" "$2" 2>/dev/null && echo 1 || echo 0
}
DIED=$(saw "died on: crash" "$SOCKET_LOG")
REPLACED=$(saw "GUARD replaced" "$ENGINE_LOG")

if [ -z "$ASKS" ]; then
  FAILURE="the page never said how its asks settled, so the module did not run or an ask never settled"
elif [ "$ASKS" != "$WANTED" ]; then
  FAILURE="the page's asks settled as $ASKS where $WANTED was owed: a superseded ask must reject, and each answer settle only the ask it answers"
elif [ "$DIED" != "1" ]; then
  FAILURE="the page's search for crash never reached the compositor stand-in, so none died with a search"
elif [ "$REPLACED" != "1" ]; then
  FAILURE="the page never heard of the second compositor stand-in, so nothing could answer its search"
elif [ -z "$ACROSS" ]; then
  FAILURE="A SEARCH THE COMPOSITOR DIED WITH NEVER SETTLED: DomicileHost::CompositorReplaced must ask the next compositor again"
elif [ "$ACROSS" != "$WANTED_ACROSS" ]; then
  FAILURE="the search the compositor died with settled as $ACROSS where $WANTED_ACROSS was owed, the next compositor's answer"
else
  FAILURE=""
fi

echo "page: $ASKS"
echo "died=$DIED replaced=$REPLACED page: $ACROSS"

if [ -n "$FAILURE" ]; then
  annotate_from "guard-asks-promise: $FAILURE" "$ENGINE_LOG"
  echo "guard-asks-promise: $FAILURE" >&2
  echo "the compositor stand-in said:" >&2
  tail -20 "$SOCKET_LOG" >&2
  echo "the second one said:" >&2
  tail -20 "$NEXT_LOG" >&2 2>/dev/null
  echo "the engine said:" >&2
  tail -40 "$ENGINE_LOG" >&2
  exit 1
fi
echo "PASS: an ask settles with its own answer, and one the compositor died with settles with the next compositor's"
