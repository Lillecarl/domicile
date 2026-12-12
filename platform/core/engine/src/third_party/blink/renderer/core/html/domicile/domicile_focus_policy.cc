// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "third_party/blink/renderer/core/html/domicile/domicile_focus_policy.h"

#include "base/no_destructor.h"
#include "third_party/blink/renderer/core/dom/element.h"
#include "third_party/blink/renderer/core/dom/flat_tree_traversal.h"
#include "third_party/blink/renderer/core/editing/editing_utilities.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/web_frame_widget_impl.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/html/domicile/html_app_element.h"
#include "third_party/blink/renderer/core/html_names.h"
#include "third_party/blink/renderer/platform/runtime_enabled_features.h"
#include "third_party/blink/renderer/platform/wtf/text/atomic_string.h"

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

void DomicileAnswerPress(LocalFrame& frame,
                         bool takes,
                         const String& window) {
  WebLocalFrameImpl* web_frame = WebLocalFrameImpl::FromFrame(&frame);
  if (WebFrameWidgetImpl* widget =
          web_frame ? web_frame->LocalRootFrameWidget() : nullptr) {
    // Mojo strings are never null: a null one fails the reply's validation,
    // and the browser closes the shell's input on it.
    widget->DomicilePressAnswered(takes,
                                  window.IsNull() ? g_empty_string : window);
  }
}

void DomicileAnswerPress(LocalFrame& frame, Element* taker) {
  String window;
  if (auto* app = DynamicTo<HTMLAppElement>(taker)) {
    // A tap is a press of its own, after the touch whose first finger asked
    // the shell. The shell's answer to that ask holds for the tap.
    if (!app->PressedTakes()) {
      DomicileAnswerPress(frame, false, String());
      return;
    }
    const AtomicString& app_id = app->FastGetAttribute(html_names::kAppIdAttr);
    LocalDOMWindow* dom_window = frame.DomWindow();
    AppInputClient* client =
        dom_window ? AppInputClient::From(*dom_window) : nullptr;
    if (client && !app_id.empty()) {
      window = client->KeyboardWindowOf(app_id);
    }
  }
  DomicileAnswerPress(frame, taker != nullptr, window);
}

}  // namespace blink
