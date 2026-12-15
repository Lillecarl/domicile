// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef UI_EVENTS_OZONE_EVDEV_DOMICILE_IN_TIME_ORDER_H_
#define UI_EVENTS_OZONE_EVDEV_DOMICILE_IN_TIME_ORDER_H_

#include <cstddef>
#include <cstdint>
#include <optional>
#include <vector>

#include "base/component_export.h"
#include "base/containers/span.h"

namespace ui {

// The order to hand out a batch of input events in, as indices into `times`:
// by the time each happened, earliest first.
//
// libinput reads every device that has input in one dispatch, but one device
// after another, in the order its epoll lists them: a mouse it read last time
// is listed before a keyboard that has input since. So Meta pressed an instant
// before a button could come out after the press, and the press carried no
// Meta.
//
// - Equal times keep their order, so each device's own events, which it
//   reports in time order, stay in order.
// - An event with no time (`std::nullopt`, such as a device added) stays
//   where it is, and nothing moves across it: a device's events never come out
//   before it was added.
COMPONENT_EXPORT(EVDEV)
std::vector<size_t> InTimeOrder(base::span<const std::optional<uint64_t>> times);

}  // namespace ui

#endif  // UI_EVENTS_OZONE_EVDEV_DOMICILE_IN_TIME_ORDER_H_
