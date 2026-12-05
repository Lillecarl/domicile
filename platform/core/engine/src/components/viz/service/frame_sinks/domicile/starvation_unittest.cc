// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/viz/service/frame_sinks/domicile/starvation.h"

#include "base/time/time.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace viz::domicile {
namespace {

const base::TimeTicks kStart = base::TimeTicks() + base::Seconds(100);

TEST(StarvationTest, AStarvedSinkUnderADisplayIsStarvedAfterThreeSeconds) {
  EXPECT_EQ(StarvedAt(/*wanted_since=*/kStart, /*source_since=*/kStart,
                      /*last_sent=*/base::TimeTicks()),
            kStart + base::Seconds(3));
}

TEST(StarvationTest, ASinkCountsFromWhenItGotASource) {
  EXPECT_EQ(StarvedAt(/*wanted_since=*/kStart,
                      /*source_since=*/kStart + base::Seconds(5),
                      /*last_sent=*/base::TimeTicks()),
            kStart + base::Seconds(8));
}

TEST(StarvationTest, ASinkCountsFromItsLastBeginFrame) {
  EXPECT_EQ(StarvedAt(/*wanted_since=*/kStart, /*source_since=*/kStart,
                      /*last_sent=*/kStart + base::Seconds(10)),
            kStart + base::Seconds(13));
}

// A sink is under no display until it is embedded, so three seconds there
// are not a stall.
TEST(StarvationTest, ASinkUnderNoDisplayIsStarvedOnlyAfterThirtySeconds) {
  EXPECT_EQ(StarvedAt(/*wanted_since=*/kStart,
                      /*source_since=*/base::TimeTicks(),
                      /*last_sent=*/base::TimeTicks()),
            kStart + base::Seconds(30));
}

}  // namespace
}  // namespace viz::domicile
