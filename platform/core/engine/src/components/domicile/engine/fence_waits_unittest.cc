// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/engine/fence_waits.h"

#include <unistd.h>

#include <cstdint>
#include <utility>
#include <vector>

#include "base/check.h"
#include "base/check_op.h"
#include "base/files/file_util.h"
#include "base/files/scoped_file.h"
#include "base/functional/bind.h"
#include "base/posix/eintr_wrapper.h"
#include "base/run_loop.h"
#include "base/test/bind.h"
#include "base/test/task_environment.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

// A pipe stands in for a sync_file: its read end is ready once a byte is
// written, as a sync_file is once its fence signals.
struct Fence {
  base::ScopedFD waited;
  base::ScopedFD signal;
};

Fence AFence() {
  Fence fence;
  CHECK(base::CreatePipe(&fence.waited, &fence.signal));
  return fence;
}

void Signal(const Fence& fence) {
  CHECK_EQ(HANDLE_EINTR(write(fence.signal.get(), "x", 1)), 1);
}

class FenceWaitsTest : public testing::Test {
 protected:
  // The engine's thread runs an IO message pump.
  base::test::SingleThreadTaskEnvironment task_environment_{
      base::test::TaskEnvironment::MainThreadType::IO};
};

// A frame drawn from a copy still under way would show it half done.
TEST_F(FenceWaitsTest, NothingIsReportedBeforeTheFenceSignals) {
  std::vector<uint64_t> signaled;
  FenceWaits waits(base::BindLambdaForTesting(
      [&](uint64_t ticket) { signaled.push_back(ticket); }));
  Fence fence = AFence();

  waits.Wait(7, std::move(fence.waited));
  base::RunLoop().RunUntilIdle();

  EXPECT_TRUE(signaled.empty());
}

TEST_F(FenceWaitsTest, ATicketIsReportedOnceItsFenceSignals) {
  std::vector<uint64_t> signaled;
  base::RunLoop loop;
  FenceWaits waits(base::BindLambdaForTesting([&](uint64_t ticket) {
    signaled.push_back(ticket);
    loop.Quit();
  }));
  Fence fence = AFence();
  waits.Wait(7, std::move(fence.waited));

  Signal(fence);
  loop.Run();
  base::RunLoop().RunUntilIdle();

  EXPECT_EQ(signaled, std::vector<uint64_t>{7});
}

// SurfaceSubmits puts the frames back in order.
TEST_F(FenceWaitsTest, EachTicketIsReportedWhenItsOwnFenceSignals) {
  std::vector<uint64_t> signaled;
  base::RunLoop loop;
  FenceWaits waits(base::BindLambdaForTesting([&](uint64_t ticket) {
    signaled.push_back(ticket);
    loop.Quit();
  }));
  Fence first = AFence();
  Fence second = AFence();
  waits.Wait(1, std::move(first.waited));
  waits.Wait(2, std::move(second.waited));

  Signal(second);
  loop.Run();
  base::RunLoop().RunUntilIdle();

  EXPECT_EQ(signaled, std::vector<uint64_t>{2});
}

// A window that goes takes its waits with it.
TEST_F(FenceWaitsTest, NothingIsReportedAfterTheWaitsGo) {
  std::vector<uint64_t> signaled;
  auto waits = std::make_unique<FenceWaits>(base::BindLambdaForTesting(
      [&](uint64_t ticket) { signaled.push_back(ticket); }));
  Fence fence = AFence();
  // Kept open, so the pipe outlives the watch's end and Signal can write.
  base::ScopedFD kept(HANDLE_EINTR(dup(fence.waited.get())));
  CHECK(kept.is_valid());
  waits->Wait(7, std::move(fence.waited));

  waits.reset();
  Signal(fence);
  base::RunLoop().RunUntilIdle();

  EXPECT_TRUE(signaled.empty());
}

}  // namespace
}  // namespace domicile
