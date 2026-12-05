#!/usr/bin/env bash
# An extension's popup asking tabs.query for the active tab, and hearing the
# <webview> the shell focused.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-webview-tabs.sh /build/chromium/src
#
# WHY THIS EXISTS. EXTENSIONS.md's slice 2 is every <webview> a tab to
# chrome.tabs, and the one question nearly every popup opens with is
# `tabs.query({active: true, currentWindow: true})`. Before the desk, that found
# nothing: Chrome looks for tabs in browser windows' tab strips, and a guest is
# in none. What makes it answer is the desk's window controller, the lookups'
# hooks (patch 0057) and the element telling the browser it took focus.
#
# Headless, with guard-extension-installer.sh's stand-in for the compositor
# naming the fixture as `unpacked`. The shell opens two browser windows at two
# addresses on one page server, focuses one with `view.focus()`, and then opens
# the fixture's popup -- in a third <webview>, never focused -- which writes its
# answer into its own address.
#
# The popup then zooms the tab it found with `tabs.setZoom(id, 1.5)` and reads
# it back with `tabs.getZoom`. The two windows are two sites -- 127.0.0.1 and
# localhost -- because a desk tab's zoom is its site's, as in Chrome.
#
# It also lists the tab's frames with `webNavigation.getAllFrames`, which
# password managers such as 1Password fill through. A guest without Chrome's
# WebNavigationTabObserver lists none.
#
# And it asks for the tab's language with `tabs.detectLanguage`, as Ghostery
# does. Chrome's own crashes the browser on a desk, where no tab has a
# ChromeTranslateClient.
#
# Last, it groups the tab with `tabs.group`, names the group, finds the tab
# with `tabs.query({groupId})` and ungroups it, as Claude in Chrome keeps its
# tabs. Chrome's own find no group on a desk.
#
# And it attaches chrome.debugger to the tab, reads its address with
# Runtime.evaluate and reloads it with Page.reload, as Claude in Chrome
# navigates, takes screenshots, clicks and types. Chrome's checks walk up from
# a <webview> to its embedder, the shell, which no extension may attach to
# (patch 0305). They run again for a navigation's new page before it is the
# tab's primary one. Chrome's Page.reload reloads a guest's embedder, here the
# shell, so the guard counts the shell's loads: one, or something reloaded it
# (patch 0309).
#
# Last, it closes the other window with tabs.remove, which the shell answers
# by removing the element, and asks tabs.query for every tab. As in Chrome,
# tabs.remove resolves only once the tab is gone, so the closed one is not
# listed: Claude in Chrome lists its tabs right after closing one.
#
# WHAT IT ASSERTS. That the popup's answer is the address of window `a`, the
# one the shell focused; that `a`'s element, and not `b`'s, heard the zoom
# (WebViewGuestClient.ZoomChanged, as `domicile-zoom-change`); that getZoom
# read back 1.5; that getAllFrames' top frame is `a`'s address; that
# detectLanguage was refused; that the popup's group answer is `ok`; that
# the debugger stayed attached through a reload and read the focused window's
# address; that the closed window was not listed once tabs.remove resolved;
# and that the shell loaded once.
#
# HOW IT CAN FAIL. NEGATIVE=1 runs the control: the same run, focusing window
# `b` instead. The answer must be `b`'s and NOT `a`'s, and so must the zoom.
# That is what makes the claim's reading focus's: a desk whose active tab were
# the first window made names `a` both times, and one whose active tab were the
# last made names the popup's own window, or `b`, in the claim. And a setZoom
# that zoomed one fixed tab, whichever it was asked for, zooms `a` both times.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-last-words.sh
. "$SCRIPTS/lib-last-words.sh"
# shellcheck source=platform/core/engine/scripts/lib-ports.sh
. "$SCRIPTS/lib-ports.sh"
# shellcheck source=platform/core/engine/scripts/lib-control-budget.sh
. "$SCRIPTS/lib-control-budget.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-webview-tabs: no path to chromium/src was given"
  exit 1
