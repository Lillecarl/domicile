---
"@domicile-desktop/builder": patch
"@domicile-desktop/sdk-component-library": major
"@domicile-desktop/manganese": patch
"@domicile-desktop/manganese-bar-module-sharing": patch
"@domicile-desktop/manganese-window-management": patch
"@domicile-desktop/manganese-portal-dialog": major
"@domicile-desktop/manganese-portal-dialog-access": major
"@domicile-desktop/manganese-portal-dialog-account": major
"@domicile-desktop/manganese-portal-dialog-agent": major
"@domicile-desktop/manganese-portal-dialog-app-chooser": major
"@domicile-desktop/manganese-portal-dialog-dynamic-launcher": major
"@domicile-desktop/manganese-portal-dialog-file-chooser": major
"@domicile-desktop/manganese-portal-dialog-global-shortcuts": major
"@domicile-desktop/manganese-portal-dialog-input-capture": major
"@domicile-desktop/manganese-portal-dialog-print": major
"@domicile-desktop/manganese-portal-dialog-remote-desktop": major
"@domicile-desktop/manganese-portal-dialog-screen-cast": major
"@domicile-desktop/manganese-portal-dialog-screenshot": major
"@domicile-desktop/manganese-portal-dialog-usb": major
"@domicile-desktop/manganese-portal-dialog-wallpaper": major
"@domicile-desktop/manganese-portal-dialogs": major
"@domicile-desktop/sdk": patch
"@domicile-desktop/shell-simple": patch
"@domicile-desktop/test-support": patch
---

`PortalDialogs` moved from `@domicile-desktop/component-library/PortalDialogs`
to the new `@domicile-desktop/manganese-portal-dialogs` package. Each portal's dialog is
its own `@domicile-desktop/manganese-portal-dialog-<name>` package, on the shared pieces
in `@domicile-desktop/manganese-portal-dialog`, which has `shown-windows` and
`source-name`. The component library exports `useSpringFrom` for the modal file
picker.
