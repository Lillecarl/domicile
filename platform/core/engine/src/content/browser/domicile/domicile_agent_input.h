// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef CONTENT_BROWSER_DOMICILE_DOMICILE_AGENT_INPUT_H_
#define CONTENT_BROWSER_DOMICILE_DOMICILE_AGENT_INPUT_H_

#include "third_party/blink/public/common/page/drag_operation.h"

namespace content {

class RenderWidgetHostImpl;
class WebContents;
struct DropData;

// Whether //chrome's agent seats take the drag `source` starts, instead of
// the platform. RenderWidgetHostImpl::StartDragging asks. See
// content/public/browser/domicile_agent_input.h.
bool DomicileTakesDrag(RenderWidgetHostImpl* source,
                       const DropData& data,
                       blink::DragOperationsMask allowed);

// Whether popup `popup`, such as a <select>'s list, opened for an agent's
// input rather than the user's: //chrome's DomicileAgentsPopupTest answers
// for the page that opened it. RenderWidgetHostViewAura::InitAsPopup asks, and
// an agent's popup grabs none of the user's input.
bool DomicileIsAgentsPopup(RenderWidgetHostImpl* popup);

// Whether an agent's input, not the user's, last drove `page`: //chrome's
// DomicileAgentsPopupTest answers. WebContentsImpl::ShowCreatedWidget asks,
// as an agent's page opens its popup from a frame tree the user's focus is
// not in.
bool DomicileAgentDroveLast(WebContents* page);

// Whether popup `popup` opens in a page nobody sees: //chrome's
// DomicileUnseenPageTest answers for the page that opened it.
// RenderWidgetHostViewAura::InitAsPopup asks, and does not draw it.
bool DomicileIsUnseenPopup(RenderWidgetHostImpl* popup);

}  // namespace content

#endif  // CONTENT_BROWSER_DOMICILE_DOMICILE_AGENT_INPUT_H_