fi

NEGATIVE="${NEGATIVE:-0}"

# The fixture, as the tray must name it. Fixed rather than overridable:
# `platform/core/engine/tests/test-webview-tabs-guard.sh` holds the id to the manifest's `key`.
readonly ID="almpdkloglkdomnhghbmejhddjoajijj"
readonly POPUP="chrome-extension://$ID/popup.html"
# The factor the popup zooms to, as the shell and the popup both print it.
# `platform/core/engine/tests/test-webview-tabs-guard.sh` holds it to the fixture's.
readonly ZOOM="1.50"

EXTENSION="$SCRIPTS/guard-webview-tabs-extension"

FOR_SECONDS="${FOR_SECONDS:-60}"

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-webview-tabs-broker}"
CONTROL="${CONTROL:-/tmp/domicile-webview-tabs-control}"
PROFILE="${PROFILE:-/tmp/domicile-webview-tabs-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-webview-tabs-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-webview-tabs-socket.log}"
# One per leg, as guard-extension-tray.sh's: the control runs straight after
# the claim, and a server still answering the claim's engine as it died wrote
# into the control's log.
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-webview-tabs-http-$NEGATIVE.log}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
    # Reaped, so nothing this started outlives the leg -- and a server still
    # answering cannot write into the next leg's files.
    wait "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-webview-tabs: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-webview-tabs: no python3, and the compositor's end of the socket and the windows' page are served by one"
  exit 77
}

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

fresh_broker
rm -f "$CONTROL"
rm -rf "$PROFILE"
mkdir -p "$PROFILE"

# 1. The two windows' page: one server, one page, two addresses. The server
#    answers `/page` whatever its query, and the query is what tells the two
#    windows -- and so the popup's answer -- apart. Two hosts, because a
#    zoom is a host's: `localhost` is the browser's own name for loopback,
#    and the server's 127.0.0.1 is one of the addresses it tries.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-webview-content-script-server.py" \
  --port 0 --color 25A8F9 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 60 "serving" "$HTTP_LOG" || {
  annotate_from "guard-webview-tabs: the windows' page server never came up" "$HTTP_LOG"
  tail -20 "$HTTP_LOG" >&2
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-webview-tabs: the windows' page server never said which port it took" "$HTTP_LOG"
  exit 1
}
A="http://127.0.0.1:$PORT/page?a"
B="http://localhost:$PORT/page?b"

# The claim focuses `a`; the control, `b`.
if [ "$NEGATIVE" = "1" ]; then
  FOCUS=b
  LEG=control
else
  FOCUS=a
  LEG=tabs
fi

# 2. The compositor's end, naming the fixture in both legs: the control's
#    difference is the focus and nothing else.
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --unpacked "$EXTENSION" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-webview-tabs: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  tail -20 "$SOCKET_LOG" >&2
  exit 1
}

# 3. The engine. The addresses go into the shell's query as they are: the
#    first `?` of a URL is the one that starts its query, so `a=…/page?a` is a
#    value with a `?` in it.
STARTED_AT="$(date +%s)"
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?expect=$ID&focus=$FOCUS&a=$A&b=$B" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-webview-tabs.js" \
  --domicile-control-socket="$CONTROL" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" '"GUARD listening"' "$ENGINE_LOG" ||
  echo "the shell module never said it was listening; the verdict below says what that means" >&2

# 4. The wait: both legs end on the popup's answer. The control's is bounded
#    by what the claim's took, which is the same run with the other window
#    focused.
if [ "$NEGATIVE" = "1" ]; then
  wait_for_line "$(($(budget_for webview-tabs "$FOR_SECONDS") * 4))" \
    '"GUARD answer active=' "$ENGINE_LOG"
else
  if wait_for_line "$TRIES" '"GUARD answer active=' "$ENGINE_LOG"; then
    budget_note webview-tabs "$(($(date +%s) - STARTED_AT))"
  fi
