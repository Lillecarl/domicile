---
"@domicile-desktop/manganese-window-management": patch
---

`focus <direction>` wraps between windows side by side and never goes behind a
fullscreen window, and `resize grow` widens a tab group rather than its hidden
tabs. A float stays on its screen when a monitor is unplugged or shrinks, and
stays a float when its app goes fullscreen on another monitor. Going back to
the last workspace works after moving to one another monitor shows.
