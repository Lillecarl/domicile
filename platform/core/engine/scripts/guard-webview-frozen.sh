#!/usr/bin/env bash
# A frozen `<webview>`'s page is hidden while the element stays laid out, and
# visible again once unfrozen (patch 0348).
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-webview-frozen.sh /build/chromium/src
#
# Headless and software-composited like the other <webview> guards. It reads
# the page's `document.visibilityState` from the browser's log, so it needs no
# pixels and no client.
#
# Why: a shell animates windows it need not keep live, such as under an
# overview. `frozen` makes the page hear it is not rendered
# (`RemoteFrameView::VisibilityChanged` sends kNotRendered), so it stops
# drawing, while the parent keeps embedding its last surface.
#
# The shell draws one browser window in a full-size <webview>, freezes it once
# attached, then unfreezes it. Asserted:
#
#   the shell page ran            or nothing was set up
#   the page loaded               a window was opened and navigated
#   the shell took every step     the <webview> reported its page, so it was
#                                 attached, and freezing, thawing and done ran
#   the element has `frozen`      or the engine lacks patch 0348
#   visible before freezing       the page's last state before the freezing
#                                 step is `visible`
#   hidden while frozen           its state at the thawing step is `hidden`
#   visible once unfrozen         its state at the done step is `visible`
#   laid out while frozen         the view's box at the freezing step is not
#                                 empty
#
# Control: NEGATIVE=1 takes the same steps without setting `frozen`. The page
# must stay visible throughout, so the claim's `hidden` is `frozen`'s doing,
# not a headless browser's.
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
  annotate "guard-webview-frozen: no path to chromium/src was given"
  exit 1
fi

# NEGATIVE=1 never sets `frozen`. See the header.
NEGATIVE="${NEGATIVE:-0}"
MODE="frozen"
FREEZE=1
[ "$NEGATIVE" = "1" ] && MODE="control" && FREEZE=0

OUT="${OUT:-out/Domicile}"
WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"
BROKER="${BROKER:-/tmp/domicile-webview-frozen$WHICH-broker}"
PROFILE="${PROFILE:-/tmp/domicile-webview-frozen$WHICH-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-webview-frozen$WHICH-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-webview-frozen$WHICH-http.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"
# The shell's window. Without a size the headless window's viewport is empty,
# so the <webview> is out of it and its page is occluded, which reads `hidden`
# too.
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"
# How long the shell waits between its steps, so each visibility change has
# landed before the next step.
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
  annotate "guard-webview-frozen: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-webview-frozen: no python3, which serves the page"
  exit 77
}

fresh_broker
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
python3 "$SCRIPTS/guard-webview-hidden-server.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-webview-frozen: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-webview-frozen: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}
SUBJECT="http://127.0.0.1:$PORT"

# 2. The engine. `src` goes last: it is a URL.
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --window-size="$WIDTH,$HEIGHT" \
  --app="domicile://shell/?freeze=$FREEZE&settle=$SETTLE_MS&src=$SUBJECT/page" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-frozen.js" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# 3. Wait for the shell's last step, which comes a settle after thawing, so
#    the page has said whether it woke.
TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD done" "$ENGINE_LOG" ||
  echo "the shell never took its last step; the verdict below says what that means" >&2

saw() { # $1 pattern
  grep -qF -- "$1" "$ENGINE_LOG" && echo 1 || echo 0
}

# Whether the view has `frozen`, the page's last state before each of the
# shell's freezing, thawing and done steps, and whether the view's box was
# laid out at freezing. A page reports only changes, so each is the last state
# before that step. `none` when there was no state or no such step.
STATES="$(awk '
  match($0, /GUARD state=[a-z]+/) {
    state = substr($0, RSTART + 12, RLENGTH - 12)
  }
  /GUARD property=yes/ { property = 1 }
  match($0, /GUARD freezing [0-9]+x[0-9]+/) {
    split(substr($0, RSTART + 15, RLENGTH - 15), box, "x")
    laid_out = (box[1] > 0 && box[2] > 0)
    before = state
  }
  /GUARD thawing/ { frozen = state }
  /GUARD done/ { after = state }
  END {
    printf "%d %s %s %s %d\n", property, (before == "" ? "none" : before),
      (frozen == "" ? "none" : frozen), (after == "" ? "none" : after),
      laid_out
  }' "$ENGINE_LOG" 2>/dev/null)"

