---
"@domicile-desktop/sdk": minor
"@domicile-desktop/sdk-react": major
"@domicile-desktop/system-audio": patch
"@domicile-desktop/system-backlight": patch
"@domicile-desktop/system-battery": patch
"@domicile-desktop/system-bluetooth": patch
"@domicile-desktop/system-network": patch
"@domicile-desktop/manganese-bar-module-brightness": patch
"@domicile-desktop/manganese-bar-module-gmail": patch
"@domicile-desktop/manganese-bar-module-google-messages": patch
"@domicile-desktop/manganese-bar-module-idle-inhibitor": patch
"@domicile-desktop/manganese-bar-module-keymap": patch
"@domicile-desktop/manganese-bar-module-tray": patch
"@domicile-desktop/manganese-inbox-gmail": patch
"@domicile-desktop/manganese-launcher": patch
"@domicile-desktop/manganese": patch
"@domicile-desktop/manganese-window-management": patch
---

`perDesktop` and the followed icon theme (`sharedIconTheme`, `followIconTheme`) are not React, so they move from `@domicile-desktop/sdk-react` to `@domicile-desktop/sdk`: import them from `@domicile-desktop/sdk/per-desktop` and `@domicile-desktop/sdk/followed-icon-theme`.
