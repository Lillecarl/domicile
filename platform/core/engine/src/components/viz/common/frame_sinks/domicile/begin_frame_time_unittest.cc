// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include <memory>
#include <vector>

#include "base/logging.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/scoped_refptr.h"
#include "base/test/mock_log.h"
#include "base/test/test_mock_time_task_runner.h"
#include "base/time/tick_clock.h"
#include "base/time/time.h"
#include "components/viz/common/frame_sinks/begin_frame_args.h"
#include "components/viz/common/frame_sinks/begin_frame_source.h"
#include "components/viz/common/frame_sinks/delay_based_time_source.h"
#include "testing/gmock/include/gmock/gmock.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace viz {
namespace {

constexpr base::TimeDelta kInterval = base::Microseconds(16667);

// Less than upstream's 0.5 ms judder allowance, as DRM vblank timestamps move
// a timebase.
constexpr base::TimeDelta kShift = base::Microseconds(200);

class MockTimeSource : public DelayBasedTimeSource {
 public:
  MockTimeSource(const base::TickClock* clock,
                 base::SingleThreadTaskRunner* task_runner)
      : DelayBasedTimeSource(task_runner), clock_(clock) {}

 protected:
  base::TimeTicks Now() const override { return clock_->NowTicks(); }

 private:
  raw_ptr<const base::TickClock> clock_;
};

struct Received {
  BeginFrameArgs args;
  base::TimeTicks at;
};

class RecordingObserver : public BeginFrameObserverBase {
 public:
  explicit RecordingObserver(const base::TickClock* clock) : clock_(clock) {}

  void OnBeginFrameSourcePausedChanged(bool paused) override {}

  const std::vector<Received>& received() const { return received_; }

 protected:
  bool OnBeginFrameDerivedImpl(const BeginFrameArgs& args) override {
    received_.push_back({args, clock_->NowTicks()});
    return true;
  }

 private:
  raw_ptr<const base::TickClock> clock_;
  std::vector<Received> received_;
};

// What viz's Display measures: a swap at the begin frame comes after the
// vsync the begin frame names. A frame time ahead of its delivery is
// `Frame latency is negative`.
class BeginFrameTimeTest : public testing::Test {
 protected:
  void SetUp() override {
    // A start on a vsync of the timebase below.
    task_runner_->AdvanceMockTickClock(base::Seconds(1));
    start_ = task_runner_->NowTicks();
    auto time_source = std::make_unique<MockTimeSource>(
        task_runner_->GetMockTickClock(), task_runner_.get());
    time_source_ = time_source.get();
    source_ = std::make_unique<DelayBasedBeginFrameSource>(
        std::move(time_source), BeginFrameSource::kNotRestartableId);
    source_->OnUpdateVSyncParameters(start_, kInterval);
  }

  void TearDown() override {
    source_->RemoveObserver(&observer_);
    for (const Received& frame : observer_.received()) {
      EXPECT_LE(frame.args.frame_time, frame.at) << frame.args.ToString();
    }
  }

  void Start() { source_->AddObserver(&observer_); }

  void AdvanceTo(base::TimeTicks at) {
    task_runner_->FastForwardBy(at - task_runner_->NowTicks());
  }

  // The normal begin frames, in order, without the missed one AddObserver
  // may send.
  std::vector<Received> Ticks() const {
    std::vector<Received> ticks;
    for (const Received& frame : observer_.received()) {
      if (frame.args.type == BeginFrameArgs::NORMAL) {
        ticks.push_back(frame);
      }
    }
    return ticks;
  }

