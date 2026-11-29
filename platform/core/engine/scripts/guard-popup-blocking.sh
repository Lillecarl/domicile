#!/usr/bin/env bash
# A website page in a profile that blocks popups opens no window without a
# click, nor one the lists' `$popup` rules name, and the shell can open the
# first after all; a profile with popup blocking off, and one with ad
# blocking off, opens both. A page that opens a window on a click and then
# leaves on its own, for an ad the lists' `$popunder` rules name or, hidden,
# for another site, stays, and the shell can send it there after all.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-popup-blocking.sh /build/chromium/src
#
# Headless and software-composited like the other <webview> guards. It reads
# the pages' and the shell's console lines from the engine's log and what the
# page server served, so it needs no pixels and no client.
#
# WHY THIS EXISTS. Chrome's popup blocker asks a PopupBlockerTabHelper no
# <webview> guest has, so it let every window through. MayOpenWindow, from
# ChromeContentBrowserClient::CanCreateWindow (patch 0301), refuses them now,
# and lists each on the page's PagePrivacy, which reaches the element as
# blockedPopups() (popup_blocking.h). The unit tests check the lists' popup
# rules (ad_blocker_unittest.cc); this checks that the patch is in front of a
# page's window.open() at all, that the profile's `block_popups` and ad
# blocking reach it, that a `$popup` rule names no request, and that
# openBlockedPopup() opens the window, with no opener; and that PopupThrottle
# sees the navigations of a page that just opened a window
# (WebViewGuest::AddNewContents' WatchPopup).
#
# The list, a file this guard writes, has `/popad/*$popup` and
# `/punder/*$popunder`. The stand-in
# compositor sends profile `default`, which blocks popups, `allowed`, with
# `block_popups` off, and `off`, with ad blocking off. The shell
# (guard-popup-blocking.js) opens a window in each at 127.0.0.1, whose page,
# with no click, opens 127.0.0.1/opened and localhost/popad/win and loads
# localhost/popad/req.js (guard-popup-blocking-server.py). Asserted, for each
# profile, as noclick listed request, what the shell was told, the window
# opened from /opened and whether it can reach its opener, the engine's
# reasons, and how many of /popad/win the server served:
#
#   the shell page ran           or nothing was set up
#   default: B B L  NA  N  CR 0  both blocked and listed, without a click then
#                                by the lists' rule; the script loaded; the
#                                window the shell opened after all has no
#                                opener; /popad/win was never served
#   allowed: O O L  -   Y  -- 1  the control for the protection: nothing
#                                blocked, both windows opened with an opener
#   off:     O O L  -   Y  -- 1  the control for ad blocking: the same
#
# Two more profiles block popups as default does, and their pages are one
# button the guard clicks through the DevTools protocol. Each opens a window
# and, once it loaded, tries to leave without a click: `popunder` for
# localhost/punder/land, `tabunder` for localhost/landing once the shell hid
# it as a tab behind the window. Asserted, as whether its window opened,
# whether it was still there, the reason the shell was told, the engine's,
# and whether the page landed once the shell sent it after all:
#
#   popunder: O S P P L          the click's window opened, the page stayed,
#                                the `$popunder` rule named it, and "Go there"
#                                took it
#   tabunder: O S T T L          the same, for leaving hidden for another
#                                site
#
# Each is its own control for the other's reason: the popunder's page is
# shown, so it is no tab-under, and the tab-under's address no rule names.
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
  annotate "guard-popup-blocking: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-popup-blocking-broker}"
CONTROL="${CONTROL:-/tmp/domicile-popup-blocking-control}"
PROFILE="${PROFILE:-/tmp/domicile-popup-blocking-profile}"
LIST="${LIST:-/tmp/domicile-popup-blocking-list.txt}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-popup-blocking-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-popup-blocking-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-popup-blocking-http.log}"
INPUT_LOG="${INPUT_LOG:-/tmp/domicile-popup-blocking-input.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"
# Without a size the headless window's viewport is empty, so the <webview>s
# are out of it.
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$LIST"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-popup-blocking: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-popup-blocking: no python3, which serves the pages and the compositor's end of the socket"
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

# 1. The list, as a path: a guard fetches nothing from the internet. Its `$` is
#    the rule's own, not the shell's.
# shellcheck disable=SC2016
printf '%s\n' '! a list for guard-popup-blocking.sh' '/popad/*$popup' \
  '/punder/*$popunder' >"$LIST"

