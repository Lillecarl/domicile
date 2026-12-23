// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_gestures.h"

#include <algorithm>
#include <utility>

#include "base/check.h"
#include "base/no_destructor.h"
#include "components/domicile/browser/desk_modifier_taps.h"

namespace domicile {

// static
DeskGestures& DeskGestures::Get() {
  static base::NoDestructor<DeskGestures> gestures;
  static const bool installed = [] {
    ui::NativeGestureSink::Set(gestures.get());
    return true;
  }();
  CHECK(installed);
  return *gestures;
}

DeskGestures::DeskGestures() = default;
DeskGestures::~DeskGestures() = default;

DeskGestures::ChannelId DeskGestures::AddChannel(Performed performed,
                                                 Performed unbound) {
  base::AutoLock held(lock_);
  const ChannelId id = next_id_++;
  channels_.push_back(
      Channel{id, std::move(performed), std::move(unbound), {}});
  return id;
}

void DeskGestures::RemoveChannel(ChannelId channel) {
  base::AutoLock held(lock_);
  std::erase_if(channels_, [channel](const Channel& registered) {
    return registered.id == channel;
  });
  if (owner_ && owner_->channel == channel) {
    owner_.reset();
  }
}

void DeskGestures::Grab(ChannelId channel, GestureGrab grab) {
  base::AutoLock held(lock_);
  auto found = std::ranges::find(channels_, channel, &Channel::id);
  CHECK(found != channels_.end());
  if (std::ranges::find(found->grabs, grab) == found->grabs.end()) {
    found->grabs.push_back(grab);
  }
}

void DeskGestures::Ungrab(ChannelId channel, GestureGrab grab) {
  base::AutoLock held(lock_);
  auto found = std::ranges::find(channels_, channel, &Channel::id);
  CHECK(found != channels_.end());
  std::erase(found->grabs, grab);
}

void DeskGestures::SetInhibited(ChannelId channel, bool inhibited) {
  base::AutoLock held(lock_);
  auto found = std::ranges::find(channels_, channel, &Channel::id);
  CHECK(found != channels_.end());
  found->inhibited = inhibited;
}

void DeskGestures::ListenForTouchpad(base::RepeatingClosure touched) {
  base::AutoLock held(lock_);
  CHECK(touched_.is_null());
  touched_ = std::move(touched);
}

bool DeskGestures::Takes(const ui::NativeGesture& begin) {
  base::AutoLock held(lock_);
  return Grabbing(begin) || Forwarding(begin);
}

void DeskGestures::Take(const ui::NativeGesture& gesture) {
  Performed tell;
  Performed tell_cut_off;
  ui::NativeGesture cut_off;
  base::RepeatingClosure touched;
  {
    base::AutoLock held(lock_);
    // An edge swipe is a touchscreen's; everything else is a touchpad's.
    if (gesture.kind != ui::NativeGestureKind::kEdge) {
      touched = touched_;
    }
    if (gesture.phase == ui::NativeGesturePhase::kBegin) {
      if (owner_) {
        tell_cut_off = TellerOf(*owner_);
        cut_off = owner_->begin;
        cut_off.phase = ui::NativeGesturePhase::kEnd;
        cut_off.canceled = true;
      }
      owner_.reset();
      if (const Channel* grabbing = Grabbing(gesture)) {
        owner_ = Owner{grabbing->id, false, gesture};
      } else if (const Channel* forwarding = Forwarding(gesture)) {
        owner_ = Owner{forwarding->id, true, gesture};
      }
    }
    // A phase of another kind is a cut-off gesture's.
    if (owner_ && owner_->begin.kind == gesture.kind) {
      tell = TellerOf(*owner_);
      if (gesture.phase == ui::NativeGesturePhase::kEnd) {
        owner_.reset();
      }
    }
  }
  if (gesture.phase == ui::NativeGesturePhase::kBegin) {
    // Super held through a swipe the shell took is no tap of Super. No aura
    // event shows the swipe, so DeskModifierTaps is told here.
    DeskModifierTaps::Get().Interrupt();
  }
  if (!touched.is_null()) {
    touched.Run();
  }
  if (!tell_cut_off.is_null()) {
    tell_cut_off.Run(cut_off);
  }
  if (!tell.is_null()) {
    tell.Run(gesture);
  }
}

const DeskGestures::Performed& DeskGestures::TellerOf(
    const Owner& owner) const {
  auto found = std::ranges::find(channels_, owner.channel, &Channel::id);
  CHECK(found != channels_.end());
  return owner.unbound ? found->unbound : found->performed;
}

const DeskGestures::Channel* DeskGestures::Grabbing(
    const ui::NativeGesture& begin) const {
  auto found = std::ranges::find_if(channels_, [&](const Channel& channel) {
    return !channel.inhibited &&
           std::ranges::any_of(channel.grabs, [&](const GestureGrab& grab) {
      return grab.kind == begin.kind &&
             (grab.fingers == 0 || grab.fingers == begin.fingers) &&
             (!grab.edge || grab.edge == begin.edge);
    });
  });
  return found == channels_.end() ? nullptr : &*found;
}

const DeskGestures::Channel* DeskGestures::Forwarding(
    const ui::NativeGesture& begin) const {
  if ((begin.kind != ui::NativeGestureKind::kSwipe &&
       begin.kind != ui::NativeGestureKind::kHold) ||
      begin.fingers < 3) {
    return nullptr;
  }
  auto found = std::ranges::find_if(channels_, [](const Channel& channel) {
    return !channel.unbound.is_null();
  });
  return found == channels_.end() ? nullptr : &*found;
}

}  // namespace domicile
