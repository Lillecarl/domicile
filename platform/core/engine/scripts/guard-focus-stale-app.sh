#!/usr/bin/env bash
# A native window that a press in a browser window's page took the focus from
# gets no more keys from the shell.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-stale-app.sh /build/chromium/src
#
# The driver presses `term` and types `a`: `term` has the keyboard. It presses
# in the page: the page has the focus. The shell then closes the browser
# window, with no press, so the focus comes back to the shell's document. The
# driver types `a` again. Each key reaches `term` or the shell's document, and
# a key the engine sends `term` never reaches the document.
#
# It asserts that the compositor stand-in was sent the key for `term` once
# only. A second key for `term` means the shell still forwarded keys to the
# window the person clicked away from.
#
# Control: NEGATIVE=1 leaves out the press in the page, so `term` keeps the
# keyboard. The second key must then reach `term`. That shows the harness sees
# a key forwarded after the window closes.
#
# See guard-focus-order.sh for the run itself.
exec "$(cd "$(dirname "$0")" && pwd)/guard-focus-order.sh" "${1:-}" stale-app
