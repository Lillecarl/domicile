// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "ui/events/domicile/screen_reader_keys.h"

#include <linux/input-event-codes.h>

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/strings/string_number_conversions.h"
#include "base/test/task_environment.h"
#include "base/time/time.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "ui/events/event.h"
#include "ui/events/event_constants.h"
#include "ui/events/event_modifiers.h"
#include "ui/events/keycodes/dom/dom_code.h"
#include "ui/events/ozone/evdev/keyboard_evdev.h"
#include "ui/events/ozone/layout/stub/stub_keyboard_layout_engine.h"

namespace ui {
namespace {

// XKB keysyms and modifier bits.
constexpr uint32_t kCapsLock = 0xffe5;
constexpr uint32_t kInsert = 0xff63;
constexpr uint32_t kNumLock = 0xff7f;
constexpr uint32_t kShiftBit = 1 << 0;
constexpr uint32_t kControlBit = 1 << 2;
constexpr uint32_t kNumLockBit = 1 << 4;

class LayoutWithKeysyms : public StubKeyboardLayoutEngine {
 public:
  std::optional<uint32_t> LookupKeysym(DomCode dom_code,
                                       int flags) const override {
    switch (dom_code) {
      case DomCode::CAPS_LOCK:
        return kCapsLock;
      case DomCode::INSERT:
        return kInsert;
      case DomCode::NUM_LOCK:
        return kNumLock;
      case DomCode::US_T:
        return flags & EF_SHIFT_DOWN ? 'T' : 't';
      case DomCode::US_A:
        return flags & EF_SHIFT_DOWN ? 'A' : 'a';
      default:
        // Any other key's own: no test grabs one.
        return 0x1000000 + static_cast<uint32_t>(dom_code);
    }
  }
};

// A keyboard with a screen reader listening. `desk_` is what the windows get.
class ScreenReaderKeysTest : public testing::Test {
 protected:
  ScreenReaderKeysTest()
      : keyboard_(&modifiers_,
                  &layout_,
                  base::BindRepeating(&ScreenReaderKeysTest::Dispatched,
                                      base::Unretained(this)),
                  base::DoNothing()) {
    keyboard_.SetAutoRepeatEnabled(false);
    ScreenReaderKeys::Get().AddChannel(base::BindRepeating(
        &ScreenReaderKeysTest::Told, base::Unretained(this)));
  }

  ~ScreenReaderKeysTest() override {
    ScreenReaderKeys::Get().ResetForTesting();
  }

  void Key(unsigned int code, bool down) {
    now_ += base::Milliseconds(20);
    keyboard_.OnKeyChange(code, /*scan_code=*/0, down,
                          /*suppress_auto_repeat=*/true, now_,
                          /*device_id=*/1, /*flags=*/0);
  }

  void Tap(unsigned int code) {
    Key(code, true);
    Key(code, false);
  }

  void Wait(base::TimeDelta time) { now_ += time; }

  void Grab(ScreenReaderGrabs grabs) {
    ScreenReaderKeys::Get().SetGrabs(std::move(grabs));
  }

  static ScreenReaderGrabs Modifier(uint32_t keysym) {
    ScreenReaderGrabs grabs;
    grabs.watched = true;
    grabs.modifiers = {keysym};
    return grabs;
  }

  bool CapsLockIsOn() { return keyboard_.IsCapsLockEnabled(); }

  // Each key since the last call, as its evdev code: `+30` down, `-30` up.
  std::string Desk() { return std::exchange(desk_, {}); }
  std::string Reader() { return std::exchange(reader_, {}); }

  std::vector<ScreenReaderKey> heard_;
  int desk_flags_ = 0;

 private:
  void Dispatched(Event* event) {
    const KeyEvent& key = *event->AsKeyEvent();
    if (ScreenReaderKeys::IsTaken(key)) {
      return;
    }
    desk_flags_ = key.flags();
    desk_ += key.type() == EventType::kKeyPressed ? "+" : "-";
    desk_ += key.GetCodeString() + " ";
  }

  void Told(const ScreenReaderKey& key) {
    heard_.push_back(key);
    reader_ += key.released ? "-" : "+";
    reader_ += base::NumberToString(key.keycode - 8) + " ";
  }

