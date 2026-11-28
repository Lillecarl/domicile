# @domicile-desktop/manganese-portal-dialog-print

The dialog for the Print portal: picks a printer, or a PDF to save, and the print settings.

## Exports

| Import | Module |
|---|---|
| `@domicile-desktop/manganese-portal-dialog-print` | `PrintDialog.tsx` |

Mounted by [`PortalDialogs`](../manganese-portal-dialogs/README.md), which routes each
request to its dialog. A shell can render one itself, or pass
`PrintPortalDialog`, which takes `PortalDialogProps`, in `PortalDialogs`' `dialogs`
([Choosing dialogs](/docs/PORTALS.md#choosing-dialogs)). A shell that runs
Panda includes this package's `src` in its config.

`PortalDialogs`' tests in
[`@domicile-desktop/manganese-portal-dialogs`](../manganese-portal-dialogs/README.md) cover it.
