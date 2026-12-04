#!/usr/bin/env bash
# The shell's text field keeps the keys while a person presses the shell's
# background and buttons, as the lock screen's password field must.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-field-keeps.sh /build/chromium/src
#
# In a page a press on the background or a button moves the focus off a text
# field. In the shell only a press on what takes text, or on what the shell
# marks as taking the focus, moves it. The lock screen depends on this: a press
# anywhere on it must leave the password field with the keys, with no handler
# that puts the focus back later.
#
# The driver presses the shell's text field. It then presses the shell's
# background, its plain button and the button inside its focusable toolbar.
# Before each press it makes the shell's renderer busy, and it writes the press
# and the key `a` before it reads any answer. The shell is busy for 0, 5, 50
# and 300 ms, one engine run each, and every run must pass.
#
# It asserts that the field heard the three keys and still has the focus, and
# that neither `term` nor the page heard a key.
#
# Control: NEGATIVE=1 presses `term`, which takes the focus, and types `a`. The
# key must reach `term` and not the field. That shows the harness sees the keys
# leave the field.
#
# See guard-focus-order.sh for the run itself.
SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
STATUS=0
for BUSY_MS in 0 5 50 300; do
  echo "the shell answers a press $BUSY_MS ms late:"
  BUSY_MS="$BUSY_MS" "$SCRIPTS/guard-focus-order.sh" "${1:-}" field-keeps || STATUS=1
done
exit "$STATUS"
