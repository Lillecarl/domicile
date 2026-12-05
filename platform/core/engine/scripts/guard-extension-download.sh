#!/usr/bin/env bash
# Guard: an extension's download with `saveAs: false` saves without asking,
# and one naming no `saveAs` still asks.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-extension-download.sh /build/chromium/src
#
# Runs headless; nothing here is measured in pixels.
#
# WHY THIS EXISTS. Domicile turns `download.prompt_for_download` on for every
# profile (patch 0053), so every download asked where to go. Claude in
# Chrome's GIF export passes `saveAs: false`, and got a Save As dialog.
# Patch 0307 saves it to the download folder, where the shell's downloads list
# shows it.
#
# The fixture's worker downloads the guard's page twice, from its service
# worker as Claude in Chrome does: `quiet.html` with `saveAs: false` and
# `asked.html` with none. The shell shows the page in a browser window, and the
# worker downloads the address that window loads. The compositor stand-in
# names the fixture as `unpacked`, as guard-webview-tabs.sh's does.
#
# Assertions, in order:
#
#   the worker ran
#   both downloads started
#   quiet.html finished, in the home's Downloads, with the page's bytes (the
#   claim)
#   asked.html is nowhere in the home: it asked, and nobody answered (the
#   control, in the same run, so the guard can tell "saved" from "asked")
#
# The guard uses its own empty home, so any file there is this run's.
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
  annotate "guard-extension-download: no path to chromium/src was given"
  exit 1
fi

# Must match the fixture's QUIET and ASKED. `.html`, as the page is served
# as text/html: Chrome swaps an extension's file extension for its MIME type's
# (DownloadTargetDeterminer::NotifyExtensionsDone).
readonly QUIET="quiet.html"
readonly ASKED="asked.html"
# A line of the page guard-webview-content-script-server.py serves.
readonly TEXT="a page for a content script"

EXTENSION="$SCRIPTS/guard-extension-download-extension"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-extension-download-broker}"
CONTROL="${CONTROL:-/tmp/domicile-extension-download-control}"
PROFILE="${PROFILE:-/tmp/domicile-extension-download-profile}"
HOME_DIR="${HOME_DIR:-/tmp/domicile-extension-download-home}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-extension-download-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-extension-download-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-extension-download-http.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -rf "$HOME_DIR"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-extension-download: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-extension-download: no python3, and the page it downloads is served by one"
  exit 77
}

fresh_broker
rm -f "$CONTROL"
rm -rf "$PROFILE" "$HOME_DIR"
mkdir -p "$PROFILE" "$HOME_DIR"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. Serve the page it downloads.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-webview-content-script-server.py" \
  --port 0 --color 2E3A1C >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-extension-download: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-extension-download: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 2. The compositor's end, naming the fixture.
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --unpacked "$EXTENSION" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-extension-download: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 3. The engine, with this guard's home, showing the page in a browser window.
PAGE="http://127.0.0.1:$PORT/page"
rm -f "$ENGINE_LOG"
HOME="$HOME_DIR" "$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?witness=2E3A1C&src=$PAGE" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-content-script.js" \
  --domicile-control-socket="$CONTROL" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "\"GUARD state name=$QUIET " "$ENGINE_LOG" ||
  echo "the quiet download never changed state" >&2
# A fixed wait, because the control checks for an absence. Long enough for the
# asked download to have saved, had it not asked.
sleep 5

saw() { # $1 fixed string
  grep -qF -- "$1" "$ENGINE_LOG" 2>/dev/null && echo 1 || echo 0
}

# Whether a file named $1 anywhere in the home holds the page.
landed() { # $1 file name
  local found
  found="$(find "$HOME_DIR" -name "$1" -type f 2>/dev/null | head -1)"
  [ -n "$found" ] && grep -qF "$TEXT" "$found" && echo 1 || echo 0
}

RAN=$(saw '"GUARD listening"')
STARTED_BOTH=0
if [ "$(saw "\"GUARD started name=$QUIET\"")" = 1 ] &&
  [ "$(saw "\"GUARD started name=$ASKED\"")" = 1 ]; then
  STARTED_BOTH=1
fi
QUIET_DONE=$(saw "\"GUARD state name=$QUIET complete\"")
QUIET_SAVED=0
[ -f "$HOME_DIR/Downloads/$QUIET" ] &&
  grep -qF "$TEXT" "$HOME_DIR/Downloads/$QUIET" && QUIET_SAVED=1
ASKED_SAVED=$(landed "$ASKED")

MEASURED="$RAN $STARTED_BOTH $QUIET_DONE $QUIET_SAVED $ASKED_SAVED"
echo
echo "measured: $MEASURED"
echo "what the worker said:"
grep -F '"GUARD ' "$ENGINE_LOG" | tail -8 || true

# WHICH END TO BLAME. `platform/core/engine/tests/test-extension-download-guard.sh`
# runs this block directly. MEASURED is "<ran> <started> <quiet-done>
# <quiet-saved> <asked-saved>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"1 1 1 1 0")
  PASSED="the extension's saveAs: false download saved to Downloads without \
asking, and the one naming no saveAs asked"
  ;;
"0 "*)
  FAILURE="the fixture's worker never ran: the extension was not installed. \
The compositor stand-in's log says whether it named the fixture; the engine \
log, whether its manifest was refused"
  ;;
"1 0 "*)
  FAILURE="the worker ran and did not start both downloads: the window's \
page never loaded, or downloads.download refused -- the GUARD lines above say \
which"
  ;;
"1 1 0 "*)
  FAILURE="the saveAs: false download never finished: it asked where to go \
(DownloadTargetDeterminer::NeedsConfirmation, patch 0307), or the fetch \
failed -- its GUARD state line says which"
  ;;
"1 1 1 0 "*)
  FAILURE="the saveAs: false download finished, not as Downloads/$QUIET with \
the page's bytes: the download folder is not the home's, or the file name \
was not the fixture's"
  ;;
"1 1 1 1 1")
  FAILURE="the download naming no saveAs saved without asking too, so \
nothing asks for an extension's download any more \
(DownloadsDownloadFunction's set_prompt, patch 0307)"
  ;;
*)
  FAILURE="there is no measurement here of any kind ($MEASURED)"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-extension-download: $FAILURE" "$ENGINE_LOG"
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
echo "the files in the home:" >&2
find "$HOME_DIR" -type f 2>/dev/null | sed 's/^/  /' >&2
echo "what the server was asked for:" >&2
tail -20 "$HTTP_LOG" >&2
exit 1
