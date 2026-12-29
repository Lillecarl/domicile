# Domicile architecture

Domicile is a Wayland compositor that uses a web engine as its renderer.

- All chrome (panels, launchers, decorations, overlays) is web content.
- Each app window is a Wayland client surface drawn inside the engine as an
  element. CSS applies to it like any other element: rounding, opacity, blur,
  transforms, z-index.

## Elements

The engine already draws external GPU textures as elements (`<video>`,
`<canvas>`, WebGL, out-of-process `<iframe>`). Domicile adds two:

- `<app app-id="…">`: a Wayland client's window. Its layout box sets the
  client's `xdg_toplevel.configure` size.
- `<webview src="…">`: a nested browsing context.

A shell that uses these elements does not run in stock Chrome.

## Key decisions

### Forked engine; `<app>` is a `cc::SurfaceLayer`

- The compositor submits a client's dmabuf to a viz surface.
- `<app>` embeds that surface with a `cc::SurfaceLayer`, an ordinary layer in
  the page's property trees.
- The page's compositor applies z-index, transform, clip, opacity, filter and
  blend to the window the same way it does for any layer. Domicile does not
  reimplement CSS.

A fork over a stock engine because a stock engine does not expose its layer
tree. Windows could then only be interleaved by splitting the chrome into
bands, which needs a `data-band` attribute on every painting element. See
[STACKING-PARITY.md](STACKING-PARITY.md).

Cost: rebases and a four-hour build. The series is mostly new files under
`platform/core/engine/src`, which do not conflict on rebase. Edits to
Chromium's own files are mostly build lists (`BUILD.gn`, `.gni`, `.json5`).
See [ENGINE-FORK.md](ENGINE-FORK.md).

### Rust and Smithay for the Wayland host

- Smithay provides the Wayland protocol handling.
- Scene, input routing, portal geometry and config are pure logic. They
  unit-test without a GPU, engine or display.

### One page for the whole desktop

- The desktop is a list of displays (from config or from DRM), one `wl_output`
  each.
- A shell is one page covering the desktop's bounding box. Each display is a
  region of it, addressed with `<Screen name="left">`.
- Nested, the page is a window. On a tty, the engine shows it on every monitor
  at that monitor's density and refresh rate.
- The compositor's `Host` sends the same desktop state to every chrome.

See [ONE-PAGE-FOR-THE-DESK.md](ONE-PAGE-FOR-THE-DESK.md).

### Nix flake for the dev environment

- `nix develop`: Rust and Node toolchain.
- `nix develop .#full`: adds Wayland, Mesa and the GL stack.

## Data flow

```
  wayland client ──dmabuf──▶ domicile-compositor ──CompositorFrame──▶ viz ──┐
                             (Smithay server,                               │
                              viz producer)                                 │ aggregates
                                                                            ▼
  the shell's page: <app> ──SurfaceLayer(SurfaceId)──▶ cc layer tree ──▶ viz ┴─▶ display
```

- **Pixels:** the page and the compositor share only a `viz::SurfaceId`. The
  page never sees window pixels. The compositor never sees page layout.
- **Input:** the engine delivers pointer and keyboard events to the page. The
  page reports what is under the pointer and which window has focus. The
  compositor routes events to the client's seat.