# 2. The pages, on their own server like every <webview> guard's: `crux`
#    reaches no arbitrary host.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-popup-blocking-server.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-popup-blocking: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-popup-blocking: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 3. The compositor's end, with the profiles and the list.
PROFILES="{\"profiles\": [\
{\"id\": \"default\", \"name\": \"Default\", \"color\": \"#0d9488\", \
\"private\": false, \"extensions\": null}, \
{\"id\": \"allowed\", \"name\": \"Allowed\", \"color\": \"#2563eb\", \
\"private\": false, \"extensions\": null, \
\"protections\": {\"block_popups\": false}}, \
{\"id\": \"off\", \"name\": \"Off\", \"color\": \"#d97706\", \
\"private\": false, \"extensions\": null, \
\"protections\": {\"block_ads_and_trackers\": \"off\"}}, \
{\"id\": \"popunder\", \"name\": \"Popunder\", \"color\": \"#dc2626\", \
\"private\": false, \"extensions\": null}, \
{\"id\": \"tabunder\", \"name\": \"Tab-under\", \"color\": \"#7c3aed\", \
\"private\": false, \"extensions\": null}, \
{\"id\": \"private\", \"name\": \"Private\", \"color\": \"#a78bfa\", \
\"private\": true, \"extensions\": null}], \
\"default_profile\": \"default\", \"default_private_profile\": \"private\", \
\"sites\": {}, \"block_lists\": [\"$LIST\"], \"block_rules\": []}"
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --browser-profiles "$PROFILES" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-popup-blocking: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 4. The engine. The address goes last: it is a URL, whose own `:` and `/` are
#    encoded out of the shell's query. `web_view_guest` at 1 says what the
#    shell asked of each window, for the failure's log.
PAGE="http%3A%2F%2F127.0.0.1%3A$PORT%2Fpage"
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --window-size="$WIDTH,$HEIGHT" \
  --app="domicile://shell/?profiles=popunder,tabunder,default,allowed,off&page=$PAGE" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-popup-blocking.js" \
  --domicile-control-socket="$CONTROL" \
  --remote-debugging-port=0 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 --vmodule="domicile_ad_blocking=1,web_view_guest=1" \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# 5. Wait for each profile's window from /opened to say it loaded, default's
#    only once the shell opened it after all, and for the pages to click.
TRIES=$((FOR_SECONDS * 4))
for _ in $(seq 1 "$TRIES"); do
  [ "$(grep -c "GUARD opened as=[a-z]* what=noclick" "$ENGINE_LOG" 2>/dev/null)" -ge 3 ] &&
    [ "$(grep -c "GUARD popups as=" "$ENGINE_LOG" 2>/dev/null)" -ge 3 ] &&
    [ "$(grep -c "GUARD under-ready as=" "$ENGINE_LOG" 2>/dev/null)" -ge 2 ] &&
    [ "$(grep -c "GUARD target as=" "$ENGINE_LOG" 2>/dev/null)" -ge 2 ] && break
  sleep 0.25
done

# 6. Click the popunder's and the tab-under's pages, in the middle of each,
#    as the shell drew them. Hit testing uses submitted compositor frames, so
#    give the pages a moment to draw first.
DEBUG_PORT="$(devtools_port "$PROFILE" 40)" || DEBUG_PORT=""
: >"$INPUT_LOG"
sleep 3
for as in popunder tabunder; do
  AT="$(sed -n "s/.*GUARD target as=$as x=\([0-9]*\) y=\([0-9]*\).*/\1 \2/p" "$ENGINE_LOG" | head -1)"
  if [ -z "$DEBUG_PORT" ] || [ -z "$AT" ]; then
    echo "no click on $as: no debugging port ($DEBUG_PORT) or target ($AT)" >>"$INPUT_LOG"
    continue
  fi
  # shellcheck disable=SC2086 # AT is two numbers
  set -- $AT
  python3 "$SCRIPTS/guard-webview-click-mouse.py" \
    --port "$DEBUG_PORT" --x "$1" --y "$2" >>"$INPUT_LOG" 2>&1 ||
    echo "the click on $as could not be driven" >>"$INPUT_LOG"
done

