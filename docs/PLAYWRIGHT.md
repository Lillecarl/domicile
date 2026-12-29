# Scripting the desktop with Playwright

A script drives the desktop's browser windows over the Chrome DevTools
Protocol, as Playwright drives Chrome. It has your own sign-ins, so it's off
until you turn it on.

## Let a script in

1. Turn it on in the config ([SHELL-CONFIG.md](SHELL-CONFIG.md#agents)):

   ```json
   { "agents": { "debugging": true } }
   ```

2. Run the script. The desktop asks about it as it does an agent
   ([AGENTS.md](AGENTS.md)). Pick **Full control**: a script drives every
   window, so it's refused with only some.
3. While it runs, its name sits in the bar. **Stop** there hangs up on it, and
   so does turning `agents.debugging` off.

## Write a script

With [Bun](https://bun.sh) 1.4.2 or later:

```sh
bun add -d @domicile-desktop/playwright @playwright/test
```

No Playwright browser is needed: skip `playwright install`.

```ts
// notes.ts
import { connectDesk } from "@domicile-desktop/playwright";

await using desk = await connectDesk({ name: "Notes" });

// A browser window, as a Playwright page.
const page = await desk.open("https://example.com/");
const heading = await page.getByRole("heading").textContent();

// A native app. It starts in your home folder.
const editor = await desk.launch([
  "gnome-text-editor",
  "--standalone",
  "notes.txt",
]);
await editor.getByRole("textbox").fill(heading ?? "");
await editor.press("ctrl+s");

await desk.screenshot({ path: "desk.png" });
```

```sh
bun notes.ts
```

- `connectDesk` runs `domicile`, so run the script on the desktop it drives.
- The shell must draw [browser windows](SHELL-BROWSER-WINDOWS.md), as manganese
  does. On one that draws none, clicks and keys in a page fail.
- Windows it opens go on a workspace you aren't on, and never take your focus.
  They stay open when it ends.
- `desk.pages()` are the browser windows it opened.
  `connectDesk({ everyWindow: true })` adds yours.
- `desk.windows()` are the native ones. `getByRole` takes ARIA roles or the
  app's own; `domicile accessibility --window <id>` prints them.
- `connectDesk({ shell: true })` gives the shell's page as `desk.shell`.

## Write a test

```ts
// tasks.test.ts
import { expect, test } from "@domicile-desktop/playwright/test";

test("adds a task", async ({ page, desk }) => {
  await page.goto("http://localhost:3000/");
  await page.getByLabel("New task").fill("Milk");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listitem")).toHaveText(["Milk"]);

  const app = await desk.launch(["my-app"]);
  await app.getByRole("button", { name: "Refresh" }).click();
  await expect.poll(() => app.getByRole("listitem").count()).toBe(1);
});
```

Run it with `bun x playwright test`.

- Set `workers: 1` in `playwright.config.ts`: every test shares one desktop.
- Remember the script when the desktop asks, or it asks on every run.
- `page` opens for the test and closes after it. `context` is your own browser,
  so `use` options that make a context, such as `baseURL` and `viewport`, do
  nothing. `browser` is still a separate one: leave it alone.
- When a test fails, Playwright saves the text of a page it knows, and pictures
  and traces if set to. With `deskOptions: { everyWindow: true }`, that can be
  one of yours.
- Native elements have no `expect(locator)` matchers. Use `expect.poll`.

## Limits

- With `everyWindow`, a dialog in a window the script didn't open is yours to
  answer. It can't connect until you have.
- Text for a native app's `fill` or `type` goes through a command line: at most
  128 KiB, and other accounts on the machine may see it.
- `context.grantPermissions` needs an `origin`.
- `launch` takes the next window to open with the script's keyboard. After one
  that timed out, that can be the late program's.
- GTK 4 apps refuse `focus()`. `fill()` and `click()` work without it.

## What it reaches

| | |
|---|---|
| Browser windows | Those it opened, or every one with `everyWindow`, with their frames and workers. Never the desktop's own apps, such as History, or a page from a file. |
| The shell's page | Only when asked for, and only while no private window is open: one that opens ends the script. |
| Private windows | Never. |
| Cookies | Those of the page it asks on, to read. A page it opens can set its own site's, as `document.cookie` or a response from `route.fulfill` does, and they last. `context.cookies()` and `addCookies()` are refused. |
| Files | `setInputFiles` takes contents (`{ name, mimeType, buffer }`). Playwright tries a path again until it times out. |
| A locked desktop | What its pages send, but no pictures. It can't act until it's unlocked. |

A script can't quit the browser, clear your cookies, or change where downloads go:
those are yours. On a site you're signed in to, its pages act as you. Pages load
only `http`, `https` and `data` addresses. The full list of methods is
`debug_pipe_rules.cc`, and
[CONTROL-CHANNEL.md](/platform/core/engine/docs/CONTROL-CHANNEL.md) says why.

## Without Playwright

`domicile debug-pipe` ([CLI.md](CLI.md#domicile-debug-pipe---shell-name))
carries the protocol on stdin and stdout, one JSON message per line, for any
other DevTools client.