SAW_SHELL=$(saw "GUARD shell-loaded")
SAW_PAGE=$(saw "GUARD page-loaded")
SAW_STEPS=0
[ "$(saw "GUARD freezing")" = "1" ] && [ "$(saw "GUARD thawing")" = "1" ] &&
  [ "$(saw "GUARD done")" = "1" ] && SAW_STEPS=1

MEASURED="$MODE $SAW_SHELL $SAW_PAGE $SAW_STEPS $STATES"
echo
echo "measured: $MEASURED"
echo "  (mode shell page steps property before-freezing at-thawing at-done laid-out)"

# Which end to blame. `platform/core/engine/tests/test-webview-frozen-guard.sh`
# runs this block directly. MEASURED is "<mode> <shell> <page> <steps>
# <property> <before> <frozen> <after> <laid-out>".
FAILURE=""
PASSED=""
case "$MEASURED" in
"frozen 1 1 1 1 visible hidden visible 1")
  PASSED="a frozen <webview>'s page is hidden while the element stays laid \
out, and visible again once unfrozen"
  ;;
"control 1 1 1 1 visible visible visible 1")
  PASSED="the control is sharp: the same steps without frozen kept the page \
visible, so the claim's hidden page is frozen's doing"
  ;;
"frozen 0 "* | "control 0 "*)
  FAILURE="the shell page never ran, so nothing here was set up: the module \
did not load, or it threw, and the engine log has its console"
  ;;
"frozen 1 0 "* | "control 1 0 "*)
  FAILURE="the page never loaded: openBrowserWindow opened no window \
('opened browser window' in the log) or the list never reached the shell"
  ;;
"frozen 1 1 0 "* | "control 1 1 0 "*)
  FAILURE="the shell never took its steps, because its <webview> never \
reported a page: the window was not attached (AttachToElement, \
AttachWindowTo, ReportEverything)"
  ;;
"frozen 1 1 1 0 "* | "control 1 1 1 0 "*)
  FAILURE="THE <webview> HAS NO frozen PROPERTY: the engine was built \
without patch 0348's src/ side (html_web_view_element.idl)"
  ;;
"frozen 1 1 1 1 visible "*" 0" | "control 1 1 1 1 visible "*" 0")
  FAILURE="the view's box was empty at the freezing step, so its page was \
out of the viewport and the states say nothing about frozen"
  ;;
"frozen 1 1 1 1 visible visible "*)
  FAILURE="A FROZEN <webview>'s PAGE STAYED VISIBLE, so it kept drawing: \
the element's setter never reached RemoteFrameView::FrozenChanged, or \
VisibilityChanged did not send kNotRendered for a frozen <webview>"
  ;;
"frozen 1 1 1 1 visible hidden "*)
  FAILURE="AN UNFROZEN PAGE STAYED HIDDEN: unfreezing did not send the \
frame's own visibility (RemoteFrameView::FrozenChanged)"
  ;;
"control 1 1 1 1 visible "*)
  FAILURE="the control's page went hidden without frozen, so something else \
hid it (occlusion, the window's own visibility) and the claim's hidden page \
says nothing about frozen"
  ;;
"frozen 1 1 1 1 "* | "control 1 1 1 1 "*)
  FAILURE="the page was not visible before the freezing step, so the steps \
after it say nothing about frozen: the <webview> was occluded or never shown"
  ;;
*)
  FAILURE="there is no measurement here this guard can place ($MEASURED) -- \
the page never said its state, or the run did not get as far as reading"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-webview-frozen: $FAILURE" "$ENGINE_LOG"
echo "the page's states and the shell's steps, in order:" >&2
grep -E "GUARD (state=|property=|freezing|thawing|done|attached)" "$ENGINE_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
