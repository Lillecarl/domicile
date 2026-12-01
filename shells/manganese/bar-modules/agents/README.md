# @domicile-desktop/manganese-bar-module-agents

A manganese bar item: the agents in control of the desk, one pill for each
session, with what it reaches and did last, and buttons to change what it
reaches and stop it.

## Use

Put `<Agents />` in a column of [`runManganese`](../../shell/README.md)'s
`bar`:

```tsx
import { runManganese } from "@domicile-desktop/manganese";
import { Agents } from "@domicile-desktop/manganese-bar-module-agents";

export const Shell = runManganese({
  bar: {
    center: [],
    left: [],
    right: [<Agents key="agents" />],
  },
});
```

It takes no props. It reads `useDomicile()`. See
[TOP-BAR.md](../../shell/docs/TOP-BAR.md).

## Test

```sh
bun run turbo test --filter @domicile-desktop/manganese-bar-module-agents
```
