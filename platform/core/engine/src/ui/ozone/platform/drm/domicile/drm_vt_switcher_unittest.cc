// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "ui/ozone/platform/drm/domicile/drm_vt_switcher.h"

#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "dbus/message.h"
#include "dbus/object_path.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "ui/events/domicile/screen_reader_keys.h"
#include "ui/events/event.h"
#include "ui/events/event_constants.h"
#include "ui/events/keycodes/keyboard_codes_posix.h"
#include "ui/events/platform/platform_event_dispatcher.h"
#include "ui/events/platform/platform_event_source.h"
#include "ui/events/types/event_type.h"

namespace ui {
namespace {

KeyEvent Pressed(KeyboardCode key, int flags) {
  return KeyEvent(EventType::kKeyPressed, key, flags);
}

constexpr int kChord = EF_CONTROL_DOWN | EF_ALT_DOWN;

constexpr VtState kStates[] = {
    VtState::kForeground, VtState::kRelinquishing, VtState::kBackground,
    VtState::kTaking, VtState::kForegroundWithoutDisplay};
constexpr VtEvent kEvents[] = {
    VtEvent::kSessionDeactivated, VtEvent::kRelinquishFinished,
    VtEvent::kSessionActivated, VtEvent::kTakeFinished,
    VtEvent::kGpuProcessReady};

// An event source a test can dispatch through, as the evdev thread does.
class TestEventSource : public PlatformEventSource {
 public:
  void Dispatch(Event* event) { DispatchEvent(event); }
};

// Stands in for a window: takes every event and counts them.
class CountingWindow : public PlatformEventDispatcher {
 public:
  bool CanDispatchEvent(const PlatformEvent&) override { return true; }
  uint32_t DispatchEvent(const PlatformEvent&) override {
    dispatched++;
    return POST_DISPATCH_STOP_PROPAGATION;
  }

