#!/usr/bin/env bash
# A key typed at once after a press on a native window reaches that window,
# while a browser window's page had the focus before the press.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-app-then-key.sh /build/chromium/src
#
# A person clicks a terminal and types without waiting. The press and the key
# reach the browser one after the other, before the shell's renderer has
# handled the press. The browser picks the key's widget from the focus it holds
# then. If a press on the shell leaves the page focused until the renderer
# answers, the key goes to the page.
#
# The driver presses in the page first, and the shell's activeElement must then
# be the `<webview>`. It then writes the press on `term` and the key `a`
# before it reads any answer. The shell spends a while in its own handler of
# that press: 0, 5, 50 and 300 ms, one engine run each. With a delay the key
# reaches the browser before the renderer answers. The guard fails if any run
# fails: a key must not depend on how fast the shell is.
#
# It asserts that the compositor stand-in was sent the key for `term` once,
# and that the page heard no `a`.
#
# Control: NEGATIVE=1 waits a second between the press and the key, at each
# delay. The key must then reach `term` alone. That shows the harness sees a
# key reach `term`, so the positive run differs from it only in the timing.
#
# See guard-focus-order.sh for the run itself.
SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
STATUS=0
for BUSY_MS in 0 5 50 300; do
  echo "the shell answers a press $BUSY_MS ms late:"
  BUSY_MS="$BUSY_MS" "$SCRIPTS/guard-focus-order.sh" "${1:-}" app-then-key || STATUS=1
done
exit "$STATUS"
