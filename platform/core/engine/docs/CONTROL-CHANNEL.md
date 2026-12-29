# Control channel and command socket

The engine has two channels to the rest of Domicile:

- **Control channel** (`DomicileHost`): the shell page and the compositor.
- **Command socket** (`--domicile-command-socket`): the supervisor and the
  engine.

## Control channel

- `DomicileHost` is the shell's API. No page script can find it:
  `DomicileShell` runs the module the shell document names, builds the
  SDK's `Domicile` over the host with the bundled layer (`domicile_layer.js`)
  and passes it into `Shell(root, domicile)`. There is no
  `navigator.domicile` or `window.domicile`. A guard exports `HostShell` to
  be handed the host itself ([GUARDS.md](GUARDS.md)).
- The browser process speaks the wire protocol (JSON lines to the
  compositor). The page sees typed WebIDL values, so it cannot send a
  malformed message.
- Cost: adding a message is an engine change, and so needs an engine release.

### Members

- **Outbound:** `spawn`, `search_files`, `call_system`,
  `answer_portal_request`, `copy_clipboard_entry`, `remove_clipboard_entry`,
  `activate_tray_item`, `dismiss_notifications`, `invoke_notification_action`,
  `reply_to_notification`, `focus_app`,
  `focus_chrome`, `sync_frames`, `close_app`, `take_over`, `give_back`, `answer_agent`, `set_app_bounds`, `set_desktop_size`,
  `set_device_pixel_ratio`, `set_theme`, `theme_captured`, `unlock`, `lock`,
  `key`, `text_input`, `key_for_input_method`, `pointer_motion`,
  `pointer_leave`, `pointer_button`, `pointer_axis`, `pointer_relative`,
  `pointer_constrained`, `pointer_pinch`, `pointer_swipe`, `pointer_hold`,
  `touch`, `drag_contents`, `drag`.
  The browser also sends `hello` on connect, with `checked` saying whether
  it is a checked build (DCHECKs on), `activity` for its own
  input, with its kind, for the idle clock, `desk_pointer` for
  each pointer move, `desk_cursor` for each change of the pointer's
  image, for screen casts, and `pointer_swipe` and `pointer_hold` for each
  touchpad swipe or hold the shell did not grab, and `engine_fault` for a
  bug the engine caught in itself (`DeskFaults`), which the compositor logs
  as an error and shows as an urgent notification with a "Report it"
  button. For agents' seats it sends `agent_input_reached` and
  `person_in_agents_window`
  ([AGENT-SEATS.md](/docs/architecture/AGENT-SEATS.md#browser-windows-at-desk-positions)).
- **Inbound:** `welcome`, `app_appeared`, `app_titled`, `app_desktop_id`,
  `app_resized`, `app_min_size`, `app_max_size`, `popup_placed`, `app_closed`,
  `app_cursor`, `app_presented`, `app_suspended`, `app_transient_for`,
  `app_urgent`, `app_launched_from`, `app_inhibits_shortcuts`,
  `app_pointer_constraint`, `app_anchored`, `input_method`, `composition`,
  `key_passed`, `agent_input`, `browser_profiles`,
  `browser_toplevel_ids`, `modifiers`,
  `found_files`,
  `clipboard`, `seats`, `theme`,
  `windows_theme`, `appearance`, `focus_changed`, `focus_requested`,
  `displays`, `keymap`, `extensions`, `force_dark`, `spellcheck`, `tray`, `notifications`, `shell_config`,
  `idle`, `locked`, `system`, `portal_requests`.
- **Handled in the browser, never sent to the compositor:** `grab_shortcut`,
  `ungrab_shortcut`, `warp_pointer`, `confine_pointer`, `PointerPosition`, `WatchPointer`, and
  `ShellRan`/`ShellFailed`, which
  `DomicileShell` sends once the shell's module ran or did not, for
  `load_shell` (below).
- **Not from the compositor:** `browserwindowschanged`, the desk's browser
  windows, which the browser owns
  (`components/domicile/mojom/browser_windows.mojom`),
  `castsinkschanged`, the TVs the browser's Media Router finds
  (`components/domicile/mojom/cast_sinks.mojom`), `downloadschanged`, the
  desk's downloads (`components/domicile/mojom/downloads.mojom`),
  `watchedpointerchanged`, the pointer a page watches (`WatchPointer`), and
  `compositorreplaced` (below).

### Members with special handling

- **`spawn`** may name `from`, where the launch started, such as
  `"launcher"`. The compositor keeps it with the activation token it mints
  for the launch. When a window activates with that token, it sends
  `app_launched_from` with the window's id and `from`, before its
  `focus_requested`, and the shell lists it as the window's `launchedFrom`.

- **`pointer_pinch`** comes from `<app>` default input handling. It carries
  begin, update and end with the native device, unsigned millisecond clock,
  finger count, absolute scale, relative rotation and cancellation. The shell
  claims the default action by canceling the `wheel` event; it needs no routing
  method or generated SDK member for native-client forwarding.
- **`touch`** comes from `<app>` default input handling of touch pointer
  events. It carries `down` and `motion` with the point's `id` and its `x`
  and `y` in the client's coordinates, `up` with the `id`, and `cancel`,
  which ends every point on that window. `time` is the event's unsigned
  millisecond clock.
- **`drag`** comes from `<app>` default handling of a page's drag events:
  `motion` with `x` and `y` in the client's coordinates, `leave` or `drop`.
  Before a new drag's first one the browser sends **`drag_contents`**, each
  item's MIME types and base64 bytes, which the page never has. See
  `components/domicile/browser/page_drag.h`.
- **`call_system`** and **`system`** carry the shell's system calls. The
  browser wraps the page's request as a `system_request` line and relays
  `system_reply`, `system_event` and `system_end` lines whole, as a
  `MessageEvent`. It reads nothing else of them; the compositor checks each
  call. See `components/domicile/browser/system_call.h` and
  [SHELL-SYSTEM-ACCESS.md](/docs/SHELL-SYSTEM-ACCESS.md).
- **`portal_requests`** and **`answer_portal_request`** carry portal dialogs.
  See [PORTALS.md](/docs/PORTALS.md).
  - The browser relays `portal_requests` whole, as a `portalrequests`
    `MessageEvent`, and reads nothing but `type`.
  - The renderer keeps the latest line and sends it again to a listener added
    later, so a shell that listens late sees pending dialogs.
  - The browser wraps the page's answer, which must be a JSON object with a
    string `kind`, as an `answer_portal_request` line. See
    `components/domicile/browser/portal_request.h`.
- **`tray`**: each item carries the `bus` it answers on and its dbusmenu
  `menu` path, so a shell drives the menu with `call_system`. See
  [SYSTEM-TRAY.md](/docs/architecture/SYSTEM-TRAY.md).
- **`shell_config`** stops in the renderer. `DomicileHost` reads its keys to
  resolve the chords `grabShortcut` is given by name; they do not reach the
  page. Its `options`, the config's `shell_options` as JSON text, become
  `shellOptions`, with a `shelloptionschanged` event when they change.
- **`keymap`** stops in the browser process. It is the xkb keymap the
  compositor compiled from `input.keyboard`, and it feeds Chromium's
  `KeyboardLayoutEngine`. Without it, off ChromeOS, every printable key decodes
  to `DomKey::UNIDENTIFIED`. See `components/domicile/browser/keyboard_layout.h`.
- **`appearance`**'s `cursor` stops in the browser process. It is the
  desk's XCursor theme and size, which the DRM platform draws the pointer
  from. See `ui/base/cursor/domicile/desk_cursor_theme.h` and
  `ui/ozone/platform/drm/domicile/drm_cursor_factory.h`.
- **`appearance`**'s `cursor_hiding` stops in the browser process. It is
  when the desk hides the pointer: after `after_ms` without pointer input, and
  on typing if `when_typing`. See `components/domicile/browser/pointer_hiding.h`.
- **`extensions`** stops in the browser process. It is the desk's
  `[extensions]` list, installed into the profile by
  `chrome/browser/domicile/domicile_extension_installer.h`, with each
  extension's `settings` (`domicile_extension_settings.h`). See
  [EXTENSIONS.md](/docs/architecture/EXTENSIONS.md).
- **`force_dark`** stops in the browser process. It is the desk's
  `theme.force_dark`: hosts whose pages Chromium's auto dark mode draws dark
  while the theme is dark. See `components/domicile/browser/force_dark.h`.
- **`spellcheck`** stops in the browser process. It is the desk's
  `spellcheck`: whether pages check spelling, and in which languages. Every
  profile takes it (`chrome/browser/domicile/domicile_spellcheck.h`). The
  dictionaries ship in the engine's `dictionaries/` folder and are never
  downloaded (patch 0246).
- **`grab_shortcut`**: the browser holds the grabbed set and matches it in
  `WebViewGuest::PreHandleKeyboardEvent`. The compositor cannot do this: keys
  typed into a `<webview>` guest never reach it. A match comes back as a
  `shortcut` event. A guest's release of a grabbed key or a modifier comes
  back as `ShortcutReleased`, which the page pairs with the press as
  `shortcutrelease`. Chromium drops key-ups after a key-down the delegate
  took, so patch `0100` prehandles every key-up. See `components/domicile/browser/shortcut_registry.h`.
- **`ungrab_shortcut`**: the page's `ungrabShortcut` answers one
  `grabShortcut` by name; the last one sends it. Claims are per page, and a
  closed page's are dropped when an open page lets go of the chord.
- **`app_inhibits_shortcuts`**: a window holds a
  `zwp_keyboard_shortcuts_inhibitor_v1`. It sets
  `DomicileWindow.inhibitsShortcuts`, and while that window has the keyboard
  the page's grabbed chords are its keys. See
  [KEYBINDINGS.md](/docs/architecture/KEYBINDINGS.md).
- **`warp_pointer`**: the browser owns the pointer (a DRM cursor plane on a
  tty, the host's pointer when nested), so the compositor cannot move it.
  - Use: focus-follows-mouse desktops. After a keyboard focus change, the
    shell moves the pointer onto the newly focused window.
  - A page may move the pointer only within its own box. Coordinates outside
    are clamped.
  - The warp happens only while the pointer is over one of `only_over` and not
    over `unless_over`, boxes in the page's coordinates, by `DeskPointer`'s
    position. The page cannot see the pointer over a browser window's page.
  - Logic and tests: `components/domicile/browser/pointer_warp.h`. Execution:
    `chrome/browser/domicile/domicile_pointer_warp.cc`.
  - The move that lands a warp reaches no client as relative motion: nobody
    moved the mouse. See `components/domicile/common/warp_landing.h`.
- **`PointerPosition`**: answers where the pointer is on the desk, in the
  shell page's coordinates, from `DeskPointer::Now()`, or none off the desk.
  The page cannot see the pointer over a browser window's page.
  - Use: showing something at the pointer, such as the keyboard layout after
    a switch.
  - Logic: `components/domicile/browser/desk_pointer.h`. Tests:
    `ControlChannelTest.WhereThePointerIsComesFromTheBrowser`.
- **`WatchPointer`**: while the page watches, the browser sends it
  `PointerMoved` with each move `DeskPointer` hears, and once at the start.
  - Use: something that follows the pointer, such as the keyboard layout
    after a switch.
  - Privacy: only the shell's origin binds the control channel, so no
    website or app module can watch. The browser sends nothing while the
    page does not watch, and the watch ends with the page.
  - Cost: Blink fires at most one `watchedpointerchanged` per frame
    (`EnqueueUniqueAnimationFrameEvent`), however fast the mouse reports.
    While watched, each move asks the shell's page for a frame.
  - Tests: `ControlChannelTest.APageHearsThePointerOnlyWhileItWatches`, and
    `guard-desk-state.sh` on the real engine.
- **`confine_pointer`**: holds the pointer inside boxes in the page's
  coordinates, for a game or VM viewer whose `zwp_pointer_constraints_v1`
  confinement the shell took. An empty list lets go, as does the page going
  away.
  - Boxes are clipped to the page's own box. Only the DRM cursor is held,
    through `OzonePlatform::SetDomicilePointerConfinement`; nested or
    headless it answers false.
  - The DRM cursor clamps each mouse and tablet move in the confining
    window's pixels, so a box across a seam holds on both monitors. Warps
    are not held.
  - Logic and tests: `components/domicile/browser/pointer_warp.h` and
    `ui/ozone/platform/drm/domicile/drm_pointer_confinement.h`. Execution:
    `chrome/browser/domicile/domicile_pointer_confinement.cc`.
- **`app_pointer_constraint`** carries the window's `region` beside its
  `constraint`: rectangles in the window's surface coordinates, `null` for the
  whole window, read as `DomicileWindow.pointerRegion`.
- **`pointer_relative`** carries `dx`/`dy`, the page's `movementX/Y`, and
  `dx_unaccel`/`dy_unaccel`, the device's own motion before acceleration.
  On a console libinput reports it and it rides the `PointerEvent` from the
  mouse to the `<app>` (`ui/events/domicile/unaccelerated_motion.h`). A
  device that reports none sends the accelerated motion for both.
- **A compositor that hangs up** is replaced, not fatal. The browser:
  - answers each of the page's open system calls with a failed
    `system_reply` or `system_end` of kind `compositor_gone`, and closes each
    window the old compositor had with `app_closed`;
  - drops queued `system_request` lines and keeps the page's other lines for
    the next compositor;
  - dials again for `kReachFor`, sends `hello`, then fires
    `compositorreplaced`.
  The SDK's watches listen again on `compositor_gone`. See
  [ENGINE-FORK.md](/docs/architecture/ENGINE-FORK.md#a-compositor-restart).
- **`activity`** is the browser's, not the page's. `StartDeskActivity`
  (`chrome/browser/domicile/domicile_desk_activity.h`) watches
  `ui::UserActivityDetector` for pointer motion, and `ui::PlatformEventSource`
  for keys, touches and the pointer's other input, each at most every 200 ms.
  Every control channel sends it while a compositor is connected, with `kind`:
  `key`, `pointer`, `pointer_motion`, `touch` or `other`
  ([IDLE.md](/docs/IDLE.md#ignoring-pointer-motion)). See
  `components/domicile/browser/desk_activity.h` and `desk_activity_reporter.h`.
- **`desk_pointer`** is the browser's too. `StartDeskPointer`
  (`chrome/browser/domicile/domicile_desk_pointer.h`) watches aura's mouse
  moves and drags, and sends `at`, in the shell page's CSS pixels, or no `at`
  while there is no shell. With it go `windows`, each browser window whose
  page is under the pointer, as `id` and `at`, a fraction of that page, for
  browser window casts. A repeat of the last place is dropped. See
  `components/domicile/browser/desk_pointer.h`.
- **`desk_cursor`** is the browser's too: the pointer the DRM platform puts
  on screen (`DrmCursor`, patches 0138 and 0163), stood upright for its
  panel, through `ui/base/cursor/domicile/desk_cursor_image.h`. `image` has `size` and
  `hotspot` in pixels, `scale` in pixels a logical pixel, and `bgra`, the
  first frame as premultiplied BGRA in base64. No `image` while the pointer
  is hidden. Sent after `hello` too, once the platform has set one.
- **`displays`** is an attribute, `domicile.displays`, with a
  `displayschanged` event. A component that mounts late can read it.
  - `null`: the compositor has not described a desktop yet.
  - `[]`: the desktop has no screens.

### Outside the control channel

- **App modules:** an app's `DomicileAppHost` uses
  `components/domicile/mojom/app_channel.mojom`. The browser opens its own
  connection to the compositor, says `app_hello`, and carries `call_system`
  and the `system` event only. It binds for an app's origin in the window
  pinned to that app. A compositor that hangs up ends its calls and is
  dialed again, as above, with no `compositorreplaced`. See
  [APP-MODULES.md](/docs/architecture/APP-MODULES.md).
- **Extension tray:** the `extensions` event, `activateExtension()`, and
  extensions' commands and menus use
  `components/domicile/mojom/extension_tray.mojom`, a separate browser-side
  pipe. Action state is the browser's own; the compositor never sees it. See
  `chrome/browser/domicile/domicile_extension_tray.h`.
- **Fetches with the profile's cookies:** `fetchWithCookies()` uses
  `components/domicile/mojom/shell_fetch.mojom`, a browser-side pipe bound
  only for the shell's origin (patch 0119). The browser sends a GET or a POST
  from the shell profile's default storage partition, and computes
  `SAPISIDHASH` from the SAPISID cookie itself. A GET has no initiator; a POST
  is a same-origin CORS request from its address's own origin, so it gets
  that `Origin` and `Sec-Fetch-Site: same-origin`.
  - Refusals, redirects and the hash:
    `components/domicile/browser/shell_fetch.h`, unit tested.
  - The request: `chrome/browser/domicile/domicile_shell_fetch.h`.
  - Shell side: [SHELL-SYSTEM-ACCESS.md](/docs/SHELL-SYSTEM-ACCESS.md#the-browsers-cookies).
- **Shader effects:** `registerShaderEffect()` and the `shadereffectlost`
  event use `components/domicile/mojom/shader_effects.mojom`, a browser-side
  pipe bound only for the shell's origin (patch 0273). The browser hands the
  SkSL to viz, which compiles it. The compositor never sees it. See
  [MOTION.md](/docs/architecture/MOTION.md#shader-primitive).
- **Tabs:** to `chrome.tabs` and `chrome.windows`, every `<webview>` is a tab
  and the desk is one window. See `chrome/browser/domicile/domicile_desk.h`.
  Patch 0057 routes Chrome's tab lookups to `DomicileDesk`. Fork versions of
  some `chrome.tabs`/`chrome.windows` functions replace Chrome's.

### Typed values

- **Sizes are `double`.** The compositor sends `f64`, so `800.0` arrives with
  a decimal point. Reading it as an integer gives zero.
- **Modifiers** are `altKey`, `ctrlKey`, `shiftKey`, `metaKey`. The compositor
  has already resolved xkb's masks against the keymap.
- **Shortcuts** are grabbed by chord name, `grabShortcut("Meta+Shift+l")`. A
  `shortcut` event carries the `chord`, `keycode`, `altKey`, `ctrlKey`,
  `shiftKey` and `metaKey`. `keycode` is an evdev code.

### Adding a message

1. Add it to the mojom, the IDL, the browser-side serializer and the Blink
   method. A message that stops in the browser process skips the Blink side.
2. Add it to [Members](#members).
3. For a new event type, declare its name in `domicile_event_names.h`, define
   it in `domicile_event_names.cc` and add its `on<name>` and `setOn<name>` to
   `domicile_host.h`, all in `src/third_party/blink/renderer/modules/domicile/`,
   beside its `on<name>` in the IDL. They are written out, not generated by a
   macro, so the security gate reads each name as it is.
   - Do not use Blink's `event_type_names.json5`. Most of Blink includes its
     header, so a change there recompiles most of Blink.
   - `platform/core/engine/tests/test-engine-event-names.sh` checks that this list, the host's
     handlers, the IDL and the events `guard-windows-state` fires agree.
4. Run `bun run generate` in `platform/sdk/core` to regenerate the SDK's
   `domicile-host.ts` from the IDL. An event dispatched as anything but a
   plain `Event` also needs its type in `EVENT_TYPES` in
   `codegen/generate-domicile-host.ts`, since `EventHandler` does not say.
   `platform/core/engine/tests/test-host-types-match-the-idl.sh` fails until the file is current.

## Command socket

`--domicile-command-socket <path>` makes the engine bind a Unix stream socket.
The supervisor connects, sends one JSON line, reads one reply, and closes.

```
{"type":"load_shell","version":1,"root":"/x/dist","module":"shell.js"}
{"type":"loaded"}   |   {"type":"refused","why":"…"}

{"type":"run_app","version":1,"root":"/opt/notes","module":"notes.js"}
{"type":"opened"}   |   {"type":"refused","why":"…"}

{"type":"open_url","version":1,"url":"https://example.com/"}
{"type":"open_url","version":1,"url":"https://example.com/","app":true}
{"type":"open_url","version":1,"url":"https://example.com/","agent":"agent-3"}
{"type":"opened","window":"7"}   |   {"type":"refused","why":"…"}

{"type":"browser_windows","version":1}
{"type":"browser_windows","windows":[{"id":"7","focused":true,"width":1280,"height":720}]}

{"type":"site_permissions","version":1}
{"type":"site_permissions","defaults":{"camera":"ask",…},"sites":[{"origin":"https://meet.example","permission":"camera","setting":"allow"}]}

{"type":"set_site_permission","version":1,"origin":"https://meet.example","permission":"camera","setting":"block"}
{"type":"set"}   |   {"type":"refused","why":"…"}

{"type":"site_privacy","version":1}
{"type":"site_privacy","sites":[{"profile":"work","site":"nytimes.com","block_ads_and_trackers":"off","protections":{},"hidden":[{"selector":".promo","name":"Newsletter"}]},{"profile":"work","site":"maps.example","block_ads_and_trackers":null,"protections":{"hide_device_details":false},"hidden":[]}]}

{"type":"set_site_privacy","version":1,"profile":"work","site":"nytimes.com","block_ads_and_trackers":null}
{"type":"set_site_privacy","version":1,"profile":"work","site":"maps.example","protections":{"hide_device_details":null}}
{"type":"set_site_privacy","version":1,"profile":"work","site":"nytimes.com","show":[".promo"]}
{"type":"set"}   |   {"type":"refused","why":"…"}

{"type":"load_unpacked","version":1,"directory":"/home/me/src/my-extension"}
{"type":"loaded_unpacked","id":"…"}   |   {"type":"refused","why":"…"}

{"type":"uninstall_extension","version":1,"id":"…"}
{"type":"uninstalled"}   |   {"type":"refused","why":"…"}

{"type":"config_extensions","version":1}
{"type":"config_extensions","ids":["…"]}

{"type":"extensions","version":1}
{"type":"extensions","extensions":[{"id":"…","name":"…","description":"…","version":"1.0","enabled":true,"options_url":"chrome-extension://id/options.html","settings":{"private":false,"site_access":"all_sites"},"commands":[{"name":"lock_vault","description":"Lock the vault","keys":"","blocked":{"keys":"Ctrl+Shift+K","holder":"the desktop"}}],"icon_path":"/home/…/icons/128.png"}]}

{"type":"set_extension_enabled","version":1,"id":"…","enabled":false}
{"type":"set_extension_enabled","version":1,"id":"…","enabled":true,"profile":"work"}
{"type":"set"}   |   {"type":"refused","why":"…"}

{"type":"browser_profiles","version":1}
{"type":"browser_profiles","default_profile":"personal","default_private_profile":"private","profiles":[{"id":"work","name":"Work","color":"#d97706","private":false,"extensions":[{"id":"…","enabled":true,"locked":true}]}],"sites":[{"site":"github.com/acme","profile":"work","pinned":true}]}

{"type":"pin_browser_site","version":1,"site":"github.com/acme","profile":"work"}
{"type":"set"}   |   {"type":"refused","why":"…"}

{"type":"configure_extension","version":1,"id":"…","settings":{"private":true,"site_access":["github.com"],"commands":{"lock_vault":"Ctrl+Shift+K"}}}
{"type":"set"}   |   {"type":"refused","why":"…"}

{"type":"media_devices","version":1}
{"type":"media_devices","cameras":[{"id":"/dev/video2","name":"USB Camera"}],"microphones":[…]}

{"type":"set_media_device","version":1,"kind":"camera","id":"/dev/video2"}
{"type":"set"}   |   {"type":"refused","why":"…"}

{"type":"history","version":1,"text":"news","end_time":1700000000000.5,"max_results":100}
{"type":"history","items":[{"url":"https://news.example/","title":"News","favicon":"data:image/png;base64,…"}]}

{"type":"visits","version":1,"url":"https://news.example/"}
{"type":"visits","times":[1700000000000.5,…]}

{"type":"delete_history","version":1,"visits":[1700000000000.5,…]}
{"type":"deleted"}   |   {"type":"refused","why":"…"}

{"type":"import_visits","version":1,"visits":[{"url":"https://news.example/","title":"News","time":1700000000000.5,"typed":false},…]}
{"type":"imported_visits","added":1}   |   {"type":"refused","why":"…"}

{"type":"remove_imported_visits","version":1}
{"type":"deleted"}   |   {"type":"refused","why":"…"}

{"type":"clear_browsing_data","version":1,"since":1700000000000,"types":["cookies","localStorage"],"origins":["https://a.example"]}
{"type":"cleared"}   |   {"type":"refused","why":"…"}

{"type":"site_data","version":1}
{"type":"site_data","sites":[{"host":"mail.example","bytes":20480.0,"cookies":3}]}   |   {"type":"refused","why":"…"}

{"type":"clear_site_data","version":1,"host":"mail.example"}
{"type":"cleared"}   |   {"type":"refused","why":"…"}

{"type":"engine_flags","version":1}
{"type":"engine_flags","left_out":false,"flags":[{"id":"overlay-scrollbars","name":"…","description":"…","options":["Default","Enabled","Disabled"],"chosen":1,"running":0,…}]}   |   {"type":"refused","why":"…"}

{"type":"set_engine_flag","version":1,"flag":"overlay-scrollbars","option":1}
{"type":"reset_engine_flags","version":1}
{"type":"set"}   |   {"type":"refused","why":"…"}

{"type":"disable_while_typing","version":1,"enabled":false}
{"type":"disable_while_typing","enabled":false}   |   {"type":"refused","why":"…"}

{"type":"set_log_levels","version":1,"min_level":0,"vmodule":"*/domicile/*=2"}
{"type":"set"}   |   {"type":"refused","why":"…"}

{"type":"devtools","version":1,"window":"3","method":"DOM.getContentQuads","params":{"backendNodeId":42}}
{"type":"devtools","result":{"quads":[[10,20,110,20,110,40,10,40]]}}   |   {"type":"refused","why":"…"}

{"type":"debug_pipe","version":1,"agent":"agent-3"}
{"type":"debug_pipe"}   |   {"type":"refused","why":"…"}

{"type":"open_devtools","version":1,"window":"shell"}
{"type":"opened","window":"8"}   |   {"type":"refused","why":"…"}

{"type":"private_areas","version":1}
{"type":"private_areas","areas":[{"x":100,"y":50,"width":1280,"height":720}]}   |   {"type":"refused","why":"…"}
```

- Without the switch, the engine binds nothing. Every desktop `domicile`
  starts passes one under the run's directory.
- Requests are served side by side, up to 32 at once; further clients wait
  their turn. A client has 10 seconds to send its line and 10 to read the
  reply. A command that has not answered in 2 minutes is refused, and may
  still be carried out. See `components/domicile/browser/command_server.h`.
- `load_shell`, `run_app` and `open_url` that arrive while the shell window's
  first page is loading wait up to 3 seconds for it to commit, then refuse.
  With no shell window at all, they refuse at once. The 3 seconds is under the
  supervisor's 5-second wait for a reply. The supervisor asks again on
  `load_shell`'s refusal, "this engine has no shell window to load a shell
  into".
- `load_shell` answers once the new shell's page says whether its module ran,
  or after 5 seconds of silence, taken as loaded. A shell that did not run is
  refused with the page's reason, and the engine serves and loads the shell
  it replaced again. The same shell loaded again, as a module rebuilt in
  place, has nothing to go back to and stays on its error screen. See
  `components/domicile/browser/shell_swap.h`.
- `domicile load-shell <path>` sends `load_shell`. `domicile open <url>`
  sends `open_url`, and `domicile open --app <url>` sends it with `"app":true`.
  `domicile screenshot <file>` goes to the compositor.
- `run_app` serves the app module `module` under `root` at
  `domicile://app-<id>/` and opens an app window pinned to it
  ([APP-MODULES.md](/docs/architecture/APP-MODULES.md)). `root` must be
  absolute.
- `open_url` opens a browser window at the address, as a page's
  `target="_blank"` does. The shell gets it in `browserwindowschanged`, so a
  shell mid-reload gets it with every other window. An unparsable URL, a
  non-boolean `app`, or a desk with no shell to own the window, is refused.
- `open_url` answers with the id of the window it opened, or the app window
  it reused.
- `"agent"` opens a browser window for that agent seat, listed with `agent`:
  the shell opens it without the user's focus, and `domicile` then puts the
  seat's keyboard in it. Refused with `"app":true`, as an app window may be
  the user's, reused.
- `browser_windows` lists each browser window in open order: whether the
  shell's focused page is its, and its page's size in CSS pixels, left out
  while the shell doesn't draw it. `domicile list-windows` merges it into the
  compositor's list.
- `"app":true` opens an app window, listed with `isApp`
  ([WEB-APPS.md](/docs/architecture/WEB-APPS.md)). An engine without it
  ignores the key and opens a browser window.
- `site_permissions` and `set_site_permission` are the Settings app's, relayed
  by `domicile` ([SETTINGS.md](/docs/SETTINGS.md)). They list and store the
  shell profile's content settings for each of `kSitePermissions`, as the
  address bar's panel does: user settings for one origin. Setting a
  permission's default removes the site's own.
- `site_privacy` and `set_site_privacy` are the Settings app's Privacy page
  too. They list and set each browser profile's sites with their own ad
  blocking, protections or hidden parts, as a shell's `setBlockAdsAndTrackers(mode, "site")`
  and `setPrivacyProtection(name, on, "site")` keep them
  ([AD-BLOCKING.md](/docs/architecture/AD-BLOCKING.md)). The listing answers
  once every profile has loaded; a site with only protections of its own has
  `null` for its mode. A private profile keeps its sites only while a window
  is open, so it lists none without one and refuses a change. A change sets
  `block_ads_and_trackers`, `protections` or both, and leaves out what it
  doesn't name; `null` goes back to the profile's. `hidden` lists what a
  shell's `hideElement` hid on the site, and a change's `show` names the
  selectors to show again.
- `load_unpacked`, `uninstall_extension` and `config_extensions` are the
  Settings app's too ([EXTENSIONS.md](/docs/architecture/EXTENSIONS.md#from-the-settings-app)).
  `domicile load-extension` sends `load_unpacked` as well. The engine replies to
  it once the extension has loaded, or reloaded, in the default browser profile,
  or with why it did not. The other profiles follow.
- `extensions` and `set_extension_enabled` are the Settings app's too, in
  place of `chrome.management`
  ([APP-MODULES.md](/docs/architecture/APP-MODULES.md#domiciles-own-state)).
  `extensions` lists the shell profile's extensions, without apps, themes or
  Chrome's components; `options_url` is left out when there is no options
  page. `icon_path` is the file of its manifest icon closest to 128px, left
  out when the manifest names none: a path, so listing reads no files, which
  `domicile-app-host` turns into the image Settings draws. `settings` has each setting the extension can use, spelled as the
  config's `extensions.settings`; `configure_extension` changes the ones it
  names, and refuses one the extension cannot use, or keys something else
  holds. `commands` has each command's keys, and `blocked` those it cannot
  have
  ([EXTENSIONS.md](/docs/architecture/EXTENSIONS.md#settings)).
- `browser_profiles`, `pin_browser_site` and `set_extension_enabled` with a
  `profile` are the Settings app's Profiles page
  ([BROWSER-PROFILES.md](/docs/architecture/BROWSER-PROFILES.md)), as the
  shell's `browserProfiles`, `pinBrowserSite` and
  `setBrowserProfileExtensionEnabled`. Without a `profile`,
  `set_extension_enabled` switches the shell profile's extension. A profile's
  `extensions` is empty while it loads; `locked` is a switch the config's
  `extensions` list sets. A site is `pinned` when the user pinned it, and the
  config's otherwise. Pinning a site to the default profile unpins it; a site
  the config lists is refused.
- `media_devices` and `set_media_device` are the Settings app's too. They list
  each kind's devices in the order of Chrome's device ranking in the shell
  profile's prefs, and move one to the top. A site that names no device gets
  the top one. Patch 0109 lets `//chrome/browser/domicile` use
  `//chrome/browser/media/prefs`.
- `history`, `visits`, `delete_history`, `import_visits`,
  `remove_imported_visits` and `clear_browsing_data` are the History app's, in place of `chrome.history` and `chrome.browsingData`
  ([APP-MODULES.md](/docs/architecture/APP-MODULES.md#domiciles-own-state)).
  Each replies once the shell profile's history service or browsing data
  remover is done.
  - Times are milliseconds since the Unix epoch, fractional to the
    microsecond, as `chrome.history` gives them. The engine rounds each to the
    nearest microsecond.
  - `history` is `chrome.history.search` from the start of time: each page
    once, most recently visited first, at most `max_results` (at least 1),
    visited before `end_time`, matching `text` (empty for every page).
    `favicon` is the page's cached favicon (or its site's) as a PNG `data:`
    URL, about 32 pixels, since an app page cannot load `chrome://favicon2`.
    It is left out when there is none.
  - `visits` lists every visit to `url`, as `chrome.history.getVisits` does;
    a page never visited has none.
  - `delete_history` removes the visits at exactly those times, as their user
    would.
  - `import_visits` adds visits made in another browser, and says how many it
    added. It skips a visit the history has, one older than the 90 days the
    engine keeps, and a page that isn't `http:` or `https:`. A page keeps the
    title it has. Each is stored as `SOURCE_OS_MIGRATION_IMPORTED`, which
    nothing else on Linux writes, and doesn't count towards the most visited
    sites. A request is at most 64 KiB, so a long history takes many.
  - `remove_imported_visits` deletes every visit stored so.
  - `clear_browsing_data` is `chrome.browsingData.remove`: data changed since
    `since` (0 for all time) of each of `types`, named as `DataTypeSet` names
    them. `origins`, when present, limits it to those sites, and then only
    types kept per site may be named, not `downloads`, `formData`, `history`
    or `passwords`. A site's cookies are those of its registrable domain.
    `webSQL` clears nothing: Chromium no longer has it. An unknown type is
    refused.
- `site_data` and `clear_site_data` are the Settings app's
  ([SETTINGS.md](/docs/SETTINGS.md)). Both build Chrome's `BrowsingDataModel`
  for the shell profile, as `chrome://settings/content/all` does.
  - `site_data` lists each web host that stores data: its cookies, and the
    bytes on disk of every kind summed. Extensions' and Domicile's own pages'
    data is left out.
  - `clear_site_data` removes everything one host stores, and replies once
    it is gone.
- `engine_flags`, `set_engine_flag` and `reset_engine_flags` are the Settings
  app's ([SETTINGS.md](/docs/SETTINGS.md#flags)), over Chromium's
  `about_flags` and the `Local State` it keeps.
  - `chosen` is the saved option and `running` the one the engine started
    with. Option 0 is the default. `left_out` is true under
    `--no-experiments`.
  - A flag with `unavailable` says why it is locked, and `set_engine_flag`
    refuses it, except back to option 0.
- `set_log_levels` is `domicile set-log-level`: Chromium's minimum severity
  (0 `INFO` to 3 `FATAL`) and `--vmodule`, in every engine process and those
  started later, until the engine exits. The supervisor makes them from the
  levels it was asked for ([Logs](/docs/LOGGING.md)).
- `disable_while_typing` is `domicile disable-while-typing`
  ([RUNNING-A-DESKTOP.md](/docs/RUNNING-A-DESKTOP.md#disable-while-typing)).
  It sets whether the touchpads rest while a keyboard types when `enabled` is
  given, and replies with whether they do. Off a tty it is refused: the host
  compositor reads the touchpad.
- `devtools` is `domicile call-devtools`
  ([CLI.md](/docs/CLI.md#domicile-call-devtools---agent-session---window-id---view-view-method-params)), which
  `domicile mcp` drives browser windows with. `window` is the engine's id for
  a browser window, or `shell` for the shell's page, which refuses
  `Page.navigate`, `navigateToHistoryEntry` and `reload`, and
  `Page.captureScreenshot` while `private_areas` would answer any, asked
  before and after. It attaches a DevTools client of its own for the one
  method and detaches once answered, so DevTools the user has open keeps
  working. Only `kDevToolsMethods` in `command_protocol.h` go through, and
  `Page.navigate` only to http and https; a private window is refused, and so
  is a page that does not answer within 10 seconds. A DevTools front end is
  refused too, as agent seats' input into one is: it runs script in the page
  it inspects.
- `debug_pipe` gives the connection to a script, such as Playwright, that
  drives the desk's browser windows. After the reply it carries Chrome DevTools
  Protocol messages both ways, one JSON object a line, until either end closes
  it; the socket takes other commands meanwhile. It is one DevTools client on
  the browser, whose flat sessions are the desk's pages:
  - **Reaches** every browser window's page, its frames and its workers. The
    shell's page only with `"shell":true`, since it names private windows.
  - **Never** a private window, a DevTools front end, an extension's page, a
    page in no window, a file's, or an app module's (`domicile://app-<id>`). A
    page that goes to one is let go of. A frame is judged by its origin: an
    `about:blank` the shell opened is the shell's.
  - **Methods** are listed in `debug_pipe_rules.cc`, and the rest refused:
    what reaches the whole browser or profile (`Browser.close`, downloads,
    setting cookies, reading those of sites the page isn't on), what pictures
    the screen around a page, and what takes the shell's page down. Pages load
    only http, https and data addresses, through their history too. File inputs
    take no paths.
  - Input into the shell's page, and its picture, are refused while it shows a
    private window: both would reach that window.
  - `Target.createTarget` opens a browser window as `open_url` does, on
    `agent`'s seat, and answers its id as `window` too. A window on a workspace
    nobody sees has no size until the seat's keyboard is in it (`focus-window
    --agent`). `Page.bringToFront` focuses nothing, since the keyboard is the
    user's: it answers the page's `window`, for the same command.
  - A hidden window's page runs as if shown from the first input or script it
    gets until the script leaves.
  - While the desk is locked, everything is refused but letting a page go on
    as it would have, and pictures and a screencast's frames are dropped. Its
    pages' other events still come. A new page waits at most 10 seconds for the
    script before it starts.
- `open_devtools` is `domicile devtools`
  ([CLI.md](/docs/CLI.md#domicile-devtools---window-id---view-view)): it
  opens Chrome DevTools for the user, in a browser window of its own, on
  `window`'s page or the shell's, or focuses the one already open for it, and
  replies `opened` with that window's id. No method list applies: it is the
  user's, never an agent's.
- `private_areas` is `domicile screenshot --hide-private`'s, which an
  agent's `screenshot` runs ([AGENTS.md](/docs/AGENTS.md)): where private
  pages are drawn, in the shell page's CSS pixels, which are the desk's. Each
  widget of a private page that is showing, by its view's bounds: the page,
  its frames in processes of their own, and its popups, such as a
  `<select>`'s list. Then what each element of the shell's marked
  `data-domicile-private` draws, read by a script in Chrome's internal
  isolated world (`private_areas.h`): its box and its descendants', with
  their shadows and outlines, cut where an in-flow ancestor clips them, and
  nothing under `opacity: 0` or `visibility: hidden`. Refused when the shell's page goes
  before it answers. None without a shell.
- It is its own socket because the compositor has no part in choosing the
  shell. The supervisor also passes it at
  launch as `--domicile-shell-root` and `--domicile-shell-module`. See
  [THE-DOMICILE-BINARY.md](/docs/architecture/THE-DOMICILE-BINARY.md).
- It carries a version because the supervisor and the engine are published
  separately, so the two ends can come from different revisions. See
  [DATA.md](/docs/guidelines/DATA.md).

| File (under `src/`) | Role |
|---|---|
| `components/domicile/browser/command_protocol.{h,cc}` | parses a line and returns a reply; unit tested |
| `chrome/browser/domicile/domicile_command_socket.{h,cc}` | the socket and the shell's window; in `//chrome` because reloading needs `GlobalBrowserCollection` |
| `components/domicile/browser/shell_source.{h,cc}` | the shell being served; set from the two switches, replaced by `load_shell` |
| `components/domicile/browser/shell_swap.{h,cc}` | waits for the new shell to run, and puts the old one back if it does not; unit tested |
| `components/domicile/browser/shell_window_wait.{h,cc}` | holds `load_shell`, `run_app` and `open_url` until the shell window's first page commits; unit tested |
| `chrome/browser/domicile/domicile_browser_windows.{h,cc}` | the desk's browser windows; `open_url` opens one |
| `chrome/browser/domicile/domicile_cast_sinks.{h,cc}` | the TVs to cast the desktop to, and the casts; see `docs/CASTING-TO-TVS.md` |
| `components/domicile/browser/site_permissions.{h,cc}` | how a `<webview>`'s permissions map to Chrome's content settings; unit tested |
| `chrome/browser/domicile/domicile_extension_installer.{h,cc}` | loads, uninstalls and lists extensions for the extension commands |
| `chrome/browser/domicile/domicile_history.{h,cc}` | the History app's commands, on the profile's history service, favicon service and browsing data remover |

### Dev reload

- The shell has no reload key (patch 0047).
- Reload a rebuilt shell with `domicile load-shell <path>`. Run it from a
  watch script for live reload.
- `tools/dev-shell/tests/test-dev-shell.sh` checks the served page has no reload poller.
