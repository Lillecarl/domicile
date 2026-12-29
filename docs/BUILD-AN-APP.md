# Build an app

An app on Domicile is web code in an app window: no address bar, its own
icon in the launcher, and a window that tiles like any other. There are two
kinds. Try yours on [manganese](RUNNING-A-DESKTOP.md): a shell of your own shows
it once it draws [browser windows](SHELL-BROWSER-WINDOWS.md).

| | A web app | An app module |
|---|---|---|
| Is | A website | A JavaScript module on the machine |
| Reaches | What any site does | Files, processes and D-Bus too |
| Ships as | A URL | A directory, and a desktop entry |
| Examples | Any site with a manifest | Domicile's Settings and History |

## A web app

A site with a web app manifest is an app already:

```sh
domicile open --app https://excalidraw.com/      # open it once
domicile install-app https://excalidraw.com/     # add it to the launcher
```

`install-app` names and draws it from the site's
[web app manifest](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest).
Without a manifest, `install-app` refuses the site: write a
[desktop entry](#ship-it) that runs `domicile open --app <url>` instead. An app
shares the browser's profile, extensions and site permissions. Links that
leave its site open in a browser window. Design:
[WEB-APPS.md](architecture/WEB-APPS.md).

## An app module

An app module exports `main`, which Domicile calls with an element to draw in
and the desktop, as it calls a shell's `Shell`. With React, `mount` is a
`main`; in plain JavaScript, `main` draws into the element itself:

<!-- tab: React -->

```tsx
// src/main.tsx: a note, kept in ~/notes.txt.
import { useAppDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import { mount } from "@domicile-desktop/sdk-react/mount";
import { useEffect, useState } from "react";

const PATH = "notes.txt";

const Notes = () => {
  const { files } = useAppDomicile();
  const [text, setText] = useState<string | undefined>(undefined);

  useEffect(() => {
    files.readText(PATH).then(
      (read) => setText(read.unwrapOr("")),
      (error: unknown) => console.error(error),
    );
  }, [files]);

  return text === undefined ? null : (
    <textarea
      autoFocus
      defaultValue={text}
      onBlur={(event) => {
        files.write(PATH, event.currentTarget.value).catch(console.error);
      }}
      style={{ blockSize: "100vh", inlineSize: "100%" }}
    />
  );
};

document.title = "Notes";

export const main = mount(Notes);
```

<!-- tab: JavaScript -->

```js
// src/main.js: a note, kept in ~/notes.txt.
const PATH = "notes.txt";

export const main = async (root, domicile) => {
  document.title = "Notes";
  const read = await domicile.files.readText(PATH);
  const text = document.createElement("textarea");
  text.value = read.unwrapOr("");
  text.style.cssText = "block-size: 100vh; inline-size: 100%";
  text.addEventListener("blur", () => {
    domicile.files.write(PATH, text.value).catch(console.error);
  });
  root.append(text);
  text.focus();
};
```

<!-- /tabs -->

- `useAppDomicile()`, or `main`'s second argument, is what the app may use:
  `files`, `processes` and `dbus`
  ([SHELL-SYSTEM-ACCESS.md](SHELL-SYSTEM-ACCESS.md)). A relative path starts
  at the home folder. An app hears no desktop events and cannot
  touch windows, input or the lock.
- Each call answers a `Result`: `Ok` with the answer, `Err` with why.
- Set `document.title`. Without it, the window is titled with the app's
  `domicile://` address.
- An app can show web pages in a `<webview>`
  ([APP-MODULES.md](architecture/APP-MODULES.md#webview)). In React, put
  `/// <reference types="@domicile-desktop/sdk-react/elements" />` at the top
  of the file for its type.
- `prefers-color-scheme` and `prefers-reduced-motion` follow the desktop.
- `watchPortalAppearance` from `@domicile-desktop/sdk/portal-appearance` gives
  you the desktop's accent color, contrast and reduced motion, live.
- `watchThemeOverrides` from `@domicile-desktop/sdk/theme-overrides` gives you the
  colors, corners and spacing the user gave the shell in
  [the config's `theme` option](use/APPEARANCE.md#your-own-colors), live.
- The component library does both for you:
  [With the component library](#with-the-component-library).

### With the component library

[Its components](/platform/sdk/component-library/README.md) look like the
desktop's own. Root the app in its `Provider`, and follow the desktop before you
mount. The page draws nothing until `main` resolves, so it opens in the
desktop's look:

```tsx
// src/main.tsx, with `Notes` from above
import type { AppMain } from "@domicile-desktop/sdk/app";
import { mediaThemeSource } from "@domicile-desktop/sdk-component-library/media-theme-source";
import { followPortalAppearance } from "@domicile-desktop/sdk-component-library/portal-appearance";
import { followThemeOverrides } from "@domicile-desktop/sdk-component-library/theme-overrides";
import { Provider } from "@domicile-desktop/sdk-component-library/Provider";
import { mount } from "@domicile-desktop/sdk-react/mount";
import { token } from "../styled-system/tokens";

const theme = mediaThemeSource(); // light or dark, as the desktop is

const App = () => (
  <Provider theme={theme}>
    <Notes />
  </Provider>
);

export const main: AppMain = async (root, domicile) => {
  document.title = "Notes";
  await Promise.all([
    followPortalAppearance(domicile), // accent, contrast and motion
    followThemeOverrides(domicile, { token }), // the user's own colors
  ]);
  mount(App)(root, domicile);
};
```

`token` comes from [Panda CSS](https://panda-css.com). Generate it once, and
again when you update the library:

```ts
// panda.config.ts
import { domicilePreset } from "@domicile-desktop/sdk-component-library/pandacss-preset";
import { defineConfig } from "@pandacss/dev";

export default defineConfig({
  hash: true, // as the library's own CSS is
  include: ["./src/**/*.tsx"],
  outdir: "styled-system",
  presets: [domicilePreset],
});
```

```sh
bun add @domicile-desktop/sdk-component-library
bun add -d @pandacss/dev@2
bunx --bun panda codegen
```

To style with Panda's `css()` too, add its PostCSS plugin and stylesheet as in
[SHELL-PACKAGING.md](SHELL-PACKAGING.md#panda-with-manganeses-tokens).

### Build it

A JavaScript app that imports no packages needs no build:

```sh
domicile open --app ./src/main.js
```

Build any other into one module, as a shell is built.
[`shellBuild`](/platform/sdk/vite/README.md) puts its CSS in the module, which
Domicile's page needs:

```ts
// vite.config.ts
import { shellBuild } from "@domicile-desktop/sdk-vite";
import { defineConfig } from "vite";

const app = shellBuild({ entry: "src/main.tsx", fileName: "notes.js" });

export default defineConfig({
  base: "./",
  build: { ...app.build, outDir: "dist" },
  plugins: app.plugins,
});
```

```sh
echo '{ "type": "module" }' > package.json   # in a new project
bun add @domicile-desktop/sdk-react @domicile-desktop/sdk react react-dom
bun add -d vite @domicile-desktop/sdk-vite
bunx --bun vite build
domicile open --app ./dist/notes.js
```

- The module's directory is the app: every file under it is served, and
  nothing outside it is.
- `domicile open --app ./dist/notes.js#today` opens it at `#today`, as
  `location.hash`, for a launcher entry or a link that opens one of its
  pages.
- Its storage (`localStorage`, IndexedDB) is its own, kept by that directory.
- Several windows of one app share it. Coordinate them with
  `BroadcastChannel`.

### Ship it

Install the directory anywhere, with a desktop entry so the launcher lists
it:

```ini
[Desktop Entry]
Type=Application
Name=Notes
Icon=accessories-text-editor
Exec=domicile open --app /usr/share/notes/notes.js
```

Design and security: [APP-MODULES.md](architecture/APP-MODULES.md).
