// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "ui/events/ozone/evdev/domicile/fling_tracker.h"

namespace ui {

namespace {

// Chrome on Wayland's estimator (`WaylandEventSource::ComputeFlingVelocity`):
// the fingers' speed over their last three reports, so the glide carries the
// speed they lifted at, not an average of the drag before it.
constexpr size_t kSamples = 3;
// Fingers still this long before lifting were placing the page, not flicking.
// Chrome on Wayland's `kFlingStartTimeoutMs`.
constexpr base::TimeDelta kRestBeforeLift = base::Milliseconds(200);

}  // namespace

FlingTracker::FlingTracker() = default;

FlingTracker::~FlingTracker() = default;

void FlingTracker::Scroll(const gfx::Vector2dF& delta, base::TimeTicks time) {
  samples_.push_back({delta, time});
  if (samples_.size() > kSamples) {
    samples_.pop_front();
  }
}

gfx::Vector2dF FlingTracker::Release(base::TimeTicks time) {
  if (samples_.size() < 2 || samples_.front().time == samples_.back().time ||
      time - samples_.back().time > kRestBeforeLift) {
    samples_.clear();
    return gfx::Vector2dF();
  }
  // The least-squares slope of the fingers' position against time. Each
  // sample is where the fingers were at its report; the first one's distance
  // was covered before the window, so positions start from it.
  const base::TimeTicks origin = samples_.front().time;
  const double count = samples_.size();
  double t_sum = 0;
  double tt_sum = 0;
  double x = 0;
  double y = 0;
  double x_sum = 0;
  double y_sum = 0;
  double tx_sum = 0;
  double ty_sum = 0;
  for (size_t i = 0; i < samples_.size(); ++i) {
    if (i > 0) {
      x += samples_[i].delta.x();
      y += samples_[i].delta.y();
    }
    const double t = (samples_[i].time - origin).InSecondsF();
    t_sum += t;
    tt_sum += t * t;
    x_sum += x;
    y_sum += y;
    tx_sum += t * x;
    ty_sum += t * y;
  }
  samples_.clear();
  const double det = count * tt_sum - t_sum * t_sum;
  return gfx::Vector2dF((count * tx_sum - t_sum * x_sum) / det,
                        (count * ty_sum - t_sum * y_sum) / det);
}

}  // namespace ui
