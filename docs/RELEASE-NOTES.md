# Release notes

What's new for shells and apps built on Domicile, in each release. What's new
in the manganese desktop is in
[manganese's release notes](use/RELEASE-NOTES.md).

## 1.4.0

_Unreleased_

### Shader effects

![Windows closing in smoke, cloth and a swarm, and workspaces on a cube, all drawn by shader effects in the example shell](media/release-effects.png)

Draw your own SkSL shaders over any element, including windows as they close: register one with `domicile.effects.register()`, then apply it with `filter: domicile-shader(…)`. Effects can deform an element through a mesh, sample images and draw past the element's bounds.

[Shader effects](SHELL-SHADER-EFFECTS.md) · [`example-shell-effects`](/examples/shells/effects) · [Design](architecture/MOTION.md#shader-primitive)

### Agents work beside the user

![Claude opening a page in its own window and searching there with its own pointer while you type in yours, then you taking its window over and giving it back](media/release-agents.png)

Keep working while an AI agent uses your desktop. Each agent gets its own pointer, keyboard and clipboard. Take over an agent's window at any time and hand it back when you're done. Several agents can work at once without interrupting each other or you.

For shells, `domicile.seats` lists each agent's seat and the windows it holds, hands windows over, and answers an agent that asks for one.

- Every command and MCP tool that acts on a window takes `--window <id>` or `window`, and input commands take `--agent <session>` to act as that agent.
- New MCP tools: `browser_text`, `browser_find`, `browser_choose_files`, `browser_eval`, `ask_for_window` and `batch`. `browser_eval` runs JavaScript in a window the agent reaches, and in the shell with the whole desktop. Browser tools now wait for pages to load and can hold modifier keys.
- `domicile --agents-full-control` lets every agent in with full control, unasked, for a desk nobody can answer the dialog on. Shells read it as `domicile.portals.agentsFullControl` and should show it the whole time.
- `domicile mcp` finds the desktop without `DOMICILE_SOCK`, so agent apps need no setup, and reconnects when the desktop restarts.
- `domicile agent-pipe` sends `Input.synthesizeTapGesture` and `Input.synthesizeScrollGesture`, so an agent or a test can tap and swipe a page made for fingers.

[Agents](AGENTS.md) · [Writing a shell](WRITING-A-SHELL.md#agents-beside-the-user) · [Agent seats](architecture/AGENT-SEATS.md)

### Ad, tracker and popup blocking

Each browser profile's `protections` block ads, trackers, cookie banners and popups using uBlock Origin's lists, all on by default. A `<webview>` reports what it blocked and can turn each protection off for a site or a window, so your shell can offer a shield like Brave's.

[Ads and trackers](SHELL-BROWSER-WINDOWS.md#ads-and-trackers) · [Browser profiles](architecture/BROWSER-PROFILES.md#config) · [Ad and tracker blocking](architecture/AD-BLOCKING.md)

### Theming

`option.theme(label)` declares token overrides as a shell option, and `applyThemeOverrides` applies them at run time. The component library and manganese's tabs now take every color, corner and gap from tokens, so a theme changes all of them. `page` and `raised` color an app window's ground and the row groups on it, which `RowGroup` draws.

[Theming](guidelines/STYLING.md#theming) · [Tab face tokens](/shells/manganese/window-management/docs/WINDOW-MANAGEMENT.md#tab-face-tokens)

### Faster and lighter

- Each frame takes less GPU time: tty scanout uses tiled buffers, shared-memory windows upload only what changed, and nothing hidden behind an opaque window is drawn.
- Pages and windows stop drawing while all screens are off.
- An Extend cast captures its monitor on the GPU, not through the ScreenCast portal, so its frames are no longer copied on the CPU. [Casting to TVs](CASTING-TO-TVS.md#google-cast-in-the-engine)
- Hidden pages unload when memory runs low; see `isDiscarded` and `browser.discard(id)`.
- Pages animate at the display's full refresh rate on GPUs without vblank interrupts, such as in VMs.
- Chrome's on-device model service and Gemini extensions no longer run, saving over 100 MB of memory.
- Electron apps' host runs on the engine's own Node instead of Bun, as Electron's main process does, opening an app's first window about 0.5 s sooner and using less memory. [Electron apps](architecture/ELECTRON-APPS.md)
- `fonts/inter.css` loads Inter as one face, so text in a new weight or size sets up one font, not seven.
- File reads and writes and process input and output encode and decode base64 natively instead of one byte at a time, so moving megabytes no longer stalls a shell's main thread.

### Package permissions and runtime isolation

Every pull request passes a security gate that refuses code using more than its package's `policy` allows, and holds any change to a policy until it is approved with a signature. At run time, the Electron app host runs each package in its own SES compartment, limited to the same policy.

[Package policy](PACKAGE-POLICY.md) · [Security gate](/tools/security-gate/README.md) · [Runtime sandbox](architecture/RUNTIME-SANDBOX.md)

### Also new

#### Browser windows and extensions

- Reopen a closed browser window, with its history, using `browser.restoreClosed(id)`.
- A `<webview>`'s `frozen` stops its page drawing while the view keeps its last frame, so an overview or workspace slide animates windows without waking their pages. [Browser windows](SHELL-BROWSER-WINDOWS.md#the-engine-owns-browser-windows)
- `<webview unseen>` marks a page you draw where nobody sees it, such as for an agent on a hidden workspace: the engine draws none of its popups over the desk. [Browser windows](SHELL-BROWSER-WINDOWS.md#the-engine-owns-browser-windows)
- The engine includes Widevine, so DRM-protected media such as Spotify and Netflix plays.
- `--use-mobile-user-agent` asks sites for their mobile pages, for Linux phones.
- Extensions get `chrome.commands`, context menu items, tab groups and `chrome.debugger` on desk tabs, enough for Claude in Chrome to work. [Extensions](SHELL-EXTENSIONS.md)
- `domicile.config` makes temporary config changes, and extensions are turned on per profile. [Temporary changes](SETTINGS.md#temporary-changes)
- Load an unpacked extension with `domicile load-extension <directory>`. [`domicile load-extension`](CLI.md#domicile-load-extension-directory)
- `domicile.downloads` drops a finished download once its file is moved, renamed or deleted. [Browser windows](SHELL-BROWSER-WINDOWS.md#downloads)
- Scriptlets that need a trusted list, such as `trusted-set-cookie`, run only for uBlock Origin's own lists. [Ad and tracker blocking](architecture/AD-BLOCKING.md#scriptlets)

#### Shell building blocks

- A cast can leave the sound out: `casting(domicile).start(backend, target, mode, { silent: true })` sends the picture alone, for a room that hears the desk on its own speaker. [Casting to TVs](CASTING-TO-TVS.md#ux)
- `engineCast(domicile.googleCast, mode)` takes the mode an extended desk casts at, such as 720p30 for a host that encodes in software. [Casting to TVs](CASTING-TO-TVS.md#google-cast-in-the-engine)
- `domicile.apps` lists apps, what opens each file type, icons and the terminal, so shells no longer parse desktop entries or icon themes. [Shells reaching the system](SHELL-SYSTEM-ACCESS.md)
- Draw an on-screen keyboard for a touch desk: `keyboard.screen()` hears the focused editor's purpose and text, `keyboard.typeOnScreen()` types into it, and `keyboard.tapOnScreen()` taps a named key. [Text input](architecture/TEXT-INPUT.md#on-screen-keyboard)
- Query the current pointer position with `domicile.pointer.position()`. [Writing a shell](WRITING-A-SHELL.md#focus-follows-the-mouse)
- `@domicile-desktop/sdk-react` adds hooks including `useShellOptions`, `useRequests` and `useNamedIcons`. [With React](WRITING-A-SHELL.md#with-react)
- Shells that grab their own gestures can parse and match bindings with `@domicile-desktop/sdk/gesture-binding`. [Gestures](architecture/GESTURES.md#bindings)
- The SDK has helpers to grant pointer lock and confinement. [Windows](WRITING-A-SHELL.md#windows)
- Screen recordings can now include microphone audio, and the `screen_record` system call's `scripted` records a monitor, window or region without the picker. [Portals](PORTALS.md#screen-recording)
- `PortalAnswer.ScreenshotMarkedUp(png, copy)` answers a screenshot with a picture the shell drew, such as a pick with marks on it. `ToggleGroup` in the component library picks one of a few options. [Portals](PORTALS.md)
- `PinnedDialog` in the component library keeps a `ModalDialog` on the screen it opened on and the other screens usable, and `ModalDialog` takes `wide` to cover every screen. `PortalDialogs` takes `visit`, and calls `holdKeyboard` with the dialog's screen. [Portals](PORTALS.md)
- `TooltipGroup` groups side-by-side tooltips, such as a strip's tabs: once one is open, the next opens at once. [Component library](/platform/sdk/component-library/README.md)
- `useWindowPreview` draws a window that isn't on screen, as manganese's tab cards and screen pickers do. [manganese-portal-dialog](/shells/manganese/portal-dialogs/core/README.md)
- App modules can show pages in a `<webview>`, in storage of their own. `<app>` stays the shell's. [App modules](architecture/APP-MODULES.md#webview)
- `domicile.files.watchDevices(subsystems)` hears the kernel's device changes, such as a battery or a network link, so shells need not poll `/sys`. [Shells reaching the system](SHELL-SYSTEM-ACCESS.md#wire)
- A `<webview>`'s `nextMatchCount(selector, count)` and `browser.nextMatchCount(id, selector, count)` answer once a count of matches changes, heard as the page changes it, so a shell follows a count without a timer. [Browser windows](SHELL-BROWSER-WINDOWS.md)
- `@domicile-desktop/system-media` reads the MPRIS media players and plays, pauses and skips, on a locked desktop too, so a lock screen shows what plays and controls it. [Lock screen readouts](LOCK.md#lock-screen-readouts)

#### The `domicile` command

- Tab completion for bash, zsh, fish, nushell, elvish and PowerShell, including window ids and your shell's commands. [`domicile completions`](CLI.md#domicile-completions-bashzshfishnushellelvishpowershell)
- `domicile devtools` opens Chrome DevTools on your shell's page or any browser window's, with no port open. [`domicile devtools`](CLI.md#domicile-devtools---window-id---view-view)
- `domicile open` accepts `domicile://settings/<page>`, `domicile://history` and `--app <module>#<fragment>`. [The domicile command](CLI.md)
- A display profile can name a virtual monitor (`virtual-<n>`) to place it, so a headless desk is laid out like real monitors, and `domicile configure-display` works there. [Profiles](DISPLAYS.md#profiles)
- `idle.ignore_pointer_motion` keeps a drifting mouse from holding the desktop awake. [`idle`](SHELL-CONFIG.md#idle)
- On Nix, `lib.withoutElectron` installs an Electron app without its bundled Electron, which Domicile never runs, halving VSCodium's size. [Electron apps](architecture/ELECTRON-APPS.md#running-an-app)

### Breaking changes

- `useWorkspaces()` returns `titles`; a shell that provides `WorkspacesContext` itself must fill it with `titlesByWorkspace`. [The top bar](/shells/manganese/shell/docs/TOP-BAR.md#workspaces)
- SDK packages are renamed to `sdk-*`: `@domicile-desktop/sdk-react` and `@domicile-desktop/sdk-component-library`. [Writing a shell](WRITING-A-SHELL.md)
- Moved: `shellBuild` to `@domicile-desktop/sdk-vite`, `PortalDialogs` to `@domicile-desktop/manganese-portal-dialogs`, manganese's browser UI to `@domicile-desktop/manganese-browser`, agents bar item to `@domicile-desktop/manganese-bar-module-agents`.
- `@domicile-desktop/manganese-host` is gone: its helpers are in `@domicile-desktop/sdk-react`. [`@domicile-desktop/sdk-react`](/platform/sdk/react/README.md)
- `PortalDialogs` takes `dialogs` to replace individual dialogs, and `usePortalRequests` now takes the desktop as an argument. [Choosing dialogs](PORTALS.md#choosing-dialogs)
- Shells using the component library's preset or manganese's Panda config need Panda CSS 2. [Shell packaging](SHELL-PACKAGING.md#panda-with-manganeses-tokens)
- Window commands take `--window <id>` instead of a positional argument, and MCP `close_window` takes `window`. An agent's `send_shell` now refuses commands that act on the whole desk. [The domicile command](CLI.md#a-window-by-its-id-or-the-focus)
- The engine now handles extensions' keyboard shortcuts; reserve your shell's with `extensions.reserveKeys()`. [Commands](SHELL-EXTENSIONS.md#commands)
- `domicile.extensions.setEnabled` is gone: use `domicile.browser.setExtensionEnabled(profile, id, on)`. [Settings](SETTINGS.md#temporary-changes)
- `domicile.pointer.warp` requires an `onlyOver` list of boxes. [Writing a shell](WRITING-A-SHELL.md#focus-follows-the-mouse)
- D-Bus names moved to `com.domicile_desktop.*`. [Casting to TVs](CASTING-TO-TVS.md)
- `@domicile-desktop/system-audio`'s `Timing` requires `reopenMaxMs`.
- The agents' DevTools command is `domicile agent-pipe`; `domicile devtools` opens the user's DevTools. [`domicile agent-pipe`](CLI.md#domicile-agent-pipe---agent-session---window-id---view-view-method-params)
- `PortalAnswer.ScreenCast(sources, { microphone, seconds })` takes an options object. [Portals](PORTALS.md#screen-recording)
- Package repositories are signed with a new key. [Install](use/INSTALL.md)
- `@domicile-desktop/sdk-react`'s `watchPresence` is gone: use `followDevices`, which rereads only when the kernel reports a change.
- `@domicile-desktop/manganese-notifications`' `Inbox.Window` `countUnread` gets `nextMatchCount(selector, count)` instead of `countMatches(selector)`.
- `@domicile-desktop/system-backlight`'s `watchBrightness` needs `files.watchDevices` instead of `processes.spawn`: it no longer runs `udevadm`.
- `@domicile-desktop/system-network`'s `watchInterfaces` and `watchAddresses` no longer take an interval: they reread when the kernel reports a change.

### Fixes

- A cast that extends the desk onto a Google Cast TV keeps running: the SDK answers the second ScreenCast request Chrome's mirroring makes, whose refusal ended every such cast two seconds in. [Casting to TVs](CASTING-TO-TVS.md#google-cast-in-the-engine)
- Screen capture works from the first login: OBS and other apps that ask for a cursor mode no longer get "Unavailable cursor mode" when the portal frontend started before the desktop. [Portals](PORTALS.md#key-decisions)
- On a desktop that composites on the CPU, windows in XRGB, such as Qt apps and software-rendered GL, show their real colors instead of red and blue swapped. [Window compositing](architecture/WINDOW-COMPOSITING.md#wl_shm-clients-on-the-cpu)
- Your editor shows docs for every call on `domicile`; `apps`, `files` and some of `windows` and `session` had none. [The SDK](/platform/sdk/core/README.md)
- The SDK's packages load in Node and type-check under TypeScript's `nodenext`, so Vite and Vitest work there, not only under Bun. [Packaging a shell](SHELL-PACKAGING.md#bundling)
- Presses and drags with Meta held always reach your shell's page, never a `<webview>`. [Elements](/platform/sdk/core/docs/ELEMENTS.md)
- Processes the compositor starts run in their own session, so one prompting on the tty can no longer stop the desktop. [Shells reaching the system](SHELL-SYSTEM-ACCESS.md#page-api)
- OBS and `wf-recorder` can record the screen, and window screenshots include subsurfaces, such as Firefox's content.
- A window screenshot of an Android app under Waydroid shows the app at the pixels it draws.
- Windows using `wp_single_pixel_buffer_v1` now render correctly. [Window compositing](architecture/WINDOW-COMPOSITING.md#single-pixel-buffers)
- Touchscreens that report only multitouch axes, such as the Fairphone 4's, now work.
- A desktop on a second tty hands the session back to the compositor on the first when it exits.
- A shell that connects while the desktop's state changes no longer misses the change.
- `domicile-open-url`, which apps in the desktop run as `BROWSER`, says why and exits with an error when the desktop refuses an address, instead of exiting 0.
- Keybindings fire from every key that produces their keysym, such as a headset's play button.
- `domicile type` types characters behind AltGr or a dead key, such as `@` and `~` on a Swedish keymap, holding Left Shift and Right Alt as a hand does.
- Popovers now fit within the available screen space and animate height changes correctly.
- Pages get `pagehide` and `unload` at logout, so apps can save their work.
- Electron apps' `webContents.focus()` and logind sleep and shutdown signals work. [Electron apps](architecture/ELECTRON-APPS.md)
- An app module's page that the shell lets use a camera or microphone sees each device's id and name in `enumerateDevices()`, so it can switch cameras.
- A monitor unplugged on a tty leaves the display list before any other change, so your shell never sees a monitor with no name in its place.
- `domicile dev` keeps updating your shell after 30 seconds, after an edit to its `.env`, and once you fix an edit that broke its entry. [Hot module replacement](WRITING-A-SHELL.md#hot-module-replacement)
- A built shell finds the images and fonts its CSS names, a lazy `import()` of a module with its own CSS loads, and source maps have the right lines. [Shell packaging](SHELL-PACKAGING.md)
- Starting a shell no longer moves packages from `devDependencies` to another version, or refuses imports only Vite resolves, such as `./x.js` for `x.ts`, `?raw`, `@/…` aliases and virtual modules. An edit to a file its CSS or a worker's URL names now rebuilds it. [Shell packaging](SHELL-PACKAGING.md)
- In the component library, a `Field`'s error no longer takes focus from the control being typed in, a disabled or read-only `Input` or `Textarea` has no clear button, `Menu` items answer their mnemonics, a `Switch`'s label works with an `id` of your own, and `Autocomplete` takes `defaultValue`.
- A built shell keeps the `zIndex` tokens `lock`, `modal` and `modalBackdrop` apart.
- Fixed engine crashes on an agent's fullscreen request, DevTools auto-attach, and extensions asking for a page's language.
- On a tty, `--enable-native-gpu-memory-buffers` no longer hangs the GPU process until its watchdog kills it every 30 seconds. [GPU flags](RUNNING-A-DESKTOP.md#gpu-flags)
- A compositor restarted right after a crash waits for the engine to listen again, instead of sometimes failing to start. [Engine fork](architecture/ENGINE-FORK.md#a-compositor-restart)
- Editing a file your shell's CSS names with `@import` or `url()` builds the shell again, and a build that failed is never loaded from the cache. Builds no longer leave `domicile-config-*` directories in `/tmp`.
- Under low memory the kernel kills pages before your shell, so running out of memory no longer restarts the desktop. Pages keep Chrome's OOM score; `renderProcessGone` and `reload()` recover them.

Special thanks to: [ploug](https://github.com/ploug), [mecattaf](https://github.com/mecattaf), [Lillecarl](https://github.com/Lillecarl) & [yanbab](https://github.com/yanbab)

## 1.3.1

_November 25, 2026_

### Fixes

- The desktop starts its shell in the `Default` browser profile every time. Once Chromium saved another browser profile as last used, the engine crashed on every start.

## 1.3.0

_November 24, 2026_

### Electron apps on the engine

![Element on the engine, its menu bar drawn by the shell](media/release-electron.png)

Electron apps run on the desktop's engine, and your shell draws their windows, menu bars and message boxes. List the apps in `electron.apps`. When an app asks for attention, lets the pointer through its window or shapes it, the window says so: `urgent`, `ignoresPointer` and `shape`.

An Electron app answers its pages' sign-ins, certificate errors and client certificates itself, as in Electron; a sign-in it leaves alone still asks through your shell's prompt. Its sessions clear their data, resolve hosts, report their storage path and service workers, run their own preloads, emulate slow or offline networks, and hear their pages' preconnects and spelling dictionaries.

[Menu bars](SHELL-BROWSER-WINDOWS.md#menu-bars) · [Message boxes](SHELL-BROWSER-WINDOWS.md#message-boxes) · [Looks and input](SHELL-BROWSER-WINDOWS.md#an-electron-apps-looks-and-input) · [`electron.apps`](SHELL-CONFIG.md#other-sections) · [Design](architecture/ELECTRON-APPS.md) · [#2091](https://github.com/cprussin/domicile/pull/2091) · [#2151](https://github.com/cprussin/domicile/pull/2151) · [#2161](https://github.com/cprussin/domicile/pull/2161) · [#2172](https://github.com/cprussin/domicile/pull/2172) · [#2201](https://github.com/cprussin/domicile/pull/2201) · [#2256](https://github.com/cprussin/domicile/pull/2256)

### Let agents drive the desktop

Claude Code and other agents can see and use the desktop, with the user's permission: `claude mcp add domicile -- domicile mcp`. Agents on the web, like claude.ai and ChatGPT, connect with `agents.web`, one session per chat. An agent lets go when it's done with `stop_using_desktop`. Your shell draws the permission prompt with `<PortalDialogs />`.

[Agents](AGENTS.md) · [`domicile mcp`](CLI.md#domicile-mcp) · [`agents.web`](SHELL-CONFIG.md#agents) · [Dialogs and portals](PORTALS.md#agents)

### Browser profiles

![A page in the Work profile, and its profile menu](media/release-profiles.png)

Profiles with their own sign-ins, site data and extensions, each opening the sites it's given: `browser.profiles` and `<webview profile>`.

[Browser profiles](SHELL-BROWSER-WINDOWS.md#browser-profiles) · [Design](architecture/BROWSER-PROFILES.md) · [#2212](https://github.com/cprussin/domicile/pull/2212) · [#2213](https://github.com/cprussin/domicile/pull/2213) · [#2216](https://github.com/cprussin/domicile/pull/2216) · [#2230](https://github.com/cprussin/domicile/pull/2230)

### Script the desktop

`domicile` commands query and control the desktop from scripts, like `swaymsg`.

[The domicile command](CLI.md) · [#2121](https://github.com/cprussin/domicile/pull/2121) · [#2122](https://github.com/cprussin/domicile/pull/2122) · [#2134](https://github.com/cprussin/domicile/pull/2134) · [#2136](https://github.com/cprussin/domicile/pull/2136)

### A friendlier `domicile` command

Grouped `--help`, `domicile help <command>` for usage and examples, and man pages: `man domicile`. Tables and errors are colored on a terminal (`NO_COLOR` turns it off), and a mistyped command suggests the one you meant. Starting a desktop on a terminal shows what it chose and ticks off each part as it comes up.

[Output](CLI.md#output) · [`domicile help`](CLI.md#domicile-help-command) · [#2418](https://github.com/cprussin/domicile/pull/2418)

### Also new

- A local shell can name its prebuilt module in `package.json` as a package does, `"domicile": { "shell": "dist/shell.js" }`, and `domicile ./my-desktop` serves it without a build. [Distributing](SHELL-PACKAGING.md#distributing) · [#2468](https://github.com/cprussin/domicile/issues/2468)
- `domicile.shell.links(["mailto"])` claims a scheme's links: `domicile open`, apps' links (`xdg-open`, `xdg-email`), pages' `mailto:` links and the Email portal hand them to the shell instead of an app. [Links](WRITING-A-SHELL.md#links)
- `clipboard.remove(id)` drops a clipboard history entry; removing the `current` one empties the clipboard. [System access](SHELL-SYSTEM-ACCESS.md)
- Electron apps get `webContents.debugger`, on a DevTools client of their own, and `takeHeapSnapshot`, `savePage` as MHTML, `insertText`, `stop`, `scrollToTop`, `getPrintersAsync`, `setImageAnimationPolicy`, `setWebRTCUDPPortRange`, `forcefullyCrashRenderer`, `saveVideoFrameAs` and `collectJavaScriptCallStack`. [Page calls](architecture/ELECTRON-APPS.md#page-calls)
- Electron apps control their pages, with `insertCSS`, `executeJavaScriptInIsolatedWorld`, `capturePage`, `printToPDF`, device emulation and frame subscription, and their windows have parents, modals and `setEnabled`. [Page calls](architecture/ELECTRON-APPS.md#page-calls)
- Spell checking in pages and Electron apps, in the languages of `spellcheck`. A context menu event over a misspelling carries `misspelledWord`, `spellingSuggestions` and `replaceMisspelling()`, and runs `add-to-dictionary`. [`spellcheck`](SHELL-CONFIG.md#spelling) · [Context menus](SHELL-BROWSER-WINDOWS.md#the-keyboard)
- VSCodium runs on the engine: Electron apps get `original-fs` and `module.registerHooks`, and VSCodium's schemes register from the engine's first start. [Design](architecture/ELECTRON-APPS.md)
- More Electron apps open: an app's main has `SlowBuffer`, `require.main` and a working @electron/remote, and can add to `Reflect`, `JSON` and `Math`. [Design](architecture/ELECTRON-APPS.md)
- HDR and 10-bit color. [`hdr`](SHELL-CONFIG.md#hdr) · [Design](architecture/COLOR.md) · [#1974](https://github.com/cprussin/domicile/issues/1974)
- `<app picture-in-picture>` floats a page's video as a shell window. [Picture-in-picture](SHELL-BROWSER-WINDOWS.md#picture-in-picture-video) · [#2077](https://github.com/cprussin/domicile/pull/2077) · [#2177](https://github.com/cprussin/domicile/pull/2177)
- `system-network`: saved Wi-Fi networks in `Wifi.saved`, with `setWifiAutoJoin()` and `forgetWifi()`, from NetworkManager or iwd. [Libraries](SHELL-SYSTEM-ACCESS.md#libraries) · [#2334](https://github.com/cprussin/domicile/pull/2334)
- `EmptyState` takes `tone="warning"` for something that couldn't be read, with `detail` as its tooltip, and `layout="inline"` for a faint caption under a panel's rows.
- `clickMatch()` clicks a selector's first match in a page. [Browser windows](SHELL-BROWSER-WINDOWS.md) · [#2284](https://github.com/cprussin/domicile/pull/2284)
- `<webview>.history()` for a Back and Forward history menu. [Browser windows](SHELL-BROWSER-WINDOWS.md) · [#2251](https://github.com/cprussin/domicile/pull/2251)
- Pointer lock, confinement and relative motion. [Windows](WRITING-A-SHELL.md#windows) · [#2054](https://github.com/cprussin/domicile/pull/2054) · [#2057](https://github.com/cprussin/domicile/pull/2057) · [#2123](https://github.com/cprussin/domicile/pull/2123)
- Input methods in pages, the shell and native windows. [Design](architecture/TEXT-INPUT.md) · [#2059](https://github.com/cprussin/domicile/pull/2059) · [#2062](https://github.com/cprussin/domicile/pull/2062)
- Shells and app modules are cross-origin isolated, with Web Workers. [Scripts](SHELL-PACKAGING.md#scripts) · [#2182](https://github.com/cprussin/domicile/pull/2182) · [#2183](https://github.com/cprussin/domicile/pull/2183)
- CSS `zoom` on `<app>`. [#2072](https://github.com/cprussin/domicile/pull/2072)
- `chrome.tabs.setZoomSettings` takes Chrome's manual, per-tab and disabled zoom modes. [Browser windows](SHELL-BROWSER-WINDOWS.md) · [#2437](https://github.com/cprussin/domicile/pull/2437)
- Modifier-tap bindings and `--inhibited` chords. [Keybindings](WRITING-A-SHELL.md#keybindings) · [#2065](https://github.com/cprussin/domicile/pull/2065) · [#2030](https://github.com/cprussin/domicile/pull/2030)
- The shell draws "Sign in with" account choosers. ["Sign in with"](SHELL-BROWSER-WINDOWS.md#sign-in-with) · [#2086](https://github.com/cprussin/domicile/pull/2086)
- `windows.bells()`, `toplevelId`, `cursorImage`, minimize and client-side move and resize. [Windows](WRITING-A-SHELL.md#windows) · [#2025](https://github.com/cprussin/domicile/pull/2025) · [#2026](https://github.com/cprussin/domicile/pull/2026) · [#2049](https://github.com/cprussin/domicile/pull/2049) · [#2052](https://github.com/cprussin/domicile/pull/2052) · [#2074](https://github.com/cprussin/domicile/pull/2074)
- `session.idleAfter` and `session.idleBeforeBlanking`. [Idle](SHELL-IDLE-AND-LOCK.md#idle) · [#2073](https://github.com/cprussin/domicile/pull/2073)
- Config: `terminal`, `input.keyboard.repeat`, display `mode`, `refresh`, `adaptive_sync`. [The config](SHELL-CONFIG.md) · [#2024](https://github.com/cprussin/domicile/pull/2024) · [#2031](https://github.com/cprussin/domicile/pull/2031) · [#2048](https://github.com/cprussin/domicile/pull/2048) · [#2069](https://github.com/cprussin/domicile/pull/2069)
- `@domicile-desktop/sdk/config-schema`. [Types and schema](SHELL-CONFIG.md#types-and-schema) · [#2090](https://github.com/cprussin/domicile/pull/2090)
- A Nix binary cache for `stable`. [Install](INSTALL.md) · [#2217](https://github.com/cprussin/domicile/pull/2217)
- `domicile exec` and `KeyAction.Exec` start a program for any shell, and say why when it doesn't start; agents get an `exec` tool. `domicile drag` holds the button while it moves, and `domicile type` presses Return for a line break. [The domicile command](CLI.md) · [Keybindings](architecture/KEYBINDINGS.md)
- `domicile trace <file>` records the engine's frame production to a Perfetto trace. [The domicile command](CLI.md)
- In the journal, logs carry their priority and a name per part: `domicile-compositor`, `domicile-engine`, `domicile-shell`. `journalctl --user -p err` finds errors. [Logs](LOGGING.md)
- `domicile set-log-level trace input` turns the logs up while the desktop runs, for everything or for one subsystem, in the compositor and every engine process. `--reset` turns them back. [Levels](LOGGING.md#levels) · [`domicile set-log-level`](CLI.md#domicile-set-log-level-level-subsystem)
- Quiet by default: each part logs errors alone, and the desktop says one `domicile is up.` line with what it chose and its `DOMICILE_SOCK`. [Logs](LOGGING.md#what-they-say)
- `domicile set-log-level info` tells what changed: windows opening and closing, the screens going dark, the lock, screen casts. `trace input` logs every input event, never which key. [Levels](LOGGING.md#levels)
- A shell's `console.error` is an error in the desktop's logs, shown by default, and `console.debug` shows at `domicile set-log-level debug shell`. `logger("notifications")` from `@domicile-desktop/sdk/logger` names the part of the shell that said each line, as `DOMICILE_SUBSYSTEM` in the journal. [A shell's logs](LOGGING.md#a-shells-logs)
- `domicile set-log-level trace` logs enough to debug from: every message between the desktop and the shell, each commit and frame, each configure, popups, monitors and each control command, each naming its window, surface or display. [Levels](LOGGING.md#levels)
- `domicile logs` prints every part's logs, wherever they went, and `domicile export-logs` saves them to one file to attach to a bug, with web addresses and window titles hidden. [Reading them](LOGGING.md#reading-them) · [`domicile export-logs`](CLI.md#domicile-export-logs---show-everything-file)
- An Electron app hears its pages' console, preload errors, hangs, fullscreen, sound, icons, cursor and sizes, can cancel their keys and mouse events with `before-input-event` and `before-mouse-event`, sends them input with `sendInputEvent`, and mutes them, sets their user agent and turns off their menu shortcuts. [Design](architecture/ELECTRON-APPS.md#windows)
- Chromium 160. [#2023](https://github.com/cprussin/domicile/pull/2023)

### Breaking changes

- Off a terminal, `domicile` no longer prints a `DOMICILE_SOCK=` line of its own: read the socket off the end of the `domicile is up.` line. [Logs](LOGGING.md#what-they-say)
- `extensions.settings.<id>.private` and the SDK's `inPrivate` are gone: a private profile's extensions say what runs there. [Private browsing](SHELL-BROWSER-WINDOWS.md#private-browsing) · [#2237](https://github.com/cprussin/domicile/pull/2237)
- `domicile pointer` no longer takes `press` and `release`: use `domicile drag`. Manganese's `exec` command is gone: `exec()` builds Domicile's `KeyAction.Exec`, and agents call `exec` instead of `send_shell ["exec", …]`.
- `session.idleWarnings` and `idle.warn_before_seconds` are gone: use `session.idleAfter`. [Idle after a time](SHELL-IDLE-AND-LOCK.md#idle-after-a-time) · [#2073](https://github.com/cprussin/domicile/pull/2073)

### Fixes

- `system-audio`: a filter device (such as speaker correction) reads as `muted` when anything it passes through is muted, listed in `through`; `setMuted(id, false)` unmutes the whole chain. Devices behind a filter are marked `filtered`, for pickers to hide.
- Quiet logs: turning up one subsystem shows only its engine lines, pages' and extensions' consoles stay out unless everything is up, and apps the desktop starts log under their own names. [Levels](LOGGING.md#levels) · [Names](LOGGING.md#names)
- A page that has never drawn, such as a new page or an empty ad frame, no longer logs as stalled; a page that drew and stopped still does.
- A `<webview>` hidden with `display: none` keeps its page's tiles, so showing it again draws at once instead of rastering the whole page.
- The pointer theme loading on start no longer logs errors; a missing theme or cursor still does. [Theme](SHELL-CONFIG.md#theme)
- Electron apps log under their entry's name instead of `domicile`, with `electron-host`'s warnings and errors at their own priority. `domicile` run by a binding logs as `domicile-cli`. [Names](LOGGING.md#names)
- Loud failures: software rendering, a stuck fullscreen page and a checked engine each notify and log. [#2071](https://github.com/cprussin/domicile/pull/2071) · [#2088](https://github.com/cprussin/domicile/pull/2088) · [#2051](https://github.com/cprussin/domicile/pull/2051)
- `PortalDialogs` animates a dialog out once answered. `AppChooser` takes `open` and `onOpenChangeComplete` to do the same. [Dialogs and portals](PORTALS.md)
- Captures the engine can't take fail at once. [#2184](https://github.com/cprussin/domicile/pull/2184)
- A renderer that answers the wrong request crashes instead of hanging. [#2215](https://github.com/cprussin/domicile/pull/2215) · [#2248](https://github.com/cprussin/domicile/pull/2248)
- No re-raster while a window animates; hidden windows don't tick the display. [#2227](https://github.com/cprussin/domicile/pull/2227) · [#2143](https://github.com/cprussin/domicile/pull/2143)
- A stuck page flip no longer freezes the desktop. [#2043](https://github.com/cprussin/domicile/pull/2043)
- Electron apps hear their pages' navigations: `will-navigate`, `will-frame-navigate` and `will-redirect` can stop one, so Slack, Element and Claude open plain links in the browser instead of their window, and `did-fail-load` lets them show their offline page. A `beforeunload` that asks to stay asks the app's `will-prevent-unload` instead of showing a dialog, as on Electron. `navigationHistory.restore` and `removeEntryAtIndex` work. [Design](architecture/ELECTRON-APPS.md#windows)
- Popups close when their `PopupScene` changes, such as when an overview opens, and when their `PopupBoundary` moves.
- `windows.focus()` on a popup focuses its window, so a click focusing a native menu no longer closes it before the click arrives. [#2465](https://github.com/cprussin/domicile/issues/2465)
- Electron apps hear the machine suspend, resume and shut down, read the desktop's accent color and whether the machine is online, and get `app`'s window, session and `child-process-gone` events and `webContents`' `ipc-message`. A `net.request` to a `host` with a port reaches that port. [Every API](architecture/ELECTRON-APPS.md#every-api)

Special thanks to: [ploug](https://github.com/ploug) & [mecattaf](https://github.com/mecattaf)

## 1.2.0

_November 10, 2026_

### Chrome never draws over the desktop

Prompts, pickers, tooltips and error pages are the shell's to draw, through `<webview>` events such as `domicile-prompt` and `domicile-picker`. Anything left is refused and logged.

[#1893](https://github.com/cprussin/domicile/pull/1893) · [#1895](https://github.com/cprussin/domicile/pull/1895) · [#1898](https://github.com/cprussin/domicile/pull/1898) · [#1901](https://github.com/cprussin/domicile/pull/1901) · [#1903](https://github.com/cprussin/domicile/pull/1903)

### Gestures

Bind touchpad gestures and touchscreen edge swipes beside keys, in sway's `bindgesture` grammar. Unbound ones reach the app.

[#1913](https://github.com/cprussin/domicile/pull/1913) · [#1925](https://github.com/cprussin/domicile/pull/1925) · [#1928](https://github.com/cprussin/domicile/pull/1928)

### Shells in WebAssembly

Write a shell in Rust or anything that compiles to wasm. `examples/shells/dioxus` is one.

[#1868](https://github.com/cprussin/domicile/pull/1868)

### Also new

- `wlr-gamma-control`, and night light per display. [#1921](https://github.com/cprussin/domicile/pull/1921)
- Touchpad and mouse config. [#1884](https://github.com/cprussin/domicile/pull/1884)
- Pointer hiding. [#1945](https://github.com/cprussin/domicile/pull/1945)
- Touch and pinch reach native apps. [#1911](https://github.com/cprussin/domicile/pull/1911) · [#1924](https://github.com/cprussin/domicile/pull/1924)

## 1.1.2

_November 5, 2026_

- A VMware guest with 3D composites on the GPU. [#1858](https://github.com/cprussin/domicile/pull/1858)

## 1.1.1

_November 4, 2026_

- The engine loads libpulse, so window and screen casts carry sound. [#1849](https://github.com/cprussin/domicile/pull/1849)
- App windows show when the engine's GPU falls back to the CPU. [#1854](https://github.com/cprussin/domicile/pull/1854) · [#1856](https://github.com/cprussin/domicile/pull/1856)

## 1.0.0

_November 3, 2026_

![A shell made of HTML](media/hero.png)

The first release: a Wayland compositor on a Chromium fork, where a shell is a web page.

- Native windows are `<app>` and websites `<webview>`, laid out with CSS.
- Write a shell in HTML, CSS and JavaScript, or React.
- Built in: sharing, screenshots, recording, casting, notifications, the tray, extensions, night light, monitor profiles and a lock screen.
- Packages for Debian, Ubuntu, Fedora, openSUSE, Arch and NixOS, and the SDK on npm.

[Quickstart](SHELL-QUICKSTART.md)
