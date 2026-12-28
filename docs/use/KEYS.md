# Keys

Manganese uses [sway](https://swaywm.org)'s keys on the Meta key (the Windows
or Super key). **Settings › Keyboard** lists every shortcut on your desktop,
your extensions' and apps' too, and says when two things want the same keys.

## Windows

| Keys | Does |
|---|---|
| Meta+H/J/K/L, Meta+arrows | Focus the window left, down, up or right |
| Three-finger swipe left / down / up / right | Focus the window that way |
| Meta+Shift+H/J/K/L, Meta+Shift+arrows | Move the window that way, onto the next monitor past the edge |
| Meta+Shift+Q | Close the window |
| Meta+F | Fullscreen on this monitor |
| Meta+Shift+F | Fullscreen across every monitor |
| Meta+Shift+Tab | Float the window, or tile it again |
| Meta+Tab | Switch between floating and tiled windows |
| Meta+Minus | Show or hide the scratchpad |
| Four-finger swipe down / up | Pull the scratchpad down / push it back up, once the overview is closed |
| Meta+Shift+Minus | Move the window to the scratchpad |

## Workspaces

| Keys | Does |
|---|---|
| Meta+1 … Meta+0 | Go to workspace 1–10 |
| Meta+Shift+1 … Meta+Shift+0 | Send the window to workspace 1–10 |
| Four-finger swipe left / right | Go to the next / previous workspace on this monitor |
| Touchscreen: swipe in from the right / left edge | Go to the next / previous workspace on this monitor |
| Meta tapped alone, Meta+O, four-finger pinch in, four-finger swipe up | [The overview](WINDOWS.md#overview): your workspaces side by side |

## Layout

| Keys | Does |
|---|---|
| Meta+W | Stacked group back to tabs; otherwise merges the groups side by side into one tabbed group |
| Meta+S | Stacked |
| Meta+E | Splits a group's tabs side by side, switching between across and down |
| Meta+B / Meta+V | Move the window out of its group, to the right / below |
| Meta+G | Turn the tab into a group of its own, nested inside its group |
| Meta+A / Meta+Shift+A | Select the window's group / back to the window |

## The desktop

| Keys | Does |
|---|---|
| Meta+Space, Meta+D, Meta+T, spreading three fingers | [The launcher](LAUNCHER.md) |
| Meta+Return | The [terminal](FIRST-STEPS.md#open-a-terminal) your config names |
| Meta+Shift+T | Bring back the window you closed last, where it was |
| Meta+M, held | [Dictation](DICTATION.md): talk, and let go to have it typed |
| Meta+C | [Label everything you can press](BROWSER.md#press-links-from-the-keyboard), to press it from the keyboard |
| Meta+Shift+C | Label the page's links, to open one in a new window |
| Meta+Shift+V | [Clipboard history](CLIPBOARD.md) |
| Meta+Shift+Space | Open the copied address, or search for the copied text |
| Your password manager's own, such as Ctrl+Shift+L for Bitwarden | [Fill in a login](PASSWORDS.md), in an app or a web page |
| Meta+Shift+Return | Lock |
| Print | [Screenshot](SCREENSHOTS.md) |
| Volume, mute and brightness keys | Step the level, shown in a small notice |
| Play/Pause, Stop, Next and Previous keys | Control what is playing, in a web page or an app, or else what played last. They work on the lock screen too |
| Meta+pinch, Meta+two-finger scroll | Magnify the whole screen around the pointer |

## In a browser window

| Keys | Does |
|---|---|
| Ctrl+L, Alt+D | Type in the address field, its text selected. Escape goes back to the page |
| Alt+Enter in the address field | Open what you typed or chose in a new tab |
| Alt+Left / Alt+Right | Back / forward |
| Ctrl+R, Ctrl+F5 | Reload |
| Ctrl+F | Find in the page |
| Ctrl+Shift+A | Find an [open page](LAUNCHER.md#your-open-pages), on any workspace |
| Ctrl+Plus / Ctrl+Minus / Ctrl+0 | Zoom in / out / reset |
| Two-finger pinch | Magnify the page around your fingers |
| Ctrl+Shift+P | Print |
| Ctrl+Shift+C | [Pick parts of the page](BROWSER.md#point-at-parts-of-a-page) to copy, or stop picking |
| Ctrl+Shift+I | Developer tools |

## Add your own

Keys are set in a config module, `~/.config/domicile/domicile.tsx`, in place
of `domicile.json`. [Set one up](CONFIGURE.md#a-config-module), then edit it in
any editor, or on the Settings app's **Advanced** page; the desktop reloads it
when you save. This one keeps the defaults and adds a music player on Meta+N:

```tsx
import { runManganese } from "@domicile-desktop/manganese";
import {
  DEFAULT_KEYBINDINGS,
  exec,
} from "@domicile-desktop/manganese-window-management/keyboard/commands";

export const Shell = runManganese({
  keybindings: {
    keybindings: { ...DEFAULT_KEYBINDINGS, "Meta+n": exec("rhythmbox") },
  },
});
```

- `exec` takes the program and its arguments. For a shell line, use
  `exec("sh", "-c", "…")`.
- Every other action has a command too, such as `resize grow left`,
  `notifications`, `night-light`, `address-bar toggle` and `keymap next`.
  The full list, and an example for other keyboard layouts:
  [KEYS.md](../../shells/manganese/window-management/docs/KEYS.md#commands).
- `domicile send-shell <command>` runs one from a terminal:
  `domicile send-shell workspace 2`.
