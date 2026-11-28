// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/common/host_lines.h"

#include <optional>
#include <string>
#include <string_view>
#include <variant>

#include "base/check.h"
#include "base/json/json_reader.h"
#include "base/values.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile::wire {
namespace {

// The generated reader of the compositor's lines. Each line's own fields are
// the schema's, so these check the rules every line is read by, not the lines.

base::expected<HostLine, std::string> Read(std::string_view json) {
  std::optional<base::DictValue> line =
      base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  CHECK(line) << json;
  return ReadHostLine(*line);
}

TEST(HostLinesTest, ALineReadsAsTheStructItsTypeNames) {
  const base::expected<HostLine, std::string> read =
      Read(R"({"type":"app_urgent","app_id":"app-1","urgent":true})");
  ASSERT_TRUE(read.has_value()) << read.error();
  const auto* urgent = std::get_if<HostLineAppUrgent>(&*read);
  ASSERT_NE(urgent, nullptr);
  EXPECT_EQ(urgent->app_id, "app-1");
  EXPECT_TRUE(urgent->urgent);
}

// A newer compositor may add a key; this engine reads what it knows.
TEST(HostLinesTest, AKeyTheSchemaDoesNotNameIsIgnored) {
  const base::expected<HostLine, std::string> read =
      Read(R"({"type":"idle","idle":true,"since":12})");
  ASSERT_TRUE(read.has_value()) << read.error();
  EXPECT_TRUE(std::get<HostLineIdle>(*read).idle);
}

TEST(HostLinesTest, AMissingKeySaysWhichAndWhere) {
  EXPECT_EQ(Read(R"({"type":"idle"})").error(), "has no `idle`");
  EXPECT_EQ(Read(R"({"type":"clipboard","entries":[)"
                 R"({"id":1,"image":false,"preview":"a","current":true},)"
                 R"({"id":2,"image":false,"preview":"b"}]})")
                .error(),
            "`entries[1]` has no `current`");
}

TEST(HostLinesTest, AValueOfTheWrongKindIsRefused) {
  EXPECT_EQ(Read(R"({"type":"idle","idle":1})").error(),
            "`idle` is not true or false");
  EXPECT_EQ(Read(R"({"type":"app_resized","app_id":"a","size":[1]})").error(),
            "`size` is not a list of 2");
}

// An `Option` may be absent or `null`; anything else must be its type.
TEST(HostLinesTest, AnOptionMayBeAbsentOrNull) {
  for (const char* json :
       {R"({"type":"app_anchored","app_id":"a"})",
        R"({"type":"app_anchored","app_id":"a","anchor":null})"}) {
    const base::expected<HostLine, std::string> read = Read(json);
    ASSERT_TRUE(read.has_value()) << read.error();
    EXPECT_EQ(std::get<HostLineAppAnchored>(*read).anchor, std::nullopt);
  }
  EXPECT_EQ(Read(R"({"type":"app_anchored","app_id":"a","anchor":3})").error(),
            "`anchor` is not a string");
}

// base::Value holds a whole number past INT32_MAX as a double, so the reader
// takes either, in the type's range and with nothing after the point.
TEST(HostLinesTest, AWholeNumberReadsInItsTypesRange) {
  const base::expected<HostLine, std::string> read = Read(
      R"({"type":"app_appeared","app_id":"a","size":[400.0,300.0],)"
      R"("dialog":false,"client_frame":false,"toplevel_id":"t",)"
      R"("owner":{"pid":7,"uid":4294967294,"gid":100}})");
  ASSERT_TRUE(read.has_value()) << read.error();
  EXPECT_EQ(std::get<HostLineAppAppeared>(*read).owner.uid, 4294967294u);

  EXPECT_EQ(Read(R"({"type":"app_appeared","app_id":"a","size":[4,3],)"
                 R"("dialog":false,"client_frame":false,"toplevel_id":"t",)"
                 R"("owner":{"pid":7,"uid":-1,"gid":100}})")
                .error(),
            "`owner.uid` is not a whole number in its type's range");
  EXPECT_EQ(Read(R"({"type":"app_appeared","app_id":"a","size":[4,3],)"
                 R"("dialog":false,"client_frame":false,"toplevel_id":"t",)"
                 R"("owner":{"pid":7,"uid":1.5,"gid":100}})")
                .error(),
            "`owner.uid` is not a whole number in its type's range");
}

// A required enum must name one of its values: a cursor nobody knows is not
// one to guess at.
TEST(HostLinesTest, ARequiredEnumMustNameOneOfItsValues) {
  EXPECT_EQ(
      Read(R"({"type":"app_cursor","app_id":"a","cursor":"wiggle"})").error(),
      "`cursor` is `wiggle`, which names no CursorShape");
}

// An enum with a default keeps it for a name this engine does not know, which
// a newer compositor may write, as it does when the key is absent.
TEST(HostLinesTest, ADefaultedEnumKeepsItsDefaultForANameItDoesNotKnow) {
  const base::expected<HostLine, std::string> read =
      Read(R"({"type":"displays","displays":[)"
           R"({"name":"a","position":[0,0],"size":[1,1],"scale":1,)"
           R"("hdr":"dolby","transform":"rotate-45"},)"
           R"({"name":"b","position":[0,0],"size":[1,1],"scale":1,)"
           R"("hdr":"on","transform":"rotate-90"}]})");
  ASSERT_TRUE(read.has_value()) << read.error();
  const HostLineDisplays& displays = std::get<HostLineDisplays>(*read);
  ASSERT_EQ(displays.displays.size(), 2u);
  EXPECT_EQ(displays.displays[0].hdr, DisplayHdr::kUnsupported);
  EXPECT_EQ(displays.displays[0].transform, DisplayTransform::kNormal);
  EXPECT_EQ(displays.displays[1].hdr, DisplayHdr::kOn);
  EXPECT_EQ(displays.displays[1].transform, DisplayTransform::kRotate90);

  EXPECT_EQ(Read(R"({"type":"displays","displays":[)"
                 R"({"name":"a","position":[0,0],"size":[1,1],"scale":1,)"
                 R"("hdr":true}]})")
                .error(),
            "`displays[0].hdr` is not a string");
}

TEST(HostLinesTest, EachEnumValueIsHandedOnByItsWireName) {
  EXPECT_EQ(NameOf(CursorShape::kNeswResize), "nesw-resize");
  EXPECT_EQ(NameOf(DisplayTransform::kRotate270), "rotate-270");
  EXPECT_EQ(NameOf(Urgency::kCritical), "critical");
}

TEST(HostLinesTest, OnlyTheLinesItReadsAreRead) {
  EXPECT_TRUE(ReadsHostLine("displays"));
  EXPECT_FALSE(ReadsHostLine("shell_config"));
  EXPECT_EQ(Read(R"({"type":"shell_config"})").error(),
            "has a `type` of `shell_config`, which this engine does not read");
}

}  // namespace
}  // namespace domicile::wire
