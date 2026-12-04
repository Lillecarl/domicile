// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "third_party/blink/renderer/core/html/domicile/domicile_focus_policy.h"

#include "base/no_destructor.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/dom/element.h"
#include "third_party/blink/renderer/core/dom/flat_tree_traversal.h"
#include "third_party/blink/renderer/core/editing/editing_utilities.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/local_frame_view.h"
#include "third_party/blink/renderer/core/html/domicile/html_app_element.h"
#include "third_party/blink/renderer/core/layout/layout_object.h"
#include "third_party/blink/renderer/core/style/computed_style.h"
#include "third_party/blink/renderer/platform/runtime_enabled_features.h"
#include "third_party/blink/renderer/platform/wtf/text/atomic_string.h"
#include "ui/gfx/geometry/quad_f.h"
#include "ui/gfx/geometry/rect_conversions.h"
#include "ui/gfx/geometry/rect_f.h"

namespace blink {
namespace {

enum class Decision { kTakes, kKeeps, kNone };

Decision DecisionOf(const Element& element) {
  static const base::NoDestructor<AtomicString> mark_name("domicile-focus");
  const AtomicString& mark = element.getAttribute(*mark_name);
  if (mark == "takes") {
    return Decision::kTakes;
  }
  if (mark == "keeps") {
    return Decision::kKeeps;
  }
  if (IsA<HTMLAppElement>(element)) {
    return Decision::kTakes;
  }
  if (element.IsTextControl()) {
    return element.IsDisabledFormControl() ? Decision::kNone
                                           : Decision::kTakes;
  }
  return IsRootEditableElement(element) ? Decision::kTakes : Decision::kNone;
}

}  // namespace

bool DomicileFocusPolicyApplies(const LocalFrame& frame) {
  return frame.IsMainFrame() && frame.DomWindow() &&
         RuntimeEnabledFeatures::DomicileExternalSurfaceEnabled(
             frame.DomWindow());
}

Element* DomicileFocusTaker(Node* node) {
  for (Node* at = node; at; at = FlatTreeTraversal::Parent(*at)) {
    auto* element = DynamicTo<Element>(at);
    if (!element) {
      continue;
    }
    switch (DecisionOf(*element)) {
      case Decision::kTakes:
        return element;
      case Decision::kKeeps:
        return nullptr;
      case Decision::kNone:
        break;
    }
  }
  return nullptr;
}

Vector<gfx::Rect> DomicileFocusTakerBounds(Document& document) {
  Vector<gfx::Rect> bounds;
  LocalFrameView* view = document.View();
  if (!view) {
    return bounds;
  }
  Node* node = FlatTreeTraversal::Next(document);
  while (node) {
    auto* element = DynamicTo<Element>(node);
    const Decision decision =
        element ? DecisionOf(*element) : Decision::kNone;
    // A taker's inside takes with it. Inside anything else, the nearest
    // element that decides does, as in DomicileFocusTaker.
    if (decision != Decision::kTakes) {
      node = FlatTreeTraversal::Next(*node);
      continue;
    }
    node = FlatTreeTraversal::NextSkippingChildren(*node);
    const LayoutObject* layout = element->GetLayoutObject();
    if (!layout || layout->Style().Visibility() != EVisibility::kVisible ||
        layout->Style().IsInert()) {
      continue;
    }
    Vector<gfx::QuadF> quads;
    layout->AbsoluteQuads(quads);
    gfx::RectF box;
    for (const gfx::QuadF& quad : quads) {
      box.Union(quad.BoundingBox());
    }
    if (!box.IsEmpty()) {
      bounds.push_back(view->FrameToViewport(gfx::ToEnclosingRect(box)));
    }
  }
  return bounds;
}

}  // namespace blink