fi

# The zoom reaches the focused window's element over its own pipe, so it may
# land after the popup's answer. Bounded: the answer has already arrived.
wait_for_line 20 "\"GUARD zoom name=$FOCUS factor=" "$ENGINE_LOG"

# A moment for anything already dispatched to be written out -- a zoom on the
# other window, too.
sleep 1

# THE READINGS, each anchored on the quote Chromium puts after a console
# message -- see guard-windows-state.sh for why.
saw() { # $1 fixed string
  grep -qF -- "$1" "$ENGINE_LOG" 2>/dev/null && echo 1 || echo 0
}

SENT=0
grep -qF "sent the extensions" "$SOCKET_LOG" 2>/dev/null && SENT=1
TRAY=$(saw "\"GUARD tray popup=$POPUP\"")
SHOWN=0
if [ "$(saw "\"GUARD page name=a url=$A\"")" = 1 ] &&
  [ "$(saw "\"GUARD page name=b url=$B\"")" = 1 ]; then
  SHOWN=1
fi
FOCUSED=$(saw "\"GUARD focused name=$FOCUS\"")
ANSWERED=$(saw '"GUARD answer active=')
NAMED_A=$(saw "\"GUARD answer active=$A\"")
NAMED_B=$(saw "\"GUARD answer active=$B\"")
ZOOMED_A=$(saw "\"GUARD zoom name=a factor=$ZOOM\"")
ZOOMED_B=$(saw "\"GUARD zoom name=b factor=$ZOOM\"")
READ=$(saw "\"GUARD answer zoom=$ZOOM\"")
if [ "$FOCUS" = a ]; then
  FRAMED=$(saw "\"GUARD answer frames=$A\"")
else
  FRAMED=$(saw "\"GUARD answer frames=$B\"")
fi

REFUSED=$(saw '"GUARD answer language=error-not supported on a Domicile desk"')
GROUPED=$(saw '"GUARD answer group=ok"')
if [ "$FOCUS" = a ]; then
  DEBUGGED=$(saw "\"GUARD answer debugger=$A\"")
else
  DEBUGGED=$(saw "\"GUARD answer debugger=$B\"")
fi
REMOVED=$(saw '"GUARD answer removed=gone"')
# The shell says it is listening once per load.
LOADS=$(grep -cF '"GUARD listening"' "$ENGINE_LOG" 2>/dev/null)
RELOADED=0
[ "${LOADS:-0}" -gt 1 ] && RELOADED=1

MEASURED="$LEG $SENT $TRAY $SHOWN $FOCUSED $ANSWERED $NAMED_A $NAMED_B \
$ZOOMED_A $ZOOMED_B $READ $FRAMED $REFUSED $GROUPED $DEBUGGED $REMOVED \
$RELOADED"
echo
echo "measured: $MEASURED"
echo "what the popup answered, and the zoom the windows heard:"
grep -F -e '"GUARD answer ' -e '"GUARD zoom ' -e '"GUARD closed ' \
  "$ENGINE_LOG" | tail -11 || true

# WHICH END TO BLAME. `platform/core/engine/tests/test-webview-tabs-guard.sh` runs this block
# directly. MEASURED is "<leg> <sent> <tray> <shown> <focused> <answered>
# <named-a> <named-b> <zoomed-a> <zoomed-b> <read> <framed> <refused>
# <grouped> <debugged> <removed> <reloaded>".
FAILURE=""
PASSED=""
case "$MEASURED" in
# First, whatever else was read: a shell that reloaded opened the popup again,
# so its readings are not one run's.
"tabs "*" 1" | "control "*" 1")
  FAILURE="the shell loaded more than once: the popup's Page.reload on the \
desk tab reloaded the tab's embedder, the shell, as Chrome's does for a guest \
(patch 0309, DomicileReloadedFrame), and each new shell opened the popup again"
  ;;
