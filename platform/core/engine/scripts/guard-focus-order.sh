#!/usr/bin/env bash
# The engine run behind the focus-order guards: where a key goes after a press
# moves the focus between a native window and a browser window's page.
#
#   guard-focus-order.sh /build/chromium/src app-then-key
#   guard-focus-order.sh /build/chromium/src page-then-key
#   guard-focus-order.sh /build/chromium/src stale-app
#   guard-focus-order.sh /build/chromium/src touch-scroll
#   guard-focus-order.sh /build/chromium/src chrome-button
#   guard-focus-order.sh /build/chromium/src field-keeps
#   guard-focus-order.sh /build/chromium/src locked-page
#   guard-focus-order.sh /build/chromium/src overlay-keeps
#   guard-focus-order.sh /build/chromium/src popup-key
#   guard-focus-order.sh /build/chromium/src stale-request
#   guard-focus-order.sh /build/chromium/src inhibited-chord
#
# guard-focus-app-then-key.sh, guard-focus-page-then-key.sh,
# guard-focus-stale-app.sh, guard-focus-app-gone.sh,
# guard-focus-release-then-key.sh, guard-focus-touch-scroll.sh,
# guard-focus-chrome-button.sh, guard-focus-field-keeps.sh,
# guard-focus-locked-page.sh, guard-focus-overlay-keeps.sh,
# guard-focus-popup-key.sh, guard-focus-stale-request.sh and
# guard-focus-inhibited-chord.sh call this; their
# headers say what each case asserts and what its control is. NEGATIVE=1 runs
# the control. BUSY_MS sets how long the shell takes to answer a press (300
# when not set).
#
# The shell is guard-focus-order.js, the input is guard-focus-order-drive.py,
# and the compositor's end of the control socket is the stand-in
# guard-app-routes-input-compositor.py, which logs every key the engine
# forwards to a native window. Headless, with no client.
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
CASE="${2:-}"
NAME="guard-focus-$CASE"
if [ -z "$CHROMIUM" ]; then
  annotate "$NAME: no path to chromium/src was given"
  exit 1
fi
case "$CASE" in
  app-then-key | page-then-key | stale-app | app-gone | release-then-key | touch-scroll | chrome-button | field-keeps | locked-page | overlay-keeps | popup-key | stale-request | inhibited-chord) ;;
  *)
    annotate "guard-focus-order: no case named '$CASE'"
    exit 2
    ;;
esac

NEGATIVE="${NEGATIVE:-0}"
WHICH=""
[ "$NEGATIVE" = "1" ] && WHICH="-negative"

# SWEEP lists delays: one engine run per delay, each as BUSY_MS. A skip (77)
# stays a skip unless a run failed.
if [ -n "${SWEEP:-}" ]; then
  STATUS=0
  for BUSY_MS in $SWEEP; do
    echo "the shell answers a press $BUSY_MS ms late:"
    SWEEP="" BUSY_MS="$BUSY_MS" "$0" "$CHROMIUM" "$CASE"
    case $? in
      0) ;;
      77) [ "$STATUS" = 0 ] && STATUS=77 ;;
      *) STATUS=1 ;;
    esac
  done
  exit "$STATUS"
fi

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
STEM="/tmp/domicile-focus-$CASE$WHICH${BUSY_MS:+-$BUSY_MS}"
BROKER="${BROKER:-$STEM-broker}"
CONTROL="${CONTROL:-$STEM-control}"
PROFILE="${PROFILE:-$STEM-profile}"
ENGINE_LOG="${ENGINE_LOG:-$STEM-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-$STEM-socket.log}"
HTTP_LOG="${HTTP_LOG:-$STEM-http.log}"
DRIVE_LOG="${DRIVE_LOG:-$STEM-drive.log}"
FOR_SECONDS="${FOR_SECONDS:-90}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "$NAME: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "$NAME: no python3, which serves the page, stands in for the compositor and drives the input"
  exit 77
}

