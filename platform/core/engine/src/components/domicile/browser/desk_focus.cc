// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_focus.h"

#include <utility>

#include "base/check.h"
#include "base/notreached.h"

namespace domicile {

DeskFocus::DeskFocus() = default;
DeskFocus::~DeskFocus() = default;

void DeskFocus::PressStarted() {
  waiting_.push_back(PressMark{});
}

bool DeskFocus::Key(KeyId key) {
  if (waiting_.empty()) {
    return true;
  }
  waiting_.push_back(key);
  return false;
}

DeskFocus::Settled DeskFocus::PressLanded(Landed where) {
  for (auto& entry : waiting_) {
    auto* press = std::get_if<PressMark>(&entry);
    if (press && press->state == PressMark::State::kTargeting) {
      press->where = where;
      press->state = where == Landed::kShell ? PressMark::State::kAnswering
                                             : PressMark::State::kSettled;
      return Drain();
    }
  }
  // The router reports only presses it was told of.
  NOTREACHED();
}

DeskFocus::Settled DeskFocus::PressAnswered(ShellAnswer answer) {
  for (auto& entry : waiting_) {
    auto* press = std::get_if<PressMark>(&entry);
    if (press && press->state == PressMark::State::kAnswering) {
      press->answer = std::move(answer);
      press->state = PressMark::State::kSettled;
      return Drain();
    }
  }
  // Content answers only presses that landed on the shell.
  NOTREACHED();
}

DeskFocus::Settled DeskFocus::Drain() {
  Settled settled;
  while (!waiting_.empty()) {
    if (const KeyId* key = std::get_if<KeyId>(&waiting_.front())) {
      settled.released.push_back(*key);
    } else {
      const PressMark& press = std::get<PressMark>(waiting_.front());
      if (press.state != PressMark::State::kSettled) {
        break;
      }
      settled.focuses.push_back(Apply(press));
    }
    waiting_.pop_front();
  }
  return settled;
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
      if (locked_) {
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

const std::string& DeskFocus::KeyWindow() const {
  return key_window_;
}

void DeskFocus::FocusWindow(std::string window) {
  if (locked_) {
    return;
  }
  if (window.empty()) {
    Hold(Holder::kShell, std::string());
  } else {
    Hold(Holder::kWindow, std::move(window));
  }
}

void DeskFocus::CompositorFocused(std::string window) {
  if (holder_ == Holder::kGuest) {
    return;
  }
  FocusWindow(std::move(window));
}

void DeskFocus::WindowClosed(const std::string& window) {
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
