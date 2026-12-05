// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_ELECTRON_PAGE_REPORTS_H_
#define COMPONENTS_DOMICILE_BROWSER_ELECTRON_PAGE_REPORTS_H_

#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "base/types/expected.h"
#include "base/values.h"
#include "components/domicile/common/electron_events.h"
#include "components/domicile/common/electron_lines.h"

namespace domicile {

// What an app's webContents hears of its page beyond its state, and what the
// app asks of its page's input, sound and user agent, on the Electron socket.
// The lines are electron-host's wire/electron.schema.json's; these are the
// engine's own types for them. The rest of the protocol is in
// electron_protocol.h.

struct ElectronConsoleMessage {
  electron_wire::ConsoleLevel level = electron_wire::ConsoleLevel::kInfo;
  std::string message;
  int line = 0;
  std::string source;

  friend bool operator==(const ElectronConsoleMessage&,
                         const ElectronConsoleMessage&) = default;
};

struct ElectronPreloadError {
  std::string name;
  std::string message;
  std::string stack;

  friend bool operator==(const ElectronPreloadError&,
                         const ElectronPreloadError&) = default;
};

struct ElectronResponsive {
  bool responsive = true;

  friend bool operator==(const ElectronResponsive&,
                         const ElectronResponsive&) = default;
};

struct ElectronHtmlFullscreen {
  bool fullscreen = false;

  friend bool operator==(const ElectronHtmlFullscreen&,
                         const ElectronHtmlFullscreen&) = default;
};

struct ElectronMediaPlaying {
  bool playing = false;

  friend bool operator==(const ElectronMediaPlaying&,
                         const ElectronMediaPlaying&) = default;
};

struct ElectronAudible {
  bool audible = false;

  friend bool operator==(const ElectronAudible&,
                         const ElectronAudible&) = default;
};

struct ElectronFavicons {
  std::vector<std::string> urls;

  friend bool operator==(const ElectronFavicons&,
                         const ElectronFavicons&) = default;
};

struct ElectronTargetUrl {
  std::string url;

  friend bool operator==(const ElectronTargetUrl&,
                         const ElectronTargetUrl&) = default;
};

struct ElectronZoomAsked {
  bool zoom_in = false;

  friend bool operator==(const ElectronZoomAsked&,
                         const ElectronZoomAsked&) = default;
};

// A color as "#RRGGBB", Electron's hex, or nothing for none.
struct ElectronThemeColor {
  std::optional<std::string> color;

  friend bool operator==(const ElectronThemeColor&,
                         const ElectronThemeColor&) = default;
};

// The pointer's look over the page, by Electron's name. A "custom" one has
// its picture.
struct ElectronCursor {
  std::string cursor;
  struct Custom {
    // A PNG data: URL.
    std::string image;
    float scale = 1;
    int width = 0;
    int height = 0;
    int hotspot_x = 0;
    int hotspot_y = 0;

    friend bool operator==(const Custom&, const Custom&) = default;
  };
  std::optional<Custom> custom;

  friend bool operator==(const ElectronCursor&,
                         const ElectronCursor&) = default;
};

struct ElectronPreferredSize {
  int width = 0;
  int height = 0;

  friend bool operator==(const ElectronPreferredSize&,
                         const ElectronPreferredSize&) = default;
};

struct ElectronContentBounds {
  int x = 0;
  int y = 0;
  int width = 0;
  int height = 0;

  friend bool operator==(const ElectronContentBounds&,
                         const ElectronContentBounds&) = default;
};

// A key or mouse event the app sees before the page, which waits for the
// app's input_answer `ask`, as electron_input.h makes it.
struct ElectronBeforeInput {
  int ask = 0;
  electron_wire::KeyInput input;

  friend bool operator==(const ElectronBeforeInput&,
                         const ElectronBeforeInput&) = default;
};

struct ElectronBeforeMouse {
  int ask = 0;
  electron_wire::InputEvent mouse;

  friend bool operator==(const ElectronBeforeMouse&,
                         const ElectronBeforeMouse&) = default;
};

// An input event that reached the page, as electron_input.h makes it.
struct ElectronInputEvent {
  electron_wire::InputEvent event;

  friend bool operator==(const ElectronInputEvent&,
                         const ElectronInputEvent&) = default;
};

using ElectronPageReport = std::variant<ElectronConsoleMessage,
                                        ElectronPreloadError,
                                        ElectronResponsive,
                                        ElectronHtmlFullscreen,
                                        ElectronMediaPlaying,
                                        ElectronAudible,
                                        ElectronFavicons,
                                        ElectronTargetUrl,
                                        ElectronZoomAsked,
                                        ElectronThemeColor,
                                        ElectronCursor,
                                        ElectronPreferredSize,
                                        ElectronContentBounds,
                                        ElectronBeforeInput,
                                        ElectronBeforeMouse,
                                        ElectronInputEvent>;

// The line that says `report` of window `window`'s page, ending in a newline.
std::string ElectronPageReported(int window, const ElectronPageReport& report);

// Which listeners the app has on the page's webContents.
struct ElectronListenInput {
  // before-input-event.
  bool keys = false;
  // before-mouse-event.
  bool mouse = false;
  // input-event.
  bool events = false;

