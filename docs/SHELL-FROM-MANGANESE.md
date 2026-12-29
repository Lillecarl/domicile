# Start from manganese

Manganese is Domicile's reference shell: a complete, ready-to-use desktop
([more about manganese](https://www.domicile-desktop.com/manganese)).

Manganese is also a set of React packages. Build your shell from it: change
its options, add your own bar items, or take its parts into a shell of your
own.

## Change its options

`runManganese` is manganese as a shell. Every option is optional:

```tsx
// shell.tsx
import { DEFAULT_BAR, runManganese } from "@domicile-desktop/manganese";
import { DEFAULT_KEYBINDINGS, exec } from "@domicile-desktop/manganese-window-management/keyboard/commands";

export const Shell = runManganese({
  bar: DEFAULT_BAR,
  floating: [{ app: "pinentry" }],
  keybindings: {
    keybindings: { ...DEFAULT_KEYBINDINGS, "Meta+Return": exec("foot") },
  },
});
```

```sh
domicile ./shell.tsx
```

- `bar`: the top bar's `left`, `center` and `right` columns
  ([TOP-BAR.md](/shells/manganese/shell/docs/TOP-BAR.md)).
- `keybindings`: the key table
  ([KEYS.md](/shells/manganese/window-management/docs/KEYS.md)).
- `floating`: windows that open floating
  ([WINDOW-MANAGEMENT.md](/shells/manganese/window-management/docs/WINDOW-MANAGEMENT.md#opening-floating)).
- `applications`: the launcher's hidden apps and bookmarks
  ([LAUNCHER.md](LAUNCHER.md)).
- `inboxes`: Gmail and Google Messages in the notification drawer
  ([TOP-BAR.md](/shells/manganese/shell/docs/TOP-BAR.md#inboxes)).
- `tab`, `tabRail`: the buttons on tabs and tab rails
  ([WINDOW-MANAGEMENT.md](/shells/manganese/window-management/docs/WINDOW-MANAGEMENT.md#tab-controls)).
- `theme`: colors, radii and other tokens
  ([Theming](guidelines/STYLING.md#theming)).
- `wallpapers`: each theme's pictures
  ([WALLPAPER.md](/shells/manganese/wallpaper/docs/WALLPAPER.md)).

The same `Shell` export in `~/.config/domicile/domicile.tsx` makes it your
desktop ([SHELL-CONFIG.md](SHELL-CONFIG.md#a-config-module)).

## Add a bar item

A bar item is a React component. It reads the desktop with
`@domicile-desktop/sdk-react`'s hooks and styles itself with a plain CSS import:

```tsx
// shell.tsx
import { DEFAULT_BAR, runManganese } from "@domicile-desktop/manganese";
import { useWindows } from "@domicile-desktop/sdk-react/windows";
import "./window-count.css";

/** How many native windows are open. `domicile.browser.windows` has the rest. */
const WindowCount = () => {
  const windows = useWindows().filter((window) => window.parent === undefined);
  return <span className="window-count">{windows.length} native windows</span>;
};

export const Shell = runManganese({
  bar: { ...DEFAULT_BAR, center: [...DEFAULT_BAR.center, <WindowCount key="count" />] },
});
```

```css
/* window-count.css */
.window-count {
  margin-inline-start: 12px;
}
```

To use a CSS tool such as Tailwind, add a `vite.config`
([Build config](SHELL-PACKAGING.md#build-config)).

More: [CUSTOM-BAR-ITEMS.md](/shells/manganese/shell/docs/CUSTOM-BAR-ITEMS.md),
[HOST-READOUTS.md](/shells/manganese/shell/docs/HOST-READOUTS.md).

## Take its parts

Each part of manganese is its own package
([the list](/shells/manganese/shell/README.md#packages)). This shell has its
wallpaper, and its bar with a clock, brightness and volume, around windows laid
out its own way:

```tsx
// shell.tsx
/// <reference types="@domicile-desktop/sdk-react/elements" />

// The styles for all of manganese's parts.
import "@domicile-desktop/manganese";

import { BarContext } from "@domicile-desktop/manganese-bar/bar-context";
import { TOP_BAR, TopBar } from "@domicile-desktop/manganese-bar/TopBar";
import { Brightness } from "@domicile-desktop/manganese-bar-module-brightness";
import { Clock } from "@domicile-desktop/manganese-bar-module-clock";
import { Volume } from "@domicile-desktop/manganese-bar-module-volume";
import { Wallpaper } from "@domicile-desktop/manganese-wallpaper/Wallpaper";
import { hostDisplays } from "@domicile-desktop/manganese-window-management/screens/host-displays";
import { DisplayProvider } from "@domicile-desktop/sdk-component-library/DisplayProvider";
import { Screen } from "@domicile-desktop/sdk-component-library/Screen";
import { useDisplays } from "@domicile-desktop/sdk-react/displays";
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import { mount } from "@domicile-desktop/sdk-react/mount";
import { useWindows } from "@domicile-desktop/sdk-react/windows";
import { useMemo } from "react";

/** A bar item of your own. */
const Terminal = () => {
  const { processes } = useDomicile();
  return (
    <button onClick={() => processes.launch(["foot"])} type="button">
      Terminal
    </button>
  );
};

const BAR = {
  left: [<Terminal key="terminal" />],
  center: [<Clock key="clock" />],
  right: [<Brightness key="brightness" />, <Volume key="volume" />],
};

/** A bar on each monitor. */
const Bars = () =>
  (useDisplays() ?? []).map(({ name }) => (
    <Screen key={name} name={name}>
      <BarContext value={{ locked: false, popsUp: false, screen: name }}>
        <TopBar layout={BAR} />
      </BarContext>
    </Screen>
  ));

/** Every window side by side, below the bar. */
const Windows = () => (
  <main
    style={{
      boxSizing: "border-box",
      display: "flex",
      gap: 8,
      height: "100vh",
      padding: `${TOP_BAR}px 8px 8px`,
    }}
  >
    {useWindows()
      .filter((window) => window.parent === undefined)
      .map(({ appId }) => (
        <app app-id={appId} key={appId} style={{ borderRadius: 8, flex: 1 }} />
      ))}
  </main>
);

const Desktop = () => {
  const domicile = useDomicile();
  // Made once: the provider starts over when its source changes.
  const displays = useMemo(() => hostDisplays(domicile), [domicile]);
  return (
    <DisplayProvider source={displays}>
      <Wallpaper files={domicile.files} theme="dark" />
      <Windows />
      <Bars />
    </DisplayProvider>
  );
};

export const Shell = mount(Desktop);
```

- **`import "@domicile-desktop/manganese"`** brings the styles for every part,
  and lets the page load the built-in wallpaper photos. Without it, the parts
  are unstyled.
- **`DisplayProvider`** tells the wallpaper and `Screen` where each monitor is.
- **`BarContext`** tells a bar's items which monitor they are on.
- **`theme`** picks the dark or the light photos.

Other parts need more:

| Bar items | Need |
|---|---|
| `Clock`, `Battery`, `Bluetooth`, `Brightness`, `Cast`, `Downloads`, `IdleInhibitor`, `Keymap`, `Sharing`, `Volume` | Nothing more |
| `Network`, `QuickSettings` | `PanelKeyboardContext`, from `@domicile-desktop/manganese-bar/panel-keyboard`: a function that takes the keyboard off the windows, for typing a password |
| `ThemeSwitch` | The component library's `Provider`, with a `theme` source |
| `LauncherButton`, `Mode`, `Notifications`, `Tray`, `WorkspaceSwitcher` | State that manganese's own desktop keeps |

For those last ones, and for tiling, the launcher or notifications, start from
[manganese's options](#change-its-options) instead. How manganese puts its
parts together: [SOURCE.md](/shells/manganese/shell/docs/SOURCE.md).

## Get types in your editor

Install the packages beside your shell or config:

```sh
bun add -d @domicile-desktop/manganese @domicile-desktop/sdk-react \
  @domicile-desktop/sdk @types/react @types/react-dom typescript
```

```json
// tsconfig.json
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

`bun x tsc` checks it. A misspelled option builds without an error, so
check after each change.
