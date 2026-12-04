#!/usr/bin/env bash
# A key typed as a person presses a bar button that opens a popup reaches the
# popup, not the native window that had the keys.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-popup-key.sh /build/chromium/src
#
# A bar's extension button opens a popup on its click, takes the keyboard with
# `focusChrome()` and focuses the popup. Until that click handler runs, the
# window that had the keys keeps them, so a key typed with the press reaches
# the window. The shell marks the button `domicile-focus="takes"`, and the press
# itself takes the keys, in order with the keys after it.
#
# The driver presses `term` and types `a`, so `term` has the keys. The shell
# then refuses to let `term` go on a press, as it does for a window it keeps,
# so only the mark can take the keys. The driver makes the shell's renderer
# busy, and writes a press on the marked popup button and the key `a` before
# it reads any answer. The shell is busy for 0, 5, 50 and 300 ms, one engine
# run each, and every run must pass.
#
# It asserts that `term` heard only the first key and the popup's field the
# second.
#
# Control: NEGATIVE=1 presses the plain popup button and types a second later.
# The popup's field must hear the key, so the positive run can see the popup
# take the keys.
#
# PLAIN=1 presses the plain popup button at once instead. It must fail: with
# no mark, the press leaves `term` the keys until the click handler runs.
#
# See guard-focus-order.sh for the run itself.
SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
STATUS=0
for BUSY_MS in 0 5 50 300; do
  echo "the shell answers a press $BUSY_MS ms late:"
  BUSY_MS="$BUSY_MS" "$SCRIPTS/guard-focus-order.sh" "${1:-}" popup-key || STATUS=1
done
exit "$STATUS"
