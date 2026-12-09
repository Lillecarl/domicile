// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef CONTENT_PUBLIC_BROWSER_DOMICILE_FOCUS_OWNER_H_
#define CONTENT_PUBLIC_BROWSER_DOMICILE_FOCUS_OWNER_H_

#include <stdint.h>

#include <memory>
#include <string>

#include "base/functional/callback_forward.h"
#include "components/input/native_web_keyboard_event.h"
#include "content/common/content_export.h"

namespace content {

class WebContents;

// Decides, for a page and every WebContents inside it, whether a press moves
// the focus, and when a key may go. Domicile's desk page has one.
//
// Upstream, every press focuses the WebContents it lands in, and keys go to
// the focused WebContents as they arrive. A key can overtake a press whose
// target the renderer still has to find, and a press on the desk's own chrome
// takes the focus from the page the person types in. With an owner, content
// asks it instead, in input order, on the UI thread.
class CONTENT_EXPORT DomicileFocusOwner {
 public:
  virtual ~DomicileFocusOwner() = default;

  // A press (mouse down, touch start, tap) began targeting. Returns its id,
  // which content passes to `PressLanded`.
  virtual uint64_t PressStarted() = 0;

  // Press `press` landed in `landed`, or found nothing (`landed` null).
  // Presses may land out of order: a tap lands at once, while an earlier
  // press waits on a renderer's hit test. `focus` moves the focus to the
  // widget it landed in; the owner runs it once the press settles and takes
  // the focus. Returns
  // a number, never 0, when the press settles only once that widget's renderer
  // has handled it: content puts the number on the press, and reports
  // `PressAnswered` and `PressAcked` for it. Returns 0 when it needs nothing
  // more. Content calls `PressFinished` once the press went to its widget.
  virtual uint64_t PressLanded(uint64_t press,
                               WebContents* landed,
                               base::OnceClosure focus) = 0;

  // The press that landed last went to its widget, or was dropped. Keys that
  // waited on presses that settled while it landed go now, after it.
  virtual void PressFinished() = 0;

  // The renderer handled press `press` and said what it did: whether it took
  // the focus, and the window whose keys it is for, or empty.
  virtual void PressAnswered(uint64_t press,
                             bool takes,
                             const std::string& window) = 0;

  // Press `press` was acknowledged, answered or not. Exactly once for every
  // number `PressLanded` returned. A press with no answer keeps the focus.
  virtual void PressAcked(uint64_t press) = 0;

  // Whether a key arriving now must wait for a press still settling. If so,
  // content calls `HoldKey` with it next.
  virtual bool KeyMustWait() = 0;

  // Keeps `send`, a key that must wait, and runs it once the presses ahead
  // of it settled. Keys run in the order they were held.
  virtual void HoldKey(base::OnceClosure send) = 0;

  // A key is about to go to the focused widget, after any wait. True if the
  // owner took it: it went to a native window, or nowhere. Content then drops
  // it.
  virtual bool TakeKey(const input::NativeWebKeyboardEvent& event) = 0;

  // The newest serial given to any input on the desk: the presses and keys
  // before an input that arrives now. A hover carries it, so an ask its
  // handlers make is not refused as older than a click on another page.
  virtual uint64_t InputSerial() = 0;
};

// Gives the page `contents`, an outermost WebContents, an owner of its focus,
// which lives as long as `contents`. Once: a second call is a bug.
CONTENT_EXPORT void SetDomicileFocusOwner(
    WebContents* contents,
    std::unique_ptr<DomicileFocusOwner> owner);

// The owner `contents` was given, or null.
CONTENT_EXPORT DomicileFocusOwner* GetDomicileFocusOwner(
    WebContents* contents);

// Focuses `page`, an outermost WebContents, itself rather than a page inside
// it, as a press on it that takes the focus does: its keys go to its own
// renderer from the next one on.
CONTENT_EXPORT void FocusDomicileShellPage(WebContents* page);

// Whether the browser holds input for `page`'s own renderer that it has not
// had acknowledged: a wheel, a touch or a gesture in flight, or waiting in its
// queue for the one before it. `page` is an outermost WebContents.
CONTENT_EXPORT bool DomicileInputPending(WebContents* page);

// Asks `page`'s own renderer to say `mark` on its channel to the browser once
// it handled every input sent before this. See
// blink.mojom.WidgetInputHandler.DomicileInputMark.
CONTENT_EXPORT void DomicileRequestInputMark(WebContents* page, uint64_t mark);

// Runs `done` once the browser handled every message `page`'s main frame sent
// on its IPC channel before now. The shell says on its own channel that it
// handled an event, but a <webview> it focused for that event tells the
// browser on the frame's channel, and the first can overtake the second.
CONTENT_EXPORT void DomicileAfterFrameMessages(WebContents* page,
                                               base::OnceClosure done);

}  // namespace content

#endif  // CONTENT_PUBLIC_BROWSER_DOMICILE_FOCUS_OWNER_H_
