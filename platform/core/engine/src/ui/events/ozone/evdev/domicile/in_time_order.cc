// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "ui/events/ozone/evdev/domicile/in_time_order.h"

#include <algorithm>
#include <numeric>

namespace ui {

std::vector<size_t> InTimeOrder(
    base::span<const std::optional<uint64_t>> times) {
  std::vector<size_t> order(times.size());
  std::iota(order.begin(), order.end(), 0);
  // Each run of timed events between two untimed ones is sorted on its own.
  auto run = order.begin();
  while (run != order.end()) {
    const auto end = std::find_if(
        run, order.end(), [&](size_t i) { return !times[i].has_value(); });
    std::stable_sort(run, end,
                     [&](size_t a, size_t b) { return *times[a] < *times[b]; });
    run = end == order.end() ? end : end + 1;
  }
  return order;
}

}  // namespace ui
