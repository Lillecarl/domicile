// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/unfocused_web_views.h"

#include <utility>

#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "content/public/browser/frame_rate_throttling.h"

namespace domicile {

// static
UnfocusedWebViews& UnfocusedWebViews::Get() {
  static base::NoDestructor<UnfocusedWebViews> web_views(
      base::BindRepeating(&content::UpdateThrottlingFrameSinks));
  return *web_views;
}

UnfocusedWebViews::UnfocusedWebViews(ThrottleFrames throttle)
    : throttle_(std::move(throttle)) {}

UnfocusedWebViews::~UnfocusedWebViews() = default;

void UnfocusedWebViews::Track(const void* web_view,
                              content::GlobalRenderFrameHostId main_frame,
                              const void* outer) {
  tracked_.insert_or_assign(web_view, Tracked{main_frame, outer});
  Update();
}

void UnfocusedWebViews::Untrack(const void* web_view) {
  // A later <webview> may take its address.
  focused_.erase(web_view);
  for (auto& [inner, tracked] : tracked_) {
    if (tracked.outer == web_view) {
      tracked.outer = nullptr;
    }
  }
  if (tracked_.erase(web_view) != 0) {
    Update();
  }
}

void UnfocusedWebViews::Focus(std::set<const void*> focused) {
  focused_ = {focused.begin(), focused.end()};
  Update();
}

void UnfocusedWebViews::Start(base::TimeDelta interval) {
  interval_ = interval;
  Update();
}

void UnfocusedWebViews::Stop() {
  interval_.reset();
  throttle_.Run({}, base::TimeDelta());
}

void UnfocusedWebViews::Update() {
  if (!interval_.has_value()) {
    return;
  }
  std::set<content::GlobalRenderFrameHostId> unfocused;
  for (const auto& [web_view, tracked] : tracked_) {
    if (!IsFocused(web_view)) {
      unfocused.insert(tracked.main_frame);
    }
  }
  throttle_.Run(unfocused, *interval_);
}

bool UnfocusedWebViews::IsFocused(const void* web_view) const {
  // Walks out through the <webview>s this one is in: at most an app's window.
  for (const void* at = web_view; at != nullptr;) {
    if (focused_.contains(at)) {
      return true;
    }
    const auto it = tracked_.find(at);
    at = it == tracked_.end() ? nullptr : it->second.outer.get();
  }
  return false;
}

}  // namespace domicile
