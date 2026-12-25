// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/common/login_fields.h"

#include <tuple>

namespace domicile {

namespace {

// Reading order: from the top, then from the left.
std::tuple<int, int> Order(const ShownField& field) {
  return {field.y, field.x};
}

}  // namespace

std::optional<LoginFields> FindLoginFields(
    base::span<const ShownField> fields) {
  std::optional<size_t> password;
  std::optional<size_t> focused;
  for (size_t i = 0; i < fields.size(); ++i) {
    if (fields[i].focused) {
      focused = i;
    }
    if (fields[i].password &&
        (!password.has_value() ||
         std::tuple(!fields[i].focused, Order(fields[i])) <
             std::tuple(!fields[*password].focused,
                        Order(fields[*password])))) {
      password = i;
    }
  }
  if (!password.has_value()) {
    return focused.has_value()
               ? std::make_optional(LoginFields{.username = focused})
               : std::nullopt;
  }
  std::optional<size_t> username;
  for (size_t i = 0; i < fields.size(); ++i) {
    const bool together = !fields[*password].form.has_value() ||
                          fields[i].form == fields[*password].form;
    if (!fields[i].password && together &&
        Order(fields[i]) < Order(fields[*password]) &&
        (!username.has_value() ||
         Order(fields[i]) > Order(fields[*username]))) {
      username = i;
    }
  }
  return LoginFields{.username = username, .password = password};
}

}  // namespace domicile
