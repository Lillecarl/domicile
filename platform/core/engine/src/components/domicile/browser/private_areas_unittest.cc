// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/private_areas.h"

#include <optional>
#include <string>
#include <vector>

#include "base/json/json_reader.h"
#include "base/values.h"
#include "testing/gmock/include/gmock/gmock.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "ui/gfx/geometry/rect.h"

namespace domicile {
namespace {

using ::testing::ElementsAre;
using ::testing::HasSubstr;

base::Value Said(const char* json) {
  std::optional<base::Value> said = base::JSONReader::Read(json, 0);
  CHECK(said.has_value());
  return std::move(*said);
}

TEST(PrivateAreasTest, GrowsEachMarkedBoxToWholePixels) {
  EXPECT_THAT(MarkedPrivateAreas(Said("[[10.5, 20, 100.25, 30], [0, 0, 8, 8]]"))
                  .value(),
              ElementsAre(gfx::Rect(10, 20, 101, 30), gfx::Rect(0, 0, 8, 8)));
}

TEST(PrivateAreasTest, MarksNothingWhenNothingIsMarked) {
  EXPECT_THAT(MarkedPrivateAreas(Said("[]")).value(), ::testing::IsEmpty());
}

TEST(PrivateAreasTest, RefusesWhatTheScriptDoesNotReturn) {
  EXPECT_THAT(MarkedPrivateAreas(base::Value()).error(),
              HasSubstr("did not say"));
  EXPECT_THAT(MarkedPrivateAreas(Said("[[1, 2, 3]]")).error(),
              HasSubstr("[[1,2,3]]"));
  EXPECT_THAT(MarkedPrivateAreas(Said(R"([[1, 2, 3, "4"]])")).error(),
              HasSubstr("did not say"));
}

}  // namespace
}  // namespace domicile
