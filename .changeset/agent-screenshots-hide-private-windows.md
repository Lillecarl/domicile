---
"@domicile-desktop/engine": patch
"domicile": patch
"@domicile-desktop/manganese-window-management": patch
"@domicile-desktop/manganese-browser": patch
---

An agent's desktop `screenshot` blacks out private windows, labeled "Contents
hidden: private window": every private page, and what the shell marks
`data-domicile-private`, such as manganese's private window titles and
address bars and Back and Forward menus. A private page's popups, such as a
`<select>`'s list, are blacked out with it. `domicile screenshot --fit` takes
`--hide-private` for the same, and the engine's command socket answers
`private_areas`. Reading the shell, `browser_snapshot` hides what it marks
and any name holding a private window's title or address, and the engine
refuses `browser_screenshot` of the shell while it shows a private window.
