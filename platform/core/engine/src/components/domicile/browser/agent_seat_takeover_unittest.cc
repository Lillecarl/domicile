// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/agent_seat_takeover.h"

#include <optional>

#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

TEST(AgentSeatTakeoverTest, MovingOverAWindowTakesNothing) {
  EXPECT_FALSE(TakenBy(PersonInput::kPointerMoved, /*pointing=*/true,
                       /*typing=*/true,
                       /*held=*/true));
}

TEST(AgentSeatTakeoverTest, APressTakesTheWindowAndTheKeyboardTypingThere) {
  std::optional<Takeover> typing =
      TakenBy(PersonInput::kPressed, /*pointing=*/false, /*typing=*/true,
              /*held=*/true);
  ASSERT_TRUE(typing);
  EXPECT_TRUE(typing->keyboard);

  std::optional<Takeover> pointing =
      TakenBy(PersonInput::kPressed, /*pointing=*/true, /*typing=*/false,
              /*held=*/true);
  ASSERT_TRUE(pointing);
  EXPECT_FALSE(pointing->keyboard);
}

TEST(AgentSeatTakeoverTest, APressInAWindowNoSeatHoldsTakesNothing) {
  EXPECT_FALSE(TakenBy(PersonInput::kPressed, /*pointing=*/false,
                       /*typing=*/false, /*held=*/false));
}

TEST(AgentSeatTakeoverTest, APressOrKeyTakesAWindowASeatOnlyUsed) {
  std::optional<Takeover> pressed =
      TakenBy(PersonInput::kPressed, /*pointing=*/false, /*typing=*/false,
              /*held=*/true);
  ASSERT_TRUE(pressed);
  EXPECT_FALSE(pressed->keyboard);

  std::optional<Takeover> keyed =
      TakenBy(PersonInput::kKeyDelivered, /*pointing=*/false, /*typing=*/false,
              /*held=*/true);
  ASSERT_TRUE(keyed);
  EXPECT_TRUE(keyed->keyboard);

  EXPECT_FALSE(TakenBy(PersonInput::kPointerMoved, /*pointing=*/false,
                       /*typing=*/false, /*held=*/true));
}

TEST(AgentSeatTakeoverTest, AKeyThePageGetsTakesTheWindowASeatTypesIn) {
  std::optional<Takeover> typing =
      TakenBy(PersonInput::kKeyDelivered, /*pointing=*/false, /*typing=*/true,
              /*held=*/true);
  ASSERT_TRUE(typing);
  EXPECT_TRUE(typing->keyboard);

  EXPECT_FALSE(TakenBy(PersonInput::kKeyDelivered, /*pointing=*/true,
                       /*typing=*/false, /*held=*/true));
}

}  // namespace
}  // namespace domicile
