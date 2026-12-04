// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_desk_focus.h"

#include <algorithm>
#include <deque>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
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
#include "content/public/browser/browser_task_traits.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/domicile_focus_owner.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"

namespace domicile {
namespace {

class ShellPageFocus : public content::DomicileFocusOwner,
                       public content::WebContentsObserver {
 public:
  explicit ShellPageFocus(content::WebContents* page)
      : content::WebContentsObserver(page), page_(page) {
    desk_.SetLocked(DeskLock::IsLocked());
  }

  void SetLocked(bool locked) {
    desk_.SetLocked(locked);
    if (locked) {
      content::FocusDomicileShellPage(page_);
    }
  }

  // content::DomicileFocusOwner:
  void PressStarted() override { desk_.PressStarted(); }

  uint64_t PressLanded(content::WebContents* landed,
                       base::OnceClosure focus) override {
    const DeskFocus::Landed where =
        landed == nullptr ? DeskFocus::Landed::kNowhere
        : landed == page_ ? DeskFocus::Landed::kShell
                          : DeskFocus::Landed::kGuest;
    focuses_.push_back(std::move(focus));
    uint64_t number = 0;
    if (where == DeskFocus::Landed::kShell) {
      number = next_press_++;
      answering_.push_back(number);
    }
    landing_ = true;
    Settle(desk_.PressLanded(where));
    landing_ = false;
    return number;
  }

  void PressFinished() override {
    std::vector<DeskFocus::KeyId> released = std::move(after_landing_);
    after_landing_.clear();
    Send(released);
  }

  void PressAnswered(uint64_t press,
                     bool takes,
                     const std::string& window) override {
    // Only the shell's own renderer answers, and only for a press on it.
    if (std::ranges::find(answering_, press) == answering_.end()) {
      return;
    }
    answers_[press] = DeskFocus::ShellAnswer{.takes = takes, .window = window};
  }

  void PressAcked(uint64_t press) override {
    if (std::ranges::find(answering_, press) == answering_.end()) {
      return;
    }
    acked_.insert(press);
    // A mouse press and a touch can be acknowledged out of order; they settle
    // in the order they were pressed.
    while (!answering_.empty() && acked_.contains(answering_.front())) {
      const uint64_t number = answering_.front();
      answering_.pop_front();
      acked_.erase(number);
      DeskFocus::ShellAnswer answer;
      if (auto found = answers_.find(number); found != answers_.end()) {
        answer = std::move(found->second);
        answers_.erase(found);
      }
      Settle(desk_.PressAnswered(std::move(answer)));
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

  // content::WebContentsObserver: a shell renderer that went away, or a shell
  // document that replaced the one pressed, answers nothing more. The presses
  // waiting on it settle unanswered, so no key waits for them forever.
  void PrimaryMainFrameRenderProcessGone(
      base::TerminationStatus status) override {
    AckAllAnswering();
  }

  void RenderFrameHostChanged(content::RenderFrameHost* old_host,
                              content::RenderFrameHost* new_host) override {
    if (new_host && new_host->IsInPrimaryMainFrame()) {
      AckAllAnswering();
    }
  }

 private:
  void AckAllAnswering() {
    const std::deque<uint64_t> waiting = answering_;
    for (uint64_t number : waiting) {
      PressAcked(number);
    }
  }

  void Settle(DeskFocus::Settled settled) {
    for (bool focuses : settled.focuses) {
      CHECK(!focuses_.empty());
      base::OnceClosure focus = std::move(focuses_.front());
      focuses_.pop_front();
      if (focuses) {
        std::move(focus).Run();
      }
    }
    // A press still landing goes to its widget after this returns, so keys it
    // released wait until PressFinished: they must not reach that renderer
    // before the press does.
    if (landing_) {
      after_landing_.insert(after_landing_.end(), settled.released.begin(),
                            settled.released.end());
      return;
    }
    Send(settled.released);
  }

  void Send(const std::vector<DeskFocus::KeyId>& released) {
    for (DeskFocus::KeyId key : released) {
      auto found = held_.find(key);
      CHECK(found != held_.end());
      base::OnceClosure send = std::move(found->second);
      held_.erase(found);
      std::move(send).Run();
    }
  }

  const raw_ptr<content::WebContents> page_;
  DeskFocus desk_;
  DeskFocus::KeyId next_key_ = 1;
  // The key `KeyMustWait` just held, until `HoldKey` hands it over.
  std::optional<DeskFocus::KeyId> waiting_key_;
  std::map<DeskFocus::KeyId, base::OnceClosure> held_;
  // How to focus where each unsettled press landed, in press order.
  std::deque<base::OnceClosure> focuses_;
  // The keys presses that settled during PressLanded released.
  std::vector<DeskFocus::KeyId> after_landing_;
  bool landing_ = false;
  uint64_t next_press_ = 1;
  // The presses on the shell that wait for its renderer, in press order, and
  // what is known of them.
  std::deque<uint64_t> answering_;
  std::map<uint64_t, DeskFocus::ShellAnswer> answers_;
  std::set<uint64_t> acked_;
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

void StartDeskFocus() {
  SetDeskLockedSink(base::BindPostTask(content::GetUIThreadTaskRunner({}),
                                       base::BindRepeating(&ShellPageLocked)));
}

}  // namespace domicile
