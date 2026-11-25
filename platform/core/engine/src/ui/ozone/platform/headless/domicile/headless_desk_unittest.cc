// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "ui/ozone/platform/headless/domicile/headless_desk.h"

#include <stdint.h>

#include <limits>
#include <vector>

#include "testing/gtest/include/gtest/gtest.h"
#include "ui/display/display.h"
#include "ui/gfx/display_color_spaces.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size.h"
#include "ui/ozone/public/ozone_platform.h"

namespace ui {
namespace {

// Virtual display ids have the top bit set, as the compositor picks them.
constexpr int64_t kPane1 = std::numeric_limits<int64_t>::min() | 1;
constexpr int64_t kPane2 = std::numeric_limits<int64_t>::min() | 2;

display::Display Placeholder() {
  return display::Display(7, gfx::Rect(0, 0, 1024, 768));
}

DomicileVirtualDisplay Pane(int64_t id, const gfx::Size& mode) {
  return {.id = id, .mode = mode, .refresh_mhz = 60000, .name = "Pane"};
}

TEST(HeadlessDeskTest, WithNoVirtualDisplaysTheDeskIsThePlaceholder) {
  const HeadlessDesk desk = HeadlessDeskOf(Placeholder(), {}, {});

  ASSERT_EQ(desk.displays.size(), 1u);
  EXPECT_EQ(desk.displays[0].id(), 7);
  EXPECT_EQ(desk.displays[0].bounds(), gfx::Rect(0, 0, 1024, 768));
  EXPECT_EQ(desk.connectors.at(7), kHeadlessPlaceholderConnector);
}

TEST(HeadlessDeskTest, AVirtualDisplayReplacesThePlaceholder) {
  const HeadlessDesk desk = HeadlessDeskOf(
      Placeholder(), {Pane(kPane1, gfx::Size(800, 600))}, {});

  ASSERT_EQ(desk.displays.size(), 1u);
  const display::Display& pane = desk.displays[0];
  EXPECT_EQ(pane.id(), kPane1);
  EXPECT_EQ(pane.bounds(), gfx::Rect(0, 0, 800, 600));
  EXPECT_EQ(pane.device_scale_factor(), 1.f);
  EXPECT_EQ(pane.display_frequency(), 60.f);
  EXPECT_EQ(pane.label(), "Pane");
  EXPECT_EQ(desk.connectors.size(), 1u);
  EXPECT_EQ(desk.connectors.at(kPane1), "virtual-1");
}

TEST(HeadlessDeskTest, DisplaysTheLayoutDoesNotNameGoLeftToRight) {
  const HeadlessDesk desk = HeadlessDeskOf(
      Placeholder(),
      {Pane(kPane1, gfx::Size(800, 600)), Pane(kPane2, gfx::Size(640, 480))},
      {});

  ASSERT_EQ(desk.displays.size(), 2u);
  EXPECT_EQ(desk.displays[0].bounds(), gfx::Rect(0, 0, 800, 600));
  EXPECT_EQ(desk.displays[1].bounds(), gfx::Rect(800, 0, 640, 480));
  EXPECT_EQ(desk.connectors.at(kPane2), "virtual-2");
}

TEST(HeadlessDeskTest, TheLayoutPlacesTheDisplaysItNames) {
  const HeadlessDesk desk = HeadlessDeskOf(
      Placeholder(),
      {Pane(kPane1, gfx::Size(800, 600)), Pane(kPane2, gfx::Size(640, 480))},
      {{.id = kPane2, .enabled = true, .origin = gfx::Point(0, 0)},
       {.id = kPane1, .enabled = true, .origin = gfx::Point(640, 0)}});

  ASSERT_EQ(desk.displays.size(), 2u);
  EXPECT_EQ(desk.displays[0].bounds(), gfx::Rect(640, 0, 800, 600));
  EXPECT_EQ(desk.displays[1].bounds(), gfx::Rect(0, 0, 640, 480));
}

TEST(HeadlessDeskTest, AnUnnamedDisplayGoesPastTheOnesTheLayoutPlaced) {
  const HeadlessDesk desk = HeadlessDeskOf(
      Placeholder(),
      {Pane(kPane1, gfx::Size(800, 600)), Pane(kPane2, gfx::Size(640, 480))},
      {{.id = kPane2, .enabled = true, .origin = gfx::Point(100, 0)}});

  ASSERT_EQ(desk.displays.size(), 2u);
  EXPECT_EQ(desk.displays[0].bounds(), gfx::Rect(740, 0, 800, 600))
      << "right of the 640-wide display the layout put at 100";
}

TEST(HeadlessDeskTest, ADisplayTakesTheScaleTheLayoutGivesIt) {
  const HeadlessDesk desk = HeadlessDeskOf(
      Placeholder(),
      {Pane(kPane1, gfx::Size(1920, 1080)), Pane(kPane2, gfx::Size(1500, 900))},
      {{.id = kPane1, .enabled = true, .origin = gfx::Point(0, 0)},
       {.id = kPane2,
        .enabled = true,
        .origin = gfx::Point(1920, 0),
        .scale = 1.5}});

  ASSERT_EQ(desk.displays.size(), 2u);
  EXPECT_EQ(desk.displays[0].device_scale_factor(), 1.f);
  const display::Display& scaled = desk.displays[1];
  EXPECT_FLOAT_EQ(scaled.device_scale_factor(), 1.5f);
  EXPECT_EQ(scaled.bounds(), gfx::Rect(1920, 0, 1500, 900))
      << "bounds stay in pixels, as DRM's do";
  EXPECT_EQ(scaled.GetSizeInPixel(), gfx::Size(1500, 900));
}

// Two displays a profile moved: in the pixel row side by side, on the desk
// the first lower and the second past a gap.
std::vector<display::Display> TwoInTheRow() {
  return {display::Display(kPane1, gfx::Rect(0, 0, 600, 400)),
          display::Display(kPane2, gfx::Rect(600, 0, 1280, 720))};
}

std::vector<DomicileDisplayLayout> TwoOnTheDesk() {
  return {{.id = kPane1,
           .enabled = true,
           .origin = gfx::Point(0, 0),
           .desk = gfx::Rect(0, 200, 600, 400)},
          {.id = kPane2,
           .enabled = true,
           .origin = gfx::Point(600, 0),
           .desk = gfx::Rect(700, 0, 1280, 720)}};
}

TEST(HeadlessDeskTest, APointerOnAnotherDisplayIsWhereTheDeskPutsIt) {
  const gfx::PointF in_host =
      DeskHostPointOf(TwoInTheRow(), TwoOnTheDesk(), gfx::Rect(0, 0, 600, 400),
                      gfx::PointF(600 + 100, 50));

  // At 800,50 on the desk: 800 right of the host's place, 150 above it.
  EXPECT_EQ(in_host, gfx::PointF(800, -150));
}

TEST(HeadlessDeskTest, APointerOnTheHostIsOnTheHost) {
  const gfx::PointF in_host =
      DeskHostPointOf(TwoInTheRow(), TwoOnTheDesk(),
                      gfx::Rect(600, 0, 1280, 720), gfx::PointF(700, 60));

  EXPECT_EQ(in_host, gfx::PointF(100, 60));
}

TEST(HeadlessDeskTest, WithNoLayoutThePointerKeepsToThePixelRow) {
  const gfx::PointF in_host =
      DeskHostPointOf(TwoInTheRow(), {}, gfx::Rect(0, 0, 600, 400),
                      gfx::PointF(700, 50));

  EXPECT_EQ(in_host, gfx::PointF(700, 50));
}

// Before the first desk, no display holds the shell's window.
TEST(HeadlessDeskTest, AWindowOnNoDisplayKeepsThePointerToThePixelRow) {
  const gfx::PointF in_host =
      DeskHostPointOf({}, TwoOnTheDesk(), gfx::Rect(600, 0, 1280, 720),
                      gfx::PointF(700, 50));

  EXPECT_EQ(in_host, gfx::PointF(100, 50));
}

}  // namespace
}  // namespace ui
