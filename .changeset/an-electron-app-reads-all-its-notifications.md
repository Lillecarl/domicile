---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

Looking at an Electron app on the engine reads every notification its process
sent, also those it sends itself rather than through `Notification`, as Claude
Desktop does: the host calls `Seen` on the notification server's
`com.domicile_desktop.Notifications` interface.
