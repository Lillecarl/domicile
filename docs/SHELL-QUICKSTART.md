# Shell quickstart

A shell is a web page that draws the desktop. Each window is an `<app>`
element: put it where the window goes and style it with CSS. Write it in React
or in plain JavaScript.

## 1. Install Domicile

Install it from your distribution's packages or Nix:
[Install](INSTALL.md).

## 2. Write a shell

<!-- tab: React -->

`shell.tsx`, anywhere:

```tsx
/// <reference types="@domicile-desktop/sdk-react/elements" />

import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import { mount } from "@domicile-desktop/sdk-react/mount";
import { useFocusedWindow, useWindows } from "@domicile-desktop/sdk-react/windows";
import { useEffect } from "react";

/** Every window side by side, the focused one outlined. */
const Desktop = () => {
  const focused = useFocusedWindow();
  // Menus and tooltips have a parent. This shell leaves them out.
  const windows = useWindows().filter((window) => window.parent === undefined);
  return (
    <main
      style={{
        boxSizing: "border-box",
        display: "flex",
        gap: 8,
        height: "100vh",
        padding: 8,
      }}
    >
      {windows.map((window) => (
        <app
          app-id={window.appId}
          key={window.appId}
          style={{
            borderRadius: 8,
            flex: 1,
            outline: window.appId === focused ? "2px solid royalblue" : "none",
          }}
        />
      ))}
      <Launcher />
    </main>
  );
};

/** A box that runs the command typed in it, and a terminal on Meta+Enter. */
const Launcher = () => {
  const { keyboard, processes } = useDomicile();
  useEffect(() => {
    keyboard.grab("Meta+Return");
    const unlisten = keyboard.on("shortcut", ({ chord }) => {
      if (chord === "Meta+Return") {
        processes.launch(["kitty"]);
      }
    });
    return () => {
      unlisten();
      keyboard.ungrab("Meta+Return");
    };
  }, [keyboard, processes]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const command = String(
          new FormData(event.currentTarget).get("command"),
        );
        const argv = command.split(" ").filter(Boolean);
        if (argv.length > 0) {
          processes.launch(argv);
        }
        event.currentTarget.reset();
      }}
      style={{ bottom: 16, left: "50%", position: "fixed", translate: "-50%" }}
    >
      <input name="command" placeholder="Run an app, like firefox" />
    </form>
  );
};

export const Shell = mount(Desktop);
```

- `mount(Desktop)` is the shell: Domicile calls it with the desktop.
- `useWindows()` is every native app's window, and rerenders when one opens or
  closes.
- `<app app-id>` shows that window. A click on it gives it the keyboard; a new
  window does not take it.
- `Launcher` starts apps: type a command in the box at the bottom, such as
  `firefox`, and press Enter. Meta+Enter opens `kitty`; change it to your
  terminal. `keyboard.grab` takes the chord from apps.

<!-- tab: JavaScript -->

`shell.js`, anywhere:

```js
/** Every window side by side, the focused one outlined. */
export const Shell = (root, domicile) => {
  const main = document.createElement("main");
  main.style.cssText =
    "box-sizing: border-box; display: flex; gap: 8px; height: 100vh; padding: 8px";
  root.append(main);
  const shown = new Map();

  const draw = () => {
    // Menus and tooltips have a parent. This shell leaves them out.
    const windows = domicile.windows.list.filter(
      (window) => window.parent === undefined,
    );
    for (const [appId, app] of shown) {
      if (!windows.some((window) => window.appId === appId)) {
        app.remove();
        shown.delete(appId);
      }
    }
    for (const { appId } of windows) {
      let app = shown.get(appId);
      if (app === undefined) {
        app = document.createElement("app");
        app.setAttribute("app-id", appId);
        app.style.cssText = "border-radius: 8px; flex: 1";
        main.append(app);
        shown.set(appId, app);
      }
      app.style.outline =
        appId === domicile.windows.focused ? "2px solid royalblue" : "none";
    }
  };

  draw();
  domicile.windows.on("change", draw);
  domicile.windows.on("focuschange", draw);

  // A box that runs the command typed in it.
  const launcher = document.createElement("form");
  launcher.style.cssText =
    "bottom: 16px; left: 50%; position: fixed; translate: -50%";
  launcher.innerHTML = `<input name="command" placeholder="Run an app, like firefox">`;
  launcher.addEventListener("submit", (event) => {
    event.preventDefault();
    const argv = launcher.command.value.split(" ").filter(Boolean);
    if (argv.length > 0) {
      domicile.processes.launch(argv);
    }
    launcher.reset();
  });
  root.append(launcher);

  // A terminal on Meta+Enter.
  domicile.keyboard.grab("Meta+Return");
  domicile.keyboard.on("shortcut", ({ chord }) => {
    if (chord === "Meta+Return") {
      domicile.processes.launch(["kitty"]);
    }
  });
};
```

