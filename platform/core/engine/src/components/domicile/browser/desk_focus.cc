// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_focus.h"

#include <utility>

#include "base/check.h"
#include "ui/gfx/geometry/point_f.h"

namespace domicile {

DeskFocus::DeskFocus() = default;
DeskFocus::~DeskFocus() = default;

void DeskFocus::PressStarted() {
  waiting_.push_back(PressMark{});
}

DeskFocus::Landing DeskFocus::PressLanded(Landed where, Policy policy) {
  // The router reports only presses it was told of.
  CHECK(!waiting_.empty());
  CHECK(std::holds_alternative<PressMark>(waiting_.front()));
  waiting_.pop_front();
  Landing landing{.focuses = (where == Landed::kGuest && !locked_) ||
                             (where == Landed::kShell &&
                              policy == Policy::kTakes)};
  while (!waiting_.empty() &&
         std::holds_alternative<KeyId>(waiting_.front())) {
    landing.released.push_back(std::get<KeyId>(waiting_.front()));
    waiting_.pop_front();
  }
  return landing;
}

bool DeskFocus::Key(KeyId key) {
  if (waiting_.empty()) {
    return true;
  }
  waiting_.push_back(key);
  return false;
}

void DeskFocus::SetLocked(bool locked) {
  locked_ = locked;
}

void DeskFocus::SetTakesRegions(std::vector<gfx::RectF> regions) {
  takes_ = std::move(regions);
}

DeskFocus::Policy DeskFocus::ShellPolicyAt(const gfx::PointF& at) const {
  for (const gfx::RectF& region : takes_) {
    if (region.Contains(at)) {
      return Policy::kTakes;
    }
  }
  return Policy::kKeeps;
}

}  // namespace domicile
