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
import { DEFAULT_BAR, runManganese } from "@domicile-desktop/manganese";
import { useWindows } from "@domicile-desktop/sdk-react/windows";
import "./window-count.css";

const WindowCount = () => (
  <span className="window-count">{useWindows().length} windows</span>
);

export const Shell = runManganese({
  bar: { ...DEFAULT_BAR, center: [...DEFAULT_BAR.center, <WindowCount key="count" />] },
});
```

To use a CSS tool such as Tailwind, add a `vite.config`
([Build config](SHELL-PACKAGING.md#build-config)).

More: [CUSTOM-BAR-ITEMS.md](/shells/manganese/shell/docs/CUSTOM-BAR-ITEMS.md),
[HOST-READOUTS.md](/shells/manganese/shell/docs/HOST-READOUTS.md).

## Take its parts

Each part of manganese is its own package: the bar and each bar item, window
management, the launcher, notifications, the clipboard, the lock screen, the
wallpaper. Mount the ones you want in your own shell. The list:
[shell-manganese](/shells/manganese/shell/README.md#packages), and how they
fit: [SOURCE.md](/shells/manganese/shell/docs/SOURCE.md).
