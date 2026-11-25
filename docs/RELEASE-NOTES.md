# Release notes

What's new for shells and apps built on Domicile, in each release. What's new
in the manganese desktop is in
[manganese's release notes](use/RELEASE-NOTES.md).

## 1.4.0

_Unreleased_

### Shader effects

![Windows closing in smoke, cloth and a swarm, and workspaces on a cube, all drawn by shader effects in the example shell](media/release-effects.png)

Draw your own SkSL shaders over any element, including closing windows: register one with `domicile.effects.register()`, then use it in `filter: domicile-shader(…)`.

[Shader effects](SHELL-SHADER-EFFECTS.md) · [`example-shell-effects`](/examples/shells/effects) · [Design](architecture/MOTION.md#shader-primitive)

### Agents work beside the user

Each agent gets its own pointer, keyboard and clipboard, in native and browser windows alike, so it never moves the user's pointer, focus or typing. Your shell sees agents' seats and hands windows back and forth with `domicile.seats`. Agents also get shorter, faster answers, run several tools in one call with `batch`, and let go of the desktop after two idle minutes. A browser window an agent works in runs as shown, so your shell can keep it on a workspace the user isn't watching; lay it out there, as for a capture, or the agent's clicks at its page's elements miss ([Browser windows](SHELL-BROWSER-WINDOWS.md)).

`domicile devtools` also sends `Input.synthesizeTapGesture` and `Input.synthesizeScrollGesture`, so an agent or a test can tap and swipe a page made for fingers.

[Agents](AGENTS.md) · [Writing a shell](WRITING-A-SHELL.md#agents-beside-the-user) · [Agent seats](architecture/AGENT-SEATS.md)

### Also new

- The component library's preset adds color tokens `accentTint`, `fillSelected`, `fillSubtle`, `fillOverPhotoOn`, `glass`, `glassEdge`, `glassSheen` and `onPhotoInverse`, and the font sizes `overline`, which `panelOverline` uses, and `badge`. Its components draw these and its other tokens in place of inline values, so a theme that changes a token changes them. Near-duplicate values are unified on one token, so some fills shift slightly: hover and selection fills follow the element's text color, accent washes are 16%, toast borders are `glassEdge` and the file picker's panel is `glass`. [Styling](guidelines/STYLING.md#colors--derive-dont-add)
- Manganese's tab face reads six tokens from its window-management Panda preset: `radii.tabTop`, `radii.tabBottom`, `spacing.tabInset`, `spacing.tabGap`, `colors.tabOpen` and `colors.tabHiddenTitle`. Their defaults draw manganese's own tab; a theme changes the corners, stands the tab clear of the strip, or sets the open tab's fill. [Tab face tokens](/shells/manganese/window-management/docs/WINDOW-MANAGEMENT.md#tab-face-tokens)
- `option.theme(label)` declares token overrides as a shell option, and `applyThemeOverrides` (`@domicile-desktop/sdk-component-library/appearance`) applies them over the shell's Panda tokens at run time, in one unlayered stylesheet. Manganese takes them as `runManganese({ theme })` and `shell_options.theme`. [Theming](guidelines/STYLING.md#theming)
- The shell's own screen recording records a microphone: `PortalAnswer.ScreenCast(sources, microphone)` (`microphone` on the wire, its PipeWire `node` or none for the default, and `own_track`), mixed into the sound or as a second Opus track. An application's cast refuses one. `<PortalDialogs microphones>` and `PortalDialogProps.microphones` list what the dialog offers; manganese passes the sound panel's inputs. [Portals](PORTALS.md#screen-recording)
- The engine reads `--use-mobile-user-agent` on Linux, as Chromium does on Android: sites see "Mobile" in the User-Agent and `Sec-CH-UA-Mobile: ?1`, so a Linux phone gets their mobile pages. The platform they see stays Linux.
- The engine is built with Widevine, so Spotify, Netflix and other DRM-protected media play: the component updater fetches Google's CDM into the profile, as Chrome's does. The CDM is not part of the engine.
- `browser.restoreClosed(id)` (`domicile.restoreClosedBrowserWindow`) opens a closed browser window again, as a new window in its profile, partition and app with its back and forward history, once. Manganese's `reopen` command, on Meta+Shift+T, uses it to bring back browser and app windows where they were. [Browser windows](SHELL-BROWSER-WINDOWS.md)
- The Electron app host runs each file of Domicile's packages, and each dependency, in its own [SES](https://github.com/endojs/endo/tree/master/packages/ses) compartment, with JavaScript's built-ins frozen, Electron apps' code included: an app that adds to or replaces a built-in's members (`Array.prototype.x = …`) fails. Each use a compartment's policy doesn't grant is reported (`domicile-sandbox: report:`), and next refused. The host's objects (`Buffer`, `URL`, built-in modules, their prototypes) pass to each compartment through one membrane: a compartment changing one, subscribing to a diagnostics channel or making an async hook counts as `eval`, since it would reach every other compartment's; `Buffer` and `util.inspect` are frozen, and binary data handed to the host can't gain members. A package's policy grants the dependencies its processes load what they may use, in `dependencies`. [Runtime sandbox](architecture/RUNTIME-SANDBOX.md) · [Package policy](PACKAGE-POLICY.md#dependencies)
- On Nix, `lib.withoutElectron` installs an Electron app for `electron.apps` without the Electron it bundles, which Domicile never runs: `(domicile.lib.withoutElectron pkgs) { package = pkgs.vscodium; program = "lib/vscode/codium"; keep = [ "bin" ]; }` drops VSCodium's install from 584 MiB to 290. [Electron apps](architecture/ELECTRON-APPS.md#running-an-app)
- `@domicile-desktop/sdk-vite`'s `shellBuild` writes `policies.json` beside the module: each bundled module's package and what that package may use, for the coming runtime loader. A module no package owns fails the build. `@domicile-desktop/sdk/policy-schema` builds the schema of a package's `policy` from the caller's zod. [Package policy](PACKAGE-POLICY.md#at-run-time)
- A seat's `holds` lists every window its agent used, by its seat or by ref, until it leaves or the window closes, not only the one its pointer or keyboard is in, so a shell that marks `holds` marks every window an agent drives. The MCP server's `browser_` and `app_` acts hold their window first with `domicile hold-window --agent`. [Agent seats](architecture/AGENT-SEATS.md)
- `@domicile-desktop/system-network/across-locks` exports `watchAcrossLocks`, which the React hooks use, so a shell on another framework can start its network watches again at unlock. The compositor refuses the network service's calls while the desktop is locked, and a refused read is retried only at the service's next change. [system-network](/platform/system/network/README.md#across-locks)
- An agent refused a window the user is in asks for it with `ask_for_window` (`domicile ask-for-window`), saying why. A seat's `asking` names the window and why; the shell shows it and answers with `domicile.seats.answer(seatId, appId, handOver)`, moving the user's keyboard off the window before it hands it over. [Writing a shell](WRITING-A-SHELL.md#agents-beside-the-user) · [Agents](AGENTS.md)
- `domicile` commands, `domicile mcp` among them, find the desktop without `DOMICILE_SOCK` when it is the only one answering in `$XDG_RUNTIME_DIR`, or in the user's `/run/user/<uid>` when that is unset too, so an agent's app that starts its servers with a trimmed environment, as Codex does, needs no setup. With several desktops running they still ask for it. [The domicile command](CLI.md)
- `domicile mcp` follows a desktop restarted under it: when its socket stops answering, its tools drive the one desktop that answers, and the user is asked to let the agent in there. With several running, `ask_to_use_desktop` takes the `desktop` to use. [`domicile mcp`](CLI.md#domicile-mcp)
- Agents read a page's words with `browser_text`, plain text a fraction of `browser_snapshot`'s size, with what a page lays out inline, such as a footnote's brackets, kept on its line, cut at 40,000 characters and read on with `from`. `browser_snapshot` is cut at 40,000 bytes too, so Claude Code reads either in one go rather than saving it to a file, and marks invalid fields. Agents are told to load a site's search address rather than type into its search box. `browser_find` finds one fact, link or field on a long page by its words: up to 20 lines, each an element with a little of its text and its ref. [The domicile command](CLI.md#domicile-mcp)
- Agents' browser tools wait for pages to load: `open` answers once its page loads, with the window's id and title, and `browser_navigate`, a `browser_snapshot` and the read after an act, in a `batch` too, wait for the page. `close_window` and `domicile close-window` close browser windows. `browser_type` fills date and time fields, and `browser_snapshot` reads on past its 1,500-element cut with `from`, or reads one part with `ref`. The engine's `devtools` adds `Domicile.loading` and `Domicile.close`. [The domicile command](CLI.md#domicile-mcp)
- A `<webview>` tells the shell how its page blocks ads and trackers and how many requests it blocked (`privacySite`, `blockAdsAndTrackers`, `blockAdsAndTrackersSetFor`, `blockedCount`), and turns blocking off or to strict for the page's site or its window with `setBlockAdsAndTrackers`, for a shield like Brave's. Each protection beside it, hiding device details, removing tracking from links and hiding cookie banners, turns on or off the same way with `setPrivacyProtection`, and reads back with `privacyProtections()` and `privacyProtectionsSetFor()`. [Ads and trackers](SHELL-BROWSER-WINDOWS.md#ads-and-trackers)
- Each browser profile has `protections`: ad and tracker blocking (`standard`, `strict` or `off`), third-party cookie blocking, Global Privacy Control and hiding the local IP address from WebRTC, all on unless the config turns one off. The engine blocks with adblock-rust and `browser.block_lists`, the lists uBlock Origin turns on by default unless set (EasyList, EasyPrivacy, Peter Lowe's list and uBlock Origin's filters, Privacy, Badware risks, Quick fixes and Unbreak; Peter Lowe's, a hosts list, only blocks hosts, as a list whose address ends in `#hosts-only` does), plus `browser.block_rules`; `protections.hide_cookie_banners` hides cookie banners with `browser.cookie_banner_lists`, the EasyList Cookie List and uBlock Origin's cookie notices unless set; and the lists' `##+js(...)` rules run the scriptlets `browser.scriptlet_resources` names, uBlock Origin's unless set, in the page before its own scripts. The lists' `$redirect` rules answer with the stand-ins in the same file, their `$removeparam` and `$csp` rules apply too, a server's redirect to a blocked address is blocked, a tracker hidden behind a site's own subdomain by a CNAME is found and blocked, and each list is fetched again as often as its `! Expires:` says. Procedural filters (`:has-text()`, `:upward()`, `:remove()`, `:style()`) apply with Brave's own script, in an isolated world. `browser.block_in_electron_apps` blocks in Electron apps' pages too, in Standard. The SDK's config types and schema have them. [Browser profiles](architecture/BROWSER-PROFILES.md#config) · [Ad and tracker blocking](architecture/AD-BLOCKING.md)
- `protections.block_popups` blocks a website page's popups, as Chrome, Brave and uBlock Origin do: a window opened without a click, one the lists' `$popup` rules name, an opener leaving for an ad the lists' `$popunder` rules name, and a hidden page leaving for another site right after it opened a window. A `<webview>` lists each with `blockedPopups()` and opens one after all with `openBlockedPopup(id)`, and `blockPopups` turns on or off for a site or a window with `setPrivacyProtection`. [Ads and trackers](SHELL-BROWSER-WINDOWS.md#ads-and-trackers) · [Popups](architecture/AD-BLOCKING.md#popups)
- Shader effects can draw through a mesh, sample images, take per-element arrays and draw past the element's bounds. A closed window's last frame stays while its `<app>` does, and windows say where they came from with `launchedFrom` and `opener`. [Shader effects](SHELL-SHADER-EFFECTS.md)
- `domicile.apps` lists the desk's applications with the argv each starts with, names what opens a file the way `domicile open` picks, reads `mimeapps.list`'s defaults, names and draws app IDs (`names`), finds icons by name with the tray's lookup (`icons`), and names the desk's terminal (`terminal`), so a shell's launcher, "Open with" and dialogs no longer parse desktop entries or icon themes themselves. `@domicile-desktop/system-apps` uses them, and drops its own `desktop-entry`, `mime-apps`, `openers`, `data-dirs` and `terminal`. A tray item's icon with no plain version falls back to its `-symbolic` one, as menus' do. [Shells reaching the system](SHELL-SYSTEM-ACCESS.md)
- `domicile.pointer.position()` says where the pointer is, in page coordinates, over a browser window's page too, so a shell can show something at the pointer. `domicile.pointer.follow(onMove)` keeps it there as the pointer moves, at most once per frame. [Writing a shell](WRITING-A-SHELL.md#focus-follows-the-mouse)
- `domicile open --app <module>#<fragment>` opens an app module at that fragment, for the app to read as `location.hash`, and `domicile-settings <page>` opens Settings on a page, such as `privacy`. [The domicile command](CLI.md) · [App modules](architecture/APP-MODULES.md#windows)
- `domicile pointer`, `drag`, `scroll`, `key`, `type`, `focus-window`, `exec` and `open` take `--agent <session>`. `domicile list-windows` adds `held_by`, and `domicile idle-time --json` adds `local_seconds`. [The domicile command](CLI.md)
- `domicile load-extension <directory>` loads or reloads an unpacked extension in every browser profile. [`domicile load-extension`](CLI.md#domicile-load-extension-directory)
- Agents answer the file choosers their presses open: `devtools` methods `Domicile.fileChooser` and `Domicile.chooseFiles`, and the MCP server's `browser_choose_files`. [Agents](AGENTS.md) · [Agent seats](architecture/AGENT-SEATS.md#file-choosers)
- Pages no `<webview>` shows are unloaded while the computer is short of memory, and load again when they are shown. A window has `isDiscarded`, and `browser.discard(id)` unloads one by hand. [Browser windows](SHELL-BROWSER-WINDOWS.md)
- A shell command an agent sends names the agent: `onCommand(args, window, agent)`, and `ShellCommandHelp.agent` marks a command an agent runs on its own desk, such as choosing the workspace its windows open on. An agent's `send-shell` with its keyboard in no window reaches only a page with such a command. [Writing a shell](WRITING-A-SHELL.md#agents-beside-the-user)
- `domicile open --agent <session> <url>` opens a browser window held by the agent's seat (seat `agent-<session>`); the engine's `open_url` takes `"agent"` and answers with the window. [Browser windows](SHELL-BROWSER-WINDOWS.md) · [`domicile open`](CLI.md#domicile-open)
- `domicile list-windows` and the MCP server's `list_windows` give a browser window `focused` and its page's `size`, from the engine's new `browser_windows` command. [`domicile list-windows`](CLI.md#domicile-list-windows---json)
- Extensions' keys and menus: `extensions.commands` and `runCommand()` run `chrome.commands`, `extensions.menu()` has an action's `chrome.contextMenus` items, and a page's context menu event carries `extensionItems`. [Commands](SHELL-EXTENSIONS.md#commands) · [Menus](SHELL-EXTENSIONS.md#menus)
- `domicile.config` makes temporary changes to the config, which last until the desktop restarts or the file changes that setting: `setOverride`, `resetOverrides` and `overrides`, each change with what the file has under it. An extension's site and file access are the same in every browser profile, and one the user installs starts off in every profile, for your shell to ask which profiles it goes on in. [Temporary changes](SETTINGS.md#temporary-changes) · [Extensions](architecture/EXTENSIONS.md)
- An agent's `devtools` `Page.captureScreenshot` of a window nobody draws, such as one on another workspace, lists the window as captured (`isCaptured`) until it answers, so a shell that lays out captured windows gets the agent its picture. Manganese lays a captured window on another workspace out under the wallpaper, as it does a tab behind another. [Agent seats](architecture/AGENT-SEATS.md#browser-windows-at-desk-positions)
- `domicile devtools --agent <session>` sends a method as that agent's input, so what the page copies and pastes goes to the agent's clipboard; the engine's `devtools` command takes `"agent"`. [`domicile devtools`](CLI.md)
- A shell command that acts on a window takes `--window <id>` after its first word, `domicile send-shell move --window <id> right`, and runs on that window, not the user's focus. An agent's `send_shell` takes one for a window it holds and runs at once, so an agent can move its own window to another workspace. Mark such commands `window: true` in `bindKeys`' `commands`, which `list-shell-commands` shows; `onCommand` gets the window as its second argument. [`domicile send-shell`](CLI.md#domicile-send-shell---agent-session-word) · [Writing a shell](WRITING-A-SHELL.md)
- Every `domicile` command that acts on a window takes `--window <id>`, and every MCP tool that does takes `window`: `close-window`, `kill-window`, `key`, `type`, `accessibility`, `accessibility-act` and `devtools`. Left out, they act on the window the keyboard is in, and with `--agent`, on the one the agent's own keyboard is in. `domicile list-windows` adds `focused_by`. Manganese runs any command on a window, such as `floating toggle` or `kill`, on the window its `--window` names. [A window by its id, or the focus](CLI.md#a-window-by-its-id-or-the-focus)
- Tab completion for `domicile` in bash, zsh, fish, nushell, elvish and PowerShell, installed by the flake and the packages. It completes window ids, displays, agents and the running shell's `send-shell` commands from their usages; name a window id `<window>` in a usage to have it completed, and offer your own values, such as workspace names, from `bindKeys`' `onComplete`. [`domicile completions`](CLI.md#domicile-completions-bashzshfishnushellelvishpowershell)
- `idle.ignore_pointer_motion` keeps a drifting mouse from holding the desktop awake. [`idle`](SHELL-CONFIG.md#idle)
- `@domicile-desktop/system-media` reads the MPRIS media players, keeps them current, and plays, pauses and skips, on a locked desktop too, so a lock screen shows what plays and controls it. [Lock screen readouts](LOCK.md#lock-screen-readouts)
- Pointer lock and confinement come with the SDK: `followPointerLock` (`@domicile-desktop/sdk/pointer-lock`) and `usePointerLock`, `usePointerConfinement` (`@domicile-desktop/sdk-react`) grant them to the window with the keyboard, and the simple shell uses them. [Windows](WRITING-A-SHELL.md#windows)
- The simple shell asks for the passphrase on a locked desktop, and a conformance test names what it answers of each ask the SDK lists (`PortalKind`, `WindowRequestKind`, the host's events, `PointerConstraint` from `@domicile-desktop/sdk/pointer-constraint`, and a `<webview>`'s asks). [`shell-simple`](/shells/simple)
- `@domicile-desktop/sdk-react` has `useShellOptions` for your shell's options, `useRequests` for requests to a system service, `useNamedIcons` and `sharedIconTheme` for icons by name, `watchHost` to follow an attribute outside React, `useProvided` for a context that must be set, and `superseded` for a `searchFiles` call a newer one replaced. [With React](WRITING-A-SHELL.md#with-react)
- Extensions can group tabs: `tabs.group`, `tabs.ungroup`, `tabGroups.get`, `query` and `update`, and `tabs.query({groupId})`, so Claude in Chrome runs on a desk. Your shell is not told of groups yet. [Extensions](SHELL-EXTENSIONS.md)
- A shell that grabs its own chords binds gestures with the grammar `bindKeys` uses: `@domicile-desktop/sdk/gesture-binding` parses `swipe:4:left` or `edge:bottom`, says what to grab, follows a gesture's phases and picks the binding it fits, and `@domicile-desktop/sdk/desktop/gestures` has the types. [Gestures](architecture/GESTURES.md#bindings)
- The MCP server's browser tools hold modifier keys and press chords: `browser_click`, `browser_drag` and `browser_scroll` take `modifiers`, any of `alt`, `ctrl`, `meta` and `shift`, so an agent Shift-clicks a range or Ctrl-scrolls to zoom; `browser_key` presses letters, digits and chords such as `a` with `["ctrl"]` to select all; and `browser_click` triple-clicks, and presses `button` and `count` by ref too. [`domicile mcp`](CLI.md#domicile-mcp)
- `domicile open domicile://settings/<page>` and `domicile open domicile://history` run Settings and History, as `domicile-settings <page>` and `domicile-history` do. A shell cannot claim `domicile:` links. [The domicile command](CLI.md) · [App modules](architecture/APP-MODULES.md#own-addresses)
- `TooltipGroup` from `@domicile-desktop/sdk-component-library/Tooltip` groups tooltips side by side, such as a strip's tabs: once one is open, the next opens at once. [Component library](/platform/sdk/component-library/README.md)
- `@domicile-desktop/manganese-portal-dialog/useWindowPreview` is exported, so a shell can draw a window that is not on screen, as manganese's tab cards and screen pickers do, with `domicile.capture.preview`. [manganese-portal-dialog](/shells/manganese/portal-dialogs/core/README.md)

### Breaking changes

- `useWorkspaces()` has `titles`, the titles of each workspace's windows by name, which the workspace switcher's cards list. A shell that provides `WorkspacesContext` itself must fill it, with `titlesByWorkspace`. [The top bar](/shells/manganese/shell/docs/TOP-BAR.md#workspaces)
- A press on your shell moves the keyboard focus only when it lands on a text field, an editable region, an `<app>`, or an element marked `domicile-focus="takes"`. A press on the background, a button or a toolbar leaves the focus where it was: in a native window, in a browser window's page, or in your own text field, such as the lock screen's password field. Your shell no longer needs to cancel `mousedown` on its buttons, or focus its field again after a press, and `domicile-focus-release-requested` fires only for a press that lands on something that takes the focus. It is no longer cancelable: the keys go where the press put the focus, so a decoration that must keep a window's keys takes no focus, or is marked `domicile-focus="keeps"`. Mark anything else a press should focus, such as a list the arrow keys move through, `domicile-focus="takes"`, and `domicile-focus="keeps"` stops one taking it, such as a text field you only show. What is drawn on top where the press lands decides, so a press on a menu drawn over a window or a field gives neither the keys. `focus()` from script works as before.
- The engine sends a window's keys, not your shell's page. Your page hears no `keydown` for a key a window gets, so it can not keep one from the window with `preventDefault`. A chord your shell grabs still comes first, as `shortcut`, and `domicile-key-delivered` still fires on the window's `<app>`. To know which modifiers are held, listen for `modifierschanged`, not for `keydown`.
- Manganese's agents bar item is its own package: import `Agents` from `@domicile-desktop/manganese-bar-module-agents`. `@domicile-desktop/manganese-bar-module-sharing/agents` is gone, and the sharing package is the screen-sharing indicator alone. [Top bar](/shells/manganese/shell/docs/TOP-BAR.md)
- The apt, rpm and pacman repositories are signed with a new key, and every package they keep is signed again with it. Anyone installing from them downloads `domicile.asc` again, as [Install](use/INSTALL.md) does. [Releasing](contributing/RELEASING.md#secrets)
- `domicile.extensions.setEnabled` is gone: an extension is switched in one profile, with `domicile.browser.setExtensionEnabled(profile, id, on)`, which switches one the profile's config list sets by a temporary change of that list. `browser.changedExtensions(profile)` and `browser.resetExtension(profile, id)` show and end those changes. [Settings](SETTINGS.md#temporary-changes)
- `domicile.pointer.warp(x, y, onlyOver, unlessOver)` takes a required list of boxes, `onlyOver`: the pointer moves only while it is over one of them. Pass the other windows' frames so a focus change leaves a pointer over your bar where it is. [Writing a shell](WRITING-A-SHELL.md#focus-follows-the-mouse)
- **The engine runs extensions' keys.** A page does not get the keys of its profile's extensions, except those `extensions.reserveKeys()` names for your shell. Listen for `extensions.on("commandPressed")` to run the commands yourself. [Commands](SHELL-EXTENSIONS.md#commands)
- Domicile's D-Bus names are under `com.domicile_desktop`: Miracast is `com.domicile_desktop.Miracast1` at `/com/domicile_desktop/Miracast` (was `net.domicile.Miracast1`), and the screen-cast picker is `com.domicile_desktop.ScreenCast` (was `org.domicile.ScreenCast`). [Casting to TVs](CASTING-TO-TVS.md)
- Panda CSS 2: a shell that runs Panda with the component library's preset or manganese's config needs `@pandacss/dev@2`, and `@domicile-desktop/manganese/css`'s generated entry points are `index.js` files. [Shell packaging](SHELL-PACKAGING.md#panda-with-manganeses-tokens)
- `domicile close-window`, `kill-window`, `accessibility`, `accessibility-act` and `devtools` take the window as `--window <id>`, not a positional argument, and the MCP server's `close_window` takes `window`, not `id`. An agent's `send_shell` acts on the agent's own window, never the user's focus, so it refuses a command that acts on the desk, such as `workspace 2`, and no longer waits for the user to step away. [The domicile command](CLI.md#a-window-by-its-id-or-the-focus)
- `@domicile-desktop/system-audio`'s `Timing` takes `reopenMaxMs`: with no sound server, the watch waits twice as long before each try, up to it.
- Manganese's browser UI is its own package, `@domicile-desktop/manganese-browser`. Import `AppMenuBar` and `BROWSER_KEYS` from `@domicile-desktop/manganese-browser/AppMenuBar` and `@domicile-desktop/manganese-browser/browser-command`, not `@domicile-desktop/manganese-window-management/browser/…`.
- `@domicile-desktop/manganese-host` is gone: import its helpers from `@domicile-desktop/sdk-react` (`use-shell-options`, `use-requests`, `use-named-icons`, `followed-icon-theme`, `watch-host`, `use-provided`, `superseded`), and reference `@domicile-desktop/sdk-react/elements` for `<app>` and `<webview>` in JSX. `useDomicile` and `useAppDomicile` without a provider throw `the desktop (<DomicileProvider>) was not provided`. [`@domicile-desktop/sdk-react`](/platform/sdk/react/README.md)
- `shellBuild` moved to its own package: import it from `@domicile-desktop/sdk-vite`, not `@domicile-desktop/component-library/vite-shell`. [Shell packaging](SHELL-PACKAGING.md#bundling)
- `PortalDialogs` moved to its own package: import it from `@domicile-desktop/manganese-portal-dialogs`, not `@domicile-desktop/component-library/PortalDialogs`. A shell that runs Panda includes `shells/manganese/portal-dialogs/*/src` too. `shown-windows` and `source-name` are in `@domicile-desktop/manganese-portal-dialog`. [Dialogs and portals](PORTALS.md)
- A shell chooses its portal dialogs: `PortalDialogs` takes `dialogs`, a component for each kind it draws itself, typed by `PortalDialogProps<K>`, and draws manganese's for the rest. Each `manganese-portal-dialog-<name>` package exports its dialog in that shape, such as `AccessPortalDialog`. `usePortalRequests(domicile)` in `@domicile-desktop/sdk-react/portals` lists the open requests, each with its own `answer`, for a shell that draws every dialog; it takes the desktop and is empty, not `undefined`, before the first push. `DialogDesktop` moved to `@domicile-desktop/manganese-portal-dialog/portal-dialog-props`. [Choosing dialogs](PORTALS.md#choosing-dialogs)
- The SDK's packages are named `sdk-*`: import `@domicile-desktop/sdk-react`, not `@domicile-desktop/react`, and `@domicile-desktop/sdk-component-library`, not `@domicile-desktop/component-library`, and depend on them by those names. Their subpaths are unchanged. [Writing a shell](WRITING-A-SHELL.md)

### Fixes

- Off the journal, such as in a terminal or a log file, the Electron app host leaves out its debug lines, which named every Electron member an app read that Electron itself lacks on Linux, and says the engine's refusals as its own errors, prefixed `electron-host:`.
- The engine never starts Chromium's on-device model service, which it started a few minutes in to measure the GPU for models the engine never runs, and which then kept about 100 MB.
- Pages animate at the display's full refresh rate on a GPU without vblank interrupts, such as virtio-gpu in a VM or simpledrm: the engine no longer stretches each frame by the time the last one took to reach the screen (68 fps on a 75 Hz virtio-gpu output), and with no 3D it paces frames at the mode's refresh rather than at 60 Hz.
- A touchscreen that reports only multitouch position axes, such as the Fairphone 4's, is read as a touchscreen. The engine took it for some other device, and its touches reached nothing.
- A desktop on a second tty gives the session back to another compositor still running on the first, such as niri, when it exits. It stopped that compositor's `graphical-session.target` instead. [Portals](PORTALS.md)
- A cast's buffers allocate for a consumer that asks for every memory type it reads as one plain int, as OBS Studio does, so OBS's "Screen Capture (PipeWire)" shows the screen. A cast named its one type as a plain int too, which PipeWire matches only when equal, so OBS stayed black with "error alloc buffers: Invalid argument".
- A `zwlr_screencopy_frame_v1` offers each buffer type once, as the protocol says, so `wf-recorder` records. It copied on every `buffer` event, and the compositor sent one per shm format, so its second copy was a protocol error.
- Every process the compositor starts, apps, agents' commands and a shell's `domicile.processes.spawn` alike, leads its own session with no controlling terminal, and apps read stdin from `/dev/null`. A program that prompted on the tty the desktop ran on stopped the compositor with it. [Shells reaching the system](SHELL-SYSTEM-ACCESS.md#page-api)
- A window drawn with `wp_single_pixel_buffer_v1`, one color stretched by its viewport, shows that color. The compositor advertised the protocol but skipped its buffers, so the window kept its last frame, or never appeared if it mapped with one. [Window compositing](architecture/WINDOW-COMPOSITING.md#single-pixel-buffers)
- A press made with Meta held, and its drag and release, go to your shell's page wherever they land, never into a `<webview>`'s page, so a Meta+drag works before your shell has drawn what catches it. An `<app>` still sends the press to its client unless your shell calls `preventDefault()`. [Elements](/platform/sdk/core/docs/ELEMENTS.md)
- A window whose client declares it opaque, as terminals do, is drawn opaque though its buffer has alpha, so the page under it is not drawn again each time it changes. [Window compositing](architecture/WINDOW-COMPOSITING.md#opaque-windows)
- The shell's page stops while every screen is off: its `requestAnimationFrame` callbacks wait, and the engine flips no frames to dark monitors. [Idle](IDLE.md#blanking)
- A page your shell loads before the compositor's browser profiles reach the engine, as at the desk's start, is blocked as any other: its requests wait for the config's block lists. Its ads loaded. [Ad and tracker blocking](architecture/AD-BLOCKING.md)
- `chrome.debugger` attaches to a desk tab as to a Chrome tab, and stays attached as the tab navigates. It refused every one with `Cannot access contents of url "domicile://shell/"`, so Claude in Chrome could not take screenshots, click, type or run script. [Extensions](architecture/EXTENSIONS.md#the-debugger)
- `Page.reload` from `chrome.debugger` on a desk tab reloads the tab. It reloaded the whole shell. [Extensions](architecture/EXTENSIONS.md#the-debugger)
- `tabs.group` on a desk answers group ids from 1, as Chrome does: Claude in Chrome took the first group's id, 0, as a failure ("Failed to create Chrome tab group"). [Extensions](architecture/EXTENSIONS.md#tab-groups)
- `tabs.remove` on a desk resolves once the tab is gone, as in Chrome, so a `tabs.query` right after no longer lists it. Your shell's own `<webview src>` must remove itself on `domicile-close` for it to resolve. [Extensions](architecture/EXTENSIONS.md)
- `tabs.captureVisibleTab` answers for an idle desk tab. It waited for a frame the tab never drew, so Claude in Chrome's GIF recorder hung each action for a minute and recorded nothing. [Extensions](architecture/EXTENSIONS.md#captures)
- A tab an extension opens with `tabs.create`, or its options page, opens in its profile's own storage, not in the partition of whichever app has the focus. Opened from a focused app such as Claude or Gmail, it had the app's storage and none of any extension's content scripts, so Claude in Chrome's `read_page` and `find` failed with "Page script returned empty result". [Extensions](architecture/EXTENSIONS.md)
- An extension's `downloads.download` with `saveAs: false` saves to the download folder without asking, and is listed in `domicile.downloads`. Every other download still asks. Claude in Chrome's GIF export opened a Save As dialog. [Downloads](SHELL-BROWSER-WINDOWS.md#file-pickers)
- The MCP server's `open`, `exec`, `send_shell` and `batch` descriptions say to make a workspace the user isn't on the agent's own first, and its instructions lead with it, for clients that load tools before, or without, the instructions. They name a workspace the shell takes, such as manganese's `9`. [Agents](AGENTS.md)
- Windows stop drawing while every screen is off: their frame callbacks wait, as a hidden window's do, and go out once a second until a screen lights. A window a cast shows draws on. [Idle](IDLE.md#blanking)
- An agent's `list_windows` no longer shows a private window's title or address. [Agents](AGENTS.md)
- An agent's desktop `screenshot` blacks out private windows, labeled "Contents hidden: private window". Mark what else shows a private page, such as its title, `data-domicile-private` and what it draws is blacked out too, its descendants, shadows and outlines included. A private page's popups are blacked out with it. `domicile screenshot --fit` takes `--hide-private` for the same. Reading the shell, `browser_snapshot` hides what it marks and any name holding a private window's title or address, and `browser_screenshot` of the shell is refused while it shows a private window. [Agents](AGENTS.md) · [Private browsing](SHELL-BROWSER-WINDOWS.md#private-browsing)
- An agent's press on a fullscreen button, such as a video's, in a browser window the user is not in no longer crashes the engine. The page's request is refused. [Fullscreen](SHELL-BROWSER-WINDOWS.md#fullscreen)
- On a tty, the engine's scanout buffers take the display plane's tiled format, not linear, so compositing a frame takes a fraction of the GPU time.
- A window that draws in shared memory before the engine falls back to the CPU shows once it does, instead of staying blank until it draws again. [Software output](architecture/A-DESKTOP-ON-A-TTY.md#software-output)
- The engine no longer begins a frame for a vsync up to half a millisecond before that vsync happens, which it did when a monitor's vblank timing moved, and logged as `Frame latency is negative`.
- Escape takes the shell's page out of fullscreen before the page sees the key. A video in the shell's page that its fullscreen button made fullscreen kept the focus on that button, where Chromium sends no key to the page, so Escape did nothing. [Keys, clicks and gestures](architecture/ENGINE-BROWSER-BEHAVIOR.md#keys-clicks-and-gestures)
- A window that draws in shared memory, such as foot, is copied to the GPU only where it changed, not whole on every frame. [Window compositing](architecture/WINDOW-COMPOSITING.md#wl_shm-clients-on-a-gpu)
- The SDK's `logger` writes an object as its JSON and an error as its stack, so the journal no longer shows `[object Object]`.
- `Popover`, `ModalDialog` and `Autocomplete` ease their height without a ResizeObserver loop, which the engine logged as the shell's error each time.
- The page's background is cut out from under windows, not drawn whole beneath them, so a window that changes costs less GPU time.
- An Electron app's `webContents.focus()` on a view fires `WEBVIEW_FOCUS_REQUEST_EVENT` on that view's `<webview>`, which moves the keyboard into the view without raising its window, and manganese gives a window's keyboard back to the page or view that had it. Do the same in your shell. [Views](SHELL-BROWSER-WINDOWS.md#views)
- An Electron app follows logind's sleep and shutdown signals on the system bus, whose policy refused the call it waited on.
- A window that draws in shared memory no longer tears or shows its popups a frame apart from its content after the engine stalls for half a second. The desktop reused a copy of the window's frame that the engine was still drawing.
- A keybinding fires from every key that types its keysym, not only the lowest one, so `XF86AudioPlay` also answers a headset's play button, such as AirPods'. [Keybindings](architecture/KEYBINDINGS.md)
- A shell that connects just as the desktop's state changes gets that change. A notification, tray icon, portal dialog, theme or other setting that changed as the shell connected, such as the development-build warning, could be missing until it changed again.
- The engine no longer loads Chrome's Gemini in Chrome and Contextual Tasks extensions, which started two background processes of about 30 MiB each in every browser profile whenever a page opened.
- VSCodium's window loads on a fresh start instead of stopping at its splash: a file an Electron app's protocol handler fetches keeps its Content-Type. [Electron apps](architecture/ELECTRON-APPS.md)
- A cursor an app draws itself, such as a game's or a drawing app's, changes when the app redraws it. It used to keep its first image once the pointer moved over the window.
- A window opening while a DevTools client on the debugging port is auto-attached to new pages no longer stops the engine on `Check failed: zoom`.
- An agent's Ctrl+C in a browser page goes to the agent's clipboard, not the user's, and its Ctrl+V pastes its own copy.
- A `Popover` grows no taller than the room on its screen, and its body scrolls the rest; a child with `min-block-size: 0` shrinks to scroll a part of itself. `Select` and `Autocomplete` lists cap at the room too.
- An extension that asks for a page's language, such as Ghostery, is refused and the desktop stays up. [Extensions](SHELL-EXTENSIONS.md)
- A picker's event has its anchor in the `<webview>`'s coordinates, wherever the `<webview>` is on the desktop. [Browser windows](SHELL-BROWSER-WINDOWS.md)
- Setting a site's permission lets a site ask again that Chrome stopped for unanswered requests. [Browser windows](SHELL-BROWSER-WINDOWS.md)
- A browser window's page runs `pagehide` and `unload` when the user logs out, for two seconds at most, so an app can give up a lock or save its work.
- A screenshot or screen cast of one window draws its subsurfaces, so Firefox's content shows.
- An agent's `focus_window` and `domicile focus-window --agent` take a native or browser window by the id `list-windows` gives it, and the MCP server's `browser_click` in a window's own page gives that window the agent's keyboard, so `key` and `type_text` type there. [Agents](AGENTS.md)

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
