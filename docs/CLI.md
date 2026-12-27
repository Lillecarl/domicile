# The `domicile` command

`domicile` runs a desktop, and sends commands to the one running.
`domicile --help` lists them. Commands for the running desktop work from any
terminal on it.

Give flags in the order each command shows them, such as
`domicile key --agent 12 --window <id> Tab`. Another order is refused.

## `domicile [shell]`

Run a desktop.

```sh
domicile                                  # the shell your config names
domicile @domicile-desktop/manganese      # manganese
domicile ./shell.tsx                      # a shell entry, built for you
domicile ./dist/shell.js                  # a built shell
domicile ./shell.js --config ./desk.json  # with another config file
```

- With no shell, it runs the one the config names: a JSON config's `"shell"`,
  or a config module's `Shell` export. When the config names none, it runs
  manganese.
- The config is `~/.config/domicile/domicile.{ts,tsx,js,mjs,json}` unless
  `--config` names one. On a terminal, it prints which it used.
- A `.ts`, `.tsx` or a `.js` with bare imports is built first, with React and
  `@domicile-desktop/*` from Domicile's install. So are npm and `github:`
  packages ([SHELL-PACKAGING.md](SHELL-PACKAGING.md#distributing)).
- In a Wayland session it opens in a window; from a console login it takes
  the screen.
- `--agents-full-control` lets every agent that asks in with full control,
  with no dialog, for a desk nobody can answer it on, such as a remote one.
  It warns as the desktop starts, and the shell shows it the whole time
  ([AGENTS.md](AGENTS.md#full-control-without-asking)). Stopping any agent
  ends it until the desktop restarts, and stops every agent it let in. Only this command line sets it: no
  config key, command or agent can.

On a terminal it says what it chose, then each part as it comes up:

```text
domicile 1.3.0
  shell     @domicile-desktop/manganese
  config    ~/.config/domicile/domicile.ts
  profile   ~/.local/state/domicile/profile
  platform  drm
  socket    /run/user/1000/domicile-ipc.4242.sock

  ✓ Shell built in 2.4 s
  ✓ Engine up
  ✓ Compositor up · WAYLAND_DISPLAY=wayland-1

Desktop running. Ctrl-C to stop.
```

`socket` is the `DOMICILE_SOCK` for commands from a terminal outside the
desktop. With one desktop running, commands find it without it. Off a terminal it says one line instead ([Logs](LOGGING.md#what-they-say)).

## `domicile which-shell`

Print the shell the running desktop serves.

## `domicile load-shell <shell>`

Serve another shell, or a new build of the same one. Windows stay open. It
takes the same forms as `domicile [shell]`.

- A failed build prints the error and keeps the running shell.
- A shell that fails to run (it will not load, has no `Shell`, or `Shell`
  throws) prints why, and the desktop goes back to the shell it had.
- A module rebuilt in place has no old shell to go back to, so it stays on its
  error screen.

## `domicile dev <entry>`

Serve a shell from its source, with hot module replacement, until Ctrl-C.
Then the desktop goes back to the shell it replaced. `<entry>` is the file the
shell's source starts at, such as `src/shell.tsx`
([WRITING-A-SHELL.md](WRITING-A-SHELL.md#hot-module-replacement)).

- An edit Vite can apply in place keeps the page's state. Any other edit
  reloads the shell, and windows stay open, as with `load-shell`.
- The dev server's log, such as each update it sends, prints in this
  terminal.
- A shell that can't be read prints why, and loads once an edit fixes it.
- A dev server that fails or stops prints why, and the desktop goes back to
  the shell it replaced.

## `domicile open <file|folder|url>`

Open a file or folder with its type's default app, or a link in a browser
window ([LAUNCHER.md](LAUNCHER.md#opening-files)).

- `domicile open --profile <id> <url>` opens a link in browser profile `<id>`
  ([BROWSER-PROFILES.md](architecture/BROWSER-PROFILES.md)). Without it, a
  link opens in the profile its site opens in. A profile the config doesn't
  name is an error.
- `domicile open --app <url|module>` opens a site or an app module as an
  app: its own window, without an address bar
  ([WEB-APPS.md](architecture/WEB-APPS.md)). `<module>#<fragment>` opens an
  app module's window at that fragment, which the app reads as
  `location.hash`, unless a file has that whole name.
  - `--id <id>` makes a site's window app `<id>`'s.
  - `--profile <id>` opens a new window in that browser profile rather than
    its site's.
  - `--reuse focus` brings `<id>`'s open window to the front instead of
    opening another; `--reuse navigate` also loads the address in it. Both
    need `--id`. `new`, the default, always opens a window.
  - `--name <name>` runs an app module from a root kept under `<name>`, so
    its origin, permissions and storage outlive an update that installs it
    elsewhere ([APP-MODULES.md](architecture/APP-MODULES.md#origin)).
- `domicile open domicile://settings/<page>` opens Settings on that page, and
  `domicile open domicile://history` opens History, as `domicile-settings
  <page>` and `domicile-history` do. `domicile open domicile://scanner` opens
  Scanner
  ([APP-MODULES.md](architecture/APP-MODULES.md#own-addresses)).
- A link of a scheme the shell claims, such as manganese's `mailto:`, goes to
  the shell instead of an app ([Links](WRITING-A-SHELL.md#links)).
- `domicile open --which <file|url>` prints the app `open` would use. It
  prints nothing for what Domicile opens itself, such as a link.
- `domicile open --agent <session> <file|folder|url>` opens a file or folder
  for that agent session, as [`exec --agent`](#domicile-exec---agent-session-program-arg)
  does: its app's windows open held by the agent's seat and never take the
  user's focus. A link, or a file the browser opens, opens in a new browser
  window held the same way.
- `domicile open --electron <entry|path> [-- <command>...]` runs an installed
  Electron app on the desktop's engine instead of the Electron it ships:
  `domicile open --electron slack.desktop`. `<entry>` is a desktop entry id;
  `<path>` is the app's install or its program. `<command>` is the app's own
  command line, whose wrappers set what the app runs with. An app the engine
  can't run doesn't open, and a notification says why
  ([ELECTRON-APPS.md](architecture/ELECTRON-APPS.md)).
- Apps on the desktop run it for `xdg-open` and `$BROWSER`.

## `domicile install-app <url>`

Add a site to your applications, named and drawn from its web app manifest.
It opens with `domicile open --app`. A site without a manifest is refused, but
`domicile open --app` still opens it.

## `domicile uninstall-app <url>`

Remove a site `install-app` added, given the same address.

## `domicile screenshot [file]`

With no file, open the shell's screenshot picker. The picture goes in
`Pictures/Screenshots` and its path is printed; Ctrl+C in the picker copies
it instead. With a file, write every monitor to it as a PNG, without asking.
Exits 1 if the picker is dismissed.

## `domicile screenshot --hide-private <file>`

As with `--fit`, below, at the desktop's own size.

## `domicile screenshot --fit <px> [--area <x>,<y>,<w>x<h>] [--hide-private] <file>`

Write a PNG of every monitor to `<file>`, shrunk so neither side is over
`<px>` pixels, without asking. Print what it shows as JSON: the desktop it
covers in logical pixels, and its size. `--area` takes only that area of the
desk, in logical pixels; an area not all on the desk is refused.

`--hide-private` blacks out private windows, labeled "Contents hidden:
private window", as an agent's `screenshot` does: their pages, and whatever
the shell marks `data-domicile-private`, such as their titles. Refused when
the engine can't say where they are.

```
$ domicile screenshot --fit 1280 desk.png
{"place":{"position":[0,0],"size":[3840,1080]},"width":1280,"height":360}
```

A point in the PNG is a point for `pointer`, scaled by `place.size` over
`width` and `height`.

## `domicile pointer [--agent <session>] <x>,<y> [click|double-click|right-click|middle-click|back-click|forward-click]`

Move the pointer to `<x>,<y>`, in logical pixels from the desk's top-left
corner, then click the left, right or middle button there, or a side
button: `back-click` and `forward-click` are the buttons a browser goes back
and forward with.

`--agent` sends it on agent `<session>`'s own pointer and keyboard instead of
the user's, as `pointer`, `drag`, `scroll`, `key`, `type` and `focus-window`
take it. The session is the one [`agent`](#domicile-agent---sign-in-id-name) prints. Native
and browser windows take it, but not the shell, nor a window the user is in; a
click gives the window the agent's keyboard. Refused, with why, otherwise.

## `domicile drag [--agent <session>] <x>,<y> <x>,<y>`

Press the left button at the first point, move to the second in steps over
about a sixth of a second holding it, and let go there. Points are as
`pointer` takes them.

## `domicile scroll [--agent <session>] <dx>,<dy>`

Scroll where the pointer is, in logical pixels: positive is right and down.

## `domicile key [--agent <session>] [--window <id>] <chord>`

Press the keys of a chord in order, then release them in reverse. Each key is
an XKB keysym name, such as `Return`, `Tab`, `l` or `F4`; `ctrl`, `shift`,
`alt` and `super` (or `meta`) name the left modifiers. All in any case.

```
domicile key ctrl+shift+Tab
```

## `domicile type [--agent <session>] [--window <id>] <text>`

Type `<text>` on the desk's keyboard, holding Shift or AltGr where a character
needs it. A line break presses Return. Refused, typing nothing, when no key
types a character.

`key` and `type` go into the window the keyboard is in. `--window`, by its
`list-windows` id, focuses that window first, as `focus-window` does, and
types once the keyboard is in it. The shell moves the keyboard: if it hasn't
within 5 seconds, the command is refused, typing nothing. With `--agent`, only
that agent's keyboard moves, and the agent must hold the window.

### A window by its id, or the focus

Every command that acts on a window (`send-shell`, `close-window`,
`kill-window`, `key`, `type`, `accessibility`, `accessibility-act`,
`call-devtools` and `devtools`) takes `--window <id>`, by the id `list-windows` prints. Left out,
it acts on the window the keyboard is in. Whoever drives the keyboard decides:
with `--agent <session>`, that is the window the agent's own keyboard is in,
never the user's, and a window `--window` names must be one the agent holds,
its pointer or keyboard in it. `list-windows --json` says which seat holds a
window (`held_by`) and whose keyboard is in it (`focused_by`).

## `domicile accessibility [--agent <session>] [--window <id>] [--json]`

Print a native window's [AT-SPI](https://gitlab.gnome.org/GNOME/at-spi2-core)
accessibility tree, one element a line: its role, name, ref, an editable
text's text, and whether it is focused, checked, pressed, expanded or
selected. `domicile mcp` reads native windows with it.

```
$ domicile accessibility --window kD3mQ7nW1zT5yB8vC2xF6hJ9pL4sR0gA
- frame "notes.txt" [ref=:1.7/org/a11y/atspi/accessible/1]
  - push button "Save" [ref=:1.7/org/a11y/atspi/accessible/12]
  - text [ref=:1.7/org/a11y/atspi/accessible/13] text="hello" focused
```

- The window is found by its process and title, or by its Flatpak sandbox and
  title, so an app that does not support accessibility is refused, and so is
  one another kind of sandbox puts in another process.
- Elements that are not visible are left out, with what is under them, and a
  password's text is never printed. Past 1,500 elements the outline is cut.
- `--json` prints one JSON object instead, for scripts: `elements`, each with
  its `ref`, `role`, `name`, `text`, `states` and `depth` in the tree, names
  and texts whole; `unlisted`, each part the app would not list and `why`; and
  `cut`, whether it stopped at 1,500.
- It needs the accessibility bus, which at-spi2-core runs
  (`services.gnome.at-spi2-core.enable` on NixOS).

## `domicile accessibility-act [--agent <session>] [--window <id>] <ref> click|focus|set-text <text>`

Click an element of a native window by its ref from `accessibility`, give it
the keyboard focus, or replace its text. Clicking runs the element's own
click, press or activate action, so it works on a window the desk hides. A
ref of another process is refused.

## `domicile call-devtools [--agent <session>] [--window <id>] [--view <view>] <method> [params]`

Send one [DevTools Protocol](https://chromedevtools.github.io/devtools-protocol/)
method to a browser window's page, with its params as a JSON object, and print
its result as JSON. `--window` takes an id `list-windows` prints, or `shell`
for the shell's own page: its bars, panels and dialogs. `--view` sends
it to one of the window's views instead, by the id `list-windows --json`
lists. `--agent` sends it for that agent session: a press or key it sends
makes the page copy to and paste from that agent's own clipboard, never the
user's. `domicile mcp` drives browser windows with it.

```
$ domicile call-devtools --window Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE DOM.getContentQuads '{"backendNodeId":42}'
{"quads":[[10,20,110,20,110,40,10,40]]}
```

Only the methods an agent needs to read and drive a page go through:
`Accessibility.getFullAXTree`, `getPartialAXTree` and `queryAXTree`;
`DOMSnapshot.captureSnapshot`;
`DOM.focus`, `getBoxModel`, `getContentQuads` and `scrollIntoViewIfNeeded`;
`Input.dispatchKeyEvent`, `dispatchMouseEvent`, `insertText`,
`synthesizeTapGesture` and `synthesizeScrollGesture` (a tap or a swipe as a
finger makes it); `Page.captureScreenshot`, `getLayoutMetrics`,
`getNavigationHistory`, `navigate` (to http and https only),
`navigateToHistoryEntry` and `reload`; and `Runtime.evaluate`, which runs
script in the page, never with `userGesture`. The engine answers its own
methods too: `Domicile.loading` answers `{"loading": true}` from a
navigation's start until the page stops loading, `Domicile.close` closes the
window as the shell's close does, `Domicile.focus` asks the shell to focus it
for the user (refused with `--agent`), and `Domicile.fileChooser` and
`Domicile.chooseFiles` answer a file chooser an agent opened. Nothing reads cookies or
storage directly. A DevTools window is refused, as is an agent's input into
one. Private windows and native windows are refused, and
so is navigating or reloading the shell's page. A page
that does not answer in 10 seconds is refused too.

## `domicile debug-pipe [--shell] <name>`

Lets script `<name>` drive every browser window over the DevTools Protocol, as
Playwright does ([PLAYWRIGHT.md](PLAYWRIGHT.md)).

- Needs `agents.debugging` in the config
  ([SHELL-CONFIG.md](SHELL-CONFIG.md#agents)), and asks you as `domicile agent`
  does. It drives every window, so allow the entire desktop.
- Prints what you allowed as one JSON line, as `domicile agent` does. Its
  `session` is what `--agent` takes.
- Then carries messages, one JSON object per line, from stdin and to stdout,
  until stdin ends. Pages are flat sessions, which `Target.setAutoAttach`
  attaches.
- Leaves out private windows. `--shell` adds the shell's page, which shows
  their titles and addresses: it is refused while one is open, and ends when
  one opens.
- Fails when you refuse or stop it, take it off the entire desktop, or turn
  `agents.debugging` off.

```console
$ domicile debug-pipe Playwright
{"session":3,"type":"desk"}
{"id":1,"method":"Target.setAutoAttach","params":{"autoAttach":true,"waitForDebuggerOnStart":false,"flatten":true}}
{"method":"Target.attachedToTarget","params":{"sessionId":"8F…","targetInfo":{"title":"Inbox","url":"https://mail.example/",…},…}}
{"id":1,"result":{}}
```

## `domicile devtools [--window <id>] [--view <view>]`

Open Chrome DevTools, console included, on a page, in a browser window of its
own. `--window` takes an id `list-windows` prints, or `shell` for the shell's
page; left out, the window the keyboard is in. `--view` opens it on one of the
window's views. If DevTools is open for the page, it is focused.

```
$ domicile devtools --window shell
```

- No port opens: the command reaches the desktop over its control socket,
  which only your user can open.
- Agents never reach it. `domicile mcp` uses `call-devtools`, and agents can't
  drive a DevTools window.

## `domicile screen-record [options]`

Open the shell's screen cast picker and record what is picked, with its sound,
until the toolbar's Stop. The video goes in `Videos/Screen recordings` and its
path is printed. Exits 1 if it is dismissed or discarded.

Name one thing to record it with no picker, as the picker would. The toolbar
still shows. Something that isn't there fails before anything is recorded.

- `--display <name>`: a monitor, by any name `domicile list-displays` prints.
- `--window <id>`: a window, by the id `domicile list-windows` prints.
- `--area <x>,<y>,<w>x<h>`: with `--window`, that part of it, in its pixels;
  alone, that area of the desk, in logical pixels.

Then, as the picker offers:

- `--no-sound` leaves its sound out.
- `--microphone <node>` records a microphone too, by its PipeWire node name, or
  `default`. `--own-track` keeps it on a track of its own.
- `--seconds <n>` stops once it has recorded `n` seconds, pauses left out.

## `domicile trace [--seconds <n>] [--category <category>]... <file>`

Record the engine's trace events for 20 seconds, or `n`, to a Perfetto trace
at `file`. Open it at [ui.perfetto.dev](https://ui.perfetto.dev).

- Covers frame production: the shell and pages (`cc`, `blink`), the display
  compositor and GPU (`viz`, `gpu`), page flips (`drm`), input, and the
  DevTools frame timeline.
- `--category` records another category too, such as
  `disabled-by-default-devtools.timeline.invalidationTracking` for what made
  styles recalculate. Repeatable.
- Waits 31 seconds first for the engine's processes to attach, then records.
  Do what is slow while it records.
- Runs Perfetto's `traced` as you on a socket beside the control socket, where
  every engine reports. The Nix package ships it. Elsewhere, install your
  distribution's `perfetto` package, or unpack a [Perfetto
  release](https://github.com/google/perfetto/releases) into a directory's
  `bin` and set `DOMICILE_PERFETTO` to that directory.

```sh
domicile trace switch.pftrace
```

## `domicile set-log-level [<level> [<subsystem>...]]`

Log at `level` (`error`, `warn`, `info`, `debug` or `trace`) until the desktop
restarts: for the subsystems named, or for everything with none. With nothing,
print the levels set; with `--reset`, go back to the starting ones.

- The compositor and every engine process change at once. A part that
  restarts keeps the levels.
- The subsystems are `input`, `displays`, `windows`, `rendering`, `cast`,
  `portals`, `idle`, `clipboard`, `notifications`, `electron`, `agents`,
  `shell` and `session`. [Logs](LOGGING.md#levels) says what each covers.

```sh
domicile set-log-level trace input
domicile set-log-level --reset
```

## `domicile logs [--follow]`

Print what every part of the desktop logged since it started.

- On the journal, it runs `journalctl` for the desktop's names this boot, and
  `--follow` (or `-f`) keeps printing new lines.
- Off the journal, it prints the newest 10,000 lines the desktop kept. Those
  went to the terminal or file it started with, so follow them there.

```sh
domicile logs --follow
```

## `domicile export-logs [--show-everything] [<file>]`

Write the desktop's logs to one text file to attach to a bug report, with its
version, shell, log levels, displays and inputs. Without a file, it writes
`domicile-logs-<time>.txt` in the current directory. Prints the file's path.

- Web addresses and the open windows' titles are hidden, since they say what
  someone was doing. `--show-everything` leaves them in. The desktop's own
  `domicile://` addresses stay.
- On the journal, it holds this boot's newest 20,000 lines; off it, the
  desktop's newest 10,000.
- Exports even when the compositor is down. Window titles cannot be read then,
  so it warns that they may show.

```sh
domicile export-logs
domicile export-logs --show-everything ~/bug.txt
```

## `domicile send-shell [--agent <session>] <word>...`

Run a shell command, as a keybinding bound to it does:
`domicile send-shell workspace 2`. Manganese's commands are in
[KEYS.md](/shells/manganese/window-management/docs/KEYS.md#commands), and
`list-shell-commands` prints whichever shell is running's. It fails, with the
shell's reason, when no page listens for commands, when every page refuses
the command (an unknown command or a wrong argument), or when none says it ran
it within a second.

A command may answer, and `send-shell` prints the answer. Manganese's queries
answer with JSON, as `swaymsg -t get_workspaces` and `get_tree` do:

```
domicile send-shell get-workspaces | jq '.[] | select(.visible) | .name'
domicile send-shell get-tree
```

Manganese's `set-tree` [lays the desk out](/shells/manganese/window-management/docs/KEYS.md#commands)
as a tree `get-tree` printed.

A command that acts on a window takes `--window <id>`, by its `list-windows`
id, anywhere after its first word, and acts on that window instead of the
focus. `list-shell-commands` shows which: `move [--window <id>] left|right|up|down`.
A shell says so for each command in its `bindKeys` `commands`, and refuses
`--window` on the others, such as `workspace 2`.

With `--agent`, the command acts on the agent's window, never the user's:
the one `--window` names, which the agent must hold, or else the one the
agent's keyboard is in. A command that acts on the desk is refused, except one
the shell marks as an agent's own: Manganese's `workspace <name>`, `workspace
own` and `workspace with_user` choose where the agent's next windows open.

```sh
domicile send-shell --agent 3 move container to workspace 2
domicile send-shell floating --window <id> toggle
```

## `domicile list-shell-commands [--json]`

Print the commands `send-shell` takes, as the running shell describes them,
each with what it does. `send-shell --help` prints the same.

```
focus left|right|up|down  Move focus to the neighboring window.
workspace <name>          Show workspace <name>, creating it if needed.
```

A shell describes its commands when it listens for them (`bindKeys`'s
`commands`; see
[WRITING-A-SHELL.md](/docs/WRITING-A-SHELL.md)). `--json` prints the array of
`{usage, description}` instead, for scripts.

## `domicile list-bindings [--json]`

Print the running shell's keys and gestures in each binding mode, and what
each runs.

```
default
  Meta+Left    send-shell focus left
  Meta+r       mode resize

resize
  Escape       mode default
```

Chords are in one spelling (`Shift+Meta+l` prints as `Meta+Shift+l`).
`--json` prints the array of `{mode, chord, action}` instead, for scripts.

## `domicile theme [light|dark|toggle]`

Set the theme until the desktop restarts, or print it. Set `theme.mode` in
the config to keep one.

## `domicile sleep-displays [display]`

Turn every monitor off now. Windows, workspaces and the layout stay as they
are, and programs keep running. A key, a click or a pointer move lights them
again, as does `wake-displays`. With
[`idle.ignore_pointer_motion`](IDLE.md#ignoring-pointer-motion), a pointer move
does not. Input in the first second is ignored, so
letting go of Enter or of the keybinding that ran it does not undo it. In
manganese, bind `exec domicile sleep-displays`.

With a display, by any name a profile matches it by (its connector `eDP-1`,
its panel `BOE NE135A1M-NY1`, or its output name `drm-12345`), turn only that
one off. A name no display, or more than one, answers to fails, listing every
display's names. It keeps its windows and workspace, the pointer does not
enter it, and it stays off through input until `wake-displays` names it or
names none. When no other monitor is lit, input lights it. See
[IDLE.md](IDLE.md#sleeping-on-demand).

## `domicile wake-displays [display]`

Turn the monitors back on, after `sleep-displays` or idle blanking, or only
the display named. For a script, or over SSH.

## `domicile list-displays [--json]`

Print each display: every name `sleep-displays` and a display profile take for
it, its mode, its size and position in logical pixels, scale, rotation, HDR,
adaptive sync, and whether it is lit or off.

```
drm-1  ● lit
  names   drm-1, eDP-1, BOE NE135A1M-NY1
  mode    2256x1504 @ 59.999 Hz
  layout  1128x752 at 0,0 · scale 2 · normal
  color   HDR unsupported · adaptive sync off
```

`--json` prints a JSON array instead, for scripts: each display's fields as
shells get them in `domicile.displays`, plus `names` and `lit`.

## `domicile configure-display <display> <change>...`

Change a monitor until the desktop restarts, like `swaymsg output`: the
config file is left alone, and editing it later keeps these changes over it.
The display is any name `list-displays` prints or a profile matches. The
changes, in any order:

- `mode <W>x<H>[@Hz]`: a mode the monitor offers, like `2560x1440@144`.
- `scale <S>`: like `1.25`.
- `position <X>,<Y>`: its top-left corner in logical pixels, like `1920,0`.
- `transform normal|90|180|270`: content turned counterclockwise, as in a
  profile.
- `adaptive-sync on|off`, `hdr on|off`, `sdr-white <nits>`.
- `enable` or `disable`: light it, or turn it off and leave it out of the
  desktop.
- `reset`: drop this monitor's earlier changes, back to the config. Changes
  after it on the same line still apply.

```sh
domicile configure-display DP-1 mode 2560x1440@144 scale 1.25 position 1920,0
domicile configure-display eDP-1 disable
domicile configure-display eDP-1 reset
```

It changes the profile that matches the plugged-in monitors, as
[DISPLAYS.md](DISPLAYS.md) describes. With no matching profile, it starts one
of every plugged-in monitor at its defaults. A change that makes a profile the
config would refuse, such as turning off the last monitor, is refused and
changes nothing. When every monitor plugged in is one it turned off, as when a
laptop with its panel off leaves its dock, they are lit until another is
plugged in. A config that describes the desktop with `output.displays`
sets its monitors there, so this refuses them.

## `domicile list-windows [--json]`

Print each window: native windows in the order they opened, then the browser
and app windows.

```
ID                                KIND     APP    PID   SIZE     TITLE
kD3mQ7nW1zT5yB8vC2xF6hJ9pL4sR0gA  native   emacs  4242  640x480   notes.org
Xy7pQ2mN8vB4cZ1kL6tR9wF3hD5sJ0gE  browser  mail   5151  1280x720  Inbox ● focused
```

- `ID` is the window's `ext-foreign-toplevel-list-v1` identifier, which
  capture tools see too.
- `APP` is a native window's desktop entry id, or an app window's id.
- `PID` is a native window's process, or the renderer a browser window's page
  is in, `-` while it has none. Pages of one site can share a renderer.
- `SIZE` is a native window's logical size, or a browser window's page in
  CSS pixels; `-` for a browser window the shell doesn't draw.
- `focused` marks the window with the user's keyboard: a native window, or
  the browser window the shell focused while no native window has it.
- `urgent` marks a window that asked for the keyboard and was refused.
- `private` marks a private browser window.
- `held by agent-<session>` marks a window an agent's own pointer or keyboard
  is in ([AGENT-SEATS.md](architecture/AGENT-SEATS.md)).

`--json` prints a JSON array instead, for scripts, with `kind`, `title`,
`app`, `pid`, `size`, `focused`, `urgent`, `held_by` (the agent seat holding
it, absent when it is the user's), `focused_by` (the agent seat whose
keyboard is in it, absent when none's is), `url` (a browser window's address,
`null` for a native window), `private`, `engine_id` (a browser window's
id in the engine, `null` for a native window) and `views` per window.
`views` lists the views a browser window holds and shows, bottom first: an
Electron app's `WebContentsView`s, each with its `id` and its `position` and
`size` in the window's page, in CSS pixels.

## `domicile list-inputs [--json]`

Print each keyboard, pointer and touch device the desktop reads, in the order
it found them.

```
ID  KIND         CONNECTION  VENDOR:PRODUCT  NAME
4   keyboard     internal    0001:0001       AT Translated Set 2 keyboard
9   mouse        bluetooth   046d:4082       Logitech MX Master 3
11  touchpad     internal    -               SYNA8004:00 06CB:CD8B Touchpad
```

- `ID` holds while the device stays plugged in. A device that is two kinds,
  like a keyboard with a touchpad, is one row per kind under one id.
- `KIND` is `keyboard`, `mouse`, `touchpad`, `touchscreen`, `pointing-stick`,
  `tablet`, or `other` for one read only for its keys or switches, like a
  power button.
- `CONNECTION` is `internal`, `usb`, `bluetooth` or `unknown`.
- `VENDOR:PRODUCT` are its USB or Bluetooth ids, as `lsusb` prints them, or
  `-` when it has none.

`--json` prints a JSON array instead, for scripts, with `id`, `name`, `kind`,
`connection`, `sys_path` (its device under `/sys`, or empty), `vendor` and
`product` per device.

## `domicile lock`

Lock the desktop now, as its lock timeout does. The compositor owns the lock,
so this works with any shell that draws a lock screen.

## `domicile focus-window [--agent <session>] <id>`

Ask the shell to show and focus the window `id`, as `list-windows`
prints it. This is the request a window makes for itself when it wants
attention, so the shell decides: Manganese switches to its workspace. A window
an agent's pointer or keyboard is in is refused: take it over on the window, or
stop the agent.

With `--agent`, give the window agent `<session>`'s own keyboard instead, a
native or a browser window, by the id `list-windows` prints. The user's focus
stays, and nothing is raised.

## `domicile close-window [--agent <session>] [--window <id>]`

Ask a window to close, as its close button does: the one the keyboard is in,
or the one `--window` names. The app may ask first, for example about unsaved
work, and a browser window's page may ask to stay, as closing a tab does.

## `domicile kill-window [--agent <session>] [--window <id>]`

Kill the process of a native window with `SIGKILL`, chosen as `close-window`
chooses it, for an app that no
longer answers. Every window of that process goes with it, and for an X11 app
that is `xwayland-satellite` and every X11 window.

`kill-window` takes only native windows: a browser window's process holds
others.

## `domicile exec [--agent <session>] <program> [<arg>...]`

Start a program as the desktop starts apps: with the desktop's environment, in
its own scope, without a shell. A `<program>` with no `/` is found on the
desktop's `PATH`. Fails saying why when it does not start, such as a program
not on that `PATH`.

With `--agent <session>`, it is started for that agent session, as `domicile
agent` printed it. Its windows, and those of programs it starts, open held by
the agent's own seat, with the agent's keyboard in them. It gets no activation
token, so it never takes the user's focus. A shell leaves a new window whose
`heldBy` is set unfocused.

A window an app that was already running opens for such a program, as an Emacs
daemon does for `emacsclient`, is the agent's too. While the user types in that
app, the agent's keyboard stays out of it.

```
domicile exec kitty --hold btop
```

Every shell gets it; nothing about it is the shell's. A shell's own starts, such
as a keybinding's `KeyAction.Exec`, that fail tell the person in a
notification.

## `domicile inhibit-idle -- <command>...`

Run a command and keep the screens on, and the desktop unlocked, until it
exits, like `systemd-inhibit --what=idle`. It exits as the command does, and
the command gets SIGTERM if `inhibit-idle` is killed first.

```
domicile inhibit-idle -- rsync -a ~/photos backup:photos
```

The shell lists the command's program among what holds the desktop awake, as
`status` does. `--` is optional unless the command's own first word starts
with `-`.

## `domicile subscribe [windows|displays|inputs|status]...`

Print what `list-windows --json`, `list-displays --json`, `list-inputs --json`
and `status --json` would, as one JSON line each, then a topic's line again
whenever its answer changes, until stopped. With no topic, every one.

```
$ domicile subscribe windows | jq -c '.windows | map(.title)'
["notes.org"]
["notes.org","Inbox"]
```

Each line is the compositor's message, its `type` saying which topic it
answers: `window_list` (with `windows`), `display_list` (`displays`),
`input_list` (`inputs`) or `status` (the fields of `status --json`'s
`status`). A line is sent only when it differs from the last for its topic.
Most changes arrive at once; what holds the screens on or captures the
desktop may take up to five seconds. It ends when the desktop does, when
what reads its output goes, or when nothing reads it, as when it is paused,
for a few hundred lines.

## `domicile load-extension <directory>`

Load the unpacked Chrome extension in `<directory>` into every browser profile,
and print its id. Nothing restarts.

```
$ domicile load-extension ~/src/my-extension
abcdefghijklmnopabcdefghijklmnop
```

- A new extension starts off in every profile. Turn it on in the profiles you
  choose in Settings › Profiles.
- An extension already loaded from that directory reloads in place, keeps its
  id and stays on where it was. Run it again after each edit.
- The id follows the directory, with symlinks resolved, unless the manifest has
  a `key`. Without one, a link that points elsewhere loads a second extension
  beside the first.
- It returns once the default profile has
  reloaded; a failure in another is in `domicile logs`.
- A relative directory is relative to where the command runs.
- It stays across restarts until it is uninstalled, as one loaded from the
  Settings app does ([Extensions](architecture/EXTENSIONS.md#from-the-settings-app)).
- A directory the engine cannot load prints why and exits nonzero.

## `domicile status [--json]`

Print how the desktop is: the shell it serves, theme, keymap, whether it is
locked, whether the screens are off, what keeps them on (idle inhibitors), and
what records or controls it (screen casts, recordings, remote desktop, input
capture).

```
shell       /nix/store/…/shell.js
theme       dark
keymap      dvorak
locked      no
screens     lit
held awake  Firefox
capturing   -
```

`--json` prints `{"shell": …, "status": {…}}` instead, for scripts.

## `domicile idle-time [--json]`

Print how many whole seconds nobody has used the desktop: since the last key,
pointer, touch or tablet input, or since the desktop started when there has
been none. With
[`idle.ignore_pointer_motion`](IDLE.md#ignoring-pointer-motion) a moving
pointer doesn't reset it. Idle inhibitors don't either. Electron apps read it
for `powerMonitor.getSystemIdleTime`, so Slack and the like can mark you away.

```
42
```

`--json` prints `{"seconds": 42, "local_seconds": 90}` instead.
`local_seconds` counts only this computer's own keyboard, pointer and touch,
leaving out emulated input such as an agent's. Pointer motion counts here even
with `idle.ignore_pointer_motion`. Agents wait on it before they move the
pointer or focus.

## `domicile disable-while-typing [on|off|toggle]`

Set whether a touchpad ignores the pointer while you type, or print it. On by
default, and on again when the desktop restarts. A desktop in a window
refuses it: the host reads the touchpad.

## `domicile monitor <name> <W>x<H>[@Hz] [scale]`

Add a monitor with no screen, like a pane of another program the desktop is
shown in, and print its output (`virtual-1`). Each line read from stdin,
like `1024x768` or `1024x768@30`, resizes it in place: its windows stay. It
is removed when stdin ends. Exits 1 if the desktop takes it away first. Only a
desktop on a tty or headless has monitors to add to
([A-HEADLESS-DESKTOP.md](architecture/A-HEADLESS-DESKTOP.md)). 60 Hz and
scale 1 unless given. A line may give a scale too, like `3840x2160 2`.

## `domicile power-off`

Ask in Domicile's dialog, then turn the computer off.

## `domicile reboot`

Ask, then restart the computer.

## `domicile log-out`

Ask, then end the login session.

## `domicile mcp`

Serve the [Model Context Protocol](https://modelcontextprotocol.io) on stdin
and stdout, so an agent can drive the running desktop. Add it to Claude Code
with:

```
claude mcp add --scope user domicile -- domicile mcp
```

The first tool call asks you, in Domicile's dialog, to let the agent in,
named as its client names itself: your entire desktop, or only the windows you
check. Until you answer, the call waits; a minute without an answer counts as
Cancel. While it's in, the bar shows it and what it did last, and Stop there
ends it. Every call after is checked against what you allowed:

- **Entire desktop**: every tool.
- **Only these windows**: `list_windows` lists only those windows, and
  `close_window` and the browser and app tools work on them alone. The tools
  that reach the whole desk (screenshots, the pointer and keyboard, `open`,
  `send_shell`, `exec`, `focus_window`, `ask_for_window`, `theme` and the other
  listings) are refused, as is choosing files. Private browser windows are never offered.

An agent you cancel or stop is refused from then on, until it calls
`ask_to_use_desktop`, which asks again, or its next session does. After a stop
it asks even when remembered, until the desktop restarts. If you turn on
**Remember** with the entire desktop, it comes in without asking until you
forget it in Settings › Agents or with `forget-agent`. **Change** in the bar
asks again; what you pick applies from the agent's next call. See
[AGENTS.md](AGENTS.md).

An agent's app usually outlives the desktop: restart Domicile and the server
still has the old desktop's `DOMICILE_SOCK`. Before each tool, it checks that
desktop still answers. When it does not, the tools drive the one desktop that
answers in `$XDG_RUNTIME_DIR` instead, and the agent is told so in that tool's
answer. You are asked to let it in there, as on any desktop. With several
desktops running it picks none: the tool's error lists their sockets, and the
agent names one with `ask_to_use_desktop`'s `desktop`. `domicile mcp --http`
runs in the desktop it drives and never moves.

Each tool runs a verb and answers what it printed, or its error:

| Tool | Runs |
|---|---|
| `list_windows`, `list_displays`, `list_inputs`, `status`, `list_shell_commands`, `list_bindings` | that verb with `--json` |
| `send_shell` | `send-shell --agent <words>...`, on the window the agent's keyboard is in; when `words` hold `--window <window>`, `focus-window --agent <window>` first |
| `exec` | `send-shell --agent workspace own`, or `workspace with_user` given `show_to_user`, then `exec --agent <argv>...` |
| `open` | `send-shell` as `exec` does, then `open --agent [--app] [--profile <id>] <target>`. Unless `--app`, it then waits for the agent's new window on a file, folder or web address, and a page to load, and answers the window's id and title, or that none showed |
| `focus_window` | `focus-window --agent <window>` |
| `close_window` | `close-window --agent`, on the window the agent's keyboard is in; given `window`, `focus-window --agent` on it, then `close-window --agent --window <window>` |
| `theme` | `theme [light\|dark\|toggle]` |
| `screenshot` | `screenshot --fit 1280 [--area <area>] --hide-private <file>`, answered as the PNG; `area` zooms into part of the last screenshot |
| `click`, `move_pointer` | `pointer`, with the point scaled from the last screenshot's pixels to the desk's |
| `drag` | `drag`, with both points scaled the same way |
| `scroll` | `pointer`, then `scroll` |
| `key`, `type_text` | `key [--window <window>] <chord>`, `type [--window <window>] <text>` |
| `browser_snapshot` | `call-devtools --window <window> Accessibility.getFullAXTree` once `Domicile.loading` answers the page loaded, then the same for each view the window holds, answered as an outline of the page and each view, one element a line with its ref. A view's refs are `<view>:<element>`. Past 1,500 elements or 40,000 bytes a tree is cut; `from` skips that many elements, `ref` reads one element and what it holds, and `view` one view. `interactive` lists only links, buttons, fields and whatever else takes the focus, one with no name by the words it holds; `depth` lists that many levels, an element that holds more ending in …; `limit` lowers the 1,500. For `shell`, then `DOMSnapshot.captureSnapshot` and `list-windows --json`: what the shell marks `data-domicile-private`, and any name or value holding a private window's title or address, reads "(hidden: private window)" |
| `browser_text` | `call-devtools --window <window> [--view <view>] Accessibility.getFullAXTree` once `Domicile.loading` answers the page loaded, then `DOMSnapshot.captureSnapshot` for each element's CSS display, answered as plain text: a line for each paragraph, list item and table row, a heading's level in #s, a list item after "- ", and cells split by " \| ", with no refs. An element laid out inline runs on within its line whatever its role. Past 40,000 characters it is cut at a line; `from` skips that many characters, and `ref` reads only what one element holds. Refused for `shell` |
| `browser_find` | `call-devtools --window <window> [--view <view>] Accessibility.getFullAXTree` once `Domicile.loading` answers the page loaded, answered as up to 20 lines, one for each element whose name or value holds any of `query`'s words, whatever their case: its role, up to 200 characters of its text around the words, and its ref. Those holding the most words come first, then those holding the whole query, then in the page's order. Words under 3 characters are left out when the query has a longer one. A text is found as the element it is in. `role` finds only elements of that role, by the words they or what they hold say, or all of them with no `query`. Nothing of a private window is found in `shell` |
| `browser_click` | `call-devtools` scrolling the element into view, finding its box, and clicking its middle; or, given `at`, pressing at that point of the page, in `browser_screenshot`'s pixels. Either presses `button`, `count` times, 3 for a triple click, and holds `modifiers`, any of `alt`, `ctrl`, `meta` and `shift`, during the click, as `Input.dispatchMouseEvent`'s `modifiers`, so a Shift-click selects a range. Then `focus-window --agent` on the window, unless it clicked in a view, so `key` and `type_text` type there; when the window can't have the agent's keyboard, the answer says why |
| `browser_hover` | `call-devtools` moving the pointer over the element's middle, scrolled into view, or point `at`, as `browser_click` does, and pressing nothing: one `Input.dispatchMouseEvent` |
| `browser_drag` | `call-devtools` pressing at `from`, moving to `to` in steps, and letting go, holding `modifiers` as `browser_click` does |
| `browser_scroll` | `call-devtools` turning the wheel at `at` by `by`, holding `modifiers` as `browser_click` does, so Ctrl zooms |
| `browser_type` | `call-devtools` focusing the element, if given a ref, then `Input.insertText`; into a date or time field, which takes no inserted text, a key for each character |
| `browser_key` | `call-devtools` pressing and releasing Enter, Tab, Escape, an arrow, another named key, a letter or a digit. Given `modifiers`, each is pressed before the key and released after it, and the key holds them all, as `Input.dispatchKeyEvent`'s `modifiers`, so `a` with `ctrl` selects all. A letter is upper case with Shift held; with Alt, Ctrl or Meta held the key types nothing |
| `browser_navigate` | `call-devtools --window <window> Page.navigate`, then `Domicile.loading` until the page loads. Given `go` instead of `url`: `Page.reload` for `reload`, or `Page.navigateToHistoryEntry` to the entry before or after the one `Page.getNavigationHistory` says is current, for `back` and `forward` |
| `browser_screenshot` | `call-devtools --window <window> [--view <view>] Page.captureScreenshot`, answered as a WebP. `area`, in the pixels of the whole screenshot, takes only that part, as the method's `clip`. The engine refuses `shell` while it shows a private window |
| `browser_choose_files` | `call-devtools --window <window> [--view <view>] Domicile.chooseFiles` with `paths` or `cancel`: answers the file chooser the agent's press or key opened, which never reaches the shell. `browser_click`, `browser_drag` and `browser_key` ask `Domicile.fileChooser` after and say when the page waits on one |
| `browser_eval` | `call-devtools --window <window> [--view <view>] Runtime.evaluate` with `returnByValue` and `awaitPromise`, answered as the value's JSON, or what the script threw. Past 40,000 characters it is cut. Only with the whole desktop, and in `shell` only while no private window is open |
| `app_snapshot` | `accessibility --window <window>` |
| `app_click`, `app_focus`, `app_set_text` | `accessibility-act --window <window> <ref> click\|focus\|set-text <text>` |
| `ask_for_window` | `ask-for-window --agent <window> <why>` |
| `ask_to_use_desktop` | nothing: asks the user again, after they stopped the agent or turned it away |
| `stop_using_desktop` | nothing: ends the agent's session, as **Stop** does, so its next call asks again |
| `batch` | each of up to 20 `steps`, `{tool, arguments}`, in order, up to the first that fails; then reads each window they acted on once |

Every `browser_` and `app_` act of an agent let reach the whole desk runs `hold-window --agent` on its window first, so the shell marks the window as the agent's while it acts, until it leaves. Every tool that acts on a window takes `window`, by its `list_windows` id. Left out, it acts on the window the agent's own keyboard is in, never the user's; an agent shared only some windows names one. The browser and app tools work on a window the desk hides and need no screenshot, so prefer them for browser windows and for native apps that support accessibility. The browser tools reach the shell's own bars, panels and dialogs as window `shell`, with the entire desktop. `initialize`'s instructions tell the agent so. Each browser and app act answers what it changed in the window since the agent last read it, or all of it, read a quarter second after. A `batch` waits that quarter second once, after its last step, and answers what changed in each window its steps acted on. An Electron app such as Claude or Slack draws its page in views: `browser_click` and `browser_hover` act in the view their ref names, and `browser_type`, `browser_key`, `browser_screenshot`, `browser_drag`, `browser_scroll`, and a `browser_click` or `browser_hover` at a point take a `view`. Points are for what has no ref, such as a canvas. While the desktop is locked, every tool but `stop_using_desktop` is refused.

### Over HTTP

`domicile mcp --http <address> [--url <url>]` serves the same tools over
[Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http)
at `/mcp`, for agents that connect to a URL and sign in, such as Claude Code
with `claude mcp add --scope user --transport http domicile http://127.0.0.1:7465/mcp`.
`<url>` is the address agents reach it at, if not `http://<address>`.

- **Signing in** is OAuth 2.1, served by `domicile mcp` itself: the agent
  registers and opens a page that waits while the desktop asks whether to let
  it sign in, showing the number the page shows; **Allow** lets it in, within
  two minutes. Signed-in agents are kept in
  `$XDG_STATE_HOME/domicile/signed-in-agents.json`, refresh tokens only as
  hashes, so they stay signed in when it restarts.
- **Each session asks on the desk** at its first tool call, as on stdio. A
  session ends when the agent ends it or after 30 minutes unused, which lets
  the agent go.
- Requests naming another host, or a web page's origin other than this
  server's, are refused, so a page can't reach it by renaming its own host.
- It answers each message as JSON and opens no event stream.

### Through the relay

`domicile mcp --relay [<relay>]` serves the same, signed in the same way, to
agents on the web, such as claude.ai, through Domicile's relay at
`mcp.domicile-desktop.com:7445`, or the one at `<relay>`: `<host>:<port>` over
TLS, with a certificate for `<host>` from an authority browsers trust, or
`tcp://<host>:<port>` for one in plain TCP. It prints the
address to add as a connector, `https://<label>.mcp.domicile-desktop.com/mcp`,
which stays the same as long as `$XDG_STATE_HOME/domicile/relay.json` is
kept. The desk gets its own certificate for that address, so the relay
passes the connection along without being able to read it; the first one
takes a minute or so. It writes how it is doing to
`$XDG_RUNTIME_DIR/domicile/web-agents.json`, which Settings shows. The
desktop runs it while `agents.web` is set, so this is for running it by hand.
See [AGENTS.md](AGENTS.md#agents-on-the-web).

## `domicile agent [--sign-in <id>] <name>`

Ask, in Domicile's dialog, to let the agent `name` see and use the desktop,
and print what you allowed as a JSON line: `{"session":12,"type":"desk"}`, or
`{"session":12,"type":"windows","windows":[...]}` with each window's `id`,
`kind`, `title` and `app`. `session` is what `--agent` and `stop-agent` take. A remembered agent is let in without asking. Each time you change
what it reaches from the bar, another such line follows. Each line read from
stdin is listed in the bar as what the agent did last. The agent stays in
until stdin ends. Exits 3 if you cancel, don't answer within a minute, or stop
it from the bar, and 1 if the desktop can't ask you or goes away. `domicile
mcp` runs this on its first tool call, with the sign-in the agent came by, if
it signed in: agents that signed in under one name are remembered each on its
own.

## `domicile list-agents [--json]`

Print the agents in now, with the session `stop-agent` takes and the windows
they reach (or `desk`), then those remembered.

```text
SESSION  STATE       REACH                             AGENT
12       ● in        kD3mQ7nW1zT5yB8vC2xF6hJ9pL4sR0gA  Claude Code
-        remembered  desk                              Codex
```

`--json` prints `{"connected": [{"session", "agent", "reach"}],
"remembered": [{"agent", "last_used_ms"}]}`.

## `domicile stop-agent <session>`

Stop an agent, by its `list-agents` session, as Stop in the bar does.

## `domicile ask-for-window --agent <session> <id> <why>`

Ask the user to hand agent `<session>` window `<id>`, as `list-windows`
prints it: one the user is in, or took from the agent. The shell shows the ask
on the window, with `<why>`, and the command waits for the answer, two minutes
at most.

- **Hand over** moves your keyboard off the window and lets the agent's
  pointer and keyboard use it. Clicking or typing in it takes it back.
- **Not now**, or no answer, fails the command. After Not now, the agent can't
  ask for that window again for a minute.

## `domicile hold-window --agent <session> <id>`

Mark window `<id>`, as `list-windows` prints it, as one agent `<session>`
uses, before it acts there by ref. The shell shows it as the agent's until the
agent leaves, the window closes, or you key or press in it. Neither the agent's keyboard nor its pointer
goes there, and yours stay where they are.

## `domicile forget-agent <name>`

Make a remembered agent ask again the next time it connects. Forgetting one
that isn't remembered does nothing.

## `domicile check-config <file>`

Check a config file without a desktop. Exits non-zero with the reason the
compositor would refuse it. home-manager runs it on the file it writes.

It takes JSON, not a config module. It passes wrong `shell_options` and
keyboard layouts that don't exist: the running desktop logs those.

## `domicile completions bash|zsh|fish|nushell|elvish|powershell`

Print the shell's tab completion script. The flake and the distribution
packages install every one where its shell looks, so this is rarely needed.

| Shell | Installed at |
|---|---|
| bash | `share/bash-completion/completions/domicile` |
| zsh | `share/zsh/site-functions/_domicile`, or `share/zsh/vendor-completions/_domicile` on Debian and Ubuntu |
| fish | `share/fish/vendor_completions.d/domicile.fish` |
| nushell | `share/nushell/vendor/autoload/domicile.nu`, loaded from `XDG_DATA_DIRS`. Needs nushell 0.116 or later. It sets the external completer, handing any set before it its `place` |
| elvish | not installed: add `eval (domicile completions elvish \| slurp)` to `rc.elv` |
| PowerShell | not installed: add `domicile completions powershell \| Invoke-Expression` to `$PROFILE` |

It completes commands, flags and their values, with values from the running
desktop: window ids (with titles), display names and modes, agent sessions
and names, browser profiles and programs on `PATH`.

`send-shell` completes the running shell's own commands, read from each
usage `list-shell-commands` prints, so any shell's commands complete:

- `a|b` offers each word, `[...]` may be skipped.
- `<window>` offers window ids and `<display>` display names.
- Any other `<placeholder>` offers what the shell answers for the words
  typed, such as manganese's workspace names after `workspace`. A shell
  answers through `bindKeys`' `onComplete`.

`domicile completions --complete=<word> [<word>...]` is what the scripts run:
what can go in place of `<word>` after the words before it. The first line is
`values`, `files` or `directories`; each line after it is a value, a tab, and
what it is.

## `domicile help [command]`

Print the commands, grouped, or one command's usage, options and examples.
`--help` and `-h` do the same, also after a command, except that
`send-shell --help` prints the shell's own commands.

- `domicile help --man <dir>` writes `domicile.1` and a `domicile-<command>.1`
  for each command. The flake and the distribution packages install them, so
  `man domicile-configure-display` works.
- Help, man pages and the tests that keep `docs/CLI.md` in step come from one
  table: `platform/core/launch/src/commands.rs`.

## `domicile --version`

Print the version, the commit it was built from, and the engine.

```text
domicile 1.2.0
commit   144a93c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7
engine   s2ffe1826ced0, checked build of Chromium 7703634 at 246fa60eff4e, built 2026-11-15T09:12:44Z
```

- A build that is not a release names its channel and short commit in place
  of the version: `domicile stable 144a93c1d2e3` when it runs the official
  engine, else `domicile main 144a93c1d2e3`.
- The first two lines are `libexec/domicile/version`, which
  `distro/version-file.sh` writes for the flake and the distribution
  packages.
- The engine line is from its release's `PROVENANCE`.
- A missing file fails, naming it.

Any other flag before or after a shell is refused rather than taken as the
shell.

## Output

- **Color** only on a terminal, and never with `NO_COLOR` set or `TERM=dumb`.
  It uses the terminal's 16 colors, so its theme picks the shades.
- **Errors** go to stderr as `error: <why>`. A refused command line also
  prints the command's usage.
- **`--json`** output never changes with the terminal. Scripts read it, not
  the tables.
- A typo of a command, such as `domicile wndows`, is refused with the command
  it likely meant, unless a file of that name exists.

## While locked

`screenshot`, `screen-record`, `send-shell`, `focus-window`, `close-window`,
`kill-window`, `exec`, `pointer`, `drag`, `scroll`, `key`, `type`,
`call-devtools`, `devtools`, `accessibility`, `accessibility-act`, `agent`,
`ask-for-window`, `hold-window`, `list-agents` and `forget-agent` are refused
while the desktop is locked, as are `open --agent` and adding a `monitor`.
`theme`, `sleep-displays`, `wake-displays`, `lock`, `inhibit-idle`,
`list-displays`, `list-windows`, `list-inputs`, `status`, `idle-time`,
`subscribe`, `configure-display`, `list-shell-commands`, `list-bindings` and
`stop-agent` work, and a `monitor` added before keeps resizing.

## Environment

`DOMICILE_ENGINE_ARGS` adds switches to the browser engine
([RUNNING-A-DESKTOP.md](RUNNING-A-DESKTOP.md#engine-flags)).
