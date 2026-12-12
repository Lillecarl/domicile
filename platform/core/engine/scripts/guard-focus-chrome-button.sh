#!/usr/bin/env bash
# A press on a shell button leaves the focus in a browser window's page, with
# no handler in the shell to keep it there.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-chrome-button.sh /build/chromium/src
#
# A person types in a page, presses Reload or a bar button, and types on. A
# shell keeps the focus in the page today only by cancelling each button's
# `mousedown`. A button it forgets, or one inside a focusable toolbar, takes
# the focus: Blink focuses the button, or walks up to the toolbar.
#
# The driver presses `term`, then the page, so the page has the focus. It
# presses the shell's plain button, the page again, and the button inside the
# shell's toolbar (`tabindex="-1"`). A second after each button, the shell's
# document must not have the focus, and its activeElement must still be the
# `<webview>`. No handler in the shell cancels a press.
#
# Control: NEGATIVE=1 presses the shell's text field instead. The field takes
# the focus, so the positive run can see the focus move, and a press on a
# control that takes text still takes it.
#
# See guard-focus-order.sh for the run itself.
exec "$(cd "$(dirname "$0")" && pwd)/guard-focus-order.sh" "${1:-}" chrome-button
