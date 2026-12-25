// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/common/page_screens.h"

#include <vector>

#include "components/domicile/browser/desk_geometry.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "ui/gfx/geometry/rect.h"

namespace domicile {
namespace {

constexpr DeskPlace kLeft{
    .id = 1, .desk = gfx::Rect(0, 0, 800, 600), .scale = 1.0f};
constexpr DeskPlace kRight{
    .id = 2, .desk = gfx::Rect(800, 0, 1000, 600), .scale = 2.0f};

// The screens of a page at `frame` on a desk of `places`.
display::ScreenInfos ScreensAt(const gfx::Rect& frame,
                               const std::vector<DeskPlace>& places) {
  return PageScreens(FrameScreenInfos(
      DeskScreenInfos(*DeskGeometryOf(places), places, {}), frame));
}

TEST(PageScreensTest, OneMonitorIsOneScreen) {
  const display::ScreenInfos screens =
      ScreensAt(gfx::Rect(10, 10, 300, 300), {kLeft});

  ASSERT_EQ(screens.screen_infos.size(), 1u);
  EXPECT_EQ(screens.current().rect, kLeft.desk);
}

TEST(PageScreensTest, TheOtherMonitorIsTheOtherScreen) {
  const display::ScreenInfos screens =
      ScreensAt(gfx::Rect(900, 10, 300, 300), {kLeft, kRight});

  ASSERT_EQ(screens.screen_infos.size(), 2u);
  EXPECT_EQ(screens.current().rect, kRight.desk);
  EXPECT_EQ(screens.screen_infos[1].rect, kLeft.desk);
}

}  // namespace
}  // namespace domicile
