// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/favicon_candidates.h"

#include <algorithm>
#include <cstddef>
#include <functional>
#include <utility>

#include "base/strings/string_util.h"
#include "third_party/blink/public/mojom/favicon/favicon_url.mojom.h"
#include "ui/gfx/geometry/size.h"

namespace domicile {

namespace {

// The most icons listed: a page may link any number, and dropping the repeats
// takes the square of it, on the UI thread.
constexpr size_t kMostIcons = 32;

// How good `icon` is: whether it is an SVG, then its longest side. An icon
// whose link gives no size counts as 180 px for a touch icon, 16 px otherwise.
std::pair<bool, int> RankOf(const blink::mojom::FaviconURL& icon) {
  int size = 0;
  for (const gfx::Size& stated : icon.icon_sizes) {
    size = std::max({size, stated.width(), stated.height()});
  }
  if (size == 0) {
    size = icon.icon_type == blink::mojom::FaviconIconType::kFavicon ? 16 : 180;
  }
  return {base::EndsWith(icon.icon_url.path(), ".svg",
                         base::CompareCase::INSENSITIVE_ASCII),
          size};
}

}  // namespace

std::vector<GURL> FaviconsBestFirst(
    const std::vector<blink::mojom::FaviconURLPtr>& linked) {
  std::vector<std::pair<std::pair<bool, int>, GURL>> ranked;
  for (const blink::mojom::FaviconURLPtr& icon : linked) {
    if (icon->icon_type != blink::mojom::FaviconIconType::kInvalid &&
        icon->icon_url.is_valid()) {
      ranked.emplace_back(RankOf(*icon), icon->icon_url);
    }
  }
  std::ranges::stable_sort(ranked, std::greater<>(),
                           [](const auto& icon) { return icon.first; });
  if (ranked.size() > kMostIcons) {
    ranked.resize(kMostIcons);
  }
  std::vector<GURL> best_first;
  for (const auto& [rank, url] : ranked) {
    if (!std::ranges::contains(best_first, url)) {
      best_first.push_back(url);
    }
  }
  return best_first;
}

}  // namespace domicile
