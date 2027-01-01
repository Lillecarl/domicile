// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/cast_pointer.h"

#include <memory>
#include <optional>

#include "base/functional/bind.h"
#include "base/test/task_environment.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "third_party/skia/include/core/SkColor.h"

namespace domicile {
namespace {

// A 1920x1080 TV centered above a 2560x1440 monitor: the desk page's corner is
// 320 left of the TV's.
constexpr CastMonitor kTv{.size = gfx::Size(1920, 1080),
                          .page = gfx::Rect(-320, 0, 2560, 2520)};

// A pointer 64x32 logical pixels big, drawn at 2x, pointing at its middle.
ui::DeskCursorImage Pointer() {
  SkBitmap bitmap;
  bitmap.allocN32Pixels(128, 64);
  bitmap.eraseColor(SK_ColorRED);
  return ui::DeskCursorImageOf(bitmap, gfx::Point(64, 32), 2);
}

DeskPointerAt On(float x, float y) {
  return DeskPointerAt{gfx::PointF(x, y), {}};
}

TEST(CastPointerTest, ThePointerIsWhereItIsOnTheMonitor) {
  const gfx::RectF bounds =
      CastPointerBounds(gfx::PointF(320 + 960, 540), Pointer(), kTv);
  EXPECT_FLOAT_EQ(bounds.x(), (960.0f - 32) / 1920);
  EXPECT_FLOAT_EQ(bounds.y(), (540.0f - 16) / 1080);
  EXPECT_FLOAT_EQ(bounds.width(), 64.0f / 1920);
  EXPECT_FLOAT_EQ(bounds.height(), 32.0f / 1080);
}

TEST(CastPointerTest, APointerOnAnotherMonitorIsNotDrawn) {
  // Beside the TV, over nothing, and below it on the other monitor.
  EXPECT_TRUE(
      CastPointerBounds(gfx::PointF(319, 540), Pointer(), kTv).IsEmpty());
  EXPECT_TRUE(
      CastPointerBounds(gfx::PointF(1280, 1080), Pointer(), kTv).IsEmpty());
}

TEST(CastPointerTest, AHiddenPointerOrOneOffTheDeskIsNotDrawn) {
  EXPECT_TRUE(
      CastPointerBounds(gfx::PointF(1280, 540), ui::DeskCursorImage(), kTv)
          .IsEmpty());
  EXPECT_TRUE(CastPointerBounds(std::nullopt, Pointer(), kTv).IsEmpty());
}

TEST(CastPointerTest, TheBitmapIsThePointersPixels) {
  const SkBitmap bitmap = CastPointerBitmap(Pointer());
  EXPECT_EQ(bitmap.width(), 128);
  EXPECT_EQ(bitmap.height(), 64);
  EXPECT_EQ(bitmap.getColor(127, 63), SK_ColorRED);
  EXPECT_TRUE(CastPointerBitmap(ui::DeskCursorImage()).drawsNothing());
}

class CastPointerChangesTest : public testing::Test {
 protected:
  std::unique_ptr<CastPointer> Cast() {
    return std::make_unique<CastPointer>(
        pointer_, images_, base::BindRepeating([] { return kTv; }),
        base::BindRepeating([](int* changes) { ++*changes; },
                            base::Unretained(&changes_)));
  }

  base::test::SingleThreadTaskEnvironment task_environment_;
  DeskPointer pointer_;
  ui::DeskCursorImageSource images_;
  int changes_ = 0;
};

// A cast can start under a pointer that is already on the monitor and still.
TEST_F(CastPointerChangesTest, APointerThereBeforeTheCastIsDrawn) {
  images_.Set(Pointer());
  pointer_.MovedTo(On(1280, 540));

  const std::unique_ptr<CastPointer> cast = Cast();

  EXPECT_EQ(cast->At(), gfx::PointF(960, 540));
  EXPECT_EQ(cast->Image(), Pointer());
  EXPECT_FALSE(cast->Bounds().IsEmpty());
}

TEST_F(CastPointerChangesTest, AMoveAndANewLookAreHeard) {
  const std::unique_ptr<CastPointer> cast = Cast();
  EXPECT_TRUE(cast->Image().hidden());

  images_.Set(Pointer());
  task_environment_.RunUntilIdle();
  EXPECT_EQ(changes_, 1);

  pointer_.MovedTo(On(1280, 540));
  task_environment_.RunUntilIdle();
  EXPECT_EQ(changes_, 2);
  EXPECT_FALSE(cast->Bounds().IsEmpty());

  pointer_.MovedTo(On(1280, 1200));
  task_environment_.RunUntilIdle();
  EXPECT_EQ(changes_, 3);
  EXPECT_EQ(cast->At(), std::nullopt);
  EXPECT_TRUE(cast->Bounds().IsEmpty());
}

// Including a change already on its way when the cast ends.
TEST_F(CastPointerChangesTest, AnEndedCastHearsNothing) {
  std::unique_ptr<CastPointer> cast = Cast();
  pointer_.MovedTo(On(1280, 540));
  cast.reset();
  images_.Set(Pointer());
  task_environment_.RunUntilIdle();
  EXPECT_EQ(changes_, 0);
}

}  // namespace
}  // namespace domicile
