# @domicile-desktop/manganese-bar-module-bluetooth

A manganese bar item: Bluetooth and its devices panel.

## Use

Put `<Bluetooth />` in a column of
[`runManganese`](../../shell/README.md)'s `bar`:

```tsx
import { runManganese } from "@domicile-desktop/manganese";
import { Bluetooth } from "@domicile-desktop/manganese-bar-module-bluetooth";

export const Shell = runManganese({
  bar: { center: [], left: [], right: [<Bluetooth key="bluetooth" />] },
});
```

It takes no props. It reads `useDomicile()` and `useBar()`; BlueZ is watched once per desktop. See
[TOP-BAR.md](../../shell/docs/TOP-BAR.md).

## Quick settings

`@domicile-desktop/manganese-bar-module-bluetooth/quick-settings` exports its parts
for [`QuickSettings`](../../shell/docs/TOP-BAR.md#quick-settings):
`BluetoothIndicator`, `BluetoothToggle` and `BluetoothDevices`.

## Test

```sh
bun run turbo test --filter @domicile-desktop/manganese-bar-module-bluetooth
```