- **Control:** the page calls the compositor through the `domicile` handed to
  its `Shell`. The engine makes it when it runs the shell on the shell's
  origin, and forwards calls to the compositor's control socket. See
  [the SDK's README](/platform/sdk/core/README.md#design).
- **Serving:** the engine serves the shell over `domicile://`, so no port is
  bound. See [DOMICILE-SCHEME.md](DOMICILE-SCHEME.md).

## Startup

The `domicile` binary starts the engine, then the compositor:

1. The engine serves the shell and creates the broker socket.
2. The compositor connects to that socket as a producer.

`domicile` builds neither; it finds both next to its own path. A shell given
as source is built by `domicile-builder`. See
[THE-DOMICILE-BINARY.md](THE-DOMICILE-BINARY.md) and
[SHELL-PACKAGING.md](/docs/SHELL-PACKAGING.md#distributing).

## Crate layout

Pure logic, in cargo's default members. `cargo test` runs them without a GPU,
engine or Smithay:

- `domicile-config`: config schema, parsing, hot reload, shell resolution.
- `domicile-scene`: portal registry, hit-testing, input routing, z-order.
- `domicile-protocol`: page-compositor messages and version negotiation.
- `domicile-host`: decides where input goes and what the chrome is told. No
  Wayland.
- `domicile-control`: the control socket a running desktop answers: its
  requests and responses, the records they carry (history, site settings,
  extensions, media devices, browser profiles) and the client that asks
  them. `domicile`, `domicile-app-host` and the other desk programs ask
  through it; `domicile-launch` answers.
- `domicile-app-host`: the host Domicile's apps spawn. It answers Settings
  and History from the running desktop, the files Settings edits and the
  portal's folder chooser; `wire/app-host.schema.json` is the protocol the
  apps' client is generated from.
- `domicile-log`: how a desk's processes say a line: as written on a
  terminal, with the priority journald reads on the journal or as native
  journal entries, at the levels `domicile set-log-level` sets.
- `domicile-drop-privileges`: lets a native program drop the network and
  starting programs. See [RUNTIME-SANDBOX.md](RUNTIME-SANDBOX.md#native-programs).
- `domicile-launch`: the `domicile` binary. Decides which page to serve, which
  Ozone platform to use, where the components are and how to start them. The
  `[[bin]]` only does I/O; all decisions live in tested modules.
- `domicile-mcp`: `domicile mcp`, the Model Context Protocol server an agent
  drives the desk through: over stdio, over HTTP with OAuth sign-in, and on
  the web through the relay, with its ACME certificates. See
  [AGENTS.md](../AGENTS.md).
- `domicile-atspi`: a native window read as its AT-SPI accessibility tree,
  and its elements acted on, for `domicile accessibility` and agents' app
  tools.
- `domicile-portal`: what the `xdg-desktop-portal` backend's interfaces
  share: the dialogs waiting on the shell, their `Request` and `Session`
  objects, and the grants a restore token brings back.
- `domicile-portal-<name>`: one interface each, for those that reach the
  compositor, if at all, through a trait of their own (as the Notification
  portal's `History`): `access`, `account`, `app-chooser`, `background`,
  `dynamic-launcher`, `email`, `file-chooser`, `inhibit`, `lockdown`,
  `notification`, `print`, `screencast` and `screenshot` (through
  `domicile-casting`; `screencast` also records the screen for the shell),
  `settings`, `usb` and `wallpaper`. The
  compositor's `portals/` serves them on its bus name. `print` also holds
  the printing beneath its dialog: CUPS over IPP, the dialog's options in
  GTK's and IPP's names, and Save to PDF.
- `domicile-browser-history`: finds other Chromium-based browsers' profiles and
  reads their history from a private copy, for the History app's import. See
  [HISTORY.md](../HISTORY.md#importing).
- `domicile-xdg`: the freedesktop.org specifications the desk reads:
  desktop entries and application names, `mimeapps.list` and the shared
  MIME info, icon themes, autostart entries and the XDG directories.
- `domicile-agents`: the agents the desk lets in, such as one connected
  through `domicile mcp`, and the dialog that asks the user first. See
  [AGENTS.md](../AGENTS.md).
- `domicile-casting`: the handle that starts and stops screen casts and
  takes screenshots. It only queues requests to the compositor's Wayland
  thread, so a portal that casts needs nothing else of the compositor.
- `domicile-eis`: the EIS server, the emulated input the RemoteDesktop and
  InputCapture portals hand out. It runs on the compositor's Wayland loop
  and turns input into `SeatInput`, which takes the engine's input path, so
  the lock refuses it.
- `domicile-miracast`: the Miracast service, which D-Bus starts for the
  shell's `Cast` bar item. Its RTSP session and format negotiation are pure
  and tested; NetworkManager, Avahi, the portal and GStreamer are reached at
  run time. See [CASTING-TO-TVS.md](../CASTING-TO-TVS.md).
- `domicile-scanner`: the service the Scanner app spawns to find scanners,
  set their options and scan pages, through SANE.
- `domicile-transcribe`, `domicile-speech-models`: speech to text on this
  computer, for dictation. The first hears the microphone and has no network;
  the second downloads the model. See [SPEECH.md](../SPEECH.md).
- `domicile-relay`: a server, not part of a desk, that passes web agents'
  connections to desks without decrypting them. See
  [AGENTS.md](../AGENTS.md#the-relay).
- `test-chrome`, `test-client`: a chrome and a Wayland client
  for integration tests.

Outside the default members (needs Smithay and native Wayland; build in
`nix develop .#full`):

- `domicile-compositor`: the Wayland server and the bridge to the engine.
  - `outbound.rs` queues messages to the chrome. The Wayland thread never
    writes to or waits on a chrome socket; a slow chrome would otherwise stall
    input and frame callbacks for every client.
  - `portals/` is the `xdg-desktop-portal` backend on the session bus. It
    serves the `domicile-portal-<name>` crates and the interfaces that still
    need the compositor's casting, input or notifications:
    `Settings`, so GTK, Qt, Electron and Firefox apps follow the desktop's
    theme; `Notification`, `Inhibit`, `Email` and `Lockdown`; dialogs such as
    `Access` and `AppChooser`, which the shell draws; `ScreenCast`, which casts the
    windows, monitors or region the shell's picker chose; and `Print`, which sends jobs to CUPS
    over IPP through `domicile_portal_print::cups`. See [PORTALS.md](../PORTALS.md).
  - `casting/` produces PipeWire video streams of windows for screen
    sharing. A PipeWire thread owns the streams; the Wayland thread fills
    the buffers it is lent, so neither waits on the other.

Web side:

- `platform/sdk/core`: the shell API (elements, the types of the desktop a
  shell is handed, measurement, input).
- `platform/sdk/react`: React for a shell or app: mounting, the desktop as
  context, hooks over its state, shared watches.
- `platform/system/battery`: the battery from UPower, on the SDK's system
  calls.
- `platform/sdk/component-library`: shared components and the Panda preset.
- `shells/manganese/portal-dialogs/all`: `PortalDialogs`, which draws each portal request
  with its dialog from a `shells/manganese/portal-dialogs/<interface>` package, one per
  portal, on the shared pieces in `shells/manganese/portal-dialogs/core`.
- `platform/system/installed-apps`: installed applications and bookmarks for a
  launcher, read through the desktop's `files`, `processes` and `dbus`.
- `platform/system/audio`: the mixer's sound server, through `pactl` and
  `parec` on the SDK's system calls.
- `tools/builder`: builds a shell from a user's TS/JS entry.
- `platform/sdk/vite`: the Vite config that builds a shell or app as the
  module Domicile loads.
- `platform/sdk/playwright`: drives a running desktop from a Playwright script,
  through the `domicile` command.
- `shells/manganese/shell`: the reference desktop, composed from the
  `shells/manganese/*` libraries: the bar and one package per bar item,
  window management, the browser UI, the launcher, notifications, clipboard,
  lock screen and wallpaper.
- `shells/simple`: a desktop with only windows.
- `shells/showcase/*`: three desktops with looks of their own, and the kit they
  share.
- `shells/splash`: the page shown while `domicile` builds a shell on
  first start.
- `examples/shells/effects`: an example shell that builds the
  reference shader effects in [MOTION.md](MOTION.md#reference-effects).
- `platform/system/network`, `platform/system/bluetooth`: NetworkManager, iwd
  or wpa_supplicant, and BlueZ, on the SDK's D-Bus calls.
- `examples/shells/minimal`: the smallest shell; the worked example in
  [WRITING-A-SHELL.md](../WRITING-A-SHELL.md).
- `tools/testing/harnesses/e2e`, `tools/testing/support`: fixtures for the e2e scripts
  and DOM tests.

Engine:

- `platform/core/engine`: the fork. Holds the Chromium pin, the patch
  series, the guards and spikes that measure it, and the pin of the published
  build the flake fetches. Nothing builds from the checkout; its `README.md`
  says how to get a prebuilt engine.

## Testing

- Tests focus on the pure-logic core: config parsing (including keeping the
  last good config on a bad edit), hit-testing under transforms, routing
  between chrome and apps, protocol round-trips and version negotiation.
- Hardware-facing code stays thin. The e2e scripts and the engine job on
  `crux` cover it. `crux` is the only machine that builds the fork and runs
  the pixel guards.
- See [TESTING.md](../guidelines/TESTING.md).