  int dispatched = 0;
};

// Builds logind's reply to a `Get` of `Session.Seat`: a variant holding `(so)`.
std::unique_ptr<dbus::Response> SeatAnswer(const std::string& id,
                                           const std::string& path) {
  std::unique_ptr<dbus::Response> answer = dbus::Response::CreateEmpty();
  dbus::MessageWriter writer(answer.get());
  dbus::MessageWriter variant(nullptr);
  writer.OpenVariant("(so)", &variant);
  dbus::MessageWriter seat(nullptr);
  variant.OpenStruct(&seat);
  seat.AppendString(id);
  seat.AppendObjectPath(dbus::ObjectPath(path));
  variant.CloseContainer(&seat);
  writer.CloseContainer(&variant);
  return answer;
}

// Builds logind's `PropertiesChanged` for `interface`, whose `property` became
// `value`, and whose `invalidated` properties changed without saying to what.
std::unique_ptr<dbus::Signal> SessionChanged(
    const std::string& interface,
    const std::string& property,
    bool value,
    const std::vector<std::string>& invalidated = {}) {
  auto signal = std::make_unique<dbus::Signal>(
      "org.freedesktop.DBus.Properties", "PropertiesChanged");
  dbus::MessageWriter writer(signal.get());
  writer.AppendString(interface);
  dbus::MessageWriter changed(nullptr);
  writer.OpenArray("{sv}", &changed);
  dbus::MessageWriter entry(nullptr);
  changed.OpenDictEntry(&entry);
  entry.AppendString(property);
  entry.AppendVariantOfBool(value);
  changed.CloseContainer(&entry);
  writer.CloseContainer(&changed);
  writer.AppendArrayOfStrings(invalidated);
  return signal;
}

// F<n> maps to console n, the number `Seat.SwitchTo` takes.
TEST(DrmVtSwitcherTest, EveryFunctionKeyNamesItsOwnConsole) {
  for (uint32_t vt = 1; vt <= 12; vt++) {
    const KeyboardCode key = static_cast<KeyboardCode>(VKEY_F1 + vt - 1);
    const std::optional<uint32_t> named = VtForChord(Pressed(key, kChord));
    ASSERT_TRUE(named.has_value());
    EXPECT_EQ(*named, vt);
  }
}

// Switching on release too would request the same console twice.
TEST(DrmVtSwitcherTest, AReleaseIsNotASwitch) {
  const KeyEvent released(EventType::kKeyReleased, VKEY_F3, kChord);

  EXPECT_FALSE(VtForChord(released).has_value());
}

// Alt+F4 and Ctrl+F5 are ordinary shortcuts; both modifiers are required.
TEST(DrmVtSwitcherTest, HalfTheChordIsNotTheChord) {
  EXPECT_FALSE(VtForChord(Pressed(VKEY_F4, EF_ALT_DOWN)).has_value());
  EXPECT_FALSE(VtForChord(Pressed(VKEY_F5, EF_CONTROL_DOWN)).has_value());
  EXPECT_FALSE(VtForChord(Pressed(VKEY_F2, EF_NONE)).has_value());
}

// Extra modifiers leave the chord free for shells, e.g. Ctrl+Alt+Shift+F1.
TEST(DrmVtSwitcherTest, AnExtraModifierIsSomebodyElsesShortcut) {
  for (const int extra : {EF_SHIFT_DOWN, EF_COMMAND_DOWN, EF_ALTGR_DOWN}) {
    EXPECT_FALSE(VtForChord(Pressed(VKEY_F1, kChord | extra)).has_value());
  }
}

TEST(DrmVtSwitcherTest, AKeyThatIsNotAFunctionKeyNamesNoConsole) {
  EXPECT_FALSE(VtForChord(Pressed(VKEY_A, kChord)).has_value());
  EXPECT_FALSE(VtForChord(Pressed(VKEY_F13, kChord)).has_value());
  EXPECT_FALSE(VtForChord(Pressed(VKEY_DELETE, kChord)).has_value());
}

// The chord switches consoles, so no window sees it. A terminal would
// otherwise print `^[[1;7Q` for Ctrl+Alt+F2.
TEST(DrmVtSwitcherTest, NoWindowSeesTheChord) {
  TestEventSource events;
  DrmConsoleChordSink sink(&events);
  CountingWindow window;
  events.AddPlatformEventDispatcher(&window);

  KeyEvent chord = Pressed(VKEY_F2, kChord);
  events.Dispatch(&chord);

  EXPECT_EQ(window.dispatched, 0);
  events.RemovePlatformEventDispatcher(&window);
}

// A key a screen reader took reaches no window.
TEST(DrmVtSwitcherTest, NoWindowSeesAScreenReadersKey) {
  TestEventSource events;
  DrmConsoleChordSink sink(&events);
  CountingWindow window;
  events.AddPlatformEventDispatcher(&window);

  KeyEvent taken = Pressed(VKEY_T, EF_NONE);
  ScreenReaderKeys::MarkTaken(taken);
  events.Dispatch(&taken);

  EXPECT_EQ(window.dispatched, 0);
  events.RemovePlatformEventDispatcher(&window);
}

// Any other key, including a shell's `Ctrl+Alt+Shift+F1`, reaches the window.
TEST(DrmVtSwitcherTest, EveryOtherKeyReachesTheWindow) {
  TestEventSource events;
  DrmConsoleChordSink sink(&events);
  CountingWindow window;
  events.AddPlatformEventDispatcher(&window);

  KeyEvent shells = Pressed(VKEY_F1, kChord | EF_SHIFT_DOWN);
  KeyEvent typed = Pressed(VKEY_A, kChord);
  events.Dispatch(&shells);
  events.Dispatch(&typed);

  EXPECT_EQ(window.dispatched, 2);
  events.RemovePlatformEventDispatcher(&window);
}

// Deactivation drops the display.
TEST(DrmVtSwitcherTest, ASessionGoingAwayDropsTheDisplay) {
  const VtStep told =
      StepVtSwitch(VtState::kForeground, VtEvent::kSessionDeactivated, false);
  EXPECT_EQ(told.action, VtAction::kRelinquishDisplay);
  EXPECT_EQ(told.state, VtState::kRelinquishing);

  const VtStep answered =
      StepVtSwitch(told.state, VtEvent::kRelinquishFinished, true);
  EXPECT_EQ(answered.action, VtAction::kNothing);
  EXPECT_EQ(answered.state, VtState::kBackground);
}

// Activation takes the display back, then relights it because another console
// reprogrammed the CRTCs. See `VtAction::kRelightDisplay`.
TEST(DrmVtSwitcherTest, ASessionComingBackTakesTheDisplayAndLightsIt) {
  const VtStep told =
      StepVtSwitch(VtState::kBackground, VtEvent::kSessionActivated, false);
  EXPECT_EQ(told.action, VtAction::kTakeDisplay);
  EXPECT_EQ(told.state, VtState::kTaking);

  const VtStep answered =
      StepVtSwitch(told.state, VtEvent::kTakeFinished, true);
  EXPECT_EQ(answered.action, VtAction::kRelightDisplay);
  EXPECT_EQ(answered.state, VtState::kForeground);
}

// Only a successful take while the session is in front, or a new GPU process
// there, relights. A relight elsewhere would commit over another console's
// frame or modeset repeatedly.
TEST(DrmVtSwitcherTest, NothingButTheConsoleComingBackLightsTheScreens) {
  for (const VtState state : kStates) {
    for (const VtEvent event : kEvents) {
      for (const bool succeeded : {false, true}) {
        const bool came_back =
            (state == VtState::kTaking ||
             state == VtState::kForegroundWithoutDisplay) &&
            event == VtEvent::kTakeFinished && succeeded;
        const bool new_gpu_process = state == VtState::kForeground &&
                                     event == VtEvent::kGpuProcessReady;
        if (!came_back && !new_gpu_process) {
          EXPECT_NE(StepVtSwitch(state, event, succeeded).action,
                    VtAction::kRelightDisplay);
        }
      }
    }
  }
}

// logind switches regardless of the drop's result, so a failed drop still
// ends in the background. The next take recovers.
TEST(DrmVtSwitcherTest, ARelinquishCannotRefuseTheSwitch) {
  for (const bool succeeded : {false, true}) {
    const VtStep step = StepVtSwitch(VtState::kRelinquishing,
                                     VtEvent::kRelinquishFinished, succeeded);
    EXPECT_EQ(step.action, VtAction::kNothing);
    EXPECT_EQ(step.state, VtState::kBackground);
  }
}

// A failed take skips the next drop, which could only fail, and retries on the
// next activation.
TEST(DrmVtSwitcherTest, ATakeThatFailsLeavesTheDisplayToBeTakenAgain) {
  const VtStep failed =
      StepVtSwitch(VtState::kTaking, VtEvent::kTakeFinished, false);
  EXPECT_EQ(failed.action, VtAction::kNothing);
  EXPECT_EQ(failed.state, VtState::kForegroundWithoutDisplay);

  const VtStep left = StepVtSwitch(failed.state, VtEvent::kSessionDeactivated,
                                   false);
  EXPECT_EQ(left.action, VtAction::kNothing)
      << "there is no display to give back, so nothing is asked for";
  EXPECT_EQ(left.state, VtState::kBackground);

  const VtStep again =
      StepVtSwitch(failed.state, VtEvent::kSessionActivated, false);
  EXPECT_EQ(again.action, VtAction::kTakeDisplay);
}

// Switching away and straight back flips `Active` twice before the delegate
// answers. A drop that finishes after the session returned takes it back.
TEST(DrmVtSwitcherTest, ARelinquishThatLandsAfterTheSessionReturnedTakesItBack) {
  const VtStep returned = StepVtSwitch(VtState::kRelinquishing,
                                       VtEvent::kSessionActivated, false);
  EXPECT_EQ(returned.action, VtAction::kNothing)
      << "a drop is already in flight; asking for the display now would race it";
  EXPECT_EQ(returned.state, VtState::kForeground);

  const VtStep dropped =
      StepVtSwitch(returned.state, VtEvent::kRelinquishFinished, true);
  EXPECT_EQ(dropped.action, VtAction::kTakeDisplay);
  EXPECT_EQ(dropped.state, VtState::kTaking);
}

// A take that finishes after the session left gives master straight back, so
// this process never holds it on another console.
TEST(DrmVtSwitcherTest, ATakeThatLandsAfterTheSessionLeftGivesItStraightBack) {
  const VtStep left =
      StepVtSwitch(VtState::kTaking, VtEvent::kSessionDeactivated, false);
  EXPECT_EQ(left.action, VtAction::kNothing);
  EXPECT_EQ(left.state, VtState::kBackground);

  const VtStep taken =
      StepVtSwitch(left.state, VtEvent::kTakeFinished, true);
  EXPECT_EQ(taken.action, VtAction::kRelinquishDisplay);
  EXPECT_EQ(taken.state, VtState::kRelinquishing);

  const VtStep never = StepVtSwitch(left.state, VtEvent::kTakeFinished, false);
  EXPECT_EQ(never.action, VtAction::kNothing)
      << "a take that failed left nothing to give back";
  EXPECT_EQ(never.state, VtState::kBackground);
}

// Switching away, back, away and back while the first drop is pending. The
// delegate refuses the second drop and the take at once, then the first drop
// lands with nobody left to take the display again but its answer.
TEST(DrmVtSwitcherTest, ADropThatLandsAfterARefusedTakeTakesTheDisplayBack) {
  VtStep step =
      StepVtSwitch(VtState::kForeground, VtEvent::kSessionDeactivated, false);
  step = StepVtSwitch(step.state, VtEvent::kSessionActivated, false);
  step = StepVtSwitch(step.state, VtEvent::kSessionDeactivated, false);
  ASSERT_EQ(step.action, VtAction::kRelinquishDisplay);
  step = StepVtSwitch(step.state, VtEvent::kRelinquishFinished, false);
  step = StepVtSwitch(step.state, VtEvent::kSessionActivated, false);
  ASSERT_EQ(step.action, VtAction::kTakeDisplay);
  step = StepVtSwitch(step.state, VtEvent::kTakeFinished, false);
  ASSERT_EQ(step.state, VtState::kForegroundWithoutDisplay);

  step = StepVtSwitch(step.state, VtEvent::kRelinquishFinished, true);
  EXPECT_EQ(step.action, VtAction::kTakeDisplay);
  EXPECT_EQ(step.state, VtState::kTaking);
}

// Switching back, away and back while the first take is pending: the second
// take is refused at once, and the first then succeeds.
TEST(DrmVtSwitcherTest, ATakeThatLandsAfterARefusedOneLightsTheScreens) {
  VtStep step =
      StepVtSwitch(VtState::kBackground, VtEvent::kSessionActivated, false);
  step = StepVtSwitch(step.state, VtEvent::kSessionDeactivated, false);
  step = StepVtSwitch(step.state, VtEvent::kSessionActivated, false);
  ASSERT_EQ(step.action, VtAction::kTakeDisplay);
  step = StepVtSwitch(step.state, VtEvent::kTakeFinished, false);
  ASSERT_EQ(step.state, VtState::kForegroundWithoutDisplay);

  step = StepVtSwitch(step.state, VtEvent::kTakeFinished, true);
  EXPECT_EQ(step.action, VtAction::kRelightDisplay);
  EXPECT_EQ(step.state, VtState::kForeground);
}

// A new GPU process has no CRTC's mode, and the displays read as they did, so
// nothing else asks for the modeset that gives it one. On another console it
// waits for the take.
TEST(DrmVtSwitcherTest, ANewGpuProcessLightsTheScreensOnlyInFront) {
  const VtStep front =
      StepVtSwitch(VtState::kForeground, VtEvent::kGpuProcessReady, false);
  EXPECT_EQ(front.action, VtAction::kRelightDisplay);
  EXPECT_EQ(front.state, VtState::kForeground);

  const VtStep away =
      StepVtSwitch(VtState::kBackground, VtEvent::kGpuProcessReady, false);
  EXPECT_EQ(away.action, VtAction::kNothing);
  EXPECT_EQ(away.state, VtState::kBackground);
}

// The process before it can die with a take, which then fails. In front with no
// display nothing else would ask again, so the new process does, whether or not
// that failure has been heard.
TEST(DrmVtSwitcherTest, ANewGpuProcessInFrontWithoutTheDisplayTakesIt) {
  const VtStep heard = StepVtSwitch(VtState::kForegroundWithoutDisplay,
                                    VtEvent::kGpuProcessReady, false);
  EXPECT_EQ(heard.action, VtAction::kTakeDisplay);
  EXPECT_EQ(heard.state, VtState::kTaking);

  VtStep step =
      StepVtSwitch(VtState::kTaking, VtEvent::kGpuProcessReady, false);
  EXPECT_EQ(step.action, VtAction::kTakeDisplay);
  step = StepVtSwitch(step.state, VtEvent::kTakeFinished, false);
  step = StepVtSwitch(step.state, VtEvent::kTakeFinished, true);
  EXPECT_EQ(step.action, VtAction::kRelightDisplay);
  EXPECT_EQ(step.state, VtState::kForeground);
}

// Asking about `Active` can hear the same answer again, so repeats must be
// no-ops.
TEST(DrmVtSwitcherTest, BeingToldTheSameThingTwiceAsksForNothing) {
  const VtStep again = StepVtSwitch(VtState::kRelinquishing,
                                    VtEvent::kSessionDeactivated, false);
  EXPECT_EQ(again.action, VtAction::kNothing);
  EXPECT_EQ(again.state, VtState::kRelinquishing);

  for (const VtState settled : {VtState::kForeground, VtState::kBackground}) {
    const VtEvent same = settled == VtState::kForeground
                             ? VtEvent::kSessionActivated
                             : VtEvent::kSessionDeactivated;
    const VtStep step = StepVtSwitch(settled, same, false);
    EXPECT_EQ(step.action, VtAction::kNothing);
    EXPECT_EQ(step.state, settled);
  }
}

// A delegate answer for a superseded request is ignored.
TEST(DrmVtSwitcherTest, AnAnswerNobodyIsWaitingForChangesNothing) {
  const VtStep relinquished = StepVtSwitch(
      VtState::kBackground, VtEvent::kRelinquishFinished, true);
  EXPECT_EQ(relinquished.action, VtAction::kNothing);
  EXPECT_EQ(relinquished.state, VtState::kBackground);

  for (const VtState state :
       {VtState::kForeground, VtState::kRelinquishing}) {
    const VtStep taken = StepVtSwitch(state, VtEvent::kTakeFinished, true);
    EXPECT_EQ(taken.action, VtAction::kNothing);
    EXPECT_EQ(taken.state, state);
  }
}

// Every (state, event) pair yields a valid state. Individual cells are tested
// above.
TEST(DrmVtSwitcherTest, EveryStateAnswersEveryEvent) {
  for (const VtState state : kStates) {
    for (const VtEvent event : kEvents) {
      for (const bool succeeded : {false, true}) {
        const VtStep step = StepVtSwitch(state, event, succeeded);
        EXPECT_GE(static_cast<int>(step.state),
                  static_cast<int>(VtState::kForeground));
        EXPECT_LE(static_cast<int>(step.state),
                  static_cast<int>(VtState::kForegroundWithoutDisplay));
      }
    }
  }
}

// From any state, a deactivation and the delegate's answer never settle in a
// foreground state, which would scan out over another console.
TEST(DrmVtSwitcherTest, NoPathLeavesTheDisplayHeldInTheBackground) {
  for (const VtState start : kStates) {
    for (const bool delegate_says : {false, true}) {
      const VtStep told =
          StepVtSwitch(start, VtEvent::kSessionDeactivated, false);
      EXPECT_NE(told.state, VtState::kForeground)
          << "a deactivation left the session believing it is in front";
      EXPECT_NE(told.state, VtState::kForegroundWithoutDisplay);

      const VtEvent settles = told.state == VtState::kRelinquishing
                                  ? VtEvent::kRelinquishFinished
                                  : VtEvent::kTakeFinished;
      const VtStep settled =
          StepVtSwitch(told.state, settles, delegate_says);
      EXPECT_NE(settled.state, VtState::kForeground)
          << "the delegate's answer put the display back in the foreground";
      EXPECT_NE(settled.state, VtState::kForegroundWithoutDisplay);
    }
  }
}

// A switch away and back that this process handles late is still two changes,
// so the signal's own value counts, not what `Active` is by then.
TEST(DrmVtSwitcherTest, ASessionThatLeftIsBelievedAtOnce) {
  EXPECT_EQ(ActiveInChange(SessionChanged("org.freedesktop.login1.Session",
                                          "Active", false)
                               .get()),
            ActiveChange::kLeft);
}

// logind says the session is back before it hands the cards back, and a modeset
// without DRM master is refused for good.
TEST(DrmVtSwitcherTest, ASessionThatCameBackIsAskedAbout) {
  EXPECT_EQ(ActiveInChange(SessionChanged("org.freedesktop.login1.Session",
                                          "Active", true)
                               .get()),
            ActiveChange::kAsk);
  EXPECT_EQ(ActiveInChange(SessionChanged("org.freedesktop.login1.Session",
                                          "IdleHint", true, {"Active"})
                               .get()),
            ActiveChange::kAsk);
}

// Asking on any change could hear that the session is active while the cards
// are still away.
TEST(DrmVtSwitcherTest, AChangeOfAnythingElseSaysNothingOfTheSession) {
  EXPECT_EQ(ActiveInChange(SessionChanged("org.freedesktop.login1.Session",
                                          "IdleHint", true)
                               .get()),
            ActiveChange::kNone);
  EXPECT_EQ(ActiveInChange(SessionChanged("org.freedesktop.login1.Seat",
                                          "Active", true)
                               .get()),
            ActiveChange::kNone);
}

// The seat comes from the session, not `seat/self` (which logind rejects on a
// real tty) or a hardcoded `seat0`.
TEST(DrmVtSwitcherTest, TheSeatIsWhicheverOneTheSessionIsOn) {
  for (const std::string id : {"seat0", "seat1"}) {
    const std::string path = "/org/freedesktop/login1/seat/" + id;
    const std::unique_ptr<dbus::Response> answer = SeatAnswer(id, path);
    dbus::MessageReader reader(answer.get());

    const std::optional<dbus::ObjectPath> seat = SeatOfSession(&reader);
    ASSERT_TRUE(seat.has_value());
    EXPECT_EQ(seat->value(), path);
  }
}

// logind reports "no seat" as the valid object path `/`, which is rejected.
TEST(DrmVtSwitcherTest, ASessionOnNoSeatNamesNoSeat) {
  const std::unique_ptr<dbus::Response> answer = SeatAnswer("", "/");
  dbus::MessageReader reader(answer.get());

  EXPECT_FALSE(SeatOfSession(&reader).has_value());
}

}  // namespace
}  // namespace ui
