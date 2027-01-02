// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT
//
// Generated from `platform/core/protocol/wire/protocol.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/core/protocol`, write its schema afresh (see `tests/schema.rs`
// there) and run `bun run generate` in `platform/sdk/core`.
//
// The lines the engine writes, as structs, and their writer to the JSON
// their reader reads. A type the compositor's lines hold too is
// `host_lines.h`'s.

#ifndef COMPONENTS_DOMICILE_COMMON_WRITTEN_LINES_H_
#define COMPONENTS_DOMICILE_COMMON_WRITTEN_LINES_H_

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/values.h"
#include "components/domicile/common/host_lines.h"

namespace domicile::wire {

// First message after connecting; declares the version the chrome speaks.
//
// `checked` is whether the engine is a checked build (DCHECKs on), which
// runs slower and uses more memory than the official build.
struct ChromeLineHello {
  bool checked = false;
  uint32_t protocol_version = 0;

  friend bool operator==(const ChromeLineHello&,
                         const ChromeLineHello&) = default;
};

// First message from an app's connection, in place of `Hello`.
//
// The connection may send only [`ChromeMessage::SystemRequest`]s for
// files, processes and D-Bus, and hears only their answers. See
// `docs/architecture/APP-MODULES.md`.
struct ChromeLineAppHello {
  uint32_t protocol_version = 0;

  friend bool operator==(const ChromeLineAppHello&,
                         const ChromeLineAppHello&) = default;
};

// Spawn a client process (argv) for a keybinding, the launcher or
// `domicile open`.
//
// The child inherits the compositor's environment, so it connects to
// Domicile's Wayland display. `from` names where the launch started,
// such as `"launcher"`: the window that answers the launch's activation
// token says so in [`HostMessage::AppLaunchedFrom`].
struct ChromeLineSpawn {
  std::vector<std::string> command;
  std::optional<std::string> from;

  friend bool operator==(const ChromeLineSpawn&,
                         const ChromeLineSpawn&) = default;
};

// The pointer the engine draws, in [`ChromeMessage::DeskCursor`].
struct CursorImage {
  // Premultiplied BGRA, rows top to bottom, padded base64.
  std::string bgra;
  // From the top left, in pixels.
  std::array<int32_t, 2> hotspot = {};
  // Pixels per logical pixel.
  double scale = 0;
  // In pixels.
  std::array<uint32_t, 2> size = {};

  friend bool operator==(const CursorImage&, const CursorImage&) = default;
};

// The pointer on screen, or `None` while it is hidden.
//
// The browser sends it each time the pointer changes, and after `Hello`.
// The engine draws the pointer, so screen casts draw it from this; the
// compositor has no pointer image of its own.
struct ChromeLineDeskCursor {
  std::optional<CursorImage> image;

  friend bool operator==(const ChromeLineDeskCursor&,
                         const ChromeLineDeskCursor&) = default;
};

// What an agent seat's input into the browser's pages reached, in
// answer to the [`HostMessage::AgentInput`] of the same `serial`.
//
// `window` is the browser window the event reached, if any. `refused`
// says why the browser delivered nothing: the shell is at that point,
// which agents act on by ref, or no window is. Never both.
struct ChromeLineAgentInputReached {
  std::optional<std::string> refused;
  uint64_t serial = 0;
  std::optional<std::string> window;

  friend bool operator==(const ChromeLineAgentInputReached&,
                         const ChromeLineAgentInputReached&) = default;
};

// The user's own input reached browser window `window`, which agent
// seat `seat` holds: the person wins. Where the seat points or types,
// with `keyboard` the user's keyboard went there, so the window is the
// user's until they give it back; otherwise only their pointer, which
// moves the agent's off it. A window the seat only used, by ref or
// before, is the user's again, as a native window they use is. The
// browser sends it once each time, as a Wayland client's seat yields
// when the user's enters it.
struct ChromeLinePersonInAgentsWindow {
  bool keyboard = false;
  std::string seat;
  std::string window;