"tabs 1 1 1 1 1 1 0 1 0 1 1 1 1 1 1 0")
  PASSED="the popup's tabs.query({active: true, currentWindow: true}) named \
the <webview> the shell focused, its tabs.setZoom zoomed that window and no \
other, tabs.getZoom read it back, webNavigation.getAllFrames listed its page, \
tabs.detectLanguage was refused, the tab was grouped, found by its group and \
ungrouped, chrome.debugger stayed attached through Page.reload and read its \
address, tabs.remove resolved only once the other window was gone, and the \
shell loaded once"
  ;;
"control 1 1 1 1 1 0 1 0 1 1 1 1 1 1 1 0")
  PASSED="the control is sharp: with the other window focused, the same \
popup named and zoomed that one and not the claim's -- so the claim's answer \
is focus's, not the first window's or the last's, and its zoom the named tab's"
  ;;
"tabs 0 "* | "control 0 "*)
  FAILURE="the list was never sent: the browser did not connect to the \
compositor stand-in, so the shell's control channel did not bind and nothing \
was installed"
  ;;
"tabs 1 0 "* | "control 1 0 "*)
  FAILURE="the shell never heard the fixture's popup in the tray, so it \
had nothing to open: the installer, or ExtensionTray"
  ;;
"tabs 1 1 0 "* | "control 1 1 0 "*)
  FAILURE="the two windows never both showed their pages, so nothing was \
focused and the answer is not a reading. The guests, or the page server"
  ;;
"tabs 1 1 1 0 "* | "control 1 1 1 0 "*)
  FAILURE="the shell never focused its window, so there was no active tab \
to name. The shell module"
  ;;
"tabs 1 1 1 1 0 "* | "control 1 1 1 1 0 "*)
  FAILURE="the popup opened and never answered: its tabs.query did not \
return, or its page did not reach the <webview>. The desk's tabs.query, or \
the popup's navigation"
  ;;
"tabs 1 1 1 1 1 0 0 "* | "control 1 1 1 1 1 0 0 "*)
  FAILURE="the popup answered, naming neither window -- the GUARD answer \
line above says what: count-0 is a desk with no active tab, so the element's \
focus never reached the browser (WebViewGuest::Focused) or the lookups do not \
find a guest; an error is the function refusing"
  ;;
"tabs 1 1 1 1 1 0 1 "*)
  FAILURE="the popup named window b with window a focused: the active tab \
does not follow focus -- the last window made, or the focus the element \
reported was not a"
  ;;
"control 1 1 1 1 1 1 0 "*)
  FAILURE="the control named window a with window b focused: the active tab \
is the first made, not the focused one, so the claim's pass was an accident \
of order"
  ;;
# The right window named. What is left is the zoom.
"tabs 1 1 1 1 1 1 0 0 0 0 "* | "control 1 1 1 1 1 0 1 0 0 0 "*)
  FAILURE="the popup named the right window and no window heard a zoom, nor \
did getZoom read one -- the GUARD answer zoom= line says what: an error is \
the desk's tabs.setZoom refusing, or Chrome's own still registered over it"
  ;;
"tabs 1 1 1 1 1 1 0 0 0 1 "* | "control 1 1 1 1 1 0 1 0 0 1 "*)
  FAILURE="getZoom read the zoom back and the named window's element never \
heard it: the guest set it and did not report it (WebViewGuest::ReportZoom, \
WebViewGuestClient.ZoomChanged)"
  ;;
"tabs 1 1 1 1 1 1 0 1 1 "* | "control 1 1 1 1 1 0 1 1 1 "*)
  FAILURE="the zoom reached the other window too: the two are two sites, so \
the desk zoomed every tab, or the windows' pages share a host"
  ;;
"tabs 1 1 1 1 1 1 0 0 1 "*)
  FAILURE="the popup named window a and window b was zoomed: tabs.setZoom \
zoomed a tab other than the one it was given"
  ;;