- `Shell` is the shell: Domicile calls it with the page's `<body>` and the
  desktop.
- `domicile.windows.list` is every native app's window. `change` says one
  opened, closed or changed, and `focuschange` that another has the keyboard.
- `<app app-id>` shows that window. A click on it gives it the keyboard; a new
  window does not take it.
- The `<form>` starts apps: type a command in the box at the bottom, such as
  `firefox`, and press Enter. Meta+Enter opens `kitty`; change it to your
  terminal. `keyboard.grab` takes the chord from apps.

<!-- /tabs -->

## 3. Run it

<!-- tab: React -->

```sh
domicile ./shell.tsx
```

Domicile builds it, with React and `@domicile-desktop/*` from its own
install. There is no project to set up.

<!-- tab: JavaScript -->

```sh
domicile ./shell.js
```

It imports nothing, so Domicile runs it as it is. There is no project to set
up.

<!-- /tabs -->

- In a desktop session it opens in a window; from a console login it takes
  the screen.
- It prints its `WAYLAND_DISPLAY`. Start an app from the same session with
  that set and it opens on your shell.

![The quickstart shell: nvim and a film side by side](media/shell-quickstart.png)

## 4. Change it

Edit the shell, then, in a terminal on the desktop:

<!-- tab: React -->

```sh
domicile load-shell ./shell.tsx
```

<!-- tab: JavaScript -->

```sh
domicile load-shell ./shell.js
```

<!-- /tabs -->

- Windows stay open across the reload.
- Errors the shell logs are in `domicile logs`.

For your editor's types, install the packages beside it:

<!-- tab: React -->

```sh
bun add -d @domicile-desktop/sdk-react @domicile-desktop/sdk @types/react
```

and add a `tsconfig.json`:

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "lib": ["esnext", "dom", "dom.iterable"],
    "module": "esnext",
    "moduleResolution": "bundler",
    "noEmit": true,
    "strict": true,
    "target": "esnext"
  }
}
```

<!-- tab: JavaScript -->

```sh
bun add -d @domicile-desktop/sdk
```

Then put `// @ts-check` at the top of `shell.js` and
`/** @type {import("@domicile-desktop/sdk/shell").Shell} */` above `Shell`.

<!-- /tabs -->

## Next

- [Start from manganese](SHELL-FROM-MANGANESE.md) instead of from nothing.
- [How a shell works](WRITING-A-SHELL.md): windows, popups, focus, keys,
  options.
- [Hooks](/platform/sdk/react/README.md): displays, theme, idle, lock, portals.
- [Browser windows](SHELL-BROWSER-WINDOWS.md) are `<webview>`s. This shell draws
  none, so links, and apps you [build](BUILD-AN-APP.md), open unseen.
- [Dialogs](SHELL-DESKTOP-EVENTS.md#application-dialogs): this shell draws
  none, so an app that asks for a file picker or a screen share waits. Mount
  `<PortalDialogs />` to draw them all, or refuse them.
- [Lock screen](SHELL-IDLE-AND-LOCK.md#locking): this shell draws none. A
  desktop also locks by itself before the machine sleeps, and then nothing here
  takes your password. Draw a password field while `session.locked` is `true`
  before you use the shell as your desktop.
- [Ship it](SHELL-PACKAGING.md): bundle and distribute your shell.
- This shell is [`examples/shells/react`](/examples/shells/react) in React,
  [`examples/shells/vanilla`](/examples/shells/vanilla) in JavaScript and
  [`examples/shells/dioxus`](/examples/shells/dioxus) in Rust.
