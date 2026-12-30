#!/usr/bin/env bash
# Tests how `guard-site-privacy.sh` reads the engine's log and which results
# it passes.
#
# Runs the guard's own reading and verdict blocks, not copies. Key cases:
#
#   - Off for a's window, then the site in both, then back, each read back
#     right, passes.
#   - A window's setting that reaches the other window fails.
#   - Pages blocked right but read back wrong fails, and names the report.
#   - Link tracking kept for a's window, then both protections off for the
#     site, then back, each reaching the right pages and read back right,
#     passes; a page that missed one, or a device still hidden, fails.
#   - Beacons a page sends each time it is left, one or more blocked as that
#     page's and left out of the next page's count, pass; ones checked or
#     counted as the next page's fail.
#   - The Settings app's changes, the mode's and then a protection's, listed
#     and cleared from the command socket and reported to the open page,
#     pass; a wrong list or no report fails.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-site-privacy.sh"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

READING="$(awk '/^READ="\$\(awk/,/"\$ENGINE_LOG" 2>\/dev\/null\)"$/' "$GUARD")"
BLOCK="$(awk '/^FAILURE=""$/,/^fi$/' "$GUARD")"
[ -n "$READING" ] && [ -n "$BLOCK" ] || {
  echo "no reading or verdict block in $GUARD — its markers moved. Fix this test with it." >&2
  exit 1
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
expect() {
  local what="$1" want="$2" got="$3"
  if [ "$got" = "$want" ]; then
    printf '  ok    %s\n' "$what"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$what" "$want" "$got"
    FAILED=$((FAILED + 1))
  fi
}

# The command socket's answers, one line per argument, for the next `reads`.
answers() { # lines...
  : >"$WORK/answers.log"
  for line in "$@"; do
    printf 'SETTINGS %s\n' "$line" >>"$WORK/answers.log"
  done
}

# The page server's log: each beacon it was sent, as `as what`.
served() { # beacons...
  : >"$WORK/http.log"
  for beacon in "$@"; do
    printf 'GUARD served as=%s what=%s\n' $beacon >>"$WORK/http.log"
  done
}
served

# The engine's log, one console line per argument, or a beacon it blocked, as
# `blocked as what`.
reads() { # lines...
  : >"$WORK/engine.log"
  for line in "$@"; do
    case "$line" in
    blocked\ *)
      printf '[1:1:VERBOSE1:x.cc(9)] domicile: ad blocking: blocked a ping request for http://localhost:9/ads/%s?as=%s from http://127.0.0.1:9/leaving?as=%s (standard)\n' \
        "${line##* }" $(cut -d' ' -f2 <<<"$line") $(cut -d' ' -f2 <<<"$line") >>"$WORK/engine.log"
      ;;
    *)
      printf '[1:1:INFO:CONSOLE(7)] "GUARD %s", source: domicile://shell/x.js (7)\n' "$line" >>"$WORK/engine.log"
      ;;
    esac
  done
  (
    ENGINE_LOG="$WORK/engine.log"
    HTTP_LOG="$WORK/http.log"
    ANSWERS="$WORK/answers.log"
    touch "$ANSWERS"
    eval "$READING"
    echo "$READ"
  )
}

verdict() { # $1 MEASURED
  (
    MEASURED="$1"
    ANSWERS="$WORK/answers.log"
    eval "$BLOCK"
    if [ -n "$PASSED" ]; then
      echo "pass"
    elif [ -n "$FAILURE" ]; then
      echo "fail"
    else
      echo "neither"
    fi
  )
}

says() { # $1 MEASURED, $2 what the sentence must contain
  case "$(
    MEASURED="$1"
    ANSWERS="$WORK/answers.log"
    eval "$BLOCK"
    echo "$FAILURE"
  )" in
  *"$2"*) echo yes ;;
  *) echo no ;;
  esac
}

blocked() { echo "ads as=$1 third=blocked first=loaded mine=blocked allowed=loaded ok=loaded"; }
loaded() { echo "ads as=$1 third=loaded first=loaded mine=loaded allowed=loaded ok=loaded"; }
read_() { # step view mode for blocked
  echo "privacy step=$1 view=$2 site=127.0.0.1 mode=$3 for=$4 blocked=$5"
}
cleaned() { echo "landed as=$1 keep=kept fbclid=dropped utm_source=kept"; }
kept() { echo "landed as=$1 keep=kept fbclid=kept utm_source=kept"; }
device() { # as, then the canvas, image and audio it read
  echo "device as=$1 cores=4 canvas=$2 canvas_again=$2 image=$3 audio=$4"
}
protected() { # step view links device
  echo "privacy protections step=$1 view=$2 site=localhost links=$3 device=$4"
}

