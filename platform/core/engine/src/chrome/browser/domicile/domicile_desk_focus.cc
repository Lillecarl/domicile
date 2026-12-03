// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_desk_focus.h"

#include <map>
#include <memory>
#include <optional>
#include <utility>
#include <vector>

#include "base/check.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "components/domicile/browser/desk_focus.h"
#include "content/public/browser/domicile_focus_owner.h"
#include "content/public/browser/web_contents.h"
#include "ui/gfx/geometry/point_f.h"

namespace domicile {
namespace {

class ShellPageFocus : public content::DomicileFocusOwner {
 public:
  explicit ShellPageFocus(content::WebContents* page) : page_(page) {}

  // content::DomicileFocusOwner:
  void PressStarted() override { desk_.PressStarted(); }

  bool PressLanded(content::WebContents* landed,
                   const gfx::PointF& at) override {
    const DeskFocus::Landed where =
        landed == nullptr ? DeskFocus::Landed::kNowhere
        : landed == page_ ? DeskFocus::Landed::kShell
                          : DeskFocus::Landed::kGuest;
    DeskFocus::Landing landing =
        desk_.PressLanded(where, DeskFocus::Policy::kTakes);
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
  DeskFocus::KeyId next_key_ = 1;
  // The key `KeyMustWait` just held, until `HoldKey` hands it over.
  std::optional<DeskFocus::KeyId> waiting_key_;
  std::map<DeskFocus::KeyId, base::OnceClosure> held_;
  // The keys the press that just landed released, sent at PressFinished.
  std::vector<DeskFocus::KeyId> released_;
};

}  // namespace

void OwnShellPageFocus(content::WebContents* contents) {
  if (content::GetDomicileFocusOwner(contents) != nullptr) {
    return;
  }
  content::SetDomicileFocusOwner(contents,
                                 std::make_unique<ShellPageFocus>(contents));
}

}  // namespace domicile
