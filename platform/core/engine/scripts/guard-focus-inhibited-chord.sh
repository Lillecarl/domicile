#!/usr/bin/env bash
# A chord the shell grabbed `whileInhibited` passes a window's shortcuts
# inhibitor; any other chord is the window's key.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-inhibited-chord.sh /build/chromium/src
#
# A VM viewer holds zwp_keyboard_shortcuts_inhibit, so the desktop's chords
# reach the guest. The shell keeps a way back with a chord grabbed
# `whileInhibited`, as sway's `bindsym --inhibited`. A window's keys leave
# from the browser, so the browser's shortcut registry has to know the flag.
#
# The shell grabs `Alt+a` `whileInhibited` and `Ctrl+a` plain, and the
# compositor stand-in says `term` holds an inhibitor. The driver presses `term`
# and types `a`, `Alt+a` and `Ctrl+a`.
#
# It asserts that the shell heard `Alt+a` alone, and that `term` was sent `a`
# twice: the plain key and `Ctrl+a`.
#
# Control: NEGATIVE=1 has no inhibitor. The shell must hear both chords and
# `term` be sent the plain key alone, so the positive run can see a chord
# reach the shell.
#
# See guard-focus-order.sh for the run itself.
exec "$(cd "$(dirname "$0")" && pwd)/guard-focus-order.sh" "${1:-}" inhibited-chord
