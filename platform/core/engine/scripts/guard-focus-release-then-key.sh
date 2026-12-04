#!/usr/bin/env bash
# A key typed with a press that releases a native window does not reach it.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-release-then-key.sh /build/chromium/src
#
# The driver presses `term` and types `a`: `term` has the keyboard. It then
# writes a press on the shell's background and the key `a` at once, as a
# person who clicks and types at once does. The shell lets the press release
# `term` (`domicile-focus-release-requested` not cancelled), so the key
# belongs to the page. The shell is busy 0, 5, 50 and 300 ms before the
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
SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
STATUS=0
for BUSY_MS in 0 5 50 300; do
  echo "the shell answers a press $BUSY_MS ms late:"
  BUSY_MS="$BUSY_MS" "$SCRIPTS/guard-focus-order.sh" "${1:-}" release-then-key || STATUS=1
done
exit "$STATUS"
