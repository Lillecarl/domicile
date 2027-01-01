# Surface embedding: source map

Where the code that puts a compositor's surface into a page lives. Paths are
under `src/`. Design: [ENGINE-FORK.md](/docs/architecture/ENGINE-FORK.md).

## Frame sink broker

| File | Role |
|---|---|
| `components/domicile/mojom/frame_sink_broker.mojom` | the interface a non-renderer producer calls, plus `SurfaceObserver`, which tells it which surface an embedder chose |
| `components/domicile/mojom/external_surface.mojom` | the interface a page calls: grant a surface, and hear why it ended. A renderer never gets a `FrameSinkBroker` pipe |
| `components/domicile/browser/frame_sink_broker.{h,cc}` | the broker. Takes its `HostFrameSinkManager` and `FrameSinkId` allocator from the embedder, so tests need no browser |
| `components/domicile/browser/brokered_frame_sink.{h,cc}` | one registered `FrameSinkId`; also code ported from `exo::Buffer` that turns a dmabuf into a `SharedImage` and `TransferableResource` |
| `components/domicile/browser/display_capture.{h,cc}` | one display capture: a viz `FrameSinkVideoCapturer` whose frames go to the producer |
| `components/viz/service/display/domicile/hidden_from_captures.{h,cc}` | leaves what the shell marked with `RestrictionTarget.fromElement`, such as a recording's toolbar, out of every display capture; `SurfaceAggregator` calls it, and the shell's restriction targets all get the id in `hidden_from_captures_id.h` |
| `components/domicile/browser/display_capture_target.{h,cc}` | which browser window's root frame sink shows a display |
| `components/domicile/browser/browser_window_capture_target.{h,cc}` | a browser window's own frame sink and size, for capturing it alone; //chrome sets the finder |
| `components/domicile/browser/cast_pointer.{h,cc}`, `content/browser/domicile/domicile_cast_pointer.{h,cc}` | the desk's pointer in a cast that viz captures from one monitor's window |
| `components/domicile/browser/external_surface_provider.{h,cc}` | the renderer-facing wrapper over the broker; refuses a parent frame sink outside the calling renderer |
| `components/domicile/browser/shell_origin.{h,cc}` | whether an origin is the shell's; only the shell's frames are bound to the provider |
| `content/browser/domicile/domicile_frame_sink_broker.{h,cc}` | the browser's single broker, the socket a producer connects to, and the frame binder that refuses every frame but the shell |
| `third_party/blink/renderer/platform/graphics/external_surface_embedder.{h,cc}` | the page side: allocates the `LocalSurfaceId`, gets the `FrameSinkId`, pairs them |
| `components/domicile/common/synced_frame.{h,cc}` | the `LocalSurfaceId` of a synced frame, which the engine library submits at and `<app frame>` embeds |
| `components/domicile/common/window_frame.{h,cc}` | the metadata of a frame showing a client's window, which both window sinks submit with: never throttled while undrawn |

- `browser_main_loop.cc` creates the broker at startup.
- The socket opens only when `--domicile-broker-socket` names a path.
- The browser holds a page's embed until a producer connects, so a page may
  embed an `<app>` before its client window exists.
- A held embed is dropped when its page's pipe closes: the element was
  collected or the renderer went away.

## Engine library

| File | Role |
|---|---|
| `components/domicile/engine/domicile_engine.{h,cc}` | `libdomicile_engine.so`: the C ABI, the broker pipe and the pollable fd |
| `components/domicile/engine/broker_socket.{h,cc}` | connects to the browser's broker socket: non-blocking, as mojo needs, close-on-exec so the compositor's children don't hold it, and waiting while a browser between two compositors listens again |
| `components/domicile/engine/engine_event_queue.{h,cc}` | queue from mojo's thread to the compositor's thread; an eventfd tells the compositor when to drain it |
| `components/domicile/engine/surface_frames.{h,cc}` | numbers a window's frames and matches viz's acks and presentation feedback to them, for `frame_done` and `presented` (or `presented_timed`) |
| `components/domicile/engine/sink_remakes.{h,cc}` | how long a window waits before it makes its frame sink again after the GPU process went, longer each time while none lasts |
| `components/domicile/engine/surface_holds.{h,cc}` | counts viz's holds on a window's buffers, so a buffer its client destroys stays imported until viz returns it |
| `components/domicile/engine/surface_submits.{h,cc}` | holds a window's submits in order behind one whose acquire fence has not signaled, and its newest while viz has 16 frames to present (`SurfaceBacklog`) |
| `components/domicile/engine/fence_waits.{h,cc}` | waits on the engine's thread for a window's acquire fences, so a fenced frame reaches viz only once its buffer is drawn |
| `components/domicile/engine/probe_wait.{h,cc}` | bounds a spike probe's wait for the browser; a probe never answered in 30s stops the producer with a fatal log naming it |
| `components/domicile/engine/engine_smoke.c` | checks the C header compiles and the library works from C |
| `components/domicile/engine/engine_capture_probe.cc` | captures the browser's window through the C ABI and reads the frames back |
| `components/domicile/engine/engine_dmabuf_smoke.cc` | the same for a real dmabuf: allocate, import, submit twice, see the release |

- `domicile_input_configure` sends the compositor's touchpad and mouse JSON
  through `FrameSinkBroker::ConfigureInput` to Ozone. The DRM platform parses
  it with `ui/events/ozone/evdev/domicile/input_settings.{h,cc}` and applies it
  through `InputControllerEvdev`. Device attachment and logind reopen use the
  retained settings. Nested platforms use their host compositor's settings.
