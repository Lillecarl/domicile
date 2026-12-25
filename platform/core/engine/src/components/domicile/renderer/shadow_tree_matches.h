// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_RENDERER_SHADOW_TREE_MATCHES_H_
#define COMPONENTS_DOMICILE_RENDERER_SHADOW_TREE_MATCHES_H_

#include <vector>

#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/web/web_document.h"
#include "third_party/blink/public/web/web_element.h"

namespace domicile {

// Every element `selector` matches in `document`, and in its open and closed
// shadow trees, which a selector does not cross. The document's own come first.
std::vector<blink::WebElement> MatchesInShadowTrees(
    const blink::WebDocument& document,
    const blink::WebString& selector);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_RENDERER_SHADOW_TREE_MATCHES_H_
