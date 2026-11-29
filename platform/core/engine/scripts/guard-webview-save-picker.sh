#!/usr/bin/env bash
# Checks that showSaveFilePicker() in a browser window asks the shell instead
# of drawing a dialog, and that the bytes land where the shell chose (patch
# 0086). See platform/core/engine/docs/GUARDS.md.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-webview-save-picker.sh /build/chromium/src
#
# Runs headless: nothing here is measured in pixels.
#
# Chromium's portal file dialog blocks input to its parent window, which on a
# console is the desk, so a save from the PDF viewer froze the desktop. Patch
# 0086 (`UseTheShellForFileDialogs`) sends every browser file dialog to the
# shell. This guard uses showSaveFilePicker(), which a page can open; the PDF
# viewer's chrome.fileSystem.chooseEntry uses the same factory, but the
# harness cannot press a PDF toolbar.
#
# Checks, in order:
#
#   the shell page ran
#   a press reached the shell's        the harness can deliver a click
#     document
#   the page in the window ran         a guest was made, attached and navigated
#   the press landed in the guest      on the button, which fills the page
#   the browser asked                  the dialog factory found the guest
#   the shell was asked, in save mode  with the name the page suggested
#     with the page's file name
#   the shell answered                 its answer did not throw
#   the file is where it said          the main claim: the page's bytes at the
#                                      path the shell chose
#
# NEGATIVE=1 is the control: the shell cancels. The page must get `AbortError`
# (the dialog was answered, not left open), and nothing may land in the home.
#
# The guard uses its own home, empty except for the folder the shell picks.
# See guard-webview-download.sh for how the browser's own files there are told
# apart.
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
  annotate "guard-webview-save-picker: no path to chromium/src was given"
  exit 1
fi

NEGATIVE="${NEGATIVE:-0}"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-webview-save-picker-broker}"
PROFILE="${PROFILE:-/tmp/domicile-webview-save-picker-profile}"
HOME_DIR="${HOME_DIR:-/tmp/domicile-webview-save-picker-home}"
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"
# Not `STRIP`, which the build shell exports as a program. See
# guard-webview-new-window.sh.
STRIP_HEIGHT="${STRIP_HEIGHT:-64}"
CHROME_X=$((WIDTH / 2))
CHROME_Y=$((STRIP_HEIGHT / 2))
# The center of the guest, which the button fills.
WINDOW_X=$((WIDTH / 2))
WINDOW_Y=$((STRIP_HEIGHT + (HEIGHT - STRIP_HEIGHT) / 2))

FOR_SECONDS="${FOR_SECONDS:-90}"

# The page's file name and contents (SAVE_NAME and SAVE_TEXT in
# guard-webview-file-chooser-server.py), and where the shell puts it.
NAME="guard-save.txt"
TEXT="a file a page saved where the shell said"
PICK="saved/renamed-by-the-shell.txt"

WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-webview-save-picker$WHICH-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-webview-save-picker$WHICH-http.log}"
CLICK_LOG="${CLICK_LOG:-/tmp/domicile-webview-save-picker$WHICH-mouse.log}"

ANSWER="choose"
[ "$NEGATIVE" = "1" ] && ANSWER="cancel"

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
  annotate "guard-webview-save-picker: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-webview-save-picker: no python3, and the page in the window and the click are both driven by one"
  exit 77
}

fresh_broker
rm -rf "$PROFILE" "$HOME_DIR"; mkdir -p "$PROFILE"
mkdir -p "$HOME_DIR/$(dirname "$PICK")"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. The page in the window.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-webview-file-chooser-server.py" --port 0 \
  >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-webview-save-picker: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-webview-save-picker: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}
SITE="http://127.0.0.1:$PORT"

