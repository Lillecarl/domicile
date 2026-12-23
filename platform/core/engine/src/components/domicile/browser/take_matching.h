// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_TAKE_MATCHING_H_
#define COMPONENTS_DOMICILE_BROWSER_TAKE_MATCHING_H_

#include <utility>
#include <vector>

namespace domicile {

// Takes the elements of `from` that `matches` out of it, for the caller to
// destroy. Unlike std::erase_if, `from` holds the rest and nothing else by the
// time one is destroyed, so an element's destructor may read or change `from`.
template <typename T, typename Predicate>
[[nodiscard]] std::vector<T> TakeMatching(std::vector<T>& from,
                                          Predicate matches) {
  std::vector<T> taken;
  std::vector<T> kept;
  for (T& each : from) {
    (matches(each) ? taken : kept).push_back(std::move(each));
  }
  from.swap(kept);
  return taken;
}

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_TAKE_MATCHING_H_
