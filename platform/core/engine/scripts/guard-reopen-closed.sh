#!/usr/bin/env bash
# A closed browser window comes back with its page and its back and forward
# list, once.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-reopen-closed.sh /build/chromium/src
#
# Headless and software-composited like the other <webview> guards. It reads
# the shell's and the page's console lines and the browser's own from the
# engine's log, so it needs no pixels and no client.
#
# WHY THIS EXISTS. Mod+Shift+T reopens the window closed last
# (restoreClosedBrowserWindow): the browser keeps each closed window's
# profile and back and forward list (DeskWindows::KeepClosed) and opens it
# again as a new window. When that breaks the window comes back blank, at its
# first page, without its history, twice, or not at all, and nothing else
# notices.
#
# The shell opens one window at `?step=1`, whose page goes on to `?step=2`
# itself, closes it, and restores it. Asserted:
#
#   the shell page ran        or nothing was set up
#   restored as a new id      the promise's answer
#   listed                    the new window reached the list
#   step 1 loaded once        the restore did not load the first entry
#   step 2 loaded twice       at first, and restored
#   history=2 at step 2 last  the restored page has its back entry
#   again=none                a window restores once
#   private=none              a private window that showed its page leaves
#                             nothing to restore, because it is private (the
#                             browser's log says so: a private page's console
#                             is not logged)
#
# HOW IT CAN FAIL. NEGATIVE=1 runs the control: the shell asks for the window
# while it is still open, then closes it. The answer must be none, with step
# 2 loaded once -- so the claim's window is the close's.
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
  annotate "guard-reopen-closed: no path to chromium/src was given"
  exit 1
fi

# NEGATIVE=1 asks before closing. See the header.
NEGATIVE="${NEGATIVE:-0}"
MODE="closed"
[ "$NEGATIVE" = "1" ] && MODE="open"

OUT="${OUT:-out/Domicile}"
WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"
BROKER="${BROKER:-/tmp/domicile-reopen-closed$WHICH-broker}"
CONTROL="${CONTROL:-/tmp/domicile-reopen-closed$WHICH-control}"
PROFILE="${PROFILE:-/tmp/domicile-reopen-closed$WHICH-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-reopen-closed$WHICH-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-reopen-closed$WHICH-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-reopen-closed$WHICH-http.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"
# Without a size the headless window's viewport is empty, so the <webview> is
# out of it and its page reads `hidden`.
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"
# How long the shell waits after each step, so each load, close and list has
# landed before the next. Longer than a closed window's linger (kLinger).
SETTLE_MS="${SETTLE_MS:-3000}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-reopen-closed: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-reopen-closed: no python3, which serves the page and the compositor's end of the socket"
  exit 77
}

fresh_broker
rm -f "$CONTROL"
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF -- "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. The page, on its own server like every <webview> guard's: `crux` reaches
#    no arbitrary host.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-reopen-closed-server.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-reopen-closed: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-reopen-closed: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 2. The compositor's end, with the profiles: a window in none is kept
#    nothing of (DeskWindows::WhyNotKept).
PROFILES="{\"profiles\": [\
{\"id\": \"default\", \"name\": \"Default\", \"color\": \"#0d9488\", \
\"private\": false, \"extensions\": null}, \
{\"id\": \"work\", \"name\": \"Work\", \"color\": \"#d97706\", \
\"private\": false, \"extensions\": null}, \
{\"id\": \"private\", \"name\": \"Private\", \"color\": \"#a78bfa\", \
\"private\": true, \"extensions\": null}], \
\"default_profile\": \"default\", \"default_private_profile\": \"private\", \
\"sites\": {}}"
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --browser-profiles "$PROFILES" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-reopen-closed: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 3. The engine. The address goes last: it is a URL, whose own `?` an encoded
#    `:` and `/` keep out of the shell's.
PAGE="http%3A%2F%2F127.0.0.1%3A$PORT%2Fpage"
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --window-size="$WIDTH,$HEIGHT" \
  --app="domicile://shell/?settle=$SETTLE_MS&negative=$NEGATIVE&page=$PAGE" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-reopen-closed.js" \
  --domicile-control-socket="$CONTROL" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# 4. Wait for the shell's last step.
TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD settled" "$ENGINE_LOG" ||
  echo "the shell never settled; the verdict below says what that means" >&2

