// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/parsed_line.h"

#include <utility>

#include "base/json/json_reader.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {

base::DictValue Parsed(const std::optional<std::string>& line) {
  EXPECT_TRUE(line.has_value());
  std::optional<base::DictValue> parsed =
      base::JSONReader::ReadDict(line.value_or("{}"), base::JSON_PARSE_RFC);
  EXPECT_TRUE(parsed.has_value());
  return parsed ? std::move(*parsed) : base::DictValue();
}

}  // namespace domicile
