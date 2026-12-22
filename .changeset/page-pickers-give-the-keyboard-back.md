---
"@domicile-desktop/manganese-browser": patch
"@domicile-desktop/manganese-lock": patch
"@domicile-desktop/manganese-page-requests": patch
"@domicile-desktop/manganese-window-management": patch
---

Accessibility fixes. A page's date, time and month pickers give the keyboard back to the page when they close, keep it on "Next month" while turning months, and step hours and minutes with the arrow keys. The find bar says its match count, the lock screen says a wait once and that the desktop behind it is off limits, and a page's dialog no longer claims the whole desktop with `aria-modal`.
