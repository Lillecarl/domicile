// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/common/login_fields.h"

#include <optional>
#include <vector>

#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

TEST(LoginFieldsTest, TheUsernameIsTheFieldAboveThePassword) {
  const std::vector<ShownField> fields = {
      {.x = 10, .y = 10},
      {.x = 10, .y = 80, .password = true},
      {.x = 10, .y = 40},
      {.x = 10, .y = 120},
  };
  EXPECT_EQ(FindLoginFields(fields),
            (LoginFields{.username = 2, .password = 1}));
}

TEST(LoginFieldsTest, TheFocusedPasswordComesBeforeTheTopmost) {
  const std::vector<ShownField> fields = {
      {.y = 10},
      {.y = 40, .password = true},
      {.y = 70},
      {.y = 100, .password = true, .focused = true},
  };
  EXPECT_EQ(FindLoginFields(fields),
            (LoginFields{.username = 2, .password = 3}));
}

TEST(LoginFieldsTest, APasswordAskedForOnItsOwnHasNoUsername) {
  const std::vector<ShownField> fields = {{.y = 40, .password = true},
                                          {.y = 80}};
  EXPECT_EQ(FindLoginFields(fields), (LoginFields{.password = 0}));
}

TEST(LoginFieldsTest, AnotherFormsFieldIsNoUsername) {
  const std::vector<ShownField> fields = {
      {.y = 10, .form = 1}, {.y = 20}, {.y = 40, .form = 2, .password = true}};
  EXPECT_EQ(FindLoginFields(fields), (LoginFields{.password = 2}));
}

TEST(LoginFieldsTest, APasswordInNoFormTakesTheNearestField) {
  const std::vector<ShownField> fields = {{.y = 10, .form = 1},
                                          {.y = 40, .password = true}};
  EXPECT_EQ(FindLoginFields(fields),
            (LoginFields{.username = 0, .password = 1}));
}

TEST(LoginFieldsTest, AUsernameAskedForOnItsOwnIsTheFocusedField) {
  const std::vector<ShownField> fields = {{.y = 10},
                                          {.y = 40, .focused = true}};
  EXPECT_EQ(FindLoginFields(fields), (LoginFields{.username = 1}));
}

TEST(LoginFieldsTest, FieldsNoneOfWhichIsInUseAreNoLogin) {
  const std::vector<ShownField> fields = {{.y = 10}, {.y = 40}};
  EXPECT_EQ(FindLoginFields(fields), std::nullopt);
}

}  // namespace
}  // namespace domicile
