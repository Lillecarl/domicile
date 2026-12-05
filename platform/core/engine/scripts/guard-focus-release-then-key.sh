#!/usr/bin/env bash
# A key typed with a press that releases a native window does not reach it.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-release-then-key.sh /build/chromium/src
#
# The driver presses `term` and types `a`: `term` has the keyboard. It then
# writes a press on the shell's text field and the key `a` at once, as a
# person who clicks and types at once does. The field takes the focus, and the
# shell lets the press release `term` (`domicile-focus-release-requested` not
# cancelled), so the key belongs to the page. A press on the background would
# leave the keyboard with `term`. The shell is busy 0, 5, 50 and 300 ms before the
# press, one run each, and every run must pass: where a key goes must not
# depend on how fast the shell is.
#
# It asserts that the compositor stand-in was sent the key for `term` once
# only, and that the shell's document heard the second key.
#
# Control: NEGATIVE=1 has the shell refuse the release, so `term` keeps the
# keyboard. The second key must then reach `term`.
#
# See guard-focus-order.sh for the run itself.
SWEEP="0 5 50 300" exec "$(cd "$(dirname "$0")" && pwd)/guard-focus-order.sh" "${1:-}" release-then-key
