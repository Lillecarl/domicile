#!/usr/bin/env bash
# Opens every crowded bar popover in the built Storybook, in headless Chromium
# on a small screen, and fails on any that runs off it, covers the bar, stands
# taller than 60% of it, doesn't scroll to its
# last row, has a drawer whose height jumps or that the panel falls behind, or shows a scrollbar while growing
# to a height that fits. Also fails a dialog whose text is cut off or whose
# contents run out of it as its height changes, and an address bar whose site is
# cut off in a small window. DOMICILE_POPOVER_CHROMIUM names
# a Chromium in place of Playwright's own. See the package README.
set -euo pipefail
cd "$(dirname "$0")/.."
exec bun src/harness.ts ${DOMICILE_POPOVER_CHROMIUM:+--chromium "$DOMICILE_POPOVER_CHROMIUM"}
