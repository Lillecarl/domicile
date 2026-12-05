# @domicile-desktop/manganese-bar-module-battery

A manganese bar item: the battery charge.

## Use

Put `<Battery />` in a column of
[`runManganese`](../../shell/README.md)'s `bar`:

```tsx
import { runManganese } from "@domicile-desktop/manganese";
import { Battery } from "@domicile-desktop/manganese-bar-module-battery";

export const Shell = runManganese({
  bar: { center: [], left: [], right: [<Battery key="battery" />] },
});
```

It takes no props. It reads `useDomicile()`; UPower is watched once per desktop. See
[TOP-BAR.md](../../shell/docs/TOP-BAR.md).

## Quick settings

`@domicile-desktop/manganese-bar-module-battery/quick-settings` exports its parts
for [`QuickSettings`](../../shell/docs/TOP-BAR.md#quick-settings):
`BatteryCharge`.

## Test

```sh
bun run turbo test --filter @domicile-desktop/manganese-bar-module-battery
```
