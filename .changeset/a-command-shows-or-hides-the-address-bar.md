---
"@domicile-desktop/manganese-browser": minor
"@domicile-desktop/manganese-window-management": minor
---

`address-bar toggle|show|hide` shows or hides a browser window's address bar on
the same page, and runs on a named window with `--window`. `addressBar(change)`
builds it. A window whose bar is hidden shows a read-only address once its page
leaves the origin the bar was hidden at, as an app window does. Hiding an app
window's bar again restores the app's origin. A browser window's record has
`barHiddenAt`, the address its bar was hidden at, and `appStart`, the address an
app window opened at.
`reopen` brings a browser window back with its bar shown or hidden as it was.
`AppAddress` takes `isPrivate`, and hides a private window's site from agents.