fresh_broker
rm -f "$CONTROL" "$ENGINE_LOG" "$SOCKET_LOG" "$HTTP_LOG" "$DRIVE_LOG"
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# Only page-then-key rounds the page's corners: its press must wait on the
# shell's renderer.
ROUND=0
[ "$CASE" = "page-then-key" ] && ROUND=1
# Only inhibited-chord grabs chords, and only its positive run has `term`
# hold a shortcuts inhibitor.
CHORDS=0
STAND_IN=()
if [ "$CASE" = "inhibited-chord" ]; then
  CHORDS=1
  STAND_IN+=(--keys)
  [ "$NEGATIVE" != "1" ] && STAND_IN+=(--inhibit)
fi

python3 "$SCRIPTS/guard-webview-guest-page.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "$NAME: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "$NAME: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

python3 "$SCRIPTS/guard-app-routes-input-compositor.py" --socket "$CONTROL" \
  "${STAND_IN[@]}" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "$NAME: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?busy=${BUSY_MS:-300}&round=$ROUND&chords=$CHORDS&src=http://127.0.0.1:$PORT/page" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-focus-order.js" \
  --domicile-control-socket="$CONTROL" \
  --remote-debugging-port=0 \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --window-size=1024,768 \
  --enable-logging=stderr --log-level=0 --vmodule=desk_focus_owner=1,domicile_focus_owner=1 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

TRIES=$((FOR_SECONDS * 4))
wait_for_line "$TRIES" "GUARD ready" "$ENGINE_LOG" || {
  annotate_from "$NAME: the shell never had both windows, so there was nothing to press" "$ENGINE_LOG"
  last_words "$ENGINE_LOG" >&2
  exit 1
}
DEBUG_PORT="$(devtools_port "$PROFILE" "$TRIES")" || {
  annotate_from "$NAME: the engine never said which debugging port it took" "$ENGINE_LOG"
  exit 1
}

DRIVE=(--port "$DEBUG_PORT" --case "$CASE")
if [ "$CASE" = "app-then-key" ] && [ "$NEGATIVE" != "1" ]; then
  DRIVE+=(--at-once)
elif [ "$CASE" = "page-then-key" ]; then
  DRIVE+=(--busy "${BUSY_MS:-300}")
  [ "$NEGATIVE" != "1" ] && DRIVE+=(--at-once)
elif [ "$CASE" = "stale-app" ] && [ "$NEGATIVE" != "1" ]; then
  DRIVE+=(--guest)
elif [ "$CASE" = "app-gone" ] && [ "$NEGATIVE" = "1" ]; then
  DRIVE+=(--keep)
elif [ "$CASE" = "release-then-key" ]; then
  DRIVE+=(--busy "${BUSY_MS:-300}")
  [ "$NEGATIVE" = "1" ] && DRIVE+=(--background)
elif [ "$CASE" = "touch-scroll" ] && [ "$NEGATIVE" = "1" ]; then
  DRIVE+=(--tap)
elif [ "$CASE" = "chrome-button" ] && [ "$NEGATIVE" = "1" ]; then
  DRIVE+=(--field)
elif [ "$CASE" = "field-keeps" ]; then
  DRIVE+=(--busy "${BUSY_MS:-300}")
  [ "$NEGATIVE" = "1" ] && DRIVE+=(--term)
elif [ "$CASE" = "locked-page" ] && [ "$NEGATIVE" = "1" ]; then
  DRIVE+=(--open)
elif [ "$CASE" = "overlay-keeps" ]; then
  DRIVE+=(--busy "${BUSY_MS:-300}")
  [ "$NEGATIVE" = "1" ] && DRIVE+=(--under)
elif [ "$CASE" = "popup-key" ]; then
  DRIVE+=(--busy "${BUSY_MS:-300}")
  if [ "$NEGATIVE" = "1" ]; then
    DRIVE+=(--plain --wait)
  elif [ "${PLAIN:-0}" = "1" ]; then
    DRIVE+=(--plain)
  fi
elif [ "$CASE" = "stale-request" ]; then
  DRIVE+=(--busy "${BUSY_MS:-300}")
  [ "$NEGATIVE" = "1" ] && DRIVE+=(--alone)
