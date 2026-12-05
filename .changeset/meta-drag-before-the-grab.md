---
"@domicile-desktop/engine": patch
"domicile": patch
"@domicile-desktop/sdk": patch
"@domicile-desktop/manganese-window-management": patch
---

Meta+drag moves a window and Meta+right-drag resizes it even when the button is pressed together with Meta or just after it. A press made with Meta held, and its drag and release, now reach the shell's page over a `<webview>` instead of the page in it.
