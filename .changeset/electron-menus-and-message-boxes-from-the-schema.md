---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"@domicile-desktop/sdk": patch
"domicile": patch
---

An Electron app's menu bar, popup menus and message boxes go to the engine as lines its schema names, so the engine reads them with the generated reader rather than a parser of its own. The wire's C++ generator now declares ahead a struct that a list in it holds, as a menu entry holds its submenu.
