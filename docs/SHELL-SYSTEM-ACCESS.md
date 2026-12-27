# System access for shells

A shell reaches the system through three primitives: files, processes and a
D-Bus client. Desktop features (battery, audio, network, apps) are TypeScript
libraries on them, so a shell adds a feature without a change to Domicile.

```
shell page ─ domicile.files, … ────▶ engine (opaque relay) ─────▶ compositor
                                                                  ├─ files
                                                                  ├─ processes
                                                                  └─ D-Bus (session, system)
```

## Page API

<!-- tab: React -->

```tsx
const Battery = () => {
  const { files } = useDomicile();
  const [charge, setCharge] = useState<string>();
  useEffect(() => {
    files
      .readText("/sys/class/power_supply/BAT0/capacity")
      .then((read) => setCharge(read.unwrapOr("?")));
  }, [files]);
  return <span>{charge}%</span>;
};
```

<!-- tab: JavaScript -->

```js
export const Shell = (root, domicile) => {
  const battery = document.createElement("span");
  root.append(battery);
  domicile.files
    .readText("/sys/class/power_supply/BAT0/capacity")
    .then((read) => {
      battery.textContent = `${read.unwrapOr("?")}%`;
    });
};
```

<!-- /tabs -->

Run a program and read what it printed:

```ts
const ran = await domicile.processes.run(["uname", "-r"]);
ran.match({
  Err: (error) => console.error("could not start uname", error),
  Ok: ({ code, stdout }) => console.log(code, stdout),
});
```

Call a D-Bus method, here one that shows a notification:

```ts
import { Bus } from "@domicile-desktop/sdk/system"; // 0 is Session, 1 is System

const sent = await domicile.dbus.call({
  bus: Bus.Session,
  destination: "org.freedesktop.Notifications",
  path: "/org/freedesktop/Notifications",
  interface: "org.freedesktop.Notifications",
  member: "Notify",
  signature: "susssasa{sv}i",
  body: [
    "Notes", // s
    0, // u
    "", // s
    "Saved", // s
    "notes.txt is saved", // s
    [], // as
    { urgency: { signature: "y", value: 1 } }, // a{sv}
    5000, // i
  ],
});
sent.match({
  Err: (error) => console.error("no notification", error),
  Ok: ({ body }) => console.log("notification", body[0]),
});
```

- Each call resolves a `Result<T, SystemError>`. A process's output and a
  watch's changes are `ReadableStream`s. The SDK's types are the reference.
- Don't make `Shell` itself `async`: the desktop is blank until its first
  `await` settles, and an error after it reaches only the log.
- `files.createDir()` makes a directory, and fails `AlreadyExists` if anything
  has the name.
- `files.watchDevices(subsystems)` streams the kernel's changes to devices, by
  their `/sys/class` names (`sound`, `power_supply`). `files.watch()` can't
  hear those under `/sys`.
- `dbus.call()` and `dbus.match()` reach the session and system buses. A body is
  an array with one value for each complete type in its D-Bus signature:
  numbers, booleans and strings as they are, `a{…}` an object, other arrays and
  structures an array, and `v` a `{ signature, value }`. A file descriptor
  (`h`) can't be sent.
