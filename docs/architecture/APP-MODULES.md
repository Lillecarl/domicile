# App modules

An app is a JavaScript module whose `main` export Domicile calls with a root
element and the desktop, as it calls a shell's `Shell`. `domicile open --app
/path/to/entry.js` opens it in an app window. History, Settings and Scanner
are app modules ([HISTORY.md](/docs/HISTORY.md),
[SETTINGS.md](/docs/SETTINGS.md), [SCANNING.md](/docs/SCANNING.md)),
so Domicile installs no extensions of its own.

## Design

```
domicile open --app ./dist/history.js
  ─▶ supervisor  {"type":"run_app","module":"/abs/dist/history.js"}          control socket
  ─▶ engine      {"type":"run_app","version":1,"root":"/abs/dist","module":"history.js"}  command socket
       registers app-<id> → /abs/dist
       opens an app window, pinned to app-<id>, at domicile://app-<id>/
  ─▶ app page    main(document.body, domicile)
       domicile.files, … ─▶ engine (opaque relay) ─▶ compositor, as an app connection
```

### The module

```ts
import type { AppMain } from "@domicile-desktop/sdk/app";

export const main: AppMain = async (root, domicile) => {
  const notes = await domicile.files.readText("/home/me/notes.txt");
  root.textContent = notes.unwrapOr("no notes");
};
```

With React, `mount(App)` from `@domicile-desktop/sdk-react/mount` is a `main`;
`useAppDomicile()` is the desktop below it
([With React](/docs/WRITING-A-SHELL.md#with-react)).

- The module's directory is the app's root. Every file under it is served;
  nothing outside it is.
- The engine writes the document, as for the shell
  ([DOMICILE-SCHEME.md](DOMICILE-SCHEME.md#domicileshell)): charset,
  viewport, a root with no margin, and a meta naming the module. A module that
  fails to load, has no `main`, or whose `main` throws is reported on the page.
- Packaging is a shell's ([SHELL-PACKAGING.md](/docs/SHELL-PACKAGING.md)),
  without the forced CSP. An app that wants a CSP sets one.
- Cross-origin isolated with no headers, as the shell is: `SharedArrayBuffer`
  works and nothing is checked for CORP
  ([DOMICILE-SCHEME.md](DOMICILE-SCHEME.md#cross-origin-isolation)).

### Origin

- `domicile://app-<id>/`, where `<id>` is the first 32 hex digits of the
  SHA-256 of the root's path, as the launcher gives it: the module's canonical
  directory, or a kept link below.
- One origin per root: an app's storage (`localStorage`, IndexedDB, cookies)
  is its own, and two copies of an app in different directories do not share
  it.
- Domicile's own apps have the root
  `$XDG_STATE_HOME/domicile/app-modules/<name>`, a link to the installed one.
  Their storage outlives an update that installs them in another directory, as
  every one does with Nix.
- `domicile open --app --name <name> <module>` gives any app module such a
  root, `$XDG_STATE_HOME/domicile/app-roots/<name>`. A name is 1 to 64 of
  `a-z`, `0-9`, `.`, `_` and `-`, starting with a letter or digit. Each launch
  points the link at the module's directory:
  - an open window then loads its later files from the new version, as an own
    app's does;
  - two modules run under one name share one origin, its grants and storage;
  - the name, not the code, holds the grants. An entry whose `Exec` passes a
    file to `--name` (`%f`, `%u`) would run any file it opens with them, so
    such an entry takes no field code.
- A shell reads each app's origin in `apps.installed()`: `origin` on an entry
  whose command is `domicile open --app` with an absolute module, a named one,
  or an own app's address. `domicile_host::app_origins` holds the rule and the
  flag reading `domicile open` uses; the engine's `AppHostFor` holds the hash
  too, and a test pins the two together.
