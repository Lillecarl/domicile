// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "third_party/blink/renderer/modules/domicile/domicile_focus_regions.h"

#include <utility>

#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"
#include "third_party/blink/public/platform/task_type.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/dom/document_lifecycle.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_focus_policy.h"
#include "third_party/blink/renderer/platform/widget/frame_widget.h"
#include "ui/gfx/geometry/rect.h"

namespace blink {

DomicileFocusRegions::DomicileFocusRegions(LocalDOMWindow& window)
    : window_(&window), browser_(&window) {}

void DomicileFocusRegions::Start() {
  LocalFrame* frame = window_->GetFrame();
  if (browser_.is_bound() || !frame || !frame->View() ||
      !DomicileFocusPolicyApplies(*frame)) {
    return;
  }
  window_->GetBrowserInterfaceBroker().GetInterface(
      browser_.BindNewPipeAndPassReceiver(
          window_->GetTaskRunner(TaskType::kInternalDefault)));
  frame->View()->RegisterForLifecycleNotifications(this);
}

void DomicileFocusRegions::DidFinishLifecycleUpdate(const LocalFrameView& view) {
  LocalFrame& frame = view.GetFrame();
  Document* document = frame.GetDocument();
  FrameWidget* widget = frame.GetWidgetForLocalRoot();
  if (!browser_.is_bound() || !document || !widget ||
      document->Lifecycle().GetState() < DocumentLifecycle::kPrePaintClean) {
    return;
  }
  Vector<gfx::RectF> regions;
  for (const gfx::Rect& bounds : DomicileFocusTakerBounds(*document)) {
    regions.push_back(widget->BlinkSpaceToDIPs(gfx::RectF(bounds)));
  }
  if (sent_ == regions) {
    return;
  }
  sent_ = regions;
  browser_->SetTakesRegions(std::move(regions));
}

void DomicileFocusRegions::Trace(Visitor* visitor) const {
  visitor->Trace(window_);
  visitor->Trace(browser_);
  LocalFrameView::LifecycleNotificationObserver::Trace(visitor);
}

}  // namespace blink
