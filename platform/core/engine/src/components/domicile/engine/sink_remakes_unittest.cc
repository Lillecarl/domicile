// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/engine/sink_remakes.h"

#include "base/time/time.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

constexpr base::TimeTicks kStart = base::TimeTicks() + base::Seconds(100);

TEST(SinkRemakesTest, TheFirstIsMadeAtOnce) {
  SinkRemakes remakes;
  EXPECT_EQ(remakes.Closed(kStart), base::TimeDelta());
}

TEST(SinkRemakesTest, EachThatDoesNotLastWaitsLongerUpToTheLongest) {
  SinkRemakes remakes;
  base::TimeTicks now = kStart;
  now += remakes.Closed(now);
  base::TimeDelta wait = remakes.Closed(now);
  EXPECT_EQ(wait, SinkRemakes::kShortest);
  while (wait < SinkRemakes::kLongest) {
    now += wait;
    const base::TimeDelta next = remakes.Closed(now);
    EXPECT_GT(next, wait);
    wait = next;
  }
  now += wait;
  EXPECT_EQ(remakes.Closed(now), SinkRemakes::kLongest);
}

TEST(SinkRemakesTest, OneThatLastedIsMadeAgainAtOnce) {
  SinkRemakes remakes;
  remakes.Closed(kStart);
  EXPECT_FALSE(remakes.Closed(kStart).is_zero());
  EXPECT_EQ(remakes.Closed(kStart + SinkRemakes::kLasted), base::TimeDelta());
}

}  // namespace
}  // namespace domicile
