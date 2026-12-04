// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef CONTENT_PUBLIC_BROWSER_DOMICILE_FOCUS_OWNER_H_
#define CONTENT_PUBLIC_BROWSER_DOMICILE_FOCUS_OWNER_H_

#include <memory>

#include "base/functional/callback_forward.h"
#include "content/common/content_export.h"

namespace gfx {
class PointF;
}  // namespace gfx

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

  // A press (mouse down, touch start, tap) began targeting.
  virtual void PressStarted() = 0;

  // The oldest press that began targeting landed in `landed` at `at`, in its
  // view's coordinates, or found nothing (`landed` null). Returns whether
  // content focuses `landed`. Content then calls `PressFinished`.
  virtual bool PressLanded(WebContents* landed, const gfx::PointF& at) = 0;

  // The focus moved, or did not. Keys that waited on the press go now.
  virtual void PressFinished() = 0;

  // Whether a key arriving now must wait for a press still targeting. If so,
  // content calls `HoldKey` with it next.
  virtual bool KeyMustWait() = 0;

  // Keeps `send`, a key that must wait, and runs it once the presses ahead
  // of it finished. Keys run in the order they were held.
  virtual void HoldKey(base::OnceClosure send) = 0;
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

}  // namespace content

#endif  // CONTENT_PUBLIC_BROWSER_DOMICILE_FOCUS_OWNER_H_
