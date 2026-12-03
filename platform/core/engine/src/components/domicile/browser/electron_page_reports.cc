// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/electron_page_reports.h"

#include <algorithm>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include "base/check.h"
#include "base/json/json_writer.h"
#include "base/strings/strcat.h"
#include "base/strings/string_util.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "components/domicile/common/electron_events.h"
#include "components/domicile/common/electron_lines.h"

namespace domicile {
namespace {

constexpr std::string_view kKeyInputs[] = {"keyDown", "keyUp", "char"};

// sendInputEvent's modifiers, lowercased, as Electron reads them.
constexpr std::string_view kModifiers[] = {
    "shift",          "control",          "ctrl",
    "alt",            "meta",             "command",
    "cmd",            "iskeypad",         "isautorepeat",
    "leftbuttondown", "middlebuttondown", "rightbuttondown",
    "capslock",       "numlock",          "left",
    "right",
};

std::string Line(const base::DictValue& event) {
  std::string line;
  // Strings from UTF-16 and numbers: it writes.
  CHECK(base::JSONWriter::Write(event, &line));
  line.push_back('\n');
  return line;
}

using electron_wire::WriteLine;

// The line that says a report of window `window`'s page, one overload a
// report.
base::DictValue Written(int window, const ElectronConsoleMessage& message) {
  return WriteLine(
      electron_wire::EventConsoleMessage{.level = message.level,
                                         .line = message.line,
                                         .message = message.message,
                                         .source = message.source,
                                         .window = window});
}

base::DictValue Written(int window, const ElectronPreloadError& error) {
  return WriteLine(electron_wire::EventPreloadError{.message = error.message,
                                                    .name = error.name,
                                                    .stack = error.stack,
                                                    .window = window});
}

base::DictValue Written(int window, const ElectronResponsive& responsive) {
  return WriteLine(electron_wire::EventResponsive{
      .responsive = responsive.responsive, .window = window});
}

base::DictValue Written(int window, const ElectronHtmlFullscreen& fullscreen) {
  return WriteLine(electron_wire::EventHtmlFullscreen{
      .fullscreen = fullscreen.fullscreen, .window = window});
}

base::DictValue Written(int window, const ElectronMediaPlaying& media) {
  return WriteLine(electron_wire::EventMediaPlaying{.playing = media.playing,
                                                    .window = window});
}

base::DictValue Written(int window, const ElectronAudible& audible) {
  return WriteLine(electron_wire::EventAudible{.audible = audible.audible,
                                               .window = window});
}

base::DictValue Written(int window, const ElectronFavicons& favicons) {
  return WriteLine(
      electron_wire::EventFavicons{.urls = favicons.urls, .window = window});
}

base::DictValue Written(int window, const ElectronTargetUrl& target) {
  return WriteLine(
      electron_wire::EventTargetUrl{.url = target.url, .window = window});
}

base::DictValue Written(int window, const ElectronZoomAsked& zoom) {
  return WriteLine(
      electron_wire::EventZoomAsked{.window = window, .zoom_in = zoom.zoom_in});
}

base::DictValue Written(int window, const ElectronThemeColor& theme) {
  return WriteLine(
      electron_wire::EventThemeColor{.color = theme.color, .window = window});
}

base::DictValue Written(int window, const ElectronCursor& cursor) {
  electron_wire::EventCursorChanged event{.cursor = cursor.cursor,
                                          .window = window};
  if (cursor.custom.has_value()) {
    event.height = cursor.custom->height;
    event.hotspot_x = cursor.custom->hotspot_x;
    event.hotspot_y = cursor.custom->hotspot_y;
    event.image = cursor.custom->image;
    event.scale = cursor.custom->scale;
    event.width = cursor.custom->width;
  }
  return WriteLine(event);
}

base::DictValue Written(int window, const ElectronPreferredSize& size) {
  return WriteLine(electron_wire::EventPreferredSize{
      .height = size.height, .width = size.width, .window = window});
}

base::DictValue Written(int window, const ElectronContentBounds& bounds) {
  return WriteLine(electron_wire::EventContentBounds{.height = bounds.height,
                                                     .width = bounds.width,
                                                     .window = window,
                                                     .x = bounds.x,
                                                     .y = bounds.y});
}

base::DictValue Written(int window, const ElectronBeforeInput& input) {
  return WriteLine(electron_wire::EventBeforeInput{
      .ask = input.ask, .input = input.input, .window = window});
}

base::DictValue Written(int window, const ElectronBeforeMouse& mouse) {
  return WriteLine(electron_wire::EventBeforeMouse{
      .ask = mouse.ask, .mouse = mouse.mouse, .window = window});
}

base::DictValue Written(int window, const ElectronInputEvent& input) {
  return WriteLine(
      electron_wire::EventInputEvent{.event = input.event, .window = window});
}

}  // namespace

std::string ElectronCssColor(std::string_view color) {
  if (!color.starts_with('#') || (color.size() != 5 && color.size() != 9)) {
    return std::string(color);
  }
  // The alpha digits move from the front to the end.
  const size_t alpha = (color.size() - 1) / 4;
  return base::StrCat({"#", color.substr(1 + alpha), color.substr(1, alpha)});
}

std::string ElectronPageReported(int window, const ElectronPageReport& report) {
  return Line(std::visit(
      [window](const auto& each) { return Written(window, each); }, report));
}

bool IsElectronKeyInput(std::string_view type) {
  return std::ranges::contains(kKeyInputs, type);
}

base::expected<ElectronSyntheticInput, std::string> ElectronSyntheticInputOf(
    electron_wire::SyntheticInput event) {
  ElectronSyntheticInput input{.type = std::string(NameOf(event.type))};
  for (const std::string& modifier :
       event.modifiers.value_or(std::vector<std::string>())) {
    const std::string lowered = base::ToLowerASCII(modifier);
    if (!std::ranges::contains(kModifiers, lowered)) {
      return base::unexpected(
          "an input event's \"modifiers\" must each be one of Electron's");
    }
    input.modifiers.push_back(lowered);
  }
  if (IsElectronKeyInput(input.type)) {
    if (!event.key_code.has_value() || event.key_code->empty()) {
      return base::unexpected("a key's \"key_code\" must name a key");
    }
    input.key_code = std::move(*event.key_code);
    return input;
  }
  if (event.click_count.value_or(1) < 0) {
    return base::unexpected(
        "a mouse event's \"click_count\" must be a whole number");
  }
  if (event.button.has_value()) {
    input.button = std::string(NameOf(*event.button));
  }
  input.click_count = event.click_count.value_or(1);
  input.x = event.x.value_or(0);
  input.y = event.y.value_or(0);
  input.global_x = event.global_x;
  input.global_y = event.global_y;
  input.movement_x = event.movement_x.value_or(0);
  input.movement_y = event.movement_y.value_or(0);
  input.delta_x = event.delta_x.value_or(0);
  input.delta_y = event.delta_y.value_or(0);
  input.wheel_ticks_x = event.wheel_ticks_x.value_or(0);
  input.wheel_ticks_y = event.wheel_ticks_y.value_or(0);
  input.has_precise_scrolling_deltas =
      event.has_precise_scrolling_deltas.value_or(false);
  input.can_scroll = event.can_scroll.value_or(true);
  return input;
}

}  // namespace domicile
