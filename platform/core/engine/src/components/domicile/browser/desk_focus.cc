// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_focus.h"

#include <algorithm>
#include <iterator>
#include <optional>
#include <utility>

#include "base/check.h"
#include "base/notreached.h"
#include "components/domicile/browser/desk_serial.h"

namespace domicile {

DeskFocus::DeskFocus() = default;
DeskFocus::~DeskFocus() = default;

DeskFocus::Serial DeskFocus::Stamp() {
  return DeskSerial::Next();
}

DeskFocus::Serial DeskFocus::PressStarted() {
  const Serial serial = Stamp();
  waiting_.push_back(PressMark{.serial = serial});
  return serial;
}

bool DeskFocus::Key(KeyId key) {
  if (waiting_.empty()) {
    return true;
  }
  waiting_.push_back(key);
  return false;
}

void DeskFocus::PressLanded(Serial serial, Landed where) {
  for (auto& entry : waiting_) {
    auto* press = std::get_if<PressMark>(&entry);
    if (press && press->serial == serial) {
      CHECK(press->state == PressMark::State::kTargeting);
      press->where = where;
      press->state = where == Landed::kShell ? PressMark::State::kAnswering
                                             : PressMark::State::kSettled;
      return;
    }
  }
  // The router reports only presses it was told of.
  NOTREACHED();
}

void DeskFocus::PressAnswered(Serial serial, ShellAnswer answer) {
  for (auto& entry : waiting_) {
    auto* press = std::get_if<PressMark>(&entry);
    if (press && press->serial == serial) {
      CHECK(press->state == PressMark::State::kAnswering);
      press->answer = std::move(answer);
      press->state = PressMark::State::kSettled;
      return;
    }
  }
  // Content answers only presses that landed on the shell.
  NOTREACHED();
}

void DeskFocus::Request(std::string window, Serial serial) {
  RequestMark request{.window = std::move(window), .serial = serial};
  for (auto at = waiting_.begin(); at != waiting_.end(); ++at) {
    const auto* press = std::get_if<PressMark>(&*at);
    const auto* event = std::get_if<EventMark>(&*at);
    if ((press && press->serial == serial) ||
        (event && event->serial == serial)) {
      // After the asks for this input that came before it.
      auto after = std::next(at);
      while (after != waiting_.end()) {
        const auto* earlier = std::get_if<RequestMark>(&*after);
        if (!earlier || earlier->serial != serial) {
          break;
        }
        ++after;
      }
      waiting_.insert(after, std::move(request));
      return;
    }
  }
  // The shell asks before it says it handled an event at or after the ask's
  // input: it made the ask first, so the ask goes before the keys after that
  // event. A hover's ask comes this way, as the key after the hover waits for
  // the shell's mark.
  for (auto at = waiting_.begin(); at != waiting_.end(); ++at) {
    const auto* event = std::get_if<EventMark>(&*at);
    if (event && !event->handled && event->serial >= request.serial) {
      auto after = std::next(at);
      while (after != waiting_.end() &&
             std::holds_alternative<RequestMark>(*after)) {
        ++after;
      }
      waiting_.insert(after, std::move(request));
      return;
    }
  }
  waiting_.push_back(std::move(request));
}

void DeskFocus::ShellEvent(Serial serial) {
  waiting_.push_back(EventMark{.serial = serial});
}

// The keys go before everything waiting, but an ask from input older than the
// first key: a hover's ask that came while the key waited for the input.
void DeskFocus::KeyEvent(Serial key, const std::deque<KeyId>& released) {
  auto at = waiting_.begin();
  while (!released.empty() && at != waiting_.end()) {
    const auto* request = std::get_if<RequestMark>(&*at);
    if (!request || request->serial >= released.front()) {
      break;
    }
    ++at;
  }
  at = waiting_.insert(at, EventMark{.serial = key});
  waiting_.insert(std::next(at), released.begin(), released.end());
}

void DeskFocus::EventHandled(Serial serial) {
  for (auto& entry : waiting_) {
    auto* event = std::get_if<EventMark>(&entry);
    if (event && event->serial == serial) {
      event->handled = true;
      return;
    }
  }
}

bool DeskFocus::EventWaits(Serial serial) const {
  return std::ranges::any_of(waiting_, [serial](const auto& entry) {
    const auto* event = std::get_if<EventMark>(&entry);
    return event && event->serial == serial && !event->handled;
  });
}

void DeskFocus::EventsGone() {
  for (auto& entry : waiting_) {
    if (auto* event = std::get_if<EventMark>(&entry)) {
      event->handled = true;
    }
  }
}

DeskFocus::Grant DeskFocus::Decide(const RequestMark& request) {
  Grant grant{.window = request.window};
  if (focused_by_ > request.serial) {
    return grant;
  }
  if (locked_ && !request.window.empty()) {
    return grant;
  }
  if (closed_.contains(request.window)) {
    return grant;
  }
  FocusWindow(request.window);
  grant.granted = true;
  return grant;
}

std::optional<DeskFocus::Step> DeskFocus::Next() {
  while (!waiting_.empty()) {
    std::optional<Step> step;
    if (const KeyId* key = std::get_if<KeyId>(&waiting_.front())) {
      step = Step{.kind = Step::Kind::kKey, .key = *key};
    } else if (const auto* request =
                   std::get_if<RequestMark>(&waiting_.front())) {
      step = Step{.kind = Step::Kind::kGrant, .grant = Decide(*request)};
    } else if (const auto* line =
                   std::get_if<CompositorMark>(&waiting_.front())) {
      Focused(line->window);
      step = Step{.kind = Step::Kind::kCompositor, .window = line->window};
    } else if (const auto* event =
                   std::get_if<EventMark>(&waiting_.front())) {
      if (!event->handled) {
        return std::nullopt;
      }
    } else {
      const PressMark& press = std::get<PressMark>(waiting_.front());
      if (press.state != PressMark::State::kSettled) {
        return std::nullopt;
      }
      const bool focuses = Apply(press);
      if (focuses) {
        focused_by_ = press.serial;
      }
      step = Step{.kind = Step::Kind::kPress, .focuses = focuses};
    }
    waiting_.pop_front();
    if (step.has_value()) {
      return step;
    }
  }
  return std::nullopt;
}

bool DeskFocus::Apply(const PressMark& press) {
  switch (press.where) {
    case Landed::kNowhere:
      return false;
    case Landed::kGuest:
      if (locked_) {
        return false;
      }
      Hold(Holder::kGuest, std::string());
      return true;
    case Landed::kShell:
      if (!press.answer.takes) {
        return false;
      }
      if (press.answer.window.empty()) {
        Hold(Holder::kShell, std::string());
        return true;
      }
      if (locked_ || closed_.contains(press.answer.window)) {
        return false;
      }
      Hold(Holder::kWindow, press.answer.window);
      return true;
  }
  NOTREACHED();
}

void DeskFocus::Hold(Holder holder, std::string window) {
  holder_ = holder;
  key_window_ = std::move(window);
}

bool DeskFocus::ShellHasKeys() const {
  return holder_ == Holder::kShell;
}

const std::string& DeskFocus::KeyWindow() const {
  return key_window_;
}

void DeskFocus::FocusWindow(std::string window) {
  if (locked_ || closed_.contains(window)) {
    return;
  }
  if (window.empty()) {
    Hold(Holder::kShell, std::string());
  } else {
    Hold(Holder::kWindow, std::move(window));
  }
}

void DeskFocus::CompositorFocused(std::string window) {
  waiting_.push_back(CompositorMark{.window = std::move(window)});
}

bool DeskFocus::CompositorMoveWaits() const {
  return std::ranges::any_of(waiting_, [](const auto& entry) {
    return std::holds_alternative<CompositorMark>(entry);
  });
}

void DeskFocus::Focused(std::string window) {
  if (holder_ == Holder::kGuest) {
    return;
  }
  FocusWindow(std::move(window));
}

void DeskFocus::WindowClosed(const std::string& window) {
  closed_.insert(window);
  WindowLeftPage(window);
}

void DeskFocus::CompositorReplaced() {
  closed_.clear();
}

void DeskFocus::WindowLeftPage(const std::string& window) {
  std::erase_if(waiting_, [&](const auto& entry) {
    const auto* line = std::get_if<CompositorMark>(&entry);
    return line && line->window == window;
  });
  if (holder_ == Holder::kWindow && key_window_ == window) {
    Hold(Holder::kShell, std::string());
  }
}

void DeskFocus::SetLocked(bool locked) {
  locked_ = locked;
  if (locked) {
    Hold(Holder::kShell, std::string());
  }
}

}  // namespace domicile
