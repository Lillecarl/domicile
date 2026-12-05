#!/usr/bin/env bash
# Tests how the resized bubble guard reads captured frames and which results
# it passes.
#
# Runs the guard's own `measure` function and verdict block, not copies. Key
# cases: a band at its height late in each hold passes, at any scale; a stretched or
# squeezed one fails the claim and passes the control; frames outside the hold
# are never read; and a run that captured too little fails either way.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-resized-bubble.sh"
[ -f "$GUARD" ] || {
  echo "no guard at $GUARD" >&2
  exit 1
}

SETTINGS="$(grep -E '^(BAND|REST)="[0-9A-F]{6}"$|^BAND_(HEIGHT|WIDTH)=[0-9]+$' "$GUARD")"
MEASURE="$(awk '/^measure\(\) \{/,/^\}$/' "$GUARD")"
BLOCK="$(awk '/^FAILURE=""$/,/^fi$/' "$GUARD")"
if [ "$(echo "$SETTINGS" | wc -l)" -ne 4 ] || [ -z "$MEASURE" ] || [ -z "$BLOCK" ]; then
  echo "no colors, band height, measure function or verdict block in $GUARD — its markers moved. Fix this test with it." >&2
  exit 1
fi
eval "$SETTINGS"
eval "$MEASURE"
# Small, so the cases are short.
SETTLED=3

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

# Frames as the cast reader prints them, one per `WIDTHxHEIGHT` of the band
# given; `-` is a band that is nowhere.
frames() {
  local band
  for band in "$@"; do
    printf 'frame 1024x768 32 32 32 255'
    case "$band" in
    -) printf ' #C04020 nowhere #339966 nowhere\n' ;;
    *) printf ' #C04020 at 40,30 %s #339966 at 40,90 120x20\n' "$band" ;;
    esac
  done
}

measured() { # the frames read when the hold began and ended; frames on stdin
  local log
  log="$(mktemp)"
  cat >"$log"
  measure "$log" "$1" "$2"
  rm -f "$log"
}

# A hold of frames 1 to 10 checks frames 6 to 8: from its middle to a fifth
# before its end.
TEN_AT() { # the band in frames 6 to 8; the rest are wrong
  frames 120x60 120x60 120x60 120x60 120x60 "$1" "$1" "$1" 120x60 120x60
}

echo "reading frames"
expect "a band at its height is never off" "3 3 0" "$(TEN_AT 120x40 | measured 0 10)"
expect "a stretched band is off" "3 3 3" "$(TEN_AT 120x60 | measured 0 10)"
expect "a squeezed band is off" "3 3 3" "$(TEN_AT 120x20 | measured 0 10)"
expect "a row of rounding is not off" "3 3 0" "$(TEN_AT 120x41 | measured 0 10)"
expect "a scaled band at its height is not off" "3 3 0" "$(TEN_AT 188x63 | measured 0 10)"
expect "a scaled stretched band is off" "3 3 3" "$(TEN_AT 188x94 | measured 0 10)"
expect "frames before the hold began are never read" "2 2 0" \
  "$(frames 120x20 120x20 120x20 120x20 120x20 120x40 120x40 120x40 | measured 3 8)"
expect "frames without the band are read but not counted" "3 2 0" \
  "$(frames 120x40 120x40 120x40 120x40 120x40 120x40 - 120x40 120x40 120x40 | measured 0 10)"
expect "a hold the reader saw too little of reads what there is" "1 1 0" \
  "$(frames 120x40 120x40 | measured 0 2)"
expect "lines that are not frames are not read" "0 0 0" \
  "$(echo "reader state: Streaming" | measured 0 10)"

verdict() { # $1 MEASURED
  (
    MEASURED="$1"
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
    eval "$BLOCK"
    echo "$FAILURE"
  )" in
  *"$2"*) echo yes ;;
  *) echo no ;;
  esac
}

# MEASURED is "<mode> <frames> <with> <off> <frames> <with> <off>".
echo
echo "the claim — the bubble is shown at its new size"
expect "both holds at their height is the pass" "pass" "$(verdict "resized 3 3 0 3 3 0")"
expect "a stretched short hold is a failure" "fail" "$(verdict "resized 3 3 3 3 3 0")"
expect "and says the bubble stayed stretched" "yes" "$(says "resized 3 3 3 3 3 0" "STAYED STRETCHED")"
expect "a squeezed tall hold is a failure" "fail" "$(verdict "resized 3 3 0 3 3 1")"
expect "and says the bubble stayed squeezed" "yes" "$(says "resized 3 3 0 3 3 1" "STAYED SQUEEZED")"

echo
echo "the control — the client cuts its bubble short with a stretched band"
expect "a stretched short hold is the control's pass" "pass" "$(verdict "control 3 3 3 3 3 0")"
expect "a short hold at its height is the control's failure" "fail" "$(verdict "control 3 3 0 3 3 0")"
expect "and says the guard cannot see a stretched bubble" "yes" \
  "$(says "control 3 3 0 3 3 0" "cannot see a stretched bubble")"

echo
echo "a run that measured too little"
expect "no frames is a failure" "fail" "$(verdict "resized 0 0 0 0 0 0")"
expect "and says the cast sent too few" "yes" "$(says "resized 0 0 0 0 0 0" "too few frames")"
expect "too few frames with the band is a failure" "fail" "$(verdict "resized 3 1 0 3 3 0")"
expect "and says so" "yes" "$(says "resized 3 1 0 3 3 0" "show the bubble's band")"
expect "an empty measurement is a failure" "fail" "$(verdict "")"
expect "and so is a mode nobody runs" "fail" "$(verdict "elephant 3 3 0 3 3 0")"

if [ "$FAILED" -eq 0 ]; then
  echo "the resized bubble guard reads frames and names the right end in every case"
  exit 0
fi
echo "$FAILED case(s) wrong" >&2
exit 1
