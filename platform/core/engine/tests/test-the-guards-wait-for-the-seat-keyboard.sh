#!/usr/bin/env bash
# Checks that a shortcuts guard starts its engine only once the host's seat
# offers a keyboard, as the compositor says, not after a guess at how long
# `wtype` takes to join it.
#
# A guard that slept a second instead started an engine on a seat with no
# keyboard whenever `nix shell` was slow to start wtype. The engine rightly
# asked for no inhibitor, and the guard blamed patch 0038.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"
LIB="$SCRIPTS/lib-seat-keyboard.sh"
[ -f "$LIB" ] || { echo "FAIL: no $LIB" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n    %s\n' "$1" "$2"; FAILED=$((FAILED + 1)); }

# shellcheck source=platform/core/engine/scripts/lib-seat-keyboard.sh
. "$LIB"

# A `wayland-info` whose seat gains a keyboard on its `$1`th reading, as a
# seat does once a background wtype has connected.
seat_gains_keyboard_on() { # $1 reading
  : >"$WORK/readings"
  WAYLAND_INFO=(sh -c '
    echo x >>"$0"
    echo "interface: '"'"'wl_seat'"'"', version: 9, name: 1"
    echo "	name: seat0"
    if [ "$(wc -l <"$0")" -ge "$1" ]; then
      echo "	capabilities: pointer keyboard"
    else
      echo "	capabilities: pointer"
    fi' "$WORK/readings" "$1")
}

seat_gains_keyboard_on 3
if wait_for_seat_keyboard 10 2>/dev/null &&
  [ "$(wc -l <"$WORK/readings")" -eq 3 ]; then
  ok "waits until the seat offers a keyboard, and no longer"
else
  fail "waits until the seat offers a keyboard, and no longer" \
    "returned after $(wc -l <"$WORK/readings") readings, not 3"
fi

seat_gains_keyboard_on 100
if wait_for_seat_keyboard 3 2>"$WORK/said"; then
  fail "fails when the seat never offers one" "it returned success"
elif grep -q 'offered no keyboard after 3 tries' "$WORK/said" &&
  grep -q 'capabilities: pointer' "$WORK/said"; then
  ok "fails when the seat never offers one, showing what the seat said"
else
  fail "fails when the seat never offers one, showing what the seat said" \
    "it said: $(cat "$WORK/said")"
fi

# A pointer-only seat whose name happens to contain the word is not one.
WAYLAND_INFO=(printf '\tname: keyboard-seat\n\tcapabilities: pointer\n')
if seat_has_keyboard; then
  fail "reads the capabilities, not the seat's name" "a seat named keyboard-seat counted"
else
  ok "reads the capabilities, not the seat's name"
fi

for guard in guard-shortcuts-inhibitor.sh guard-shortcuts-inhibitor-chord.sh; do
  if grep -q '^  if wait_for_seat_keyboard ' "$SCRIPTS/$guard" &&
    ! awk '/KEYBOARD_LIVES_FOR_MS" >>"\$KEYBOARD_LOG" 2>&1 &$/ { getline; print; exit }' \
      "$SCRIPTS/$guard" | grep -q 'sleep'; then
    ok "$guard waits for the seat's keyboard before its engine"
  else
    fail "$guard waits for the seat's keyboard before its engine" \
      "its first long-lived wtype is not followed by wait_for_seat_keyboard"
  fi
done

exit "$FAILED"
