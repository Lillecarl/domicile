// Copyright 2026 Tom Mecattaf
// SPDX-License-Identifier: MIT

#ifndef UI_EVENTS_OZONE_EVDEV_DOMICILE_SCROLL_FACTOR_H_
#define UI_EVENTS_OZONE_EVDEV_DOMICILE_SCROLL_FACTOR_H_

#include <algorithm>
#include <limits>

namespace ui {

// Saturate finite user factors before an overflowing product reaches events.
inline double ScaleScrollAxis(double distance, double factor) {
  return std::clamp(distance * factor,
                    static_cast<double>(std::numeric_limits<int>::min()),
                    static_cast<double>(std::numeric_limits<int>::max()));
}

// Page pixels per libinput scroll unit, as Chrome on Wayland scrolls a page
// for each unit a compositor sends (`WaylandUnscaledTouchpadScrolling`'s
// `scroll_scaling_factor`). A native client gets libinput's units and scales
// them itself.
inline constexpr double kPagePixelsPerScrollUnit = 2.5;

// The multiplier from libinput's scroll distance to a page's, for a user's
// `scroll_factor`.
inline double PageScrollFactor(double factor) {
  return factor * kPagePixelsPerScrollUnit;
}

}  // namespace ui

#endif  // UI_EVENTS_OZONE_EVDEV_DOMICILE_SCROLL_FACTOR_H_
