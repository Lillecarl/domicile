// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_PRIVATE_AREAS_H_
#define COMPONENTS_DOMICILE_BROWSER_PRIVATE_AREAS_H_

#include <string>
#include <vector>

#include "base/types/expected.h"
#include "base/values.h"
#include "ui/gfx/geometry/rect.h"

namespace domicile {

// The attribute a shell marks what shows a private page with, such as a
// private window's title or address. See docs/AGENTS.md.
inline constexpr char kPrivateAttribute[] = "data-domicile-private";

// The script `private_areas` runs in the shell's page, in a world of its own:
// the box of each element marked kPrivateAttribute, through open shadow
// roots, as [x, y, width, height] in CSS pixels.
inline constexpr char16_t kMarkedPrivateScript[] = uR"JS((() => {
  const areas = [];
  const visit = (root) => {
    for (const element of root.querySelectorAll("*")) {
      if (element.hasAttribute("data-domicile-private")) {
        const box = element.getBoundingClientRect();
        if (box.width > 0 && box.height > 0) {
          areas.push([box.x, box.y, box.width, box.height]);
        }
      }
      if (element.shadowRoot !== null) {
        visit(element.shadowRoot);
      }
    }
  };
  visit(document);
  return areas;
})())JS";

// What kMarkedPrivateScript `said`, each box grown to whole pixels, or why it
// is not what the script returns.
base::expected<std::vector<gfx::Rect>, std::string> MarkedPrivateAreas(
    const base::Value& said);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_PRIVATE_AREAS_H_
