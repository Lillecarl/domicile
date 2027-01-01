# @domicile-desktop/benchmarks

Measures Domicile's memory and CPU against other Wayland desktops, each in an
identical NixOS VM.

```sh
nix build .#benchmarks.drivers.sway -o driver
nix run .#benchmarks.run -- sway ./driver results 5
bun tools/benchmarks/src/main.ts results 5 '["console","domicile","sway"]'
```

`benchmarks.yml` runs every desktop on GitHub's runners when started by hand,
or with `host: crux` one at a time on crux's GPU (see below), holding all five
of crux's runners so no other CI shares the machine.

## Desktops

`console` (no desktop, the VM's own cost), `domicile` (manganese), `sway`,
`hyprland`, `gnome` and `plasma`, each as its NixOS module sets it up. First-run
screens (GNOME's tour, Plasma's welcome, Hyprland's welcome app and its
warning bar, by giving it its own example config) are left out. Hyprland's
example config's gaps and 2-pixel window borders stay: its pages are that
much smaller, as other desktops' are by their title bars. GNOME and Plasma never
dim, blank or lock the idle screen, as the others don't. Otherwise each
desktop runs on its defaults, except where "What differs, and why" below
says the run changes a setting so that every desktop has the same features
on: fair here means the same work and roughly the same features, not each
desktop's defaults. Every desktop has a bar or panel with a clock to the
minute: sway's default bar prints the time each second, so the run gives
sway its default config with the bar's clock to the minute; Hyprland has
no bar of its own, so the run starts waybar (which its example config
suggests) with its workspaces, a tray and a clock to the minute, and
sway and Hyprland get mako, a notification server, as the others have one; Domicile's
clock, which shows seconds by default, shows none. Every wallpaper stays
still: Domicile's changes every minute by default, to a photo it
downloads each time. No desktop runs an updater: Plasma's fwupd, which
NixOS turns on with it (and with it Discover's notifier), is off. No
desktop indexes the home directory: GNOME's LocalSearch and Plasma's Baloo
are off and Domicile's file index covers nothing (`files.omit`), as sway and Hyprland
have none. No desktop looks for TVs to cast to: Domicile's Miracast
(Avahi, its port and its service) is off, and Google Cast is off in every
browser by policy, since Domicile's bar would otherwise look for TVs from
login. Domicile's config changes these of its defaults: `electron.apps`,
`files.omit`, the theme, the clock's seconds, wallpaper rotation, the night
light, the browser's ad and tracker, cookie-banner and scriptlet lists, and five of the
default profile's protections (see "Browser protections" below).
Slack and VSCodium run on its engine
(`electron.apps`), which a Domicile user turns on with that one config
line: by default they would run on their own Electron, as elsewhere. Its
browser's protections and lists are off (see "Browser protections" below),
so its pages load what stock Chromium's load. Its theme is light, as every other desktop's is by default:
Domicile's default is dark, and pages follow it (`prefers-color-scheme`),
so they would load other CSS and images than on the other desktops. The
run records each app page's scheme, and a dark one, on any desktop, makes
the results not ones to publish; so does a page asked for less motion
(`prefers-reduced-motion`, which Domicile's engine takes from its
compositor and Chromium elsewhere from GTK), or one whose preference
wasn't recorded. Its night light is off, as GNOME's and
Plasma's are by default: on its default schedule it would tint the screen
on some runs and not others, by the hour each falls in.

## Light updates on real hardware

What a desktop's graphics card and processor spend on a character changing ten
times a second in a terminal, against the same terminal still. VMs can't
measure power, so this runs on the computer itself, on any desktop:

```sh
# In a terminal on each monitor to test, each with its own number:
bun tools/benchmarks/src/light-updates/terminal.ts /tmp/light-updates 1
# In another, once they are in place:
sudo bun tools/benchmarks/src/light-updates/measure.ts /tmp/light-updates --desktop "Domicile 1.4.0" --terminals 2
```

- It measures every terminal still, each alone changing, then all, then the same
  backwards, `--rounds` times. With two terminals that takes about 11 minutes.
- **Render engine** is every process's share of the card's render engine, from
  the kernel's per-client usage. Intel's and AMD's drivers have it; NVIDIA's own
  doesn't.
- **Package power** is the processor package's, not the whole computer's.
  **Over static** compares it with the still terminals of the same pass, so a
  computer that warms up doesn't count as the terminal's cost.
- **Frames a second** counts what every output was told it had shown.
- Power and frames need root, as does the usage of a process that keeps its
  own private. Without root they say "not measured".
- It stops if a terminal is resized, or the charger or power profile changes.
- To compare desktops, use the same terminal, sizes, scale and monitors on each,
  a clock to the minute and a still wallpaper. Ranges that overlap show no
  difference.
- It doesn't measure how much of the screen is drawn again: no counter says so
  on every desktop.

## Workloads

- **rest**: the desktop alone.
- **web**: a browser on the same three pages as chat-and-web, with no app
  beside it. The browser fills the screen here and is one column of two
  in chat-and-web, which also runs the key test first: don't subtract
  the two to get Slack's cost.
- **chat-and-web**: Slack signed in, and a browser on three pages.
- **chat-web-and-editor**: the same, plus VSCodium on a project.
- **overview** (only on `domicile-overview`, a GPU driver for crux:
  `desktops: ["domicile-overview"]`): six local pages on workspaces 1–3, then a
  `domicile trace` while the overview opens and closes four times, its first
  opening included. Writes `overview.pftrace`, `shell.cpuprofile` (the
  shell's JS over the first two opens), a screenshot of the overview
  and `<run>.overview.json` with each action's time. Measures nothing: the
  workflow's summary job fails on runs of it alone, and beside other
  desktops it adds a reason not to publish.

Slack's server can open a dialog of its own in the client (on the 12-17
night, a "Your trial has ended" upsell whose gradient redrew about 60
times a second, from the night's third run on, on every desktop). Within
the sign-in's time budget, and again after the settle (before the key
test), the run clicks each shown dialog's own close button from the
page's script, the same way on every desktop, and records each by its
label. One that won't close, or that opens later, fails the run (one
that opens later, with a screenshot of it). The summary refuses a night where:
- Slack's closed dialogs differ between runs or desktops;
- one app's page task time differs between a desktop's runs by more than
  5 s of the window (at most 0.1 s on nights 70–76): the page or its host
  did more in some runs.

On Domicile, the pages are browser windows of its engine, and Slack and
VSCodium run on the engine through `electron-host`. Elsewhere, Chromium,
Slack's Electron and VSCodium's Electron run on their own.

Every app is on screen at once, side by side. Elsewhere the browser is one
window with the pages as its tabs, beside Slack and the editor. sway tiles
them in equal columns as they open; GNOME and Plasma would open them at the
apps' own sizes, overlapping (a covered window isn't drawn), and Hyprland's
dwindle layout gives the first half the screen, so the run lays them out in
equal columns over the work area (Hyprland's below its bar and inset by
its default gaps and borders, as it would tile them; `bench-gnome-arrange`,
`bench-plasma-arrange`, `bench-hyprland-arrange`) once all have started, and
fails unless they are. The browser shows the same page
on every desktop, a still one (Hacker News), and the run fails if it doesn't:
a page that animates, such as Wikipedia's pulsing dot, redraws every frame.
GitHub now and then serves a visitor another version of the commit's tree
page (another title): such a page is loaded again, up to 3 times, after the
launch is timed and before the settle, with the site's readable cookies
cleared first, on every desktop alike, and the run
fails if it never comes in the usual version ("Loaded again for another
version" lists each). Such a run's browser launch, timed on the other
version, is left out of its figure. The log lists each page's visibility and running animations before the
window. Manganese opens each window as
a tab of the focused group, so the run moves the first page and the editor out
of their groups (`split h`): Slack, the browser's pages (as tabs) and the
editor side by side. The log prints the resulting `get-tree`.

## A run

- A fresh boot per run: 4 cores, 8 GiB, a card at 1920x1080. A software run
  gets a 2D `virtio-gpu`, so every desktop renders on the CPU; a GPU run
  gets `virtio-vga-gl` (virgl), drawing on the host's GPU.
- Once the desktop is up, the run waits until the guest uses under half a
  core over 10 seconds (at most 2 minutes; one that never does is listed,
  "Desktops that never went quiet before the settle"), so every desktop's
  settle starts from the same point, whatever its own sign that it is up.
  The desktop settles for 2 minutes, the apps start, then settle 2 more;
  in chat-and-web the smoothness and key tests (about 20 seconds) follow,
  then on every workload 30 seconds for their work to end.
- Every 10 seconds for 5 minutes the VM records memory in use
  (`MemTotal - MemAvailable`), the PSS of every process and of the user's,
  CPU ticks and the load average. Over about the same window (it starts a
  moment before the first sample, as the page-work readers start, and ends
  a moment after the last, after the GPU and network reads) it records each
  thread's CPU, so a run's `threads` names the 25 busiest (program,
  Chromium's process type, thread) as a percentage of one core. Each
  process's exited children (`(exited children)`) and the kernel's interrupts
  (`(kernel)/irq`, `(kernel)/softirq`) count too, so a program run every few
  seconds still shows. The summary tables the 15 threads with the highest
  median over each group's runs. That table is a breakdown, not a measure:
  a thread that ends in the window loses its CPU from it (Chromium's
  thread pool lets idle workers go), and a process that ends in the window
  adds its whole life to its parent's `(exited children)`. The CPU measure
  itself comes from the system's own tick counts (`/proc/stat`), which
  the kernel charges at each timer tick, over the whole window. Ticks
  sample which task is running when the tick lands, so work that starts
  and ends between two ticks can go uncounted, by an amount that depends on
  how a desktop's wakeups fall against the tick: a bias no table here
  removes, though over a 300-second window at the guest's tick rate it is
  small against the gaps the noise rule calls. The harness's own cost is
  read from its cgroup's `cpu.stat`, which counts exactly; taking an
  exact count out of a ticked one adds a little noise, small over 300
  seconds.
- The apps load live pages, so the network adds variance, and Slack's
  workspace is live too: each run signs in a new session, so later runs
  may load a little more history or notices than earlier ones. The bytes eth0
  received and sent over the window, per 300 seconds of the guest's
  clock (the samples' own reads stretch each desktop's window a little,
  by its processes; the window's length is recorded), are a measure of
  their own (`networkMib`), so a desktop whose apps talk more shows it. It holds the
  desktop's own traffic in the window too (manganese's wallpaper photos
  are downloaded at login, before it).
- Which apps' pages have the keyboard, before and after the window
  (`focus`): a focused page blinks a caret and draws focus rings. With
  `BENCH_FOCUS_LOG=1` (a diagnostic the workflow never sets), Domicile also
  logs its windows and input at debug while the apps start, which lowers
  every engine process's log floor inside its timed launches; the run
  records it (`focusLog`), and such results are not ones to publish.
- Memory's peak and its growth from the window's first sample to its last,
  beside its median.
- A screenshot after the window (one before it would leave its tool's
  work at the window's start), taken in the session with the
  desktop's own tool (`domicile screenshot`, `grim`, Spectacle, GNOME Shell's
  D-Bus call), lands in the run's output directory, which the workflow
  uploads with the results. In the chat workloads they show Slack signed
  in to the benchmark's own test workspace, which holds nothing but the
  benchmark's account: that is the proof each desktop showed the same
  client, and they show the workspace's display name and the account's,
  which aren't secret. What is masked in the log and `content` is its
  subdomain (`BENCH_SLACK_WORKSPACE`, wherever it appears, even inside
  another word), every sign-in link and token, any
  email address a page logs, and every address's query and fragment (any
  scheme, escaped in JSON too), as nothing needs
  them there; so is the display name in a Slack window's title
  ("<channel> - <name> - Slack"; in `content` "<name> - Slack" too). Slack
  dialogs are recorded by their `aria-label` or `data-qa` only, never their
  text. Under virgl QEMU's
  `screendump` would read a surface the run's QEMU no longer fills (see
  "On a GPU"). GNOME runs an extension that turns on
  the Shell's unsafe mode, which lets the run take screenshots, start apps
  with an activation token as Shell's own launcher does (mutter doesn't focus
  a window without one), and give the browser the keyboard.