# 7. Wait for the shell to read that both stayed, and for both to land where
#    it sent them after all.
for _ in $(seq 1 $((30 * 4))); do
  [ "$(grep -c "GUARD landed as=" "$ENGINE_LOG" 2>/dev/null)" -ge 2 ] &&
    [ "$(grep -c "GUARD stayed as=" "$ENGINE_LOG" 2>/dev/null)" -ge 2 ] && break
  sleep 0.25
done
# A window opened late, or a second report, would change the reading.
sleep 2

# Whether the shell ran; then for default, allowed and off: whether
# window.open() returned a window for the no-click and the listed address (O
# opened, B blocked) and whether the listed script Loaded or was Blocked;
# the reasons the shell was told, oldest first, as N noClick, A adPopup, P
# popunder, T tabUnder, or `-` for none; whether /opened's window could
# reach its opener (Y, N, or ? if it never loaded); the engine's reasons for
# that profile's addresses, C without a click and R the lists' rule, `--` for
# none; and how many of /popad/win the server served.
READ="$(awk '
  /GUARD shell-loaded/ { shell = 1 }
  match($0, /GUARD popups as=[a-z0-9-]+ noclick=[a-z]+ listed=[a-z]+ request=[a-z]+/) {
    n = split(substr($0, RSTART + 13, RLENGTH - 13), f, / /)
    split(f[1], a, /=/)
    for (i = 2; i <= n; i++) {
      split(f[i], kv, /=/)
      did[a[2] SUBSEP kv[1]] = kv[2]
    }
  }
  match($0, /GUARD blocked as=[a-z0-9-]+ reasons=[A-Za-z,]+/) {
    split(substr($0, RSTART + 14, RLENGTH - 14), f, / /)
    split(f[1], a, /=/)
    split(f[2], r, /=/)
    # The longest list: it shrinks once the shell opens one.
    if (length(r[2]) > length(told[a[2]])) told[a[2]] = r[2]
  }
  match($0, /GUARD opened as=[a-z0-9-]+ what=noclick opener=[a-z]+/) {
    split(substr($0, RSTART + 13, RLENGTH - 13), f, / /)
    split(f[1], a, /=/)
    split(f[3], o, /=/)
    opener[a[2]] = o[2]
  }
  match($0, /domicile: popup blocking stopped [^ ]*as=[a-z0-9-]+/) {
    who = substr($0, RSTART, RLENGTH)
    sub(/.*as=/, "", who)
    if ($0 ~ /without a click/) why[who] = why[who] "C"
    else if ($0 ~ /\$popup rules/) why[who] = why[who] "R"
    else if ($0 ~ /\$popunder rules/) why[who] = why[who] "P"
    else if ($0 ~ /left for another site/) why[who] = why[who] "T"
    else why[who] = why[who] "?"
  }
  match($0, /GUARD stayed as=[a-z]+ url=[^ ",]+/) {
    split(substr($0, RSTART + 13, RLENGTH - 13), f, / /)
    split(f[1], a, /=/)
    url = substr(f[2], 5)
    stayed[a[2]] = url ~ ("/page\\?as=" a[2] "$") ? "S" : "M"
  }
  match($0, /GUARD under as=[a-z]+ win=[a-z]+/) {
    split(substr($0, RSTART + 12, RLENGTH - 12), f, / /)
    split(f[1], a, /=/)
    split(f[2], w, /=/)
    under[a[2]] = w[2]
  }
  match($0, /GUARD landed as=[a-z]+/) {
    who = substr($0, RSTART + 16, RLENGTH - 16)
    landed[who] = 1
  }
  match($0, /^GUARD served as=[a-z0-9-]+ what=listed$/) {
    split(substr($0, 14), f, /[ =]/)
    served[f[2]]++
  }
  function letter(how) {
    return how == "opened" ? "O" : how == "blocked" ? "B" : \
      how == "loaded" ? "L" : "?"
  }
  function reasons(as,   out, n, r, i) {
    if (!(as in told)) return "-"
    n = split(told[as], r, /,/)
    out = ""
    for (i = 1; i <= n; i++) {
      out = out (r[i] == "noClick" ? "N" : r[i] == "adPopup" ? "A" : \
        r[i] == "popunder" ? "P" : r[i] == "tabUnder" ? "T" : "?")
    }
    return out
  }
  function profile(as) {
    return letter(did[as SUBSEP "noclick"]) letter(did[as SUBSEP "listed"]) \
      letter(did[as SUBSEP "request"]) " " reasons(as) " " \
      (opener[as] == "yes" ? "Y" : opener[as] == "no" ? "N" : "?") " " \
      (as in why ? why[as] : "--") " " (served[as] + 0)
  }
  function left(as,   w) {
    # Test `in` before reading: reading under[as] would make it so.
    w = (as in under) ? under[as] : ""
    return (w == "opened" ? "O" : w == "blocked" ? "B" : "?") \
      " " ((as in stayed) ? stayed[as] : "?") " " reasons(as) " " \
      (as in why ? why[as] : "-") " " (landed[as] ? "L" : "?")
  }
  END {
    printf "%d %s | %s | %s | %s | %s\n", shell, profile("default"),
      profile("allowed"), profile("off"), left("popunder"), left("tabunder")
  }' "$ENGINE_LOG" "$HTTP_LOG" 2>/dev/null)"

echo
echo "measured: $READ"
echo "  (shell, then default, allowed and off, each as noclick listed request,"
echo "   the reasons the shell was told, whether /opened reached its opener,"
echo "   the engine's reasons, and how many of /popad/win were served;"
echo "   then popunder and tabunder, each as whether its window opened, whether"
echo "   it stayed, the reasons the shell was told and the engine's, and whether"
echo "   it landed once the shell sent it)"

DEFAULT="${READ#* }"
DEFAULT="${DEFAULT%% | *}"
REST="${READ#* | }"
ALLOWED="${REST%% | *}"
REST="${REST#* | }"
OFF="${REST%% | *}"
REST="${REST#* | }"
POPUNDER="${REST%% | *}"
TABUNDER="${REST#* | }"

# Which end to blame.
FAILURE=""
PASSED=""
case "$READ" in
"1 BBL NA N CR 0 | OOL - Y -- 1 | OOL - Y -- 1 | "*)
  case "$POPUNDER | $TABUNDER" in
  "O S P P L | O S T T L")
  PASSED="popup blocking reached a website's page: in the default profile \
window.open() returned null for a window opened without a click and for one \
the lists' \$popup rule names, the engine said why for each, the shell was \
told both, oldest first, and the one it opened after all loaded with no \
opener; the listed window's page was never served and the rule blocked no \
request; with block_popups off, and with ad blocking off, both opened, with \
their opener; a page that opened a window on a click and then left on its own \
stayed, for an ad the \$popunder rule names while shown and for another site \
while hidden, the shell was told each, and Go there took it"
    ;;
  "B"* | *" | B"*)
    FAILURE="A CLICK'S WINDOW WAS REFUSED ($POPUNDER | $TABUNDER): \
MayOpenWindow refuses a window opened with a click, which every site's \
sign-in and share buttons need (the user_gesture CanCreateWindow passes)"
    ;;
  "? "* | *" | ? "*)
    FAILURE="a page the guard clicked never tried to leave \
($POPUNDER | $TABUNDER): the click never reached it (see $INPUT_LOG), or its \
window never loaded, or the tab-under's page was never hidden (GUARD hid)"
    ;;
  ?" M "* | *" | "?" M "*)
    FAILURE="A PAGE LEFT ALTHOUGH ITS NAVIGATION WAS LISTED AS STOPPED \
($POPUNDER | $TABUNDER): PopupThrottle blocked it after the request had \
gone, or something navigated the page again"
    ;;
  "O S - "*)
    FAILURE="A POPUNDER LEFT FOR AN AD THE LISTS NAME, OR WAS STOPPED \
UNTOLD ($POPUNDER): PopupThrottle never saw the opener's navigation \
(WatchPopup in WebViewGuest::AddNewContents, PopupOpener), or \
BlocksPopunder never matched it against the window's page (the popunder \
engine, split_popup_rules)"
    ;;
  *" | O S - "*)
    FAILURE="A HIDDEN PAGE LEFT FOR ANOTHER SITE RIGHT AFTER OPENING A \
WINDOW ($TABUNDER): PopupThrottle took it for shown (GetVisibility), for \
the same site, or for the user's"
    ;;
  "O S P P ? | "* | *" | O S T T ?")
    FAILURE="the shell's Go there never took the page where it tried to go \
($POPUNDER | $TABUNDER): OpenBlockedPopup's LoadURLWithParams, or \
PopupThrottle stopped the shell's own navigation"
    ;;
  *)
    FAILURE="a popunder or tab-under reading this guard can't place \
($POPUNDER | $TABUNDER): each must be told and logged as its own reason"
    ;;
  esac
  ;;