  base::test::SingleThreadTaskEnvironment task_environment_;
  base::TimeTicks now_ = base::TimeTicks() + base::Seconds(100);
  EventModifiers modifiers_;
  LayoutWithKeysyms layout_;
  std::string desk_;
  std::string reader_;
  KeyboardEvdev keyboard_;
};

TEST_F(ScreenReaderKeysTest, WithNoReaderNobodyIsTold) {
  Tap(KEY_A);

  EXPECT_EQ(Desk(), "+KeyA -KeyA ");
  EXPECT_EQ(Reader(), "");
}

TEST_F(ScreenReaderKeysTest, AWatchedKeyReachesBoth) {
  ScreenReaderGrabs grabs;
  grabs.watched = true;
  Grab(grabs);

  Key(KEY_LEFTSHIFT, true);
  Tap(KEY_A);
  Key(KEY_LEFTSHIFT, false);

  EXPECT_EQ(Desk(), "+ShiftLeft +KeyA -KeyA -ShiftLeft ");
  EXPECT_EQ(Reader(), "+42 +30 -30 -42 ");
  EXPECT_EQ(heard_[0].state, 0u);
  EXPECT_EQ(heard_[1], (ScreenReaderKey{.released = false,
                                        .state = kShiftBit,
                                        .keysym = 'A',
                                        .unichar = 'A',
                                        .keycode = KEY_A + 8}));
  EXPECT_EQ(heard_[3].state, kShiftBit);
}

TEST_F(ScreenReaderKeysTest, ATakenModifierAndTheKeysUnderItReachNoWindow) {
  Grab(Modifier(kCapsLock));

  Key(KEY_CAPSLOCK, true);
  Tap(KEY_T);
  Key(KEY_CAPSLOCK, false);
  EXPECT_EQ(Desk(), "");
  EXPECT_EQ(Reader(), "+58 +20 -20 -58 ");
  EXPECT_FALSE(CapsLockIsOn());

  Tap(KEY_A);
  EXPECT_EQ(Desk(), "+KeyA -KeyA ");
  EXPECT_FALSE(desk_flags_ & (EF_CAPS_LOCK_ON | EF_MOD3_DOWN));
}

TEST_F(ScreenReaderKeysTest, ATakenModifierPressedTwiceDoesWhatItDoes) {
  Grab(Modifier(kCapsLock));

  Tap(KEY_CAPSLOCK);
  EXPECT_FALSE(CapsLockIsOn());
  Tap(KEY_CAPSLOCK);
  EXPECT_TRUE(CapsLockIsOn());
  // A third press is the first of the next two.
  Tap(KEY_CAPSLOCK);
  EXPECT_TRUE(CapsLockIsOn());
  Tap(KEY_CAPSLOCK);
  EXPECT_FALSE(CapsLockIsOn());
}

TEST_F(ScreenReaderKeysTest, TwoSlowPressesAreNotTwoInARow) {
  Grab(Modifier(kCapsLock));

  Tap(KEY_CAPSLOCK);
  Wait(base::Seconds(1));
  Tap(KEY_CAPSLOCK);

  EXPECT_FALSE(CapsLockIsOn());
}

TEST_F(ScreenReaderKeysTest, AKeyBetweenTwoPressesPartsThem) {
  Grab(Modifier(kCapsLock));

  Key(KEY_CAPSLOCK, true);
  Tap(KEY_T);
  Key(KEY_CAPSLOCK, false);
  Tap(KEY_CAPSLOCK);

  EXPECT_FALSE(CapsLockIsOn());
}

// The reader tells `Insert+Shift+T` from `Insert+T` by the state it hears.
TEST_F(ScreenReaderKeysTest, ShiftUnderATakenModifierIsInTheState) {
  Grab(Modifier(kInsert));

  Key(KEY_INSERT, true);
  Key(KEY_LEFTSHIFT, true);
  Key(KEY_T, true);

  EXPECT_EQ(heard_[2].state, kShiftBit);
  EXPECT_EQ(heard_[2].keysym, static_cast<uint32_t>('T'));
}

// Both presses went to the reader, so neither leaves a window a stray release
// or the desk a held Shift.
TEST_F(ScreenReaderKeysTest, AKeyComesUpWhereItWentDown) {
  Grab(Modifier(kInsert));

  Key(KEY_INSERT, true);
  Key(KEY_LEFTSHIFT, true);
  Key(KEY_INSERT, false);
  Key(KEY_LEFTSHIFT, false);
  EXPECT_EQ(Desk(), "");
  Tap(KEY_A);
  EXPECT_FALSE(desk_flags_ & EF_SHIFT_DOWN);
  Desk();

  // And one a window heard go down comes up there, under the modifier or not.
  Key(KEY_LEFTSHIFT, true);
  Key(KEY_INSERT, true);
  Key(KEY_LEFTSHIFT, false);
  Key(KEY_INSERT, false);
  EXPECT_EQ(Desk(), "+ShiftLeft -ShiftLeft ");
}

TEST_F(ScreenReaderKeysTest, GrabsThatGoWhileAKeyIsHeldLeaveItWhereItWas) {
  Grab(Modifier(kInsert));
  Key(KEY_INSERT, true);
  Reader();

  Grab(ScreenReaderGrabs());
  Key(KEY_INSERT, false);
  Tap(KEY_A);

  EXPECT_EQ(Desk(), "+KeyA -KeyA ");
  EXPECT_EQ(Reader(), "-110 ");
}

TEST_F(ScreenReaderKeysTest, AKeyHeldBeforeTheGrabsIsTheDesks) {
  Key(KEY_INSERT, true);

  Grab(Modifier(kInsert));
  Key(KEY_INSERT, false);

  EXPECT_EQ(Desk(), "+Insert -Insert ");
  EXPECT_EQ(Reader(), "");
}

// A repeat follows its press, and the reader hears one press.
TEST_F(ScreenReaderKeysTest, AHeldKeyGoesDownOnce) {
  Grab(Modifier(kInsert));

  Key(KEY_INSERT, true);
  Key(KEY_T, true);
  Key(KEY_T, true);
  Key(KEY_T, true);

  EXPECT_EQ(Desk(), "");
  EXPECT_EQ(Reader(), "+110 +20 ");
}

TEST_F(ScreenReaderKeysTest, AKeystrokeIsTakenWithItsExactModifiers) {
  ScreenReaderGrabs grabs;
  grabs.keystrokes = {{'t', kControlBit}, {'t', kControlBit | kNumLockBit}};
  Grab(grabs);

  Tap(KEY_T);
  EXPECT_EQ(Desk(), "+KeyT -KeyT ");
  EXPECT_EQ(Reader(), "");

  Key(KEY_LEFTCTRL, true);
  Tap(KEY_T);
  Key(KEY_LEFTCTRL, false);
  EXPECT_EQ(Desk(), "+ControlLeft -ControlLeft ");
  EXPECT_EQ(Reader(), "+20 -20 ");

  Tap(KEY_NUMLOCK);
  Key(KEY_LEFTCTRL, true);
  Tap(KEY_T);
  Key(KEY_LEFTCTRL, false);
  EXPECT_EQ(Reader(), "+20 -20 ");
}

TEST_F(ScreenReaderKeysTest, AGrabbedKeyboardTypesNowhere) {
  ScreenReaderGrabs grabs;
  grabs.grabbed = true;
  Grab(grabs);

  Tap(KEY_A);
  Tap(KEY_CAPSLOCK);

  EXPECT_EQ(Desk(), "");
  EXPECT_EQ(Reader(), "+30 -30 +58 -58 ");
  EXPECT_FALSE(CapsLockIsOn());
}

// Every page has a channel; the reader hears each key once.
TEST_F(ScreenReaderKeysTest, OneChannelTellsTheReader) {
  ScreenReaderKeys::Get().AddChannel(base::BindRepeating(
      [](const ScreenReaderKey&) { ADD_FAILURE() << "told twice"; }));
  ScreenReaderGrabs grabs;
  grabs.watched = true;
  Grab(grabs);

  Tap(KEY_A);

  EXPECT_EQ(Reader(), "+30 -30 ");
}

}  // namespace
}  // namespace ui
