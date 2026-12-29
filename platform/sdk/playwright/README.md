# @domicile-desktop/playwright

Drives a running Domicile desktop with Playwright: browser windows as pages,
and native apps through their accessibility trees.

```ts
import { connectDesk } from "@domicile-desktop/playwright";

await using desk = await connectDesk({ name: "Inbox check" });
const page = await desk.open("https://mail.example/");
await page.getByRole("button", { name: "Compose" }).click();
```

[PLAYWRIGHT.md](/docs/PLAYWRIGHT.md) says how to let a script in, and what it
reaches.

## How it works

- `domicile debug-pipe` carries the DevTools Protocol, and `src/debug-pipe.ts`
  hands it to Playwright as a transport. `src/listener.ts` says what it changes
  on the way, and keeps the user's own windows from Playwright.
- The engine drops keys and clicks sent before a page has drawn, so
  `src/input-gate.ts` holds them until then.
- Everything else is a `domicile` command: `list-windows`, `accessibility`,
  `accessibility-act`, `key`, `type`, `exec` and `screenshot`.
- The script's own keyboard goes to the windows it opens, so it never takes the
  user's focus.

## Test

```sh
bun run --cwd platform/sdk/playwright test:unit
```