  friend bool operator==(const ElectronListenInput&,
                         const ElectronListenInput&) = default;
};

struct ElectronInputAnswer {
  int ask = 0;
  bool prevent = false;

  friend bool operator==(const ElectronInputAnswer&,
                         const ElectronInputAnswer&) = default;
};

// webContents.sendInputEvent's event, by Electron's names. What a kind of
// event does not have is left at its default.
struct ElectronSyntheticInput {
  // keyDown, keyUp, char, mouseDown, mouseUp, mouseMove, mouseEnter,
  // mouseLeave, contextMenu or mouseWheel.
  std::string type;
  // shift, control, ctrl, alt, meta, command, cmd, iskeypad, isautorepeat,
  // leftbuttondown, middlebuttondown, rightbuttondown, capslock, numlock,
  // left or right, in any case.
  std::vector<std::string> modifiers;
  // A key's, as an accelerator names it: "a", "Enter", "F5", "Space".
  std::string key_code;
  double x = 0;
  double y = 0;
  // Where on the screen; the page's x and y when left out.
  std::optional<double> global_x;
  std::optional<double> global_y;
  double movement_x = 0;
  double movement_y = 0;
  // left, middle or right; left out, a mouseDown's and mouseUp's is left,
  // and the rest have none.
  std::optional<std::string> button;
  int click_count = 1;
  double delta_x = 0;
  double delta_y = 0;
  double wheel_ticks_x = 0;
  double wheel_ticks_y = 0;
  bool has_precise_scrolling_deltas = false;
  bool can_scroll = true;

  friend bool operator==(const ElectronSyntheticInput&,
                         const ElectronSyntheticInput&) = default;
};

// Whether `type` names a keyboard event of sendInputEvent's.
bool IsElectronKeyInput(std::string_view type);

struct ElectronSendInputEvent {
  ElectronSyntheticInput event;

  friend bool operator==(const ElectronSendInputEvent&,
                         const ElectronSendInputEvent&) = default;
};

struct ElectronSetAudioMuted {
  bool muted = false;

  friend bool operator==(const ElectronSetAudioMuted&,
                         const ElectronSetAudioMuted&) = default;
};

struct ElectronSetIgnoreMenuShortcuts {
  bool ignore = false;

  friend bool operator==(const ElectronSetIgnoreMenuShortcuts&,
                         const ElectronSetIgnoreMenuShortcuts&) = default;
};

// WebContentsView.setBackgroundColor: the page's base background color, as
// the app wrote it.
struct ElectronSetBackgroundColor {
  std::string color;

  friend bool operator==(const ElectronSetBackgroundColor&,
                         const ElectronSetBackgroundColor&) = default;
};

// Electron's CSS color `color` as CSS writes it. Electron's four- and
// eight-digit hex colors put alpha first (#ARGB, #AARRGGBB); CSS's put it
// last. Any other color is the same in both.
std::string ElectronCssColor(std::string_view color);

// webContents.setZoomLevel.
struct ElectronSetZoomLevel {
  double level = 0;

  friend bool operator==(const ElectronSetZoomLevel&,
                         const ElectronSetZoomLevel&) = default;
};

struct ElectronEnablePreferredSizeMode {
  friend bool operator==(const ElectronEnablePreferredSizeMode&,
                         const ElectronEnablePreferredSizeMode&) = default;
};

// The page's own user agent; empty for its session's.
struct ElectronSetPageUserAgent {
  std::string user_agent;

  friend bool operator==(const ElectronSetPageUserAgent&,
                         const ElectronSetPageUserAgent&) = default;
};

using ElectronPageAction = std::variant<ElectronListenInput,
                                        ElectronInputAnswer,
                                        ElectronSendInputEvent,
                                        ElectronSetAudioMuted,
                                        ElectronSetIgnoreMenuShortcuts,
                                        ElectronSetBackgroundColor,
                                        ElectronSetZoomLevel,
                                        ElectronEnablePreferredSizeMode,
                                        ElectronSetPageUserAgent>;

// One of the app's asks above of window `window`'s page. `window` is an
// ElectronWindow, which electron_protocol.h, which includes this, names.
struct ElectronPageRequest {
  int window = 0;
  ElectronPageAction action;

  friend bool operator==(const ElectronPageRequest&,
                         const ElectronPageRequest&) = default;
};

// sendInputEvent's `event` as the engine makes it, or why it is not one: the
// checks the schema can't say.
base::expected<ElectronSyntheticInput, std::string> ElectronSyntheticInputOf(
    electron_wire::SyntheticInput event);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_ELECTRON_PAGE_REPORTS_H_
