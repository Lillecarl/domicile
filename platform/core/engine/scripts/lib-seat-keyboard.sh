#!/usr/bin/env bash
# Waits for the host's seat to offer a keyboard, for a guard that puts one
# there with `wtype` before it starts the engine.
#
#   . "$SCRIPTS/lib-seat-keyboard.sh"
#   wait_for_seat_keyboard 60   # after starting the long-lived wtype
#
# The engine asks for a shortcuts inhibitor once, when its toplevel is set up,
# and only if its seat has a keyboard by then. A `wtype` started in the
# background is not on the seat when the command returns: under `nix shell` it
# can take more than a second to connect. A guard that slept a second and
# started the engine then had a seat with no keyboard, an engine that rightly
# asked for nothing, and a failure that blamed patch 0038.
#
# So this asks the compositor itself, through `wayland-info`, until the seat's
# capabilities name a keyboard.

if command -v wayland-info >/dev/null; then
  WAYLAND_INFO=(wayland-info)
elif command -v nix >/dev/null; then
  WAYLAND_INFO=(nix shell --inputs-from "$SCRIPTS/../../../.." nixpkgs#wayland-utils --command wayland-info)
else
  WAYLAND_INFO=()
fi

# Whether a seat on `$WAYLAND_DISPLAY` offers a keyboard.
seat_has_keyboard() {
  "${WAYLAND_INFO[@]}" 2>/dev/null | grep -aqE '^[[:space:]]*capabilities:.*\bkeyboard\b'
}

# Waits up to `$1` tries, a quarter second apart, for the seat to offer a
# keyboard. Fails, saying so, if it never does or nothing can ask.
wait_for_seat_keyboard() { # $1 tries
  if [ ${#WAYLAND_INFO[@]} -eq 0 ]; then
    echo "no wayland-info and no nix to fetch one, so nothing can tell whether the seat has a keyboard" >&2
    return 1
  fi
  for _ in $(seq 1 "$1"); do
    seat_has_keyboard && return 0
    sleep 0.25
  done
  echo "the seat on ${WAYLAND_DISPLAY:-no display} offered no keyboard after $1 tries; wayland-info said:" >&2
  "${WAYLAND_INFO[@]}" 2>&1 | grep -aA2 "'wl_seat'" >&2
  return 1
}