# 2. The engine, on a domicile:// document, with this guard's home.
rm -f "$ENGINE_LOG"
HOME="$HOME_DIR" "$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?strip=$STRIP_HEIGHT&src=$SITE/save&answer=$ANSWER&pick=$PICK" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-file-chooser.js" \
  --remote-debugging-port=0 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size="$WIDTH,$HEIGHT" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG" || {
  annotate_from "guard-webview-save-picker: the shell page never ran, so nothing here was ever set up" "$ENGINE_LOG"
  exit 1
}
DEBUG_PORT="$(devtools_port "$PROFILE" "$TRIES")" || {
  annotate_from "guard-webview-save-picker: the engine never said which debugging port it took" "$ENGINE_LOG"
  exit 1
}

# 3. A page in the window, and a settle for its first frame.
wait_for_line "$TRIES" "GUARD save-loaded" "$ENGINE_LOG" ||
  echo "nothing ever loaded in the window" >&2
sleep 3

# 4. A press on the shell's strip, to show clicks arrive.
python3 "$SCRIPTS/guard-webview-click-mouse.py" \
  --port "$DEBUG_PORT" --x "$CHROME_X" --y "$CHROME_Y" \
  >"$CLICK_LOG" 2>&1 ||
  echo "the first click could not be driven; see $CLICK_LOG" >&2
wait_for_line 20 "GUARD chrome-mousedown" "$ENGINE_LOG" ||
  echo "the shell's document never reported the first click" >&2

# 5. The click under test, on the button. A real click, because
#    showSaveFilePicker() requires a user gesture.
python3 "$SCRIPTS/guard-webview-click-mouse.py" \
  --port "$DEBUG_PORT" --x "$WINDOW_X" --y "$WINDOW_Y" \
  >>"$CLICK_LOG" 2>&1 ||
  echo "the click into the window could not be driven; see $CLICK_LOG" >&2

# A fixed wait, because the control's readings are absences. Long enough for
# the question, the answer and the write.
sleep 10

saw() { # $1 pattern
  grep -qF "$1" "$ENGINE_LOG" && echo 1 || echo 0
}

SAW_SHELL=$(saw "GUARD shell-loaded")
SAW_PAGE=$(saw "GUARD save-loaded")
SAW_CHROME=$(saw "GUARD chrome-mousedown")
SAW_GUEST=$(saw "GUARD guest-mousedown")
# Logged by the dialog UseTheShellForFileDialogs creates. Separates "the
# dialog never asked" from "it asked and the shell was not told".
SAW_BROWSER=$(saw "domicile: a file dialog asked the shell instead of drawing.")
SAW_ASKED=$(saw "GUARD file-chooser mode=save ")
SAW_SUGGESTED=$(saw "GUARD file-chooser mode=save suggested=$NAME ")
SAW_ANSWERED=$(saw "GUARD answered")
# The page received the cancel. A picker left open, the headless form of the
# freeze, never sends one.
SAW_REFUSED=$(saw "GUARD save-refused AbortError")
SAVED=$([ "$(cat "$HOME_DIR/$PICK" 2>/dev/null)" = "$TEXT" ] && echo 1 || echo 0)
# Any file in the home holding the page's bytes, or a `.crswap` write file.
# Matched by content, as in guard-webview-download.sh.
FOUND="$(
  {
    grep -rlF -- "$TEXT" "$HOME_DIR" 2>/dev/null
    find "$HOME_DIR" -type f -name '*.crswap' 2>/dev/null
  } | sort -u
)"
SAVED_ANYWHERE=$([ -n "$FOUND" ] && echo 1 || echo 0)

echo
echo "shell=$SAW_SHELL page=$SAW_PAGE press=$SAW_CHROME guest=$SAW_GUEST"
echo "the browser asked=$SAW_BROWSER; the shell was asked=$SAW_ASKED with the name=$SAW_SUGGESTED and answered=$SAW_ANSWERED; the page was refused=$SAW_REFUSED"
echo "on the disk: where the shell said=$SAVED anywhere=$SAVED_ANYWHERE"
[ -n "$FOUND" ] && printf '  %s\n' $FOUND
echo "everything in the home, for the record:"
find "$HOME_DIR" -type f 2>/dev/null | sed 's/^/  /'
echo

