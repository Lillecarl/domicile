#!/usr/bin/env bash
# A key typed at once after a press in a browser window with rounded corners
# reaches that window's page, while a native window had the keyboard before.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-page-then-key.sh /build/chromium/src
#
# A shell draws its windows with rounded corners. A rounded clip makes the
# browser ask the shell's renderer which widget a press hit, so a press in a
# page waits on that renderer. A key typed meanwhile reaches the browser first.
# If the browser picks the key's widget then, the key goes to the old focus,
# the shell, which forwards it to the native window.
#
# The driver presses `term`. It makes the shell's renderer busy, then writes a
# press in the page and the key `a` before it reads any answer. The shell is
# busy for 0, 5, 50 and 300 ms, one engine run each. The guard fails if any
# run fails: a key must not depend on how fast the shell is.
#
# It asserts that the page heard `a` once, and that neither `term` nor the
# shell's document did.
#
# Control: NEGATIVE=1 waits a second between the press and the key, at each
# delay. The key must then reach the page alone. That shows the harness sees a
# key reach the page, so the positive run differs from it only in the timing.
#
# See guard-focus-order.sh for the run itself.
SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
STATUS=0
for BUSY_MS in 0 5 50 300; do
  echo "the shell answers a press $BUSY_MS ms late:"
  BUSY_MS="$BUSY_MS" "$SCRIPTS/guard-focus-order.sh" "${1:-}" page-then-key || STATUS=1
done
exit "$STATUS"