"0 "*)
  FAILURE="the shell page never ran, so nothing here was set up: the module \
did not load, or it threw, and the engine log has its console"
  ;;
*)
  case "$DEFAULT" in
  "??? "*)
    FAILURE="the default profile's page never said what its windows did \
($DEFAULT): openBrowserWindow opened no window in it, or its script threw"
    ;;
  O*)
    FAILURE="A WINDOW OPENED WITHOUT A CLICK WAS LET THROUGH ($DEFAULT): \
MayOpenWindow is not in front of CanCreateWindow (patch 0301), the page is \
not taken for a website's (BlockingPrivacyOf, is_app_page), or the profile's \
domicile.popups.block never reached it (ApplyProtections, ProfileProtection)"
    ;;
  ?O*)
    FAILURE="A WINDOW THE LISTS' \$popup RULE NAMES WAS LET THROUGH \
($DEFAULT): the rule never reached the popup engine (split_popup_rules, \
FilterEngine::check_popup) or AdBlocker::BlocksPopup never asked it, while \
the window opened without a click was refused"
    ;;
  ??B*)
    FAILURE="THE LISTS' \$popup RULE BLOCKED A REQUEST ($DEFAULT): \
split_popup_rules left the rule in the requests' engine, so a popup rule \
blocks a page's scripts"
    ;;
  "BBL "?" "*)
    FAILURE="the shell was told of one blocked window, not both \
($DEFAULT): PagePrivacy::AddBlockedPopup lost one, or the element's \
SitePrivacyChanged never carried blocked_popups"
    ;;
  "BBL - "*)
    FAILURE="THE SHELL WAS NEVER TOLD WHAT WAS BLOCKED ($DEFAULT): \
AddBlockedPopup never reports (Changed), WebViewGuest::ReportSitePrivacy \
leaves blocked_popups out, or blockedPopups() lists nothing"
    ;;
  "BBL AN "*)
    FAILURE="the shell was told the windows newest first, or with each \
other's reasons ($DEFAULT): the list is oldest first, and the no-click one \
opened first"
    ;;
  "BBL NA ? "*)
    FAILURE="THE WINDOW THE SHELL OPENED AFTER ALL NEVER LOADED ($DEFAULT): \
openBlockedPopup never reached WebViewGuest::OpenBlockedPopup, \
TakeBlockedPopup found no such id, or ReportNewWindow opened nothing"
    ;;
  "BBL NA Y "*)
    FAILURE="the window the shell opened after all can reach the page that \
asked for it ($DEFAULT): OpenBlockedPopup must open it as the user, with no \
opener (ReportNewWindow)"
    ;;
  "BBL NA N "[!C]*|"BBL NA N "?[!R]*)
    FAILURE="the engine gave other reasons than the shell was told \
($DEFAULT): its log line's reason (ReasonName) and the list's disagree"
    ;;
  "BBL NA N CR "[1-9]*)
    FAILURE="the listed window was blocked and its page was served all the \
same ($DEFAULT): something opened it after window.open() returned null"
    ;;
  *)
    case "$ALLOWED" in
    B* | ?B*)
      FAILURE="WITH block_popups OFF A WINDOW WAS STILL BLOCKED ($ALLOWED): \
the profile's protection never reached the page (ProfileProtection, \
kBlockPopupsPref), so the default profile's blocks prove nothing"
      ;;
    *)
      FAILURE="the controls did not open both windows, with their opener and \
nothing blocked (allowed $ALLOWED, off $OFF): with ad blocking off popup \
blocking must be off too (PagePrivacy::IsOnFor), and a window the page opens \
must reach its opener, or the default profile's reading proves nothing"
      ;;
    esac
    ;;
  esac
  ;;
esac

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-popup-blocking: $FAILURE" "$ENGINE_LOG"
echo "the compositor stand-in said:" >&2
tail -20 "$SOCKET_LOG" >&2
echo "the page server said:" >&2
tail -20 "$HTTP_LOG" >&2
echo "the shell's and the pages' steps, and popup blocking's, in order:" >&2
grep -E "GUARD |domicile: popup blocking|domicile: the shell opened|domicile: opened a browser window" "$ENGINE_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
