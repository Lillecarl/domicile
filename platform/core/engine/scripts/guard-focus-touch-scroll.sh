#!/usr/bin/env bash
# A finger dragged over the shell leaves the focus in a browser window's page.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-touch-scroll.sh /build/chromium/src
#
# On a phone a person scrolls a panel or swipes between workspaces with the
# page still waiting for text. A touch is a tap or a scroll only once it ends
# or moves, so a focus change taken at its start is taken too early.
#
# The driver presses `term`, then the page, so the page has the focus. A finger
# then touches the shell's background and moves 200 px in ten steps before it
# lifts. A second later the shell's document must not have the focus, and its
# activeElement must still be the `<webview>`.
#
# Control: NEGATIVE=1 taps the shell's text field, touch and lift. The field
# takes the focus, so the positive run can see the focus move, and a tap on a
# control that takes text still takes it.
#
# See guard-focus-order.sh for the run itself.
exec "$(cd "$(dirname "$0")" && pwd)/guard-focus-order.sh" "${1:-}" touch-scroll