# The verdict. `platform/core/engine/tests/test-webview-save-picker-guard.sh` runs this block
# directly.
FAILURE=""
PASSED=""
if [ "$SAW_SHELL" != "1" ]; then
  FAILURE="the shell page never ran, so nothing here was ever set up. This is \
the harness: the module did not load, or it threw"
elif [ "$SAW_CHROME" != "1" ]; then
  FAILURE="no press reached the shell's document at all, so every reading \
below is about a desktop nobody touched. This is the harness"
elif [ "$SAW_PAGE" != "1" ]; then
  FAILURE="nothing ever loaded in the window, so there was no button to press. \
That is the guest: not made, not attached, or not navigated"
elif [ "$SAW_GUEST" != "1" ]; then
  FAILURE="the press never reached the page in the window. That is this \
harness or the element's box rather than anything about dialogs"
elif [ "$SAW_BROWSER" != "1" ]; then
  FAILURE="THE DIALOG NEVER ASKED: the page pressed its button and no dialog \
asked the shell. Either the factory is not installed -- patch 0086's \
PreBrowserStart -- or it did not find this guest from the dialog's policy: \
ChromeSelectFilePolicy::GetSourceContents, or the page refused before any \
dialog (the engine log has showSaveFilePicker's error)"
elif [ "$SAW_ASKED" != "1" ]; then
  FAILURE="THE BROWSER ASKED AND THE SHELL WAS NOT TOLD: the dialog asked \
and no domicile-file-chooser in save mode reached this document. That is \
WebViewGuest::ChooseFiles, or ModeForDialog's answer for a save"
elif [ "$SAW_SUGGESTED" != "1" ]; then
  FAILURE="the shell was asked with the wrong name: the page suggested \
$NAME and the question did not carry it. The suggestion is the base name of \
the dialog's default path -- see WebViewGuest::ChooseFiles"
elif [ "$SAW_ANSWERED" != "1" ]; then
  FAILURE="the shell was asked and its answer threw: this guard's page called \
choose() or cancel() and never got past it. The engine log has the exception"
elif [ "$NEGATIVE" = "1" ]; then
  if [ "$SAVED_ANYWHERE" = "1" ]; then
    FAILURE="THE CONTROL SAVED A FILE: the shell canceled and the page's bytes \
landed in the home anyway, so the positive run's file is not the shell's \
answer being followed"
  elif [ "$SAW_REFUSED" != "1" ]; then
    FAILURE="THE CANCEL NEVER REACHED THE PAGE: the shell canceled and the \
page was not refused, so the dialog is still open as far as the page knows. \
That is the dialog's answer to its listener -- see ShellFileDialog::Answered"
  else
    PASSED="the control is sharp: the shell canceled, the page was told so, \
and nothing landed anywhere in the home. So what the positive run reads is \
the shell's answer"
  fi
elif [ "$SAVED" = "1" ]; then
  PASSED="a page in a browser window asked for a save picker and the shell \
was asked instead of a dialog drawn -- carrying the page's name for the file \
-- and the page's bytes landed at the path the shell answered with"
elif [ "$SAVED_ANYWHERE" = "1" ]; then
  FAILURE="THE FILE LANDED SOMEWHERE ELSE: the shell chose $PICK and the \
page's bytes are elsewhere in the home. The path is resolved under the home in \
the browser -- see ResolvedPath in file_choice.h"
else
  FAILURE="the shell answered and nothing landed: the page was handed no \
file, or could not write it. The browser refused the answer -- a bad message, \
which the engine log names -- or the page's write failed, which it says as \
save-refused"
fi

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate "guard-webview-save-picker: $FAILURE"
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
echo "what the server was asked for:" >&2
tail -20 "$HTTP_LOG" >&2
exit 1
