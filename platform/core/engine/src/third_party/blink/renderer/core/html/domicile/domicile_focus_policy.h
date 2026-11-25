// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef THIRD_PARTY_BLINK_RENDERER_CORE_HTML_DOMICILE_DOMICILE_FOCUS_POLICY_H_
#define THIRD_PARTY_BLINK_RENDERER_CORE_HTML_DOMICILE_DOMICILE_FOCUS_POLICY_H_

#include "third_party/blink/renderer/core/core_export.h"
#include "third_party/blink/renderer/platform/wtf/text/wtf_string.h"

namespace blink {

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
// The browser does not guess: it waits for this document's answer, which
// rides on the press's ack (`DomicileAnswerPress`), and holds the keys typed
// after the press until then. So what is drawn on top decides, as Blink's own
// hit test sees it.

// True where presses follow these rules: in the shell's own document.
CORE_EXPORT bool DomicileFocusPolicyApplies(const LocalFrame&);

// The element at or above `node`, in the flat tree, that a press on `node`
// gives the focus to, or null if the press keeps it.
CORE_EXPORT Element* DomicileFocusTaker(Node* node);

// Tells the browser, on the ack of the press `frame` is handling, what the
// press did: whether it took the focus and, for an `<app>`, which window gets
// the keys (empty for none). The first answer for a press counts: an `<app>`
// answers from its `pointerdown`, before Blink's own focus step. A tap on an
// `<app>` answers what the shell said at its touch's start. A press that gives
// no answer, such as one whose `mousedown` the shell cancelled, keeps the
// focus.
CORE_EXPORT void DomicileAnswerPress(LocalFrame& frame,
                                     bool takes,
                                     const String& window);

// The answer for a press that `taker`, from `DomicileFocusTaker`, took, or
// that nothing took.
CORE_EXPORT void DomicileAnswerPress(LocalFrame& frame, Element* taker);

}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_CORE_HTML_DOMICILE_DOMICILE_FOCUS_POLICY_H_
