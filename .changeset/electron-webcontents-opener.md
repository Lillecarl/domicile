---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

Electron apps:

- A window opened by a page's `window.open` has `webContents.opener`, the opening window's main frame, until that window closes. A noopener window, a link's, a middle click's and a window the app made have `null`, as in Electron.
- `session.setPermissionCheckHandler` works: a page's permission checks (`navigator.permissions.query`, `Notification.permission`, device labels) read the handler's answers. The engine can't wait for the app, so it answers from the handler's last answer for the page's origins, and a changed answer is seen one check late.
