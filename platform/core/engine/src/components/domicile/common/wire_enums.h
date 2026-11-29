// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT
//
// Generated from `platform/core/protocol/wire/protocol.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/core/protocol`, write its schema afresh (see `tests/schema.rs`
// there) and run `bun run generate` in `platform/sdk/core`.
//
// The lists the engine's codecs from a wire name to a `mojom` enum and back
// expand: `cursor_shape.h`, `display_transform.h` and `theme.h`.

#ifndef COMPONENTS_DOMICILE_COMMON_WIRE_ENUMS_H_
#define COMPONENTS_DOMICILE_COMMON_WIRE_ENUMS_H_

// The cursors a client can ask for. `domicile_protocol::CursorShape`'s
// variants in its order, each as its `mojom` enumerator and wire name.
#define DOMICILE_CURSOR_SHAPES(X)   \
  X(kNone, "none")                  \
  X(kDefault, "default")            \
  X(kContextMenu, "context-menu")   \
  X(kHelp, "help")                  \
  X(kPointer, "pointer")            \
  X(kProgress, "progress")          \
  X(kWait, "wait")                  \
  X(kCell, "cell")                  \
  X(kCrosshair, "crosshair")        \
  X(kText, "text")                  \
  X(kVerticalText, "vertical-text") \
  X(kAlias, "alias")                \
  X(kCopy, "copy")                  \
  X(kMove, "move")                  \
  X(kNoDrop, "no-drop")             \
  X(kNotAllowed, "not-allowed")     \
  X(kGrab, "grab")                  \
  X(kGrabbing, "grabbing")          \
  X(kEResize, "e-resize")           \
  X(kNResize, "n-resize")           \
  X(kNeResize, "ne-resize")         \
  X(kNwResize, "nw-resize")         \
  X(kSResize, "s-resize")           \
  X(kSeResize, "se-resize")         \
  X(kSwResize, "sw-resize")         \
  X(kWResize, "w-resize")           \
  X(kEwResize, "ew-resize")         \
  X(kNsResize, "ns-resize")         \
  X(kNeswResize, "nesw-resize")     \
  X(kNwseResize, "nwse-resize")     \
  X(kColResize, "col-resize")       \
  X(kRowResize, "row-resize")       \
  X(kAllScroll, "all-scroll")       \
  X(kZoomIn, "zoom-in")             \
  X(kZoomOut, "zoom-out")

// Which way up a monitor is. `domicile_protocol::DisplayTransform`'s
// variants in its order, each as its `mojom` enumerator and wire name.
#define DOMICILE_DISPLAY_TRANSFORMS(X) \
  X(kNormal, "normal")                 \
  X(kRotate90, "rotate-90")            \
  X(kRotate180, "rotate-180")          \
  X(kRotate270, "rotate-270")

// Whether the desktop is drawn dark or light. `domicile_protocol::Theme`'s
// variants in its order, each as its `mojom` enumerator and wire name.
#define DOMICILE_THEMES(X) \
  X(kDark, "dark")         \
  X(kLight, "light")

#endif  // COMPONENTS_DOMICILE_COMMON_WIRE_ENUMS_H_
