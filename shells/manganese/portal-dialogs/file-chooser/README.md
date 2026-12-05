# @domicile-desktop/manganese-portal-dialog-file-chooser

The dialog for the FileChooser portal: picks files or a folder to open or save.

## Exports

| Import | Module |
|---|---|
| `@domicile-desktop/manganese-portal-dialog-file-chooser` | `FileChooserDialog.tsx` |

Mounted by [`PortalDialogs`](../all/README.md), which routes each
request to its dialog. A shell can render one itself, or pass
`FileChooserPortalDialog`, which takes `PortalDialogProps`, in `PortalDialogs`' `dialogs`
([Choosing dialogs](/docs/PORTALS.md#choosing-dialogs)). A shell that runs
Panda includes this package's `src` in its config.

`PortalDialogs`' tests in
[`@domicile-desktop/manganese-portal-dialogs`](../all/README.md) cover it.