Each run also takes measures once (`measures`, titled in `src/summary.ts`):

- **Launch times**, from the VM's clock as the app's command starts
  (`bench-stamp`, after any step of the desktop's own before it, such as
  GNOME's activation token) to a time the page reads off its own clock, so
  how often the run looks doesn't count on the clock (its looks, a
  DevTools client started at intervals that grow from 0.1 s to 1 s, still
  take some of the VM's CPU while the app starts, more on a longer launch;
  the harness's own CPU over each launch, to the last time read off its
  pages, is tabled, see "The sampler";
  in the browser's launch, Chromium has all three pages almost at once,
  so each look attaches to up to three loading pages, where on Domicile
  it attaches to none until the last one opens, which leans a little
  against the other desktops): Slack, started with no link, to its
  first-run screen's load event, the browser to Hacker News's first paint and to every page's
  load event, the editor to VSCodium's own `code/didStartWorkbench` mark (its
  workbench laid out and restored). Each of those times is read off its
  page, then each page's document is checked at that page's own deadline,
  its time read plus 5 seconds (by the VM's clock, which the pages'
  share; as soon after as the harness gets to it), each page once per
  read, so the other pages don't move it. A page whose
  current document began (its time origin) before its deadline (a
  script's redirect after its load) is read again on that document and
  checked again; one that began later is a navigation the rule doesn't
  catch, and its first time stands. A navigation that began in time but
  hadn't committed by the check, or gave way to a later one before it,
  may go uncaught; a re-read that finds a document that began after the
  deadline fails the run. A page that navigates while its time is first
  read, or between its load and that read, is timed on its new document
  whatever the deadline (one caught mid-read is listed too). Hacker News's first paint is read after that check,
  and the run fails if that page is no longer on the document that held.
  The summary lists every page read again ("Read again"). Each launch
  step ends at the last time read off its pages, so the wait for the
  check is in no launch's steal, harness CPU or (on crux) host load,
  unless a page is read again: then its step runs to that read, the wait
  inside it. Hacker News's first-paint read, after the check, is outside
  the browser's step. The wait delays the next app's start, by the same
  rule on every desktop. Slack's sign-in comes after its step, untimed (see
  "Slack's sign-in"), and the browser starts 30 seconds after the
  signed-in client's load event.
- **Smoothness and input lag** (chat-and-web, before the window): on the
  browser page that shows with the keyboard, a box animates for 10 seconds;
  the rate of its animation frame callbacks and its late ones (1.5 or more
  of the output's refresh periods after the last, per 10 s: a page held to
  every other refresh is late on every frame) come from its
  `requestAnimationFrame` times. Over the same 10 seconds the guest's
  kernel counts every frame flushed to the output (virtio-gpu's
  `RESOURCE_FLUSH`, a tracepoint in a tracing instance of its own): the
  frames put on screen, whatever drew them (`presentedFrameRate`), where
  the callbacks' rate counts frames the page was asked for. QEMU's virtio card has no vblank interrupt
  of its own, so the guest's kernel (6.19 or newer, the same on every
  desktop, recorded with each run and checked by the summary) times its
  vblank events itself at each output's refresh rate, and every compositor
  is paced by the same timer; older kernels sent each flip's event at
  once, so a compositor that waits for flips answered frame callbacks as
  fast as it could draw. A rate past the output's refresh rate (by over 2%)
  would read as smoother while showing no more frames, and would draw
  whatever keeps asking for frames more often, so a night with one, on any
  desktop, isn't published. Then QEMU presses the letters a to t, one each (a letter: Shift
  pressed five times turns on sticky keys on some desktops), and each
  is timed from the kernel's stamp, read with `evtest` on QEMU's virtio
  keyboard, to its own answer, to the end of the
  page's next frame callback after it answered (a task posted from that
  callback, so after the frame's main-thread work: style, layout, paint):
  the median and 95th percentile (of 20 presses, about the second
  slowest). Compositing and scanout after that frame aren't in it. The run fails unless the kernel
  saw all 20 presses and the page at least 15, and records how many it saw
  (`keysAnswered`); a page that missed any makes the results not ones to
  publish, since its lag leaves its worst presses out. A key held long
  enough to repeat answers once, for its press: each desktop repeats on
  its own delay, so repeats are counted (`raw.keyRepeats`), never timed.
  Not
  from the event's own stamp: Chromium on Wayland stamps a key when its
  compositor hands it over, Domicile's engine with the kernel's stamp. It is
  the input half of the path: Domicile's engine reads the keyboard itself,
  while elsewhere the compositor hands each key to the app.
- **Installed size** (rest): `du` of the VM's Nix store, read after the
  window (the scan fills the kernel's caches): the desktop, the
  benchmark's own tools (see Tools below), and the apps. Elsewhere those
  are stock Chromium, Slack and VSCodium. Domicile's store holds Slack and
  VSCodium without the Electron they bundle (`lib.withoutElectron`) and no
  Chromium, since its engine is the browser and runs both apps: a Domicile
  user who installs `pkgs.slack` as it is gets Slack's Electron too.
  GNOME's core apps (Epiphany, Files, Console and the like) and Plasma's
  bundled apps (Konsole, Kate, Okular, Gwenview and the like) are left out,
  as nothing here opens them. What stays leans against those it is on:
  GNOME's shell parts (Settings, its extensions app, Tecla, its user docs);
  Plasma's utilities (System Monitor, Info Center), Dolphin (its panel pins
  it), Spectacle (the run's screenshots) and its wallpapers; Orca on both;
  and sway's default config's tools (foot, wmenu, swaylock, swayidle,
  brightnessctl).
  The run also keeps its 60 biggest store paths (`storeTop`), to show
  what fills it (a file hard-linked into two counts in the first); not a
  table.
- **Biggest programs**: the 12 holding the most memory (PSS), read once
  shortly after the window ends (after its last checks, about 15 to 30
  seconds on), before the end screenshot, each by its median over
  the group's runs, Chromium's processes by type (and a utility process by
  its service), an Electron host's by the script it runs and the app it runs
  it for.
  Each also records the part of its PSS that files don't back (`ownKib`).
- **Why the memory tables can disagree**: a process's PSS counts the files
  it maps, its programs' and libraries' code among them, which
  the kernel can drop and read again, so `MemAvailable` counts them as
  available and the whole-VM tables mostly leave them out. Each
  Chromium-based app on the other desktops maps its own copy of Chromium's code (Chromium, Slack's
  Electron, VSCodium's Electron), where Domicile's apps share one engine,
  so the session PSS table charges the others for code the whole-VM tables
  don't. The whole-VM tables in turn count what no process maps: the
  kernel's own memory, page tables, and shared memory and graphics buffers
  no process has mapped. So every sample also splits the PSS of every
  process and of the user's by what backs it (`pssSplitKib`,
  `sessionPssSplitKib`: anonymous, file, shared memory) and records part of
  `/proc/meminfo` (`meminfoKib`), and the summary tables the session's PSS
  less files beside the session's whole PSS.
- **GPU busy** (on a GPU): QEMU's share of the card each second over the
  window, averaged, from crux's `gpu-usage` service (see below).

`src/main.ts` reports each measure's median over a group's runs and its
range. Given the runs
and the desktops asked for, it calls the results not ones to publish when
any desktop or workload is missing, among the other reasons it lists
(`summary.json`'s `publishable` and `reasons`). A group with
fewer runs than the others says so in each cell. Each run's JSON also
records the VM's CPU model, when it finished, each app's page size
(`viewports`), the outputs' modes and refresh rates (`outputs`) and the
guest's kernel (`kernelRelease`). Power
needs real hardware, not a VM.

## What differs, and why

Every desktop runs the same apps on the same pages in the same VM. What
still differs, and which way it leans:

- **Settings the run changes**, so that every desktop has the same
  features on (see "Desktops" above): sway's bar clock to the minute,
  and mako (its notifications going after 5 seconds, as Plasma's do;
  GNOME's go after 4, Domicile's after 6); Hyprland's waybar and mako, and its example config without
  the line that marks it written; Domicile's light theme, engine-run Slack
  and VSCodium, browser protections and lists, clock without seconds, still
  wallpaper and night light off, and casting to TVs off (Miracast, with
  Avahi and its port, and its service masked, so the bar's cast item lists
  none and hides; it still matches the session bus's name changes, to see
  the service start); Google Cast off in every browser (`EnableMediaRouter`); the
  accessibility bus on every VM (GNOME's, Plasma's and Domicile's modules
  turn it on; without it NixOS sets `NO_AT_BRIDGE` and `GTK_A11Y=none`, so
  apps elsewhere would skip the work they do there); GNOME's and Plasma's
  bundled apps left out (see "Installed size"); GNOME's and Plasma's idle dimming,
  blanking and locking off; no file index on GNOME (LocalSearch), Plasma
  (Baloo) or Domicile (`files.omit`), as sway and Hyprland have none;
  Plasma's KWallet, fwupd, KDE PIM and location service off; GNOME's
  online accounts, ModemManager, Bluetooth, colord, Thunderbolt (bolt),
  location service, media, file and screen sharing (Rygel, dLeyna,
  remote desktop, user share) and Avahi off, which no other desktop has and
  a VM gives nothing to; Domicile's VM gets what NixOS
  gives every other desktop (`services.graphical-desktop`: PipeWire with
  its Pulse and ALSA servers, speech-dispatcher's socket, the graphics
  drivers' directory, xdg-utils); the first-run screens (GNOME's setup and tour,
  Plasma's welcome) are left out; the same default font families
  (NixOS's own: DejaVu, and Noto Color Emoji) on every desktop, where Plasma's module would make
  them Noto and Hack; and the browsers' flags and policies (see "Browser
  protections").
- **Features that still differ**, kept because evening them out would take
  a desktop's own look or design away: sway draws no animations, shadows,
  rounded corners or blur, where Hyprland's example config has all of them
  and GNOME, Plasma and Domicile animate windows opening and closing and
  draw shadows. Turning those off on four desktops to match sway would
  take away how each looks; they lean toward sway, in launch times (the
  opening animations run inside the launch clocks) and in each frame's
  compositing (Hyprland's shadows and rounded corners; its blur draws only
  under translucent surfaces, and under a translucent layer such as
  waybar's only with a layer rule, which the run doesn't add). Chromium
  draws its own frame on every desktop, with a shadow in a translucent
  margin around a window that isn't tiled or maximized: on Hyprland (whose
  windows the run floats), GNOME and Plasma (laid out unmaximized), not on
  sway or Domicile, which tile. Those desktops composite that margin, and
  Hyprland blurs under it: a lean toward sway and Domicile, not measured
  or checked in the screenshots.
  Hyprland, GNOME and Plasma start Xwayland at
  login, and sway once an app connects (in every app workload here), a few
  tens of MiB each, and GNOME and Plasma their X11 helpers with it
  (GNOME's `mutter-x11-frames` and `gsd-xsettings`, about 30 MiB more;
  Plasma's `xembedsniproxy`, `gmenudbusmenuproxy` and `xsettingsd`);
  Domicile has none by design: that leans toward Domicile. GNOME keeps its Evolution Data Server (three processes
  from login, for calendars and contacts), which its clock's calendar reads
  its events from by default, a feature only GNOME has; Plasma's clock
  shows no events by default (its events plugin is opt-in), so KDE PIM was
  a separate suite feeding no default feature, and is off here. EDS is
  kept as GNOME's design and leans against GNOME. GNOME's session also runs gvfs (its virtual file systems
  and volume monitors) and gnome-keyring with its SSH agent, Plasma's
  KUnifiedPush, and GNOME's NetworkManager (which its network settings
  need, run in place of the dhcpcd every other VM runs), as parts of each
  one's session that others lack, and their own
  daemons besides (GNOME's settings-daemon plugins and calendar server;
  Plasma's PowerDevil, KAccess, activity manager, polkit agent and DrKonqi;
  both run udisks2,
  accounts-daemon, power-profiles-daemon and a display manager), kept as
  each one's design: they lean against GNOME and Plasma. A few smaller
  parts differ too, a few MiB each: rtkit (Domicile, Hyprland, GNOME),
  dconf (all but Domicile) and UPower (Domicile, GNOME, Plasma). Clipboard
  history runs only on Domicile and Plasma (Klipper), and Plasma's panel
  has a task manager, which no other bar here has: both lean against them.
  Some installed parts never start here: GNOME's TinySPARQL (its index is
  off), the browser connectors' native messaging manifests (GNOME's, and
  Plasma's browser integration host), which only an extension starts, and
  Orca on GNOME and Plasma, a screen reader no one turns on. Text rendering
  (hinting, antialiasing) comes from each desktop's own settings: GNOME's
  and Plasma's, fontconfig's on the others. GNOME runs IBus, its input-method framework, from login (about
  50 MiB over six processes, ibus-x11 included), which the others have no counterpart of: that
  leans against GNOME. Domicile, GNOME and Plasma keep PipeWire and the
  desktop portal running from login (their sound controls, and their
  sessions), where on sway and Hyprland, whose bars have no sound control,
  both start once the apps connect to them at startup (in every app
  workload here): that leans against those three in `rest`. swaybar, the
  run's waybar, Domicile's bar and Plasma's panel have a tray, so Slack's
  icon is drawn there; GNOME's panel has none by design, a small lean
  toward GNOME. Domicile's bar also has quick settings and follows
  the hardware's state (audio, Bluetooth, backlight, battery, network) from
  the sound server's, D-Bus's and the kernel's change events (the backlight
  is also read again every 2 minutes), where
  swaybar and waybar show only workspaces, the tray and the clock: that
  leans against Domicile beside sway and Hyprland (GNOME's and Plasma's
  panels have quick settings too).
