#!/usr/bin/env bash
# A native window whose <app> the shell took off the page gets no more keys.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-app-gone.sh /build/chromium/src
#
# The driver presses `term` and types `a`: `term` has the keyboard. The shell
# then takes `term`'s <app> off the page, as it does when it switches
# workspace, with no press and the window still open. The driver types `a`
# again.
#
# It asserts that the compositor stand-in was sent the key for `term` once
# only, and that the shell's document heard the second key. Nothing on the
# page shows `term` any more, so a key for it goes where the person cannot see.
#
# Control: NEGATIVE=1 leaves the <app> on the page, so `term` keeps the
# keyboard. The second key must then reach `term`. That shows the harness sees
# a second key sent to `term`.
#
# See guard-focus-order.sh for the run itself.
exec "$(cd "$(dirname "$0")" && pwd)/guard-focus-order.sh" "${1:-}" app-gone