# Whether the shell ran and settled, whether the restore answered a window
# and the list then held it, how many times step 1 and step 2 loaded, the
# history length step 2 last loaded with (`none` for none), and the answers
# to a second restore and a private window's (`-` for none asked), and
# whether the browser kept nothing of a closed window for being private.
READ="$(awk '
  /GUARD shell-loaded/ { shell = 1 }
  /GUARD settled/ { settled = 1 }
  /GUARD restored as=/ && !/GUARD restored as=none/ { restored = 1 }
  /GUARD listed/ { listed = 1 }
  /GUARD page step=1 / { first++ }
  match($0, /GUARD page step=2 history=[0-9]+/) {
    second++
    history = substr($0, RSTART + 26, RLENGTH - 26)
  }
  /GUARD again=none/ { again = "none" }
  /GUARD again=/ && !/GUARD again=none/ { again = "id" }
  /GUARD private=none/ { private = "none" }
  /GUARD private=/ && !/GUARD private=none/ { private = "id" }
  /domicile: kept nothing of closed browser window [0-9]+; it is private/ {
    secret = 1
  }
  END {
    printf "%d %d %d %d %d %s %s %s %d\n", (shell && settled), restored,
      listed, first, second, (history == "" ? "none" : history),
      (again == "" ? "-" : again), (private == "" ? "-" : private), secret
  }' "$ENGINE_LOG" 2>/dev/null)"

MEASURED="$MODE $READ"
echo
echo "measured: $MEASURED"
echo "  (mode shell-and-settled restored listed step-1-loads step-2-loads last-step-2-history again private kept-nothing-for-private)"

# Which end to blame. `platform/core/engine/tests/test-reopen-closed-guard.sh`
# runs the reading and this block directly.
FAILURE=""
PASSED=""
case "$MEASURED" in
"closed 1 1 1 1 2 2 none none 1")
  PASSED="a closed browser window came back as a new window, listed, at the \
entry it was at with its back entry, once, and a private one left nothing"
  ;;
"open 1 0 0 1 1 2 - - 0")
  PASSED="the control is sharp: a window still open restores nothing and \
loads nothing again -- so the claim's window is the close's"
  ;;
"closed 0 "* | "open 0 "*)
  FAILURE="the shell never ran or never settled, so the steps were not \
taken: the module did not load or threw, or the window never reached step 2 \
(the page's own navigation), and the engine log has its console"
  ;;
"closed 1 0 "*)
  FAILURE="RESTORING THE CLOSED WINDOW ANSWERED NONE: the browser kept \
nothing of it when it closed (DeskWindows::KeepClosed logs why, as 'kept \
nothing of closed browser window'), or did not find it \
(DeskWindows::TakeClosed), or its profile had no shell to own it \
(DeskWindows::Restore)"
  ;;
"closed 1 1 0 "*)
  FAILURE="the restore answered a window that never reached the list: \
DeskWindows::Restore made it, but the list the shell hears never held it"
  ;;
"closed 1 1 1 2 "*)
  FAILURE="THE RESTORED WINDOW LOADED STEP 1 AGAIN: it was not given its \
back and forward list at the entry it was at \
(WebViewGuest::RestoreHistory, the index KeepClosed took)"
  ;;
"closed 1 1 1 1 1 "*)
  FAILURE="the restored window never loaded step 2: it was listed but its \
page loaded nothing (WebViewGuest::RestoreHistory)"
  ;;
"closed 1 1 1 1 2 1 "*)
  FAILURE="THE RESTORED PAGE LOST ITS BACK ENTRY: it loaded at step 2 with \
history.length 1, so only its current entry was restored \
(DeskWindows::KeepClosed's history, WebViewGuest::RestoreHistory)"
  ;;
"closed 1 1 1 1 2 2 id "*)
  FAILURE="A WINDOW RESTORED TWICE: a second restore of the same id opened \
another window, so TakeClosed did not take it off the closed windows"
  ;;
"closed 1 1 1 1 2 2 none id "*)
  FAILURE="A PRIVATE WINDOW WAS RESTORED: closing it kept its pages, which a \
private window must leave nothing of (DeskWindows::WhyNotKept)"
  ;;
"closed 1 1 1 1 2 2 none none "*)
  FAILURE="the private window's none was not for being private: the browser \
never logged keeping nothing of it as private, so it showed no page or was \
not private (openPrivateBrowserWindow, DeskWindows::WhyNotKept)"
  ;;
"open 1 1 "*)
  FAILURE="a window still open was restored, so restoring opens windows \
without a close, and the claim proves nothing"
  ;;
"open "*)
  FAILURE="the control's window, which nothing should restore or load again, \
did not load step 2 once with its back entry, so the claim says nothing about \
restoring"
  ;;
*)
  FAILURE="there is no measurement here this guard can place ($MEASURED) -- \
the run did not get as far as reading"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-reopen-closed: $FAILURE" "$ENGINE_LOG"
echo "the compositor stand-in said:" >&2
tail -20 "$SOCKET_LOG" >&2
echo "the shell's and the page's steps and the browser's, in order:" >&2
grep -E "GUARD |domicile: (restored|kept nothing|asked to restore|browser window)" "$ENGINE_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
