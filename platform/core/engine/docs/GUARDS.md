# Guards and spikes

End-to-end checks in `scripts/`. Each guard runs a real engine and exits
non-zero on failure. Most have a control run: the same run with one thing
changed, where the result must differ. If a guard checks that something does
not happen, its control makes it happen, which proves the guard can detect it.

A headless guard's compositor stand-in (`*-compositor.py`,
`guard-webview-keyboard-socket.py`) says nothing until the browser's `hello`,
like the real compositor. `/platform/core/engine/tests/test-the-guard-stand-ins-wait-for-hello.sh`
checks this.

Every guard and spike starts Chrome with `--disable-component-update`.
Otherwise Chrome downloads components into `$TMPDIR`, and a guard stops it
before the download finishes, leaving 85-195M per run in the runner's tmpfs
`/tmp`. `/platform/core/engine/tests/test-the-guards-disable-component-updates.sh` checks this.

A guard's page module exports `HostShell` rather than `Shell`: DomicileShell
hands `HostShell` the `DomicileHost` itself, where it hands `Shell` the SDK
layer's `Domicile` over it. The guards test the host; the layer is the SDK's
to test. `guard-shell-handover.js` and `guard-app-module-app/app.js` are the
exceptions, and check that the layer is what a shell and an app get.

CI runs them through `run-checks.sh`, which lists each one. Run one by hand
inside the toolchain shell ([BUILD-MACHINE.md](BUILD-MACHINE.md#toolchain-shell)).

To see whether a guard fails some runs of a build that does not change, run
the **Engine check repeat** workflow (`engine-check-repeat.yml`) by hand. It
runs one check as many times as asked against the pinned engine on
`crux-light`, at most 50 times, says how many runs failed, and prints each
failing run's logs. Every pull request's pinned-engine check waits for
`crux-light` meanwhile, so ask for no more runs than the question needs. A
guard that fails some runs is a bug in the guard or the engine, so never
retry past it.

## Helpers

| Script | Role |
|---|---|
| `under-wayland.sh` | runs another script under a nested wlroots compositor on the GPU, the only setup that can import a dmabuf |
| `guard_webview_devtools.py` | sends keys and clicks to a running engine over the debugging port |
| `guard-shell-pdf-viewer.py` | asks Chrome's PDF viewer frame, over the debugging port, whether it started |
| `guard-pdf-scaled-text.py` | screenshots the shell over the debugging port and measures how evenly a PDF's thin lines keep their ink |
| `guard-pdf-zoom.py` | zooms the shell's `<webview>` over the debugging port and reads the page's `devicePixelRatio` and the PDF viewer's zoom |
| `guard-pdf-after-hiding.py` | screenshots the shell over the debugging port, hides and shows its `<webview>`, and counts a PDF page's white pixels either side |
| `guard-webview-guest-page.py` | the guest page for the keyboard and click guards |
| `lib-annotate.sh` | reports where a guard stopped as a GitHub annotation |
| `lib-last-words.sh` | prints the end of an engine's log, reaching back to a crash's fatal line |
| `lib-latency.sh` | reads a latency run's log; also used by `/platform/core/engine/tests/test-latency-report.sh` |
| `lib-compositor-cleanup.sh` | stops a nested compositor and its whole process group |
| `lib-control-budget.sh` | sizes a control's timeout from how long its guard took |
| `lib-ports.sh` | gives each guard free ports, since two engine jobs share `crux` |
| `lib-broker.sh` | gives each engine launch its own broker socket, so a dying browser that listens again cannot take the next launch's producer |
| `lib-profile.sh` | removes a guard's profile at exit, retrying while the engine's children still write into it |

## Compositing

Under `under-wayland.sh` unless marked headless.

| Guard | Checks |
|---|---|
| `guard-client-window.sh` | a Wayland client's window appears on the page in the color it drew; `SOFTWARE=1` with the engine on the CPU and the window in shared memory (`run-checks.sh guard-client-window-in-memory`); `HEADLESS=1` that path on ozone headless, with no host compositor, as a headless desktop runs (`run-checks.sh guard-client-window-in-memory-on-headless`) |
| `guard-two-windows.sh` | two clients' windows on one page, in one aggregation |
| `guard-buffer-transform.sh` | a `wl_shm` buffer drawn with `wl_surface.set_buffer_transform` is shown upright |
| `guard-buffer-formats.sh` | a window drawn in each 10-bit and half-float `wl_shm` format is on the page in its own color; the control's 8-bit window is not |
| `guard-shader-effect.sh` | a shell's shader effect draws over its `<app>`: `domicile-shader(swap, 1)` turns the window's color into its red and blue swapped, and SkSL that does not compile rejects with the compiler's error; the control's `<app>` has no filter, and the swapped color must not turn up |
| `guard-shader-mesh.sh` | a mesh shader effect draws its `<app>` through a 4 by 4 grid: its vertex program halves the window when an array the shell sets each frame under a running compositor filter animation says so, and its fragment program swaps its red and blue, and a vertex program that does not compile rejects with the compiler's error. Control: the `<app>` has no filter, the swapped color must not turn up, and the window covers the `<app>`'s width |
| `guard-shader-image.sh` | a shader effect samples an image the shell gave it: the window draws in the image's color, and an image the program does not sample rejects. Control: the `<app>` has no filter, and the image's color must not turn up |
| `guard-app-3d-transform.sh` | an `<app>` drawn through `perspective(1000px) translateZ(-1000px)` shows its window at half the `<app>`'s width. Control: the `<app>` has no transform, and the window covers its width |
| `guard-resized-bubble.sh` | a desync subsurface that changes size and then commits nothing (cut short by its viewport alone, then drawn tall in a new buffer) is shown at its new size, not its old frame stretched or squeezed. Control: the client cuts it short with a stretched band, and the band is the wrong height |
| `guard-scrolling-bubble.sh` | each frame of a monitor cast shows a sync subsurface at the content its window scrolls, since the window's frame draws it, and the window's content from one commit only. Control: the client moves its subsurface a frame late, and it is off its content |
| `guard-app-survives-load-shell.sh` | a client's frames still reach the page after `load_shell`, when the new shell's `<app>` is a different size |
| `guard-app-survives-compositor-restart.sh` | after a compositor restart under the same engine, the shell hears its window close and its watch end, watches again, hears `compositorreplaced`, and its kept `<app>` shows the next compositor's window |
| `guard-shell.sh` | a real shell, built with vite and the SDK, showing a client's window on a desktop `domicile` started |
| `guard-shell-handover.sh` | the engine calls `Shell` with the body and a working desktop, and no `navigator.domicile` or `window.domicile` exists (patch 0094); the page draws no frame while a slow module loads, and draws once `Shell` returns (patch 0127) |
| `guard-css-and-resize.sh` | CSS parity of `<app>` against `<div>`, with and without `backdrop-filter`, plus resize and latency. Headless; `GPU=1` uses the GPU |
| `guard-latency.sh` | keystroke to pixel with a real client, from the compositor's `latency` lines |
| `guard-app-only-in-shell.sh` | `<app>`, `HTMLAppElement`, `canvas.embedExternalSurface()`, `<webview>` and `HTMLWebViewElement` exist in the shell and not in a site in its `<webview>`, which cannot nest a `<webview>` either. Control: with `<webview>` turned on everywhere by a flag, the browser refuses the site's guest. Headless |
| `guard-app-module.sh` | `run_app` runs an app module: its `main` gets the layer's `AppDomicile` (no `windows`) and its `files.write` reaches the compositor after `app_hello`; it `fetch()`es its own file and not the shell's (patch 0126), and is cross-origin isolated (patch 0225); it has `<webview>` and not `<app>` (patch 0333), its `<webview>` shows a page that has neither and cannot nest one, and that page is in storage of its own (`persist:app-<id>`), and it is refused a `<webview window>`, `<webview extensionpopup>` and `<webview profile>`. Control: the app's address in an unpinned window runs nothing. Headless |
| `guard-electron-preload.sh` | an Electron window opened with a preload: the preload runs in its own isolated world before the page's script and exposes an API with `contextBridge`; the page can neither see the preload's globals nor replace the API; `ipcRenderer.send` and `invoke` reach the app over the Electron socket and the reply comes back; the app's `ipc_send` reaches the page's listener; bytes cross both ways, a Uint8Array arriving as one. Control: a window opened without a preload has no API. Headless |
| `guard-electron-node.sh` | Node.js in the pages of Electron windows that aren't sandboxed (patch 0236): each such page's renderer is started for it, unsandboxed, as Electron starts one; its preload loads with Node's `require`, beside `require("electron")`, with the app's environment, Electron's versions and the app's own modules; a Node timer and file read call back; the page's own world gets Node's `require` only with `nodeIntegration` and no context isolation, and loses Node's globals without either. Control: a sandboxed window without `node` has no Node. Headless |
| `guard-electron-protocol.sh` | an Electron app's protocol handlers: a window opens at a `file:` URL the app serves, the page's `file:` subresources come from the app whole and streamed, and its `https` requests, with their bodies, go to the app when its session handles `https`. Control: a session that does not handle `file:` opens no `file:` window. Headless |
| `guard-electron-schemes.sh` | Electron apps' own schemes, registered as the engine starts from `--domicile-electron-schemes`: `ready` names them with their privileges, and a page the app serves in one has its origin, is a secure context, `fetch()`es its own files, and loads a picture from 127.0.0.1 with no Local Network Access prompt (patch 0238). Control: a scheme nobody registered has no origin. Headless |
| `guard-electron-session.sh` | an Electron app's session calls: the user agent and a cookie the app gives its session before its window opens reach the page and the server, `cookies.get` finds the page's own cookie too, `clearStorageData` leaves the page's next load with no cookies and no `localStorage`, and `setCodeCachePath` moves the started code cache while pages load on (patch 0290). Against a server of its own on 127.0.0.1. Headless |
| `guard-electron-debugged.sh` | an Electron window opens while a DevTools client on the debugging port is auto-attached to new pages: the client is attached to the window's page, the page loads, and the engine lives on, where it once aborted on `Check failed: zoom` because the attach reported a URL change before the guest had made its ZoomController. Against a server of its own on 127.0.0.1. Headless |
| `guard-electron-permissions.sh` | an Electron app's permission request handler: with one set on its session, the page's geolocation requests ask the app, not the shell; one origin is granted and another denied, as the app answered. Against a server of its own on 127.0.0.1. Under a nested Wayland compositor, as headless Chrome denies every permission request before any prompt |
| `guard-electron-menu-bar.sh` | an Electron app's menu bar: the menu an app sets for its window is listed to the shell with the window and the bar's flags, a click on an entry through `clickBrowserWindowMenu` reaches the app as `menu_clicked` with the entry's id, and taking the menu away is listed too. With a shell of its own that reads each window's menu and clicks Quit, against a server of its own on 127.0.0.1. Headless |
| `guard-electron-spellcheck.sh` | an Electron app's edits land while a menu the shell draws has focus: a spelling suggestion the app pops up from its page's `context_menu` (`dictionary_suggestions`) replaces the misspelled word when chosen, and the app's `select_all` and `replace` after it edit the field, though the page has no focused frame (`ElectronPage::EditedFrame`, `FrameEditorAgent`). With a shell of its own that focuses a button of its own when the popup comes and never gives it back, against the page of `guard-webview-spellcheck-server.py`. Headless |
| `guard-electron-message-box.sh` | an Electron app's message boxes: a box an app asks over its window with `show_message_box` is listed to the shell with the window, one at a time, the shell's answer through `answerBrowserWindowMessageBox` reaches the app as `message_box_answered` with the button and the checkbox, the next box is listed once the first is answered, and a window closed under a box answers it with its cancel button. With a shell of its own that reads each box and answers two of them, against a server of its own on 127.0.0.1. Headless |
| `guard-electron-views.sh` | an Electron app's views (WebContentsView): a view the app places in its window is listed to the shell under that window where the app asks, and the app hears its window's page sized and its view's sized where it placed it, then where it placed it again. With a shell of its own that draws each view where its app asks, against a server of its own on 127.0.0.1. Headless |
| `guard-electron-web-request.sh` | an Electron app's `session.webRequest` listeners: `onBeforeRequest` cancels one of its page's requests and redirects another, `onBeforeSendHeaders` adds a header the server sees, `onHeadersReceived` adds one the page reads, and `onCompleted` hears each request, with its window and resource type. Against a server of its own on 127.0.0.1. Headless |
| `guard-electron-socket.sh` | an Electron app's `electron-host` says hello on the Electron socket, opens an app window at a page served over http, hears it load, take its title and close after `destroy_window`. Control: a `chrome://` page is refused. Headless |
| `guard-electron-window-open.sh` | an Electron app decides on its page's new windows, as `setWindowOpenHandler` does: a noopener `window.open()` asks the app (patch 0239) and, denied, opens nowhere; a popup the page keeps asks too and, allowed, opens as the app's window. Control: a popup the app denies closes, and its opener's handle reads `closed`. Headless |
| `guard-app-routes-input.sh` | `<app>` sends the pointer, wheel and keys to its client through its whole CSS transform, with no page script, and fires `domicile-key-delivered` for the key; a `<div>` control gets nothing |
| `guard-locked-keys-stay-on-the-page.sh` | on a locked desk a key stays on the page even when a window has the keyboard: it types into the focused field, no `key` reaches the compositor, and the engine logs an error naming the window. Control: unlocked, the key goes to the window. Headless |
| `guard-native-chrome-gestures.py` | optional native Google Chrome `--app` acceptance through the engine: pinch zoom without shell zoom, cancellation on element removal, recovery, two-finger history and vertical scrolling. Requires explicit Chrome/compositor paths; see [TESTING.md](TESTING.md#native-chrome-gestures) |
| `guard-windows-state.sh` | `windows`, `focusedWindow` and the appearance attributes follow the compositor, every event name fires, and every CSS cursor keyword reaches the page; and that a system call and its answer cross the browser. Headless |
| `guard-portal-requests.sh` | a shell that listens late for `portalrequests` hears them; `answerPortalRequest` reaches the compositor and a malformed answer does not. Headless |
| `guard-desk-state.sh` | the desk's state attributes (idle, lock, themes, clipboard, tray with each icon's bus, menu and `itemIsMenu`, modifiers) say what the compositor said, to a shell that reads without listening; the pointer theme on `appearance` reaches the browser process. Headless |
| `guard-held-moments.sh` | a `focusrequested` sent before the shell listens reaches its first listener, once. Headless |
| `guard-asks-promise.sh` | `searchFiles()` resolves with its answer, and a newer search rejects the older with an `AbortError`. Headless |
| `guard-shortcut-chords.sh` | a chord grabbed by name is resolved against the compositor's keyboard, taken from the page and released by name, and given back once every grab is ungrabbed; a bad or untypable chord throws. Headless |
| `guard-desktop-geometry.sh` | the engine reports desktop size and density to the compositor without the page's help, and the page has the whole window (patch 0095). Headless |
| `guard-shortcuts-inhibitor.sh` | a nested engine sends `inhibit_shortcuts` to the host (patch 0038) |
| `guard-shortcuts-inhibitor-chord.sh` | sway honors it: `Mod4+y` reaches the page, not sway. Needs a reachable sway |

Results: [ENGINE-FORK-MEASUREMENTS.md](/docs/architecture/ENGINE-FORK-MEASUREMENTS.md).

## Electron's Node

| Guard | Checks |
|---|---|
| `node-runs-on-the-engine.sh` | the build's `node` is the Node `node/NODE_PIN` names, on the checkout's V8; its crypto has `ripemd160` from Electron's BoringSSL patch, and a digest no build has throws (the control); an `AsyncLocalStorage` value survives an `await`, which needs V8's promise hooks (`src/build/args/domicile_node.gn`). The same holds for `chrome` with `ELECTRON_RUN_AS_NODE` (patch 0339), which also formats with ICU's data, has Node's module hooks, and starts Node again from `process.execPath`; without the variable `chrome --version` is the browser's (the control). |
| `native-modules-load-on-the-engine.sh` | a native module built with the tree's clang loads in `chrome` run as Node and Node calls back into it: N-API, libuv, and Node's and V8's C++ API are exported (patch 0340), and Node's calls into the module, and libuv's calling back work it queued, pass cfi-icall (node patches `domicile_node_s_calls_into_a_native_module_are_exempt_from_cfi` and `domicile_libuv_s_calls_into_a_native_module_are_exempt_from_cfi`), and `process.report.getReport()` names glibc's version without a pointer call (node patch `domicile_node_s_report_reads_glibc_s_version_without_a_pointer_call`). Also runs against the packaged release, the only build with cfi-icall. A module calling a symbol no build has fails (the control) |

## Shell page

Headless.

| Guard | Checks |
|---|---|
| `guard-shell-shortcuts.sh` | Chrome's reload, back, fullscreen, zoom, close and quit keys do nothing to the shell (patch 0047) |
| `guard-shell-fullscreen-escape.sh` | Escape takes the shell's page out of a fullscreen its own button entered, before the page sees the key, and a later Escape is the page's (patch 0306). Control: A leaves it fullscreen |
| `guard-shell-local-network.sh` | the shell loads an image from loopback with no Local Network Access prompt (patch 0066) |
| `guard-shell-web-apis.sh` | the shell may show notifications and read cross-origin responses (patches 0066, 0105), and is cross-origin isolated with memory shared with a worker (patch 0225) |
| `guard-notification-server-late.sh` | the browser connects to a notification server that takes its name after the browser looked, on a private bus (patch 0134) |
| `guard-notification-window.sh` | a page's notification names its browser window in `x-domicile-browser-window`, and the shell's names none, on a private bus with a stand-in server (patch 0172) |
| `guard-notification-site-icon.sh` | a site's notification carries the site's favicon as its application icon, in place of the browser's logo, on a private bus with a stand-in server (patch 0239); `NEGATIVE=1` notifies from a site with no favicon and must keep the logo |
| `guard-agent-devtools-shell.sh` | an agent's `devtools` for window `shell` answers the shell page's accessibility tree; one for a window that isn't open is refused |
| `guard-agent-private-areas.sh` | `private_areas` answers where a private `<webview>` and what the shell marks `data-domicile-private` are drawn, through an open shadow root, a marked box's ringed dot past its corner included and its text cut to its clipping parent; a normal page, and a mark under `opacity: 0` or `visibility: hidden`, are left out; `devtools` refuses a picture of the shell's page meanwhile |
| `guard-shell-script-src.sh` | an injected inline `<script>` and `onerror` do not run in the shell; a `<script src>` from the shell root does |
| `guard-domicile-fetch.sh` | the shell `fetch()`es a file beside it and one from `domicile://home/` (patch 0126); a site in its `<webview>` reads neither with `fetch()`, a no-cors `fetch()` or `XMLHttpRequest` |
| `guard-shell-hmr.sh` | a shell served by `domicile-builder --serve` and loaded with `load_shell` `dev_server` takes Vite's updates: an edit it accepts applies in place with its state kept, and an edit to its entry reloads it (the control) |
| `guard-shell-workers.sh` | the shell starts dedicated and shared workers, classic and module, from scripts beside it, and each worker's own import loads (patch 0226) |
| `guard-shell-pdf.sh` | Chrome's PDF viewer starts on a PDF from `domicile://home/` in the shell's `<iframe>`, as the launcher's preview shows one (patch 0154) |
| `guard-pdf-scaled-text.sh` | a PDF in an `<iframe>` drawn at 0.8, as on a monitor below the desk's highest density, keeps its thin lines evenly: the viewer's bitmap is downscaled filtered, not nearest-neighbor (patch 0211) |
| `guard-pdf-zoom.sh` | zooming a PDF in a `<webview>` zooms the document once, through the viewer, with its page at the default zoom: the desk takes `tabs.setZoomSettings`' manual mode, and refuses none of the viewer's calls |
| `guard-pdf-after-hiding.sh` | a PDF in a `<webview>` draws its page again after the `<webview>` is hidden and shown, as a tab switched away and back: the viewer frame un-throttles the page's frame (patch 0214) |
| `guard-video-codecs.sh` | the engine plays H.264 and AAC (`src/build/args/domicile_codecs.gn`); VP9 is the control |
| `guard-widevine.sh` | the engine registers the Widevine CDM component (`enable_widevine` in `src/build/args/domicile_codecs.gn`), so the component updater can fetch the CDM; it checks the component's directory in a fresh profile, with no route to Google needed. CRLSet's directory is the control |
| `guard-engine-stays-quiet.sh` | an idle engine with a fresh profile downloads only the components patch 0291 keeps, never asks for the network time or AI Mode eligibility, and opens no connection to the search engine; the control is the updater's own check, which must be in the net log |
| `guard-browser-brand.sh` | sites are told the engine is Google Chrome in `navigator.userAgentData` and `Sec-CH-UA` (patch 0157); `Chromium` is the control |
| `guard-mobile-user-agent.sh` | `--use-mobile-user-agent` tells sites the device is a phone on Linux: "Mobile" in the User-Agent and `navigator.userAgentData.mobile`, so `Sec-CH-UA-Mobile: ?1` (patch 0321); the platform staying `Linux` is the control |
| `guard-clean-exit.sh` | two SIGTERMs back to back, as a session end sends, leave the profile's clean-exit beacon saying the engine exited cleanly (patch 0259); the control sends SIGKILL and the beacon must say it did not |
| `guard-exit-unload.sh` | a browser window's page runs `pagehide` when SIGTERM ends the engine, and what it wrote to localStorage is there at the next start; a page that hangs in its own does not hold the exit up; no window closes (patch 0278). The control sends SIGKILL, and the lock the page gives up must still be held |
| `guard-display-capture.sh` | a display capture through the C ABI reads back the shell's color, before and after a resize |
| `guard-headless-desk.sh` | with `--domicile-headless-desk`, two virtual displays come on `virtual-1` and `virtual-2`, and a capture of each shows its own slice of the one shell page; a click and the A key sent with `domicile_input_inject` reach the shell, and the B key still does after every display went off and on again |
| `guard-shell-crash.sh` | a crashed shell ends the engine with a FATAL line saying the shell's renderer died and that this is a bug in Domicile (patch 0124) |

## Browser windows (`<webview>`)

Headless.

| Guard | Checks |
|---|---|
| `guard-webview-framing.sh` | a site that refuses framing still shows |
| `guard-webview-notifications.sh` | a page must ask before it notifies, even in a profile that stores an allow-all default (patch 0105) |
| `guard-webview-history.sh` | back, forward, reload and stop; the element's navigation state, load progress, address and connection security |
| `guard-webview-history-new-window.sh` | `goBackInNewWindow()` opens a window one step back through a copy of the view's history, and the view stays put |
| `guard-webview-history-menu.sh` | `history()` lists the pages behind and ahead with their titles; `goToHistoryEntry()` goes to one, and does nothing for a missing id; `goToHistoryEntryInNewWindow()` opens one in a new window and the view stays put |
| `guard-webview-untrusted-cert.sh` | an https page with a self-signed certificate reads `security` `dangerous`; the same certificate trusted reads `secure` |
| `guard-webview-find.sh` | find in page, including a cross-site frame; find next starts from the active match (patch 0073) |
| `guard-webview-keyboard.sh` | a desktop shortcut pressed in a guest is caught; an unclaimed Ctrl+R goes to the shell as `domicile-guest-keydown`; a lone Alt let go goes as `domicile-guest-keyup`, and a plain key's release does not |
| `guard-webview-escape.sh` | Escape with an unfocused browser window does not crash the browser (patch 0037) |
| `guard-webview-browser-page.sh` | `chrome://history` in a browser window is refused by `BrowserPageThrottle` (patch 0083) |
| `guard-agent-input-keeps-focus.sh` | an agent's press, text and key sent to a browser window with `devtools <window>` reach that window's page, and the user's focused field in the shell keeps the focus and gets nothing. Control: the same press sent to window `shell`, a person's path, moves the focus to the window |
| `guard-webview-press-keeps-focus.sh` | a press on a shell button that cancels its `mousedown`, while a browser window's page has the focus, leaves the focus in the page: the browser does not focus the shell before its renderer sees the press. Control: a press on a shell text field in the button's place gives it the focus |
| `guard-focus-app-then-key.sh` | a key written right after a press on a native window, while a browser window's page had the focus, reaches that window and not the page. The shell answers the press 0, 5, 50 and 300 ms late, one run each, and every run must pass: a key must not depend on how fast the shell is. Control: a second between the press and the key |
| `guard-focus-page-then-key.sh` | a key written right after a press in a browser window with rounded corners, while a native window had the keyboard, reaches that window's page alone. The rounded clip makes the browser ask the shell's renderer where the press landed; the renderer is busy 0, 5, 50 and 300 ms, one run each, and every run must pass. Control: a second between the press and the key |
| `guard-focus-stale-app.sh` | after a press in a browser window's page takes the focus from a native window, and the shell closes that browser window, the next key the shell hears is not forwarded to the native window. Control: with no press in the page, the native window keeps the keyboard and gets the key |
| `guard-focus-release-then-key.sh` | a key written at once with a press on the shell's background that releases a native window stays on the page and is not sent to the window. The shell is busy 0, 5, 50 and 300 ms, one run each, and every run must pass. Control: with the shell refusing the release, the window gets the key |
| `guard-focus-popup-key.sh` | a key written at once with a press on a popup button marked `domicile-focus="takes"`, while a native window has the keys, reaches the popup the click opens and is not sent to the window. The shell is busy 0, 5, 50 and 300 ms, one run each, and every run must pass. Control: a key a second after a press on an unmarked popup button reaches the popup |
| `guard-focus-app-gone.sh` | after the shell takes a native window's `<app>` off the page, with no press and the window still open, the next key stays on the page and is not sent to the window. Control: with the `<app>` kept, the window gets the key |
| `guard-focus-touch-scroll.sh` | a finger dragged 200 px over the shell's background, while a browser window's page has the focus, leaves the focus in the page: a touch is no tap until it ends. Control: a tap on the shell's text field gives it the focus |
| `guard-focus-chrome-button.sh` | presses on a shell button and on a button inside a focusable toolbar, while a browser window's page has the focus, leave the focus in the page, with no shell handler cancelling the press. Control: a press on a shell text field gives it the focus |
| `guard-focus-locked-page.sh` | a browser window's page that had the focus when the desk locked hears no key typed after, nor after a press on it: the shell's document hears both. Control: at an open desk both keys reach the page |
| `guard-focus-overlay-keeps.sh` | with the page focused, a press on a button the shell draws over its text field, and one on a button drawn over `term`, each typed at once with the shell busy 0, 5, 50 and 300 ms, leave both keys with the page. Control: presses on the field and `term` beside the buttons take one key each |
| `guard-focus-field-keeps.sh` | the shell's text field keeps the keys while the shell's background, a button and a button in a focusable toolbar are pressed, each with a key written at once, as the lock screen's password field must. The shell is busy 0, 5, 50 and 300 ms, one run each. Control: a press on a native window takes the key from the field |
| `guard-agent-fullscreen.sh` | an agent's press with `devtools <window>` on a fullscreen button in a browser window, the user's focus in the shell, is refused (`WebViewGuest::CanEnterFullscreenModeForTab`), and the browser lives. Control: the same press sent to window `shell`, a person's path, makes the page fullscreen |
| `guard-agent-file-chooser.sh` | an agent's press on a browser window's `<input type="file">` holds the chooser for the agent and never asks the shell; `Domicile.fileChooser` describes it, `Domicile.chooseFiles` refuses a missing file and gives the page the agent's file, which it reads. Control: the same press through window `shell`, no agent's, asks the shell and holds nothing |
| `guard-agent-load-and-close.sh` | an agent's `Domicile.loading` on a browser window answers true while its page's server holds it half sent and false once it finishes, and `Domicile.close` closes the window, which is then refused as not open. Control: `Domicile.close` on window `shell` is refused |
| `guard-agent-clipboard.sh` | an agent's copy in a browser window, sent with `devtools <window>` for its seat, goes to that seat's own clipboard: its paste in the page gets it, and the user's paste in the shell gets the user's copy. Control: the same methods for no seat copy to the desktop's clipboard, which the user pastes |
| `guard-agent-seat-in-pages.sh` | an agent seat's pointer and keys, sent as the compositor sends them (`agent_input` on the control socket, at a desk position), press and type in a browser window's page, the keys typing what the desk's keymap says (the stand-in's swaps qwerty's a and b; the engine's own layout engine is a qwerty stub, as a nested engine's holds the host seat's keymap); each ask is answered with the window's id, the user's focused field keeps the focus and gets nothing, the `<webview>` never hears the keys as the user's (`domicile-key-delivered`), and a press on the shell's strip is refused. Control: the same asks with the window barred, as when the user takes it over, are refused and reach nothing |
| `guard-agent-popup.sh` | a `<select>` an agent seat opens in a browser window grabs nothing of the user's (patch 0311): on a headless desk, the user's own click on their field in the shell and their key reach it, no window's page takes the focus, the browser never says the user reached the agent's window, and the agent keeps its list (its Down only moves the highlight, its Return picks). Control: the user's click in the agent's page reaches it, and the browser says so |
| `guard-agent-popup.sh` with `UNSEEN=1` (check `guard-agent-popup-unseen`) | the list an agent seat opens in a browser window the shell draws with `unseen` is not drawn (patch 0335): the user's click where it opened reaches the page under it and picks nothing. Control: the window drawn without `unseen`, where the same click takes the agent's window back and picks from its list, never reaching the page: the user's pick lands |
| `guard-agent-hidden-window.sh` | a browser window an agent's keyboard is in runs as shown while the shell hides it (`display: none`, as on a workspace nobody is looking at): its page never goes hidden, the agent's keys reach it, its `devtools` Page.captureScreenshot is refused at once as off screen, not timed out, and the page hides once the agent's keyboard leaves. Control: the keyboard leaves before the hide, and the page goes hidden |
| `guard-webview-click.sh` | a click in a browser window fires an event in the shell's document |
| `guard-webview-focus-stays-in-shell.sh` | a click on the shell after a click in a browser window keeps the focus in the shell; the page does not take it back from a panel the click opened |
| `guard-webview-activate.sh` | a page brought to the front (`Page.bringToFront`, the same `Activate()` as a notification click's `client.focus()`) fires `domicile-focus-request` |
| `guard-webview-routed-link.sh` | a middle click on a link opens a browser window through `OpenURLFromTab` |
| `guard-webview-target-url.sh` | the link under the pointer reaches the shell as `targetUrl`, clears when the pointer leaves the page, and returns when it comes back |
| `guard-webview-tooltip.sh` | a `title` in a frame from another site reaches the shell as the `<webview>`'s tooltip at the pointer, in the element's coordinates (patch 0181), after Chrome's delay, and never an iframe element's own title once the pointer is inside the frame (patch 0280) |
| `guard-webview-device-request.sh` | a page's `navigator.hid.requestDevice()` from a press asks the shell as `domicile-device-request`, and the shell's cancel reaches the page as no devices |
| `guard-webview-dialog.sh` | a page's `prompt()` from a press asks the shell as `domicile-dialog`, and the shell's text reaches the page as `prompt()`'s value |
| `guard-webview-external-app.sh` | a press on a page's `domicile-guard:` link asks the shell as `domicile-external-app` with the link, the site and `mayRemember`, in place of Chrome's dialog (patch 0176), and the shell's answer reaches the browser |
| `guard-webview-sign-in.sh` | a page behind a sign-in (HTTP authentication) asks the shell as `domicile-sign-in` with the site, the realm, `proxy` and `secure`, in place of Chrome's dialog (patch 0177), and the shell's user name and password sign the page in |
| `guard-webview-file-access.sh` | a page that opened a file and writes to it asks the shell as `domicile-prompt` (`file-edit`, with the site, the name and the path) in place of Chrome's prompt (patch 0179), and the shell's yes lets the page write it; its control says no and the file is kept |
| `guard-webview-page-failure.sh` | a page that fails to load (an empty HTTP 500, then no answer at all) is reported to the shell as `domicile-page-failure-change` (`http` with its status, then `network` with `ERR_EMPTY_RESPONSE`) in place of Chrome's error pages (patch 0180), and the page that loads after clears it; its control loads a page that works and reports nothing |
| `guard-webview-resend-form.sh` | reloading a page a form posted to asks the shell as `domicile-prompt` (`resend-form`, with the site and the page's title) in place of Chrome's "Confirm Form Resubmission" dialog (patch 0181), and the shell's yes posts the form again; its control says no and the form is posted once |
| `guard-webview-page-picker.sh` | pressing a color input asks the shell as `domicile-picker` (`color`, with the value, the page's suggested color and the input's box in the element's pixels) in place of Chrome's picker (patch 0182), and the color the shell picks reaches the page; its control cancels and the page keeps black |
| `guard-webview-chrome-sheets.sh` | a page in a `<webview>` has no `PaymentRequest`, which asks with a Chrome sheet (patch 0183, `RefuseChromeDialogs`); its control is the same page seeing `navigator.credentials` and document picture-in-picture |
| `guard-webview-sign-in-with.sh` | a page's "Sign in with" (FedCM) request asks the shell as `domicile-identity` (`accounts`, with the site, the provider, its account and what signing in shares) in place of Chrome's account chooser (patch 0212); choosing the account gets the page the provider's token, navigating away withdraws the step (`domicile-identity-withdrawn`), and dismissing rejects the request |
| `guard-webview-video-picture-in-picture.sh` | a video the shell's context menu puts in picture-in-picture is listed to the shell for its window with its place in its page in the first list that sizes it (patch 0224), and its `<app>` fires `domicile-picture-in-picture-shown` once it draws it, in place of Chrome's floating window (patch 0213); the shell shows it in an `<app picture-in-picture>`, and its close pauses the video and takes it off the list; its control is the video playing before the request |
| `guard-webview-print.sh` | a browser window's `print()`, then its page's own `window.print()`, each start and finish a print through the system dialog, with no Print Preview |
| `guard-webview-beforeunload.sh` | `closeBrowserWindow` on a page whose `beforeunload` asks to stay asks the shell as a `beforeunload` dialog; Cancel keeps the window and Leave closes it |
| `guard-webview-fullscreen.sh` | a page enters fullscreen from its own button, the shell hears it as `pageFullscreen`, and Escape (typed on a swapped Caps Lock) and `exitPageFullscreen()` each take it out |
| `guard-webview-wake-lock.sh` | a page's `navigator.wakeLock` turns the shell's `wakeLock` on, and its release turns it off (patch 0158) |
| `guard-webview-context-menu.sh` | a right click fires `domicile-context-menu` with the link and image under it; its `inspect` opens DevTools in a browser window (patch 0092); a right click in DevTools draws its HTML menu; closing the inspected window closes DevTools' too, and the engine survives it |
| `guard-webview-spellcheck.sh` | a misspelled word's `domicile-context-menu` carries it and the suggestions of the dictionary beside the engine (patch 0246); `replaceMisspelling` replaces it; `add-to-dictionary` stops another being misspelled. Control: a `spellcheck="false"` field's menu carries no word |
| `guard-webview-new-window.sh` | a `target="_blank"` form opens a browser window, the shell's `<webview window>` shows it, and its page gets the form's POST |
| `guard-webview-window-open.sh` | a page's `window.open()` returns a handle, the window is listed at the size it asked for, keeps its opener and name, and posts back to its opener (patch 0115) |
| `guard-webview-private.sh` | a cookie set in a `<webview private>` reaches private pages and windows, never ordinary ones; a private window is listed `isPrivate`; the cookie is gone once every private page closes |
| `guard-webview-partition.sh` | storage in a `<webview partition>` is apart from the user's and from other partitions; a window from `openBrowserWindow(url, partition)` is listed and stored in its partition; `persist:` outlives a restart and any other name does not |
| `guard-browser-protections.sh` | a profile's protections reach its pages: in the default profile, with every one on, a page's `navigator.globalPrivacyControl` is true, its request carries `Sec-GPC: 1`, and a frame from another site cannot keep a cookie; the control is `work`, with every one off, whose same page sees none of them |
| `guard-ad-blocking.sh` | a profile's ad blocking reaches its pages (patches 0287 and 0292): with a list naming `/ads/*`, an exception for `/ads/allowed.js` and the user's rule `/mine/*`, the default profile (standard) blocks another site's listed script and not the page's own, `strict` blocks both, the rule blocks in either, and the exception and an unlisted script load; no blocked script reaches the server. The same list's element rules hide, in default and `strict` alike, the site's own `.site-promo`, a generic class, a generic `div[data-ad]` and a class the page adds after it loaded (CosmeticFiltering, patch 0292), and not the site's exception or an unnamed element. A link to the other site loses its `fbclid`, and in `strict` its `utm_source` (LinkTrackingThrottle). The page it lands on reads its canvas, pixels, audio and processor count a little off from `off`'s, the same canvas the same way twice, in default and `strict` (patch 0293). A cookie banner list naming `/consent/*` and `.cookie-notice` blocks that script and hides that banner in default and `strict`, and not in `banners`, a profile on standard with `hide_cookie_banners` off. The list's scriptlet for the page's site (`127.0.0.1##+js(guardlist)`), from a resources file the guard writes as `scriptlet_resources`, has run before the page's first script in every profile but `off`, and the cookie banner list's in default and `strict`, reading the `scriptletGlobals` uBlock Origin's read (CosmeticFilters, patch 0297). In default and `strict`, a `$redirect=noop.js` rule's script runs the resources file's stand-in and never reaches the server, a `$removeparam=trk` rule takes `trk` off a fetch, the list's `$csp=img-src 'none'` refuses the page an image, and a script a server redirects to a listed address is blocked (AdBlockingLoader), and the procedural filter `127.0.0.1##div:has-text(a procedural ad)` hides `#proc` (CosmeticFilters::RunProcedural, patch 0297). The control is `off`, which loads, shows, keeps and tells every one, runs no scriptlet, changes no request and hides nothing by its text |
| `guard-ad-blocking-before-config.sh` | a page the shell loads before the compositor's `browser_profiles` arrive (the stand-in sends them 3 s after its welcome) waits for the config's first blocker and is blocked as a page loaded after it: another site's listed script and the user's rule blocked, the page's own and the exception loaded (AdBlocking::WhenReady, `ready_` in a desk's engine). The control is the count of requests that waited: none means the page loaded after the config and proved nothing |
| `guard-site-privacy.sh` | a shell turns a page's ad blocking off for its window (`setBlockAdsAndTrackers("off", "window")`): that window loads every script and another on the same site is still blocked; off for the site reaches both windows; clearing it blocks again. At each step the shell reads the mode, where it came from (`blockAdsAndTrackersSetFor`) and the count (`blockedCount`): 3, then 0. Then, as the Settings app does, the command socket sets the site to strict (`set_site_privacy`), lists it (`site_privacy`) and clears it, and the open page hears each change without a load. Then the same for the protections, on the landing page a link with tracking leads to: tracking kept in links for a's window (`setPrivacyProtection("removeTrackingFromLinks", false, "window")`) reaches a's link and not b's; both protections off for the site keeps b's link's click id and reads its device truly, against b's hidden read before; clearing them hides and removes again; and the command socket sets, lists and clears a site's link tracking alone (`"protections"`) |
| `guard-popup-blocking.sh` | a website page's popups are blocked (patch 0301, `popup_blocking.h`): with a list naming `/popad/*$popup`, a page in the default profile that opens a window without a click and one at `/popad/win` gets null from each `window.open()`, the engine logs why (without a click, then the lists' rule), the shell's view lists both in `blockedPopups()`, oldest first, and `openBlockedPopup()` opens the first after all, with no opener. The listed window's page is never served, and the rule blocks no request: `/popad/req.js` loads. The controls are `allowed`, a profile with `block_popups` off, and `off`, with ad blocking off, which open both windows, with their opener. Then the guard clicks two pages that each open a window and, once it loaded, leave on their own: `popunder` for `/punder/land`, which `/punder/*$popunder` names with the window's page as the context, and `tabunder`, hidden by the shell as a tab behind the window, for another site. Both stay (PopupThrottle, with WatchPopup from `WebViewGuest::AddNewContents`), the shell is told `popunder` and `tabUnder`, and `openBlockedPopup()` takes each where it tried to go. Each is the other's control: the popunder's page is shown, and no rule names the tab-under's address |
| `guard-webview-will-navigate.sh` | a page's own navigation asks the shell as `domicile-will-navigate`; `preventDefault()` keeps it from being requested (patch 0134); the shell's own `src` does not ask |
| `guard-webview-app-window.sh` | an app window (`open_url` with `"app":true`) is listed `isApp` and records no visits; an ordinary window opened after it is recorded; the shell's `openAppWindow` opens a window listed `isApp` |
| `guard-app-window-reuse.sh` | an app window with an id is reused by `"reuse":"focus"` and `"navigate"` (`open_url`, and the shell's `openAppWindow`) instead of opened again, and asks to be in front; `navigate` loads the address in it; `countBrowserWindowMatches` counts in a drawn window |
| `guard-webview-survives-load-shell.sh` | a browser window's page keeps running across `load_shell`, and the new shell's `<webview window>` shows it |
| `guard-webview-hidden.sh` | a browser window's page is hidden while its `<webview>` is `display: none`, visible once shown, and hidden again after; once shown it never blinks `hidden` (patch 0162) |
| `guard-webview-moved.sh` | a browser window's page is attached again and visible after its `<webview>` moves in the shell's document, as React's `insertBefore` does |
| `guard-webview-discard.sh` | `discardBrowserWindow()` unloads the page of a window no `<webview>` shows, which loads with its history and scroll once shown; a shown window, an extension's popup window and a DevTools window stay; a mounted window that is not rendered is unloaded too, and loads once rendered; a forced shortage of memory unloads a plain page and leaves one typed into, and unloads nothing while the shell listens for it; `NEGATIVE=1` unloads nothing |
| `guard-webview-paused.sh` | a window whose page is paused on a `confirm()` slides and shrinks without the shell waiting for the page: no embed while paused waits, from the engine's own log (patches 0155, 0295) |
| `guard-animation-main-frames.sh` | a composited transform slide runs without a main frame for each of its frames: the field trial testing config has no `CompositedAnimationsForceMainFrames` study (patch 0196); `NEGATIVE=1` forces them and must see one a frame |
| `guard-webview-scale-animation.sh` | a window an animation scales keeps its page's raster scale, so the page is not rastered again each frame (patch 0233); `NEGATIVE=1` scales in static steps and must see a new surface each step |
| `guard-webview-reshown-tiles.sh` | a window hidden and shown again draws from the tiles its page kept, so the page is not rastered again (patch 0252), and the page's compositor viewport never goes to 0x0 while hidden (patch 0265); `NEGATIVE=1` shows it again at a new scale and must see rasters |
| `guard-webview-slide-screen-rects.sh` | a window a transform animation slides keeps its page's place until the slide ends, so the page gets no screen-rect update and main frame each frame, and gets its new place at the end (patch 0281); `NEGATIVE=1` slides on `left` and must see one a frame |
| `guard-webview-hidden-theme.sh` | a window hidden while the desktop's theme turns dark is drawn dark the first time it is shown again, not in the old theme (patch 0285); `NEGATIVE=1` turns the page dark itself while hidden, which nothing paints, and must see the stale light frame first |
| `guard-webview-crash.sh` | a page whose renderer crashes sets `renderProcessGone` to `crashed`, its view draws nothing over the shell, and `reload()` brings it back (patch 0124) |
| `guard-webview-permissions.sh` | a page's `getUserMedia` asks the shell over `domicile-permission-request`; the shell's allow reaches the page and is stored for the site (patch 0103) |
| `guard-webview-media-devices.sh` | a `<webview>` lists the fake cameras, and `setMediaDevice` puts the chosen one first, the camera a page that names none gets (patch 0117) |
| `guard-reopen-closed.sh` | a closed browser window restored by `restoreClosedBrowserWindow` comes back once, as a new listed window, at the entry it was at with its back entry (`history.length` 2), not its first page (DeskWindows::KeepClosed, WebViewGuest::RestoreHistory); a second restore and a closed private window's answer none. The control asks while the window is still open: none, and its page loads once |
| `guard-webview-count-matches.sh` | a `<webview>`'s `countMatches` counts a selector in its page's document, not the shell's, and throws a `SyntaxError` for a bad selector; `nextMatchCount` answers a differing count at once and hears the page add a match |
| `guard-webview-click-match.sh` | a `<webview>`'s `clickMatch` clicks a selector's first match in its page's document, so the page hears the press, answers `false` and clicks nothing for a selector the page has none of, and throws a `SyntaxError` for a bad selector |
| `guard-webview-upload.sh` | `<input type="file">` asks the shell over `domicile-file-chooser`, and the page reads the chosen file (patch 0053) |
| `guard-webview-download.sh` | a download asks the shell, even while an earlier one's question is unanswered, lands at the chosen path (patch 0053), and is listed on the desk in progress, then as finished, with its path, until the shell removes it; a second, answered late, stays listed while its file is there and leaves once the file is moved |
| `guard-extension-download.sh` | an extension worker's download with `saveAs: false` saves to Downloads without asking (patch 0307). Control, in the same run: one naming no `saveAs` asks and saves nothing. Headless |
| `guard-extension-tab-partition.sh` | a tab an extension opens with `tabs.create` from a page in a partition of its own, as an app's is, is listed in no partition and its content script runs there (`WebViewGuest::RequestWindow`). Control, in the same run: the content script does not run in the partitioned page. Headless |
| `guard-webview-save-picker.sh` | `showSaveFilePicker()` asks the shell (patch 0086) |
| `guard-webview-passkey-extension.sh` | WebAuthn requests reach an extension on `chrome.webAuthenticationProxy` (patches 0048, 0069, 0084) |

## Extensions

Headless.

| Guard | Checks |
|---|---|
| `guard-webview-content-script.sh` | a `--load-extension` content script runs in a `<webview>` |
| `guard-extension-installer.sh` | an extension named in the compositor's `extensions` message is installed (patch 0055) |
| `guard-extension-in-private.sh` | an extension the private profile switches on runs in a `<webview private>`; switched off there it does not |
| `guard-extension-reload.sh` | `load_unpacked` on the command socket reloads an extension in both of two browser profiles, after an edit and from another directory; an edit it is not sent for runs in neither |
| `guard-extension-tray.sh` | the tray event, popup, its auto-resized size and `window.close()` (patch 0056) |
| `guard-extension-menu.sh` | `installedExtensions` lists every extension with its settings; `configureExtension()`, `setExtensionEnabled()` and `uninstallExtension()` change it, and refuse what the config owns |
| `guard-extension-commands.sh` | `extensionCommands` has an extension's keys; `runExtensionCommand()`, `extensionMenu()` and `runExtensionMenuItem()` reach its service worker, and `_execute_action` asks for its popup |
| `guard-extension-kept-key.sh` | an installed extension whose suggested key is not bound takes it at its next start (patch 0288). Control: a key the person cleared stays clear. Headless |
| `guard-extension-page.sh` | an extension's key pressed in a page of the default and of another browser profile runs its command in that profile and never reaches a page that cancels every key; a private page where the extension is off keeps the key; a shell that listens for `extensioncommandpressed` gets the command, and the engine does not run it; the extension's item in a page's context menu runs, and not once its page is gone. Control: with no extension the page gets the key and the menu has no items. Headless |
| `guard-extension-open-popup.sh` | `action.openPopup()` reaches the shell as `extensionpopuprequested` |
| `guard-extension-side-panel.sh` | `sidePanel.open()` opens the side panel's page as a popup window with no size, which the shell tiles |
| `guard-webview-tabs.sh` | `tabs.query` and `tabs.setZoom` target the focused `<webview>` (patch 0057), `webNavigation.getAllFrames` lists its page, `tabs.detectLanguage` is refused, `tabs.group` groups it so `tabs.query({groupId})` finds it, `chrome.debugger` stays attached to it through `Page.reload` (patch 0305), which reloads the tab and not the shell (patch 0309), and `tabs.remove` resolves only once the other window is gone, so `tabs.query` no longer lists it |
| `guard-webview-active-tab.sh` | a tray click grants `activeTab` to the focused tab |
| `guard-click-activates-tab.sh` | a person's press into a browser window that is not the active tab makes it the active tab before its page's focus handlers run: an extension that asks for the active tab as the page's field takes focus, as Bitwarden does, gets the pressed page, with the shell's renderer busy so its own focus cannot have told the browser first. Control, in the same run: the page's load, before the press, found the other window active |
| `guard-webview-popup-window.sh` | `windows.create({type: "popup"})` opens a browser window the shell draws at the requested size |
| `guard-no-chrome-component-extensions.sh` | a profile loads neither Gemini in Chrome's nor Contextual Tasks' component extension, read from the Preferences the engine writes as it exits, which must still have the PDF viewer (patch 0296). Control: an extension from `--load-extension` is in them, found by its directory. Headless |

## Spikes

Standalone checks of `<app>` embedding. Run by hand unless noted.

| Script | Does |
|---|---|
| `spike.sh` | runs one spike step; the producer's exit code is the result. `guard-css-and-resize.sh` calls it |
| `spike-page.html`, `spike-css-page.html`, `spike-resize-page.html` | the pages for `spike.sh` and the CSS run, served from `domicile://shell/`, the only origin with `<app>` |
| `spike-engine.sh` | drives `libdomicile_engine.so` from a C process |
| `spike-dmabuf.sh` | imports, submits and releases a real dmabuf; under `under-wayland.sh` |
| `spike-iframe.sh` | compares `<app>` with an out-of-process `<iframe>`. Does not run: its page is an http page, which has no `<app>` |