  scoped_refptr<base::TestMockTimeTaskRunner> task_runner_ =
      base::MakeRefCounted<base::TestMockTimeTaskRunner>();
  base::TimeTicks start_;
  RecordingObserver observer_{task_runner_->GetMockTickClock()};
  std::unique_ptr<DelayBasedBeginFrameSource> source_;
  // Owned by `source_`, and declared after it to be cleared first.
  raw_ptr<MockTimeSource> time_source_;
};

TEST_F(BeginFrameTimeTest, TicksOnTheTimebase) {
  Start();
  AdvanceTo(start_ + 2 * kInterval);

  const std::vector<Received> ticks = Ticks();
  ASSERT_EQ(ticks.size(), 2u);
  EXPECT_EQ(ticks[0].args.frame_time, start_ + kInterval);
  EXPECT_EQ(ticks[1].args.frame_time, start_ + 2 * kInterval);
}

// A page flip's vblank timestamp moves the timebase later while the timer is
// set on the old one. The tick waits for the vsync rather than naming it
// early, and still ticks once for it.
TEST_F(BeginFrameTimeTest, WaitsForAVsyncTheTimebaseMovedJustAhead) {
  Start();
  AdvanceTo(start_ + kInterval);
  source_->OnUpdateVSyncParameters(start_ + kShift, kInterval);

  AdvanceTo(start_ + 2 * kInterval);
  EXPECT_EQ(Ticks().size(), 1u);

  AdvanceTo(start_ + 3 * kInterval + kShift);
  const std::vector<Received> ticks = Ticks();
  ASSERT_EQ(ticks.size(), 3u);
  EXPECT_EQ(ticks[1].args.frame_time, start_ + 2 * kInterval + kShift);
  EXPECT_EQ(ticks[1].at, start_ + 2 * kInterval + kShift);
  EXPECT_EQ(ticks[2].args.frame_time, start_ + 3 * kInterval + kShift);
}

// A timebase moved earlier puts the vsync behind the timer, which ticks when
// it fires, for the vsync it was set for.
TEST_F(BeginFrameTimeTest, TicksAtOnceForAVsyncTheTimebaseMovedBehind) {
  Start();
  AdvanceTo(start_ + kInterval);
  source_->OnUpdateVSyncParameters(start_ - kShift, kInterval);

  AdvanceTo(start_ + 2 * kInterval);
  const std::vector<Received> ticks = Ticks();
  ASSERT_EQ(ticks.size(), 2u);
  EXPECT_EQ(ticks[1].args.frame_time, start_ + 2 * kInterval);
  EXPECT_EQ(time_source_->NextTickTime(), start_ + 3 * kInterval - kShift);
}

// A timer that fires late, just before the vsync after the one it was set
// for, waits for that vsync.
TEST_F(BeginFrameTimeTest, ALateTimerWaitsForTheVsyncJustAhead) {
  Start();
  task_runner_->AdvanceMockTickClock(2 * kInterval - kShift);
  task_runner_->RunUntilIdle();
  EXPECT_TRUE(Ticks().empty());

  AdvanceTo(start_ + 2 * kInterval);
  const std::vector<Received> ticks = Ticks();
  ASSERT_EQ(ticks.size(), 1u);
  EXPECT_EQ(ticks[0].args.frame_time, start_ + 2 * kInterval);
}

// A source started just before a vsync ticks at it, and the missed begin
// frame it may send names the vsync before.
TEST_F(BeginFrameTimeTest, AStartJustBeforeAVsyncTicksAtIt) {
  AdvanceTo(start_ + kInterval - kShift);
  Start();

  AdvanceTo(start_ + kInterval);
  const std::vector<Received> ticks = Ticks();
  ASSERT_EQ(ticks.size(), 1u);
  EXPECT_EQ(ticks[0].args.frame_time, start_ + kInterval);
}

// A tick held back by a busy thread says so: no frame sink on the source got
// a begin frame meanwhile.
TEST_F(BeginFrameTimeTest, ATickASecondLateIsLogged) {
  base::test::MockLog log;
  EXPECT_CALL(log, Log(logging::LOGGING_WARNING, testing::_, testing::_,
                       testing::_, testing::HasSubstr("s late: its thread")))
      .Times(1);
  log.StartCapturingLogs();
  Start();

  task_runner_->AdvanceMockTickClock(base::Seconds(3));
  task_runner_->RunUntilIdle();
}

TEST_F(BeginFrameTimeTest, TicksOnTimeAreNotLogged) {
  base::test::MockLog log;
  EXPECT_CALL(log, Log(testing::_, testing::_, testing::_, testing::_,
                       testing::HasSubstr("late")))
      .Times(0);
  log.StartCapturingLogs();
  Start();

  AdvanceTo(start_ + 60 * kInterval);
}

}  // namespace
}  // namespace viz
