// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/window_keys.h"

#include <stdint.h>

#include <string>
#include <utility>
#include <vector>

#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

using Decision = WindowKeys::Decision;
using Key = WindowKeys::Key;
using Route = WindowKeys::Route;

constexpr uint32_t kA = 30;
constexpr uint32_t kLeftMeta = 125;

Key Down(uint32_t keycode) {
  return Key{.keycode = keycode, .pressed = true};
}

Key Up(uint32_t keycode) {
  return Key{.keycode = keycode, .pressed = false};
}

TEST(WindowKeysTest, AKeyWithNoWindowGoesToThePage) {
  WindowKeys keys;
  EXPECT_EQ(keys.Decide(Down(kA), "", false), Decision());
  EXPECT_EQ(keys.Decide(Up(kA), "", false), Decision());
}

TEST(WindowKeysTest, AKeyGoesToTheWindowThatHasTheKeyboard) {
  WindowKeys keys;
  EXPECT_EQ(keys.Decide(Down(kA), "term", false),
            (Decision{.route = Route::kWindow,
                      .window = "term",
                      .delivered = true}));
  EXPECT_EQ(keys.Decide(Up(kA), "term", false),
            (Decision{.route = Route::kWindow, .window = "term"}));
}

// The shell hears that a window got a key that types, to end a group
// selection, and nothing for a modifier on its own.
TEST(WindowKeysTest, AModifierIsNotDelivered) {
  WindowKeys keys;
  EXPECT_EQ(
      keys.Decide(Key{.keycode = kLeftMeta, .pressed = true, .modifier = true},
                  "term", false),
      (Decision{.route = Route::kWindow, .window = "term"}));
}

// A client repeats from wl_keyboard.repeat_info itself; a second source of
// repeats would type the key twice as fast.
TEST(WindowKeysTest, AWindowHearsNoRepeat) {
  WindowKeys keys;
  keys.Decide(Down(kA), "term", false);
  EXPECT_EQ(keys.Decide(Key{.keycode = kA, .pressed = true, .repeat = true},
                        "term", false),
            (Decision{.route = Route::kDrop}));
}

TEST(WindowKeysTest, APageHearsItsRepeats) {
  WindowKeys keys;
  EXPECT_EQ(keys.Decide(Key{.keycode = kA, .pressed = true, .repeat = true},
                        "", false),
            Decision());
}

// The seat holds the key for the window its press went to. Its release goes
// there, or the window repeats the key until it is pressed again.
TEST(WindowKeysTest, AReleaseFollowsItsPress) {
  WindowKeys keys;
  keys.Decide(Down(kA), "term", false);
  EXPECT_EQ(keys.Decide(Up(kA), "", false),
            (Decision{.route = Route::kWindow, .window = "term"}));
  EXPECT_EQ(keys.Decide(Up(kA), "", false), Decision());
}

TEST(WindowKeysTest, AReleaseGoesToTheWindowOfItsPressNotTheNewOne) {
  WindowKeys keys;
  keys.Decide(Down(kA), "term", false);
  EXPECT_EQ(keys.Decide(Up(kA), "foot", false),
            (Decision{.route = Route::kWindow, .window = "term"}));
}

// Pressed while the page had the keyboard, released over a window: the page
// heard the press, so it hears the release.
TEST(WindowKeysTest, AReleaseOfAPagePressGoesToThePage) {
  WindowKeys keys;
  keys.Decide(Down(kA), "", false);
  EXPECT_EQ(keys.Decide(Up(kA), "term", false), Decision());
}

TEST(WindowKeysTest, AClaimedChordIsAShortcut) {
  WindowKeys keys;
  EXPECT_EQ(keys.Decide(Down(kA), "term", true),
            (Decision{.route = Route::kShortcut}));
  EXPECT_EQ(keys.Decide(Up(kA), "term", false),
            (Decision{.route = Route::kDrop}));
}

TEST(WindowKeysTest, AClaimedChordRepeatsAsNothing) {
  WindowKeys keys;
  keys.Decide(Down(kA), "term", true);
  EXPECT_EQ(keys.Decide(Key{.keycode = kA, .pressed = true, .repeat = true},
                        "term", false),
            (Decision{.route = Route::kDrop}));
}

// The platform's repeats of a key held for the window are dropped, as a
// Wayland client repeats a held key itself. Its release is the window's.
TEST(WindowKeysTest, AKeyHeldForTheWindowKeepsItsRelease) {
  WindowKeys keys;
  keys.Decide(Down(kA), "term", false);
  keys.Decide(Key{.keycode = kA, .pressed = true, .repeat = true}, "term",
              false);
  EXPECT_EQ(keys.Decide(Up(kA), "term", false),
            (Decision{.route = Route::kWindow, .window = "term"}));
}

// The page decides its own chords (DomicileHost::PageKeyDown).
TEST(WindowKeysTest, AChordOnThePageIsThePages) {
  WindowKeys keys;
  EXPECT_EQ(keys.Decide(Down(kA), "", true), Decision());
}

// The shell's page lost the browser's focus: no release comes for what is
// held, so each goes now.
TEST(WindowKeysTest, LettingGoReleasesWhatIsHeldOnce) {
  WindowKeys keys;
  keys.Decide(Down(kA), "term", false);
  EXPECT_EQ(keys.LetGo(), (std::vector<std::pair<uint32_t, std::string>>{
                              {kA, "term"}}));
  EXPECT_EQ(keys.LetGo(), (std::vector<std::pair<uint32_t, std::string>>()));
  EXPECT_EQ(keys.Decide(Up(kA), "term", false), Decision());
}

}  // namespace
}  // namespace domicile
