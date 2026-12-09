// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef CONTENT_BROWSER_DOMICILE_DOMICILE_FOCUS_OWNER_H_
#define CONTENT_BROWSER_DOMICILE_DOMICILE_FOCUS_OWNER_H_

#include <memory>

#include "base/functional/callback_forward.h"
#include "components/input/render_widget_host_view_input.h"
#include "content/public/browser/domicile_focus_owner.h"

namespace content {

class RenderWidgetHostImpl;

// The owner of the focus of the page `widget` is in, through every outer
// WebContents, or null. See SetDomicileFocusOwner.
DomicileFocusOwner* DomicileFocusOwnerFor(RenderWidgetHostImpl* widget);

// A press that began targeting on `root`, the view of a page with an owner of
// its focus, or null for a page without one. On landing it tells the owner,
// which focuses the WebContents the press landed in once it settles: at once,
// or for a press on the shell once its renderer acknowledged it.
std::unique_ptr<input::RenderWidgetHostViewInput::DomicilePressTicket>
StartDomicilePress(RenderWidgetHostImpl* root);

// The newest serial the owner of the page `root` is in gave an input, or 0
// for a page without one. Every input to the page carries it (ui::LatencyInfo
// ::domicile_serial), so the shell's asks count the inputs before it.
uint64_t DomicileInputSerial(RenderWidgetHostImpl* root);

// Whether a key arriving at `widget` now may go at once: nothing is ahead of
// it. If not, the caller hands the key to DomicileKeyInTurn next.
bool DomicileKeyGoesNow(RenderWidgetHostImpl* widget);

// Runs `send`, a key DomicileKeyGoesNow kept, in its turn: after the pointer
// events the page's targeter holds before it, and once the page's owner lets
// it go. Pointer events after it wait for it.
void DomicileKeyInTurn(RenderWidgetHostImpl* widget, base::OnceClosure send);

}  // namespace content

#endif  // CONTENT_BROWSER_DOMICILE_DOMICILE_FOCUS_OWNER_H_