  friend bool operator==(const ChromeLinePersonInAgentsWindow&,
                         const ChromeLinePersonInAgentsWindow&) = default;
};

// The user's answer to agent seat `seat` asking for window `window`
// ([`AgentSeat::asking`]). `hand_over` lets the agent drive it, as
// [`ChromeMessage::GiveBack`] does for a window the user took; the
// shell moves the user's keyboard off it first. Otherwise the user
// said not now. Nothing happens if the seat no longer asks for it.
struct ChromeLineAnswerAgent {
  bool hand_over = false;
  std::string seat;
  std::string window;

  friend bool operator==(const ChromeLineAnswerAgent&,
                         const ChromeLineAnswerAgent&) = default;
};

// The text around a field's cursor, in [`TextField`].
struct Surrounding {
  uint32_t anchor = 0;
  uint32_t cursor = 0;
  std::string text;

  friend bool operator==(const Surrounding&, const Surrounding&) = default;
};

// The browser's focused text field, in [`ChromeMessage::TextInput`].
struct TextField {
  // The text cursor, `[x, y, width, height]` in desk logical pixels.
  std::optional<std::array<int32_t, 4>> cursor;
  // Whether a field that takes text has focus. The rest is unset when not.
  bool enabled = false;
  // `text-input-v3`'s `content_hint` bits and `content_purpose`.
  uint32_t hint = 0;
  uint32_t purpose = 0;
  // The text around the cursor, with the cursor and the selection's other
  // end as byte offsets into it.
  std::optional<Surrounding> surrounding;

  friend bool operator==(const TextField&, const TextField&) = default;
};

// The browser's focused text field, as an editor for the desk's input
// method (`text-input-v3`'s state). Sent whole on every change, and with
// `enabled: false` when no field has focus. The browser's own, never the
// page's. See `docs/architecture/TEXT-INPUT.md`.
struct ChromeLineTextInput {
  TextField field;

  friend bool operator==(const ChromeLineTextInput&,
                         const ChromeLineTextInput&) = default;
};

// A key typed into a browser field while the input method composes
// ([`HostMessage::InputMethod`]), for the input method to read first.
// What it does not take comes back as [`HostMessage::KeyPassed`]. An
// evdev code.
struct ChromeLineKeyForInputMethod {
  uint32_t keycode = 0;
  bool pressed = false;

  friend bool operator==(const ChromeLineKeyForInputMethod&,
                         const ChromeLineKeyForInputMethod&) = default;
};

// A key as a screen reader hears it: the arguments of
// `org.freedesktop.a11y.KeyboardMonitor`'s `KeyEvent`.
struct ScreenReaderKey {
  // An XKB keycode: the evdev code plus 8.
  uint16_t keycode = 0;
  // An XKB keysym.
  uint32_t keysym = 0;
  bool released = false;
  // The XKB modifier mask before this key changed it.
  uint32_t state = 0;
  // The character it types, or 0.
  uint32_t unichar = 0;

  friend bool operator==(const ScreenReaderKey&,
                         const ScreenReaderKey&) = default;
};

// A key a screen reader hears, which asked for it in
// [`HostMessage::ScreenReaderGrabs`]. From the browser process, which
// reads the keyboard; never a page's. See `docs/SHELL-CONFIG.md`.
struct ChromeLineScreenReaderKey {
  ScreenReaderKey key;

  friend bool operator==(const ChromeLineScreenReaderKey&,
                         const ChromeLineScreenReaderKey&) = default;
};

// Each line as its reader reads it, tag and all.
base::DictValue WriteLine(const ChromeLineHello& line);
base::DictValue WriteLine(const ChromeLineAppHello& line);
base::DictValue WriteLine(const ChromeLineSpawn& line);
base::DictValue WriteLine(const ChromeLineDeskCursor& line);
base::DictValue WriteLine(const ChromeLineAgentInputReached& line);
base::DictValue WriteLine(const ChromeLinePersonInAgentsWindow& line);
base::DictValue WriteLine(const ChromeLineAnswerAgent& line);
base::DictValue WriteLine(const ChromeLineTextInput& line);
base::DictValue WriteLine(const ChromeLineKeyForInputMethod& line);
base::DictValue WriteLine(const ChromeLineScreenReaderKey& line);
base::DictValue WriteLine(const HostLineAppClosed& line);

}  // namespace domicile::wire

#endif  // COMPONENTS_DOMICILE_COMMON_WRITTEN_LINES_H_
