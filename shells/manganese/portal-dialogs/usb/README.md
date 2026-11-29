# @domicile-desktop/manganese-portal-dialog-usb

The dialog for the Usb portal: asks whether an application may use a USB device.

## Exports

| Import | Module |
|---|---|
| `@domicile-desktop/manganese-portal-dialog-usb` | `UsbDialog.tsx` |

Mounted by [`PortalDialogs`](../all/README.md), which routes each
request to its dialog. A shell can render one itself, or pass
`UsbPortalDialog`, which takes `PortalDialogProps`, in `PortalDialogs`' `dialogs`
([Choosing dialogs](/docs/PORTALS.md#choosing-dialogs)). A shell that runs
Panda includes this package's `src` in its config.

`PortalDialogs`' tests in
[`@domicile-desktop/manganese-portal-dialogs`](../all/README.md) cover it.
