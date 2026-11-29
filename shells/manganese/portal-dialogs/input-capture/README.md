# @domicile-desktop/manganese-portal-dialog-input-capture

The dialog for the InputCapture portal: asks whether an application may capture the pointer and keyboard.

## Exports

| Import | Module |
|---|---|
| `@domicile-desktop/manganese-portal-dialog-input-capture` | `InputCaptureDialog.tsx` |

Mounted by [`PortalDialogs`](../all/README.md), which routes each
request to its dialog. A shell can render one itself, or pass
`InputCapturePortalDialog`, which takes `PortalDialogProps`, in `PortalDialogs`' `dialogs`
([Choosing dialogs](/docs/PORTALS.md#choosing-dialogs)). A shell that runs
Panda includes this package's `src` in its config.

`PortalDialogs`' tests in
[`@domicile-desktop/manganese-portal-dialogs`](../all/README.md) cover it.
