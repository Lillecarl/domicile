// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/system_call.h"

#include <cstddef>
#include <string>
#include <vector>

#include "base/strings/strcat.h"
#include "base/values.h"
#include "components/domicile/browser/parsed_line.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

// `depth` arrays, each in the one before, as JSON.
std::string Nested(size_t depth) {
  return std::string(depth, '[') + std::string(depth, ']');
}

TEST(SystemCallTest, ACallIsWrappedWithItsId) {
  base::DictValue line = Parsed(
      SystemRequestLine(7, R"({"call":"read_file","path":"/sys/x"})"));

  EXPECT_EQ(*line.FindString("type"), "system_request");
  EXPECT_EQ(line.FindInt("id"), 7);
  const base::DictValue* request = line.FindDict("request");
  ASSERT_TRUE(request);
  EXPECT_EQ(*request->FindString("call"), "read_file");
  EXPECT_EQ(*request->FindString("path"), "/sys/x");
}

// A page cannot send the compositor anything but a system request: a `type` it
// writes stays inside `request`, where the compositor does not read one.
TEST(SystemCallTest, APageCannotChooseTheMessage) {
  base::DictValue line = Parsed(SystemRequestLine(
      1, R"({"call":"stat","path":"/","type":"focus_app","app_id":"x"})"));

  EXPECT_EQ(*line.FindString("type"), "system_request");
  EXPECT_FALSE(line.FindString("app_id"));
}

TEST(SystemCallTest, ARequestThatIsNotACallIsRefused) {
  EXPECT_FALSE(SystemRequestLine(1, "not json"));
  EXPECT_FALSE(SystemRequestLine(1, R"(["call","stat"])"));
  EXPECT_FALSE(SystemRequestLine(1, R"({"path":"/"})"));
  EXPECT_FALSE(SystemRequestLine(1, R"({"call":3})"));
  EXPECT_FALSE(SystemRequestLine(0x80000000u, R"({"call":"stat"})"));
}

TEST(SystemCallTest, OnlyTheThreeAnswersAreRelayed) {
  EXPECT_TRUE(IsSystemAnswer("system_reply"));
  EXPECT_TRUE(IsSystemAnswer("system_event"));
  EXPECT_TRUE(IsSystemAnswer("system_end"));
  EXPECT_FALSE(IsSystemAnswer("system_request"));
  EXPECT_FALSE(IsSystemAnswer("brightness"));
}

// A compositor that hangs up ends what it had: a call it started ends, one
// waiting for its reply is answered, and one it finished is not heard of
// again.
TEST(SystemCallTest, AConfigChangeGoesAsThePageWroteIt) {
  base::DictValue line = Parsed(ConfigChangeLine(
      R"({"type":"set_config_override","path":["theme","mode"],)"
      R"("value":"\"dark\""})"));
  EXPECT_EQ(*line.FindString("type"), "set_config_override");
  EXPECT_EQ(*line.FindString("value"), "\"dark\"");
  EXPECT_TRUE(ConfigChangeLine(R"({"type":"which_config_overrides"})"));
  EXPECT_TRUE(ConfigChangeLine(
      R"({"type":"reset_config_overrides","paths":[["theme"]]})"));
}

TEST(SystemCallTest, AConfigChangeCannotBeAnotherMessage) {
  EXPECT_FALSE(ConfigChangeLine(R"({"type":"unlock","passphrase":"x"})"));
  EXPECT_FALSE(ConfigChangeLine(R"({"path":["theme"]})"));
  EXPECT_FALSE(ConfigChangeLine("[]"));
  EXPECT_FALSE(ConfigChangeLine("not json"));
  EXPECT_TRUE(IsConfigChangeAnswer("config_overrides"));
  EXPECT_FALSE(IsConfigChangeAnswer("system_reply"));
}

TEST(SystemCallTest, OpenCallsEndWithTheCompositor) {
  OpenCalls calls;
  calls.Called(1);
  calls.Called(2);
  calls.Called(3);
  calls.Heard(Parsed(
      R"({"type":"system_reply","id":1,"reply":{"kind":"started"}})"));
  calls.Heard(
      Parsed(R"({"type":"system_reply","id":3,"reply":{"kind":"stat"}})"));

  std::vector<std::string> ended = calls.EndAll();

  ASSERT_EQ(ended.size(), 2u);
  base::DictValue first = Parsed(ended[0]);
  EXPECT_EQ(*first.FindString("type"), "system_end");
  EXPECT_EQ(first.FindInt("id"), 1);
  EXPECT_EQ(*first.FindStringByDottedPath("end.error.kind"), "compositor_gone");
  base::DictValue second = Parsed(ended[1]);
  EXPECT_EQ(*second.FindString("type"), "system_reply");
  EXPECT_EQ(second.FindInt("id"), 2);
  EXPECT_EQ(*second.FindStringByDottedPath("reply.error.kind"),
            "compositor_gone");
  EXPECT_TRUE(calls.EndAll().empty());
}

TEST(SystemCallTest, ARequestAndAConfigChangeAreAskedOfOneCompositor) {
  EXPECT_TRUE(IsAskedOfOneCompositor(
      R"({"type":"system_request","id":1,"request":{"call":"stat"}})"));
  EXPECT_TRUE(IsAskedOfOneCompositor(R"({"type":"which_config_overrides"})"));
  EXPECT_FALSE(IsAskedOfOneCompositor(R"({"type":"focus_chrome"})"));
  EXPECT_FALSE(IsAskedOfOneCompositor("not json"));
}

// The compositor reads 127 nested containers, and base's writer 199.
TEST(SystemCallTest, WhatNestsDeeperThanTheCompositorReadsIsRefused) {
  const auto call = [](size_t depth) {
    return base::StrCat({R"({"call":"x","v":)", Nested(depth - 1), "}"});
  };
  EXPECT_TRUE(SystemRequestLine(1, call(126)));
  EXPECT_FALSE(SystemRequestLine(1, call(127)));
  EXPECT_FALSE(SystemRequestLine(1, call(199)));

  const auto change = [](size_t depth) {
    return base::StrCat(
        {R"({"type":"set_config_override","v":)", Nested(depth - 1), "}"});
  };
  EXPECT_TRUE(ConfigChangeLine(change(127)));
  EXPECT_FALSE(ConfigChangeLine(change(128)));
}

// What JSON.stringify writes of a string cut in the middle of an emoji.
TEST(SystemCallTest, HalfASurrogatePairIsReplaced) {
  base::DictValue call =
      Parsed(SystemRequestLine(1, R"({"call":"notify","text":"a\ud83d"})"));
  EXPECT_EQ(*call.FindStringByDottedPath("request.text"), "a\xEF\xBF\xBD");

  base::DictValue change = Parsed(
      ConfigChangeLine(R"({"type":"set_config_override","value":"a\ud83d"})"));
  EXPECT_EQ(*change.FindString("value"), "a\xEF\xBF\xBD");
}

}  // namespace
}  // namespace domicile
