# How a window reaches the screen

A Wayland client's window is a `cc::SurfaceLayer` in the shell's page. Why the
engine is forked: [ENGINE-FORK.md](ENGINE-FORK.md#problem).

```
  wayland client ──dmabuf──▶ domicile-compositor ──CompositorFrame──▶ viz ──┐
                             (Smithay server, viz producer)                 │ aggregates
                                                                            ▼
  the page: <app> ──SurfaceLayer(SurfaceId)──▶ cc layer tree ──▶ viz ────────┴─▶ display
```

1. The browser imports the client's dmabuf as a `SharedImage`.
2. The compositor adopts it with `gpu::ClientSharedImage::ImportUnowned`.
3. The compositor submits a `CompositorFrame` with a `TextureDrawQuad` into a
   viz surface.
4. The page's `<app>` element embeds that surface.
5. Viz aggregates the page and the window into one display frame.

The CPU copies no pixels, and no frame crosses a socket.

Viz may promote a window's quad to direct scanout. Untested: `SCANOUT` requires
a buffer allocated for a display, and no test setup has one.

[ENGINE-FORK.md](ENGINE-FORK.md) covers the engine side and
[ENGINE-FORK-MEASUREMENTS.md](ENGINE-FORK-MEASUREMENTS.md) the measurements.

## What each side knows

The page and the compositor share only a `viz::SurfaceId`.

- **The page sees no window pixels.** It lays out an `<app>`, and the
  element's layout box becomes the client's `xdg_toplevel.configure`. A shell
  cannot screenshot a window or draw anything derived from its contents.
- **A client is configured in whole logical units.** At a fractional scale its
  buffer can be a pixel larger than the box. The compositor asks for a size
  that covers the box (`scale.rs`) and crops the extra pixel
  (`window_geometry.rs`), so the window shows unscaled.
- **The compositor sees no page layout.** It knows which app a surface belongs
  to, but not where it sits, what covers it, or what CSS applies.
- **The Wayland connection belongs to the engine.** Shell JavaScript cannot add
  requests to it. Messages from the page about a frame are not synchronized
  with that frame's commit.
- **Control-channel messages reach the page later than frames reach viz.** A
  popup's move is a message, so a page shows it a frame or more after the
  content it moved with, unless the page renders synced frames
  ([Synced frames](#synced-frames)). A subsurface's move is not a message:
  its window's frame draws it ([Subsurfaces](#subsurfaces)).

## Subsurfaces

A window's subsurfaces (`wl_subsurface`) are drawn inside the window's own
frame, as any other compositor draws them. They move, scale, clip and fade
with their window, whatever CSS the page gives its `<app>`, and the page never
hears of them. Firefox draws its whole window into one; Chromium draws its
extension popups and other bubbles as them.

```
 commit of a window (or of a desync subsurface, which redraws its parent)
   ├─ domicile_surface_set_children(window, [{sub, x, y, w, h, above}, …])
   └─ submit(window) ──▶ CompositorFrame: [subs above] [window's texture] [subs below]
                           each sub a SurfaceDrawQuad of its own sink's newest frame
```

- **Each subsurface is an engine surface** under an id the compositor gives
  it (`subsurface-N`), which the host never sees. Its commits submit to it at
  the newest box, as a popup's do.
- **The parent embeds it.** `domicile_surface_set_children` lists a surface's
  subsurfaces, bottom to top, in logical pixels from the top left of its crop.
  Each submit keeps the list set before it, so a frame held for its fence or
  while viz is behind draws its own commit's subsurfaces, not the next
  commit's. The parent's next frame registers each one as its child sink with
  the browser (`FrameSinkBroker::EmbedFrameSink`), allocates its `LocalSurfaceId`,
  and draws it with a `viz::SurfaceDrawQuad`. The engine then reports the
  subsurface's `configure`, after which it takes frames.
- **A change without a parent buffer** (a desync subsurface resized, hidden or
  destroyed) sends the parent's last frame again (`domicile_surface_redraw`).
  That frame answers no `frame_done` or `presented`.
- **A new size is a new box.** A subsurface sizes itself (its buffer or
  viewport), so its frame goes up at the box it is embedded at, and its parent
  then embeds it at a new one. No client answers that box's `configure`, so
  the compositor sends the subsurface's last frame again at it
  (`domicile_surface_redraw`); a popup's too. Otherwise the frame stays
  stretched or squeezed into the new box until the client commits again.
- **Sync subsurfaces** show with their parent's commit: Smithay applies the
  transaction's commits children first, and the parent's frame embeds them.
- **Nesting:** a subsurface's own subsurfaces are its children in turn.
- **Input:** the chrome sends input for the window. The compositor finds the
  topmost subsurface whose input region holds the point (`subsurfaces.rs`),
  for the pointer and for a touch's down, as Smithay's
  `under_from_surface_tree` would. A subsurface that takes no input passes the
  point down.
- **Hidden:** Chromium hides a subsurface by destroying its `wl_subsurface`
  and keeping the surface. The compositor notices at the next commit of it or
  its parent.
- **Shots and casts:** a shot of one window (`casting/shots.rs`) and a cast of
  one (`casting/streams.rs`) draw each surface's last frame where the parent's
  frames embed it, cut to the window. A cast draws a surface that has not
  committed since it started from the frame the engine shows. A sync
  subsurface's frame may reach a cast one frame before its parent's. While
  the engine composites in software, a cast has only the frames committed
  since it started: a still window is blank, and a subsurface is missing
  until its first commit after its parent lists it.
- **Check:** `guard-scrolling-bubble.sh` scrolls a window under a sync
  subsurface on `crux` and reads a monitor cast: each frame shows the
  subsurface at the window's content. Its control moves the subsurface a
  frame late (`test-client --late-bubble`) and shows it off.
- **Check:** `guard-resized-bubble.sh` cuts a desync subsurface short by its
  viewport alone, then draws it tall again, committing nothing between, and
  reads a monitor cast: each settles at its new size. Its control cuts it
  short with a stretched band (`test-client --stretched-bubble`).

## Synced frames

A commit that moves a popup shows in the same display frame as the window
content it moved with. The commit goes to viz under a `LocalSurfaceId` the
compositor names, and the page embeds that id in the same render as the move.

```
 one commit transaction (parent + its popup)
   ├─ domicile_surface_sync(parent, n); submit ──▶ viz: parent at (p, 1+n)
   ├─ domicile_surface_sync(popup, m); submit  ──▶ viz: popup at (q, 1+m)
   │                                               (page still shows n-1, m-1)
   └─ PopupPlaced { position, frames: {parent: n, popup: m} } ──▶ page
                                                                   │
        one render:  <app app-id=parent frame=n>                 ◀─┤
                     <app app-id=popup frame=m style="left: …">  ◀─┘
```

- **Synced frame:** a number per surface, from 1. Frame `n` is the
  `LocalSurfaceId` the page allocated with child sequence number
  `kInitialChildSequenceNumber + n` (`components/domicile/common/synced_frame.h`).
  Frame 0 is the id the page allocated.
- **Producer:** `domicile_surface_sync(engine, surface, n)` makes that submit
  and every later one go up at frame `n` of the newest box. Viz accepts a
  child-sequence bump as monotonic, as for an OOPIF.
- **Embedder:** `<app frame="n">` embeds frame `n` of its allocated id, with
  the default deadline. Viz holds the page's frame until frame `n` activates.
  Until the page embeds it, viz draws the newest active surface not newer than
  the embedded id (`FindLatestActiveSurfaceInRange`).
- **The number rides the control channel,** not the embed pipe, since the
  page needs it in the same render as the move. The default deadline covers a
  message that beats its frame to viz.
- **A commit transaction is the unit.** For a sync subsurface, Smithay calls
  `CompositorHandler::commit` for each surface of the parent's transaction,
  children first. A popup's reposition is held (`synced_moves.rs`). Each app submit after it in the transaction is synced,
  and the transaction's last commit broadcasts the move with `frames`.
- **The compositor names a frame only after submitting it,** so a stuck client
  never holds the page. A dropped submit keeps its frame for the next one, so
  the page waits at most one deadline.
- **A stuck page holds synced client frames.** Viz acks a frame only when it
  is drawn or replaced, so the client's `wl_surface.frame` waits for the page
  or the 250 ms deadline ([Frame pacing](#frame-pacing)).
- **Resizes compose.** A resize allocates `(p+1, 1)`; the producer and the page
  both apply `n` to the allocated id. The page never calls `UpdateFromChild`.
- **Eviction:** viz garbage-collects only surfaces marked for destruction, and
  a sink's newest surface is not marked, so an unembedded frame lives until a
  newer one activates.
- **Opt-in:** `ChromeMessage::SyncFrames` (`domicile.windows.syncFrames()`), reset by
  the page's next `hello`. The compositor syncs only while every connected
  chrome has asked (`ChromeHub::syncs_frames`) and the engine has
  `domicile_surface_sync`. Unsynced commits go up at the newest frame.
- **A page that ignores frames:** an `<app>` with no `frame` attribute embeds
  the newest frame the control channel named for it (`domicile::KnownFrames`,
  fed by `AppAppeared.frame` and `PopupPlaced.frames`).
- **Reload:** `Host` keeps each surface's last frame, and `AppAppeared.frame`
  and a catch-up `PopupPlaced` tell a new page where each one is.
- **xdg popups:** a reposition (`xdg_popup.reposition`) is placed when the
  client commits the configure it acked, synced with that commit's frame and
  its sync subsurfaces'. The parent's content is not in the popup's
  transaction, so a popup and the window under it can show a frame apart.
- **Unchecked:** no guard reads a synced popup move off a screen since
  subsurfaces moved into their windows' frames, which is what
  `guard-scrolling-bubble.sh` checked.

## Anchored windows

A client can ask for its window to be laid out at a named place in the page,
such as a slot in a panel (`domicile_anchor_v1`,
`platform/core/compositor/protocols/domicile-anchor-v1.xml`). The page lays
it out with its own elements, so the window moves with them in the same frame.

```
 client: domicile_toplevel_anchor_v1.set_anchor("bar"); wl_surface.commit
   └─▶ compositor: AppAnchored { app_id, anchor: "bar" } ──▶ page
         window.anchor == "bar":  <div class="bar-slot"><app app-id=…></div>
```

- **Double-buffered:** the anchor applies on the window's next commit
  (`anchors.rs`). Set before the first buffer, it rides the window's
  announcement, right after `AppAppeared`, so the shell never places it
  elsewhere first.
- **Size:** unchanged. The `<app>`'s box becomes `xdg_toplevel.configure`, as
  for any window.
- **Names are the shell's.** A shell with no anchor of the name lays the window
  out as any other. `shell-manganese` defines none.
- **One object per toplevel.** A second `get_toplevel_anchor` while the first
  lives is `already_anchored`. Destroying it unanchors the window on its next
  commit.
- **Toplevels only.** Popups place themselves by their positioner.
- **Checks:** `tests/anchors.rs` (the announcement), `host.rs` (changes and
  replay), `ControlChannelTest.AWindowsAnchorReachesThePage` (the page's
  `DomicileWindow.anchor`).

## Frame pacing

A client draws its next frame when viz takes its last one, so it draws at the
rate the screen shows it.

- **`wl_surface.frame`:** a commit's callbacks wait for the engine's
  `frame_done`, viz's ack of the frame the commit submitted
  (`frame_callbacks.rs`).
- **Undrawn commits:** the engine reports no frame for a commit that draws
  nothing, or for a cursor's. Its callbacks go out at the next refresh of the
  fastest screen (`refresh.rs`), so a client that waits this way does not spin.
- **`wp_presentation`:** a commit's feedback waits for the engine's
  `presented`, the frame's `FrameTimingDetails` from viz. The clock is
  `CLOCK_MONOTONIC`, synced to the output the window is on. `seq` is always
  zero: viz reports no vblank count.
- **Held frames:** a frame waiting for its buffer's import or for a page to
  embed its window has no number yet. Its commit's callbacks and feedback wait
  by window, and take the number the frame goes up with. A newer frame answers
  them and discards the feedback.
- **Frames viz never sees** answer at once and discard their feedback: an shm
  frame the compositor could not copy, a commit with no new buffer that
  leaves the window as shown, the chrome's own window.
- **Viz behind:** viz acks a frame when it takes it, not when it draws it, so
  a client can submit faster than viz draws. With 16 of a window's frames
  waiting for presentation, the engine holds the newest submit until viz
  reports one, and a newer submit replaces it, answered at once and discarded
  (`SurfaceBacklog` in `surface_submits.h`). Viz aborts past 25.
- **The deadline:** a frame the engine does not report within 250 ms is
  answered anyway and its feedback discarded, so no client waits for good.
- **Older engines** lack `domicile_engine_reports_frames`. The compositor
  answers at commit and discards feedback.
- **The page hears it too:** the compositor sends `app_presented` for the
  first `presented` frame of a new window or popup, and for the first one a
  client drew for a box of a new size (`presentations.rs`). The engine fires
  `domicile-presented` on the `<app>`.
  - The compositor owns this: it alone knows which commit answers which
    configure (`configure_answers.rs`).
  - A move or a hidden window shown again sends nothing: the client may not
    draw, so no frame of it is `presented`.
  - Unverified end to end: the compositor's tests run without an engine, and
    no check reads a lit CRTC.

## Commits without a buffer

A commit that attaches no buffer but changes the window's viewport, buffer
scale, buffer transform or geometry shows the buffer on screen again, mapped
anew (`EngineSession::remap`).

- **Size:** the chrome hears the new size (`app_resized`).
- **On screen:** the engine's held buffer, a client dmabuf or the
  compositor's shm copy, goes up again at the commit's box with the whole box
  damaged. The client's `wl_shm` buffer is not read again, and the hold stays
  one hold, so the client gets one release per attach.
- **Waiting:** a frame waiting for an embed or an import takes the new crop
  and box in place, and keeps its fence.
- **Not remapped:** a commit that only acks a new configure. The window keeps
  its old frame at its old box rather than stretching it.
- **Unsynced:** a remap goes up at the newest frame, as an unsynced commit.
- **Casts:** a window shot takes the new crop; a live window cast keeps the
  old one until the client attaches a buffer.
- **Checks:** `tests/apps.rs` checks the size the chrome hears. The resubmit
  is unchecked: the compositor's tests run without an engine.

## Hidden windows

A window the page does not draw (another workspace, a background tab) draws
about once a second, unless a cast shows it.

- **The page:** reports it with an empty box, `setAppBounds(appId, 0, 0, 0,
  0)`.
- **Suspension reaches the page:** each change sends `app_suspended`, and the
  engine fires `domicile-suspended` or `domicile-resumed` on the `<app>`.
- **The compositor:** holds the `wl_surface.frame` callbacks of the window,
  its popups and its subsurfaces (`held_frames.rs`), and sets `xdg_toplevel`'s
  `suspended` state. A box with an area clears `suspended` and sends the held
  callbacks.
- **Not stopped:** held callbacks still go out once a second, and before a
  close. A client blocked in `eglSwapBuffers` reads nothing else until one
  arrives: not a close, and not its other windows' events. At most 16 are
  held per window; a client that commits without waiting gets the oldest
  back.
- **Casts:** a hidden window that a cast shows is not suspended, and its
  callbacks go out every `BEAT`, 1/60 s, the fastest a cast reads
  (`HeldFrames::beat`), so the cast keeps its frame rate. Not as the engine
  reports its frames: viz takes a frame no display draws at once, so the
  client would draw hundreds of frames a second, and that load stalls viz past
  the compositor's buffer deadline. When its last cast ends, it is held and
  suspended again.
- **Viz does not throttle them:** each window frame sets
  `may_throttle_if_undrawn_frames = false` (`common/window_frame.h`).
  Throttled, viz returns an undrawn frame's timing once a second, and the sink,
  which counts a frame in viz until then, sends a frame a second.
- **A new page** (`hello`) has hidden nothing, so every window is shown.
  Otherwise a shell that never reports boxes would leave them suspended.
- **Cost:** a window shown again can take a frame or two to appear. Its
  client starts its next frame only then. Manganese delays a closing tab's
  fade by as long, so the tab it uncovers is drawn first.
- **Theme changes** do not wait for hidden windows to repaint.

## What CSS does to a window

Anything that works on a hardware-composited `<video>` works on an `<app>`. Both
are the same layer type in the same property trees, so there is no list of
supported properties to maintain.

Measured against an ordinary element laid out beside it, an `<app>` matches
pixel for pixel on the GPU for `z-index`, `transform`, `border-radius`,
`opacity`, `filter: blur()`, `mix-blend-mode` and resize. See
[ENGINE-FORK-MEASUREMENTS.md](ENGINE-FORK-MEASUREMENTS.md#css-parity).

## Pre-rotated buffers

A client may draw its buffer turned to match a rotated monitor and say so with
`wl_surface.set_buffer_transform`. The engine turns it upright.

- **Compositor:** sizes the surface by the upright buffer, a quarter turn
  swapping its sides, and maps the window-geometry crop into the buffer's own
  pixels (`buffer_transform.rs`). Both dmabuf and `wl_shm` frames take this
  path; an shm frame is copied unturned (`uploads.rs`).
- **Engine:** `domicile_surface_submit_transformed` draws the quad in the
  buffer's orientation and gives it a `quad_to_target_transform` onto the box
  (`surface_transform.cc`). Viz turns it on the GPU, so no pixel is copied.
- **Older engines** lack the symbol. The compositor submits unturned and logs
  once when a buffer is turned.
- **Casts:** a window cast and a shot of one window turn the frame upright too
  (`Layer::upright` in `casting/gpu.rs`). The CPU copy maps each pixel as
  `buffer_transform.rs` does; the GPU draw gives Smithay the inverse transform,
  which its GLES frame expects. A turned frame's damage is the whole frame.
- **Checks:** `surface_transform_unittest.cc` maps each of the eight transforms
  as Weston does. `guard-buffer-transform.sh` shows a turned shm buffer upright,
  and `e2e-a-window-casts-to-pipewire.sh` casts one upright. No check covers a
  turned dmabuf, because none has a render node.

## Opaque windows

A window's quad is drawn opaque when its buffer has no alpha, or when its
client declared the whole window opaque (`wl_surface.set_opaque_region`).
Otherwise viz blends it, and draws the page's tiles under it in every frame
the window changes.

- **Compositor:** at each commit, `opaque_region.rs` checks the committed
  region covers the window: its geometry clipped to the surface, as the crop
  takes it. Its rectangles apply in order, so a subtracted one leaves a hole.
  `domicile_surface_set_opaque` tells the engine of a change, and again when a
  surface is brokered, as after an engine restart.
- **Engine:** each submit keeps the answer set before it, as it keeps the
  subsurfaces, and `SubmitNow` draws the quad with `contents_opaque` and no
  blending.
- **Why:** terminals draw into ARGB buffers and declare them opaque. Measured
  on an Arc A380 at 2560x1440 (2026-12-01), with one character of a kitty
  window changing ten times a second: viz drew the window's area three times a
  frame (`--show-overdraw-feedback`), and the engine's GPU time per update was
  ten times niri's for the same window (2.6% against 0.26% of the render
  engine).
- **Older engines** lack the symbol. The compositor logs an error and the
  window blends.

## What is open

### A sibling submitted before a move

A sibling surface submitted before a popup's move in the same commit
transaction goes up unsynced, so it shows a frame early.

### `backdrop-filter` over a window

Translucent chrome above an `<app>` should blur the window beneath it.

- **Why it should work:** `SkiaRenderer` applies the filter on the render pass
  that already contains the window's quad (`skia_renderer.cc:1785` at the pin).
- **Risk: overlay promotion.** A promoted quad is not in the render pass the
  filter reads. At the pin, viz does not promote a quad under a backdrop
  filter, except protected content (`requires_overlay`). Source references:
  [ENGINE-FORK-CHROMIUM-NOTES.md](ENGINE-FORK-CHROMIUM-NOTES.md#backdrop-filters-and-overlay-promotion).
- **The check:** `platform/core/engine/scripts/guard-css-and-resize.sh`
  (run by `platform/core/engine/scripts/check-css-and-resize.sh` on `crux`) reruns
  `spike-css-page.html` with `?backdrop-filter=`.
  - Each test cell shows an `<app>` next to a `<div>`. With the filter on, both
    halves must still match.
  - The last cell filters only the `<div>`, so a filter that does nothing
    fails.
  - The default filter is `invert(1)`. Blur spreads edge pixels into the
    compared area, so blur is measured only on hardware:
    `BACKDROP_FILTER='blur(8px)' GPU=1`.
  - Result: pending on `crux`.
- **Still open after the guard passes.** The guard runs headless and
  software-composited, where no quad is an overlay candidate. Testing that
  viz declines promotion needs a lit CRTC
  ([ENGINE-FORK.md](ENGINE-FORK.md#plan)).

### Waiting `wl_shm` commits

A `wl_shm` commit to a window already shown waits until every client's requests
are read (`waiting_commits.rs`), so only the newest frame is copied and the
other buffers go straight back. A client that ignores its frame callbacks, such
as `mpv --vo=wlshm`, makes a new buffer whenever none is free: if every frame
were copied, a window whose copy takes longer than a frame would fill memory.

- A commit with no buffer waits behind its client's earlier ones. Any other
  commit of that client applies them first.
- Dmabuf commits never wait: they cost no copy.

### `wl_shm` clients on a GPU

A `wl_shm` client has no dmabuf. The compositor copies each frame into its own
GBM buffer and submits that (`uploads.rs`, `shm_upload.rs`).

- **Checks:** `guard-buffer-transform.sh` drives `test-client`, a
  `wl_shm` client, on `crux`'s render node (NVIDIA's proprietary driver), and
  finds its pixels on the page. That covers the GBM allocation and the
  browser's import: shm frames have no other path, and without a GBM device the
  window stays blank (`ShmRefused`). The copy is also tested on llvmpipe.
  - On Mesa (AMD, Intel) it is tested by hand, in daily use.
- The pixels pass through a texture kept on the surface. While it holds the
  previous commit in the same format, only the client's damage is uploaded.
  Smithay keeps a cached texture's format, so a new format at the same size
  skips the cache.
- **Only what a GBM buffer misses is copied into it.** Each of a window's
  buffers keeps the box that changed since it was last drawn (`Stale` in
  `uploads.rs`), and a commit draws its damage plus that box. A new buffer,
  unknown damage or a failed copy draws it whole. Copying the whole buffer
  for a one-cell change cost 0.44 % of an Arc A380's render engine for foot at
  10 Hz (2026-12-01).
- **The copy is fenced, not waited for.** The compositor submits with the
  draw's sync_file (`domicile_surface_submit_fenced`). The engine's thread
  watches the sync_file and sends the frame to viz once it signals
  (`fence_waits.cc`).
  - Not the GPU: a GPU process whose EGL cannot import a sync_file skips the
    fence's wait (`GLTexturePassthroughOzoneImageRepresentation::BeginAccess`)
    and draws the copy half done. `guard-scrolling-bubble` fails on such a
    frame.
  - The engine holds the surface's later submits behind a fenced one
    (`surface_submits.cc`), so frames reach viz in commit order.
- **A buffer goes back only once viz's GPU drew from it.** Viz returns a
  buffer with a sync token that passes when its last draw is issued. Without
  GPU fences, a read's `EndAccess` (patch 0313) waits on the GPU, so the token
  passes only once the draw is done; otherwise the compositor's next copy into
  the buffer tears a draw still queued.
- **The copy waits for the GPU on the Wayland thread** with an older engine,
  or a driver that cannot export a sync_file (no
  `EGL_ANDROID_native_fence_sync`).

### `wl_shm` clients on the CPU

An engine that composites in software reads only memory
([Software output](A-DESKTOP-ON-A-TTY.md#software-output)). With
`--software-compositing`, or once the engine says it composites in memory, the
compositor copies each `wl_shm` frame whole into
a memfd of the window's (`memory_frames.rs`) and imports it with
`domicile_surface_import_shm`.

- The browser makes the memfd a software SharedImage
  (`DomicileCreateSharedImageForSoftwareCompositor`, patch `0136`). Viz reads
  it without a copy.
- [`uploads.rs`](../../platform/core/compositor/src/uploads.rs) keeps a
  memfd out until viz releases it, as for GPU buffers.
- The whole frame is copied, since each memfd misses the frames shown from the
  others. A 1080p frame is 8 MB.
- An XRGB8888 frame goes to the engine as ARGB8888, its padding byte set to
  opaque alpha. Viz draws XRGB through Skia's `kRGB_888x` (Skia has no BGRX),
  which swaps red and blue. Most Qt apps and Mesa's llvmpipe draw XRGB.
- The browser refuses a window in memory while it composites on the GPU.
- The compositor advertises no `zwp_linux_dmabuf_v1`, so GL clients fall back
  to `wl_shm` too.
- Window casts read dmabufs, so they miss these windows. Monitor casts read
  the engine's display capture and show them.

### Single-pixel buffers

A `wp_single_pixel_buffer_v1` is one color. The compositor copies it as a
one-pixel `Argb8888` frame, on the GPU or in memory as a `wl_shm` frame, and
the window's viewport stretches it (`single_pixel.rs`).

- The copy skips the surface's shm texture, so the next `wl_shm` frame is
  uploaded whole.
- Window casts read the pixel as they read `wl_shm`.

### Damage

The submit takes a damage rectangle in box pixels, where empty means the whole
box. `engine_damage.rs` maps the client's damage onto the box when the engine
shows the window's previous commit at the same box, from the same crop of a
buffer of the same size, and nothing turns either commit's buffer. Where the crop
is stretched to another size, as a `wp_viewport` at a fractional scale does,
the damage grows a texel each way for the engine's filtering.

- **Buffer damage** (`damage_buffer`, Chromium's) is already in buffer pixels.
- **Surface damage** is scaled, or mapped through the viewport's source
  (`client_damage.rs`). Under a destination with no source it is the whole
  buffer. Every other commit damages the whole box, as do popups and
subsurfaces, whose box size the compositor does not know.

Unverified on a screen: a wrong rectangle leaves stale pixels, and no check
reads a lit CRTC ([ENGINE-FORK.md](ENGINE-FORK.md#plan)).
