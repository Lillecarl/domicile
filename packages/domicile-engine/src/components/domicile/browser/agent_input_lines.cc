// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/agent_input_lines.h"

#include <string>
#include <variant>
#include <vector>

#include "components/domicile/common/written_lines.h"

namespace domicile {

namespace {

// Each of the agent's events as the browser's pages take it.
void Take(const wire::AgentPageInputPointer& pointer, AgentPageInput& read) {
  read.kind = AgentPageInput::Kind::kPointer;
  read.at = gfx::PointF(pointer.x, pointer.y);
}

void Take(const wire::AgentPageInputButton& button, AgentPageInput& read) {
  read.kind = AgentPageInput::Kind::kButton;
  read.code = button.button;
  read.pressed = button.pressed;
}

void Take(const wire::AgentPageInputScroll& scroll, AgentPageInput& read) {
  read.kind = AgentPageInput::Kind::kScroll;
  read.scroll = gfx::Vector2dF(scroll.dx, scroll.dy);
}

void Take(const wire::AgentPageInputKey& key, AgentPageInput& read) {
  read.kind = AgentPageInput::Kind::kKey;
  read.code = key.keycode;
  read.pressed = key.pressed;
}

void Take(const wire::AgentPageInputFocus& focus, AgentPageInput& read) {
  read.kind = AgentPageInput::Kind::kFocus;
  read.window = focus.window;
}

void Take(const wire::AgentPageInputLeave&, AgentPageInput& read) {
  read.kind = AgentPageInput::Kind::kLeave;
}

void Take(const wire::AgentPageInputBlur&, AgentPageInput& read) {
  read.kind = AgentPageInput::Kind::kBlur;
}

void Take(const wire::AgentPageInputLetGo&, AgentPageInput& read) {
  read.kind = AgentPageInput::Kind::kLetGo;
}

void Take(const wire::AgentPageInputGone&, AgentPageInput& read) {
  read.kind = AgentPageInput::Kind::kGone;
}

}  // namespace

AgentPageInput AgentInputOf(const wire::HostLineAgentInput& line) {
  AgentPageInput read;
  read.serial = line.serial;
  read.seat = line.seat;
  read.quiet = line.quiet.value_or(false);
  read.barred = line.barred.value_or(std::vector<std::string>());
  std::visit([&read](const auto& event) { Take(event, read); }, line.input);
  return read;
}

base::DictValue AgentInputReachedMessage(
    uint64_t serial,
    const std::optional<std::string>& window,
    const std::optional<std::string>& refused) {
  return wire::WriteLine(wire::ChromeLineAgentInputReached{
      .refused = refused, .serial = serial, .window = window});
}

base::DictValue PersonInAgentsWindowMessage(const std::string& seat,
                                            const std::string& window,
                                            bool keyboard) {
  return wire::WriteLine(wire::ChromeLinePersonInAgentsWindow{
      .keyboard = keyboard, .seat = seat, .window = window});
}

}  // namespace domicile
