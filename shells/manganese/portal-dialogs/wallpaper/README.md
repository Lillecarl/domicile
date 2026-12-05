# @domicile-desktop/manganese-portal-dialog-wallpaper

The dialog for the Wallpaper portal: asks whether an application may set the wallpaper, with a preview.

## Exports

| Import | Module |
|---|---|
| `@domicile-desktop/manganese-portal-dialog-wallpaper` | `WallpaperDialog.tsx` |

Mounted by [`PortalDialogs`](../all/README.md), which routes each
request to its dialog. A shell can render one itself, or pass
`WallpaperPortalDialog`, which takes `PortalDialogProps`, in `PortalDialogs`' `dialogs`
([Choosing dialogs](/docs/PORTALS.md#choosing-dialogs)). A shell that runs
Panda includes this package's `src` in its config.

`PortalDialogs`' tests in
[`@domicile-desktop/manganese-portal-dialogs`](../all/README.md) cover it.
