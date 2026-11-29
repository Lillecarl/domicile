// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_COMMON_THEME_H_
#define COMPONENTS_DOMICILE_COMMON_THEME_H_

#include <optional>
#include <string_view>

#include "base/notreached.h"
#include "components/domicile/common/wire_enums.h"

// The desktop's light or dark theme and its wire-name codec.
//
// The set is `DOMICILE_THEMES` in `wire_enums.h`: generated, with
// `mojom::Theme`, `domicile_theme.idl` and the SDK's `themeSchema`, from
// `domicile_protocol::Theme`.
//
// There is no `system` value: Domicile is the system, so there is no higher
// preference to follow. The compositor exposes this value to other apps
// through the settings portal.
//
// The one list drives both directions so they cannot disagree. Callers
// drop a message with an unknown name, keeping the current theme.

namespace domicile {

// Parses a wire name, or returns nullopt if it is unknown.
template <typename ThemeEnum>
inline std::optional<ThemeEnum> ThemeFromWire(std::string_view name) {
#define DOMICILE_THEME_FROM_WIRE(theme, wire) \
  if (name == wire) {                         \
    return ThemeEnum::theme;                  \
  }
  DOMICILE_THEMES(DOMICILE_THEME_FROM_WIRE)
#undef DOMICILE_THEME_FROM_WIRE
  return std::nullopt;
}

// The wire name of a theme. Every enum value is in the list; the unit test
// checks that.
template <typename ThemeEnum>
inline std::string_view ThemeToWire(ThemeEnum theme) {
  switch (theme) {
#define DOMICILE_THEME_TO_WIRE(value, wire) \
  case ThemeEnum::value:                    \
    return wire;
    DOMICILE_THEMES(DOMICILE_THEME_TO_WIRE)
#undef DOMICILE_THEME_TO_WIRE
  }
  // Mojo rejects unknown enum values on deserialization, so reaching here
  // means a bad cast in this repository.
  NOTREACHED();
}

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_COMMON_THEME_H_
