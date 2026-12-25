// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/renderer/shadow_tree_matches.h"

#include "third_party/blink/public/web/web_node.h"
#include "ui/gfx/geometry/rect.h"

namespace domicile {

std::vector<blink::WebElement> MatchesInShadowTrees(
    const blink::WebDocument& document,
    const blink::WebString& selector) {
  const blink::WebElement root = document.DocumentElement();
  if (root.IsNull()) {
    return {};
  }
  // The flat tree is walked below, which needs the layout up to date.
  root.VisibleBoundsInWidget();
  std::vector<blink::WebElement> matches = document.QuerySelectorAll(selector);
  for (blink::WebNode node = root; !node.IsNull();
       node = node.NextInFlatTree(root)) {
    const blink::WebElement element = node.DynamicTo<blink::WebElement>();
    if (element.IsNull()) {
      continue;
    }
    const blink::WebNode shadow = element.OpenOrClosedShadowRoot();
    if (shadow.IsNull()) {
      continue;
    }
    for (const blink::WebElement& match : shadow.QuerySelectorAll(selector)) {
      matches.push_back(match);
    }
  }
  return matches;
}

}  // namespace domicile
