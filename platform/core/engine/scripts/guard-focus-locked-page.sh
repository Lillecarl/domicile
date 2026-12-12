#!/usr/bin/env bash
# A browser window's page hears no key typed at a locked desk.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-focus-locked-page.sh /build/chromium/src
#
# On this desk the engine is where keys come from, so the compositor's lock
# does not stop a key on its way to a page in the browser. A page that has the
# focus when the desk locks would hear the passphrase typed at the lock screen.
# The lock is the browser's to enforce for its pages.
#
# The driver presses `term`, then the page, so the page has the focus. The
# shell locks the desk; the compositor stand-in answers `locked`. The driver
# types `a`, then presses in the page and types `a` at once, as a person who
# clicks the page behind a lock screen that left it reachable.
#
# It asserts that the page heard no key and that the shell's document heard
# both.
#
# Control: NEGATIVE=1 leaves the desk open. Both keys must reach the page.
# That shows the harness sees a page hear the keys.
#
# See guard-focus-order.sh for the run itself.
exec "$(cd "$(dirname "$0")" && pwd)/guard-focus-order.sh" "${1:-}" locked-page