- **Wallpapers**: Domicile's still wallpaper is a photo from Wikimedia
  Commons (one per theme, both downloaded and both kept in memory, a
  lean against Domicile), picked and downloaded at login
  on each run, and Hyprland's
  default is one of three, at random; the others' are fixed. A random
  photo adds variance between Domicile's runs, not a lean.
- **Domicile's engine is already running** when an app starts, so its launch
  times are a window opening in a running engine, against a cold Chromium or
  Electron start elsewhere. That is the design being measured, but the
  launch tables say so. It holds in the window too: there Domicile's
  engine has run since the desktop's settle (5 minutes or more), while
  the others' Chromium, Slack and VSCodium have run since their launch
  (about 2.5 minutes), so startup work a browser puts off a few minutes
  lands in the others' window and in Domicile's settle. Against Domicile: one command in the VM
  (`bench-domicile-open-pages`) opens each page with its own
  `domicile open`, waits (polling every 50 ms) for the first one's window
  to have the keyboard and splits it beside Slack (if open; alone, the
  split does nothing) before opening the
  rest, and it opens Hacker News last; Chromium is given all three pages
  in one command. On Domicile the editor's launch clock starts before
  `domicile exec` hands it to the compositor. For Domicile: elsewhere
  `codium` is VSCodium's own launcher (nixpkgs' wrapper, then
  `ELECTRON_RUN_AS_NODE=1` Electron running `cli.js`, which starts the
  main process detached), and that whole extra Electron start is in the
  editor's clock; Domicile follows the wrapper to the app's resources and
  starts its main in the Electron host, so no `cli.js` runs. A user
  starting VSCodium from a launcher pays the same on each desktop, as
  the desktop entry runs `codium`.
- **Browser protections are off on Domicile** (its `browser` config in
  `desktops.nix`): no ad, tracker or cookie-banner lists fetched or applied,
  no device-detail farbling, no third-party cookie blocking, no Global
  Privacy Control and no link cleaning, so its pages load what stock
  Chromium's load. Popup blocking and WebRTC's hidden local IPs stay, as
  Chromium has both (Domicile's popup blocking also blocks tab-unders,
  which Chromium's doesn't; no page here opens one): ad blocking stays `standard`, with no lists to block
  by, since popup blocking is off wherever ad blocking is `off`. Neither
  browser updates components (both get `--disable-component-update`; the
  engine would otherwise update 7 about a minute in). What the engine's
  patch 0291 turns off, network time from Google, preconnecting to the
  search engine and the AI Mode check, stock Chromium gets turned off with
  `--disable-features`. Safe Browsing is off in both by policy: nixpkgs'
  Chromium has Google API keys and would fetch its lists, which the
  engine's build has no keys for. Any other background request stock
  Chromium makes only with those keys still happens on the other
  desktops and not on Domicile; it lands in their `networkMib` and CPU,
  and which hosts each app contacted isn't recorded. What stays different: Chromium, and
  Slack's own Electron, download a spellcheck dictionary once, which the
  engine builds in: a download the other desktops' apps pay and
  Domicile's don't.
- **The on-device model service** never starts on any desktop's browser:
  Domicile's engine and the other desktops' Chromium both get
  `--optimization-guide-performance-class=8`. Without it, Chromium starts
  the service about 3 minutes in, inside the measured window. Slack and
  VSCodium's Electron have no such service.
- **Chromium's own settings**: Domicile's engine turns off the password
  manager, autofill and translate offers in every profile; stock Chromium
  gets the same by policy (`/etc/chromium/policies/managed`), so neither
  parses forms or detects a page's language where the other doesn't.
  Domicile's engine reads the same policy. Before the window the run
  checks that the browser's main process (stock Chromium's; Domicile's
  engine, at rest too) holds an inotify watch on that directory, as
  Chromium's policy loader does on the one it reads, and the summary
  refuses a run where it doesn't. Slack and VSCodium read no policy. The
  engine's patch 0048 also turns off passkeys' autofill offers (WebAuthn
  conditional UI), and its profile turns off HTTPS-First, neither of which
  the policy matches; no page here offers a passkey, and every page loads
  over HTTPS. The
  engine builds in Chromium's field-trial testing config, which nixpkgs'
  Chromium leaves out; the run starts it with `--disable-field-trial-config`,
  so it runs none of those experiments either.
