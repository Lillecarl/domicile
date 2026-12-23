// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/engine/surface_frames.h"

#include <algorithm>
#include <iterator>

#include "ui/gfx/presentation_feedback.h"

namespace domicile {

SurfaceFrames::Unanswered::Unanswered() = default;
SurfaceFrames::Unanswered::Unanswered(const Unanswered&) = default;
SurfaceFrames::Unanswered& SurfaceFrames::Unanswered::operator=(
    const Unanswered&) = default;
SurfaceFrames::Unanswered::~Unanswered() = default;

SurfaceFrames::SurfaceFrames() = default;

SurfaceFrames::~SurfaceFrames() = default;

uint64_t SurfaceFrames::Sent(uint32_t frame_token) {
  const uint64_t number = ++last_;
  Await(frame_token, number);
  return number;
}

void SurfaceFrames::Redrawn(uint32_t frame_token) {
  Await(frame_token, kRedrawn);
}

uint64_t SurfaceFrames::Dropped() {
  return ++last_;
}

std::optional<uint64_t> SurfaceFrames::Acked() {
  if (unacked_.empty()) {
    return std::nullopt;
  }
  const uint64_t number = unacked_.front();
  unacked_.pop_front();
  return number;
}

std::optional<uint64_t> SurfaceFrames::Presented(uint32_t frame_token) {
  newest_reported_ = std::max(newest_reported_, frame_token);
  auto iter = unpresented_.find(frame_token);
  if (iter == unpresented_.end()) {
    return std::nullopt;
  }
  const uint64_t number = iter->second;
  unpresented_.erase(iter);
  if (number == kRedrawn) {
    return std::nullopt;
  }
  return number;
}

size_t SurfaceFrames::InViz() const {
  return static_cast<size_t>(std::distance(
      unpresented_.upper_bound(newest_reported_), unpresented_.end()));
}

SurfaceFrames::Unanswered SurfaceFrames::Lost() {
  Unanswered unanswered;
  for (const uint64_t number : unacked_) {
    if (number != kRedrawn) {
      unanswered.unacked.push_back(number);
    }
  }
  for (const auto& [token, number] : unpresented_) {
    if (number != kRedrawn) {
      unanswered.unpresented.push_back(number);
    }
  }
  unacked_.clear();
  unpresented_.clear();
  return unanswered;
}

void SurfaceFrames::Await(uint32_t frame_token, uint64_t number) {
  unacked_.push_back(number);
  unpresented_[frame_token] = number;
  if (unpresented_.size() > kMostUnpresented) {
    unpresented_.erase(unpresented_.begin());
  }
}

uint32_t PresentedFlagsOf(uint32_t feedback_flags) {
  if (feedback_flags & gfx::PresentationFeedback::kFailure) {
    return DOMICILE_PRESENTED_DISCARDED;
  }
  uint32_t flags = 0;
  if (feedback_flags & gfx::PresentationFeedback::kVSync) {
    flags |= DOMICILE_PRESENTED_VSYNC;
  }
  if (feedback_flags & gfx::PresentationFeedback::kHWClock) {
    flags |= DOMICILE_PRESENTED_HW_CLOCK;
  }
  if (feedback_flags & gfx::PresentationFeedback::kHWCompletion) {
    flags |= DOMICILE_PRESENTED_HW_COMPLETION;
  }
  if (feedback_flags & gfx::PresentationFeedback::kZeroCopy) {
    flags |= DOMICILE_PRESENTED_ZERO_COPY;
  }
  return flags;
}

}  // namespace domicile
