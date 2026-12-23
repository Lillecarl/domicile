// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/engine/surface_submits.h"

#include <cstdint>
#include <optional>
#include <vector>

#include "testing/gtest/include/gtest/gtest.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size_f.h"

namespace domicile {
namespace {

SurfaceSubmit SubmitOf(uint64_t buffer) {
  SurfaceSubmit submit;
  submit.buffer = buffer;
  return submit;
}

// A submit of `buffer` that changed `damage` since the one before.
SurfaceSubmit SubmitWithDamage(uint64_t buffer, const gfx::Rect& damage) {
  SurfaceSubmit submit = SubmitOf(buffer);
  submit.crop = gfx::Rect(0, 0, 800, 600);
  submit.damage = damage;
  submit.box = 1;
  return submit;
}

// The damage `newer` is sent with after it replaces `held`.
gfx::Rect DamageAfterReplacing(const SurfaceSubmit& held,
                               const SurfaceSubmit& newer) {
  SurfaceBacklog backlog;
  backlog.Offer(held, SurfaceBacklog::kMostInViz);
  return backlog.Offer(newer, 0).send->damage;
}

// A submit of `buffer` with one subsurface `y` logical pixels down.
SurfaceSubmit SubmitWithChildAt(uint64_t buffer, float y) {
  SurfaceSubmit submit = SubmitOf(buffer);
  submit.children = {{.surface = 2,
                      .position = gfx::PointF(0, y),
                      .size = gfx::SizeF(80, 40),
                      .above = true}};
  return submit;
}

// The buffers of `submits`, in order.
std::vector<uint64_t> BuffersOf(const std::vector<SurfaceSubmit>& submits) {
  std::vector<uint64_t> buffers;
  for (const SurfaceSubmit& submit : submits) {
    buffers.push_back(submit.buffer);
  }
  return buffers;
}

TEST(SurfaceSubmitsTest, ASubmitWithNothingWaitingGoesAtOnce) {
  SurfaceSubmits submits;
  EXPECT_EQ(BuffersOf(submits.Push(SubmitOf(1))), std::vector<uint64_t>{1});
}

// Viz takes frames in the order they are sent, and the compositor numbers
// them in the order it submits.
TEST(SurfaceSubmitsTest, ALaterSubmitWaitsForAnEarlierFence) {
  SurfaceSubmits submits;
  const uint64_t ticket = submits.Hold(SubmitOf(1));
  EXPECT_TRUE(submits.Push(SubmitOf(2)).empty());

  EXPECT_EQ(BuffersOf(submits.Fenced(ticket)), (std::vector<uint64_t>{1, 2}));
}

// A redraw waits for a frame still on its way, which shows what it would.
TEST(SurfaceSubmitsTest, SubmitsAreQueuedOnlyWhileAFenceIsAwaited) {
  SurfaceSubmits submits;
  submits.Push(SubmitOf(1));
  EXPECT_TRUE(submits.empty());
  const uint64_t ticket = submits.Hold(SubmitOf(2));
  EXPECT_FALSE(submits.empty());
  submits.Fenced(ticket);
  EXPECT_TRUE(submits.empty());
}

TEST(SurfaceSubmitsTest, FencesThatSignalOutOfOrderGoInOrder) {
  SurfaceSubmits submits;
  const uint64_t first = submits.Hold(SubmitOf(1));
  const uint64_t second = submits.Hold(SubmitOf(2));

  EXPECT_TRUE(submits.Fenced(second).empty());

  EXPECT_EQ(BuffersOf(submits.Fenced(first)), (std::vector<uint64_t>{1, 2}));
}

// A window's frame draws the subsurfaces committed with it, however long its
// fence takes: the next commit's are for the next frame.
TEST(SurfaceSubmitsTest, ASubmitHeldForItsFenceKeepsItsSubsurfaces) {
  SurfaceSubmits submits;
  const uint64_t ticket = submits.Hold(SubmitWithChildAt(1, 8));
  submits.Push(SubmitWithChildAt(2, 16));

  const std::vector<SurfaceSubmit> ready = submits.Fenced(ticket);

  ASSERT_EQ(ready.size(), 2u);
  EXPECT_EQ(ready[0].children, SubmitWithChildAt(1, 8).children);
  EXPECT_EQ(ready[1].children, SubmitWithChildAt(2, 16).children);
}

TEST(SurfaceBacklogTest, ASubmitGoesAtOnceWhileVizHasRoom) {
  SurfaceBacklog backlog;
  const SurfaceBacklog::Offered offered =
      backlog.Offer(SubmitOf(1), SurfaceBacklog::kMostInViz - 1);
  ASSERT_TRUE(offered.send.has_value());
  EXPECT_EQ(offered.send->buffer, 1u);
  EXPECT_FALSE(offered.replaced.has_value());
}

// Viz aborts with more than 25 frames waiting to be presented.
TEST(SurfaceBacklogTest, ASubmitWaitsWhileVizIsBehind) {
  SurfaceBacklog backlog;
  const SurfaceBacklog::Offered offered =
      backlog.Offer(SubmitOf(1), SurfaceBacklog::kMostInViz);
  EXPECT_FALSE(offered.send.has_value());
  EXPECT_FALSE(offered.replaced.has_value());
  EXPECT_TRUE(backlog.holding());
  EXPECT_FALSE(backlog.Take(SurfaceBacklog::kMostInViz).has_value());

  const std::optional<SurfaceSubmit> taken =
      backlog.Take(SurfaceBacklog::kMostInViz - 1);
  ASSERT_TRUE(taken.has_value());
  EXPECT_EQ(taken->buffer, 1u);
  EXPECT_FALSE(backlog.holding());
  EXPECT_FALSE(backlog.Take(0).has_value());
}

// A frame held while viz is behind still draws its own commit's
// subsurfaces, not those set for a commit still to come.
TEST(SurfaceBacklogTest, ASubmitHeldForVizKeepsItsSubsurfaces) {
  SurfaceBacklog backlog;
  backlog.Offer(SubmitWithChildAt(1, 8), SurfaceBacklog::kMostInViz);

  const std::optional<SurfaceSubmit> taken = backlog.Take(0);

  ASSERT_TRUE(taken.has_value());
  EXPECT_EQ(taken->children, SubmitWithChildAt(1, 8).children);
}

// Viz would show only the newest at its next draw.
TEST(SurfaceBacklogTest, ANewerSubmitReplacesTheWaitingOne) {
  SurfaceBacklog backlog;
  backlog.Offer(SubmitOf(1), SurfaceBacklog::kMostInViz);
  const SurfaceBacklog::Offered offered =
      backlog.Offer(SubmitOf(2), SurfaceBacklog::kMostInViz);
  EXPECT_FALSE(offered.send.has_value());
  ASSERT_TRUE(offered.replaced.has_value());
  EXPECT_EQ(offered.replaced->buffer, 1u);
  EXPECT_EQ(backlog.Take(0)->buffer, 2u);
}

// Frames go to viz in the order they were submitted, so the older one never
// follows it.
TEST(SurfaceBacklogTest, ASubmitWithRoomGoesInPlaceOfAWaitingOne) {
  SurfaceBacklog backlog;
  backlog.Offer(SubmitOf(1), SurfaceBacklog::kMostInViz);
  const SurfaceBacklog::Offered offered = backlog.Offer(SubmitOf(2), 0);
  EXPECT_EQ(offered.send->buffer, 2u);
  EXPECT_EQ(offered.replaced->buffer, 1u);
  EXPECT_FALSE(backlog.Take(0).has_value());
}

// Viz never had the replaced submits, so what they changed is still to draw.
TEST(SurfaceBacklogTest, ASubmitTakesOnTheDamageOfThoseItReplaces) {
  SurfaceBacklog backlog;
  backlog.Offer(SubmitWithDamage(1, gfx::Rect(0, 0, 10, 10)),
                SurfaceBacklog::kMostInViz);
  backlog.Offer(SubmitWithDamage(2, gfx::Rect(20, 0, 10, 10)),
                SurfaceBacklog::kMostInViz);
  const SurfaceBacklog::Offered offered =
      backlog.Offer(SubmitWithDamage(3, gfx::Rect(0, 30, 10, 10)),
                    SurfaceBacklog::kMostInViz);
  // The second took on the first's.
  EXPECT_EQ(offered.replaced->damage, gfx::Rect(0, 0, 30, 10));
  EXPECT_EQ(backlog.Take(0)->damage, gfx::Rect(0, 0, 30, 40));

  // The next one follows a frame viz has.
  EXPECT_EQ(
      backlog.Offer(SubmitWithDamage(4, gfx::Rect(1, 1, 2, 2)), 0).send->damage,
      gfx::Rect(1, 1, 2, 2));
}

// Empty damage is the whole box.
TEST(SurfaceBacklogTest, ASubmitThatFillsItsBoxAnewIsDamagedWhole) {
  const SurfaceSubmit held = SubmitWithDamage(1, gfx::Rect(0, 0, 10, 10));
  const SurfaceSubmit newer = SubmitWithDamage(2, gfx::Rect(20, 0, 10, 10));
  EXPECT_EQ(DamageAfterReplacing(held, newer), gfx::Rect(0, 0, 30, 10));

  EXPECT_TRUE(
      DamageAfterReplacing(SubmitWithDamage(1, gfx::Rect()), newer).IsEmpty());
  EXPECT_TRUE(
      DamageAfterReplacing(held, SubmitWithDamage(2, gfx::Rect())).IsEmpty());

  SurfaceSubmit resized = newer;
  resized.box = 2;
  EXPECT_TRUE(DamageAfterReplacing(held, resized).IsEmpty());
  SurfaceSubmit cropped = newer;
  cropped.crop = gfx::Rect(8, 8, 784, 584);
  EXPECT_TRUE(DamageAfterReplacing(held, cropped).IsEmpty());
  SurfaceSubmit turned = newer;
  turned.transform = BufferTransform::kRotate180;
  EXPECT_TRUE(DamageAfterReplacing(held, turned).IsEmpty());
}

}  // namespace
}  // namespace domicile
