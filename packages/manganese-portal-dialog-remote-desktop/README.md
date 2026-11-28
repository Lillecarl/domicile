# @domicile-desktop/manganese-portal-dialog-remote-desktop

The dialog for the RemoteDesktop portal: asks whether an application may control the pointer and keyboard.

## Exports

| Import | Module |
|---|---|
| `@domicile-desktop/manganese-portal-dialog-remote-desktop` | `RemoteDesktopDialog.tsx` |

Mounted by [`PortalDialogs`](../manganese-portal-dialogs/README.md), which routes each
request to its dialog. A shell can render one itself, or pass
`RemoteDesktopPortalDialog`, which takes `PortalDialogProps`, in `PortalDialogs`' `dialogs`
([Choosing dialogs](/docs/PORTALS.md#choosing-dialogs)). A shell that runs
Panda includes this package's `src` in its config.

`PortalDialogs`' tests in
[`@domicile-desktop/manganese-portal-dialogs`](../manganese-portal-dialogs/README.md) cover it.
