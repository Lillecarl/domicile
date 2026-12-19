// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/window_keys.h"

#include <optional>
#include <utility>

#include "base/check.h"

namespace domicile {

WindowKeys::WindowKeys() = default;
WindowKeys::~WindowKeys() = default;

WindowKeys::Decision WindowKeys::Decide(const Key& key,
                                        const std::string& window,
                                        bool claimed) {
  if (!key.pressed) {
    if (forwarded_.TakenUp(key.keycode)) {
      return Decision{.route = Route::kDrop};
    }
    if (std::optional<std::string> held = forwarded_.HeldUp(key.keycode)) {
      return Decision{.route = Route::kWindow, .window = std::move(*held)};
    }
    return Decision();
  }
  if (window.empty()) {
    return Decision();
  }
  if (claimed) {
    CHECK(!key.repeat);
    forwarded_.Take(key.keycode);
    return Decision{.route = Route::kShortcut};
  }
  if (key.repeat) {
    return Decision{.route = Route::kDrop};
  }
  forwarded_.Forward(key.keycode, window);
  return Decision{
      .route = Route::kWindow, .window = window, .delivered = !key.modifier};
}

std::vector<std::pair<uint32_t, std::string>> WindowKeys::LetGo() {
  return forwarded_.TakeHeld();
}

}  // namespace domicile
