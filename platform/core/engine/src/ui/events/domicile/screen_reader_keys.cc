// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "ui/events/domicile/screen_reader_keys.h"

#include <algorithm>

#include "base/no_destructor.h"
#include "ui/events/event.h"
#include "ui/events/event_constants.h"

namespace ui {
namespace {

constexpr char kTakenProperty[] = "domicile_screen_reader_taken";

// How soon a taken modifier's second press counts as one of two in a row. The
// interface asks for about the time a held key waits before it repeats.
constexpr base::TimeDelta kTwiceWithin = base::Milliseconds(500);

// The XKB modifier mask of `flags`, by the bits every common keymap gives the
// modifiers: the reader's client library takes the same ones for granted.
uint32_t XkbStateOf(int flags) {
  constexpr struct {
    int flag;
    uint32_t bit;
  } kBits[] = {
      {EF_SHIFT_DOWN, 1 << 0},   {EF_CAPS_LOCK_ON, 1 << 1},
      {EF_CONTROL_DOWN, 1 << 2}, {EF_ALT_DOWN, 1 << 3},
      {EF_NUM_LOCK_ON, 1 << 4},  {EF_COMMAND_DOWN, 1 << 6},
      {EF_ALTGR_DOWN, 1 << 7},
  };
  uint32_t state = 0;
  for (const auto& [flag, bit] : kBits) {
    if (flags & flag) {
      state |= bit;
    }
  }
  return state;
}

}  // namespace

ScreenReaderGrabs::ScreenReaderGrabs() = default;
ScreenReaderGrabs::ScreenReaderGrabs(const ScreenReaderGrabs&) = default;
ScreenReaderGrabs& ScreenReaderGrabs::operator=(const ScreenReaderGrabs&) =
    default;
ScreenReaderGrabs::~ScreenReaderGrabs() = default;

// static
ScreenReaderKeys& ScreenReaderKeys::Get() {
  static base::NoDestructor<ScreenReaderKeys> keys;
  return *keys;
}

ScreenReaderKeys::ScreenReaderKeys() = default;
ScreenReaderKeys::~ScreenReaderKeys() = default;

ScreenReaderKeys::ChannelId ScreenReaderKeys::AddChannel(Told told) {
  base::AutoLock hold(lock_);
  const ChannelId id = next_id_++;
  channels_.push_back(Channel{id, std::move(told)});
  return id;
}

void ScreenReaderKeys::RemoveChannel(ChannelId channel) {
  base::AutoLock hold(lock_);
  std::erase_if(channels_,
                [channel](const Channel& each) { return each.id == channel; });
  if (channels_.empty()) {
    grabs_ = ScreenReaderGrabs();
  }
}

void ScreenReaderKeys::SetGrabs(ScreenReaderGrabs grabs) {
  base::AutoLock hold(lock_);
  grabs_ = std::move(grabs);
}

bool ScreenReaderKeys::Listening() {
  base::AutoLock hold(lock_);
  return grabs_ != ScreenReaderGrabs();
}

ScreenReaderKeys::Fate ScreenReaderKeys::Press(const Pressed& key) {
  Told tell;
  ScreenReaderKey heard;
  Fate fate;
  {
    base::AutoLock hold(lock_);
    heard =
        ScreenReaderKey{.released = false,
                        .state = XkbStateOf(key.flags),
                        .keysym = key.keysym,
                        .unichar = key.unichar,
                        .keycode = static_cast<uint16_t>(key.evdev_code + 8)};
    fate = Settle(key, heard.state);
    Held held{.fate = fate};
    if (grabs_.watched || fate != Fate::kPass) {
      held.told = heard;
      tell = Teller();
    }
    held_.insert_or_assign(key.evdev_code, std::move(held));
  }
  if (tell) {
    tell.Run(heard);
  }
  return fate;
}

ScreenReaderKeys::Fate ScreenReaderKeys::Repeat(uint32_t evdev_code) {
  base::AutoLock hold(lock_);
  const auto held = held_.find(evdev_code);
  return held == held_.end() ? Fate::kPass : held->second.fate;
}

ScreenReaderKeys::Fate ScreenReaderKeys::Release(uint32_t evdev_code,
                                                 int flags) {
  Told tell;
  ScreenReaderKey heard;
  Fate fate;
  {
    base::AutoLock hold(lock_);
    const auto held = held_.find(evdev_code);
    if (held == held_.end()) {
      return Fate::kPass;
    }
    fate = held->second.fate;
    if (held->second.told) {
      heard = *held->second.told;
      heard.released = true;
      heard.state = XkbStateOf(flags);
      tell = Teller();
    }
    held_.erase(held);
  }
  if (tell) {
    tell.Run(heard);
  }
  return fate;
}

ScreenReaderKeys::Fate ScreenReaderKeys::Settle(const Pressed& key,
                                                uint32_t state) {
  const std::optional<ModifierPress> last = last_modifier_;
  last_modifier_.reset();
  if (std::ranges::contains(grabs_.modifiers, key.keysym)) {
    if (last && last->keysym == key.keysym &&
        key.at - last->at <= kTwiceWithin) {
      return Fate::kPass;
    }
    last_modifier_ = ModifierPress{.keysym = key.keysym, .at = key.at};
    return Fate::kTakenModifier;
  }
  const bool under_a_modifier =
      std::ranges::any_of(held_, [](const auto& held) {
        return held.second.fate == Fate::kTakenModifier;
      });
  if (grabs_.grabbed || under_a_modifier ||
      std::ranges::contains(grabs_.keystrokes,
                            std::make_pair(key.keysym, state))) {
    return Fate::kTaken;
  }
  return Fate::kPass;
}

ScreenReaderKeys::Told ScreenReaderKeys::Teller() const {
  return channels_.empty() ? Told() : channels_.front().told;
}

// static
void ScreenReaderKeys::MarkTaken(KeyEvent& event) {
  Event::Properties properties;
  if (event.properties()) {
    properties = *event.properties();
  }
  properties[kTakenProperty] = {};
  event.SetProperties(properties);
}

// static
bool ScreenReaderKeys::IsTaken(const KeyEvent& event) {
  return event.properties() && event.properties()->contains(kTakenProperty);
}

void ScreenReaderKeys::ResetForTesting() {
  base::AutoLock hold(lock_);
  next_id_ = 1;
  channels_.clear();
  grabs_ = ScreenReaderGrabs();
  held_.clear();
  last_modifier_.reset();
}

}  // namespace ui
