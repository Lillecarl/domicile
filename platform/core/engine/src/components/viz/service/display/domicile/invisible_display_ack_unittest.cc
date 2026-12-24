// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

// A frame that no display is going to draw is acked at once. Its page draws
// nothing more until then, and its main thread can wait on that.

#include <memory>

#include "base/test/task_environment.h"
#include "components/viz/common/surfaces/frame_sink_id.h"
#include "components/viz/common/surfaces/parent_local_surface_id_allocator.h"
#include "components/viz/service/display/display_damage_tracker.h"
#include "components/viz/service/display/display_resource_provider_software.h"
#include "components/viz/service/display/surface_aggregator.h"
#include "components/viz/service/frame_sinks/compositor_frame_sink_support.h"
#include "components/viz/service/frame_sinks/frame_sink_manager_impl.h"
#include "components/viz/test/compositor_frame_helpers.h"
#include "components/viz/test/mock_compositor_frame_sink_client.h"
#include "gpu/command_buffer/service/scheduler.h"
#include "gpu/command_buffer/service/shared_image/shared_image_manager.h"
#include "gpu/command_buffer/service/sync_point_manager.h"
#include "testing/gmock/include/gmock/gmock.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace viz::domicile {
namespace {

constexpr FrameSinkId kPage(3, 3);

class InvisibleDisplayAckTest : public testing::Test {
 public:
  InvisibleDisplayAckTest()
      : gpu_scheduler_(gpu::Scheduler::Create(&sync_point_manager_)),
        manager_(FrameSinkManagerImpl::InitParams()),
        resource_provider_(&shared_image_manager_, gpu_scheduler_.get()),
        aggregator_(manager_.surface_manager(), &resource_provider_, false),
        page_(std::make_unique<CompositorFrameSinkSupport>(&client_,
                                                           &manager_,
                                                           kPage,
                                                           /*is_root=*/true)),
        display_(manager_.surface_manager(), &aggregator_) {
    manager_.RegisterFrameSinkId(kPage, false);
    ids_.GenerateId();
    display_.SetNewRootSurface(SurfaceId(kPage, ids_.GetCurrentLocalSurfaceId()));
  }

 protected:
  void Draw() {
    page_->SubmitCompositorFrame(ids_.GetCurrentLocalSurfaceId(),
                                 MakeDefaultCompositorFrame());
  }

  void ExpectAcks(int count) {
    EXPECT_CALL(client_, DidReceiveCompositorFrameAck(testing::_))
        .Times(count);
  }

  void EndExpectation() { testing::Mock::VerifyAndClearExpectations(&client_); }

  // The sinks and the scheduler take their thread's task runner.
  base::test::TaskEnvironment task_environment_;
  gpu::SharedImageManager shared_image_manager_;
  gpu::SyncPointManager sync_point_manager_;
  std::unique_ptr<gpu::Scheduler> gpu_scheduler_;
  testing::NiceMock<MockCompositorFrameSinkClient> client_;
  FrameSinkManagerImpl manager_;
  DisplayResourceProviderSoftware resource_provider_;
  SurfaceAggregator aggregator_;
  ParentLocalSurfaceIdAllocator ids_;
  std::unique_ptr<CompositorFrameSinkSupport> page_;
  DisplayDamageTracker display_;
};

TEST_F(InvisibleDisplayAckTest, AVisibleDisplayAcksAFrameAsItDraws) {
  ExpectAcks(0);
  Draw();
  EndExpectation();

  ExpectAcks(1);
  display_.RunDrawCallbacks();
}

TEST_F(InvisibleDisplayAckTest, AnInvisibleDisplayHoldsNoAckBack) {
  display_.SetDisplayVisible(false);

  ExpectAcks(1);
  Draw();
}

TEST_F(InvisibleDisplayAckTest, ADisplayGoingInvisibleSendsTheAcksItHeld) {
  ExpectAcks(0);
  Draw();
  EndExpectation();

  ExpectAcks(1);
  display_.SetDisplayVisible(false);
}

TEST_F(InvisibleDisplayAckTest, ADisplayShownAgainHoldsAcksForItsDraw) {
  display_.SetDisplayVisible(false);
  display_.SetDisplayVisible(true);

  ExpectAcks(0);
  Draw();
  EndExpectation();

  ExpectAcks(1);
  display_.RunDrawCallbacks();
}

}  // namespace
}  // namespace viz::domicile