- `domicile://shell/` and `domicile://home/` keep their meaning. Any other
  host is refused. `domicile open` runs `domicile://settings/` and
  `domicile://history/` as Domicile's own apps
  ([Own addresses](#own-addresses)).

### Windows

- Every `run-app` opens an app window (`isApp`), as `open-app` does. Its
  visits stay out of the history.
- `run_app`'s optional `fragment` opens the window at
  `domicile://app-<id>/#<fragment>`: `domicile open --app notes.js#today`.
  It is the app's to read, as `location.hash`, so a launcher entry or another
  app can open it on one of its pages; Settings opens on the page it names
  ([SETTINGS.md](/docs/SETTINGS.md)). An engine older than it opens the app
  at its root.
- Instances of one app share its origin. They coordinate with
  `BroadcastChannel` or Web Locks.
- The window's guest is pinned to its app at creation. A guest shows a
  `domicile://app-<id>/` page only when pinned to that id, and an unpinned
  guest never shows `domicile://`. Ids are predictable from paths, so without
  the pin a page's `target="_blank"` or an extension's `tabs.update` could
  open any directory as an app.
- Links out of the app and its new windows behave as in any app window
  ([WEB-APPS.md](WEB-APPS.md#design)).

### Own addresses

Domicile's own apps have fixed addresses, as Chrome's pages have
`chrome://settings`:

| Address | Opens |
|---|---|
| `domicile://settings/` | Settings |
| `domicile://settings/<page>` | Settings on `<page>`, its name in kebab case: `privacy`, `site-data` |
| `domicile://settings/flags/<id>` | Settings on one Chromium flag |
| `domicile://settings/setup` | [Setup](../SETTINGS.md#setup) |
| `domicile://history/` | History |
| `domicile://scanner/` | Scanner |

- `domicile open` and `domicile open --app` run the app on the address's page,
  as `domicile-settings <page>` does: `run_app` with `fragment: "<page>"`.
  So does `xdg-open`, which runs `domicile open`.
- The names are a fixed list in `domicile_launch::open`, each the app's
  directory under `app-modules`. No address runs a directory Domicile did not
  install.
- The scheme and name are not case-sensitive. A query and fragment are
  dropped.
- A page is refused unless it is letters and `-`, one path segment; History
  and Scanner take none.
- A shell cannot claim `domicile:` links.
- The engine serves neither host, so a page, `target="_blank"` and an
  extension's `tabs.update` cannot reach them ([Windows](#windows)).

### The host

`main` gets an `AppDomicile`: the shell's `files`, `processes` and `dbus`
([SHELL-SYSTEM-ACCESS.md](/docs/SHELL-SYSTEM-ACCESS.md)) and nothing else.
The engine builds it with the SDK's layer over a `DomicileAppHost`, which has
`callSystem()` and the `system` event only.

| An app may | An app may not |
|---|---|
| `read_file`, `write_file`, `create_dir`, `read_dir`, `stat`, `watch`, `watch_devices` | `screenshot`, `shell_commands`, `send_shell` |
| `spawn` and its `stdin`, `close_stdin`, `resize_terminal`, `kill` | `idle_after`, `idle_before_blanking`, `unlock_refusals` |
| `dbus_call`, `dbus_match`, `unwatch` | `set_window_states`, `window_requests` |
| | `keymaps`, `select_keymap` |
| | `screen_keyboard`, `screen_keyboard_input`, `screen_keyboard_key` |
| | every other system call and control channel member: input, focus, windows, lock, theme |

- The engine dials the compositor's socket once per app document and says
  `app_hello` in place of `hello`. After a compositor restart it ends the
  app's calls with `compositor_gone` and dials the new one
  ([ENGINE-FORK.md](ENGINE-FORK.md#a-compositor-restart)). It does the same
  when more than 64 MiB of calls wait for a compositor that is not reading.
- The compositor answers an app connection's allowed `system_request`s with a
  `domicile_host::system` executor of its own and fails the rest with
  `permission_denied` (`domicile_host::system::refused_to_an_app`). It drops
  every other message and never adds the connection to the broadcast list, so
  an app hears no desktop events.
- The lock refuses an app's calls as it does the shell's
  ([SHELL-SYSTEM-ACCESS.md](/docs/SHELL-SYSTEM-ACCESS.md#security)).
- An app's processes, watches and matches end when its document closes.
- An app follows the desktop's accent, contrast and motion over `dbus`, from
  the compositor's Settings portal backend (`watchPortalAppearance`), and the
  config's `shell_options.theme` from there too (`watchThemeOverrides`).

### `<webview>`

An app may show pages in a `<webview>`, as the shell does
([SHELL-BROWSER-WINDOWS.md](/docs/SHELL-BROWSER-WINDOWS.md)). It may not use
`<app>` or `canvas.embedExternalSurface()`: embedding a client's window is the
window manager's.

- `DomicileApp` turns on `DomicileWebView` and never
  `DomicileExternalSurface` (patch `0333`), so `<app>` is an
  `HTMLUnknownElement` in an app.
- The browser binds a guest for an app's own document in its own window, as it
  binds the app's channel (`IsAppsOwnDocument`).
- The guest is a page of the app's own. `window` (a browser window),
  `extensionpopup` and `profile` are refused: the browser windows, the
  extension tray and the browser profiles are the shell's.
- Its storage is the app's own, never the user's: no cookies, logins or site
  data are shared with the browser or another app. With no `partition` it is
  `persist:app-<id>`, and `persist:<name>` becomes `persist:app-<id>-<name>`
  (any other name, in memory, likewise). Its visits stay out of the history,
  as the app window's do. Site permissions are the profile's, as in any
  `<webview>`.
- A window its page opens on a click, or a link it opens in a new window, is
  an ordinary browser window, with no opener and the profile's own storage,
  as a link a native program opens is. One opened without a click, and its
  history in a new window, are refused.
- The app answers its guests' requests (permissions, dialogs, pickers) on the
  element, as the shell does. One it leaves unclaimed gets the default answer.
- A site in an app's `<webview>` has neither element, as in the shell's.

### Domicile's own state

An app reaches Domicile's own state through programs it spawns. Each inherits
`DOMICILE_SOCK` from the compositor, as any client does.

| App | Spawns | For |
|---|---|---|
| Settings | `domicile-app-host`, over stdio | config and shell files, site permissions, site data, media devices, extensions |
| History | `domicile-app-host`, over stdio | history, favicons, importing other browsers' history, clearing browsing data |
| Scanner | `domicile-scanner`, over stdio | scanners, making files ([SCANNING.md](/docs/SCANNING.md)) |

- Settings and History spawn `domicile-app-host`, framed as a 4-byte length and JSON
  (`domicile_app_host`). It asks the desktop over `DOMICILE_SOCK`, and
  the supervisor relays engine requests over the command socket.
- New engine commands:

  | Command | Replaces |
  |---|---|
  | `extensions`, `set_extension_enabled` | `chrome.management` |
  | `history`, `visits`, `delete_history` | `chrome.history` |
  | `import_visits`, `remove_imported_visits` | Chrome's import wizard |
  | `clear_browsing_data` | `chrome.browsingData` |

  `history` returns each row's favicon as a `data:` URL, since an app page
  cannot load `chrome://favicon2`.

### Installing

- Domicile's apps are built into `libexec/domicile/app-modules/<name>/`, or
  `DOMICILE_APP_MODULES/<name>/`. `domicile-history` and `domicile-settings`
  run `domicile open --app` on its address. Nothing is added to the profile.
- `domicile` links `domicile-app-host` into the apps' `PATH`, beside
  `xdg-open`.
- Any other app ships a desktop entry:

  ```ini
  [Desktop Entry]
  Type=Application
  Name=Notes
  Exec=domicile open --app /usr/share/notes/notes.js
  ```

## Key decisions

- **An app module over an unpacked extension.** An extension shows wherever
  extensions show: Settings' Extensions page, `chrome.management` and
  extension switchers such as manganese's. One that needs the system also
  needs a pinned `key`, a native messaging host and a manifest in the profile.
- **A module with `main(root, host)` over an HTML entry.** It matches the
  shell's `Shell(root, domicile)`, and the engine owns the document, so the
  host reaches only the module Domicile ran.
- **The id from the root's path over one the app declares.** No manifest, and
  no app can claim another's storage.
- **The id in the host over a path under one host.** The origin is the
  scheme and host, so storage separates only by host.
- **Trust like a native program.** An app the user runs is as trusted as a
  binary they run: it gets files, processes and D-Bus, and may load remote
  code.
- **No window-manager controls.** A Wayland client cannot read other windows'
  titles or keys, inject input, or drive the lock, so an app cannot either.
  Those stay with the shell, and so does `<app>`.
- **`<webview>` but not `<app>`.** A native program may show web pages, so an
  app may. Embedding another client's window is a window-manager control.
- **Domicile's state through a spawned host over new `DomicileAppHost`
  members.** A member is an engine release per feature
  ([CONTROL-CHANNEL.md](/platform/core/engine/docs/CONTROL-CHANNEL.md#control-channel));
  a host message is not. A native program can run the same host, so this
  grants an app nothing a binary lacks.
- **The appearance from the Settings portal over a `DomicileAppHost`
  member.** The compositor already serves it there, live, for every
  application. A member would be an engine release and an app's first desktop
  event.
- **The engine keeps the id-to-root map.** It serves the files, and the
  supervisor already hands it paths (`load_shell`).
- **`domicile://<name>/<page>` over a new scheme.** `domicile:` is already
  Domicile's, its hosts are already reserved, and `chrome://settings/<page>`
  has the same shape. The page is the path, so the address reads as Chrome's.
- **The own apps' names in the supervisor over the engine.** The supervisor
  already finds own apps (`app_module`, `DOMICILE_APP_MODULES`) and hands the
  engine paths.

## Plan

- [x] compositor: app connections, system tier only
- [x] engine: `domicile://app-<id>/`, the `main` runner, `DomicileAppHost`,
  `run_app`, guests pinned to an app
- [x] supervisor: `domicile open --app`; SDK: `DomicileAppHost`, `system()`
  takes it; an example app (`examples/apps/minimal`)
- [x] guard: `run_app` runs `main`, an app's system call crosses, and a
  `<webview>` not opened for the app cannot open its URL
  (`guard-app-module.sh`)
- [x] engine: `<webview>` in an app, never `<app>`; guard: the app has one and
  not the other, and its page nests neither (`guard-app-module.sh`)
- [x] Settings as an app: `settings.js`, engine `extensions` and
  `set_extension_enabled`
- [x] History as an app: `history.js`, engine `history`, `visits`,
  `delete_history` and `clear_browsing_data`, relayed by `domicile-app-host`
- [x] remove apps as extensions: `--apps`, `DOMICILE_APPS`, the native
  messaging manifest, `domicile_launch::apps`; update HISTORY.md, SETTINGS.md
  and WEB-APPS.md
- [x] supervisor: `domicile open domicile://settings/<page>` and
  `domicile://history`; a shell cannot claim `domicile:`
- [ ] engine: serve an own app at its name's host (`domicile://settings/`),
  the supervisor handing the engine `app-modules`' roots; the app's document
  for any path that is no file, so `/privacy` loads
- [x] Settings: read the page from `location.pathname` as well as the hash
- [ ] engine and SDK: a typed-address navigation from the shell, the only way
  a guest shows an own address in place, which pins the guest to it until it
  leaves; `MayShowInWebView` refuses it from anything else
- [ ] manganese: the address bar and launcher send typed own addresses that
  way, and complete them
- [ ] guard: a page's link, `target="_blank"` and `tabs.update` to
  `domicile://settings/` are refused (`guard-app-module.sh`)
- [ ] the address bar shows `domicile://settings/<page>` on Settings' window

## Open questions

- **A `host` call to focus an existing window, for single-instance apps?**
  Recommendation: not yet. Web Locks cover it until an app needs focus.
