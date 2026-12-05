# @domicile-desktop/manganese-bar-module-sharing

A manganese bar item: the screen-sharing indicator, shown while an application
records the desktop. The agents in control are
[`manganese-bar-module-agents`](../agents/README.md)'s.

## Use

Put `<Sharing />` in a column of [`runManganese`](../../shell/README.md)'s
`bar`:

```tsx
import { runManganese } from "@domicile-desktop/manganese";
import { Sharing } from "@domicile-desktop/manganese-bar-module-sharing";

export const Shell = runManganese({
  bar: {
    center: [],
    left: [],
    right: [<Sharing key="sharing" />],
  },
});
```

It takes no props. It reads `useDomicile()`. See
[TOP-BAR.md](../../shell/docs/TOP-BAR.md).

## Test

```sh
bun run turbo test --filter @domicile-desktop/manganese-bar-module-sharing
```
