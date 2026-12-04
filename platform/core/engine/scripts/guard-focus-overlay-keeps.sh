#!/usr/bin/env bash
# A press on a button the shell draws over a text field or a native window
# leaves the keys where they were.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-overlay-keeps.sh /build/chromium/src
#
# A shell draws menus, popups and floating windows over its windows and fields.
# A press decides the focus by what it lands on, which is what is drawn on top.
# A press on a menu item drawn over a terminal must not give the terminal the
# keys, and one on a button drawn over a field must not give the field them.
#
# The driver presses `term`, then the page, so the page has the focus. It then
# presses the button drawn over the shell's text field and the button drawn
# over `term`. Before each press it makes the shell's renderer busy, and it
# writes the press and the key `a` before it reads any answer. The shell is busy
# for 0, 5, 50 and 300 ms, one engine run each, and every run must pass.
#
# It asserts that the page heard both keys, and that neither `term`, the field
# nor the shell's document heard one.
#
# Control: NEGATIVE=1 presses the field and `term` beside the buttons instead.
# The field must hear one key and `term` the other. That shows the harness sees
# a press there take the keys from the page.
#
# See guard-focus-order.sh for the run itself.
SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
STATUS=0
for BUSY_MS in 0 5 50 300; do
  echo "the shell answers a press $BUSY_MS ms late:"
  BUSY_MS="$BUSY_MS" "$SCRIPTS/guard-focus-order.sh" "${1:-}" overlay-keeps || STATUS=1
done
exit "$STATUS"