TOLD="standard/profile/3 off/window/0 standard/profile/3 off/site/0 off/site/0 standard/profile/3"
ADS="1 1 BLBLL LLLLL BLBLL LLLLL LLLLL BLBLL 127.0.0.1 $TOLD"
PROTECTED_TOLD="off/window,on/profile on/profile,on/profile off/site,off/site on/profile,on/profile"
LANDED="KKK KDK KKK KDK localhost $PROTECTED_TOLD CCC TTT"
LEFT="SB SB standard/profile/0 off/site/0"
LATER="strict/site/on/profile,standard/profile/on/profile,standard/profile/off/site,standard/profile/on/profile"
SETTINGS_OK="set default:localhost:strict set none set default:localhost:-:remove_tracking_from_links=off set none $LATER"
PASS="$ADS $LANDED $LEFT $SETTINGS_OK"
NO_LANDED="??? ??? ??? ??? ? ? ? ? ? ??? ???"
NO_LEFT="?? ?? ? ?"
NO_SETTINGS="? ? ? ? ? ? ? ? ?"

echo "reading the log"
answers set1=set list1=default:localhost:strict set2=set list2=none \
  set3=set list3=default:localhost:-:remove_tracking_from_links=off \
  set4=set list4=none
served "a10-1 own-last" "a10-2 own-last" "a10-2 third-last" "a11-1 own-last" "a11-2 own-last" "a11-1 third-last"
expect "every step as set" "$PASS" \
  "$(reads shell-loaded \
    "$(blocked a1)" "$(read_ 1 a standard profile 3)" \
    "$(loaded a2)" "$(read_ 2 a off window 0)" \
    "$(blocked b1)" "$(read_ 3 b standard profile 3)" \
    "$(loaded a3)" "$(read_ 4 a off site 0)" \
    "$(loaded b2)" "$(read_ 4 b off site 0)" \
    "$(blocked b3)" "$(read_ 5 b standard profile 3)" \
    "$(kept a6)" "$(device a6 f1 e1 0.25)" \
    "$(protected 6 a off/window on/profile)" \
    "$(cleaned b7)" "$(device b7 f1 e1 0.25)" \
    "$(protected 7 b on/profile on/profile)" \
    "$(kept b8)" "$(device b8 ab cd 0.5)" \
    "$(protected 8 b off/site off/site)" \
    "$(cleaned b9)" "$(device b9 f1 e1 0.25)" \
    "$(protected 9 b on/profile on/profile)" \
    "$(read_ 10 a standard profile 0)" "blocked a10-1 third-last" \
    "blocked a11-2 third-last" "$(read_ 11 a off site 0)" \
    "privacy done" \
    "privacy later view=b mode=strict for=site links=on/profile" \
    "privacy later view=b mode=strict for=site links=on/profile" \
    "privacy later view=b mode=standard for=profile links=on/profile" \
    "privacy later view=b mode=standard for=profile links=off/site" \
    "privacy later view=b mode=standard for=profile links=on/profile")"
answers
served "a10-1 own-last" "a10-1 third-last" "a10-2 own-last" "a10-2 third-last"
expect "beacons that all got past, and one of the page's own blocked" "BS" \
  "$(reads "blocked a10-2 own-last" | cut -d' ' -f27)"
served
expect "a shell that never finished" "1 0 BLBLL ????? ????? ????? ????? ????? 127.0.0.1 standard/profile/3 ? ? ? ? ? $NO_LANDED $NO_LEFT $NO_SETTINGS" \
  "$(reads shell-loaded "$(blocked a1)" "$(read_ 1 a standard profile 3)")"
expect "an empty log reads nothing" "0 0 ????? ????? ????? ????? ????? ????? ? ? ? ? ? ? ? $NO_LANDED $NO_LEFT $NO_SETTINGS" "$(reads)"

echo
echo "the verdict"
expect "every step as set is the pass" "pass" "$(verdict "$PASS")"
expect "a shell that never ran is a failure" "fail" \
  "$(verdict "0 0 ????? ????? ????? ????? ????? ????? ? ? ? ? ? ? ? $NO_LANDED $NO_LEFT $NO_SETTINGS")"
expect "a shell that never finished is a failure" "fail" \
  "$(verdict "1 0 BLBLL ????? ????? ????? ????? ????? 127.0.0.1 standard/profile/3 ? ? ? ? ? $NO_LANDED $NO_LEFT $NO_SETTINGS")"
expect "a window still blocked once off is a failure" "fail" \
  "$(verdict "1 1 BLBLL BLBLL BLBLL LLLLL LLLLL BLBLL 127.0.0.1 $TOLD $LANDED $LEFT $SETTINGS_OK")"
expect "and names the window's setting" "yes" \
  "$(says "1 1 BLBLL BLBLL BLBLL LLLLL LLLLL BLBLL 127.0.0.1 $TOLD $LANDED $LEFT $SETTINGS_OK" "SetAdBlockingForWindow")"
expect "a window's setting in another window is a failure" "fail" \
  "$(verdict "1 1 BLBLL LLLLL LLLLL LLLLL LLLLL BLBLL 127.0.0.1 $TOLD $LANDED $LEFT $SETTINGS_OK")"
expect "and says so" "yes" \
  "$(says "1 1 BLBLL LLLLL LLLLL LLLLL LLLLL BLBLL 127.0.0.1 $TOLD $LANDED $LEFT $SETTINGS_OK" "REACHED ANOTHER WINDOW")"
