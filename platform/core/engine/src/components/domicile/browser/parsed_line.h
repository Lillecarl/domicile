// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_PARSED_LINE_H_
#define COMPONENTS_DOMICILE_BROWSER_PARSED_LINE_H_

#include <optional>
#include <string>

#include "base/values.h"

namespace domicile {

// For tests: a line of JSON, parsed, so a test asserts on its fields rather
// than its spelling. Fails the test when there is no line, or it is no JSON.
base::DictValue Parsed(const std::optional<std::string>& line);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_PARSED_LINE_H_
