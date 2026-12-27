// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/favicon_candidates.h"

#include <string>
#include <utility>
#include <vector>

#include "base/strings/string_number_conversions.h"
#include "testing/gmock/include/gmock/gmock.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "third_party/blink/public/mojom/favicon/favicon_url.mojom.h"
#include "ui/gfx/geometry/size.h"
#include "url/gurl.h"

namespace domicile {
namespace {

using blink::mojom::FaviconIconType;
using testing::ElementsAre;
using testing::IsEmpty;
using testing::SizeIs;

blink::mojom::FaviconURLPtr Icon(
    const char* url,
    std::vector<gfx::Size> sizes = {},
    FaviconIconType type = FaviconIconType::kFavicon) {
  auto icon = blink::mojom::FaviconURL::New();
  icon->icon_url = GURL(url);
  icon->icon_type = type;
  icon->icon_sizes = std::move(sizes);
  return icon;
}

TEST(FaviconCandidatesTest, SvgThenTheLargestThenTheFirstLinked) {
  std::vector<blink::mojom::FaviconURLPtr> linked;
  linked.push_back(Icon("https://site.example/favicon.ico"));
  linked.push_back(Icon("https://site.example/second.ico"));
  linked.push_back(Icon("https://site.example/64.png", {{16, 16}, {64, 64}}));
  linked.push_back(
      Icon("https://site.example/touch.png", {}, FaviconIconType::kTouchIcon));
  linked.push_back(Icon("https://site.example/icon.SVG"));

  EXPECT_THAT(FaviconsBestFirst(linked),
              ElementsAre(GURL("https://site.example/icon.SVG"),
                          GURL("https://site.example/touch.png"),
                          GURL("https://site.example/64.png"),
                          GURL("https://site.example/favicon.ico"),
                          GURL("https://site.example/second.ico")));
}

TEST(FaviconCandidatesTest, AnIconIsListedOnceAndOnlyIfItCanLoad) {
  std::vector<blink::mojom::FaviconURLPtr> linked;
  linked.push_back(Icon("https://site.example/a.png", {{16, 16}}));
  linked.push_back(Icon("https://site.example/a.png", {{32, 32}}));
  linked.push_back(Icon("https://"));
  linked.push_back(
      Icon("https://site.example/b.png", {}, FaviconIconType::kInvalid));

  EXPECT_THAT(FaviconsBestFirst(linked),
              ElementsAre(GURL("https://site.example/a.png")));
  EXPECT_THAT(FaviconsBestFirst({}), IsEmpty());
}

TEST(FaviconCandidatesTest, OnlyTheBest32OfAPagesIconsAreListed) {
  std::vector<blink::mojom::FaviconURLPtr> linked;
  for (int i = 1; i <= 40; ++i) {
    const std::string url =
        "https://site.example/" + base::NumberToString(i) + ".png";
    linked.push_back(Icon(url.c_str(), {{i, i}}));
  }

  const std::vector<GURL> best_first = FaviconsBestFirst(linked);

  ASSERT_THAT(best_first, SizeIs(32));
  EXPECT_EQ(best_first.front(), GURL("https://site.example/40.png"));
  EXPECT_EQ(best_first.back(), GURL("https://site.example/9.png"));
}

}  // namespace
}  // namespace domicile