expect "the site's setting missing a window is a failure" "fail" \
  "$(verdict "1 1 BLBLL LLLLL BLBLL LLLLL BLBLL BLBLL 127.0.0.1 $TOLD $LANDED $LEFT $SETTINGS_OK")"
expect "a site's setting that stays once cleared is a failure" "fail" \
  "$(verdict "1 1 BLBLL LLLLL BLBLL LLLLL LLLLL LLLLL 127.0.0.1 $TOLD $LANDED $LEFT $SETTINGS_OK")"
expect "a page blocked right but read back wrong is a failure" "fail" \
  "$(verdict "1 1 BLBLL LLLLL BLBLL LLLLL LLLLL BLBLL 127.0.0.1 standard/profile/3 off/site/0 standard/profile/3 off/site/0 off/site/0 standard/profile/3 $LANDED $LEFT $SETTINGS_OK")"
expect "and names the report" "yes" \
  "$(says "1 1 BLBLL LLLLL BLBLL LLLLL LLLLL BLBLL 127.0.0.1 standard/profile/0 off/window/0 standard/profile/3 off/site/0 off/site/0 standard/profile/3 $LANDED $LEFT $SETTINGS_OK" "SitePrivacyChanged")"

expect "a window's tracking kept that never reached its page is a failure" "yes" \
  "$(says "$ADS KDK KDK KKK KDK localhost $PROTECTED_TOLD CCC TTT $LEFT $SETTINGS_OK" "SetProtectionForWindow")"
expect "a window's tracking kept in another window is a failure" "yes" \
  "$(says "$ADS KKK KKK KKK KDK localhost $PROTECTED_TOLD CCC TTT $LEFT $SETTINGS_OK" "REACHED ANOTHER WINDOW")"
expect "a site's tracking kept that missed another window is a failure" "yes" \
  "$(says "$ADS KKK KDK KDK KDK localhost $PROTECTED_TOLD CCC TTT $LEFT $SETTINGS_OK" "SetProtectionForSite")"
expect "a device still hidden once the site's hiding is off is a failure" "yes" \
  "$(says "$ADS KKK KDK KKK KDK localhost $PROTECTED_TOLD TTT TTT $LEFT $SETTINGS_OK" "STILL HIDDEN")"
expect "a device read changed in one of three is still hidden" "fail" \
  "$(verdict "$ADS KKK KDK KKK KDK localhost $PROTECTED_TOLD CTC TTT $LEFT $SETTINGS_OK")"
expect "a site's protections that stay once cleared are a failure" "yes" \
  "$(says "$ADS KKK KDK KKK KDK localhost $PROTECTED_TOLD CCC CCC $LEFT $SETTINGS_OK" "SetSiteProtection")"
expect "protections that worked but were read back wrong are a failure" "yes" \
  "$(says "$ADS KKK KDK KKK KDK localhost off/window,on/profile on/profile,on/profile off/site,on/profile on/profile,on/profile CCC TTT $LEFT $SETTINGS_OK" "reports the wrong protections")"

expect "a page's own beacon blocked as the next page's is a failure" "yes" \
  "$(says "$ADS $LANDED BS SS standard/profile/1 off/site/0 $SETTINGS_OK" "CHECKED AS THE NEXT PAGE'S")"
expect "a beacon let through in the next page's mode is a failure" "yes" \
  "$(says "$ADS $LANDED SB SS standard/profile/0 off/site/0 $SETTINGS_OK" "CHECKED AS THE NEXT PAGE'S")"
expect "a beacon blocked and counted on the next page is a failure" "yes" \
  "$(says "$ADS $LANDED SB SB standard/profile/1 off/site/0 $SETTINGS_OK" "PAGE BEFORE")"

expect "a refused change from Settings is a failure" "yes" \
  "$(says "$ADS $LANDED $LEFT refused ? ? ? ? ? ? ? ?" "REFUSED A SITE'S PRIVACY")"
expect "a refused protection from Settings is a failure" "yes" \
  "$(says "$ADS $LANDED $LEFT set default:localhost:strict set none refused none set none $LATER" "REFUSED A SITE'S PRIVACY")"
expect "a list without the site is a failure" "yes" \
  "$(says "$ADS $LANDED $LEFT set none set none set default:localhost:-:remove_tracking_from_links=off set none $LATER" "list of sites was wrong")"
expect "a list without the site's protection is a failure" "yes" \
  "$(says "$ADS $LANDED $LEFT set default:localhost:strict set none set none set none $LATER" "list of sites was wrong")"
expect "a change the open page never heard is a failure" "yes" \
  "$(says "$ADS $LANDED $LEFT set default:localhost:strict set none set default:localhost:-:remove_tracking_from_links=off set none ?" "did not reach the open page")"
expect "a protection the open page never heard is a failure" "yes" \
  "$(says "$ADS $LANDED $LEFT set default:localhost:strict set none set default:localhost:-:remove_tracking_from_links=off set none strict/site/on/profile,standard/profile/on/profile" "did not reach the open page")"

echo
if [ "$FAILED" -eq 0 ]; then
  echo "the site-privacy guard reads its log and blames the right end"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
