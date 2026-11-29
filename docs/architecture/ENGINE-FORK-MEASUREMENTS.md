# Engine fork measurements

The evidence behind [ENGINE-FORK.md](ENGINE-FORK.md) and the host shortcut
inhibitor in [ENGINE-BROWSER-BEHAVIOR.md](ENGINE-BROWSER-BEHAVIOR.md). All runs are on `crux`
(GTX 970, proprietary NVIDIA driver, no display connected), except
[Engine size by subsystem](#engine-size-by-subsystem), which reads a published
release. Scripts live in `packages/domicile-engine/scripts/` unless noted.

Every pixel here is read back from a `CopyOutputRequest`, which forces the draw
it reads. Nothing measures presentation on a lit screen yet.

## Summary

| Claim | Result | Script |
|---|---|---|
| An external process's surface is drawn | yes, exact color | `spike.sh` |
| A page embeds a surface it did not allocate | yes, and it moves with CSS | `spike.sh` |
| CSS treats `<app>` like a `<div>` | bit-exact for 7 properties on the GPU | `guard-css-and-resize.sh` |
| A client frame adds a compositing stage | no, same frame as the page | `css_parity.cc` |
| A client's frame waits on a stage of its own | no: drawn within a display frame of its commit | `guard-latency.sh` |
| A real Wayland client's window is on the page | yes, exact color | `guard-client-window.sh` |
| A dmabuf is imported and released | yes | `spike-dmabuf.sh` |
| The host honors the shortcut inhibitor | yes, on sway | `guard-shortcuts-inhibitor-chord.sh` |
| Chrome's own UI is a large part of the install | 19.6 MB in five subsystems; 22.4 MB of foreign-locale strings | [below](#engine-size-by-subsystem) |

## Getting a surface on screen

`solid_color_submitter.cc` runs as a process the browser did not launch. It
gets `FrameSinkId(0, 2)` from the broker and submits solid colors.

| Setup | BeginFrames | Aggregated |
|---|---|---|
| hierarchy + `SurfaceLayer` | yes | yes, drew the submitted color |
| `SurfaceLayer` only | no | yes, with a manual `BeginFrameAck` |
| hierarchy only | yes | no, nothing names the `SurfaceId` |

- `RegisterFrameSinkHierarchy` drives BeginFrames. A producer that does not
  need them can skip it.
- Aggregation needs an embedder naming the `SurfaceId` in a `SurfaceDrawQuad`.
- Proof: the embedder's `CopyOutputRequest` reads the center pixel after
  aggregation and sends it back to the producer. `--color=FF00C853` returns
  `#FF00C853`. The fallback color is black, so a match cannot be the fallback.

Embedded through a page:

```
$ ... packages/domicile-engine/scripts/spike.sh /build/chromium/src -- --color=FF00C853
brokered frame sink: FrameSinkId(0, 2)
waiting for a page to embed it...
a page embedded us: LocalSurfaceId(1, 1, E8F6...) at 1024x681
BeginFrames are flowing
aggregated: drew #FF00C853, submitted #FF00C853
```

- `1024x681` is the element's layout box, not its `width`/`height`
  attributes. Resize relies on this.
- Control: shrink the element to 16px in a corner so the sample misses it. The
  run reports `NOT aggregated: drew #FF3F51B5`, the page background. CSS moved
  the element and the surface moved with it.

## CSS parity

`guard-css-and-resize.sh` applies each property to an `<app>` and to an
identical ordinary element beside it, then diffs the two halves. 53,200 pixels
per cell. Results are identical on every run.

Differing: pixels over the diff threshold. Interior: differing pixels not on
an edge. Worst Δ: largest channel difference.

Software rasterization (`--disable-gpu`):

| Property | Differing | Interior | Worst Δ |
|---|---|---|---|
| `z-index` | 0 | 0 | 0 |
| `border-radius` | 0 | 0 | 1 |
| `opacity` | 0 | 0 | 2 |
| `filter: blur()` | 0 | 0 | 1 |
| `mix-blend-mode` | 0 | 0 | 1 |
| resize | 0 | 0 | 1 |
| `transform` | 285 | 0 | 84 |
| negative control | 10,800 | 9,976 | 255 |

On the GPU (`GPU=1`), every cell differs by 0 pixels, `transform` included.
The worst Δ is 0–3, under the threshold. The 285 `transform` edge pixels were software
rasterization.

- **`z-index`** is the main reason for the fork. An `<app>` at `z-index: 1` paints
  above an element at `0` and below one at `2`. Both of those come after it in
  document order, so document order alone would not produce this.
- **Resize** is layout-driven. The page changes one CSS rule. The producer sees
  `LocalSurfaceId(1, 1, …) at 120x90` become `LocalSurfaceId(2, 1, …) at
  180x130`. Nothing in the page calls anything.
- **Guards against false passes:**
  - Each cell is also compared to the baseline cell. A property that never took
    effect leaves both halves plain, and the run fails.
  - The last cell's control uses a color the producer never submits, so a diff
    that cannot see differences fails there.
- `spike-css-page.html` and `spike-resize-page.html` use `<app app-id="…">`.
  `packages/domicile-engine/tests/test-parity-page-uses-the-native-tag.sh` keeps them that way. It
  runs in the shell group, because a page back on the canvas path would
  measure the wrong element and still pass.
- The canvas path (`embedExternalSurface()`) gives the same numbers in both
  tables.

## `<app>` compared to an out-of-process iframe

`spike-iframe.sh`, on the GPU, under `transform`, with a cross-site `<iframe>`
in its own renderer:

| Comparison | Differing | Interior | Worst Δ |
|---|---|---|---|
| `<app>` vs `<div>` | 0 | 0 | 0 |
| `<app>` vs OOPIF | 255 | 0 | 52 |
| OOPIF vs `<div>` | 255 | 0 | 52 |

- An `<app>` matches a `<div>` exactly. The OOPIF does not.
- The third row checks the iframe is out of process. If it ever matched a
  `<div>`, all three rows would be comparing against `<div>`s.
- `spike-iframe-page.html` still embeds through the canvas. The two paths agree
  to the pixel, so the result holds for `<app>`.
- [ENGINE-FORK-CHROMIUM-NOTES.md](ENGINE-FORK-CHROMIUM-NOTES.md#surfacelayerbridge-vs-the-oopif-path)
  lists the layer setting differences that do not explain the OOPIF's edge
  pixels.

## Producer latency

The producer changes its color, then polls for the pixel where the page put the
`<app>` until it changes. 60 rounds, against 60 rounds of the same poll with
nothing changed:

| | |
|---|---|
| display frame interval (viz `BeginFrameArgs`) | 16.67 ms |
| poll round trip, nothing changed | median 16.67 ms, 1.0 frames |
| submit to new color drawn | median 16.68 ms, 1.0 frames |
| draws until the new color appears | 1, on 60 of 60 rounds |

The two distributions match. A frame from outside the renderer lands in the
same display frame as the page around it. There is no extra stage.

- Across runs the median moves between 1.0 and 2.0 frames on the same binary,
  but the two columns never differ by more than 0.1 frames. Compare the
  columns, not the absolute numbers.

## Keystroke to pixel

`guard-latency.sh` times a key into a client's seat, the client drawing, and
the pixel reaching the page. It uses a real Wayland client under
`under-wayland.sh`. `latency.rs` is the compositor half.

| Run | Commit to pixel | Frame | Ratio |
|---|---|---|---|
| 1 | 29.18 ms | 16.67 ms | 1.75 |
| 2 | 27.99 ms | 16.67 ms | 1.70 |
| 3 | 28.18 ms | 16.67 ms | 1.69 |
| 4 | 28.24 ms | 16.67 ms | 1.71 |

The runs above pressed every key at the same point of the frame. Later runs
on `crux` read commit to pixel as 15, 31 or 40 ms and the floor as 16 or 33,
in whole frames, on unrelated trees (2026-11-28). The probe is a blocking
`CopyOutputRequest` and a readback, so where it lands in the frame decides how
many frames it reads. So:

- Each round presses its key at a different point of the frame
  (`key_phase` in `latency.rs`, a golden-ratio step), so the median covers
  every phase instead of whichever one the run fell on.
- The guard asserts `commit to draw`: the client's commit to viz starting the
  draw that shows it, from the engine's `presented_timed`
  (`FrameTimingDetails::draw_start_timestamp`). Its median is within one
  display frame (`DRAW_FRAMES`). A frame waits half a frame for viz's next
  draw on average, and a stage more moves every round by a whole frame.
- `commit to present` is reported, not asserted. Nested, presenting waits for
  the host compositor's next frame, whose phase against viz's is set for the
  whole run. With the keys spread, two runs of the same code read 12.06 and
  22.99 ms. `commit to swap` (the end of viz's swap) is reported too.
- The probe still has to see each key's color, or the round is abandoned,
  moved or late and the run fails. `commit to pixel` and the floor are
  reported with their spreads, not asserted.
- The frame is the interval viz reports with each presented frame. Headless
  sway presents nothing, so there the run takes the frame of
  `under-wayland.sh`'s output mode.
- `guard-latency.sh`'s header has the full reasoning.

The two runs with the keys spread over the frame and `commit to present`
asserted, on `crux` at 60 Hz (2026-11-28), on the same code:

| Stage | Run 1 | Run 2 |
|---|---|---|
| Floor | 16.35 ms | 32.66 ms |
| Commit to present | 12.06 ms (3.67 to 23.83) | 22.99 ms |
| Commit to pixel | 31.81 ms (16.75 to 46.73) | 23.28 ms |

The first run asserting `commit to draw`, on `crux` at 60 Hz (2026-11-28):

| Stage | Min | Median | Max | Median frames |
|---|---|---|---|---|
| Floor | 21.46 ms | 32.68 ms | 43.27 ms | 2.0 |
| Commit to draw | 0.47 ms | 8.77 ms | 16.24 ms | 0.53 |
| Commit to swap | 3.35 ms | 11.34 ms | 19.08 ms | 0.68 |
| Commit to present | 15.31 ms | 23.59 ms | 31.04 ms | 1.4 |
| Commit to pixel | 12.68 ms | 22.95 ms | 32.04 ms | 1.4 |

- Commit to draw spans one frame, as a frame waiting for viz's next draw
  should, with its median half a frame in. A stage of its own would put it
  at about 1.5 frames, 25 ms here.

Two rules keep each round tied to its keystroke. The negative control (a
client that ignores keys) found both:

- **A pixel that changes before the client commits is discarded.** It came from
  an earlier frame. Counted as `round(s) whose pixel moved before the client
  answered`. A commit sooner than an eighth of a frame after the key is passed
  over, but if the pixel then changes with no commit since, that commit drew it
  and is the answer: kitty 0.51 answers an Enter in about 2 ms. Counted as
  `round(s) answered by a commit that came sooner than expected`. A commit
  whose buffer the engine has not imported yet counts once its frame goes up,
  timed from the commit, so the import counts as ours.
- **A commit more than eight display frames after the key is discarded.** The
  worst real `key to commit` over 60 rounds was 44.11 ms (2.6 frames), so the
  cutoff leaves three times that. Counted as `round(s) whose commit came too
  late to be the key's answer`.

### On a tty

All runs above are nested in a headless wlroots compositor, so the frame is
that compositor's. `PLATFORM=drm` runs on the scanout platform:

- The engine gets `--start-fullscreen`. `ScreenManager` gives a window a
  controller only if it exactly matches the CRTC's mode. See
  [A-DESKTOP-ON-A-TTY.md](A-DESKTOP-ON-A-TTY.md#the-window-has-to-be-the-size-of-the-crtc).
- The run refuses `drm` inside a session (no DRM master) and `wayland` outside
  one (no compositor).
- `latency_window_flags` and `latency_platform_refusal` in `lib-latency.sh`
  implement this. `packages/domicile-engine/tests/test-the-latency-run-picks-its-platform.sh` tests
  it.
- Nested in a desktop session, `commit to present` includes the host
  compositor's own pass. Set `PRESENT_FRAMES` to allow the host's frame too.

One run on lyra (Framework 13, Radeon 890M, 2880x1920 panel modeset at
120 Hz), 60 rounds, 2026-10-22:

| Stage | Median | Over 16.67 ms | Over 8.33 ms |
|---|---|---|---|
| Floor | 17.92 ms | 1.1 | 2.2 |
| Key to commit | 21.18 ms | 1.3 | 2.5 |
| Commit to pixel | 20.64 ms | 1.2 | 2.5 |
| Key to pixel | 42.54 ms | 2.6 | 5.1 |

- No round was abandoned, late, moved or undelivered.
- The frames columns divide by 16.67 ms and 8.33 ms. The run divides by the
  interval viz reports with each presented frame.
- The floor is about two 120 Hz frames because of the probe, not the
  display. viz draws at 120 Hz here (testufo.com reads 120 fps). Each probe
  waits for the browser compositor's next BeginFrame, then for viz to draw
  it. At 120 Hz the two land a frame apart. Window size does not matter:
  1024x768 nested costs the same as the 2880x1920 panel (below).
- `commit to pixel` is the floor plus 2.7 ms, so the compositor adds no
  frame of its own.

Nested in a domicile session on the same panel, 2026-10-25:

| Stage | Median | Over 8.33 ms |
|---|---|---|
| Floor | 17.15 ms | 2.1 |
| Key to commit | 17.10 ms | 2.1 |
| Commit to pixel | 17.44 ms | 2.1 |
| Commit to present | 21.83 ms | 2.6 |
| Key to pixel | 34.93 ms | 4.2 |

- `commit to pixel` is the floor plus 0.3 ms.
- `commit to present` runs past `commit to pixel`, since it ends when the
  host session presents.

## A client's window on the page

```
$ nix develop .#full --command \
    packages/domicile-engine/scripts/under-wayland.sh /build/chromium/src \
    packages/domicile-engine/scripts/guard-client-window.sh /build/chromium/src
the engine is listening on /tmp/domicile-client-window-broker
driving kitty, drawing #3366CC
the engine drew #FF3366CC; the client drew #3366CC
PASS: a Wayland client's own window is on the page, in its own color
```

- Four processes: a headless wlroots host, the engine, `domicile-compositor`
  with `--engine-socket`, and kitty as a GL client of the compositor.
- Exact on two colors. `NEGATIVE=1` runs with no client and must report
  `nothing drew`.
- kitty allocates `ARGB8888`. A wrong format mapping shows as swapped red and
  blue.

## dmabuf import

`spike-dmabuf.sh`, under `under-wayland.sh`:

```
allocated two 992x639 dmabufs as rendering, 1 plane(s), modifier 0x300000000cdb014
imported: buffers 1 and 2
submitted the first
submitted the second, which is what frees the first
released: surface 1 buffer 1 — wl_buffer.release
drew #00000000 from an unfilled renderable dmabuf — sampled, so the texture path works
```

- A release takes two frames. Viz holds the buffer on screen until another
  replaces it. This is why Wayland clients double-buffer.
- NVIDIA's gbm will not allocate a buffer that is both CPU-writable and
  sampleable (`rendering|linear` is refused).
- A linear buffer imports but draws as the fallback. `LINEAR=1` runs this
  case.
- The harness cannot fill a tiled buffer, so it asserts the zeroed content
  `#00000000`, not the fallback `#FF000000`.
- Do not claim `SCANOUT` on the `SharedImage`. A render node with no KMS cannot
  allocate for it, and the image is created but never drawn.
- The submit path was checked first with a `SolidColorDrawQuad` on the same
  sink, so a black frame implicates the texture, not the plumbing.

## Host shortcut inhibitor

Two guards, because the request and the result can disagree.

- **`guard-shortcuts-inhibitor.sh`: the engine asks.** It runs the engine
  nested with `WAYLAND_DEBUG=1` and looks for
  `zwp_keyboard_shortcuts_inhibit_manager_v1#23.inhibit_shortcuts(…)`. The
  control run without the switch must not send it. Setup: the host must
  advertise the inhibit manager (sway does), and the seat needs a keyboard, so
  the guard creates a virtual one.
- **`guard-shortcuts-inhibitor-chord.sh`: the host honors it.** It binds
  `Mod4+y` in sway to append to a log, then presses it through `wtype` with the
  window focused.

  | | Host log | Page (`GUARD keydown key=y`) |
  |---|---|---|
  | with the switch | must not fire | must arrive |
  | without (control) | must fire | must not arrive |

  - Before the engine starts, the chord is pressed once and must fire, which
    shows the host observer works.
  - A plain `u` must reach the page, which shows the page observer works.
  - A chord neither side saw fails. An engine that died fails first.
  - It needs a reachable sway, so it is separate from the request guard.
  - Not covered: hosts other than sway, physical keyboards.

A host may send modifiers before a keymap. sway does when the seat's last
keyboard has gone, and upstream then crashes in `xkb_state_update_mask`. Patch
`0108` ignores them; `WaylandKeyboardWithoutKeymapTest` in `ozone_unittests`
covers it.

## Engine size by subsystem

The subsystems a desk never runs, measured on the official release
`engine-official-s59435c440ec2` (Chromium `d02281c376e4`, PGO and ThinLTO),
before patches `0146` and `0147` and `domicile_trim.gn` removed most of them
([ENGINE-BROWSER-BEHAVIOR.md](ENGINE-BROWSER-BEHAVIOR.md#chromes-own-pages-and-strings)).

| Subsystem | Code and data in `chrome` | `resources.pak` | Locale strings, 220 paks | Total | C++ files | Lines | GN targets |
|---|---|---|---|---|---|---|---|
| Tab strip | 1.19 MB (1.45) | 0.11 MB | 0.85 MB | 2.16 MB | 251 | 82.0k | 161 |
| New Tab page | 0.52 MB (0.62) | 0.98 MB | 1.59 MB | 3.09 MB | 85 | 22.8k | 73 |
| Settings | 0.43 MB (0.47) | 0.83 MB | 7.89 MB | 9.15 MB | 62 | 26.1k | 7 |
| Sign-in | 1.01 MB (1.21) | 0.04 MB | 0.95 MB | 2.00 MB | 250 | 66.9k | 82 |
| Sync | 2.21 MB (2.49) | 0.03 MB | 1.00 MB | 3.24 MB | 298 | 71.8k | 56 |
| All five | 5.36 MB (6.23) | 2.00 MB | 12.29 MB | 19.64 MB | 946 | 269.5k | 379 |
| PDFium, kept | 2.96 MB (3.04) | 0.17 MB | 0.24 MB | 3.37 MB | n/a | n/a | n/a |

Beyond the five, by what removed them:

| Part | Size | Removed by |
|---|---|---|
| Chrome-UI strings in the 54 locales other than en-US | 22.4 MB of their 46.4 MB | `0147`, `foreign_allowlist.py` |
| WebUI V8 code caches in `resources.pak` | 3.5 MB | `enable_webui_generate_code_cache` |
| Kept: extensions, which `<webview>` is built on | 5.2 MB of code | |
| Kept: autofill, wired through content and the renderer | 4.1 MB of code | |

- Blink, V8, content, mojo, net, WebRTC and the GPU stack are 70% of
  `chrome`'s sized symbols.
- The locale figure runs `foreign_allowlist.py` over the release's
  `locales/en-US.pak.info` and sums the dropped ids in every other locale.

Measured after, on the CI builds either side of the change
(`engine-s7522f97405e5` → `engine-s9c0abd6e4fc9`):

| | Before | After | Saved |
|---|---|---|---|
| `locales/` | 54.2 MB | 29.2 MB | 25.0 MB |
| `resources.pak` | 26.9 MB | 18.9 MB | 8.1 MB |
| `chrome` | 481.1 MB | 479.6 MB | 1.5 MB |
| Whole install | 607.6 MB | 573.1 MB | 34.6 MB (5.7%) |
| Release tarball | 233.9 MB | 223.4 MB | 10.5 MB |

The whole for scale:

| | Size |
|---|---|
| Install (unpacked tarball) | 737.0 MB |
| `chrome` file | 551.5 MB |
| `chrome` loaded sections | 305.6 MB, 255.4 MB of it in sized symbols |
| `resources.pak` | 24.8 MB |
| `locales/*.pak` | 51.4 MB |

- The five are 2.7% of the install and 1.8% of `chrome`'s loaded bytes.
  Settings is the largest, and 86% of it is translated strings.
- **Code and data** sums `llvm-nm --print-size --demangle chrome` by symbol
  name. The binary has a symbol table but no DWARF, so names stand in for
  source paths. Aliases folded onto one address split its bytes.
  - The first number matches the name with template arguments removed, so
    `std::vector<TabGroup>` is not counted. The bracketed number matches
    template arguments too. The true value lies between them.
  - Not attributable: string literals (13.2 MB of `.rodata`), relocations
    (27.3 MB of `.rela.dyn`) and top-level anonymous-namespace symbols (3.6 MB
    across the whole binary).
  - Sync includes the `sync_pb` protobufs, which other features also link.
  - Settings includes the `autofillPrivate`, `passwordsPrivate` and
    `settingsPrivate` extension API schemas.
  - Tab strip includes tab groups, saved tab groups and tab search.
- **`resources.pak`** maps each pak id to the generated WebUI table
  (`kSettingsResources`, `kNewTabPageResources` and so on) whose `{path, id}`
  entries are compiled into `chrome`. NTP includes the Customize Chrome side
  panel and its V8 code cache (0.39 MB). 7.3 MB of ids are in no table; the 60
  largest of those belong to none of the five.
- **Locale strings** sums every `locales/*.pak` by string id, named through
  `locales/en-US.pak.info`. Settings is `settings_strings.grdp`, its siblings
  and `IDS_SETTINGS_*`. The others are by id prefix (`IDS_NTP_`, `IDS_TAB_`,
  `SYNC`, `SIGNIN`).
- **Build cost** has no per-target timing: `crux` keeps no `.ninja_log` for
  it. The columns count each subsystem's Chromium directories at the pin:
  non-test `.cc` files built on Linux (one compile each), their lines, and
  targets in their `BUILD.gn`. PDFium is not counted; its repository was
  unreachable. Settings has 698 WebUI `.ts`, `.html` and `.css` files under
  one `build_webui` target, so its target count understates it.
- **Outside the five:** this tarball shipped the build's `locales/*.pak.info`
  (70.9 MB) and an unstripped `chrome` (248.5 MB of `.symtab` and `.strtab`).
  Packaging leaves both out, which makes the install 417.6 MB. Measure from
  the build directory on `crux` (`$CHROMIUM/out/Release`), which keeps them.
