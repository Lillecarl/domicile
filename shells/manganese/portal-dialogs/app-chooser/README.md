# @domicile-desktop/manganese-portal-dialog-app-chooser

The dialog for the AppChooser portal: picks the application to open a file or address with.

## Exports

| Import | Module |
|---|---|
| `@domicile-desktop/manganese-portal-dialog-app-chooser` | `AppChooserDialog.tsx` |

Mounted by [`PortalDialogs`](../all/README.md), which routes each
request to its dialog. A shell can render one itself, or pass
`AppChooserPortalDialog`, which takes `PortalDialogProps`, in `PortalDialogs`' `dialogs`
([Choosing dialogs](/docs/PORTALS.md#choosing-dialogs)). A shell that runs
Panda includes this package's `src` in its config.

`PortalDialogs`' tests in
[`@domicile-desktop/manganese-portal-dialogs`](../all/README.md) cover it.
