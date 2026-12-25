// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/common/playhead.h"

#include "base/time/time.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

constexpr base::TimeTicks kSaid = base::TimeTicks() + base::Hours(1);

TEST(PlayheadTest, AVideoPlaysOnWhileNothingReadsIt) {
  const Playhead playhead{.duration = 1000,
                          .position = 102,
                          .rate = 1.5,
                          .playing = true,
                          .at = kSaid};

  EXPECT_DOUBLE_EQ(PlayheadAt(playhead, kSaid), 102);
  EXPECT_DOUBLE_EQ(PlayheadAt(playhead, kSaid + base::Minutes(5)), 552);
}

TEST(PlayheadTest, APausedVideoStays) {
  const Playhead playhead{
      .duration = 1000, .position = 102, .rate = 1, .at = kSaid};

  EXPECT_DOUBLE_EQ(PlayheadAt(playhead, kSaid + base::Minutes(5)), 102);
}

TEST(PlayheadTest, AVideoStopsAtItsEnds) {
  Playhead playhead{.duration = 270,
                    .position = 102,
                    .rate = 1,
                    .playing = true,
                    .at = kSaid};

  EXPECT_DOUBLE_EQ(PlayheadAt(playhead, kSaid + base::Hours(1)), 270);
  playhead.rate = -1;
  EXPECT_DOUBLE_EQ(PlayheadAt(playhead, kSaid + base::Hours(1)), 0);
}

// A live stream's length is unknown.
TEST(PlayheadTest, AVideoOfUnknownLengthPlaysOn) {
  const Playhead playhead{.rate = 1, .playing = true, .at = kSaid};

  EXPECT_DOUBLE_EQ(PlayheadAt(playhead, kSaid + base::Seconds(9)), 9);
}

}  // namespace
}  // namespace domicile
