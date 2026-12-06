# Release notes

What's new for shells and apps built on Domicile, in each release. What's new
in the manganese desktop is in
[manganese's release notes](use/RELEASE-NOTES.md).

## 1.4.0

_January 2, 2027_

### Shader effects

![Windows closing in smoke, cloth and a swarm, and workspaces on a cube, all drawn by shader effects in the example shell](media/release-effects.png)

Draw your own SkSL shaders over any element, including windows as they close: register one with `domicile.effects.register()`, then apply it with `filter: domicile-shader(…)`. Effects can deform an element through a mesh, sample images and draw past the element's bounds.

[Shader effects](SHELL-SHADER-EFFECTS.md) · [`example-shell-effects`](/examples/shells/effects) · [Design](architecture/MOTION.md#shader-primitive)

### Agents work beside the user

![Claude opening a page in its own window and searching there with its own pointer while you type in yours, then you taking its window over and giving it back](media/release-agents.png)

Keep working while an AI agent uses your desktop. Each agent gets its own pointer, keyboard and clipboard. Take over an agent's window at any time and hand it back when you're done. Several agents can work at once without interrupting each other or you.

For shells, `domicile.seats` lists each agent's seat and the windows it holds, hands windows over, and answers an agent that asks for one.

- Commands and MCP tools that act on a window use the focused one, or the one you name with `--window <id>` or `window`. `focus-window`, `hold-window` and `ask-for-window` take the id itself, and MCP `focus_window` takes `id`. Input commands take `--agent <session>` to act as that agent.
- New MCP tools: `browser_text`, `browser_find`, `browser_choose_files`, `browser_drag`, `browser_scroll`, `browser_eval`, `ask_for_window` and `batch`. `browser_eval` runs JavaScript in a window or the shell, with the whole desktop. Browser tools now wait for pages to load and can hold modifier keys.
- `domicile --agents-full-control` lets every agent in with full control, unasked, for a desk nobody can answer the dialog on. Shells read it as `domicile.portals.agentsFullControl` and should show it the whole time.
- Agents read less of a long page and do more on it: `browser_snapshot` takes `interactive`, `depth` and `limit`, `browser_find` a `role`, `browser_text` a `ref`, `browser_navigate` goes back, forward and reloads with `go`, `browser_screenshot` takes an `area`, and `browser_hover` is new.
- An agent that signs in, such as one on the web, goes by the name it signed in with and its site: "Claude (claude.ai)". Remember holds for that sign-in, so one you remembered before asks once more.
- `domicile mcp` finds the desktop without `DOMICILE_SOCK`, so agent apps need no setup, and reconnects when the desktop restarts.
- `domicile call-devtools` sends `Input.synthesizeTapGesture` and `Input.synthesizeScrollGesture`, so an agent or a test can tap and swipe a page made for fingers.
- `domicile debug-pipe` lets a script drive your browser windows over the DevTools Protocol, as Playwright does. `@domicile-desktop/playwright` drives native apps too, and has a test fixture. It's off until you set `agents.debugging` in the config, and it asks for full control first.

[Agents](AGENTS.md) · [Scripting with Playwright](PLAYWRIGHT.md) · [Writing a shell](WRITING-A-SHELL.md#agents-beside-the-user) · [Agent seats](architecture/AGENT-SEATS.md)

### Privacy and ad blocking

The engine protects every website's visitor by default, with a switch for each protection in a browser profile's `protections`:

- Ads, trackers, cookie banners and popups are blocked, using uBlock Origin's lists.
- Other sites' cookies are blocked, and tracking is taken out of links from one site to another.
- A page can't read the device's exact details or its local network address, and is sent Global Privacy Control.

A `<webview>` reports what it blocked and turns blocking and page protections off for a site or a window, so your shell can offer a shield like Brave's.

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
- Chrome's on-device model service and Gemini extensions no longer run, saving about 100 MB of memory, and about 30 MB for each extension in each profile.
- Electron apps' host runs on the engine's own Node instead of Bun, as Electron's main process does, opening VSCodium's window about 0.25 s sooner. [Electron apps](architecture/ELECTRON-APPS.md)
- An install takes about 160 MiB less space: the tools that build Domicile's own shells stay out of it. Building your shell with `domicile` works as before.
- `fonts/inter.css` loads Inter as one face, so text in a new weight or size sets up one font, not seven.
- File reads and writes and process input and output encode and decode base64 natively instead of one byte at a time, so moving megabytes no longer stalls a shell's main thread.

### Package permissions and runtime isolation

Every pull request passes a security gate that refuses code using more than its package's `policy` allows, and holds any change to a policy until it is approved with a signature. At run time, the Electron app host runs each package in its own SES compartment, limited to the same policy.

[Package policy](PACKAGE-POLICY.md) · [Security gate](/tools/security-gate/README.md) · [Runtime sandbox](architecture/RUNTIME-SANDBOX.md)

### Also new

<details>
<summary>Smaller features</summary>

#### Browser windows and extensions

- Reopen a closed browser window, with its history, using `browser.restoreClosed(id)`.
- Hide a part of a site for good with a `<webview>`'s `hideElement(selector, name)`, and bring it back with `showElement(selector)`. [Ads and trackers](SHELL-BROWSER-WINDOWS.md#ads-and-trackers)
- Label a page's links and controls for the keyboard, as Vimium does: `browser.hintTargets(id)` lists them with their places, and `browser.pressTarget(id, ref)` presses one. [Browser windows](SHELL-BROWSER-WINDOWS.md)
- `isShared` says a page shares a browser window, as on a call, and `browser.stopSharing(id)` ends it, so a shell can mark the window and offer to stop. [Browser windows](SHELL-BROWSER-WINDOWS.md#basics)
- A `<webview>`'s `frozen` stops its page drawing while the view keeps its last frame, so an overview or workspace slide animates windows without waking their pages. [Browser windows](SHELL-BROWSER-WINDOWS.md#the-engine-owns-browser-windows)
- `<webview unseen>` marks a page you draw where nobody sees it, such as for an agent on a hidden workspace: the engine draws none of its popups over the desk. [Browser windows](SHELL-BROWSER-WINDOWS.md#the-engine-owns-browser-windows)
- The engine is built on Chromium 162, up from 160.
- An Electron app's message box has an `id`. Give it to `browser.answerMessageBox(id, button, checked, box)`, so a double click can't answer the app's next box. [Message boxes](SHELL-BROWSER-WINDOWS.md#message-boxes)
- The engine downloads Widevine, as Chrome does, so DRM-protected media such as Spotify and Netflix plays.
- `DOMICILE_ENGINE_ARGS=--use-mobile-user-agent` asks sites for their mobile pages, for Linux phones. [Engine flags](RUNNING-A-DESKTOP.md#engine-flags)
- Extensions get `chrome.commands`, context menu items, tab groups and `chrome.debugger` on desk tabs, enough for Claude in Chrome to work. [Extensions](SHELL-EXTENSIONS.md) · [The debugger](architecture/EXTENSIONS.md#the-debugger)
- Extensions can move a tab into a window of its own and between windows (`windows.create({tabId})`, `tabs.move`). A browser window's `extensionWindow` says which it is in. [Tabs an extension moves](SHELL-EXTENSIONS.md#tabs-an-extension-moves)
- The config's `extensions.settings.<id>.commands` gives an extension's commands their keys, or none. `configure_extension` does the same, and `extensions` lists each command with its keys and who holds those it can't have. [Extension settings](architecture/EXTENSIONS.md#settings)
- `domicile.config` makes temporary config changes, and extensions are turned on per profile. [Temporary changes](SETTINGS.md#temporary-changes)
- Load an unpacked extension with `domicile load-extension <directory>`. [`domicile load-extension`](CLI.md#domicile-load-extension-directory)
- `domicile.downloads` drops a finished download once its file is moved, renamed or deleted. [Browser windows](SHELL-BROWSER-WINDOWS.md#downloads)
- A download from an `http://` site asks as a `domicile-prompt` of the kind `file-insecure`: accept it, or the download is canceled. [Other prompts](SHELL-BROWSER-WINDOWS.md#other-prompts)
- Scriptlets that need a trusted list, such as `trusted-set-cookie`, run only for uBlock Origin's own lists. [Ad and tracker blocking](architecture/AD-BLOCKING.md#scriptlets)
- The component library's small controls (`size="sm"`) are 28px tall with 13px text, up from 24px and 12px. [Component library](/platform/sdk/component-library/README.md)
- VSCodium runs on the engine: Electron apps get `original-fs` and `module.registerHooks`, and VSCodium's schemes register from the engine's first start. [Design](architecture/ELECTRON-APPS.md)
- More popular Electron apps run: Altair, Bruno, Cherry Studio, FreeTube, GitHub Desktop, LosslessCut, Podman Desktop, Trilium, Vesktop and others. Preloads get `events`, `timers`, `url`, `Buffer`, `webUtils.getPathForFile` and `executeJavaScript`, pages with Node get `shell`, `clipboard` and their session's preloads, `webSecurity: false` works, web notifications show, and IPC carries dates, maps, sets, errors and bigints. [Design](architecture/ELECTRON-APPS.md)
- An Electron preload's `webFrame.executeJavaScript` runs its script at once, as in Electron, so what the preload awaits runs before the page's own scripts. Vesktop needs that to load Vencord. [Design](architecture/ELECTRON-APPS.md)
- More Electron apps open: an app's main has `SlowBuffer`, `require.main` and a working @electron/remote, and can add to `Reflect`, `JSON` and `Math`. [Design](architecture/ELECTRON-APPS.md)
- Extensions run in editors built on an older VS Code, such as Antigravity: an extension's `import` of `vscode` no longer hangs their extension host on Node 26. [Design](architecture/ELECTRON-APPS.md)
- Draw an extension's right-click menu items and its commands yourself: `extensions.menu`, `runMenuItem`, `commands` and `runCommand`. [Extensions](SHELL-EXTENSIONS.md#commands)
- `view.blockedPopups()` lists the popups a page was refused, and `view.openBlockedPopup(id)` opens one. [Ads and trackers](SHELL-BROWSER-WINDOWS.md#ads-and-trackers)
- `browser.on("memoryShort")` lets your shell choose which hidden windows unload. [Browser windows](SHELL-BROWSER-WINDOWS.md#basics)
- `browser.block_lists`, `block_rules`, `cookie_banner_lists` and `block_in_electron_apps` tune ad blocking in the config. [Privacy](use/BROWSER.md#privacy)

#### Shell building blocks

- `FakeDesktop` is a desktop for your shell's tests in `domicile`'s own names, and it answers calls such as `apps.installed` with what the test says. [Tests](WRITING-A-SHELL.md#tests)
- `domicile-transcribe` turns what the microphone hears into text on this computer, for dictation or a voice assistant of your own. [Speech to text](SPEECH.md)
- A cast can leave the sound out: `casting(domicile).start(backend, target, mode, { silent: true })` sends the picture alone, for a room that hears the desk on its own speaker. [Casting to TVs](CASTING-TO-TVS.md#ux)
- `casting(domicile).resume(backend)` lists the casts that a page before a reload started, so the shell can stop them. A backend of your own supports it with `resume`. [Casting to TVs](CASTING-TO-TVS.md#design)
- `engineCast(domicile.googleCast, mode)` takes the mode an extended desk casts at, such as 720p30 for a host that encodes in software. [Casting to TVs](CASTING-TO-TVS.md#google-cast-in-the-engine)
- `domicile.apps` lists apps, what opens each file type, icons and the terminal, so shells no longer parse desktop entries or icon themes. [Shells reaching the system](SHELL-SYSTEM-ACCESS.md)
- Draw an on-screen keyboard for a touch desk: `keyboard.screen()` hears the focused editor's purpose and text, `keyboard.typeOnScreen()` types into it, and `keyboard.tapOnScreen()` taps a named key. [Text input](architecture/TEXT-INPUT.md#on-screen-keyboard) · [Page API](SHELL-SYSTEM-ACCESS.md#page-api)
- `onPage("displays", …)` puts a shell option, or a group of them, on the page of Settings it goes with. [Options](WRITING-A-SHELL.md#options)
- Query the current pointer position with `domicile.pointer.position()`, and follow it as it moves, at most once a frame, with `domicile.pointer.follow(onMove)`. [Writing a shell](WRITING-A-SHELL.md#focus-follows-the-mouse)
- `@domicile-desktop/sdk-react` adds hooks including `useShellOptions`, `useRequests` and `useNamedIcons`. [With React](WRITING-A-SHELL.md#with-react)
- Shells that grab their own gestures can parse and match bindings with `@domicile-desktop/sdk/gesture-binding`. [The SDK](/platform/sdk/core/README.md)
- The SDK has helpers to grant pointer lock and confinement. [Windows](WRITING-A-SHELL.md#windows)
- Screen recordings can include microphone audio, and `domicile screen-record --display`, `--window` or `--area` records without the picker. [Portals](PORTALS.md#screen-recording)
- `PortalAnswer.ScreenshotMarkedUp(png, copy)` answers a screenshot with a picture the shell drew, such as a pick with marks on it. `ToggleGroup` in the component library picks one of a few options. [Portals](PORTALS.md) · [Component library](/platform/sdk/component-library/README.md)
- `PinnedDialog` in the component library keeps a `ModalDialog` on the screen it opened on and the other screens usable, and `ModalDialog` takes `wide` to cover every screen. `PortalDialogs` takes `visit`, and calls `holdKeyboard` with the dialog's screen. [Portals](PORTALS.md)
- The component library reads right to left: `<Provider direction="rtl">` mirrors every component's layout, motion, arrows and arrow keys. [Component library](/platform/sdk/component-library/README.md)
- App modules follow the desktop's accent color, contrast and reduced motion: `followPortalAppearance(domicile)` from `@domicile-desktop/sdk-component-library/portal-appearance` applies them, and `watchPortalAppearance` from `@domicile-desktop/sdk/portal-appearance` only reads them. Settings and History use it. [Build an app](BUILD-AN-APP.md)
- App modules follow the token overrides in the config's `shell_options.theme`: `followThemeOverrides(domicile, { token })` from `@domicile-desktop/sdk-component-library/theme-overrides` applies them, and `watchThemeOverrides` from `@domicile-desktop/sdk/theme-overrides` only reads them. [Build an app](BUILD-AN-APP.md)
- `SearchField` in the component library searches the page or list it heads. With `hotkey`, `/` and Ctrl+F reach it. [Component library](/platform/sdk/component-library/README.md)
- `TooltipGroup` groups side-by-side tooltips, such as a strip's tabs: once one is open, the next opens at once. [Component library](/platform/sdk/component-library/README.md)
- `useWindowPreview` draws a window that isn't on screen, as manganese's tab cards and screen pickers do. [manganese-portal-dialog](/shells/manganese/portal-dialogs/core/README.md)
- App modules can show pages in a `<webview>`, in storage of their own. `<app>` stays the shell's. [App modules](architecture/APP-MODULES.md#webview)
- `windows.loginForm(appId)` finds the username and password fields of a GTK or Qt app, and `windows.fillLogin(appId, login)` types a login in them, so a shell can fill one from a password manager. [Shells reaching the system](SHELL-SYSTEM-ACCESS.md#page-api)
- A `<webview>`'s `loginForm()` and `fillLogin()` do the same for an Electron app or a page, and `askForLogin()` shows a login form for the user's password manager to fill. [Logins](SHELL-BROWSER-WINDOWS.md#logins)
- `domicile.files.watchDevices(subsystems)` hears the kernel's device changes, such as a battery or a network link, so shells need not poll `/sys`. [Shells reaching the system](SHELL-SYSTEM-ACCESS.md#page-api)
- A `<webview>`'s `nextMatchCount(selector, count)` and `browser.nextMatchCount(id, selector, count)` answer once a count of matches changes, heard as the page changes it, so a shell follows a count without a timer. [Browser windows](SHELL-BROWSER-WINDOWS.md)
- A `<webview>` finds the elements of its page: `elementAt(x, y)` names one with CSS selectors that match it alone, `startPicking()` lets the user pick one with the mouse, and `outline()` follows elements as the page moves. [Page elements](SHELL-BROWSER-WINDOWS.md#page-elements)
- `@domicile-desktop/system-media` reads the MPRIS media players and plays, pauses and skips, on a locked desktop too, so a lock screen shows what plays and controls it. [Lock screen readouts](LOCK.md#lock-screen-readouts)
- `shortcutKey(event)` in `@domicile-desktop/sdk/shortcut-key` is the key to match your page's own shortcuts against, so Ctrl+L is Ctrl+Д on a Russian layout. [SDK](/platform/sdk/core/README.md)
- `@domicile-desktop/manganese-browser` has manganese's address bar, page menus and find bar, for your own shell. [Take its parts](SHELL-FROM-MANGANESE.md#take-its-parts)
- `PortalAnswer.ScreenCast(sources, { microphone, seconds }, silent)` can record the microphone, stop after some seconds, and cast without sound. [Portals](PORTALS.md#screen-recording)
- `bindKeys` commands can complete their arguments with `onComplete`, and act on a window named with `--window` (`window: true`). [Keybindings](WRITING-A-SHELL.md#keybindings)
- A window's `launchedFrom` is the `from` you gave `processes.launch(argv, from)`, so the window can open from there. [Windows](WRITING-A-SHELL.md#windows)
- Mark an element `data-domicile-private` to black it out in `domicile screenshot --hide-private` and agents' screenshots. [`domicile screenshot`](CLI.md#domicile-screenshot---fit-px---area-xywxh---hide-private-file)
- `effects.on("lost")` says when to register a shader effect again. [When the GPU hangs](SHELL-SHADER-EFFECTS.md#when-the-gpu-hangs)

#### The `domicile` command

- Tab completion for bash, zsh, fish, nushell (0.116 or later), elvish and PowerShell, including window ids and your shell's commands. [`domicile completions`](CLI.md#domicile-completions-bashzshfishnushellelvishpowershell)
- `domicile devtools` opens Chrome DevTools on your shell's page or any browser window's, with no port open. [`domicile devtools`](CLI.md#domicile-devtools---window-id---view-view)
- `domicile list-windows` prints the renderer process of browser and app windows, and a shell reads it as a browser window's `pid`. [Browser windows](SHELL-BROWSER-WINDOWS.md#basics)
- `domicile focus-window <id>` focuses browser windows too. [`domicile focus-window`](CLI.md#domicile-focus-window---agent-session-id)
- The control socket lists, sets and resets Chromium's flags (`engine_flags`, `set_engine_flag`, `reset_engine_flags`) and restarts the engine (`restart_engine`). [Settings](SETTINGS.md#how-it-works)
- `domicile open` accepts `domicile://settings/<page>`, `domicile://history`, `domicile://scanner` and `--app <module>#<fragment>`. [The domicile command](CLI.md)
- A display profile can name a virtual monitor (`virtual-<n>`) to place it, so a headless desk is laid out like real monitors, and `domicile configure-display` works there. [Profiles](DISPLAYS.md#profiles)
- `idle.ignore_pointer_motion` keeps a drifting mouse from holding the desktop awake. [`idle`](SHELL-CONFIG.md#idle)
- On Nix, `lib.withoutElectron` installs an Electron app without its bundled Electron, which Domicile never runs, halving VSCodium's size. [Electron apps](architecture/ELECTRON-APPS.md#running-an-app)

</details>

### Breaking changes

#### Shells behave differently

- Key events a script dispatches no longer reach windows. An on-screen keyboard uses `domicile.keyboard.typeOnScreen()` and `tapOnScreen()`. [Page API](SHELL-SYSTEM-ACCESS.md#page-api)
- Your shell's page can't leave `domicile://shell/` or call `window.open`: show a site in a `<webview>`.
- Pages in a `<webview>` lose ads, popups and other sites' cookies, which can break an embedded sign-in. Turn a protection off in a browser profile's `protections`. [Browser profiles](architecture/BROWSER-PROFILES.md#config)
- An extension the user installs starts off in every browser profile: turn it on with `domicile.browser.setExtensionEnabled(profile, id, true)`.
- A page's drag over an `<app>` goes to its window: call `preventDefault()` on `dragenter` and `dragover` to keep it. [Elements](/platform/sdk/core/docs/ELEMENTS.md#app)
- `getUserMedia()` with `chromeMediaSource: "desktop"` works only in Electron apps and for a source an extension had the user pick: use `getDisplayMedia()`. [Permissions](SHELL-BROWSER-WINDOWS.md#permissions)
- `domicile` refuses a config module that exports `shell`, which it ignored: rename it `Shell`. It also refuses a shell that isn't JavaScript or TypeScript, such as an HTML page.
- With no layout in the config, the keyboard is the computer's own, not `us`: set `input.keyboard` to keep `us`. [Keyboard](SHELL-CONFIG.md#keyboard)
- Programs the compositor starts run in the home directory: use absolute paths in commands.
- The `zIndex` tokens `lock`, `modal` and `modalBackdrop` have new values. Use the tokens: a hard-coded 2147483646 now covers the lock.

#### APIs, packages and commands

- An installed Domicile refuses a shell's `postcss.config`. Move it to `css.postcss` in a `vite.config`. [Build config](SHELL-PACKAGING.md#build-config)
- While locked, `keyboard.selectKeymap` picks only from the keymaps in the config file. [The lock](LOCK.md#where-the-lock-is-enforced)
- A shell's page and workers load only from the shell's own files, the user's files and the origins its `package.json` names in `"domicile": { "origins": ["https://api.example.com"] }`. [Network](SHELL-PACKAGING.md#network)
- A `<webview>`'s `favicon` is the icon as a `data:` URL, not its address. [State](SHELL-BROWSER-WINDOWS.md#state-history-loading-address)
- `useWorkspaces()` returns `agents`, `titles` and `shared`; a shell that provides `WorkspacesContext` itself must fill them with `workspacesAgentsAreOn`, `titlesByWorkspace` and `useSharedWorkspaces`. [The top bar](/shells/manganese/shell/docs/TOP-BAR.md#workspaces)
- `@domicile-desktop/react` is now `@domicile-desktop/sdk-react`, and `@domicile-desktop/component-library` is `@domicile-desktop/sdk-component-library`. [Writing a shell](WRITING-A-SHELL.md)
- Moved: `shellBuild` to `@domicile-desktop/sdk-vite`, `PortalDialogs` to `@domicile-desktop/manganese-portal-dialogs`, the agents bar item to `@domicile-desktop/manganese-bar-module-agents`.
- `perDesktop` moved from `@domicile-desktop/react/per-desktop` to `@domicile-desktop/sdk/per-desktop`, `followed-icon-theme` from `@domicile-desktop/manganese-host` to `@domicile-desktop/sdk/followed-icon-theme`, and `usePointerLock` from `@domicile-desktop/manganese-window-management` to `@domicile-desktop/sdk-react/pointer-lock`.
- `SysfsDesktop` moved from `@domicile-desktop/system-audio`, `system-battery` and `system-bluetooth` to `@domicile-desktop/sdk/sysfs`.
- In `@domicile-desktop/sdk/config`, `ThemeMode` is now `Theme` and `Transform` is `DisplayTransform`. In `sdk/config-schema`, `themeModeSchema` is `themeSchema` and `transformSchema` is `displayTransformSchema`.
- `@domicile-desktop/system-apps` no longer reads desktop entries, file types or icon themes itself: use `domicile.apps` in place of its `data-dirs`, `desktop-entry`, `mime-apps`, `openers` and `terminal`. `installedApps`, `appIcons` and `themedIcons` no longer take `dataDirs`, and `installedApp` is gone: find the id in `domicile.apps.installed()`. [Shells reaching the system](SHELL-SYSTEM-ACCESS.md)
- The component library's `useApps` is now `useAppNames`, from `@domicile-desktop/sdk-component-library/useAppNames`.
- In the component library, `RowMotion` takes `rise`, `onArrived`, `onSlid` and `onClosed` in place of `onLeft`, its `leaving` is a `Leaving` object, and `app-host-frames` is gone.
- `@domicile-desktop/sdk-component-library`'s `followReducedMotion` is gone: use `followPortalAppearance`. [Build an app](BUILD-AN-APP.md)
- `@domicile-desktop/manganese-host` is gone: `useRequests`, `useShellOptions` and `domicile-elements` are in `@domicile-desktop/sdk-react`, as `/use-requests`, `/use-shell-options` and `/elements`. [`@domicile-desktop/sdk-react`](/platform/sdk/react/README.md)
- `usePortalRequests(domicile)` takes the desktop, returns `[]` instead of `undefined` before the first push, and gives each request its own `answer`. `PortalDialogs` takes `dialogs` to replace individual dialogs. [Choosing dialogs](PORTALS.md#choosing-dialogs)
- Shells using the component library's preset or manganese's Panda config need Panda CSS 2. [Shell packaging](SHELL-PACKAGING.md#panda-with-manganeses-tokens)
- A shell Domicile builds no longer compiles Stylus, or Sass with the `sass` package: use `sass-embedded` or `less`. [Shell packaging](SHELL-PACKAGING.md)
- `close-window`, `kill-window`, `accessibility` and `accessibility-act` take `--window <id>` instead of a positional argument, and MCP `close_window` takes `window`. An agent's `send_shell` now refuses commands that act on the whole desk, except those your shell marks `agent: true`. [The domicile command](CLI.md#a-window-by-its-id-or-the-focus)
- The engine now handles extensions' keyboard shortcuts; reserve your shell's with `extensions.reserveKeys()`. [Commands](SHELL-EXTENSIONS.md#commands)
- `domicile.extensions.setEnabled` is gone: use `domicile.browser.setExtensionEnabled(profile, id, on)`. [Settings](SETTINGS.md#temporary-changes)
- `domicile.pointer.warp` requires an `onlyOver` list of boxes. [Writing a shell](WRITING-A-SHELL.md#focus-follows-the-mouse)
- D-Bus names moved to `com.domicile_desktop.*`. [Casting to TVs](CASTING-TO-TVS.md)
- `@domicile-desktop/system-audio`'s `Timing` requires `reopenMaxMs`.
- `domicile devtools <window> <method>` is now `domicile call-devtools --window <id> <method>`; `domicile devtools` opens the user's DevTools. [`domicile call-devtools`](CLI.md#domicile-call-devtools---agent-session---window-id---view-view-method-params)
- Package repositories and the Nix cache are signed with a new key: get it before you update. [How](use/RELEASE-NOTES.md#before-you-update)
- `@domicile-desktop/sdk-react`'s `watchPresence` is gone: use `followDevices`, which rereads only when the kernel reports a change.
- `FakeDomicileHost` (`@domicile-desktop/sdk/fake-host`) is gone: test with `FakeDesktop`, whose names and values are `domicile`'s own; `<FakeDomicile fake>` takes one too. `@domicile-desktop/system-backlight`'s `answerSystemCalls` is `answerBacklight`. [Tests](WRITING-A-SHELL.md#tests)
- `@domicile-desktop/manganese-notifications`' `Inbox.Window` `countUnread` gets `nextMatchCount(selector, count)` instead of `countMatches(selector)`.
- `@domicile-desktop/system-backlight`'s `watchBrightness` needs `files.watchDevices` instead of `processes.spawn`: it no longer runs `udevadm`.
- `@domicile-desktop/system-network`'s `watchInterfaces` and `watchAddresses` no longer take an interval: they reread when the kernel reports a change.
- `domicile mcp --relay <host>:<port>` dials the relay over TLS and checks its certificate; for one in plain TCP, use `tcp://<host>:<port>`. [Through the relay](CLI.md#through-the-relay)
- `PanelHeader` no longer takes `titleId`: a `Popover` takes its name from its `title`, its new `label`, or its first `Panel`'s heading.
- A `CastBackend` says `capturesOutput`, and its `send` also gets the cast's options and output. A `MiracastDesktop` needs `session`. [Casting to TVs](CASTING-TO-TVS.md#design)
- Many hooks, props and helpers in manganese's packages changed: if your shell imports them, type-check it to find what to move.
- A press on your shell moves the keyboard focus only onto a text field, an editable region, an `<app>`, or an element marked `domicile-focus="takes"`; a press on the background, a button or a toolbar leaves it where it was, and `domicile-focus-release-requested` fires only for a press on something that takes it and can no longer be canceled: a decoration that must keep a window's keys is marked `domicile-focus="keeps"`. `domicile-focus="keeps"` stops an element taking it. What is drawn on top where the press lands decides, so a press on a menu drawn over a window or a field gives neither the keys. [Writing a shell](WRITING-A-SHELL.md)
- The engine sends a window's keys, not your shell's page: your page hears no `keydown` for a key a window gets, so `preventDefault` can't keep it from the window. A chord your shell grabs still comes first, as `shortcut`, and `domicile-key-delivered` still fires on the window's `<app>`. Listen for `modifierschanged` to know which modifiers are held.

### Fixes

<details>
<summary>Every fix</summary>

- A plain JavaScript shell that imports a missing file says which one, as a TypeScript shell does, instead of naming the shell itself.
- A chord bound to no action, such as a helper that was not called, is logged and left out. It turned off `domicile send-shell` and `domicile list-bindings`. [Keybindings](WRITING-A-SHELL.md#keybindings)
- `fireGlobalShortcuts` gives applications' chords back while the desktop is locked, so a plain key one holds can be typed in the passphrase. It takes `session` too. [Global shortcuts](PORTALS.md)
- A React shell that throws while first drawn is refused, as one in plain JavaScript is: `domicile load-shell` prints the error and goes back to the shell before, instead of leaving an error screen with no windows or keys. [`mount`](WRITING-A-SHELL.md#with-react)
- A cast that extends the desk onto a Google Cast TV keeps running: the SDK answers the second ScreenCast request Chrome's mirroring makes, whose refusal ended every such cast two seconds in. [Casting to TVs](CASTING-TO-TVS.md#google-cast-in-the-engine)
- Screen capture works from the first login: OBS and other apps that ask for a cursor mode no longer get "Unavailable cursor mode" when the portal frontend started before the desktop. [Portals](PORTALS.md#key-decisions)
- On a desktop that composites on the CPU, windows in XRGB, such as Qt apps and software-rendered GL, show their real colors instead of red and blue swapped. [Window compositing](architecture/WINDOW-COMPOSITING.md#wl_shm-clients-on-the-cpu)
- A shell or config module that doesn't build says why, with the file and line.
- A shell's error with a stack trace reaches `domicile logs`; it was dropped. [Logging](LOGGING.md)
- An `async` `Shell` that fails says why on the screen instead of leaving it blank, and `on("typo", …)` names the events there are. [Writing a shell](WRITING-A-SHELL.md#the-connection)
- Your editor shows docs for every call on `domicile`; `apps`, `files` and some of `windows` and `session` had none. [The SDK](/platform/sdk/core/README.md)
- The SDK's packages load in Node and type-check under TypeScript's `nodenext`, so Vite and Vitest work there, not only under Bun. [Packaging a shell](SHELL-PACKAGING.md#bundling)
- A call given an argument of the wrong type, such as `processes.run("ls")`, fails `SystemErrorKind.InvalidInput` with what is wrong; it never settled before. `shell.links` fails for `http`, `https`, `file` and `domicile`, whose links never came. [System access](SHELL-SYSTEM-ACCESS.md#page-api)
- `<app frame={window.frame}>` and `element.frame` type-check, as the docs use them. [Elements](/platform/sdk/core/docs/ELEMENTS.md)
- Presses and drags with Meta held always reach your shell's page, never a `<webview>`. [Elements](/platform/sdk/core/docs/ELEMENTS.md)
- Processes the compositor starts run in their own session, so one prompting on the tty can no longer stop the desktop. [Shells reaching the system](SHELL-SYSTEM-ACCESS.md#page-api)
- `addEventListener` types an `<app>`'s events, such as `APP_FOCUS_REQUESTED_EVENT`, with their `detail`: no cast needed. [Focus](WRITING-A-SHELL.md#a-click-on-a-window)
- OBS and `wf-recorder` can record the screen, and window screenshots include subsurfaces, such as Firefox's content.
- A window screenshot of an Android app under Waydroid shows the app at the pixels it draws.
- Windows using `wp_single_pixel_buffer_v1` now render correctly. [Window compositing](architecture/WINDOW-COMPOSITING.md#single-pixel-buffers)
- Touchscreens that report only multitouch axes, such as the Fairphone 4's, now work.
- A desktop on a second tty hands the session back to the compositor on the first when it exits.
- A shell that connects while the desktop's state changes no longer misses the change.
- A shell that stops reading a program's output still hears when the program ends.
- `domicile-open-url`, which apps in the desktop run as `BROWSER`, says why and exits with an error when the desktop refuses an address, instead of exiting 0.
- Keybindings fire from every key that produces their keysym, such as a headset's play button.
- `domicile accessibility` and the `app_snapshot` MCP tool never show what's typed in a GTK 4 or Qt password field. [`domicile accessibility`](CLI.md)
- `domicile type` types characters behind AltGr or a dead key, such as `@` and `~` on a Swedish keymap, holding Left Shift and Right Alt as a hand does.
- Popovers now fit within the available screen space and animate height changes correctly.
- `Drilldown` moves focus into the detail it opens and back to what opened it, instead of dropping it.
- Pages get `pagehide` and `unload` at logout, poweroff and reboot, so apps can save their work.
- Electron apps' `webContents.focus()` and logind sleep and shutdown signals work. [Electron apps](architecture/ELECTRON-APPS.md)
- The frames an Electron app's `frame-created` gives take listeners, as `frame.once("dom-ready", …)`, instead of throwing. [Electron apps](architecture/ELECTRON-APPS.md)
- An app module's page that the shell lets use a camera or microphone sees each device's id and name in `enumerateDevices()`, so it can switch cameras.
- A monitor unplugged on a tty leaves the display list before any other change, so your shell never sees a monitor with no name in its place.
- Removing several virtual monitors at once no longer crashes the compositor.
- The error screen of a shell that doesn't build has no color codes in it when you start Domicile from a terminal.
- `domicile dev` keeps updating your shell after 30 seconds, after an edit to its `.env`, once you fix an edit that broke its entry, and once you fix an import that was broken when it started. [Hot module replacement](WRITING-A-SHELL.md#hot-module-replacement)
- Saving a config module no longer replaces the shell you put on with `domicile dev` or `domicile load-shell`. [Reloading](SHELL-CONFIG.md#reloading)
- A command your shell's `onCommand` throws on fails with the reason, and your shell still hears the next. One throw stopped every later `domicile send-shell`.
- A shell that exports `options` builds when it imports a file's address or text, such as `./later.css?url`, without a Vite config.
- A shell that exports `options` builds when it imports a CSS module's classes by name, such as `import { desk } from "./desk.module.css"`.
- A built shell finds the images and fonts its CSS names, a lazy `import()` of a module with its own CSS loads, and source maps have the right lines. [Shell packaging](SHELL-PACKAGING.md)
- A stylesheet your shell imports with `?url`, to link when it wants it, stays a file of its own. It was applied from the start, and its address led nowhere.
- Starting a shell no longer moves packages from `devDependencies` to another version, or refuses imports only Vite resolves, such as `./x.js` for `x.ts`, `?raw`, `@/…` aliases and virtual modules. An edit in `public/`, to a file its CSS or a worker's URL names, or to one reached by an alias or `import.meta.glob`, now rebuilds it. [Shell packaging](SHELL-PACKAGING.md)
- `domicile screenshot --hide-private` writes its file once the picture is finished, and leaves none when it fails. It no longer needs `--fit`.
- In the component library, a `Field`'s error no longer takes focus from the control being typed in, a disabled or read-only `Input` or `Textarea` has no clear button, `Menu` items answer their mnemonics, a `Switch`'s label works with an `id` of your own, and `Autocomplete` takes `defaultValue`.
- A built shell keeps the `zIndex` tokens `lock`, `modal` and `modalBackdrop` apart.
- Fixed engine crashes on an agent's fullscreen request, DevTools auto-attach, and extensions asking for a page's language.
- On a tty, `--enable-native-gpu-memory-buffers` no longer hangs the GPU process until its watchdog kills it every 30 seconds, and casting to a TV with it no longer restarts every 16 seconds. [GPU flags](RUNNING-A-DESKTOP.md#gpu-flags)
- A compositor restarted right after a crash waits for the engine to listen again, instead of sometimes failing to start. [Engine fork](architecture/ENGINE-FORK.md#a-compositor-restart)
- Editing a file your shell's CSS names with `@import` or `url()` builds the shell again, and a build that failed is never loaded from the cache. Builds no longer leave `domicile-config-*` directories in `/tmp`.
- Editing a file your config module reaches by a `tsconfig` path, a `package.json` `imports` name or `import "."` applies the change. The old values stayed, even after a restart.
- Under low memory the kernel kills pages before your shell, so running out of memory no longer restarts the desktop. Pages keep Chrome's OOM score; `renderProcessGone` and `reload()` recover them.
- `domicile.files.write` keeps a symlink and the file's permissions, instead of replacing the link with a file others can read.
- A saved screen-share choice now belongs to the app it was granted to, instead of being shared across apps. Each app with a saved choice is asked to pick once more after you update.
- A keybinding with a key name that doesn't exist, such as `Super+Retrun`, is logged with its chord, and with the name you meant if only its case is wrong. [Keybindings](WRITING-A-SHELL.md#keybindings)
- A `focus()` your shell calls while a `<webview>` or window takes the focus stays: the page's own focus no longer takes it back. [Focus](WRITING-A-SHELL.md#a-click-on-a-window)
- `loginForm()` and `fillLogin()` find a sign-in form built from web components. [Elements](/platform/sdk/core/docs/ELEMENTS.md)
- `fillLogin()` fills a username only in the password's own form, so it no longer types it in a page's search box. [Elements](/platform/sdk/core/docs/ELEMENTS.md)
- A picture-in-picture video's `position` is where the video is when you read it, not where it was when its page last reported.
- A window whose states your shell never sets fills its `<app>` box. [Window states](WRITING-A-SHELL.md#window-states)
- Sharing or recording a large monitor with an app that can't take frames on the GPU no longer holds up the desktop: the compositor reads and copies those frames beside its main thread.

</details>

Special thanks to: [ploug](https://github.com/ploug), [mecattaf](https://github.com/mecattaf), [Lillecarl](https://github.com/Lillecarl), [yanbab](https://github.com/yanbab) & [gettbitgirl](https://github.com/gettbitgirl)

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

<details>
<summary>Smaller features</summary>

- A local shell can name its prebuilt module in `package.json` as a package does, `"domicile": { "shell": "dist/shell.js" }`, and `domicile ./my-desktop` serves it without a build. [Distributing](SHELL-PACKAGING.md#distributing) · [#2468](https://github.com/cprussin/domicile/issues/2468)
- `domicile.shell.links(["mailto"])` claims a scheme's links: `domicile open`, apps' links (`xdg-open`, `xdg-email`), pages' `mailto:` links and the Email portal hand them to the shell instead of an app. [Links](WRITING-A-SHELL.md#links)
- `clipboard.remove(id)` drops a clipboard history entry; removing the `current` one empties the clipboard. [System access](SHELL-SYSTEM-ACCESS.md)
- Electron apps get `webContents.debugger`, on a DevTools client of their own, and `takeHeapSnapshot`, `savePage` as MHTML, `insertText`, `stop`, `scrollToTop`, `getPrintersAsync`, `setImageAnimationPolicy`, `setWebRTCUDPPortRange`, `forcefullyCrashRenderer`, `saveVideoFrameAs` and `collectJavaScriptCallStack`. [Page calls](architecture/ELECTRON-APPS.md#page-calls)
- Electron apps control their pages, with `insertCSS`, `executeJavaScriptInIsolatedWorld`, `capturePage`, `printToPDF`, device emulation and frame subscription, and their windows have parents, modals and `setEnabled`. [Page calls](architecture/ELECTRON-APPS.md#page-calls)
- Spell checking in pages and Electron apps, in the languages of `spellcheck`. A context menu event over a misspelling carries `misspelledWord`, `spellingSuggestions` and `replaceMisspelling()`, and runs `add-to-dictionary`. [`spellcheck`](SHELL-CONFIG.md#spelling) · [Context menus](SHELL-BROWSER-WINDOWS.md#the-keyboard)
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

</details>

### Breaking changes

- Off a terminal, `domicile` no longer prints a `DOMICILE_SOCK=` line of its own: read the socket off the end of the `domicile is up.` line. [Logs](LOGGING.md#what-they-say)
- `extensions.settings.<id>.private` and the SDK's `inPrivate` are gone: a private profile's extensions say what runs there. [Private browsing](SHELL-BROWSER-WINDOWS.md#private-browsing) · [#2237](https://github.com/cprussin/domicile/pull/2237)
- `domicile pointer` no longer takes `press` and `release`: use `domicile drag`. Manganese's `exec` command is gone: `exec()` builds Domicile's `KeyAction.Exec`, and agents call `exec` instead of `send_shell ["exec", …]`.
- `session.idleWarnings` and `idle.warn_before_seconds` are gone: use `session.idleAfter`. [Idle after a time](SHELL-IDLE-AND-LOCK.md#idle-after-a-time) · [#2073](https://github.com/cprussin/domicile/pull/2073)

### Fixes

<details>
<summary>Every fix</summary>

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

</details>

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
