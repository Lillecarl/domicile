#!/usr/bin/env bash
# Checks that a desk presenter's compositor runs at its display's refresh.
#
# A display no CRTC drives, such as a cast's virtual monitor, sends no
# presentation feedback, so viz paces its presenter window at its 60 Hz
# default. A capture of a 15 Hz monitor under an animating page then took 30
# frames a second. Guards:
#   - each presented display carrying its refresh
#   - SightingsOf handing the display's refresh to the presenters
#   - Present() setting the compositor's vsync interval from it
#
# Reads `src/`, not a Chromium tree, so it runs in the shell group.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
DOMICILE="$ROOT/platform/core/engine/src/chrome/browser/domicile"
[ -d "$DOMICILE" ] || { echo "no engine sources at $DOMICILE" >&2; exit 1; }

FAILED=0
ok()   { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n    %s\n' "$1" "$2"; FAILED=$((FAILED + 1)); }

check() {
  if grep -qF -- "$3" "$DOMICILE/$2"; then
    ok "$1"
  else
    fail "$1" "$4"
  fi
}

check "a presented display carries its refresh" \
  domicile_desk_presenters.h \
  'float refresh_hz = 0.0f;' \
  "Presented has no refresh_hz"
check "the presenters get each display's refresh" \
  domicile_shell_windows.cc \
  '.refresh_hz = place.refresh_hz' \
  "SightingsOf leaves Presented::refresh_hz unset"
check "a presenter's compositor takes the display's vsync interval" \
  domicile_desk_presenters.cc \
  'base::TimeTicks(), base::Seconds(1.0 / wanted.refresh_hz));' \
  "Present() leaves the presenter's compositor at viz's 60 Hz default"

[ "$FAILED" -eq 0 ] || exit 1
