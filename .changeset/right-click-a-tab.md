---
"@domicile-desktop/manganese-window-management": patch
"@domicile-desktop/manganese": patch
---

Right-clicking a browser tab opens a menu, as in Chrome: Reload, Duplicate, Close, Close other tabs, Close tabs to the right and Reopen closed tab. The right click no longer switches to the tab. `Stage` takes `onReopen`, `onTabDuplicate`, `onTabReload`, `onTabsClose`, `reloadAsk` and `reopens`.
