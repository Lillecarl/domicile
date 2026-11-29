---
"@domicile-desktop/sdk-react": major
"@domicile-desktop/manganese-portal-dialog": minor
"@domicile-desktop/manganese-portal-dialog-access": minor
"@domicile-desktop/manganese-portal-dialog-account": minor
"@domicile-desktop/manganese-portal-dialog-agent": minor
"@domicile-desktop/manganese-portal-dialog-app-chooser": minor
"@domicile-desktop/manganese-portal-dialog-dynamic-launcher": minor
"@domicile-desktop/manganese-portal-dialog-file-chooser": minor
"@domicile-desktop/manganese-portal-dialog-global-shortcuts": minor
"@domicile-desktop/manganese-portal-dialog-input-capture": minor
"@domicile-desktop/manganese-portal-dialog-print": minor
"@domicile-desktop/manganese-portal-dialog-remote-desktop": minor
"@domicile-desktop/manganese-portal-dialog-screen-cast": minor
"@domicile-desktop/manganese-portal-dialog-screenshot": minor
"@domicile-desktop/manganese-portal-dialog-usb": minor
"@domicile-desktop/manganese-portal-dialog-wallpaper": minor
"@domicile-desktop/manganese-portal-dialogs": major
---

A shell chooses its portal dialogs. `PortalDialogs` takes `dialogs`, a
component per `PortalKind` typed by `PortalDialogProps<K>` from
`@domicile-desktop/manganese-portal-dialog/portal-dialog-props`, and draws
manganese's for the kinds left out. Each dialog package exports its dialog in
that shape (`AccessPortalDialog`, `ScreenCastPortalDialog`, …).
`usePortalRequests(domicile)` in `@domicile-desktop/sdk-react/portals` takes the
desktop and lists the open requests, each with its own `answer`; it is empty
before the first push. `DialogDesktop` moved from
`@domicile-desktop/manganese-portal-dialogs` to `portal-dialog-props`.
