// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "ui/events/ozone/evdev/domicile/scroll_factor.h"

#include "testing/gtest/include/gtest/gtest.h"

namespace ui {
namespace {

TEST(ScrollFactorTest, APageScrollsAsFarAsChromeOnWayland) {
  EXPECT_DOUBLE_EQ(PageScrollFactor(1), 2.5);
}

TEST(ScrollFactorTest, TheUsersFactorMultipliesAPagesDistance) {
  EXPECT_DOUBLE_EQ(PageScrollFactor(2), 5);
}

}  // namespace
}  // namespace ui
