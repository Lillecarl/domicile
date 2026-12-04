// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_desk_focus.h"

#include <map>
#include <memory>
#include <optional>
#include <utility>
#include <vector>

#include "base/check.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/task/bind_post_task.h"
#include "components/domicile/browser/control_channel.h"
#include "components/domicile/browser/desk_focus.h"
#include "components/domicile/browser/desk_lock.h"
#include "components/domicile/browser/shortcut_registry.h"
#include "components/domicile/mojom/shell_focus.mojom.h"
#include "content/public/browser/browser_task_traits.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/domicile_focus_owner.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/rect_f.h"

namespace domicile {
namespace {

class ShellPageFocus : public content::DomicileFocusOwner,
                       public mojom::ShellFocus {
 public:
  explicit ShellPageFocus(content::WebContents* page) : page_(page) {
    desk_.SetLocked(DeskLock::IsLocked());
  }

  void SetLocked(bool locked) {
    desk_.SetLocked(locked);
    if (locked) {
      content::FocusDomicileShellPage(page_);
    }
  }

  void Bind(mojo::PendingReceiver<mojom::ShellFocus> receiver) {
    // A new document: the old one's regions are gone with it.
    receiver_.reset();
    desk_.SetTakesRegions({});
    receiver_.Bind(std::move(receiver));
    receiver_.set_disconnect_handler(base::BindOnce(
        &DeskFocus::SetTakesRegions, base::Unretained(&desk_),
        std::vector<gfx::RectF>()));
  }

  // mojom::ShellFocus:
  void SetTakesRegions(const std::vector<gfx::RectF>& regions) override {
    desk_.SetTakesRegions(regions);
  }

  // content::DomicileFocusOwner:
  void PressStarted() override { desk_.PressStarted(); }

  bool PressLanded(content::WebContents* landed,
                   const gfx::PointF& at) override {
    const DeskFocus::Landed where =
        landed == nullptr ? DeskFocus::Landed::kNowhere
        : landed == page_ ? DeskFocus::Landed::kShell
                          : DeskFocus::Landed::kGuest;
    DeskFocus::Landing landing = desk_.PressLanded(
        where, where == DeskFocus::Landed::kShell ? desk_.ShellPolicyAt(at)
                                                  : DeskFocus::Policy::kTakes);
    CHECK(released_.empty());
    released_ = std::move(landing.released);
    return landing.focuses;
  }

  void PressFinished() override {
    std::vector<DeskFocus::KeyId> released = std::move(released_);
    released_.clear();
    for (DeskFocus::KeyId key : released) {
      auto found = held_.find(key);
      CHECK(found != held_.end());
      base::OnceClosure send = std::move(found->second);
      held_.erase(found);
      std::move(send).Run();
    }
  }

  bool KeyMustWait() override {
    const DeskFocus::KeyId key = next_key_++;
    if (desk_.Key(key)) {
      return false;
    }
    waiting_key_ = key;
    return true;
  }

  void HoldKey(base::OnceClosure send) override {
    CHECK(waiting_key_.has_value());
    held_.emplace(*waiting_key_, std::move(send));
    waiting_key_.reset();
  }

 private:
  const raw_ptr<content::WebContents> page_;
  DeskFocus desk_;
  mojo::Receiver<mojom::ShellFocus> receiver_{this};
  DeskFocus::KeyId next_key_ = 1;
  // The key `KeyMustWait` just held, until `HoldKey` hands it over.
  std::optional<DeskFocus::KeyId> waiting_key_;
  std::map<DeskFocus::KeyId, base::OnceClosure> held_;
  // The keys the press that just landed released, sent at PressFinished.
  std::vector<DeskFocus::KeyId> released_;
};

void ShellPageLocked(const Page& page, bool locked) {
  content::RenderFrameHost* frame =
      content::RenderFrameHost::FromID(page.process, page.frame);
  if (frame == nullptr) {
    return;
  }
  content::WebContents* contents =
      content::WebContents::FromRenderFrameHost(frame);
  OwnShellPageFocus(contents);
  // Only this file sets the owner, and only to a ShellPageFocus.
  static_cast<ShellPageFocus*>(content::GetDomicileFocusOwner(contents))
      ->SetLocked(locked);
}

}  // namespace

void OwnShellPageFocus(content::WebContents* contents) {
  if (content::GetDomicileFocusOwner(contents) != nullptr) {
    return;
  }
  content::SetDomicileFocusOwner(contents,
                                 std::make_unique<ShellPageFocus>(contents));
}

void BindShellFocus(content::RenderFrameHost* frame,
                    mojo::PendingReceiver<mojom::ShellFocus> receiver) {
  content::WebContents* contents =
      content::WebContents::FromRenderFrameHost(frame);
  OwnShellPageFocus(contents);
  // Only this file sets the owner, and only to a ShellPageFocus.
  static_cast<ShellPageFocus*>(content::GetDomicileFocusOwner(contents))
      ->Bind(std::move(receiver));
}

void StartDeskFocus() {
  SetDeskLockedSink(base::BindPostTask(content::GetUIThreadTaskRunner({}),
                                       base::BindRepeating(&ShellPageLocked)));
}

}  // namespace domicile