fi
python3 "$SCRIPTS/guard-focus-order-drive.py" "${DRIVE[@]}" >"$DRIVE_LOG" 2>&1 || {
  annotate_from "$NAME: the input could not be driven" "$DRIVE_LOG"
  exit 1
}

VERDICT=$(CASE="$CASE" NEGATIVE="$NEGATIVE" BUSY_MS="${BUSY_MS:-300}" \
  PLAIN="${PLAIN:-0}" ENGINE_LOG="$ENGINE_LOG" \
  SOCKET_LOG="$SOCKET_LOG" DRIVE_LOG="$DRIVE_LOG" python3 - <<'PY'
import json, os, re

def lines(path):
    with open(path, encoding="utf-8", errors="replace") as log:
        return log.read().splitlines()

# The closing quote is Chromium's and keeps each match on the message: see
# guard-windows-state.sh.
engine = [m.group(1) for line in lines(os.environ["ENGINE_LOG"])
          for m in [re.search(r'"GUARD ([^"]*)"', line)] if m]
drive = dict(line.split(" ", 2)[1:] for line in lines(os.environ["DRIVE_LOG"])
             if line.startswith("DRIVE ") and line.count(" ") >= 2)

keys_to_term = 0
for line in lines(os.environ["SOCKET_LOG"]):
    if line.startswith("said: "):
        try:
            message = json.loads(line[len("said: "):])
        except ValueError:
            continue
        if (message.get("type") == "key" and message.get("app_id") == "term"
                and message.get("keycode") == 30 and message.get("pressed")):
            keys_to_term += 1

guest_keys = sum(1 for line in engine if line.startswith("guest-keydown code=KeyA"))
shell_keys = engine.count("keydown KeyA")
field_keys = engine.count("field-keydown")
popup_keys = engine.count("popup-keydown")
shortcuts = [line[len("shortcut "):] for line in engine if line.startswith("shortcut ")]
pressed = [line[len("pressed "):] for line in engine if line.startswith("pressed ")]
control = os.environ["NEGATIVE"] == "1"
case = os.environ["CASE"]

def verdict(passed, failed):
    print(("PASS " + passed) if failed is None else ("FAIL " + failed))

said = "term was sent %d key presses, the page heard %d, the shell's document %d; the driver saw %s" % (
    keys_to_term, guest_keys, shell_keys, drive)

# The cases that write a press and a key at once. With the shell that slow to
# answer, the key must have waited for the press, or nothing raced.
held = sum(1 for line in lines(os.environ["ENGINE_LOG"])
           if "waits for a press to settle" in line or "a key waits for the pointer input before it" in line)
races = case in ("app-then-key", "page-then-key", "release-then-key", "field-keeps", "overlay-keeps") or (
    case == "popup-key" and os.environ["PLAIN"] != "1")

if races and not control and int(os.environ["BUSY_MS"]) >= 50 and held == 0:
    verdict(None, "no key waited for a press with the shell %s ms late (%s), so the run raced nothing" % (os.environ["BUSY_MS"], said))
elif case == "app-then-key":
    if drive.get("page-pressed") != "false webview":
        verdict(None, "the press in the page did not give it the focus (%s), so there was no focus for the next press to take" % said)
    elif keys_to_term == 1 and guest_keys == 0:
        verdict("the key after a press on term reached term and not the page (%s)" % said, None)
    elif control:
        verdict(None, "with a second between the press and the key, the key still did not reach term alone (%s), so a failing positive run proves nothing" % said)
    else:
        verdict(None, "A KEY TYPED AS TERM WAS PRESSED WENT ELSEWHERE: %s. The browser kept the page focused until the shell's renderer answered the press" % said)
elif case == "page-then-key":
    if drive.get("term-pressed", "").split(" ")[0] != "true":
        verdict(None, "the press on term did not leave the shell's document with the focus (%s), so the page had no focus to take" % said)
    elif guest_keys == 1 and keys_to_term == 0 and shell_keys == 0:
        verdict("the key after a press in the rounded page reached the page alone (%s)" % said, None)
    elif control:
        verdict(None, "with a second between the press and the key, the key still did not reach the page alone (%s), so a failing positive run proves nothing" % said)
    else:
        verdict(None, "A KEY TYPED AS THE PAGE WAS PRESSED WENT ELSEWHERE: %s. The key reached the browser while the shell's renderer still had to say where the press landed, and went to the old focus" % said)
elif case == "touch-scroll":
    touched = drive.get("touched", "")
    if drive.get("page-pressed") != "false webview":
        verdict(None, "the press in the page did not give it the focus (%s), so there was no focus for the touch to take" % said)
    elif control:
        if touched == "true input":
            verdict("a tap on the shell's text field gave it the focus (%s)" % said, None)
        else:
            verdict(None, "a tap on the shell's text field left it without the focus (the shell's document says %s; %s), so a quiet positive run proves nothing" % (touched, said))
    elif touched == "false webview":
        verdict("a finger dragged over the shell's background left the focus in the page (%s)" % said, None)
    else:
        verdict(None, "A SCROLL TOOK THE FOCUS FROM THE PAGE: after a finger dragged over the shell's background the shell's document says %s. The browser moved the focus at the touch's start, before anything knew it was no tap" % touched)
elif case == "field-keeps":
    if drive.get("field-pressed") != "true input":
        verdict(None, "the press on the shell's text field did not give it the focus (%s), so there was no focus to keep" % drive)
    elif control:
        if field_keys == 0 and keys_to_term == 1:
            verdict("a press on term took the keyboard from the shell's text field (%s)" % said, None)
        else:
            verdict(None, "a press on term left the key with the field (it heard %d; %s), so a quiet positive run proves nothing" % (field_keys, said))
    elif len(pressed) < 4:
        verdict(None, "the shell heard %d presses, not the field's and three more (%s), so the keys may have had no press to race" % (len(pressed), pressed))
    elif field_keys == 3 and guest_keys == 0 and keys_to_term == 0 and drive.get("typed") == "true input":
        verdict("three keys typed as the shell's background and buttons were pressed reached its text field (%s)" % said, None)
    else:
        verdict(None, "A PRESS ON THE SHELL TOOK THE KEYS FROM ITS TEXT FIELD: the field heard %d of three keys and the shell's document says %s (%s). A press that does not take the focus moved it off the field" % (field_keys, drive.get("typed"), said))
elif case == "locked-page":
    if drive.get("page-pressed") != "false webview":
        verdict(None, "the press in the page did not give it the focus (%s), so the lock had no focus to take" % said)
    elif control:
        if guest_keys == 2:
            verdict("at an open desk both keys reached the page (%s)" % said, None)
        else:
            verdict(None, "at an open desk the page heard %d of two keys (%s), so a quiet positive run proves nothing" % (guest_keys, said))
    elif "locked true" not in engine:
        verdict(None, "the shell never heard that the desk locked (%s)" % said)
    elif guest_keys == 0 and shell_keys == 2:
        verdict("at a locked desk neither key reached the page, and the shell heard both (%s)" % said, None)
    else:
        verdict(None, "A PAGE HEARD KEYS TYPED AT A LOCKED DESK: %s. The page kept the focus the lock should have taken, or a press gave it back" % said)
elif case == "overlay-keeps":
    if drive.get("page-pressed") != "false webview":
        verdict(None, "the press in the page did not give it the focus (%s), so there was no focus to keep" % said)
    elif control:
        if field_keys == 1 and keys_to_term == 1 and guest_keys == 0:
            verdict("presses on the field and on term beside the buttons took the keys from the page (%s)" % said, None)
        else:
            verdict(None, "presses on the field and on term did not each take a key from the page (the field heard %d; %s), so a quiet positive run proves nothing" % (field_keys, said))
    elif guest_keys == 2 and keys_to_term == 0 and shell_keys == 0:
        verdict("presses on buttons drawn over the field and over term left both keys with the page (%s)" % said, None)
    else:
        verdict(None, "A PRESS ON A BUTTON DRAWN OVER A FIELD OR A WINDOW TOOK THE KEYS FROM THE PAGE: %s. The focus followed what lies under the button, not what was pressed" % said)
elif case == "chrome-button":
    if drive.get("page-pressed") != "false webview":
        verdict(None, "the press in the page did not give it the focus (%s), so there was no focus for the next press to take" % said)
    elif control:
        if drive.get("field-pressed") == "true input":
            verdict("a press on the shell's text field gave it the focus (%s)" % drive, None)
        else:
            verdict(None, "a press on the shell's text field did not give it the focus (%s), so a quiet positive run proves nothing" % drive)
    elif drive.get("page-pressed-again") != "false webview":
        verdict(None, "the second press in the page did not give it the focus back (%s)" % drive)
    elif pressed.count("button") < 2:
        verdict(None, "the shell heard %s, not a press on each of its two buttons, so a quiet run proves nothing" % pressed)
    else:
        took = [step for step in ("button-pressed", "toolbar-button-pressed") if drive.get(step) != "false webview"]
        if took:
            verdict(None, "A PRESS ON A SHELL BUTTON TOOK THE FOCUS FROM THE PAGE: %s. Blink focused the shell on the press, so the page lost the text it waited for" % ", ".join("%s: %s" % (step, drive.get(step)) for step in took))
        else:
            verdict("presses on the shell's buttons left the focus in the page (%s)" % drive, None)
elif case == "release-then-key":
    if keys_to_term + shell_keys != 2:
        verdict(None, "of the two keys, term was sent %d and the shell's document heard %d (%s), so the harness lost a key and what term was sent decides nothing" % (keys_to_term, shell_keys, said))
    elif control:
        if keys_to_term == 2:
            verdict("the key typed with a press on the shell's background reached term (%s)" % said, None)
        else:
            verdict(None, "a press on the shell's background left term the keyboard, but term was sent %d of the two keys (%s), so a quiet positive run proves nothing" % (keys_to_term, said))
    elif keys_to_term == 1:
        verdict("the key typed with a press that released term stayed on the page (%s)" % said, None)
    else:
        verdict(None, "A KEY WENT TO THE WINDOW A PRESS RELEASED: %s. The press on the shell's text field let term go, and the key typed with it still reached term" % said)
elif case == "popup-key":
    said = "term was sent %d key presses, the popup's field heard %d, the shell's document %d; the driver saw %s" % (
        keys_to_term, popup_keys, shell_keys, drive)
    if drive.get("typed-on-term") is None or keys_to_term < 1:
        verdict(None, "term never had the keys before the popup opened (%s), so there was nothing to take them from" % said)
    elif keys_to_term + popup_keys != 2:
        verdict(None, "of the two keys, term was sent %d and the popup's field heard %d (%s), so the harness lost a key" % (keys_to_term, popup_keys, said))
    elif keys_to_term == 1:
        if control:
            verdict("with a second between the press on the plain popup button and the key, the popup's field heard the key (%s)" % said, None)
        else:
            verdict("the key typed as the popup button was pressed reached the popup's field (%s)" % said, None)
    elif control:
        verdict(None, "the popup's field did not hear a key typed a second after it opened (%s), so a quiet positive run proves nothing" % said)
    else:
        verdict(None, "A KEY TYPED AS A POPUP OPENED WENT TO THE WINDOW UNDER IT: %s. The press on the popup button left term the keys until the shell's click handler took them" % said)
elif case == "stale-request":
    if drive.get("page-pressed") != "false webview":
        verdict(None, "the press in the page did not give it the focus (%s), so there was no focus to keep" % said)
    elif "asked term" not in engine:
        verdict(None, "the taskbar entry's click never asked for term (%s), so there was no request to refuse" % said)
    elif keys_to_term + guest_keys != 1:
        verdict(None, "the one key reached term %d times and the page %d times (%s), so the harness lost or doubled it" % (keys_to_term, guest_keys, said))
    elif control:
        if keys_to_term == 1:
            verdict("with no press after the taskbar entry, term got the key the entry asked for (%s)" % said, None)
        else:
            verdict(None, "the taskbar entry asked for term with no press after it, and the page still got the key (%s), so a quiet positive run proves nothing" % said)
    elif guest_keys == 1:
        verdict("a key after the person pressed the page stayed with the page, though the shell asked for term after that press (%s)" % said, None)
    else:
        verdict(None, "A STALE REQUEST TOOK THE KEYS FROM A NEWER PRESS: %s. The shell asked for term in answer to an older press, and the owner granted it over the press in the page" % said)
elif case == "inhibited-chord":
    said = "term was sent %d key presses of `a`, the shell heard the shortcuts %s; the driver saw %s" % (
        keys_to_term, shortcuts, drive)
    if drive.get("typed-on-term") is None or keys_to_term < 1:
        verdict(None, "term never had the keys (%s), so no window could hold the chords" % said)
    elif control:
        if keys_to_term == 1 and sorted(shortcuts) == ["Alt+a", "Ctrl+a"]:
            verdict("with no inhibitor both chords reached the shell, and term got only the plain key (%s)" % said, None)
        else:
            verdict(None, "with no inhibitor the shell did not get both chords alone (%s), so a quiet positive run proves nothing" % said)
    elif shortcuts == ["Alt+a"] and keys_to_term == 2:
        verdict("under term's inhibitor the chord grabbed whileInhibited reached the shell, and the other went to term (%s)" % said, None)
    else:
        verdict(None, "A CHORD GRABBED WHILEINHIBITED DID NOT PASS THE INHIBITOR, OR ANOTHER DID: %s. The browser gave term every chord, or none" % said)
elif case == "app-gone":
    if keys_to_term + shell_keys != 2:
        verdict(None, "of the two keys, term was sent %d and the shell's document heard %d (%s), so the harness lost a key and what term was sent decides nothing" % (keys_to_term, shell_keys, said))
    elif control:
        if keys_to_term == 2:
            verdict("with term's <app> on the page, the second key reached term too (%s)" % said, None)
        else:
            verdict(None, "term's <app> stayed but term was sent %d of the two keys (%s), so a quiet positive run proves nothing" % (keys_to_term, said))
    elif drive.get("removed", "").split(" ")[0] != "true":
        verdict(None, "the shell never took term's <app> off the page (%s)" % said)
    elif keys_to_term == 1:
        verdict("a key after term's <app> left the page stayed on the page (%s)" % said, None)
    else:
        verdict(None, "A KEY WENT TO A WINDOW THE SHELL TOOK OFF THE PAGE: %s. Nothing on the page shows term, and it still got the key" % said)
else:
    if drive.get("closed", "").split(" ")[0] != "true":
        verdict(None, "closing the browser window did not leave the shell's document with the focus (%s), so the last key had no way to be forwarded" % said)
    elif keys_to_term + shell_keys != 2:
        verdict(None, "of the two keys, term was sent %d and the shell's document heard %d (%s), so the harness lost a key and what term was sent decides nothing" % (keys_to_term, shell_keys, said))
    elif control:
        if keys_to_term == 2:
            verdict("with term keeping the keyboard, a key after the window closed reached term (%s)" % said, None)
        else:
            verdict(None, "term kept the keyboard but was sent %d of the two keys (%s), so a quiet positive run proves nothing" % (keys_to_term, said))
    elif drive.get("page-pressed") != "false webview":
        verdict(None, "the press in the page did not give it the focus (%s)" % said)
    elif keys_to_term == 1:
        verdict("a key after the page took the focus and its window closed did not reach term (%s)" % said, None)
    else:
        verdict(None, "A KEY WENT TO A WINDOW THAT WAS CLICKED AWAY FROM: %s. The page took the focus from term, and the shell went on forwarding keys to term" % said)
PY
)

echo "$VERDICT"
case "$VERDICT" in
  PASS*) exit 0 ;;
esac
annotate_from "$NAME: ${VERDICT#FAIL }" "$ENGINE_LOG"
echo "the compositor stand-in said:" >&2
tail -30 "$SOCKET_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
exit 1
