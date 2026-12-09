// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "content/browser/domicile/domicile_focus_owner.h"

#include <memory>
#include <utility>

#include "base/check.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/logging.h"
#include "base/memory/weak_ptr.h"
#include "base/supports_user_data.h"
#include "components/input/input_router.h"
#include "components/input/render_input_router.h"
#include "components/input/render_widget_host_input_event_router.h"
#include "content/browser/renderer_host/frame_tree.h"
#include "content/browser/renderer_host/frame_tree_node.h"
#include "content/browser/renderer_host/render_frame_host_impl.h"
#include "content/browser/renderer_host/render_widget_host_impl.h"
#include "content/browser/renderer_host/render_widget_host_view_base.h"
#include "content/browser/site_instance_group.h"
#include "content/browser/web_contents/web_contents_impl.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/point_f.h"

namespace content {
namespace {

const void* const kOwnerKey = &kOwnerKey;

struct OwnerData : base::SupportsUserData::Data {
  explicit OwnerData(std::unique_ptr<DomicileFocusOwner> owner)
      : owner(std::move(owner)) {}
  std::unique_ptr<DomicileFocusOwner> owner;
};

WebContentsImpl* ContentsOf(RenderWidgetHostImpl* widget) {
  return widget ? WebContentsImpl::FromRenderWidgetHostImpl(widget) : nullptr;
}

// Keys go to the focused WebContents' focused frame, or to the receiving
// widget, the shell's, while it has none. A page just focused has none until
// its renderer handles the press and reports the frame it focused, so a key the
// press released would reach the shell. This focuses the press's frame first,
// as that renderer is about to. That renderer is the source, so it is not told
// to focus: it does so itself when it handles the press, in Blink's order.
void FocusFrameOf(WebContentsImpl* contents, RenderWidgetHostImpl* widget) {
  FrameTree& tree = contents->GetPrimaryFrameTree();
  FrameTreeNode* focused = tree.GetFocusedFrame();
  if (focused &&
      focused->current_frame_host()->GetRenderWidgetHost() == widget) {
    return;
  }
  RenderFrameHostImpl* root = nullptr;
  contents->ForEachRenderFrameHostImpl([&](RenderFrameHostImpl* frame) {
    if (!root && frame->is_local_root() && frame->IsActive() &&
        frame->GetRenderWidgetHost() == widget) {
      root = frame;
    }
  });
  if (root) {
    tree.SetFocusedFrame(root->frame_tree_node(),
                         root->GetSiteInstance()->group());
  }
}

void FocusLanded(base::WeakPtr<WebContents> landed,
                 base::WeakPtr<RenderWidgetHostImpl> widget) {
  if (!landed || !widget) {
    return;
  }
  auto* contents = static_cast<WebContentsImpl*>(landed.get());
  // What OnInputEventPreDispatch does upstream for every press.
  contents->FocusOwningWebContents(widget.get());
  FocusFrameOf(contents, widget.get());
}

// Lands exactly once: on `Landed`, or as dropped when it goes unlanded, which
// every path out of the targeter that dispatches nothing does.
//
// A press the owner numbered waits for its widget's renderer. The number goes
// on the press as its widget's input router takes it (RenderInputRouter::
// SetDomicileNextPress), and rides to its ack. A press that never reached that
// router is acknowledged here, unanswered, so no key waits for it forever.
class Press : public input::RenderWidgetHostViewInput::DomicilePressTicket {
 public:
  Press(WebContents* page, uint64_t id)
      : page_(page->GetWeakPtr()), id_(id) {}

  ~Press() override {
    if (!landed_) {
      Land(nullptr, gfx::PointF());
    }
    DomicileFocusOwner* owner = Owner();
    if (number_ != 0 && owner) {
      const bool sent = widget_ && widget_->GetRenderInputRouter() &&
                        widget_->GetRenderInputRouter()
                                ->TakeDomicileNextPress() != number_;
      if (!sent) {
        owner->PressAcked(number_);
      }
    }
    if (owner) {
      owner->PressFinished();
    }
  }

