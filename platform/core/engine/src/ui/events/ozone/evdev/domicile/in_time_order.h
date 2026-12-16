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
#include "base/functional/function_ref.h"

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

// Every event `dispatch` reads until a dispatch reads none, in the order they
// happened (`InTimeOrder`). `dispatch` adds what one libinput dispatch read,
// and each event's time, to the ends of the two it is handed.
//
// A dispatch lists the devices with input once, then reads each listed device
// through to the moment it reads it. Meta pressed just after it listed the
// mouse, and a button an instant later, both land before it reads the mouse:
// the press is in that dispatch, and Meta, on a keyboard it did not list, only
// in the next. An event older than one already read was already waiting, so
// the next dispatch lists it, and a dispatch that reads nothing ends the batch.
template <typename Event>
std::vector<Event> AllInTimeOrder(
    base::FunctionRef<void(std::vector<Event>&,
                           std::vector<std::optional<uint64_t>>&)> dispatch) {
  std::vector<Event> events;
  std::vector<std::optional<uint64_t>> times;
  size_t read = 0;
  do {
    read = events.size();
    dispatch(events, times);
  } while (events.size() > read);
  std::vector<Event> ordered;
  ordered.reserve(events.size());
  for (const size_t i : InTimeOrder(times)) {
    ordered.push_back(events[i]);
  }
  return ordered;
}

}  // namespace ui

#endif  // UI_EVENTS_OZONE_EVDEV_DOMICILE_IN_TIME_ORDER_H_
