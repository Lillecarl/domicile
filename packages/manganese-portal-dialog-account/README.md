# @domicile-desktop/manganese-portal-dialog-account

The dialog for the Account portal: asks whether to share the user's name and picture with an application.

## Exports

| Import | Module |
|---|---|
| `@domicile-desktop/manganese-portal-dialog-account` | `AccountDialog.tsx` |

Mounted by [`PortalDialogs`](../manganese-portal-dialogs/README.md), which routes each
request to its dialog. A shell can render one itself, or pass
`AccountPortalDialog`, which takes `PortalDialogProps`, in `PortalDialogs`' `dialogs`
([Choosing dialogs](/docs/PORTALS.md#choosing-dialogs)). A shell that runs
Panda includes this package's `src` in its config.

`PortalDialogs`' tests in
[`@domicile-desktop/manganese-portal-dialogs`](../manganese-portal-dialogs/README.md) cover it.
