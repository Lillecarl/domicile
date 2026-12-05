// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/private_areas.h"

#include <string>
#include <vector>

#include "base/json/json_writer.h"
#include "base/strings/strcat.h"
#include "ui/gfx/geometry/rect_conversions.h"
#include "ui/gfx/geometry/rect_f.h"

namespace domicile {

base::expected<std::vector<gfx::Rect>, std::string> MarkedPrivateAreas(
    const base::Value& said) {
  const auto unexpected = [&said]() {
    return base::unexpected(
        base::StrCat({"the shell's page did not say where it shows private "
                      "pages: it answered ",
                      base::WriteJson(said).value_or("nothing")}));
  };
  if (!said.is_list()) {
    return unexpected();
  }
  std::vector<gfx::Rect> areas;
  for (const base::Value& box : said.GetList()) {
    if (!box.is_list() || box.GetList().size() != 4) {
      return unexpected();
    }
    const base::ListValue& sides = box.GetList();
    for (const base::Value& side : sides) {
      if (!side.is_int() && !side.is_double()) {
        return unexpected();
      }
    }
    areas.push_back(gfx::ToEnclosingRect(gfx::RectF(
        sides[0].GetDouble(), sides[1].GetDouble(), sides[2].GetDouble(),
        sides[3].GetDouble())));
  }
  return areas;
}

}  // namespace domicile
