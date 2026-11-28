# @domicile-desktop/manganese-portal-dialog-global-shortcuts

The dialog for the GlobalShortcuts portal: reviews the chords an application asks to hold, and flags those taken.

## Exports

| Import | Module |
|---|---|
| `@domicile-desktop/manganese-portal-dialog-global-shortcuts` | `GlobalShortcutsDialog.tsx` |

Mounted by [`PortalDialogs`](../manganese-portal-dialogs/README.md), which routes each
request to its dialog. A shell can render one itself, or pass
`GlobalShortcutsPortalDialog`, which takes `PortalDialogProps`, in `PortalDialogs`' `dialogs`
([Choosing dialogs](/docs/PORTALS.md#choosing-dialogs)). A shell that runs
Panda includes this package's `src` in its config.

`PortalDialogs`' tests in
[`@domicile-desktop/manganese-portal-dialogs`](../manganese-portal-dialogs/README.md) cover it.
