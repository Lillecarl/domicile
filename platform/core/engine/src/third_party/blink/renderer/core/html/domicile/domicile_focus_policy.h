// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef THIRD_PARTY_BLINK_RENDERER_CORE_HTML_DOMICILE_DOMICILE_FOCUS_POLICY_H_
#define THIRD_PARTY_BLINK_RENDERER_CORE_HTML_DOMICILE_DOMICILE_FOCUS_POLICY_H_

#include "third_party/blink/renderer/core/core_export.h"
#include "third_party/blink/renderer/platform/wtf/vector.h"
#include "ui/gfx/geometry/rect.h"

namespace blink {

class Document;
class Element;
class LocalFrame;
class Node;

// Which presses move the focus in the shell's document.
//
// In a page every press moves the focus: onto the mouse-focusable element
// under it, or off every element. In the shell a press moves it only when it
// lands on an element that takes it:
//
//   - a text field or text area that is not disabled,
//   - the root of an editable region,
//   - an `<app>`, whose keys the shell forwards to its window,
//   - an element marked `domicile-focus="takes"`.
//
// `domicile-focus="keeps"` stops an element taking it. The nearest element
// that decides, at or above the one pressed, decides the press.
// A press anywhere else, such as on the background, Reload or a bar button,
// leaves the focus where it is: in a browser window's page, or in the lock
// screen's password field.
//
// The browser decides the same press first, before this renderer sees it,
// from the regions `DomicileFocusTakerBounds` publishes. Both sides agree
// where an element's border box is what is drawn there. They can disagree
// where something else is drawn over a taker, or outside its border box, or
// where a taker holds an element marked `keeps`.

// True where presses follow these rules: in the shell's own document.
CORE_EXPORT bool DomicileFocusPolicyApplies(const LocalFrame&);

// The element at or above `node`, in the flat tree, that a press on `node`
// gives the focus to, or null if the press keeps it.
CORE_EXPORT Element* DomicileFocusTaker(Node* node);

// The border boxes of the visible elements that take the focus, in the
// widget's Blink space. An element inside a taker adds nothing of its own.
CORE_EXPORT Vector<gfx::Rect> DomicileFocusTakerBounds(Document&);

}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_CORE_HTML_DOMICILE_DOMICILE_FOCUS_POLICY_H_