  void Landed(input::RenderWidgetHostViewInput* target,
              const gfx::PointF& at) override {
    CHECK(!landed_);
    Land(target ? static_cast<RenderWidgetHostViewBase*>(target)->host()
                : nullptr,
         at);
  }

 private:
  DomicileFocusOwner* Owner() {
    return page_ ? GetDomicileFocusOwner(page_.get()) : nullptr;
  }

  void Land(RenderWidgetHostImpl* widget, const gfx::PointF& at) {
    landed_ = true;
    DomicileFocusOwner* owner = Owner();
    if (!owner) {
      return;
    }
    WebContentsImpl* landed = ContentsOf(widget);
    base::OnceClosure focus =
        landed ? base::BindOnce(&FocusLanded, landed->GetWeakPtr(),
                                widget->GetWeakPtr())
               : base::DoNothing();
    number_ = owner->PressLanded(id_, landed, std::move(focus));
    if (number_ == 0) {
      return;
    }
    CHECK(widget);
    widget_ = widget->GetWeakPtr();
    if (widget->GetRenderInputRouter()) {
      widget->GetRenderInputRouter()->SetDomicileNextPress(number_);
    }
  }

  base::WeakPtr<WebContents> page_;
  // What the owner called this press when it started.
  const uint64_t id_;
  bool landed_ = false;
  // What the owner numbered this press, or 0.
  uint64_t number_ = 0;
  base::WeakPtr<RenderWidgetHostImpl> widget_;
};

// The targeter of the page `widget` is in, which orders its pointer events.
input::RenderWidgetHostInputEventRouter* RouterOf(
    RenderWidgetHostImpl* widget) {
  WebContentsImpl* contents = ContentsOf(widget);
  return contents ? contents->GetOutermostWebContents()->GetInputEventRouter()
                  : nullptr;
}

// The owner keeps a key it said must wait. `done` lets the targeter's queue go
// on once the key went.
void HoldInOwner(base::WeakPtr<WebContents> page,
                 base::OnceClosure send,
                 base::OnceClosure done) {
  base::OnceClosure go = base::BindOnce(
      [](base::OnceClosure send, base::OnceClosure done) {
        std::move(send).Run();
        std::move(done).Run();
      },
      std::move(send), std::move(done));
  DomicileFocusOwner* owner =
      page ? GetDomicileFocusOwner(page.get()) : nullptr;
  if (!owner) {
    std::move(go).Run();
    return;
  }
  owner->HoldKey(std::move(go));
}

// A key's turn in the targeter's queue came.
void RunKeyInTurn(base::WeakPtr<WebContents> page,
                  base::OnceClosure send,
                  base::OnceClosure done) {
  DomicileFocusOwner* owner =
      page ? GetDomicileFocusOwner(page.get()) : nullptr;
  if (!owner || !owner->KeyMustWait()) {
    std::move(send).Run();
    std::move(done).Run();
    return;
  }
  HoldInOwner(page, std::move(send), std::move(done));
}

input::RenderInputRouter* ShellInputRouter(WebContents* page) {
  RenderWidgetHostImpl* widget = static_cast<WebContentsImpl*>(page)
                                     ->GetPrimaryMainFrame()
                                     ->GetRenderWidgetHost();
  return widget ? widget->GetRenderInputRouter() : nullptr;
}

}  // namespace

void SetDomicileFocusOwner(WebContents* contents,
                           std::unique_ptr<DomicileFocusOwner> owner) {
  CHECK(contents);
  CHECK(owner);
  CHECK(!static_cast<WebContentsImpl*>(contents)->GetOuterWebContents());
  CHECK(!contents->GetUserData(kOwnerKey));
  contents->SetUserData(kOwnerKey,
                        std::make_unique<OwnerData>(std::move(owner)));
}

DomicileFocusOwner* GetDomicileFocusOwner(WebContents* contents) {
  auto* data = static_cast<OwnerData*>(contents->GetUserData(kOwnerKey));
  return data ? data->owner.get() : nullptr;
}

void FocusDomicileShellPage(WebContents* page) {
  auto* contents = static_cast<WebContentsImpl*>(page);
  CHECK(!contents->GetOuterWebContents());
  RenderWidgetHostImpl* widget =
      contents->GetPrimaryMainFrame()->GetRenderWidgetHost();
  contents->FocusOwningWebContents(widget);
  FocusFrameOf(contents, widget);
}

DomicileFocusOwner* DomicileFocusOwnerFor(RenderWidgetHostImpl* widget) {
  WebContentsImpl* contents = ContentsOf(widget);
  return contents ? GetDomicileFocusOwner(contents->GetOutermostWebContents())
                  : nullptr;
}

std::unique_ptr<input::RenderWidgetHostViewInput::DomicilePressTicket>
StartDomicilePress(RenderWidgetHostImpl* root) {
  // An agent's press into a browser window leaves the user's focus alone
  // (patch 0276).
  WebContentsImpl* contents = ContentsOf(root);
  if (!contents || root->dispatch_keeps_focus()) {
    return nullptr;
  }
  WebContents* page = contents->GetOutermostWebContents();
  DomicileFocusOwner* owner = GetDomicileFocusOwner(page);
  if (!owner) {
    return nullptr;
  }
  return std::make_unique<Press>(page, owner->PressStarted());
}

uint64_t DomicileInputSerial(RenderWidgetHostImpl* root) {
  DomicileFocusOwner* owner = DomicileFocusOwnerFor(root);
  return owner ? owner->InputSerial() : 0;
}

// A key that finds the targeter busy waits in its queue, and asks the owner
// only in its turn, so the owner hears of the presses before it first.
bool DomicileKeyGoesNow(RenderWidgetHostImpl* widget) {
  DomicileFocusOwner* owner = DomicileFocusOwnerFor(widget);
  if (!owner) {
    return true;
  }
  input::RenderWidgetHostInputEventRouter* router = RouterOf(widget);
  if (router && router->HasEventsPendingDispatch()) {
    return false;
  }
  return !owner->KeyMustWait();
}

void DomicileKeyInTurn(RenderWidgetHostImpl* widget, base::OnceClosure send) {
  WebContentsImpl* contents = ContentsOf(widget);
  CHECK(contents);
  base::WeakPtr<WebContents> page =
      contents->GetOutermostWebContents()->GetWeakPtr();
  input::RenderWidgetHostInputEventRouter* router = RouterOf(widget);
  if (!router) {
    HoldInOwner(page, std::move(send), base::DoNothing());
  } else if (router->HasEventsPendingDispatch()) {
    // The focus guards read this line: it proves a key raced a press the
    // targeter still held.
    VLOG(1) << "domicile: a key waits for the pointer input before it";
    router->DomicileFence(
        base::BindOnce(&RunKeyInTurn, page, std::move(send)));
  } else {
    // DomicileKeyGoesNow asked the owner, which keeps the key. The fence runs
    // at once, and holds the pointer events after it until the key goes.
    router->DomicileFence(
        base::BindOnce(&HoldInOwner, page, std::move(send)));
  }
}

bool DomicileInputPending(WebContents* page) {
  input::RenderInputRouter* router = ShellInputRouter(page);
  return router && router->input_router() &&
         router->input_router()->HasPendingEvents();
}

void DomicileAfterFrameMessages(WebContents* page, base::OnceClosure done) {
  auto* frame = static_cast<RenderFrameHostImpl*>(page->GetPrimaryMainFrame());
  if (!frame->IsRenderFrameLive()) {
    std::move(done).Run();
    return;
  }
  // Any cheap call with a reply: the reply comes on the same associated
  // channel, after every message the renderer sent on it first. A renderer
  // that goes away still lets the waiting lines go.
  frame->GetAssociatedLocalFrame()->GetScrollPosition(
      mojo::WrapCallbackWithDefaultInvokeIfNotRun(
          base::BindOnce([](base::OnceClosure done,
                            const gfx::Point&) { std::move(done).Run(); },
                         std::move(done)),
          gfx::Point()));
}

void DomicileRequestInputMark(WebContents* page, uint64_t mark) {
  input::RenderInputRouter* router = ShellInputRouter(page);
  if (router && router->GetWidgetInputHandler()) {
    router->GetWidgetInputHandler()->DomicileInputMark(mark);
  }
}

}  // namespace content
