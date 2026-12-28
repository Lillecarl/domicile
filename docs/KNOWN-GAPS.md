# Known gaps

What Domicile doesn't do yet, or does with a catch. Each links to the doc with
the detail, when there is one. Remove a gap when it's fixed.

## Windows and clients

- **No built-in Xwayland.** X11-only apps run through xwayland-satellite,
  which you start yourself: [X11 apps](/docs/use/COMPATIBILITY.md#x11-apps).
  Electron, SDL and Qt apps are started in Wayland mode (`client_command` in
  `spawning.rs`).
- **A display in SDR tells clients it is sRGB with gamma 2.2,** whatever its
  panel's gamut, because that is how the engine draws it.
  [COLOR.md](/docs/architecture/COLOR.md).
- **Nested or headless, a confinement does not hold the pointer.** The
  client is told it is confined, but only the console's cursor is held in the
  window (`DomicileHost.confinePointer`); a host compositor or the headless
  desk moves its own. Unaccelerated relative motion there is the accelerated
  motion, since only libinput on a console reports both.
- **On a console, a keyboard's Num Lock light stays dark** while Num Lock is
  on. It starts off.
- **Without a systemd user manager, a Flatpak app's window is not read:**
  `domicile accessibility`, agents and filling in a login match it by the
  systemd scope Flatpak starts it in. [CLI.md](/docs/CLI.md).
- **A chrome repaint damages the whole output.**
- **Windows under a fullscreen window keep drawing,** so manganese can animate
  the fullscreen window back to its box.
- **Extensions' media-key commands do nothing,** nor does an action's key when
  the action opens the extension's side panel.
- **An extension installed from the Chrome Web Store starts off in every
  profile, and nothing asks where to turn it on.** Only a folder loaded in
  Settings asks. Turn it on from the tray's menu, or with **Choose profiles**
  on Settings' Extensions page, which marks it "Not on in any profile".
  [EXTENSIONS.md](/docs/architecture/EXTENSIONS.md).
- **An input method's candidate list does not show over pages or the
  shell:** they compose from it, but only native windows show its list.
  [TEXT-INPUT.md](/docs/architecture/TEXT-INPUT.md#plan).
- **A `wl_shm` window in 10-bit or half-float stays blank after the engine
  falls back to software:** the engine shows only 8-bit frames from memory.
  [A-DESKTOP-ON-A-TTY.md](/docs/architecture/A-DESKTOP-ON-A-TTY.md#software-output).
- **A cast of a window that stays still is blank while the engine composites
  in software,** and a subsurface is missing until it commits again.
  [WINDOW-COMPOSITING.md](/docs/architecture/WINDOW-COMPOSITING.md#subsurfaces).
- **Unknown: whether viz hit testing must agree with Domicile's.**
  [ENGINE-FORK.md](/docs/architecture/ENGINE-FORK.md#open-questions).

## Displays

- **Overlay promotion and damage are unmeasured** on a lit screen, including
  that viz declines promotion under `backdrop-filter`. Revisit if real hardware shows a
  performance problem. [ENGINE-FORK.md](/docs/architecture/ENGINE-FORK.md#plan).
- **The desk rasters what no monitor shows.**
  [DISPLAY-TILINGS.md](/docs/architecture/DISPLAY-TILINGS.md#cost).

## Browser windows

- **The shortcuts inhibitor (patch `0038`) is tested only on sway,** and
  only with a virtual keyboard. mutter may show an unseen permission dialog.
  [ENGINE-FORK-MEASUREMENTS.md](/docs/architecture/ENGINE-FORK-MEASUREMENTS.md#host-shortcut-inhibitor).
- **Some permission requests are refused,** such as storage access, an
  extension's `chrome.tabCapture`, and keyboard and pointer lock prompts.
- **No `chrome://` pages,** so no Print Preview: printing goes straight to
  the desktop's print dialog.
- **Some extension calls are refused.**
  [EXTENSIONS.md](/docs/architecture/EXTENSIONS.md).
- **Settings' Site permissions and Site data cover one browser profile,** the
  shell's own. Another profile's site permissions change in its browser
  windows' address bar. [SETTINGS.md](/docs/SETTINGS.md#how-it-works).
- **Tab groups are not shown.** Extensions can group tabs, but the shell is
  not told, so no window shows its group.
  [EXTENSIONS.md](/docs/architecture/EXTENSIONS.md#tab-groups).
- **A browser window attached while hidden is visible for a moment,** so the
  page sees `visibilitychange` twice (`WebViewGuest::AttachWindowTo`).
- **No payments.** Chrome draws the payment sheet itself, so it is turned off
  until the shell has its own.
  [ENGINE-BROWSER-BEHAVIOR.md](/docs/architecture/ENGINE-BROWSER-BEHAVIOR.md#chromes-dialogs-sheets-and-floating-windows).
- **A page's app link can't open a `Terminal=true` app,** such as a
  terminal mail client for `mailto:`: the engine has no `DOMICILE_TERMINAL`,
  so its `domicile open` skips them (`let_the_engine_open_links`).
- **Hiding your device's details covers pages, not workers,** nor WebGL,
  fonts or the screen's size.
  [AD-BLOCKING.md](/docs/architecture/AD-BLOCKING.md#device-details).
- **Resize cost is unmeasured.**
  [ENGINE-FORK.md](/docs/architecture/ENGINE-FORK.md#embed-deadlines).
- **An agent's first click by ref misses in a hidden browser window it
  neither opened nor holds,** such as the user's on a workspace nobody is
  looking at: manganese lays the window out only once the agent's keyboard
  follows that click.
  [AGENT-SEATS.md](/docs/architecture/AGENT-SEATS.md).

## Drag and drop

- **A native window's drag doesn't reach a page:** the compositor's
  `wl_data_device` drags stay among native windows.
- **A native window's drag by touch stays in its window.**
- **A native window's drag passes through what covers another native window:**
  the compositor doesn't hear where web pages and the shell's panels are, so a
  drop on one goes to the native window behind it.
  [A-DESKTOP-ON-A-TTY.md](/docs/architecture/A-DESKTOP-ON-A-TTY.md#drag-and-drop).
- **A page's drag shows a copy over every native window,** including one that
  takes nothing it carries.
  [A-DESKTOP-ON-A-TTY.md](/docs/architecture/A-DESKTOP-ON-A-TTY.md#drag-and-drop).

## Clipboard

- **A nested desktop's browser uses the host's clipboard.**
- **What an X11 app copied does not outlive it:** xwayland-satellite keeps
  offering the copy after the app closes, and hands over nothing, so it pastes
  empty.

## Session and portals

- **Native apps list a cast's sound as a microphone,** "Screen cast sound",
  while something is shared. Browser windows and Electron apps on the engine
  don't. PipeWire's PulseAudio server only records from nodes it lists.
  [PORTALS.md](/docs/PORTALS.md).
- **The session portal setup is only checked at evaluation.** Nothing here
  runs a user manager, an unclean exit leaves stale environment variables,
  and a nested desktop doesn't register.
- **The SDK's `capture.screenRecord()` always asks.** It cannot name what to
  record, as the `screen_record` system call's `scripted` and
  `domicile screen-record --display` can.
  [PORTALS.md](/docs/PORTALS.md#screen-recording).

## Shell reload

- **Hot-swapping the shell reloads the page,** so a shell loses state kept in
  its page.

## Engine CI

- **Engine CI is one machine.** `crux` runs one cold build at a time, and a
  build from scratch takes 4h 16m.
  [BUILD-MACHINE.md](/platform/core/engine/docs/BUILD-MACHINE.md#build-cost).
- **A guard's engine once crashed in fontconfig.** A use-after-free in the
  browser process's font service (`FontDataServiceImpl::MatchFamilyName` →
  `FcConfigSubstituteWithPat` → `FcStrHashIgnoreCase`), seen once in
  `guard-webview-tabs`. Not the shared font cache. Rerun it; an ASan engine
  build would find what freed the string.

## Security gate

- **A gate pass can merge for a while after main moves.** Each push to main
  marks every open pull request pending, but until that
  pending lands, the pass judged against the old main stands: seconds after
  a push that starts its run, up to the next 10-minute schedule to get a runner after one that
  doesn't (an event GitHub dropped). A head that passed against an older
  main can come back the same way, until its pull request's run posts or
  the next sweep holds it: a closed pull request reopened, an open one
  pushed back to that head, or a new one opened at it. The last two have a run
  only if someone is landing them. A merge queue would
  close both, and a repository owned by a user has none. The gate fails any
  pull request whose commits, title or body skip CI, since those start no run.
  One nobody is landing, opened at a head that passed for another, keeps that
  pass even if its own title skips CI. The schedule rechecks a main it lands on.
  [tools/security-gate/README.md](/tools/security-gate/README.md#how-it-runs).
- **Many open pull requests can hold every one of them pending.** A
  recheck judges each one labeled to land or sign with `GITHUB_TOKEN`, and
  dispatches a run for each pass, and pull requests' own runs share that token's rate
  limit. Enough pull requests spend it, so judging fails and every pull
  request stays pending until they stop. It fails closed: nothing stale
  passes. The sweep also reads at most the 1000 gate runs GitHub lists:
  past that, it judges again one with a run already coming, which spends a
  try.
- **Another pull request with the same head can fail or hold one.** A status
  belongs to a commit, not a pull request, so anyone can open a pull request
  from a fork at another's head and have its runs post over that head's
  verdict: a failure, or a run that ends with none and leaves it pending.
  It fails closed: nothing passes that the gate didn't pass.
