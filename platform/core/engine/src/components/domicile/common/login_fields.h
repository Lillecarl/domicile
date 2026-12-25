// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_COMMON_LOGIN_FIELDS_H_
#define COMPONENTS_DOMICILE_COMMON_LOGIN_FIELDS_H_

#include <cstddef>
#include <optional>

#include "base/containers/span.h"

namespace domicile {

// A one-line field the user can type in, as a page shows it.
struct ShownField {
  // Its top left, in the frame.
  int x = 0;
  int y = 0;
  // The form it is in, or nothing for one in none.
  std::optional<int> form;
  bool password = false;
  bool focused = false;
};

// Where a login goes: indices into the fields it was found in. At least one.
struct LoginFields {
  std::optional<size_t> username;
  std::optional<size_t> password;

  bool operator==(const LoginFields&) const = default;
};

// The login form among `fields`, or nothing. The password is the focused
// password field, else the topmost, and the username the nearest field above
// it, in its form when it has one: a page's search box is above it too. With no
// password field, a focused field is a username asked for on its own.
// `domicile_atspi::login` finds a native window's by the same rules, less the
// forms, which it has none of.
std::optional<LoginFields> FindLoginFields(base::span<const ShownField> fields);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_COMMON_LOGIN_FIELDS_H_