- `ui/events/ozone/evdev/domicile/libinput_seat.{h,cc}` owns one libinput
  context and its event watch. Restricted opens duplicate only descriptors
  authorized by the input opener. Keyboards and pointer devices share native
  keyboard pairing and timer wakeups.
- `ui/events/ozone/evdev/domicile/libinput_keyboard_event_converter.{h,cc}`
  feeds libinput keycodes through Chromium's evdev key state, allow/block
  filters and release handling. Its retained descriptor serves LED writes
  and ioctls; libinput alone reads input events. Pointer converters inherit
  this route for devices that also expose a keyboard.
- `ui/events/ozone/evdev/domicile/fling_tracker.{h,cc}` measures a two-finger
  scroll's unaccelerated speed as the fingers lift. The libinput converter starts the page's
  fling at that speed and cancels it when fingers rest (libinput's hold
  gesture) or scroll again. Native clients run
  their own momentum from the axis stop and ignore the page's. The fling
  start goes before the stop, on a tty and nested: the stop's ended wheel
  phase ends the browser's wheel target, and a fling start reaches only
  that target. A slow lift sends a zero-speed fling start, as Wayland does:
  the browser ends a fling-capable touchpad's scroll only there.
- `ui/ozone/platform/drm/domicile/drm_input_opens.{h,cc}` serializes logind
  claims by device number. Canceled replies close and release their claim
  before a replacement starts; cancellation also prevents retries and resumes.

## Spike code

Test-only. `spike.sh` runs it, and `guard-css-and-resize.sh` runs `spike.sh`.

| File | Role |
|---|---|
| `components/domicile/spike/surface_producer.{h,cc}` | a test producer standing in for the compositor |
| `components/domicile/spike/solid_color_submitter.cc` | the single-pixel color check at the window center |
| `components/domicile/spike/css_parity.cc`, `css_parity_layout.h` | the CSS parity and latency run, and its page geometry; must match `scripts/spike-css-page.html` |
| `components/domicile/spike/window_diff.{h,cc}` | turns a capture into the CSS parity pass/fail results; unit tested |
| `components/domicile/spike/spike_color.{h,cc}` | compares the drawn color with the submitted one |
| `components/domicile/spike/mojom/spike_probe.mojom`, `content/browser/domicile/domicile_spike_probe.{h,cc}` | the pixel probe: a `CopyOutputRequest` on the browser window |

## Shader effects

The shell's SkSL, drawn as `filter: domicile-shader()`. Design:
[MOTION.md](/docs/architecture/MOTION.md#shader-primitive).

| File | Role |
|---|---|
| `components/domicile/mojom/shader_effects.mojom` | what a shell document calls: register an effect's source, and hear one was lost |
| `content/browser/domicile/domicile_shader_effects.{h,cc}` | that interface's browser side, bound for the shell only; registers under the shell frame's `FrameSinkId` |
| `components/viz/host/domicile/shader_effects_host.{h,cc}` | the browser's end of viz's registry in `HostFrameSinkManager`; keeps each source to register again after a GPU restart, and drops what was drawing when the GPU process went |
| `components/viz/service/display/domicile/shader_effects.{h,cc}` | viz's registry, on `SurfaceManager`: compiles strict ES2 SkSL, a mesh's specification and vertices and an effect's images, attaches them to its owner's passes for the aggregator, builds the `SkImageFilter` `SkiaRenderer` runs, and draws a mesh effect |
| `third_party/blink/renderer/core/css/domicile/domicile_shader_effects.{h,cc}` | a document's effects by name; turns `domicile-shader(name, …)` into a filter, and keeps each element's arrays for its filters |
| `third_party/blink/renderer/modules/domicile/domicile_shader_effect_{init,image}.idl` | what `registerShaderEffect` takes: the programs, the mesh, the outset and the images |
| `third_party/blink/renderer/core/style/domicile/domicile_shader_filter_operation.{h,cc}` | that filter in style: name, viz's id, outset and arguments |

Patch 0273 adds `cc::FilterOperation::SHADER` and its mojo, the aggregator
and renderer hooks, the CSS parsing and interpolation, and the binder. Patch
0274 adds the filter's arrays and inputs, the mesh draw in `SkiaRenderer`,
the never-bypassed pass in the aggregator, the arrays in `PaintLayer`'s filters,
and shader effects animating on the compositor.
`DomicileHost.registerShaderEffect` and `shadereffectlost` are in
`modules/domicile/`.

## Tests

- Unit tests: `frame_sink_broker_unittest.cc` (the broker and its provider,
  against a real `HostFrameSinkManager` and a `TestSharedImageInterface`), `display_capture_unittest.cc` (against a fake viz
  capturer), `display_capture_target_unittest.cc`,
  `browser_window_capture_target_unittest.cc`, `window_diff_unittest.cc`,
  `engine_event_queue_unittest.cc`, `surface_frames_unittest.cc`,
  `sink_remakes_unittest.cc`,
  `surface_holds_unittest.cc`, `broker_socket_unittest.cc`,
  `surface_submits_unittest.cc`, `fence_waits_unittest.cc`,
  `synced_frame_unittest.cc`,
  `window_frame_unittest.cc`,
  `probe_wait_unittest.cc`, `hidden_from_captures_unittest.cc`,
  `shader_effects_unittest.cc` (compiling, the `SHADER` filter, viz's registry
  and drawing on the CPU), `shader_effects_host_unittest.cc`.
- The Blink side and the probe have no unit tests. They need a display
  compositor. `spike.sh` and `guard-css-and-resize.sh` cover them.
  `guard-shader-effect.sh` covers a shader effect's Blink side and the
  browser's service; `guard-shader-mesh.sh` and `guard-shader-image.sh` a
  mesh effect and an effect's images.
