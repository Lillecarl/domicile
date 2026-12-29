# @domicile-desktop/manganese

Domicile's reference shell: a tiling desktop with [sway](https://swaywm.org)'s
layout and keys, under a transparent top bar.

- The chrome is a React app built from
  [`@domicile-desktop/sdk-component-library`](../../../platform/sdk/component-library/README.md) and
  styled with Panda CSS from the library's preset.
- Each Wayland client is an `<app>` element. Each browser window is a
  `<webview>` under an address bar. Both tile, float and close with the same
  keys.
- One page spans every monitor. The bar is drawn once per screen; the windows
  are drawn once for the whole desktop. See
  [ONE-PAGE-FOR-THE-DESK.md](../../../docs/architecture/ONE-PAGE-FOR-THE-DESK.md).

## Packages

`@domicile-desktop/manganese` composes these into a desktop. Use them to build
your own.

| Package | Holds |
|---|---|
| [`manganese-bar`](../bar/README.md) | The top bar and the context its items read |
| `manganese-bar-module-*` | One bar item each: `launcher-button`, `tray`, `workspace-switcher`, `clock`, `mode`, `keymap`, `theme-switch`, `idle-inhibitor`, `brightness`, `volume`, `bluetooth`, `network`, `battery`, `notifications`, `sharing`, `agents`, `cast`, `downloads`, and `gmail` and `google-messages`, which no default bar has. The hardware items also export their quick settings parts as `quick-settings` |
| [`manganese-quick-settings`](../quick-settings/README.md) | The bar item that holds network, Bluetooth, sound, brightness and battery |
| `manganese-inbox-*` | An inbox each for the notification drawer: `gmail`, `google-messages` |
| [`manganese-portal-dialogs`](../portal-dialogs/all/README.md) | The dialogs apps ask for, such as file pickers |
| [`manganese-window-management`](../window-management/README.md) | Tiling, floating, workspaces, keybindings and commands, window frames, title bars and tabs |
| [`manganese-browser`](../browser/README.md) | A browser window's address bar, menus, find bar, zoom and site permissions |
| [`manganese-launcher`](../launcher/README.md) | The launcher |
| [`manganese-notifications`](../notifications/README.md) | Toasts and the drawer |
| [`manganese-clipboard`](../clipboard/README.md) | Clipboard history |
| [`manganese-dictation`](../dictation/README.md) | Speech typed into the focused window |
| [`manganese-logins`](../logins/README.md) | Apps' logins, from the password manager |
| [`manganese-lock`](../lock/README.md) | The lock screen |
| [`manganese-wallpaper`](../wallpaper/README.md) | The wallpaper |
| [`manganese-address`](../address/README.md) | Typed text as a web address or a search |
| [`manganese-page-requests`](../page-requests/README.md) | A page's permission, device and dialog prompts |

## Configure

A config module exports `Shell = runManganese(options)` (see
[WRITING-A-SHELL.md](/docs/WRITING-A-SHELL.md)). Every option is optional:

- **`applications`**: `omit`, desktop file IDs the launcher hides, and
  `bookmarks`, pages it opens by name. See
  [LAUNCHER.md](/docs/LAUNCHER.md).
- **`bar`**: the bar's `left`, `center` and `right` columns. Defaults to
  `DEFAULT_BAR`. See [TOP-BAR.md](docs/TOP-BAR.md).
