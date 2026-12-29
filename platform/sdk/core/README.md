# @domicile-desktop/sdk

Types and helpers for a Domicile shell: the desktop it is handed, the
`<app>` and `<webview>` elements, keybindings and the `Shell` export.

- Published to npm. To write a shell, start with
  [WRITING-A-SHELL.md](/docs/WRITING-A-SHELL.md); this README is the package
  reference.
- Every call's full signature and docs ship in the package's `.d.ts`, so
  your editor shows them. Each namespace's source is
  `src/desktop/<namespace>.ts`, such as
  [`windows.ts`](src/desktop/windows.ts).
- How far a shell's trust reaches:
  [Security](/docs/SHELL-SYSTEM-ACCESS.md#security).

## Usage

```ts
import type { Shell as ShellModule } from "@domicile-desktop/sdk/shell";

export const Shell: ShellModule = (root, domicile) => {
  const show = () => {
    // Render `domicile.windows.list` as `<app app-id="…">` elements into
    // `root`.
  };
  show();
  domicile.windows.on("change", show);
};
```

- Domicile calls `Shell(root, domicile)` once. `domicile` is the only copy of
  the desktop; there is no global.
- `domicile` is a `Domicile`: one typed object with a namespace per subject
  (`windows`, `displays`, `keyboard`, `session`, `portals`, `files`, …).
- Nothing to await. The first call on `domicile` binds the channel.
- State is readonly attributes (`windows.list`, `displays.list`,
  `theme.current`, …), `undefined` until the compositor says. Each
  namespace's `on(type, listener)` says when they change and returns a
  function that stops listening. Read, then listen.
- Moments (`keyboard.on("shortcut")`, `windows.on("focusrequest")`, …) are
  events too. The engine holds each until its first listener exists.
- A call the compositor answers resolves a `Result`. A newer `files.search`
  rejects the older with an `AbortError`.
- Only Domicile calls a shell. Run yours with `domicile ./src/index.ts`.
- Render `<app app-id="…">` and `<webview window="…">` as normal DOM. CSS
  (rounding, blur, transforms, z-index) applies to the live surface.
- The engine sends the pointer, wheel and keys over an `<app>` to its client,
  through every CSS transform. `domicile.windows.focus(appId)` and
  `domicile.windows.focusShell()` move the keyboard without a click.
- Both tags are the engine's built-in elements. In React, bind their events on
  a ref; React does not bind `on…` props for unknown events.
- Errors follow [ERRORS.md](/docs/guidelines/ERRORS.md): bugs throw, absence
  is `T | undefined`.

See [docs/ELEMENTS.md](docs/ELEMENTS.md) for `<app>` input and focus, and the
`<webview>` API.

## Modules

| Module | What it is |
| --- | --- |
| `./desktop/desktop` | `Domicile`, the type of the desktop `Shell` is handed: one typed object, a namespace per subject (`windows`, `browser`, `keyboard`, `files`, `portals`, …). State is attributes with events through `on`; a call that can fail resolves a `Result`. Each namespace's types are in `./desktop/<namespace>`. `desktop(host)` builds one over a host, as the engine does; see [The desktop layer](#the-desktop-layer). |
| `./desktop/app-desktop` | `AppDomicile`, the desktop an app module's `main` is handed: its `files`, `processes` and `dbus`. |
| `./desktop/session` | `Session`, the type of `domicile.session`, and `watchAcrossLocks(domicile, start)`: a watch begun again at each unlock, since the compositor refuses most calls while the desktop is locked. |
| `./domicile-host` | `DomicileHost`: the engine's host under the desktop. Generated from the engine's IDL; see [Generated types](#generated-types). |
| `./config` | Types for the config file's sections, for a TypeScript config module. Generated; see [Generated types](#generated-types). `./config.schema.json` is the JSON Schema they come from. |
| `./shell` | `Shell`: the export a shell module must provide. Domicile calls it once with the element to draw in and the `Domicile`. |
| `./app` | `AppMain`: an app module's `main`, which Domicile calls with the element to draw in and the `AppDomicile`. See [APP-MODULES.md](../../../docs/architecture/APP-MODULES.md). |
| `./app-element`, `./webview-element` | Types and event names for `<app>` and `<webview>`. |
| `./bind-keys` | `bindKeys`: grab a shell's own chords by name and handle them by mode. `./key-action` and `./own-keybindings` are its parts. |
| `./gesture-binding` | Gesture bindings in `bindKeys`' grammar (`swipe:4:left`, `edge:bottom`) for a shell that grabs its own: `parseGesture`, `grabOf` for what to grab, `gestureTracker` to follow the phases, and `bestGesture` to pick the binding a finished gesture fits. See [GESTURES.md](/docs/architecture/GESTURES.md#bindings). |
| `./fake-desktop` | `FakeDesktop`: a desktop for a shell's tests, in `domicile`'s own names. Hand its `domicile` to the shell; see [Tests](/docs/WRITING-A-SHELL.md#tests). |
| `./file-preview` | `previewFile(domicile, path)`: a launcher's preview of a path, read through `domicile.files`: a directory's entries, a song's tags and cover, or the start of a text file. |
| `./dbusmenu` | `watchMenu(domicile, { bus, path })`: a tray item's `com.canonical.dbusmenu` menu, read again on each change, with `click` and `aboutToShow`. Hidden entries are left out; labels lose their mnemonic underscore, and `mnemonic` says where it was. `icon-data` comes as a PNG `data:` URL. See [SYSTEM-TRAY.md](/docs/architecture/SYSTEM-TRAY.md). |
| `./app-menu`, `./message-box` | `appMenu` and `messageBox`: an Electron app window's menu bar and message box, read from the browser window into what a shell draws. See [SHELL-BROWSER-WINDOWS.md](/docs/SHELL-BROWSER-WINDOWS.md). |
| `./app-menu-shortcuts` | `appMenuShortcuts`: the menu bar's entries with accelerators, hidden ones too, for `acceleratedBy`. |
| `./cast`, `./miracast` | `casting(domicile)`: the TVs each backend finds and the casts the user started. `engineCast` and `miracastCast` are the backends. See [CASTING-TO-TVS.md](/docs/CASTING-TO-TVS.md). |
| `./shortcut-key` | `shortcutKey(event)`: the key to match a page's own shortcut against, which on a layout without Latin letters is the one at its place on a US keyboard. |
| `./shell-command` | The types of the commands `domicile send-shell` sends, and how a shell lists and answers them. |
| `./window-state` | The states a shell sets on a window, and what clients ask for. |
| `./keymap-choice`, `./inhibitor-action`, `./screen-keyboard`, `./previewed-window` | What `keyboard`'s keymaps, shortcuts inhibitor and on-screen keyboard, and a picker's window previews, take and report. |
| `./streams`, `./sleep`, `./sysfs` | `eachOf` reads the desktop's streams; `sleep` waits until a signal aborts; `sysfsEntries`, `sysfsLine` and `anyOf` read `/sys`. |
| `./system` | The types of the compositor's system calls: `SystemError`, `FileType`, `Listening`, … The calls are the desktop's `files`, `processes`, `dbus` and the rest; the compositor refuses most while the desktop is locked. See [SHELL-SYSTEM-ACCESS.md](/docs/SHELL-SYSTEM-ACCESS.md). |
| `./portal` | The types of application dialogs from `xdg-desktop-portal` (`PortalRequest`, `PortalAnswer`, …) and of running sessions that record the screen or control or capture input (`Capturing`). The desktop's `portals` lists and answers them, and pauses, resumes and discards the shell's own recording; `hideFromCaptures` leaves an element of the shell's out of every capture of the desk; `<PortalDialogs />` in `@domicile-desktop/manganese-portal-dialogs` draws them. See [PORTALS.md](/docs/PORTALS.md). |
| `./global-shortcuts` | `fireGlobalShortcuts`: grab the chords applications hold through the GlobalShortcuts portal and report each press and release. `<PortalDialogs />` calls it. |
| `./pointer-lock`, `./pointer-confinement`, `./pointer-constraint` | Which window may lock or confine the pointer: the one with the keyboard, whose client asked. `PointerConstraint` names what a client can ask. `followPointerLock(windows, document)` holds a lock for it; `confinementAsk` and `confinementBoxes` say when and where to call `pointer.confine`. See [WRITING-A-SHELL.md](/docs/WRITING-A-SHELL.md#windows). |
| `./logger` | `logger(subsystem)`: a shell's logs by part, each line starting `[subsystem]`. Errors show by default; `domicile set-log-level debug shell` shows the rest. See [LOGGING.md](/docs/LOGGING.md#a-shells-logs). |
| `./options` | `defineOptions` and `option`: the options a shell declares as its `options` export, which the Settings app edits. `watchShellOptions` reads the config's values of them, live. See [WRITING-A-SHELL.md](/docs/WRITING-A-SHELL.md#options). |
| `./per-desktop` | `perDesktop(make)`: `make` run once per desktop, for watches and stores every bar, panel and the lock screen share without a provider passing them down. |
| `./followed-icon-theme` | `sharedIconTheme(domicile)`: the config's icon theme, followed once per desktop and shared by everything that draws icons by name. `followIconTheme` follows it for one host. |
| `./icon-theme` | `readIconTheme(domicile)`: the config's `theme.icon_theme`, read from the compositor's Settings portal, or `None` for `hicolor` only. `watchIconTheme` reads it and follows `SettingChanged`. Pass it to `domicile.apps.icons`, or to `@domicile-desktop/system-apps/app-icons`. |
| `./portal-appearance` | `readPortalAppearance(domicile)`: the config's accent color, contrast and reduced motion as an `Appearance`, read from the compositor's Settings portal. `watchPortalAppearance` reads it and follows `SettingChanged`. For an app module, which hears no desktop events; a shell has `domicile.appearance`. |
| `./theme-overrides` | `currentThemeOverrides(domicile)`: the config's `shell_options.theme`, a shell's token overrides, read from the compositor's Settings portal. `watchThemeOverrides` reads it and follows `SettingChanged`. For an app module; a shell has it as its `option.theme`. |
| `./extension`, `./tray`, `./notification`, `./theme`, `./display-transform` | Data types and Zod schemas for what the desktop holds. |

Internal, not needed by shells: `./cursor-shape`, `./policy-schema`,
`./system-message`.

The compositor's JSON socket protocol lives in
[`@domicile-desktop/test-harness-e2e`](../../../tools/testing/harnesses/e2e/README.md); a page never
speaks it.

## Design

- **One typed object, a namespace per subject.** If the desktop has it, it is
  a member of `domicile`. SDK functions are for policy and composition
  (`bindKeys`, `watchShellOptions`), not for reaching the desktop.
- **State is attributes with a bare change event**, over events that carry
  the value. The attribute is the one source of truth, and a late listener
  misses nothing (`navigator.onLine` with `online` works the same).
- **The engine holds moments** (`focusrequest`, `shortcut`) until the first
  listener of their type. Only the engine knows whether a listener exists.
- **Asks return promises.** A newer `files.search` rejects the older.
- **The desktop is handed to `Shell`**, not found on a global. There is no
  `navigator.domicile` or `window.domicile`; the shell's copy is the only one.
- **The engine reports the desktop's size and density**, and `<app>` routes
  its own input ([docs/ELEMENTS.md](docs/ELEMENTS.md)). Chords are resolved by
  the engine ([KEYBINDINGS.md](/docs/architecture/KEYBINDINGS.md)).
- **The SDK is the desktop's types, the layer that builds it, and pure
  helpers.** The host types under it are generated from the IDL, below.

## Working on this package

For contributors to this repository. Shell authors don't need it.

- Ships built JavaScript and `.d.ts` from `dist/`. Run `bun run build` before
  anything outside the workspace imports it.
- Develop a shell against the real desktop with
  `tools/dev-shell/bin/dev-shell.sh <shell>`.

### The desktop layer

The engine hands a shell the `Domicile` that `src/desktop/desktop.ts`'s
`desktop(host)` builds, and an app the `AppDomicile` of `appDesktop(host)`.
It does not build them itself: `codegen/generate-engine-layer.ts` bundles
`src/desktop/layer.ts` into the engine as `domicile_layer.js`, which the
engine evaluates on each shell and app page.

```sh
bun run generate    # after changing anything under src/desktop/
```

- A change to the layer is an engine change: it needs an engine release
  ([RELEASES.md](/platform/core/engine/docs/RELEASES.md)).
- `platform/core/engine/tests/test-engine-layer-is-the-sdks.sh` fails when the file is stale.
- The engine's guards export `HostShell` instead of `Shell` to be handed the
  host itself; see [GUARDS.md](/platform/core/engine/docs/GUARDS.md).

### Generated types

`src/domicile-host.ts` is generated from the engine's WebIDL in
`platform/core/engine/src/third_party/blink/renderer/modules/domicile/`,
with the IDL's comments as its docs. Do not edit it.

```sh
bun run generate    # after changing the IDL or domicile-config
```

- `codegen/` holds the generator: a parser for the IDL subset the engine uses,
  and the TypeScript it emits. It throws on syntax outside that subset.
- `EVENT_TYPES` in `codegen/generate-domicile-host.ts` names the event type
  each `on<name>` handler dispatches, which WebIDL cannot express.
- `platform/core/engine/tests/test-host-types-match-the-idl.sh` fails when the file is stale.

`config.schema.json` is the JSON Schema `schemars` derives from
`domicile-config`'s Rust types. Generated from it, with the Rust doc comments
as their docs:

- `src/config.ts`: the config's types.
- `src/config-schema.ts`: a Zod schema that reads a config as the compositor
  does, defaults filled in. Read a config with it, never a copy of the schema.

`bun run generate` writes all three and needs `cargo`.

- `codegen/json-schema.ts` parses the schema subset `schemars` emits. It
  throws on a keyword outside it.
- `tests/test-config-types-match-the-schema.sh` fails when any file is stale.

### Dependencies

- `zod` only. Its schemas parse the keywords and rows a newer engine may send
  unknown values for, such as `./cursor-shape`.
- `@cprussin/option-result` gives `./system`'s calls their `Result`.

### Test

```sh
bun run turbo test --filter @domicile-desktop/sdk
```

- React's dev build logs an unknown-tag warning for `<app>` in a shell's tests
  only.
