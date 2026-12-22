---
"@domicile-desktop/manganese": patch
"@domicile-desktop/manganese-launcher": patch
"@domicile-desktop/manganese-portal-dialog-screenshot": patch
"@domicile-desktop/manganese-portal-dialogs": patch
"@domicile-desktop/manganese-window-management": patch
"@domicile-desktop/sdk-component-library": patch
---

The launcher, clipboard and dialogs stay on the monitor they opened on and leave the others usable, and the screenshot picker covers every monitor. `PinnedDialog` keeps a `ModalDialog` on its screen, and `ModalDialog` takes `wide`.