"control 1 1 1 1 1 0 1 1 0 "*)
  FAILURE="the control named window b and window a was zoomed: tabs.setZoom \
zooms one tab whichever it is asked for, so the claim's zoom was an accident \
of order"
  ;;
"tabs 1 1 1 1 1 1 0 1 0 0 "* | "control 1 1 1 1 1 0 1 0 1 0 "*)
  FAILURE="the named window was zoomed and tabs.getZoom did not read it back \
-- the GUARD answer zoom= line says what it read instead"
  ;;
# The zoom is right. What is left is the frames.
"tabs 1 1 1 1 1 1 0 1 0 1 0 "* | "control 1 1 1 1 1 0 1 0 1 1 0 "*)
  FAILURE="webNavigation.getAllFrames did not list the named tab's page -- \
the GUARD answer frames= line says what it listed: count-0 is a guest with no \
WebNavigationTabObserver (AttachTabHelpers), so no frame has a navigation \
state; no-tab is the lookups not finding the tab"
  ;;
"tabs 1 1 1 1 1 1 0 1 0 1 1 0 "* | "control 1 1 1 1 1 0 1 0 1 1 1 0 "*)
  FAILURE="tabs.detectLanguage was not refused -- the GUARD answer language= \
line says what it answered: RefusedOnDesk does not name it, or Chrome's own is \
still registered over it"
  ;;
# The language is refused. What is left is the group.
"tabs 1 1 1 1 1 1 0 1 0 1 1 1 0 "* | "control 1 1 1 1 1 0 1 0 1 1 1 1 0 "*)
  FAILURE="the tab was not grouped, found by its group and ungrouped -- the \
GUARD answer group= line names the step: an error is a refusal, or Chrome's \
own tabs.group or tabGroups function still registered over the desk's \
(RegisterDeskFunctions); query-count is tabs.query's groupId filter \
(DeskTabMatches); tab-group and ungrouped are the tab object's groupId \
(AmendTab); group-outlived-its-tab is DeskTabGroups keeping an empty group"
  ;;
# The group is right. What is left is the debugger.
"tabs 1 1 1 1 1 1 0 1 0 1 1 1 1 0 "* | "control 1 1 1 1 1 0 1 0 1 1 1 1 1 0 "*)
  FAILURE="chrome.debugger did not read the named tab's address -- the GUARD \
answer debugger= line says what it answered: Cannot access contents of url \
domicile://shell is Chrome's attach checks walking up from the tab into the \
shell that embeds it (patch 0305, domicile_desk::IsDeskTab); detached-… is \
the same walk for the reload's new page, which is not yet the tab's primary \
main frame (OutermostFrameOfTab), and detached-target_closed with the shell \
loaded twice is Page.reload reloading the shell (patch 0309); another address \
is the debugger attached to some other page"
  ;;
# The debugger is right. What is left is the removal.
"tabs 1 1 1 1 1 1 0 1 0 1 1 1 1 1 0 0" | "control 1 1 1 1 1 0 1 0 1 1 1 1 1 1 0 0")
  FAILURE="tabs.query still listed the other window once tabs.remove \
resolved, or the removal failed -- the GUARD answer removed= line says what: \
listed is DeskTabsRemoveFunction answering before the tab is destroyed; \
no-other is tabs.query not listing the other window at all; an error is a \
refusal, or the shell never closed the window (GUARD closed)"
  ;;
*)
  FAILURE="there is no measurement here of any kind ($MEASURED) -- the run did \
not get as far as reading, or ran a leg this guard does not know"
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-webview-tabs: $FAILURE" "$ENGINE_LOG"
echo "the compositor stand-in said:" >&2
tail -20 "$SOCKET_LOG" >&2
echo "the engine's last words ($ENGINE_LOG):" >&2
last_words "$ENGINE_LOG" >&2
echo "what the server was asked for:" >&2
tail -20 "$HTTP_LOG" >&2
exit 1
