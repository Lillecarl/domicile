// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "ui/events/ozone/evdev/domicile/in_time_order.h"

#include <cstddef>
#include <cstdint>
#include <optional>
#include <vector>

#include "testing/gmock/include/gmock/gmock.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace ui {
namespace {

using ::testing::ElementsAre;
using ::testing::IsEmpty;

using Times = std::vector<std::optional<uint64_t>>;

TEST(InTimeOrderTest, AKeyPressedBeforeAButtonComesFirst) {
  // A mouse read first: its button (30) came after the keyboard's Meta (20).
  const Times times = {10, 30, 20};
  EXPECT_THAT(InTimeOrder(times), ElementsAre(0, 2, 1));
}

TEST(InTimeOrderTest, TwoDevicesInterleave) {
  // Mouse 10, 30, 50, then keyboard 20, 40.
  const Times times = {10, 30, 50, 20, 40};
  EXPECT_THAT(InTimeOrder(times), ElementsAre(0, 3, 1, 4, 2));
}

TEST(InTimeOrderTest, EqualTimesKeepTheirOrder) {
  const Times times = {20, 10, 20, 10};
  EXPECT_THAT(InTimeOrder(times), ElementsAre(1, 3, 0, 2));
}

TEST(InTimeOrderTest, NothingMovesAcrossAnEventWithNoTime) {
  // A device added between a mouse's event and the new device's earlier one.
  const Times times = {30, std::nullopt, 20, 10};
  EXPECT_THAT(InTimeOrder(times), ElementsAre(0, 1, 3, 2));
}

TEST(InTimeOrderTest, NoEventsIsNoOrder) {
  EXPECT_THAT(InTimeOrder(Times{}), IsEmpty());
}

}  // namespace
}  // namespace ui
