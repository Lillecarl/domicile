# Keys

Manganese binds sway's keys on Meta (Super, `Mod4`) by default:
`DEFAULT_KEYBINDINGS`, in mode `default`. `runManganese({ keybindings })`
replaces them.

## Default bindings

| Keys | Action |
|---|---|
| Meta+H/J/K/L, Meta+arrows | Move focus. Wraps at the ends of a container. |
| Meta+Shift+H/J/K/L, Meta+Shift+arrows | Move the window in that direction (sway's `move`), onto the next screen past the edge. |
| Meta+1 … Meta+0 | Go to workspace 1–10. |
| Meta+Shift+1 … Meta+Shift+0 | Send the window, or the `focus parent` selection, to workspace 1–10 and stay. |
| Meta+B / Meta+V | `splith` / `splitv`: move the window out of its group, to the right / below. |
| Meta+G | `group`: turn the tab into a group of its own, nested in its slot. |
| Meta+W / Meta+S / Meta+E | `layout tabbed` / `layout stacking` / `layout toggle split`. |
| Meta+A / Meta+Shift+A | `focus parent` / `focus child`. |
| Meta+F / Meta+Shift+F | Fullscreen on this screen / on every screen. |
| Meta+Tab | `focus mode_toggle`: switch between floating and tiled windows. |
| Meta+Shift+Tab | `floating toggle`. |
| Meta+Minus / Meta+Shift+Minus | `scratchpad show` / `move scratchpad`. |
| Meta+Shift+Q | Close the window. |
| Meta+Space, Meta+D, Meta+T | Toggle the launcher, closing the overview and the clipboard history. |
| Meta+Shift+T | `reopen`: bring back the window closed last, where it was. |
| Meta+O, Super tapped alone | Toggle the overview. Super held for a chord, a drag, a scroll or over 300 ms is no tap. |
| `swipe:3:left/down/up/right` | Move focus that way. |
| `swipe:4:left` / `swipe:4:right`, `edge:right` / `edge:left` | `workspace next_on_output` / `workspace prev_on_output`. `edge` is a touchscreen swipe in from that side. |
| `pinch:4:inward` / `pinch:4:outward` | `overview show` / `overview hide`: open and close the overview. |
| `swipe:4:up` / `swipe:4:down` | `layer up` / `layer down`: put the scratchpad away or else open the overview / close the overview or else pull the scratchpad down. |
| `pinch:3:outward` | Toggle the launcher, closing the overview. |
| Meta+C / Meta+Shift+C | `hints` / `hints window`: label the links and controls to press from the keyboard / label the page's links, to open one in a new window. |
| Meta+Shift+V | Toggle the clipboard history. |
| Meta+Shift+Space | Open the copied URL, or search Google for the copied text. Private from a private window. |
| Meta+Return | `terminal`: open the config's terminal. Nothing without one. |
| Meta+Shift+Return | Lock. |
| Meta+M, held | Dictate: the microphone is on while it is held, and what you said is typed into the focused window once you let go. Escape throws it away. |
| Print | Take a screenshot: pick the area in the screenshot dialog. Ctrl+C there copies it instead of saving. |
| XF86AudioRaiseVolume / XF86AudioLowerVolume | Raise or lower the default output's volume by 5%, between 0 and 100%. |
| XF86AudioMute / XF86AudioMicMute | Toggle the mute of the default output / the default microphone. |
| XF86MonBrightnessUp / XF86MonBrightnessDown | Raise or lower the brightness by 5%. |
| XF86AudioPlay, XF86AudioPause / XF86AudioStop | Play or pause the media player that is playing, or else the last that played / pause what is playing. |
| XF86AudioNext / XF86AudioPrev | Skip to its next / previous track. |

Meta+Return opens the terminal the desk's config names (`terminal`; see
[SHELL-CONFIG.md](/docs/SHELL-CONFIG.md#terminal)). It does nothing on a desk
that names none: there is no default terminal.

## Commands

Build commands with the exported helpers (`focus`, `move`, `workspace`,
`moveToWorkspace`, `grow`, `mode`, `exec`, `searchClipboard`, `fillLogin`, `volume`,
`micMute`, `brightness`, `player`, `keymap`, `notifications`, `clearNotifications`,
`hints`, `idleInhibitor`, `nightLight`, `tour`, `virtualMonitor`, `reopen`,
`addressBar`, …). Call each one, even with nothing to pass: `nightLight()`.
`exec(...argv)` is Domicile's `KeyAction.Exec`, not a
manganese command: Domicile starts the program, found on the desktop's `PATH`,
and says so in a notification when it can't. The rest use sway's names:

| Command | Action |
|---|---|
| `kill` | Close the window, or every window in the group `focus parent` selected. |
| `focus left/right/up/down` | Move focus. |
| `focus parent` / `focus child` | Select the enclosing container, or go back to the window. Both skip a container holding one child, such as a tab group of one window. |
| `focus mode_toggle` | Switch between floating and tiled windows. |
| `move left/right/up/down` | Move the window, or the `focus parent` selection: along its tabs, then out of its group. A window alone in its group, or a selected group, joins the next group that way as a tab. |
| `move scratchpad` / `scratchpad show` | Hide the window / show the oldest hidden one, or hide the shown one, so presses rotate through them. With none hidden, `scratchpad show` brings the one another workspace shows. |
| `scratchpad bring` / `scratchpad hide` | Bring out the oldest hidden window / hide the shown one. Neither toggles. |
| `move container to workspace <name>` | Send the window, or the `focus parent` selection, to workspace `1`–`10`. |
| `workspace <name>` | Go to workspace `1`–`10`, or back to the previous one if the keyboard is on it already. The previous one is the workspace the keyboard was on last, on any screen, also when the pointer or `focus <way>` left it, as in sway. From an agent, the workspace becomes the agent's own: the windows it opens open there, and no screen changes. An agent that chose none gets the last empty workspace no screen shows. |
| `workspace with_user` / `workspace own` | From an agent only: open its windows beside yours, on the workspace you're on, or back on its own. |
| `workspace next_on_output` / `workspace prev_on_output` | Go to the next / previous workspace on this screen. |
| `split h` / `split v`, `splith` / `splitv` | Move the window, or the `focus parent` selection, out of its tab group to the group's right / below it. |
| `layout stacking/tabbed/toggle split` | Set the container's layout. A split turned into tabs or a stack merges its groups; tabs turned into a split each get a group. A group already tabbed or stacking passes `layout tabbed` or `layout stacking` to the split around it. |
| `fullscreen toggle [global]` | Fullscreen on this screen, or every screen. |
| `floating toggle` | Float or tile the window. |

Manganese-only commands:

| Command | Action |
|---|---|
| `lock` | Lock the desktop. |
| `terminal` | Open the config's terminal. Nothing without one. |
| `group` | Turn the focused tab into a group of its own, nested in its slot, so new windows open in it. Does nothing for a window alone in its group. |
| `address-bar toggle/show/hide` | Show or hide the browser window's address bar on the same page, with no reload. An app window shows the full bar, and hiding it again restores the app's origin. A window whose bar is hidden shows a read-only address once its page leaves the origin it was hidden at, as an app window does. Does nothing on a client's window or an extension popup. Unbound by default. |
| `launcher [<text>]` | Toggle the launcher, its box starting with `<text>` and a space, as `launcher !t` does for the open pages. Closes the overview and the clipboard history. |
| `reopen` | Bring back the window closed last, on its workspace beside the window it was next to. A browser window comes back with its page, back and forward history and profile, its address bar shown or hidden as it was; an app's window relaunches the app, which restores its own state. Private windows, dialogs, popups and windows of apps that can't be relaunched are skipped. Remembers 25, and forgets them when the desktop restarts. |
| `overview` | Toggle the overview: each screen's workspaces with windows, and the shown one, at once. Closes the launcher and clipboard. While it is open, `focus <way>` moves between its workspaces and `move <way>` swaps them; no other key's command runs but `lock`, `screenshot`, `dictation stop`, the volume, brightness and player commands, `launcher`, `clipboard`, `layer` and `overview` itself. |
| `overview show` / `overview hide` | Open / close the overview. |
| `layer up` / `layer down` | Step from the scratchpad to the desk to the overview: up runs `scratchpad hide` while a scratchpad window is out, else `overview show`; down runs `overview hide` while the overview is open, else `scratchpad bring`. Both run while the overview is open. |
| `browser pick` | Pick elements of the browser window's page to copy, or stop picking, as Ctrl+Shift+C there does. Nothing in a native window. Unbound by default. |
| `clipboard` | Toggle the clipboard history. |
| `screenshot` | Take a screenshot, as Print does. |
| `dictation start\|stop` | Turn the microphone on to dictate into the focused window, or off to type what was said. Bind both to one chord with `dictation()`, which holds it. |
| `search-clipboard` | Open the newest copy in a browser window: as a site if it is a URL, else as a search. The window is private when the active one is. Reads the first 480 characters. |
| `resize grow left/right/up/down` | Grow the window that way: a tiled window by 1/50 of its container, a floating one by 10 px. Unbound by default. |
| `volume up/down/mute` | Step the default output's volume, or toggle its mute. |
| `mic mute` | Toggle the default microphone's mute. |
| `brightness up/down` | Step the brightness. |
| `player play-pause/stop/next/previous` | Play, pause or skip in the media player (MPRIS) that is playing, or else the last that played. `stop` pauses it, and never starts one. |
| `notifications` | Toggle the notification drawer, on the screen with the keyboard. Unbound by default. |
| `notifications clear` | Clear every notification, as the drawer's "Clear all" does. Unbound by default. |
| `hints` | Put a label on each link and control the focused browser window's page shows, each control in the bars and panels, and each other window's title or tab. Type a label to press what it is on. Backspace takes a letter back; Escape, a click or a scroll leaves. The letters are your layout's home row's, and the row above's once there are too many for two of them. An app's own controls get none. |
| `hints window` | The same for the page's links alone, opening the one picked in a new window. |
| `idle-inhibitor` | Toggle keeping the screens on, as quick settings' **Keep awake** does. Unbound by default. |
| `fill-login` | Fill the focused window's login from your password manager, or call it off. Unbound by default: the manager's own keys do it. See [Logins](/shells/manganese/logins/docs/LOGINS.md). |
| `night-light` | Toggle the night light, as quick settings' **Night light** does. Unbound by default. |
| `tour` | Show a new person around: six things to try, each with its keys and done once it happens, over the desk. Steps whose command has no key are left out. Setup ends with it, and Settings › Advanced has **Take the tour**. Unbound by default. |
| `virtual-monitor add [<width>x<height>]` | Add a monitor with no connector, 1920x1080 by default, which the desk extends onto. Lasts until removed or the shell reloads. Unbound by default. |
| `virtual-monitor remove` | Remove the newest virtual monitor `virtual-monitor add` added. Unbound by default. |
| `keymap next` / `keymap <name>` | Switch every keyboard to the next of `input.keyboard.keymaps`, wrapping, or to the one named. Unbound by default. |
| `shortcuts-inhibitor toggle/activate/deactivate` | Turn off, or back on, the focused window's hold on your shortcuts, as a VM or remote desktop viewer takes. Bind it with `--inhibited` so it works while the window holds them: `"--inhibited Meta+Escape": KeyAction.SendShell(["shortcuts-inhibitor", "toggle"])`. Unbound by default. |

- `mode(name)` comes from the SDK's `bindKeys`. Each monitor's page keeps its
  own mode. The `Mode` bar item, in no default bar, shows any mode other
  than `default`.
- `domicile send-shell <command>` runs a command from a terminal:
  `domicile send-shell workspace 2`.
- A command that acts on the window takes `--window <id>` after its first
  word, `domicile send-shell move --window <id> right`, and runs on that
  window instead of the focused one, leaving the focus,
  the shown workspaces and the overview as they were: `move container to
  workspace <name>`, `move scratchpad`, `move <way>`, `split h/v`, `layout
  …`, `group`, `floating toggle`, `fullscreen toggle`, `resize grow <way>`,
  `address-bar …` and `kill`. A command that acts on the desk, such as
  `workspace 2`, is refused on a window. An agent's command runs on the
  agent's window.
- Two queries answer from a terminal with JSON, for scripts:
  `domicile send-shell get-workspaces` lists each workspace with its screen,
  whether it shows, whether it has the keyboard, and its windows;
  `domicile send-shell get-tree` gives the screens, each workspace's tiling
  and floats, and every window. Windows go by their `list-windows` ids, which
  `--window` takes. They run even while the launcher or overview
  is open.
- `domicile send-shell set-tree <tree>` lays the desk out as a tree `get-tree`
  printed: workspaces, splits, tabs, floats, fullscreen, the scratchpad and
  focus. It runs while the launcher or overview is open too.

  ```sh
  domicile send-shell get-tree > tree.json
  domicile send-shell set-tree "$(cat tree.json)"
  # Workspace 2 alone:
  domicile send-shell set-tree "$(jq '{workspaces: [.workspaces[] | select(.name == "2")]}' tree.json)"
  ```

  - Only `workspaces` is required. Without `screens` and `focused_screen`, each
    screen keeps the workspace it shows, and the keyboard stays on its screen.
  - Prints `not open: <id>` for each window the tree names that isn't open, and
    lays out the rest.
  - Restarting the desktop closes every window, so a tree saved before it finds
    none open.
  - A window the tree doesn't name stays on its workspace. Where the tree tiles
    windows there, it becomes a tab beside the focused one.
  - On other screens, workspaces go to the screens in place of the saved ones,
    and a float keeps its place relative to the screen.
  - A page or app that was fullscreen by itself, such as a video, is only
    fullscreen again if it still is.
  - A tree it can't lay out, such as one with a window in two places, changes
    nothing and fails, saying why.
- An unknown command logs to the console and does nothing.
- While the launcher is open, only the `launcher` command, mode changes and
  what works no window run: `lock`, `keymap`, `volume`, `mic`, `brightness`,
  `player` and `screenshot`.
- While locked, only `volume`, `brightness`, `player`, `keymap`, `night-light`,
  `dictation stop` and mode changes run.
- `volume`, `mic` and `brightness` use the sound server and backlight the
  bar's items read ([HOST-READOUTS.md](../../shell/docs/HOST-READOUTS.md)).
  They do nothing without a sound server or a backlight.
- Each `volume`, `mic` and `brightness` press shows the new level in a toast
  at the bottom of the focused screen (`LevelNotice` in `shell-manganese`).
  Presses while it is up update it in place.
- `keymap` shows the keymap it switched to, and xkb's name for its layout,
  in the same kind of toast (`KeymapNotice`). The switch lasts until the desktop restarts, and works
  while locked ([SHELL-CONFIG.md](../../../../docs/SHELL-CONFIG.md#keyboard)).

## Key names

- Keysyms resolve through the compositor's keymap (`input.keyboard`).
  `Meta+h` is whatever key types `h` in your layout.
- On a layout that can't type a letter, digit or symbol, such as Russian, the
  key is the one it is on on a US keyboard.
- Shift is literal: `Meta+Shift+parenleft` is the `parenleft` key with Shift
  held.

## Example

The defaults, plus `btop` on Meta+Shift+B and workspaces on the
Programmer's Dvorak number row:

```tsx
import { runManganese } from "@domicile-desktop/manganese";
import {
  DEFAULT_KEYBINDINGS,
  exec,
  moveToWorkspace,
  workspace,
} from "@domicile-desktop/manganese-window-management/keyboard/commands";

/** Programmer's Dvorak's number row, unshifted, for workspaces 1 to 10. */
const ROW = [
  "parenleft", "parenright", "braceright", "plus", "braceleft",
  "bracketright", "bracketleft", "exclam", "equal", "asterisk",
];

export const Shell = runManganese({
  keybindings: {
    keybindings: {
      ...DEFAULT_KEYBINDINGS,
      "Meta+Shift+b": exec("kitty", "btop"),
      ...Object.fromEntries(
        ROW.flatMap((key, at) => [
          [`Meta+${key}`, workspace(String(at + 1))],
          [`Meta+Shift+${key}`, moveToWorkspace(String(at + 1))],
        ]),
      ),
    },
  },
});
```

These keysyms need the matching layout in the config. The compositor defaults
to plain `us`:

```ts
export const input = {
  keyboard: { xkb_layout: "us", xkb_variant: "dvp", xkb_options: ["caps:swapescape"] },
};
```

## Where bindings work

Bindings work whether the shell, a Wayland window or a browser window has
focus. Each press runs once. See
[KEYBINDINGS.md](../../../../docs/architecture/KEYBINDINGS.md).

## Differences from sway

- **`exec` takes an argv**, not a `sh -c` string. For pipes, `&&` or `$VAR`,
  use `exec("sh", "-c", "…")`.
- **No `for_window`.** Windows open tiled, except dialogs, windows of a fixed
  size and those the `floating` option matches
  ([WINDOW-MANAGEMENT.md](WINDOW-MANAGEMENT.md#opening-floating)).
- **Every window is in a tab group.** A new window always opens as a tab, and
  `split h` / `split v` move a window out of its group instead of choosing
  where the next one opens.
- **No `reload` or `exit`.** There is no config to re-read or session to end
  from the page.
- **No output, input or bar config.** The compositor's config sets displays and
  the keyboard. The bar is part of the page.
- **No per-window borders** or `hideEdgeBorders`. Every window has the same
  CSS frame.
