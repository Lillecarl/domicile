// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/common/window_frame.h"

#include "components/viz/common/frame_sinks/begin_frame_args.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

// Throttled, a hidden window a cast shows would get its frames' timing back
// once a second, and its sink would stop sending at a frame a second.
TEST(WindowFrameTest, AnUndrawnWindowsFramesMayNotBeThrottled) {
  EXPECT_FALSE(WindowFrameMetadata(1.f, 1).may_throttle_if_undrawn_frames);
}

TEST(WindowFrameTest, AFrameFollowsACommitWithItsScaleAndToken) {
  const viz::CompositorFrameMetadata metadata = WindowFrameMetadata(2.f, 7);
  EXPECT_EQ(metadata.begin_frame_ack.frame_id.source_id,
            viz::BeginFrameArgs::kManualSourceId);
  EXPECT_TRUE(metadata.begin_frame_ack.has_damage);
  EXPECT_EQ(metadata.device_scale_factor, 2.f);
  EXPECT_EQ(metadata.frame_token, 7u);
}

}  // namespace
}  // namespace domicile
