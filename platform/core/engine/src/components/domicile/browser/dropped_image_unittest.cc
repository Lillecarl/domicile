// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/dropped_image.h"

#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

TEST(DroppedImageTest, AnotherPageUnderTheViewGetsACrossOriginImage) {
  EXPECT_TRUE(DropGivesImage(DragStart::kOtherPage,
                             /*image_readable_by_source=*/false));
}

TEST(DroppedImageTest, ADragFromElsewhereGivesItsImage) {
  EXPECT_TRUE(DropGivesImage(DragStart::kElsewhere,
                             /*image_readable_by_source=*/false));
}

TEST(DroppedImageTest, ThePageItCameFromGetsNoCrossOriginImage) {
  EXPECT_FALSE(DropGivesImage(DragStart::kSamePage,
                              /*image_readable_by_source=*/false));
}

TEST(DroppedImageTest, ThePageItCameFromGetsAnImageItCouldRead) {
  EXPECT_TRUE(DropGivesImage(DragStart::kSamePage,
                             /*image_readable_by_source=*/true));
}

}  // namespace
}  // namespace domicile