- **`floating`**: rules for client windows that open floating, such as
  `[{ app: "pinentry" }, { app: "^Slack$", title: "^Huddle" }]`. See
  [WINDOW-MANAGEMENT.md](../window-management/docs/WINDOW-MANAGEMENT.md#opening-floating).
- **`inboxes`**: inboxes listed in the notification drawer and the launcher,
  each opening its own app window, such as
  `[gmailInbox({ … }), messagesInbox()]`. See
  [TOP-BAR.md](docs/TOP-BAR.md#inboxes).
- **`keybindings`**: the key table. Defaults to `DEFAULT_KEYBINDINGS` from
  `@domicile-desktop/manganese-window-management/keyboard/commands`, sway's
  keys on Meta. See [KEYS.md](../window-management/docs/KEYS.md).
- **`tab`**, **`tabRail`**: the controls on tabs and tab rails. See
  [WINDOW-MANAGEMENT.md](../window-management/docs/WINDOW-MANAGEMENT.md#tab-controls).
- **`wallpapers`**: each theme's pictures, `dark` and `light`. See
  [WALLPAPER.md](../wallpaper/docs/WALLPAPER.md).
- **`theme`**: overrides of the design tokens, such as
  `{ colors: { background: "#000000" } }`. See
  [Theming](/docs/guidelines/STYLING.md#theming).

Its options, set under `shell_options` in the config or in the Settings app
([WRITING-A-SHELL.md](/docs/WRITING-A-SHELL.md#options)), declared
in `src/options.ts`:

- **`clock.format`**: `24h` (the default) or `12h`.
- **`clock.seconds`**: whether the clock shows seconds. Default `true`.
- **`effects.windows`**: shader effects, such as the blur of a workspace
  switch. Default `true`.
- **`wallpaper.rotate`**: change the wallpaper every minute. Default `true`.
- **`windows.tabPictures`**: a picture of a hidden tab in its card. Default
  `true`.
- **`font`**: the face the desktop's text is drawn in, by the name it is
  installed under, such as `DejaVu Sans`. Default `Inter`, which manganese
  ships, so the desktop looks the same on every computer.
- **`keymap.hideDefault`**: whether the keymap item hides while the first
  keymap is active. Default `false`.
- **`brightness.automatic`**: follow the room's light with the backlight, on a
  machine with an ambient light sensor. Default `true`.
- **`nightLight.schedule`**: `sunset to sunrise` (the default), `custom` or
  `off`. Sunset is the time zone's principal city's.
- **`nightLight.from`**, **`nightLight.to`**: a custom schedule's hours, by the
  half hour. Default `22:00` to `07:00`.
- **`nightLight.warmth`**: 0 to 100. Default `50`, about 3000K.
- **`speech`**: the speech-to-text program dictation runs, as an argv, such
  as `["my-speech", "--model", "small"]`. Default empty, which runs
  `domicile-transcribe`. See [SPEECH.md](/docs/SPEECH.md#another-program).
- **`theme`**: token overrides, over `runManganese`'s `theme`, token by token
  and condition by condition. Default none.

It also exports `DEFAULT_BAR`, `options`, and `Shell`, which is `runManganese()` and is
what `"shell": "@domicile-desktop/manganese"` loads. Bar items and the
commands bindings use (`focus`, `workspace`, `mode`, …) come from their own
packages.

## More

- [The top bar](docs/TOP-BAR.md): its items and the default layout.
- [Custom bar items](docs/CUSTOM-BAR-ITEMS.md): styling your own bar items.
- [Host readouts](docs/HOST-READOUTS.md): how the backlight and audio are
  read.
- [Tokens](docs/TOKENS.md): every token `theme` can override. Generated by
  `bun tests/tokens-doc.ts`.
- [Source layout](docs/SOURCE.md).

## Build and run

- `bun run turbo build:vite --filter @domicile-desktop/manganese` builds the
  chrome to `.vite/renderer/main_window/`.
- `nix run 'github:cprussin/domicile/release#manganese'` runs it.
  `tools/dev-shell/bin/dev-shell.sh manganese` does the same from a checkout.
- `bun run --filter @domicile-desktop/manganese start:dev` runs it on the
  pinned engine and a compositor built from the checkout, and rebuilds on
  edit. To load the rebuilt shell, run
  `domicile load-shell .vite/renderer/main_window/shell.js` in a terminal on
  that desktop.
- `styled-system/` is Panda's generated output. `bun run prepare` makes it,
  and turbo runs that before build, type check and tests. It is not checked
  in.

## Test

```sh
bun run turbo test --filter @domicile-desktop/manganese
bun run turbo run test:nix --filter @domicile-desktop/manganese   # VM tests, needs nix and KVM
```

`tests/vm/` runs manganese on two monitors in a NixOS VM. See
[the e2e harness](../../../tools/testing/harnesses/e2e/README.md#nix-and-vm-tests).

Runs the type check, the unit tests and the Vite build. Components render
against happy-dom via [`@domicile-desktop/test-support`](../../../tools/testing/support/README.md).
