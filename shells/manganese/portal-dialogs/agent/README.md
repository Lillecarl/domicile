# @domicile-desktop/manganese-portal-dialog-agent

The dialog for the Agent portal: asks whether an agent may use the desktop, and which windows it may see.

## Exports

| Import | Module |
|---|---|
| `@domicile-desktop/manganese-portal-dialog-agent` | `AgentDialog.tsx` |

Mounted by [`PortalDialogs`](../all/README.md), which routes each
request to its dialog. A shell can render one itself, or pass
`AgentPortalDialog`, which takes `PortalDialogProps`, in `PortalDialogs`' `dialogs`
([Choosing dialogs](/docs/PORTALS.md#choosing-dialogs)). A shell that runs
Panda includes this package's `src` in its config.

`PortalDialogs`' tests in
[`@domicile-desktop/manganese-portal-dialogs`](../all/README.md) cover it.
