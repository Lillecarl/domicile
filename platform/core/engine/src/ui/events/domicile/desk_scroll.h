// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef UI_EVENTS_DOMICILE_DESK_SCROLL_H_
#define UI_EVENTS_DOMICILE_DESK_SCROLL_H_

#include <vector>

namespace ui {

// Whether a wheel or two-finger scroll magnifies the desk, and the steps of
// the pinch it does it with.
//
// One pinch lasts the whole scroll. Chromium animates a page back to 1x when a
// touchpad pinch ends below 1.05x, so a pinch per event zooms back between
// events.
class DeskScroll {
 public:
  enum class Phase { kBegan, kChanged, kEnded };
  enum class Step { kBegin, kUpdate, kEnd };
  struct Answer {
    // The scroll is the desk's: no page or app sees the event.
    bool is_desks = false;
    // What to send the desk, in order.
    std::vector<Step> steps;
  };

  // A scroll begun with Meta held is the desk's until it ends. `moved` is
  // whether the event scrolls vertically.
  Answer Scroll(Phase phase, bool meta, bool moved) {
    Answer answer;
    if (phase == Phase::kBegan) {
      if (Interrupt()) {
        answer.steps.push_back(Step::kEnd);
      }
      is_desks_ = meta;
      zooming_ = meta;
      if (zooming_) {
        answer.steps.push_back(Step::kBegin);
      }
    }
    answer.is_desks = is_desks_;
    if (zooming_ && moved) {
      answer.steps.push_back(Step::kUpdate);
    }
    if (phase == Phase::kEnded) {
      if (Interrupt()) {
        answer.steps.push_back(Step::kEnd);
      }
      is_desks_ = false;
    }
    return answer;
  }

  // Another pinch begins. Returns whether the caller sends the desk this
  // scroll's end first. The rest of the scroll zooms nothing.
  bool Interrupt() {
    const bool was_zooming = zooming_;
    zooming_ = false;
    return was_zooming;
  }

 private:
  bool is_desks_ = false;
  bool zooming_ = false;
};

}  // namespace ui

#endif  // UI_EVENTS_DOMICILE_DESK_SCROLL_H_