- `apps.installed()` lists the applications installed on the desk, from the
  desktop entries in its XDG data directories, each with the argv that starts
  it (in the desk's terminal for a `Terminal` one). `apps.openers(path)` names
  what opens a file, the application `domicile open` runs first, with the argv
  each opens it with, or every listed application that takes a file when none opens it;
  `apps.defaults(type)` names `mimeapps.list`'s defaults
  for a type. `apps.names(ids)` names and draws app IDs, as a window, portal
  or notification names an application, by their desktop entries;
  `apps.icons(names, { contexts, size, theme })` finds icons by name as
  `data:` URLs, with the lookup the tray and notifications use; and
  `apps.terminal()` names the terminal the desk's config sets. The compositor
  reads them anew on each call.
- `capture.screenshot()` takes an interactive Screenshot portal screenshot as if the
  shell were the app: `<PortalDialogs />` draws the dialog, and the call
  resolves with `ScreenshotKept.Saved(path)`, `ScreenshotKept.Copied()` when
  the user pressed Ctrl+C, or fails `SystemErrorKind.Canceled`.
- `capture.screenRecord()` records the screen: `<PortalDialogs />` draws the
  screen cast picker, then a toolbar until the user stops the recording.
  Resolves with the WebM's path, or fails `Canceled` when the picker is
  dismissed or the recording discarded. See
  [PORTALS.md](PORTALS.md#screen-recording).
- `capture.preview()` draws a window as it last drew itself, or a browser
  window's page, as a PNG `data:` URL. The pickers preview a window that is
  not on screen with it.
- `windows.setStates()` and `windows.requests()` set a window's tiled,
  maximized and fullscreen states and hear clients ask for them; see
  [WRITING-A-SHELL.md](WRITING-A-SHELL.md#window-states).
- `windows.bells()` hears clients ring the bell; see
  [WRITING-A-SHELL.md](WRITING-A-SHELL.md#bells).
- `windows.loginForm(appId)` finds the username and password fields a client
  window shows, and `windows.fillLogin(appId, login)` types a login in them.
  Both go over the accessibility bus, so they reach GTK and Qt apps, and an
  app that draws no accessibility tree fails.
- `displays.addVirtual()` adds a monitor with no connector, which the desk
  extends onto, until `remove()` or the page goes away. Casting to a TV uses
  it; see [CASTING-TO-TVS.md](CASTING-TO-TVS.md). Manganese's
  `virtual-monitor add` command adds one from a key or a terminal.
- `displays.sleep()` turns every monitor off until input or
  `displays.wake()`, or one by name until it is woken; see
  [IDLE.md](IDLE.md#sleeping-on-demand). `displays.asleep()` streams
  whether every monitor sleeps, at once and on each change.
- `keyboard.keymaps()` streams the config's keymaps and the active one;
  `keyboard.selectKeymap()` switches to another
  ([SHELL-CONFIG.md](SHELL-CONFIG.md#keyboard)).
- `keyboard.modifiers` is what a native window has held down, and
  `keyboard.on("modifierschange")` its changes
  ([ELEMENTS.md](/platform/sdk/core/docs/ELEMENTS.md#reading-held-modifiers)).
- `keyboard.screen()` makes the page the on-screen keyboard and streams the
  focused editor; `keyboard.typeOnScreen()` types into it and
  `keyboard.tapOnScreen()` taps a named key
  ([TEXT-INPUT.md](architecture/TEXT-INPUT.md#on-screen-keyboard)).
- `shell.commands(help, bindings)` streams each command `domicile
  send-shell` sends, numbered, and describes the commands the page runs and
  the keys that run them; `shell.answer(sent, ran)` says whether it ran one,
  with any output `send-shell` prints. `bindKeys` does both for you; see
  [KEYBINDINGS.md](architecture/KEYBINDINGS.md#commands-from-a-terminal).
- `session.unlockRefusals()` streams why each passphrase did not unlock the desktop
  ([SHELL-IDLE-AND-LOCK.md](SHELL-IDLE-AND-LOCK.md#drawing-the-lock-screen)).
- Spawned programs are found on the compositor's `PATH`. The distribution
  packages recommend `pactl`, `parec` and `curl`; the Nix package appends
  them to `PATH`, so a user's own copies win.
- A spawned program leads its own session, with no controlling terminal, so
  one that prompts on a terminal, as `git` does, fails rather than stopping
  the compositor. `kill` reaches everything it started.
- `processes.terminal(argv, { size })` runs a program on a pseudo-terminal of
  its own instead, as its controlling terminal: what a terminal emulator runs.
  It writes everything to one `output` stream, `write` types on the terminal,
  and `resize` sets its size in cells. `exited` settles when the program
  exits, even while a job it left in the background holds the terminal.
- A reload starts every library from nothing: each reads its state again, so a
  readout is empty until its first reply.
- A compositor restart keeps the page. A call it had open fails
  `SystemErrorKind.CompositorGone`, except a watch, D-Bus match or other stream: the SDK
  sends it again for the next compositor. Changes in between are not heard: a
  watch's or match's `items` stream `Listened.Missed()` once the next
  compositor starts it, and a reader reads again. `system-battery`,
  `system-bluetooth`, `system-media`, `system-network`, `system-backlight`, the
  tray menu and the icon theme do. `system-audio` resubscribes.
  See [ENGINE-FORK.md](architecture/ENGINE-FORK.md#a-compositor-restart).
- A match also hears the signals a service sends to the page's own calls alone, as
  iio-sensor-proxy does to a client that claimed a sensor.
- A D-Bus daemon's restart keeps a match too: it joins the next daemon, and its
  `items` stream `Listened.Missed()` then.
- A service that crashes sends no signal of its own. `matchService`, from
  `@domicile-desktop/sdk/desktop/dbus-properties`, also hears its service leave
  the bus and come back. `system-battery`, `system-backlight`,
  `system-bluetooth` and `system-network` use it. Don't call a service that
  left: the bus would start one the user stopped.

## The browser's cookies

`browser.fetch(url, { method, headers, body, profile, sapisidHashOrigin })`
sends a GET or a POST to an https address from the engine's browser process
with the cookies of browser profile `profile`, the default one unless named. A
private profile is refused. A bar item reads a site the user signed in to
in a browser window, with no sign-in of its own.

```ts
const inbox = await domicile.browser.fetch(
  "https://mail.google.com/mail/?authuser=me%40gmail.com",
);
// { status: 200, url: "https://mail.google.com/mail/u/0/", body: "<!doctype…" }
```

- Resolves with `status`, the final `url` after redirects, and the `body` as
  text, whatever the status. Rejects with a `NetworkError` for a network
  failure, a refusal, or an answer over 8 MiB.
- `method` is `"GET"` (the default) or `"POST"`. A GET sends no body, and comes from no
  origin (`Sec-Fetch-Site: none`). A POST sends `body` with the page's
  `Content-Type`, as a same-origin CORS request from the address's own
  origin: that `Origin`, `Sec-Fetch-Site: same-origin`, `Sec-Fetch-Mode:
  cors`.
- Refused: an address that is not https, another method, a GET with a body,
  a `Cookie` or `Origin` header, a header the network stack sets itself (`Host`, `Content-Length`, …), and every request
  while the desk is locked, or that it locked during.
- A GET follows redirects on https only, and one to another origin drops
  the page's headers. A POST follows none.
- `sapisidHashOrigin`, such as `"https://mail.google.com"`, adds the
  `Authorization: SAPISIDHASH …` header Google's first-party APIs take. The
  engine computes it from the SAPISID cookie the request carries, so the
  cookie never reaches the page. A hashed request follows no redirect.
- Only the shell's `domicile` has it; app modules do not.
- Engine side:
  [CONTROL-CHANNEL.md](../platform/core/engine/docs/CONTROL-CHANNEL.md#outside-the-control-channel).

## Libraries

| Package | Source |
|---|---|
| `@domicile-desktop/system-battery` | UPower over D-Bus |
| `@domicile-desktop/system-backlight` | sysfs, `watch_devices`, logind `SetBrightness`; iio-sensor-proxy's ambient light over D-Bus |
| `@domicile-desktop/system-audio` | `pactl` and `parec` |
| `@domicile-desktop/system-network` | NetworkManager, iwd or wpa_supplicant over D-Bus; `iwctl` to join a new network on iwd |
| `@domicile-desktop/system-bluetooth` | BlueZ over D-Bus |
| `@domicile-desktop/system-media` | MPRIS media players over the session bus |
| `@domicile-desktop/system-apps` | the launcher's search over `apps`, icon themes and bookmarks |
| `@domicile-desktop/sdk/file-preview` | a launcher's file preview: directory entries, text, audio tags and cover |
| `@domicile-desktop/sdk/dbusmenu` | a tray item's `com.canonical.dbusmenu` menu, on the item's own bus name |
| `@domicile-desktop/sdk/sysfs` | `/sys` through `files`: `sysfsEntries` and `sysfsLine` read a missing directory or file as none, not an error, and `anyOf` tests names one at a time |
| `@domicile-desktop/sdk/streams` | `eachOf(items, each)` calls `each` with every item a process, watch or D-Bus match brings, until it closes |
| `@domicile-desktop/sdk/sleep` | `sleep(ms, signal)` waits between the tries of a watch that starts again, and ends at once when `signal` aborts |

Each library owns its system's format and the safety rules for it (for
example, `system-backlight` never sets the level to zero), with tests on
recorded output.

## What stays in Domicile

| Stays | Why |
|---|---|
| Windows, input, rendering, Wayland protocols | only the compositor and engine can do them |
| The lock and PAM | must outlive the page ([LOCK.md](LOCK.md)) |
| Notifications, tray, portals | D-Bus servers that own a bus name |
| The home file index and `searchFiles` | speed: only the matches cross to the page |
| Desktop entries, `mimeapps.list`, shared MIME info and icon themes (`apps`, `openers`, `default_apps`, `app_names`, `icons`, `desk_terminal`) | one reader, `domicile_xdg`'s, so what a shell lists, offers and draws agrees with what `domicile open`, the tray and notifications do |
| Launching apps (`spawn`) | a client outlives a shell reload and runs on the compositor's Wayland display |
| Clipboard history (`copyClipboardEntry`, `removeClipboardEntry`) | the compositor serves the paste, so it outlives the client that copied; full text stays out of the page ([CLIPBOARD.md](../shells/manganese/clipboard/docs/CLIPBOARD.md)) |
| The screen's color temperature (`set_color_temperature`) | only the engine reaches the display's gamma ramp ([Night light](DISPLAYS.md#night-light-and-gamma-control)) |
| Theme (`theme`, `windowsTheme`) | clients read it from the portal's `Settings`; the compositor switches them only after every chrome captures its old frame |

## Wire

- Page to compositor: `system_request { id, request }`. `request` starts a
  call (`read_file`, `write_file`, `create_dir`, `read_dir`, `stat`, `apps`, `openers`, `default_apps`, `app_names`, `icons`, `desk_terminal`, `watch`, `watch_devices`, `spawn`,
  `dbus_call`, `dbus_match`, `screenshot`, `screen_record`, `preview_window`, `login_form`, `fill_login`, `shell_commands`, `answer_shell_command`, `complete_shell`, `send_shell`, `claim_links`, `open_link`,
  `idle_after`, `idle_before_blanking`, `idle_holds`, `displays_asleep`, `unlock_refusals`, `set_window_states`, `window_requests`, `bells`, `shortcuts_inhibitor`,
  `virtual_monitor`, `resize_virtual_monitor`, `sleep_displays`, `wake_displays`, `agent`, `agents`, `stop_agent`, `forget_agent`, `keymaps`, `select_keymap`, `screen_keyboard`, `screen_keyboard_input`, `screen_keyboard_key`, `set_color_temperature`)
  or
  drives one running under the same `id` (`unwatch`, `stdin`, `close_stdin`,
  `resize_terminal`, `kill`, `agent_did`). `spawn` takes an optional
  `terminal: { cols, rows }`. `agent` is `domicile agent`'s, and its session gets an `agent_reach` event when the user changes it; see [AGENTS.md](AGENTS.md). `read_file` takes an
  optional byte range, `offset` and `length`.
- Compositor to page: one `system_reply` per call that starts something
  (`failed` included), then for a watch or process any number of
  `system_event` and one `system_end`. Bytes are base64.
- Types: `domicile_protocol::SystemRequest` and its neighbors. The executor is
  `domicile_host::system`, one per chrome connection, on the connection's
  thread.
- The engine relays both as opaque strings: the host's
  `callSystem(id, request)` and its `system` event, a `MessageEvent` whose `data` is the line. Only the engine
  writes `compositor_gone`, for the calls of a compositor that hung up. A new request
  type changes `domicile-protocol`, the compositor and the SDK, not the
  engine.
- Large files for display (`<img>`, `<video>`) use
  [`domicile://home/`](architecture/DOMICILE-SCHEME.md).

## Security

The shell is trusted code: it can already spawn any argv. These rules keep
that trust from reaching anything else.

- **Binding:** only the `domicile` that the engine hands to `Shell` in a
  `domicile://shell` document reaches the system, through the control
  channel's own binding. `<webview>` guests, extensions and `domicile://home`
  never do. An app module's `AppDomicile` does too, for files, processes
  and D-Bus only
  ([APP-MODULES.md](architecture/APP-MODULES.md#the-host)).
- **Content Security Policy:** `domicile://shell` runs only its own scripts
  (`script-src 'self' 'wasm-unsafe-eval'`) and loads only from itself and
  the origins its `package.json` names
  ([SHELL-PACKAGING.md](SHELL-PACKAGING.md#network)). A script injected through a notification body, window title or file name
  does not run ([SHELL-PACKAGING.md](SHELL-PACKAGING.md#scripts)).
- **argv only:** no shell string. A shell that wants `sh -c` passes it.
- **Lock:** `crate::lock::refused` covers every system call. While locked:
  - a call that starts something fails with `locked`, except:
    - a read, stat, listing or watch of an absolute path under `/sys` with no
      `..`
    - the calls `system-battery`, `system-backlight` and `system-audio` make,
      `system-bluetooth`'s watch, and `system-media`'s watch and play, pause
      and skip, matched field by field, so a lock screen shows the battery,
      Bluetooth and what plays, and sets the brightness and volume
      ([LOCK.md](LOCK.md#lock-screen-readouts))
    - a D-Bus call or match that a polkit rule of the machine's allows
      ([LOCK.md](LOCK.md#polkit-rules))
    - `shell_commands`, `answer_shell_command` and `window_requests`, so a page reloaded while
      locked hears them after unlock
    - `idle_after` and `idle_before_blanking`, so a lock screen can dim
    - `idle_holds` and `displays_asleep`, like `idle_after`
    - `unlock_refusals`, which a lock screen needs while locked
    - `set_window_states`, like `windows.setBounds`
    - `keymaps` and `select_keymap`, so a lock screen shows and switches the
      keymap the passphrase is typed on
    - `screen_keyboard`, `screen_keyboard_input` and `screen_keyboard_key`,
      like `select_keymap`; their text reaches no editor and their keys are
      refused while locked
    - `set_color_temperature`, so the night light keeps its schedule
  - `stdin` and `resize_terminal` are dropped; `unwatch`, `close_stdin` and
    `kill` are allowed
  - processes and watches started before the lock keep running
- **Lifetime:** a page's processes, watches, matches and virtual monitors end
  when its connection closes, so a reload or `domicile load-shell` leaks
  nothing.

## Why

- **Primitives over a message per feature.** GNOME Shell (GIO), AGS/Astal and
  Quickshell expose the same three.
- **D-Bus as a primitive, over `spawn("busctl", …)`.** NetworkManager, BlueZ,
  UPower, MPRIS and logind are D-Bus services; parsing `busctl` output loses
  types.
- **In the compositor, over the engine's browser process.** The compositor
  enforces the lock, already spawns clients and already runs `zbus`, and its
  Rust tests run without a GPU.
- **Opaque relay in the engine, over typed IDL members.** A member per request
  would grow the engine with every feature. The SDK parses replies with Zod.
