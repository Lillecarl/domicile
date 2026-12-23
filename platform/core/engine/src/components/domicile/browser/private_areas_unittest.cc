// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/private_areas.h"

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/json/json_reader.h"
#include "base/test/task_environment.h"
#include "base/time/time.h"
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

base::OnceCallback<void(base::Value)> Into(std::vector<base::Value>* said) {
  return base::BindOnce(
      [](std::vector<base::Value>* said, base::Value value) {
        said->push_back(std::move(value));
      },
      base::Unretained(said));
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

// A shell page whose main thread hangs never answers.
TEST(PrivateAreasTest, AShellThatNeverAnswersSaysNone) {
  base::test::TaskEnvironment tasks(
      base::test::TaskEnvironment::TimeSource::MOCK_TIME);
  std::vector<base::Value> said;
  base::OnceCallback<void(base::Value)> late =
      OrNoneAfter(base::Seconds(10), Into(&said));

  tasks.FastForwardBy(base::Seconds(9));
  EXPECT_TRUE(said.empty());
  tasks.FastForwardBy(base::Seconds(1));
  ASSERT_EQ(said.size(), 1u);
  EXPECT_TRUE(said[0].is_none());

  std::move(late).Run(Said("[]"));
  EXPECT_EQ(said.size(), 1u);
}

TEST(PrivateAreasTest, AnAnswerInTimeIsTheOnlyOne) {
  base::test::TaskEnvironment tasks(
      base::test::TaskEnvironment::TimeSource::MOCK_TIME);
  std::vector<base::Value> said;
  OrNoneAfter(base::Seconds(10), Into(&said)).Run(Said("[]"));
  tasks.FastForwardBy(base::Seconds(10));

  ASSERT_EQ(said.size(), 1u);
  EXPECT_TRUE(said[0].is_list());
}

}  // namespace
}  // namespace domicile
