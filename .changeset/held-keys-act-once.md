---
"@domicile-desktop/manganese-browser": minor
"@domicile-desktop/manganese-window-management": patch
"@domicile-desktop/sdk-component-library": patch
---

A held key acts once. A browser window's shortcuts don't repeat, apart from zoom: `runsOnPress` says which. A `ModalDialog` ignores the repeats of a held Enter or Space, which could answer it as it opened. An Electron app's auto-hidden menu bar stays hidden when Alt is let go after one of the desktop's shortcuts, or after Shift+Alt.
