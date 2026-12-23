// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/portal_request.h"

#include <cstddef>
#include <string>

#include "base/strings/strcat.h"
#include "base/values.h"
#include "components/domicile/browser/parsed_line.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

TEST(PortalRequestTest, AnAnswerIsWrappedWithItsId) {
  base::DictValue line =
      Parsed(PortalAnswerLine(7, R"({"kind":"access","choices":[]})"));

  EXPECT_EQ(*line.FindString("type"), "answer_portal_request");
  EXPECT_EQ(line.FindInt("id"), 7);
  const base::DictValue* answer = line.FindDict("answer");
  ASSERT_TRUE(answer);
  EXPECT_EQ(*answer->FindString("kind"), "access");
  EXPECT_TRUE(answer->FindList("choices"));
}

// A `type` the page writes stays inside `answer`.
TEST(PortalRequestTest, APageCannotChooseTheMessage) {
  base::DictValue line = Parsed(PortalAnswerLine(
      1, R"({"kind":"refused","type":"focus_app","app_id":"x"})"));

  EXPECT_EQ(*line.FindString("type"), "answer_portal_request");
  EXPECT_FALSE(line.FindString("app_id"));
}

TEST(PortalRequestTest, AnAnswerWithoutAKindIsRefused) {
  EXPECT_FALSE(PortalAnswerLine(1, "not json"));
  EXPECT_FALSE(PortalAnswerLine(1, R"(["kind","access"])"));
  EXPECT_FALSE(PortalAnswerLine(1, R"({"no":"kind"})"));
  EXPECT_FALSE(PortalAnswerLine(1, R"({"kind":3})"));
  EXPECT_FALSE(PortalAnswerLine(0x80000000u, R"({"kind":"access"})"));
}

// The compositor reads 127 nested containers, the line's own among them.
TEST(PortalRequestTest, AnAnswerDeeperThanTheCompositorReadsIsRefused) {
  const auto answer = [](size_t depth) {
    return base::StrCat({R"({"kind":"x","v":)", std::string(depth - 1, '['),
                         std::string(depth - 1, ']'), "}"});
  };

  EXPECT_TRUE(PortalAnswerLine(1, answer(126)));
  EXPECT_FALSE(PortalAnswerLine(1, answer(127)));
  EXPECT_FALSE(PortalAnswerLine(1, answer(199)));
}

// What JSON.stringify writes of a string cut in the middle of an emoji.
TEST(PortalRequestTest, HalfASurrogatePairIsReplaced) {
  base::DictValue line =
      Parsed(PortalAnswerLine(1, R"({"kind":"x","text":"a\ud83d"})"));

  EXPECT_EQ(*line.FindStringByDottedPath("answer.text"), "a\xEF\xBF\xBD");
}

}  // namespace
}  // namespace domicile
