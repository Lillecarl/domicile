---
"@domicile-desktop/manganese-browser": minor
"@domicile-desktop/manganese": minor
"@domicile-desktop/manganese-window-management": minor
"domicile": minor
---

Hide a part of a site from a browser window: **Hide this…** in the page's menu and **Hide…** in the pick card hide what was picked, everything like it or the section around it, with an Undo, and the shield shows them again. `PageMenuCommand.HideElement` is new; `PageElementPicker` takes `site` and `hideAt`, `PageMenuWindow` takes `hideAt`, `pageMenuFor`'s page takes `canHide`, and `AddressBar` and `SiteShield` take `onShowHidden`.
