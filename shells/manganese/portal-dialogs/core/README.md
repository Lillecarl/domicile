# @domicile-desktop/manganese-portal-dialog

The pieces Domicile's portal dialogs share: their presence, the screen, window and region pickers, the modal file picker, and how windows and sources are named.

## Exports

| Import | Module |
|---|---|
| `@domicile-desktop/manganese-portal-dialog/ModalFilePicker` | `ModalFilePicker.tsx` |
| `@domicile-desktop/manganese-portal-dialog/RegionPicker` | `RegionPicker.tsx` |
| `@domicile-desktop/manganese-portal-dialog/SourcePicker` | `SourcePicker.tsx` |
| `@domicile-desktop/manganese-portal-dialog/WindowIcon` | `WindowIcon.tsx` |
| `@domicile-desktop/manganese-portal-dialog/device-names` | `device-names.ts` |
| `@domicile-desktop/manganese-portal-dialog/frame-point` | `frame-point.ts` |
| `@domicile-desktop/manganese-portal-dialog/on-frame` | `on-frame.ts` |
| `@domicile-desktop/manganese-portal-dialog/picking` | `picking.ts` |
| `@domicile-desktop/manganese-portal-dialog/portal-dialog-props` | `portal-dialog-props.ts` |
| `@domicile-desktop/manganese-portal-dialog/presence` | `presence.ts` |
| `@domicile-desktop/manganese-portal-dialog/shown-windows` | `shown-windows.ts` |
| `@domicile-desktop/manganese-portal-dialog/source-choices` | `source-choices.tsx` |
| `@domicile-desktop/manganese-portal-dialog/source-name` | `source-name.ts` |
| `@domicile-desktop/manganese-portal-dialog/useWindowPreview` | `useWindowPreview.ts` |

The dialogs in the `@domicile-desktop/manganese-portal-dialog-<name>` packages build on
these. A piece only one dialog uses lives with that dialog. See [PORTALS.md](/docs/PORTALS.md).

## Test

```sh
bun run turbo test --filter @domicile-desktop/manganese-portal-dialog
```