- **Flags**: each app runs with what its own package gives it. Domicile's
  engine also turns on `DrawQuadSplitLimit` (it cuts the shell's background
  out from under windows) and `LibinputHandleTouchpad` and
  `LibinputHandleMouse` (it reads input devices itself; they change only
  how input arrives), and turns off `V8Flag_scavenger_direct_old_allocation`
  (`platform/core/launch/src/spawn.rs`), which only the field-trial testing
  config turns on, so it is off in stock Chromium too, and `PdfSaveToDrive`,
  a button in the PDF viewer. Elsewhere
  the run adds `--password-store=basic`, a profile directory of its own and
  a DevTools port to Chromium, Slack and VSCodium, `--no-first-run` and
  `--no-default-browser-check` to Chromium, `--disable-workspace-trust`
  to VSCodium on every desktop (Domicile's too), and `-s` to Slack (as nixpkgs'
  `slack.desktop` gives it, which is what Domicile's `domicile open
  --electron slack.desktop` runs, so Slack gets it everywhere), and nixpkgs' wrappers add
  their Wayland flags, among them the Wayland input method
  (`--enable-wayland-ime`, and text-input v3 for VSCodium), and GNOME's
  module turns IBus on (see "Features that still differ" for its own
  cost); no text field has the keyboard in the window, so the apps' input
  method flags should cost little, and that is the other desktops' to pay. On Domicile, the engine has its own flags
  (`platform/core/launch/src/spawn.rs`), with a DevTools port added, and
  Slack and VSCodium run in it with none of their own. That includes the
  switches an app adds to its own Chromium from its main process
  (`app.commandLine.appendSwitch`), which Domicile's host keeps (an app
  can read them back) but doesn't apply, without logging it. VSCodium
  1.143 adds, elsewhere only: `--enable-features` for
  `EarlyEstablishGpuChannel` and `EstablishGpuChannelAsync` (a faster
  start, leaning against Domicile's editor launch),
  `NetAdapterMaxBufSizeFeature`, `DocumentPolicyIncludeJSCallStacksInCrashReports`
  and `GlobalShortcutsPortal`; `--disable-features` for
  `CalculateNativeWinOcclusion` and `HideCursorWhileTyping` (Windows
  only); `--disable-blink-features` for `FontMatchingCTMigration` (macOS
  only) and `StandardizedBrowserZoom` (the workbench's zoom, at its
  default here); `--max-active-webgl-contexts=32`,
  `--xdg-portal-required-version=4` and `--lang=en`. Slack's own aren't
  checked here (its package isn't in the cloud's store). Each run records,
  before its window, the whole command line of what holds each DevTools
  port (Chromium's, Slack's and VSCodium's main process; Domicile's engine)
  and of Domicile's Electron hosts (`commandLines` in its JSON), and fails
  if one lacks a flag the run gives it, so a flag a wrapper dropped can't
  pass unseen.
- **The apps' runtime**: on Domicile, Slack's and VSCodium's main process,
  extension host and other Node processes run on the Node built into
  Domicile's engine (Electron's, on the engine's V8), not on the Node and V8
  of the Electron each app bundles. The run checks the editor did the same work on
  every desktop: the summary flags, in bold, any desktop whose VSCodium
  activated different extensions, or whose extension failed to activate.
  Every warning or error Domicile's Electron host logs (an app reaching for
  something it lacks, or the engine refusing a call), and the engine's word
  that an Electron preload didn't compile, is recorded, and any one makes
  the summary say the results aren't to publish. What that can't see: the
  host's `crashReporter.start()` starts no crash handler, where stock
  Electron starts `chrome_crashpad_handler` (counted on the others, under
  Biggest programs), and an error any of the host's stand-ins throws, or an
  app's own native module raises there, that the app catches and moves
  past leaves no line. The summary lists the editor's processes on each
  desktop (its extension host and any helper an extension started), and
  calls the results not ones to publish if the extensions' helpers
  (language servers and the like, by script, each one counted: VSCodium
  runs two tsservers) differ between desktops. Slack's processes aren't
  compared this way: its host's warnings and the after-window checks
  cover it.
  Two failures the host logs only at debug, so the run doesn't see them:
  a `BaseWindow`'s or an `ImageView`'s blank page not loading, which
  happens when the app closes the window before it loads. Reads of APIs
  Electron itself lacks on Linux are logged at debug too: stock Electron
  answers those `undefined` as well. The editor's
  Node services (its extension host, file watcher, pty host and the like:
  Electron's utility processes elsewhere, the host's forked ones on
  Domicile) are counted, and a count that differs between desktops makes
  the results not ones to publish. Some Electron calls the host answers by
  running a command (`domicile
  idle-time`, `domicile list-displays`) where Electron answers in its own
  process, which costs Domicile a little CPU.
- **Engine builds**, leaning toward Domicile: its engine is its official
  build, optimized with PGO as Chrome ships (the summary refuses any
  Domicile run whose `engineBuild`, as the pin files name it in
  desktops.nix, isn't `official`, unrecorded too), while
  nixpkgs builds Chromium without PGO (`chrome_pgo_phase = 0`). That is what
  each desktop's users run, but a Chromium page's CPU on the other desktops
  pays for it. Slack and VSCodium bundle Electron's own release builds
  (whether those use PGO isn't checked here). Each run records the
  package of every Chromium-based program, the compositor and the
  desktop's parts (from each process's executable and command line), and
  the engine build; Domicile's copies of Slack and
  VSCodium without Electron keep their packages' names, so that column
  names them as it does the stock ones.
- **Browser identity**: Domicile's engine tells sites it is Google Chrome
  (patch 0157, for bot checks that turn away Chromium), so a site could in
  principle answer it differently than stock Chromium.
- **What isn't recorded**: each browser's Skia backend (Ganesh or
  Graphite) beyond the features above (ANGLE's backend shows in the WebGL
  renderer string, which is recorded), and its Energy Saver state
  (Domicile's engine ties it to the power profile; GNOME's and Plasma's
  VMs run power-profiles-daemon, the others none; no VM has a battery, so
  it should be off on all).
- **Fonts**: every desktop has the same default families (see above), but
  each desktop's NixOS module brings its own fonts on top of NixOS's
  (only GNOME's and Plasma's bring any), so a page that names a font only one
  VM has (GitHub's stack names Noto Sans, which only Plasma's has) or
  needs a character its own fonts lack draws another font there. A page or
  app that asks for `system-ui` (VSCodium's workbench does) gets each
  desktop's own UI font (GNOME's Adwaita Sans, Plasma's Noto Sans, DejaVu
  Sans on sway and Hyprland, fontconfig's sans-serif on Domicile), kept as part of
  each desktop's look. The pages are the same; what another font costs
  isn't measured.
- **App environment**: on the other desktops every app starts with the
  compositor's own starting environment (KWin's itself, not its
  wrapper's), whole, which lacks what some compositors add for their
  children once they run (Hyprland's `XDG_CURRENT_DESKTOP`,
  `HYPRLAND_INSTANCE_SIGNATURE` and the like),
  with nothing of the test driver's (`in-session`), plus the session's
  Wayland socket and bus, `XDG_SESSION_TYPE=wayland` and
  `NIXOS_OZONE_WL`. Before its window, each run fails unless every
  process under each app's main process that names a platform names
  Wayland, and at least one does (not Xwayland, which every other desktop here
  has); processes started later aren't checked. On Domicile, the editor is
  started through the compositor (`domicile exec`), as its launcher starts
  an app, so it gets the environment Domicile gives its clients (without
  the engine's libraries, with its desktop name); Slack's host is started
  by the compositor too, and the browser's pages open in the running
  engine.
- **Versions**, which way unmeasured: Domicile's engine is its own Chromium
  fork, on a newer Chromium than nixpkgs' (on 2026-12-26, 162.0.8242.0, a
  trunk build, against 159; see `platform/core/engine/CHROMIUM_VERSION`), and
  Slack and VSCodium run on it, while elsewhere they run on the Electron
  they bundle. nixpkgs builds Chromium with the Hangouts services
  extension, a component extension the engine's build leaves out; no page
  here uses it. The summary's Browsers column gives each app's Chromium, as
  its DevTools names it (Slack's and VSCodium's Electron as well), and its
  Programs column the packages of the Chromium-based programs, the
  compositor and the desktop's parts each run ran.
- **Engine features the launcher turns on**: Domicile's engine starts with
  `EnablePerfettoSystemTracing`, for `domicile trace`. With no tracing
  service in the VM it has nothing to connect to, so it records nothing.
- **Screenshots**: the tool that takes the run's screenshots could leave a
  process up into the window (Spectacle can), which would count as the
  desktop's. Each shot runs in a systemd scope of its own, which the run
  stops once the shot is taken, logging what was left. A helper the tool
  starts through D-Bus runs outside that scope and isn't stopped.
- **Scheduling**: the benchmark's user gets the same limits on every VM,
  nice -10 and realtime priority 8, which Domicile's NixOS module grants its
  `domicile` group: Domicile's engine and compositor raise the threads that
  draw and present frames to nice -8 (its DRM thread and audio threads to
  SCHED_RR), and stock Chromium and Electron ask for the same nice raises,
  which the limits now grant them too. The desktops' own grants stay: KWin
  holds `cap_sys_nice`, Hyprland asks rtkit for SCHED_RR, GNOME turns rtkit
  on. rtkit runs only where a desktop's NixOS module turns it on (Domicile,
  Hyprland, GNOME), not on sway's or Plasma's VMs.
- **Layout**: sway and manganese tile the apps into equal columns; GNOME,
  Plasma and Hyprland have the run lay them out in equal columns (Hyprland's
  default dwindle layout would give the first half the screen, so the run
  floats each window into its column). On those three the run reads every
  window's place back and fails on one that overlaps another or leaves the
  screen, or on columns whose widths or heights differ by more than 8
  pixels. Places are read once, as laid out: an app that moved or resized
  itself later would show in the page sizes, read before the window, and
  the screenshots, not in this check. sway and Domicile tile them themselves, and their places aren't
  read back (Domicile's `list-windows` gives no positions); the page sizes
  below, the visibility check and the screenshots cover them. On every desktop it fails if any app's page is hidden. Pages still
  differ a little in size, by each desktop's title bars, tab bars and gaps:
  the summary tables each page's size and pixel ratio, and calls the
  results not ones to publish if any page's area is more than 15% from
  Domicile's, if the pixel ratios differ, or if different apps had the
  keyboard on different desktops, or if the desktops drove different output
  modes. The summary also lists every page's area against Domicile's,
  signed, and says in bold when Domicile's are smaller than all the
  others'. No desktop launches every app at its size in the window: each
  launch is timed to its end before the next app starts, so on sway an app
  opens into the space free then (Slack the whole width, until the browser
  halves it); GNOME's and Plasma's open at their own sizes, overlapping,
  Hyprland's in its dwindle layout, and all three are laid out after they
  open; on Domicile each window opens as a tab of the focused group (GitHub
  over Slack, the editor over the browser) before the run splits it out.
  So launch times are taken at other sizes than the window's.
- **GNOME's overview** opens at login; the run closes it, as a user's first
  click would, and waits until it's gone. GNOME's top bar shows an icon for
  the unsafe mode the run needs.
- **Drawing on the card**: on a GPU run, every app's page must draw WebGL on
  the GPU, not in software (SwiftShader, llvmpipe), or the run fails; each
  app's browser's GPU compositing, rasterization, WebGL and canvas must be
  on the card. For the desktop itself, at rest too, the VM traces from boot
  which processes make a 3D context on the host card (virtio-gpu's
  `CTX_CREATE`), and the run records whether the compositor (on Domicile,
  the engine's GPU process, which composites the desktop) made one. A
  compositor drawing with plain buffers in software (wlroots' pixman,
  Mesa's kms_swrast) makes none, so that fallback is caught. It is evidence,
  not proof: a process that loads Mesa's virgl driver for its buffers but
  draws in software would still make one. For Domicile the engine's own
  GPU features (compositing, rasterization, WebGL, canvas) are read too, in
  every workload, rest included, and must be on the card; for the other
  compositors it isn't checked further. A compositor drawing partly on the
  CPU would look better in the GPU tables (less of the card's time and
  memory, less of virgl's work in QEMU) and worse in the guest's CPU; the
  3D-context check above is what keeps a compositor that falls back to
  software from passing. Anything found off
  the card makes the results not ones to publish; the summary tables what
  each drew with.
- **The VM's own settings**: NixOS's test VM forwards the journal to a slow
  serial console, which would charge the desktops that log their session to
  the journal (GNOME, Plasma) more than those that log to a file; it's off.
  Every app's command starts in a scope of the user's own systemd, not in
  the test driver's root service. Elsewhere that scope holds the app. On
  Domicile the pages and the apps' windows run in the engine, in the
  session's scope, and the run's scope holds only a short-lived
  `domicile open` or `domicile exec`, and in the browser's launch
  `bench-domicile-open-pages`, which polls `domicile list-windows` every
  50 ms inside Domicile's clock (not in the harness's tabled CPU; it leans
  against Domicile). Elsewhere the run's own scope is made before the
  launch clock starts; on Domicile the Electron hosts' scopes are made
  after it, inside Slack's and the editor's clocks (against Domicile). Both Electron hosts (the engine's Node) are started
  by the desktop, each in a scope of its own (`app-domicile-*.scope`, under
  `app.slice`), as every app the desktop starts is: each when `domicile
  exec` hands the compositor `domicile open --electron`. Slack's sign-in
  link then goes to it with `domicile open` of the link, which the
  compositor hands a second, short-lived host in a scope of its own
  (untimed). Leaning toward Domicile: its engine,
  which renders every app's pages, runs in the tty login's session scope,
  outside user@1000.service, so under full CPU load (launches) its
  renderers get that scope's share apart from the apps' scopes, where
  elsewhere each app's renderers share their app's scope. sway's and Hyprland's own processes stay in the
  session's scope, beside the user's manager, so under full CPU load their
  apps get a share apart from them, which a real launch from their session
  wouldn't. Every guest reads time from KVM's paravirtual clock
  (`clocksource=kvm-clock`, which replaces the `acpi_pm` NixOS's test VMs
  are given), which the vDSO can read without a system call when the
  host's TSC is stable (each run records the clock sources the guest
  could use and the kernel's lines on the TSC and kvm-clock,
  `clockDetail`): on a clock QEMU
  emulates, each read is a system call and a trip to QEMU, and CPU would
  count how often each program reads the clock. Each run records its
  clock source (`clocksource`), and results with any other than
  `kvm-clock` or `tsc`, or with two that differ, aren't ones to publish.
  That the vDSO really reads it is checked, not assumed: after the run,
  `strace` counts the clock system calls one `date` makes
  (`clockSyscalls`), and a run where any was made isn't one to publish.
  timesyncd is off, so no clock change falls between the two ends of a
  launch or key timing. Each app's command is started through `runuser`,
  whose root process stays up while the command runs: up to three on the
  other desktops (one an app's command that hands off and exits doesn't
  keep), none on Domicile, where every command hands off and exits. A few
  MiB each in the whole-VM memory, counted against the other desktops.
- **Domicile's NixOS module** starts rtkit and UPower, as a Domicile
  install does (its Avahi is off with casting, as GNOME's is); GNOME and Plasma bring
  their own session services, each as its NixOS module does (see
  "Features that still differ" for the ones the run keeps). Those count
  as each desktop's cost.
- **virgl's host memory**: on a GPU run, what virgl and the NVIDIA driver
  allocate in QEMU's process on the host for a desktop's GL work isn't in
  the memory tables, which count the guest's memory. The card's own memory
  is tabled (GPU memory, read on the host); QEMU's host memory isn't,
  since it also holds every page of guest memory the guest has touched, so
  a desktop that keeps more in GL than another shows only there.
- **Page sizes**: a page's area may be up to 15% from Domicile's either
  way before the results stop being ones to publish; the summary lists
  each one's signed difference, and says in bold when Domicile's pages are
  smaller than every other desktop's.
- **Key lag** times the input half only: Domicile's engine reads the
  keyboard itself, where elsewhere the compositor hands each key to the
  app, and the compositor's work after the frame callback, a hop the
  others pay, isn't in it. Both lean toward Domicile.
- **No native window on Domicile**, leaning toward Domicile: every app here
  runs in the engine, so Domicile's compositor never loads its graphics
  driver (it loads it for the first native Wayland window): over 20 MiB
  less, which a desk with one native app, a terminal say, pays back.
- **One network stack on Domicile**: Slack, the browser and the editor share
  the engine's network service there, its DNS cache, connection pools and
  HTTP/2 connection reuse; elsewhere each app has its own. That can lower
  Domicile's network traffic and launch times a little, and is the design
  being measured.
- **Logging**: Domicile's engine logs errors only
  (`--enable-logging=stderr --log-level=2`), its compositor errors only, and
  its Electron hosts warnings and errors (debug lines left out off the
  journal); stock Chromium, Slack and VSCodium log at their own defaults.
  Since engine s89c22018fcd0, Domicile's engine writes upstream's "tile
  memory limits exceeded" error once per 10 seconds, not every frame.
  Elsewhere each app writes to its own file under /tmp; on Domicile both
  Electron hosts, and the apps' own output, go through the launcher into
  the desktop's log, as the compositor starts them, and nothing goes to
  the journal. That
  leans slightly toward Domicile in CPU and disk writes.
- **Drawing**: before and after the window, every app's shown page must
  run at least 10 animation frame callbacks in a second, on every desktop:
  a page whose compositor stopped sending it frames runs none. At rest,
  with no apps, only Domicile's shell page can be asked; the other
  desktops' compositors have no page, so a desktop that stopped drawing
  at rest shows only in the screenshots. Domicile's Electron host ignores
  an app's `backgroundThrottling: false` (its windows are throttled when
  hidden, as the engine's pages are) without logging it; VSCodium doesn't
  ask for it, whether Slack does isn't checked, and it matters only for a
  hidden window: every app's window is shown in the window. Domicile's
  engine also says when a page's frames stall and its launcher when it
  restarts a part (the engine's patches 0237, 0248, 0255, logged at the
  error level the engine runs at; patch 0314's lines are warnings, which
  it doesn't log; "starting the ... again"), as start-hyprland does when
  it restarts a Hyprland that crashed. Since engine s89c22018fcd0 a page
  must go without a frame for 10 seconds before the engine's stall lines
  come (2 to 3 before), so a shorter stall goes unlogged and no longer
  holds publishing: stall counts before and after that engine don't
  compare. The drawing check above still holds. To notice a part that hangs rather
  than crashes, Domicile's launcher asks the engine and the compositor a
  question every 10 seconds (every 5 while one owes an answer), through
  the window too: a little work no other desktop does at rest (against
  Domicile), whose restart would be logged as above. Hyprland is started by
  start-hyprland, as Hyprland asks: started bare it draws a red warning
  for its first 15 seconds. Other desktops restart their parts too (KWin's
  wrapper restarts KWin, systemd restarts plasmashell), so the run also
  records every core the journal says a program dumped, on every desktop,
  and every crash KDE's KCrash logs. Any of those lines makes the results
  not ones to publish. Each shown page's running
  animations are recorded too, and a count that differs from Domicile's
  for the same app makes them not ones to publish. So is what each shows,
  coarsely: its title (digits aside, so an unread count doesn't count)
  and the editor's open tabs; and each browser page's state as the window
  ends, hidden tabs included: its visibility, whether it was frozen in
  the window (from a listener each page gets as it opens, so a freeze
  before the window, still in force, counts), and its title (so an error page at the same address shows).
  Either differing from Domicile's makes the results not ones
  to publish. How much each app's shown page did over the window (its
  task, script, layout and style time and counts, from DevTools'
  Performance metrics, read by one DevTools session per page held across
  the window on every desktop, from after the thread walk to the last
  sample, scaled to 300 seconds by the span each read) is tabled, not gated, since live pages vary
  from run to run: a page doing less on one desktop shows there.
- **After the window** the run checks, on every desktop alike, that every
  app's page, and every browser page, hidden ones included, is still the
  same document (same DevTools target, same time origin, not discarded:
  none reloaded, no renderer came back), the shown ones still loaded and on
  screen, and on Domicile the shell's too; that the processes holding each
  DevTools port (on Domicile, the engine, at rest too), every GPU process,
  the apps' Node side (Electron's Node services elsewhere, Domicile's
  Electron hosts and their utility processes), each browser's network and
  storage services, the desktop's drawers, its
  other parts (sway's bar and background, Hyprland's waybar, sway's and
  Hyprland's mako, Plasma's shell; GNOME's is its compositor,
  Domicile's the shell page above) and its compositor all have the same
  PIDs as before it; and that each DevTools server lists, as it did before
  the window, exactly the targets the workload opened: each app's page
  once, Domicile's shell once, and at most one Chromium omnibox popup
  (workers and frames left out). Anything else fails the
  run, except that a foreign page after the window, or a wrong count of
  one, is recorded (`targetsAfter`) and makes the results not ones to
  publish, so the run's measures are kept (a reloaded page of the
  workload still fails the run, through its documents' check). Every other process that had run 90 seconds when the
  window began is checked too, alike on every desktop: a service systemd
  restarted on its own (`NRestarts`) makes the results not ones to
  publish; every one that ended is listed ("Lasting processes that ended
  over the window"), and so is one of the user's (but Chromium's `--type=`
  children, which a browser starts again as it needs them) that ended and
  whose command line runs again ("Lasting processes that started again
  over the window": a crash, or a service that quits when idle and is
  started on demand, so listed, not refused). What that leaves: a renderer that holds none of those pages (a
  service worker's, a spare one) and other utility processes (the audio
  service, which may end when idle) come and go on their own, so they
  aren't required to last; a crash of one shows only if it dumps a core
  (Stalls), and Chromium's and Electron's own crash handlers catch theirs
  without one.
- **DevTools**: the run reads pages over DevTools, one server in Domicile's
  engine and one in each of Chromium, Slack and VSCodium elsewhere. On a GPU
  run it starts and drops a WebGL context in each app's page once, and
  reads each browser's `chrome://gpu`, after the window, so neither leaves
  work in it. Each shown page's Performance metrics are read by one
  session held across the window, since they count only while enabled:
  short attaches at its ends would read nothing. Its cost is in every
  desktop's window alike, on the same pages.
- **The run's own tracing and launch shells**: the count of frames put on
  screen filters every virtio-gpu command over the 10-second animation, so
  a desktop that sends more commands pays a little more there, beside the
  context tracer that runs from boot. Each launch runs under a small shell
  in the harness's cgroup that waits to record the launcher's exit status
  (printed when the run fails), for as long as the launcher runs: through
  the window elsewhere, where the launcher is the app, and not on
  Domicile, whose `domicile open` returns at once. A few MiB, counted as
  the harness's, which the memory tables allow for.
- **Apps already open during a launch**: GNOME, Plasma and Domicile cover
  or tab the apps already open while the next one starts, where sway and
  Hyprland shrink them to make room, so those redraw inside the new app's
  launch clock: a lean toward GNOME, Plasma and Domicile in the later
  launches. The summary tables each open app's visibility over each launch
  and its frame callbacks in a second after it ("Apps already open while
  another launched"), not gated. Their frames in the launch aren't
  counted: a counter would add work on visible pages only.
- **Fresh boots**: every run boots a fresh VM, so each run is a first
  login, each time (no desktop indexes the home here: see above).
- **How sure**: only a significant difference is called. A cell is marked
  ≠ against Domicile's in the same workload only when both stand on 5 runs
  or more, their ranges are apart by more than one rounding step (each
  run's figure is rounded, to the finest step either cell shows, so a
  range may be up to a step narrower than the runs'), and their medians
  are further apart than the wider of the two ranges plus that step (more
  than the measure's own run-to-run spread) and by more than 1% of the
  larger median; in tables
  of the whole VM's memory (but its growth, below) and QEMU's host CPU, by more than the wider range plus the two desktops'
  difference in the harness's own cost (below). The guest's CPU table has
  the harness's CPU taken out instead (but for runs that didn't record
  it). Every other cell is marked ≈, no difference called,
  whichever median is lower. With n runs each, two alike desktops' ranges
  miss each other 2 / C(2n, n) of the time: 1 in 10 at 3 runs (so 3 runs
  can never show a difference), 1 in 126 at 5. With dozens of cells a gap
  can still be chance, so the summary counts the cells that differ table
  by table, in how many Domicile came out ahead and in how many behind,
  never summed across tables: the memory tables read overlapping memory,
  so one gap shows in several. Nor are a desktop's cells separate
  evidence: its workloads share its turn of the night. A single night's ≠
  is weak evidence; a pattern across nights is what the claim rule below
  asks for. The cells in that count carry the leans their tables' notes
  list (the engine's PGO, no crash handler, one network stack and the
  rest, under What differs), so a gap Domicile came out ahead in may be
  partly those. The
  launch, key lag, network and install size cells, which lean toward Domicile
  by design (its engine is already running; it reads the keyboard itself; the
  other desktops' browsers fetch what its engine has built in; its apps share
  its engine), are marked as
  any other but counted apart, never in that count. So are, on a GPU run,
  the cells of drawing on the card (frame rate, late frames, GPU busy and memory,
  QEMU's CPU on the host, which also holds QEMU's user-mode networking
  and disk emulation, so it follows each desktop's network and disk
  traffic too), which virgl leans toward Domicile (under On a GPU), and the
  ≈† cells below are counted among the cells compared, never as differing,
  and also tallied on their own. It
  says in bold that results below 5 runs aren't to publish; results to
  publish come from 5 or more, as many as asked for (the summary refuses
  when that count isn't given, or groups stand on different counts), every
  one asked for finished, from one attempt of the workflow and one
  recorded commit (named on the summary's first line with Domicile's
  engine), with every shared program (Slack, VSCodium, Xwayland and the
  like) at one version and every measure taken by every desktop in its
  workload, run from main (each run records the ref; a GPU
  run that doesn't, or one from anything else, isn't publishable). Every crux night dispatched from main is
  published by the workflow itself, whatever it shows and however it
  ended (canceled midway too): its `publish` job makes the release, so
  publishing is never a choice made after seeing the numbers, and a night
  is never re-run to get other numbers. No measured value is in any public log
  before every measurement has ended (the `summary` job, which prints the
  tables, runs only after the `crux` job): on crux a run's log and results go only to its files, not
  to the job's live log, which shows only when each round starts. A run
  that failed (which never counts) adds the end of its log and a
  `failed:` line naming it, and a failed Slack sign-in its error, all
  masked, printed only once every run has ended, so their times give no
  run's length away. Those files are readable on the machine as the night runs only by root (crux's owner among them) and the sandboxed runners' user; the other sandboxed runner, which runs as that user too, is held for the night and can't reach this one's directories.
  And no night can quietly go missing, even force-canceled (which skips
  the release) or with its workflow run deleted: before any measurement,
  every dispatch's `announce` job signs into Sigstore's append-only public
  log a record of what it was asked for (`night-<run number>-<attempt>.json`:
  run, attempt, commit, host's desktops and runs) and a subject anyone can
  make from the run number alone, `run-<n>.txt`, holding the line
  `cprussin/domicile benchmarks run <n>`. To check that no night is
  missing, for each run number up to the latest, hash that line
  (`printf 'cprussin/domicile benchmarks run %d\n' <n> | sha256sum`) and
  look its attestation up (`gh api
  repos/cprussin/domicile/attestations/sha256:<digest>`, or Rekor by
  digest). A crux night also signs `crux-night-<n>.txt`, holding the line
  `cprussin/domicile benchmarks crux night <n>`, so whether run n was a
  crux night is found the same way, from the run number alone (hash
  `printf 'cprussin/domicile benchmarks crux night %d\n' <n>`). Read each
  attestation's certificate: its source ref must be `refs/heads/main` and
  its signer workflow `.github/workflows/benchmarks.yml` for it to be a
  night that counts, and every crux night from main has a release. GitHub keeps only the
  newest dispatch waiting behind a running night and cancels any older
  one; its record is signed all the same (only the measuring jobs wait
  their turn), and its release says it was canceled before it measured. If the `publish` job itself
  failed (it retries), its job log says so; each release's notes say
  whether its files were signed. A night can still be canceled once its
  owner has seen numbers on crux, and a canceled night is never
  publishable: the summary is given how the measuring job ended
  (`jobResult`) and refuses anything but success, even a night canceled
  or timed out after its last result was uploaded. So what a claim may cite is fixed. A claim is one cell's
  difference: a measure, a workload and a desktop against Domicile. It
  starts at the first crux night from main it cites and holds only while
  every crux night from main since then shows it (≠, the same way), and
  only while every one of those nights ran the same benchmark (the same
  `tools/benchmarks` tree, workflow, `flake.nix` and `flake.lock`, so the same versions
  of every desktop, and the editor's project,
  `shells/manganese/window-management`): any change to the benchmark ends
  every claim, as a change to what was measured; the
  claim reports every one of those nights, whatever they showed and
  however they ended (the releases and the `crux-night-<n>.txt` entries
  list them all). A night that isn't publishable, for any reason (another
  job on crux, a session's burst, a cancel), counts as one where it didn't
  hold. Once a night doesn't show it, the claim is withdrawn; it may be
  made again only as a new claim, from a later night on. Citing a night
  for one claim moves no other claim's start. So once a claim starts, it
  can't leave out a night that didn't show it. What this rule doesn't
  stop: nights are dispatched by hand, so a claim's start (and when to
  stop dispatching) is the claimant's choice, and a claim may stand on a
  single night; and crux's owner can spoil a night (it then counts
  against every claim). Previews off the record exist too: runs by hand,
  nights on GitHub's runners and dispatches from a branch, none of them a
  crux night from main. None can be cited, and a claim's start must not
  be chosen from their numbers or any other unreleased ones. crux's own
  configuration isn't part of the benchmark: a claim's nights may span
  changes to it, which are checked within a night but not across nights. Results are kept as artifacts for 90 days.
  Each night's artifacts (every run's JSON, screenshots, text screen
  dumps, traces and page dumps, and `summary.json`) go on a GitHub
  pre-release named `benchmarks-<run number>-1`, one per night (crux
  refuses a re-run, so a later attempt measured nothing: it only makes
  the release if the first attempt's publish failed), as a zip of
  `results/` that keeps its layout (verify the extracted files), so they
  outlive the artifacts; its notes say how the night ended and whether
  its summary called it publishable. That those files are the ones the workflow made is
  provable: the workflow's `attest` job signs each of them with GitHub's
  build provenance (in Sigstore's public log), tying each file's digest
  to the workflow run and commit. Check one with
  `gh attestation verify <file> --repo cprussin/domicile --signer-workflow
  cprussin/domicile/.github/workflows/benchmarks.yml --source-ref
  refs/heads/main --deny-self-hosted-runners`, and that the certificate's
  run URL matches the JSON's `workflowRun` and `attempt`: only a dispatch
  on main passes, not one from a branch with an edited workflow. That
  proves each file genuine; that a released night is whole shows two
  more ways: the attestation's statement lists every file it signed
  (`gh attestation verify <file> ... --format json`), so a file left out
  of the release shows; and the summary can be made again from the
  released files: check out the commit `summary.json` names (`commit`,
  also in each run's JSON and the attestation), run `bun install
  --frozen-lockfile`, copy the extracted results to a fresh directory
  without `summary.json`, and run `bun tools/benchmarks/src/main.ts <that
  directory> <runs> '<desktops>' <job result>` with the runs and desktops
  from the signed `summary.json`'s `asked` and its `jobResult`, under the Bun version its `bun` field
  names (that field is the one that would differ otherwise); the
  `summary.json` it writes there
  (the code is deterministic) matches the signed one, so a run left out
  shows. A night is at most 5 runs per desktop, about 245 minutes a round
  for six desktops: about 20.5 of the 23 hours the job may take (its GitHub
  tokens last 24). Builds and waits share the other 3, and the longest
  waits don't fit in them: up to 3 hours for the other runners to free, 30
  minutes for the heartbeat, 1 hour for crux's timed jobs to end, and 5
  minutes before each of a round's 21 boots for ZFS's frees (each took 10
  to 20 seconds on night 77). A night that runs out of time loses its
  last runs, still uploads the rest, and isn't published. The
  signature proves what the workflow uploaded, not what crux (the
  author's own machine) measured. The raw readings behind the timed
  figures are in each run's JSON (`raw`) to derive them again: each
  launch's start and end stamps (the browser's load end by page, so which
  page ended its clock shows), every frame callback's time, each key's
  kernel stamp and the page's answers, the network's bytes and seconds,
  the card's busy sum and sample count, and each page's frames in a
  second before and after the window (a page under 45 makes the results
  not ones to publish: a throttle, such as Energy Saver's 30, would hold
  it there). Each run's whole log is kept, masked, beside its results
  (`log.txt`) and signed with them: the layout Domicile printed, the GL
  renderer and the GPU flags, each page's visibility and animations, and
  what the screenshot tool left running. `summary.json` also names the desktops and run count asked for,
  and a night that left a desktop out, or a re-run attempt, isn't one to
  publish.
- **Hidden tabs**: elsewhere Hacker News's two neighbors are hidden tabs of
  one Chromium window, which Chromium may throttle, freeze or deprioritize;
  on Domicile they are hidden pages of its own windows, under the engine's
  own rules. Domicile shows Wikipedia and GitHub briefly before they become
  tabs, and its patch 0252 keeps a hidden page's tiles, so it holds their
  raster where Chromium's never-shown tabs hold none: that leans against
  Domicile's memory.
- **The sampler** reads every process's memory every 10 seconds, inside the
  window: a desktop with more processes pays a little more CPU for it
  (about 0.1% of a core more on Domicile at rest). Each sample reads the
  harness's own cgroup's CPU with the VM's ticks, and the CPU table takes
  it out run by run, so almost none of it is charged to a desktop: what
  the walk slows in the processes it reads stays in theirs.
  The page-work readers, one small Python process per app holding a
  DevTools session, stay up through the window in the app workloads, on
  every desktop, and count in its memory and QEMU's host CPU, and are
  taken out of the guest's CPU (the page work their DevTools calls cause
  stays in, the same on every desktop). So do
  the root `runuser` parents of the apps' commands (up to three on the
  other desktops, none on Domicile). The run measures all of it: the test
  driver's own cgroup's CPU over the window and its processes' memory,
  tabled as the harness's own cost with the programs in that cgroup as the
  window ended (the summary refuses any but the driver's shells, `base64`,
  `timeout`, `cat`, the readers' `python3` and `runuser`, as all of the
  cgroup's CPU is taken out of the desktop's), and its CPU over each timed step
  (each launch, the smoothness and key tests), tabled beside it. A whole-VM memory difference
  (and QEMU's host CPU) is only called past the wider range plus the two
  desktops' difference in it. Memory growth over the window gets no such
  allowance: the harness's memory is there from start to end, so it
  cancels out of a growth. The load average isn't compared at all. No difference is called
  where the desktop that came out ahead had a page more than 2% smaller
  than the other's in that workload (less for it to draw; each app's
  median area over the runs) and the gap is no bigger than that explains:
  its median, scaled by the two desktops' area ratio, would no longer be
  ahead. The ratio is the browser page's alone for frame rate and late
  frames, which are read on it, and all the apps' pages summed for the
  measures of the whole desktop (GPU busy and memory, QEMU's CPU). The cell is
  marked ≈†. A gap bigger than the page explains is still called, as is
  one where the desktop with the smaller page came out behind, and only measures of drawing, which grow with the area drawn (QEMU's host CPU, held to it as virgl's translation of what is drawn runs there, though it holds the guest's own CPU too, which makes the rule stricter there than it need be;
  GPU memory and busy, frame rate and late frames), are held to it: the
  whole VM's memory and CPU as the guest reads them, which a page's size
  is taken to hardly move (the pages are still in the window; nothing
  measures it), launch
  times, key lag, network traffic and installed size aren't. And no gap under 1% of the
  larger median is called, however steady the runs.
- **Order and network**: on crux every desktop's first run comes before
  any desktop's second, and each round's order is a row of a Williams
  design (a balanced Latin square), built from the desktops in one fixed
  order (console, domicile, sway, hyprland, gnome, plasma) whatever order
  the dispatch listed them in. The workflow's run number n turns the
  design, so each night's order is fixed before it starts and differs from
  the last night's:
  - Round r takes row (r - 1 + n) mod 6. Over each 6 run numbers from a
    multiple of 6 (a block) every row is left out once: each desktop runs
    5 times in each place within a round, 5 times right after each other
    desktop within a round, and once as the night's first run and once as
    its last (the run lost if a night runs out of time).
  - Each block names the desktops by one row of a 10-row table (`labels`
    in the workflow). Between rounds (a round's last run, then the next
    round's first) each desktop follows one other within a block; over the
    table's 10 blocks (60 run numbers) each follows each other one 8
    times.
  - With fewer than 6 desktops only the rows turn.
  - The night's results hold its order (`order.txt`: the run number, the
    desktops by index, then each run's round and place). The job's log
    names no desktop with a place, and a run's own result holds only its
    round (`run`) and when it finished (`finishedAt`).

  What stays unbalanced:
  - Within one night, 5 rounds of 6 come one row short: each desktop
    misses one place within a round, and each but the first of the row
    left out misses one predecessor. Average places within a round range
    from 2.0 to 3.0 (counting from 0), so one desktop's turn comes about
    one place later than another's: in minutes, (4T + C) / 5 for a
    desktop's turn T and the console's C (about 38 for turns of 45 minutes
    and a console turn of 9). Which desktop that is turns with n.
  - A night has 4 between-round steps, all from its block's 6 pairs, so
    one night's between-round predecessors aren't balanced. The night's
    first run always comes straight after the builds.
  - The run number counts every run of the workflow (on GitHub's runners,
    and failed or refused nights too), so the balance holds over run
    numbers, not over the nights published. A night's order is known from
    its run number before it runs.

  A turn is one
  desktop's workloads, run in the same order for every desktop (rest,
  then web, then chat-and-web, then chat-web-and-editor; the console has
  only rest).
  Anything that drifts one way through a night (each run's new Slack
  session loading more history, `/build`'s room as results pile up)
  leans that way too; nothing measures how much.
  A failed boot never leaves an earlier result behind. The sites are live, so
  network conditions still vary between runs. On
  GitHub each desktop runs on its own runner: the summary tables each
  group's CPU and calls results from different CPUs not ones to publish.
  Steal, the CPU the host took for its other work, is tabled for the
  window, and any run with over 5% of a core of it, unrounded, from the
  desktop coming up to the window, in any timed step (each app's launch,
  the smoothness and key tests), over the window, or in any one of the
  window's 10-second intervals, makes the results not ones to publish. Other work on crux's card and CPU
  is recorded and checked as "On a GPU" says. Each boot packs a fresh store image
  from its desktop's closure (NixOS's test VM writes it to the runner's
  temporary directory on crux's disk), so a desktop with a bigger closure
  (GNOME's, Plasma's) reads and writes more on the host as it starts:
  packing the image runs in the runner's own unit, before the boot, and
  the disk work it causes lands in ZFS's kernel threads. Both come
  minutes before the window, so neither is in the desktop's own measures
  or in the tabled rest of crux (a window figure); they show only in the
  whole run's record (`otherLoad.run`), where the rest of crux is
  recorded, not held: its disk work differs by desktop (on the 12-26
  night, 40–55% of a core on most desktops' whole runs, GNOME's 62–64%,
  Plasma's 73–75%). Just before each desktop's boots in a round, the night reads
  its closure through, so they read it from crux's cache as far as it
  keeps it, whichever desktop ran before. crux's ZFS cache is capped (8
  GiB, favoring metadata, cprussin/dotfiles `hardware.nix`), smaller than
  a desktop's closure, so a boot still reads some files from disk, a
  bigger closure more: that cost lands in a desktop's boot and launches,
  and isn't recorded.
- **Slack's sign-in**: a sign-in link given to Slack as it starts can be
  lost to its first-run screen, which then never opens a client page, on
  any desktop; given to the running app, it signs in. So every desktop starts Slack with no link, times
  it to that screen's load, then hands the running Slack the link, untimed
  and outside the launch step. On every desktop that is a second instance
  passing the link to the first: a second Slack process on the others, a
  second Electron host on Domicile (`domicile open` of the link). The run
  waits for the client's load. Then, within 30 seconds of that load, the
  first Slack's main process must be the only one, with no Slack process the
  hand-off started and no first-run screen, or the run fails. A process the
  hand-off started is any process, whatever it is, in a control group made
  since the hand-off began that is the hand-off's: its own scope, which
  holds the second Slack and all it forks, and on Domicile also the scope
  the compositor makes for the second host (the run checks the first host
  is in such a scope, so the second gets one too); or a process naming
  Slack in any other new group. On Domicile the second host also talks to
  the engine, which runs in the session's scope before the host and goes
  on after it: anything it left there isn't checked, where elsewhere the
  second Slack's own helper processes are. Anything left there would be
  measured against Domicile. Any other process in a control group made
  since the hand-off began (a service the bus started for it, say) is
  recorded with the sign-in, not checked: it would run on into the
  browser's launch and the window, against whichever desktop it appeared
  on. The others' hand-off is Slack's own command, `--remote-debugging-port`
  included, so their second Slack may try for the port the first holds
  before it exits: a little untimed work Domicile's second host doesn't do
  (against the others). More broadly, their second instance starts a whole
  Electron (its zygote and crash handler) up to its single-instance check,
  where Domicile's is a Node host talking to the running engine: untimed and
  gone within the 30 seconds, but more work (against the others). When the
  30 seconds are up,
  those checks must still pass and the client must still be the page whose
  load was read; those reads, like the rest of what comes before the
  browser's command, lag its start past the 30 seconds by about the same on
  every desktop. The browser starts at those 30 seconds whenever the checks
  passed, so a desktop that cleans up after the hand-off sooner or later
  gives Slack no more or less time to go quiet before the browser is timed
  (when they passed is recorded). On GNOME the hand-off, like every command
  the run starts there, asks GNOME Shell for a launch token, and on
  Domicile the compositor makes one for the second host it starts; the
  second instance never uses it, as it maps no window, so each may keep
  waiting on a launch that never shows, inside those 30 seconds. GNOME's
  is extra work in its shell (toward Domicile); Domicile's in its
  compositor (against it). The sign-in itself waits
  on Slack's servers. The first-run screen is light, so the launch is mostly
  start-up plus that screen's fetch from Slack's servers, and the start-up
  is what Domicile's warm engine shortens most. A screen still loading is a slow launch, timed as it
  is; a sign-in that never opens a client fails the run.
- **GPU tracing**: on a GPU run a tracepoint filter on virtio-gpu's command
  queue (keeping only context creation) runs on every command each
  desktop submits, so it costs a desktop that submits more a little more.
- **Tools**: each VM holds only its own desktop's screenshot tool and
  helpers, so no desktop's installed size holds another's. The rest of the
  benchmark's tools are the same on every VM.
- **Software rendering** (GitHub): sway draws with pixman, Domicile's engine
  with `--disable-gpu`, the others with whatever Mesa falls back to. No
  real user runs this path; crux's GPU runs are the ones to read.
- **Plasma's KWallet** is off, so it never asks for a password the run
  can't type.

## On a GPU

`benchmarks.gpuDrivers` give the VM a 3D card (`virtio-vga-gl`) that virgl
draws on the host's GPU, so the desktops and apps render as they would on real
hardware, give or take virgl's translation of their GL calls. That
translation leans toward Domicile: virgl replays every guest GL context's
commands one after another on QEMU's main thread and switches the host's
GL context between them. Domicile draws everything from one engine GPU
process; every other desktop has its compositor plus each app's own GPU
process (Chromium's, Slack's, VSCodium's), queued behind each other and
paying switches that bare metal doesn't. So the cells of drawing on the
card (frame rate, late frames, GPU busy and memory, QEMU's CPU on the
host) say so
under each table and are counted apart from the rest. `bin/run.sh`
takes the host card's render node in `BENCH_RENDER_NODE`. Beside each sample
the host also reads QEMU's CPU ticks and its share of an NVIDIA card's time and
memory, and each run logs the guest's GL renderer
and the engines' GPU flags as proof of what drew. QEMU shows the card
through `egl-headless`, which on every frame the guest flushes copies the
whole frame and reads it back into a 2D surface (QEMU's
`ui/egl-headless.c`, `egl_scanout_flush`), whatever changed: that would
count, in QEMU's CPU and the card's time, how often a desktop flushes (a
clock ticking each second) rather than what it draws. Nothing reads that
surface (screenshots are taken in the guest), so the GPU runs' QEMU is
patched to skip the copy (`qemu-no-headless-readback.patch`). virgl
compiles each desktop's shaders through the host's NVIDIA driver, whose
shader disk cache is off for the VM (`__GL_SHADER_DISK_CACHE=0`), so no
run starts with shaders an earlier run or night compiled. crux's cores
and the NVIDIA card pick their own clock speeds and power states as their
load asks, as on any machine, and those aren't pinned. At each end of
each stretch (outside it) the run reads the card's temperature, power
state, shader clock and clock event reasons, and crux's CPU package
temperatures and thermal throttle count (`otherLoad.*.thermal`); the
summary refuses a stretch where the card held its clocks for heat or power
(hardware slowdown, thermal slowdowns or power brake; not its software
power cap, which a card can report outside heavy load) at either end, and
tables the window's heat ("Heat and clocks on crux") and any stretch where
crux's CPUs throttled for heat ("crux's CPUs throttled for heat": listed,
not refused, as no night has read them yet and Intel counts one package
event once per CPU). A run whose card couldn't be read counts as
incomplete. The card's reasons
are read only at the ends: one that came and went inside a stretch
isn't seen. That isn't noise the run order spreads: each desktop's own load
moves them. A lighter load can leave the card or a core at a lower clock,
where the same work reads as a larger busy share; a heavier one keeps
more of crux's cores busy, which can lower the clock each of them reaches.
Which way that leans for any one desktop isn't measured. It can move
every measure that reads time: CPU and GPU busy, launch times, key lag
and frame pacing (a clock ramping up from idle). So these are what each
desktop costs on crux as its own load drives the clocks, not at fixed
clocks. The settings that bound those speeds (not the speeds
themselves), and crux's software, are recorded at each run's
start (before its boot) and end (`otherLoad.run.cpuPolicies`), each by
name (each CPU policy's and each CPU's own), and the summary refuses a
night whose runs saw any of them change, and a GPU run that didn't record
them; a file the kernel has that can't be read fails the run. They are:
each CPU policy's scaling driver, governor, energy/performance
preference and frequency limits; the driver's status, turbo, performance limits and
dynamic boost; SMT; the idle governor; every CPU's energy/performance
bias; the card's driver version, power limits, application clocks,
persistence and compute modes (`nvidia-smi`, run only there, outside the
timed stretches); the `/build` pool's `autotrim`; each CPU's idle states'
`disable`; transparent huge pages' `enabled` and `defrag`; KSM's `run`;
ZFS's ARC limits, dirty-data limit, transaction-group timeout and
prefetch; every readable `vm.*` sysctl; and the deployed system (`/run/current-system`), so a
deploy to crux between two runs refuses the night. Clocks locked with
`nvidia-smi --lock-gpu-clocks` aren't recorded: its queries name no field
for them, so a lock set or cleared between runs would lean, unseen,
toward the desktops run at the higher clocks. Nothing else that
sets a speed is recorded: whether huge pages back each VM's memory, for
one, depends on how broken up crux's free memory is as it boots, which the
last VM's freed memory shapes, so it can differ between runs and follow
the VM before: for a turn's second to fourth workloads, the same
desktop's own, which the run order doesn't spread. Its effect isn't
measured.

The card's share comes from `/run/gpu-usage-night/units.json`, which a service on
crux writes (cprussin/dotfiles: `config/machines/crux/gpu-usage.nix`) only
while a night has the cameras stopped, as the sandboxed runner may otherwise
not see what they do on the card: crux's
runners have a PID namespace of their own, so `nvidia-smi pmon` inside a job
lists no process. The service samples pmon in the host's namespace and keeps
running totals per runner unit, and the job reads its own unit's at each end
of the window. It samples about every 1.2 seconds through every run, for
every desktop alike: its own CPU is tabled with the rest of crux's, and
what its queries cost the card isn't measured.

crux has five runners (cprussin/dotfiles:
`config/machines/crux/domicile-ci.nix`): two `crux`, `crux-light` and two
sandboxed `crux-pr`. A night runs on one `crux-pr` runner, as the sandbox's
user (the benchmark's code isn't held by the security gate, so it never runs
as crux's owner), and waits, up to 3 hours, until a `hold` job runs on each
of the other four, so any job that was on one has ended. The `hold crux`
job, on a trusted runner, then touches a heartbeat file on crux every minute
(`benchmark-night` in the owner's lock notes, under `/build/locks`) for as
long as the night's job says, in its own runner's notes, that it is
measuring: a sandboxed job may not write the heartbeat itself, since it
pauses crux's timers and stops its cameras. The trusted holds check
nothing out and run no Nix: only the workflow's own steps, with the
runner's curl and jq. The holds end within a minute or
two of the night's last step, which says it has ended, or about 5 minutes
after its last word if that step never ran, however the night ends. A hold
lasts at most 1430 minutes (no job on crux may run a day, or its build
pool's clean-up takes its files for a dead job's). `hold crux` starts only
once the night's job has, so it outlasts the night's 1380 (its end ends the
night's quiet). Another hold that started long before the night could end
before it: whatever then ran on its runner during a run shows in that run's
record of other work below, and before each desktop's turn and after the
last the night's job asks GitHub whether all four holds still run: if one
has ended (or GitHub can't say, after three tries), the night stops there
and isn't published. The Nix daemon builds for every runner, outside their
services. So
each run also records, over its window, each timed step and the whole run
from before its boot to its result (`otherLoad`, the last as `run`), so
work that fell only in a boot or a settle counts too:
every system service's CPU (each service's `cpu.stat`, and
`system.slice`'s, which keeps the use of a service that came and went in
between) and the runners' GPU (the night view's `units.json`); everyone's sessions' CPU
(`user.slice`); everything else's use of the card, unnamed totals for its
shader cores and its video engines (`others` there, totaled from when the
view opened: only differences between two readings are used); and crux's
whole busy CPU (`/proc/stat`) beside its own runner's. A run's data names
only the runners and the Nix daemon; crux's other services are totaled
(its always-on ones, those that serve its own network around the clock,
listed in `vm/benchmark.py`'s `ALWAYS_ON` from crux's public
configuration: the camera recorder, home automation, photos, chat, DNS,
a web service, the kernel's network tuner, the UPS monitor, the NFS
server and the like, with its containers' `machine.slice`) or, any other with
use to speak of, listed by kind ("a backup", "a ZFS snapshot", "another
service"). The summary won't publish a night where, over any
stretch, another runner used the GPU or more than 2% of a core plus half
a second of CPU; nor where the Nix daemon, every service but the
always-on ones (crux's timers' jobs among them: its backups every 15
minutes, ZFS snapshots, Nix's weekly garbage collection, the sandbox's
clean-ups, the Chromium tree's daily sync, and anything added later,
though `ALWAYS_ON` matches a name's start, so a later job named like an
always-on service, such as a `postgresqlBackup-*` or a `podman-prune`,
would count as one: none runs on crux today),
however little each used, and the services that came and went in
between, all added together, did; nor where sessions on crux
used more than 10% of a core plus a second; nor where a session used the
card at all (more than one sample's worth: crux's gpu-usage totals
`user.slice`'s part of the rest of the card apart). Over a timed step (a
launch, a few seconds; the key test, about 20 s) the fixed parts of those allowances,
and of the always-on services' below, shrink to 40%, to 0.2 s and 0.4 s,
and the always-on services are held against their median over the
night's timed steps, or for a step of 10 s or more the higher of that and
their median over its windows (a 20 s key test runs at about the windows'
rate, above the launches' median; the whole run, boot and launches
included, is held to the windows' allowances and median: services that
follow a desktop's own traffic, such as DNS and the network tuner, run
busier in launches, so a chattier desktop's night is the likelier to be
refused, never published with more); nor where crux's always-on
services, together, went more than 5% of a core, plus half a second, past
their median over the night (a burst of theirs, such as an upload's thumbnails or a print
job, that some desktops would get and others not). Each such median is
capped, so a night busy throughout is refused rather than held to itself:
the always-on services' at 25% of a core, the rest of crux's at 30% by
the tick or 40% by exact run time (by the tick both ran under 20% over the
12-26 night's windows; exact run time reads about 10 points higher) and the rest of the card's at 5% busy
(0 with the cameras stopped). A service starting or stopping
isn't held against a night by itself (its use is in those that came and
went). A pool's scrub, resilver or trim works in kernel threads, in no
service, so each run also asks `zpool status` at each end of each stretch,
and a night where one was under way isn't published either (the run
records only which kind: a trim's line names the disk by its serial
number). Only the
runners' use of the card is named. The rest of the card's busy shares,
on its shader cores and on its video engines, are held like the always-on
services: a stretch where either went more than 5 percentage points past
its median over the night (plus one sample at 100%) isn't published, so a
burst there (a photo library's thumbnails, a session's work) can't
land on some desktops and not others. A GPU night whose gpu-usage service
doesn't total the rest of the card isn't published. pmon prints "-" for a
process the driver has no sample of, which counts as 0, so the service
also counts the samples that gave QEMU's share; a night where no GPU run
had one isn't published (GPU busy would read 0 for every desktop alike).
gpu-usage's main file is readable only by crux's owner: outside a night,
the rest of the card follows what the camera recorder's cameras see. The
night runs on a sandboxed runner, which reads the night view instead
(`/run/gpu-usage-night/units.json`, readable by the CI group): written only
while root's camera check says a night has Frigate stopped and Frigate has
no cgroup, with totals and an epoch of its own from when it opened. A
night's results do publish the rest of the card's totals for each
stretch, so readers can check that gate: with the cameras stopped they
show little. The view closes when the cameras start, when the night's
heartbeat ends, or when gpu-usage stops, and opens with a new epoch. A run
never starts without the view of the epoch the night began with: once it
closes, the run under way, if any, fails (a new epoch, or no file), and the
night stops before its next run, recording what crux showed then (the
view, Frigate's cgroup, the cameras-off flag, the heartbeat's age) in its
results (`night-stopped.txt`). A view that closed and opened again stops
the night too: each run checks every reading it takes, from before its
boot to its result, against the night's first epoch, and fails on another.
The summary never publishes a night with `night-stopped.txt` (even one
that stopped only after its last run), or whose runs' readings carry more
than one epoch (`gpuEpoch`), or a GPU run lacking any of the records
these checks read (each stretch's `gpuEpoch`, `ownUnit`, `nfsdBytes`,
`nfsdCalls`, `thermal`, `io` and `backupImported`,
and the whole run's stretch with its settings); like every night, it is
still released.

crux's hand-run backup (`run-backup`) imports its backup pool,
`tank-backup`, for as long as it copies, and the heartbeat doesn't stop
it. Each stretch records whether that pool was imported at either end
(`backupImported`), and the summary refuses a stretch where it was. The
runner's PID namespace hides crux's own processes, so a `zfs send` or
`receive` to another pool can't be seen; only the import is. Each
stretch also records what crux's imported pools read and wrote, the
bytes its network card and WireGuard tunnels carried, and its ARC's hits
and misses (`io`); the summary tables the window's ("crux's disks and
network"), not gated: the card's traffic holds the VM's own, which
differs by desktop.

crux skips its timed jobs (backups, the scrub and trims, Nix's garbage
collection, the tree sync, the sandbox's clean-up) while the heartbeat is
fresh (cprussin/dotfiles: `config/machines/crux/benchmark-quiet.nix`), and
so do its ZFS snapshots, firmware-metadata refresh, temporary-file
clean-up, log rotation, dynamic-DNS update and certificate renewal; one already under way carries on, so the night
waits, up to an hour, for them to end before its first boot. A pool's
scrub or trim under way when the night is dispatched fails it at once.
A unit that keeps skipping, each skip within 26 hours of its last, runs
anyway after 23.5 hours (so a job keeping the heartbeat fresh can't hold
crux's backups off): a daily job skipped in one night and due again in a
night a day later runs in that one: during a run (boot to result) it
shows in that run's record of other work and the night isn't published;
in the minutes between two runs it shows nowhere. So dispatch each
night at least 26 hours after the last one ended (two days apart is the
habit): nothing enforces it.

The night's runner has a quota on crux's `/build` (for the sandboxed
runners' user, both runners' files counting, cprussin/dotfiles:
`domicile-sandbox.nix`), where each boot's store image and disk go. The
dataset's own room is the smaller of its quota's (crux's trusted trees
under it count) and its pool's free space, which `/nix` shares. A disk
that fills mid-boot can reach the guest as write errors rather than
pausing it, so once every desktop is built, the night starts its runs only
with enough left of the smaller of the user's and the dataset's room: a
boot holds its closure's store image (uncompressed) and a disk of up to
8G, and ZFS frees the last boot's in the background (each boot waits
for that, below, so twice is a margin), so it needs twice (the largest closure plus 8G), plus 4G for
the results. That is room in bytes, not how full the pool is: ZFS writes
slow as a pool nears full, and a night's results add to it, which no
gate bounds. ZFS frees the last boot's image and disk in the background, more for a
larger closure, and a turn's workloads boot one after another, so
unchecked those frees would land in the same desktop's next boot and
launches. So before each boot, outside every measured stretch, a GPU run
waits until the pool's free space holds within 64 MiB over 10 seconds
(a deleted file's blocks don't show in its `freeing`, which must be 0
too); one that doesn't settle in 5 minutes fails. Frees slower than
that, or under 64 MiB, can remain, as can ZFS's later upkeep of its
space maps; whether the pool trims what it frees (`autotrim`) is
recorded with the settings, below. The wait is in no run's record of
other work (each run's `poolSettled` has its length and how much
the free space last moved); a hold that ended during it is caught by the check before
the next turn, or after the last. The
room before the night and after each run goes in the results
(`room.txt`), and a run whose guest's kernel logged a disk error
fails. Through the night every other runner is held (a hold that ends
early stops the night, above) and crux's timed jobs wait; what crux's own services
write to the pool meanwhile isn't measured or checked, beyond what
`room.txt` shows.

Each stretch's `ownUnit` (`otherLoad.window.ownUnit`, and the same in
each step and the whole run) names the runner unit that measured it, a
sandboxed one (`github-runner-domicile-pr*`; a GPU run on any other
fails); runs that lack it are from
before nights moved there, and ran on crux's owner's runners. The summary
lists each row's in `summary.json` (`ownUnits`), and refuses a night
measured by more than one.

crux isn't only a CI machine. It also runs its owner's services, the
busiest a camera recorder (Frigate: eight cameras decoded on the same
NVIDIA card's video decoders, which share its memory, clocks and power with
virgl, motion found and recorded on its CPU). The recorder stops for a
night: within a minute of the heartbeat crux stops it, and starts it again
once the heartbeat goes stale (`benchmark-quiet.nix`). The night waits for
it to stop with its timed jobs, and if it starts again (a deploy or a
hand) the run under way, if any, fails and the night stops before its
next run, as its GPU readings go (above), and isn't published. The results' `camerasRunning` check stays as a second
guard. So a stray
job can't keep the cameras off, crux stops them for at most 24 hours and
not within 20 hours of their last start or of a boot: a night dispatched
in that time waits for them, an hour, and fails (stop `frigate`,
`syncthing`, `immich-server` and `immich-machine-learning` by hand to run
it, and start them again by hand after: crux starts only what it
stopped). Syncthing and Immich stop for a night the same way as the
cameras, and the night waits for them too; one running at a stretch's
start or end (`pausedRunning`) makes the night not one to publish. The
heartbeat holds its night's run id, so each `hold` job
lets go when its own night ends, and `hold crux` marks it ended;
a night queued behind another waits two minutes past that before its own
first beat, so crux's camera and timer checks see the first one end. One
queued for over about 6 hours gets no beat and fails, released and not
published: `hold crux` waits for the night's job to start from a
GitHub-hosted job, which gives up then. The night's job shares the two
sandboxed runners with pull requests' jobs (and `hold crux-pr` takes one
from dispatch), so a long queue of those can delay it that far too:
dispatch a night when the pull request queue is quiet. Either way it falls within a day
of the last night, so a daily timer skipped then may run in it (above). Dispatch a night once the last has ended. The rest
keep running through a night. Their steady load isn't gated: it is there for every
desktop alike, by design, and the Williams order spreads its ups and
downs over the desktops; the ranges hold what remains. Their CPU bursts
past the night's median are gated, as above; the disk reads they cause
(served by ZFS's kernel threads, below), the cache those reads evict
(the closure the night warmed) and the bandwidth they share with the
VM's page loads are not, so a low-CPU burst (a camera clip or video
streamed from crux's disks) can fall in one
desktop's boot or launches and not another's, unseen. crux's own kernel work outside
any service (a backup's `zfs send`, say) is gated with the rest of crux's
CPU: all of crux's busy CPU but its runner's, held to 10% of a core plus
a second past its median over the night's windows, over each window.
ZFS's threads also write each VM's own disk, so they follow the desktop's
own I/O: over the windows the allowance is well past that (on the 12-26
night the desktops' medians sat within 4 points of each other, 16–20% of
a core, where single runs beside a backup reached 90%), but over the
launches and the whole run (its boot) that disk work is most of it and
differs by desktop (launches 17–141% of a core), so those stretches are
recorded, not held; a backup there still shows in the imported backup
pool and the per-service gates. The rest of crux's CPU is read by the
scheduler's exact run time (/proc/schedstat, with interrupts) on a night
where every window could be: each 10 s read run time and the VM's wait,
the 10 s covered the window, no CPU went offline or came back; else the
whole night by /proc/stat's ticks. On the 12-30 runs the ticks showed 0.6
of a core busy in user mode in 6 of 21 windows while the run time, and the
desktop's own CPU, stayed as in every other window. A burst only the ticks
see used no CPU but may still have held the VM off its CPUs, so a window
past the tick gate whose ticks read more than its run time is refused
where the runner waited for a CPU (its cgroup's CPU pressure) more than
half again, plus 1 s, its desktop and workload's median over windows
within the tick gate (the workload's, for a desktop with none), or where
the ticks' excess wasn't mostly user mode outside every service (kernel
work, which run time can show late). Each stretch also records where crux's
CPU outside every service went (`otherLoad.*.kernel`: the root cgroup's
own CPU, about the kernel threads' and interrupts', as the runner's sandbox can't see other
processes; the CPU's system, irq and softirq time; each softirq's count;
reclaim, compaction and huge-page counts; KSM's scans; and, every 10 s
of the window, `otherLoad.window.cruxIntervals`: the root's own CPU in user
mode and in the kernel, guest time, each top-level cgroup's CPU and those
that came and went), and a refused
window's reason quotes it, so a burst names its kind. crux's
NFS server, which also works in kernel threads but serves only other
machines, is gated: a stretch in which it served over 8 MiB (read and
written, `/proc/net/rpc/nfsd`'s `io`, as `nfsdBytes`) or answered over
1,000 calls (its `rpc`, as `nfsdCalls`: metadata work moves few bytes),
each 40% of that over a timed step, isn't published. crux's WireGuard
hub (its peers' traffic, encrypted and forwarded in the kernel) also
works in no service for other machines, and is gated only as part of
the rest of crux. The
summary tables, under The rest of crux, each desktop's median and
lowest-to-highest CPU outside its runner over the window (by exact run time
on such a night, so not comparable with tick nights) (kernel threads,
including those that write the VM's disk, the GPU sampler, those
services) and the rest of the card's busy share on its shader cores and
on its video engines, so a desktop that ran beside more of it than another
shows. The rest of the card reads "unrecorded" from a gpu-usage service
older than its `others` totals.

## Slack

`bin/slack-magic-link.py` takes the test workspace's subdomain in
`BENCH_SLACK_WORKSPACE` and a signed-in browser's `d` cookie in
`BENCH_SLACK_COOKIE`, then fetches the one-time `slack://` link that signs the
desktop app in. A password sign-in from a fresh machine asks for an emailed
code, so the cookie stands in for it. The cookie expires: when the run says
it "isn't a signed-in session", sign in to the workspace in a browser and
set the secret to its new `d` cookie. On failure it prints the address it reached,
without its query or fragment, and saves a screenshot to `BENCH_SLACK_DEBUG`
(run by hand, a fresh temporary directory), never its
title, which can name the workspace, or its HTML, which holds the session's
tokens. In the workflow that is `slack-debug` in the runner's temporary
directory, which the runner empties after every job, outside `results`, so it isn't uploaded: it is the sign-in page, which proves nothing about a
desktop, and it shows the web session, not the desktop app's.
