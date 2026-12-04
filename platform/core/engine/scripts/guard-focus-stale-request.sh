#!/usr/bin/env bash
# A focus request the shell makes in answer to an older press loses to a newer
# press that moved the focus.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-stale-request.sh /build/chromium/src
#
# A person clicks a taskbar entry and then, at once, the page they meant. A
# busy shell runs the entry's click handler after both presses, and its
# `focusApp` reaches the browser last. Granted in arrival order, it takes the
# keys from the page the person pressed last. Wayland's xdg-activation refuses
# such a request: it carries the serial of the input that caused it, and a
# newer press wins.
#
# The driver presses `term`, then the page, so the page has the focus. It then
# makes the shell's renderer busy and writes a press on the taskbar entry for
# `term` and a press in the page, before it reads any answer. A second later it
# types `a`. The shell is busy for 0, 5, 50 and 300 ms, one engine run each,
# and every run must pass.
#
# It asserts that the page heard the key and `term` was not sent it.
#
# Control: NEGATIVE=1 presses the taskbar entry with no press in the page after
# it. `term` must get the key, so the positive run can see a request move the
# keys.
#
# See guard-focus-order.sh for the run itself.
SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
STATUS=0
for BUSY_MS in 0 5 50 300; do
  echo "the shell answers a press $BUSY_MS ms late:"
  BUSY_MS="$BUSY_MS" "$SCRIPTS/guard-focus-order.sh" "${1:-}" stale-request || STATUS=1
done
exit "$STATUS"
