// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef CONTENT_BROWSER_DOMICILE_DOMICILE_FOCUS_OWNER_H_
#define CONTENT_BROWSER_DOMICILE_DOMICILE_FOCUS_OWNER_H_

#include <memory>

#include "components/input/render_widget_host_view_input.h"
#include "content/public/browser/domicile_focus_owner.h"

namespace content {

class RenderWidgetHostImpl;

// The owner of the focus of the page `widget` is in, through every outer
// WebContents, or null. See SetDomicileFocusOwner.
DomicileFocusOwner* DomicileFocusOwnerFor(RenderWidgetHostImpl* widget);

// A press that began targeting on `root`, the view of a page with an owner of
// its focus, or null for a page without one. On landing it asks the owner and
// focuses the WebContents the press landed in if the owner says so; when it
// goes, the keys that waited on it go.
std::unique_ptr<input::RenderWidgetHostViewInput::DomicilePressTicket>
StartDomicilePress(RenderWidgetHostImpl* root);

}  // namespace content

#endif  // CONTENT_BROWSER_DOMICILE_DOMICILE_FOCUS_OWNER_H_
