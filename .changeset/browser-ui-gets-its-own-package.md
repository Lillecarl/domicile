---
"@domicile-desktop/manganese-browser": major
"@domicile-desktop/manganese-window-management": major
"@domicile-desktop/manganese-bar-module-tray": patch
"@domicile-desktop/manganese": patch
"@domicile-desktop/test-ci-workflows": patch
---

Manganese's browser UI moves out of `@domicile-desktop/manganese-window-management` into the new `@domicile-desktop/manganese-browser`: the address bar, menus, find bar, zoom, site permissions and the hooks that read a `<webview>`'s page state. `manganese-window-management/browser/AppMenuBar` and `manganese-window-management/browser/browser-command` are `manganese-browser/AppMenuBar` and `manganese-browser/browser-command`.
