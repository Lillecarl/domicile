// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_focus.h"

#include "testing/gtest/include/gtest/gtest.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/rect_f.h"

namespace domicile {
namespace {

using Landed = DeskFocus::Landed;
using Landing = DeskFocus::Landing;
using Policy = DeskFocus::Policy;
using Settled = DeskFocus::Settled;
using ShellAnswer = DeskFocus::ShellAnswer;

TEST(DeskFocusTest, APressOnAPageFocusesIt) {
  DeskFocus desk;
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kGuest, Policy::kKeeps),
            (Landing{.focuses = true}));
}

TEST(DeskFocusTest, APressOnShellThatTakesTheFocusFocusesTheShell) {
  DeskFocus desk;
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kShell, Policy::kTakes),
            (Landing{.focuses = true}));
}

// Reload, a bar button, a touch scroll over the shell: the page keeps typing.
TEST(DeskFocusTest, APressOnShellThatKeepsTheFocusMovesNothing) {
  DeskFocus desk;
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kShell, Policy::kKeeps),
            (Landing{.focuses = false}));
}

TEST(DeskFocusTest, ADroppedPressMovesNothing) {
  DeskFocus desk;
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kNowhere, Policy::kTakes),
            (Landing{.focuses = false}));
}

TEST(DeskFocusTest, AKeyWithNoPressPendingGoesAtOnce) {
  DeskFocus desk;
  EXPECT_TRUE(desk.Key(1));
}

// A press waits on the renderer when the page under it is clipped round. A key
// typed meanwhile belongs to where the press lands, not to the old focus.
TEST(DeskFocusTest, AKeyTypedWhileAPressIsUnresolvedWaitsForIt) {
  DeskFocus desk;
  desk.PressStarted();
  EXPECT_FALSE(desk.Key(1));
  EXPECT_FALSE(desk.Key(2));
  EXPECT_EQ(desk.PressLanded(Landed::kGuest, Policy::kKeeps),
            (Landing{.focuses = true, .released = {1, 2}}));
  EXPECT_TRUE(desk.Key(3));
}

TEST(DeskFocusTest, ADroppedPressReleasesItsKeys) {
  DeskFocus desk;
  desk.PressStarted();
  desk.Key(1);
  EXPECT_EQ(desk.PressLanded(Landed::kNowhere, Policy::kTakes),
            (Landing{.focuses = false, .released = {1}}));
}

TEST(DeskFocusTest, KeysBetweenTwoUnresolvedPressesGoAfterTheFirst) {
  DeskFocus desk;
  desk.PressStarted();
  desk.Key(1);
  desk.PressStarted();
  desk.Key(2);
  EXPECT_EQ(desk.PressLanded(Landed::kGuest, Policy::kKeeps),
            (Landing{.focuses = true, .released = {1}}));
  EXPECT_FALSE(desk.Key(3));
  EXPECT_EQ(desk.PressLanded(Landed::kShell, Policy::kTakes),
            (Landing{.focuses = true, .released = {2, 3}}));
}

TEST(DeskFocusTest, AKeyTypedBeforeAPressIsNotHeldBehindIt) {
  DeskFocus desk;
  EXPECT_TRUE(desk.Key(1));
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kShell, Policy::kTakes),
            (Landing{.focuses = true}));
}

// The lock screen's background, a bar button: nothing the shell published.
TEST(DeskFocusTest, APressOnShellOutsideEveryRegionKeepsTheFocus) {
  DeskFocus desk;
  EXPECT_EQ(desk.ShellPolicyAt(gfx::PointF(10, 10)), Policy::kKeeps);
  desk.SetTakesRegions({gfx::RectF(300, 600, 100, 40)});
  EXPECT_EQ(desk.ShellPolicyAt(gfx::PointF(50, 620)), Policy::kKeeps);
}

TEST(DeskFocusTest, APressOnShellInsideARegionTakesTheFocus) {
  DeskFocus desk;
  desk.SetTakesRegions(
      {gfx::RectF(0, 0, 400, 200), gfx::RectF(300, 600, 100, 40)});
  EXPECT_EQ(desk.ShellPolicyAt(gfx::PointF(350, 620)), Policy::kTakes);
  EXPECT_EQ(desk.ShellPolicyAt(gfx::PointF(0, 0)), Policy::kTakes);
}

// A border box ends where the next element's begins.
TEST(DeskFocusTest, ARegionEndsBeforeItsRightAndBottomEdges) {
  DeskFocus desk;
  desk.SetTakesRegions({gfx::RectF(300, 600, 100, 40)});
  EXPECT_EQ(desk.ShellPolicyAt(gfx::PointF(400, 620)), Policy::kKeeps);
  EXPECT_EQ(desk.ShellPolicyAt(gfx::PointF(350, 640)), Policy::kKeeps);
}

// The lock screen replaced the desk: its field is the only region left.
TEST(DeskFocusTest, PublishedRegionsReplaceTheOldOnes) {
  DeskFocus desk;
  desk.SetTakesRegions({gfx::RectF(0, 0, 400, 200)});
  desk.SetTakesRegions({gfx::RectF(300, 600, 100, 40)});
  EXPECT_EQ(desk.ShellPolicyAt(gfx::PointF(10, 10)), Policy::kKeeps);
  EXPECT_EQ(desk.ShellPolicyAt(gfx::PointF(350, 620)), Policy::kTakes);
  desk.SetTakesRegions({});
  EXPECT_EQ(desk.ShellPolicyAt(gfx::PointF(350, 620)), Policy::kKeeps);
}

// A page that took the keys at a locked desk would hear the passphrase.
TEST(DeskFocusTest, APressOnAPageAtALockedDeskMovesNothing) {
  DeskFocus desk;
  desk.SetLocked(true);
  desk.PressStarted();
  desk.Key(1);
  EXPECT_EQ(desk.PressLanded(Landed::kGuest, Policy::kKeeps),
            (Landing{.focuses = false, .released = {1}}));
  desk.SetLocked(false);
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kGuest, Policy::kKeeps),
            (Landing{.focuses = true}));
}

// The lock screen's password field.
TEST(DeskFocusTest, APressOnShellThatTakesTheFocusTakesItAtALockedDesk) {
  DeskFocus desk;
  desk.SetLocked(true);
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kShell, Policy::kTakes),
            (Landing{.focuses = true}));
}

// Stage B: a press on the shell settles by the shell's own hit test, which
// sees what is drawn on top, and a window's keys leave from the browser.

TEST(DeskFocusAnswerTest, APressOnAPageFocusesIt) {
  DeskFocus desk;
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kGuest), (Settled{.focuses = {true}}));
}

TEST(DeskFocusAnswerTest, ADroppedPressMovesNothing) {
  DeskFocus desk;
  desk.PressStarted();
  desk.Key(1);
  EXPECT_EQ(desk.PressLanded(Landed::kNowhere),
            (Settled{.focuses = {false}, .released = {1}}));
}

// The browser knows only that the press is the shell's. What was drawn there,
// a menu over a window or the window, only the shell's document knows.
TEST(DeskFocusAnswerTest, APressOnShellWaitsForTheShellsAnswer) {
  DeskFocus desk;
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kShell), Settled());
  EXPECT_FALSE(desk.Key(1));
  EXPECT_EQ(desk.PressAnswered(ShellAnswer{.takes = true}),
            (Settled{.focuses = {true}, .released = {1}}));
  EXPECT_TRUE(desk.Key(2));
}

// A menu drawn over a field or a window: the page keeps typing.
TEST(DeskFocusAnswerTest, AnAnswerThatKeepsMovesNothing) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  desk.Key(1);
  EXPECT_EQ(desk.PressAnswered(ShellAnswer{.takes = false}),
            (Settled{.focuses = {false}, .released = {1}}));
}

// The page's press landed first, but the press before it was the shell's: the
// focus moves in the order the person pressed.
TEST(DeskFocusAnswerTest, APressAfterAnUnansweredOneSettlesAfterIt) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kShell), Settled());
  EXPECT_FALSE(desk.Key(1));
  EXPECT_EQ(desk.PressLanded(Landed::kGuest), Settled());
  EXPECT_FALSE(desk.Key(2));
  EXPECT_EQ(desk.PressAnswered(ShellAnswer{.takes = false}),
            (Settled{.focuses = {false, true}, .released = {1, 2}}));
}

TEST(DeskFocusAnswerTest, KeysWaitOnlyForThePressesBeforeThem) {
  DeskFocus desk;
  desk.PressStarted();
  desk.Key(1);
  desk.PressStarted();
  desk.Key(2);
  EXPECT_EQ(desk.PressLanded(Landed::kGuest),
            (Settled{.focuses = {true}, .released = {1}}));
  EXPECT_EQ(desk.PressLanded(Landed::kShell), Settled());
  EXPECT_EQ(desk.PressAnswered(ShellAnswer{.takes = true}),
            (Settled{.focuses = {true}, .released = {2}}));
}

TEST(DeskFocusAnswerTest, NoWindowHasTheKeysAtFirst) {
  DeskFocus desk;
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusAnswerTest, APressOnAnAppGivesItsWindowTheKeys) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  EXPECT_EQ(desk.PressAnswered(ShellAnswer{.takes = true, .window = "term"}),
            (Settled{.focuses = {true}}));
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// The keys typed as a window was pressed are that window's.
TEST(DeskFocusAnswerTest, KeysHeldBehindAPressGoWhereItSendsThem) {
  DeskFocus desk;
  desk.FocusWindow("foot");
  desk.PressStarted();
  desk.Key(1);
  desk.PressLanded(Landed::kShell);
  desk.PressAnswered(ShellAnswer{.takes = true, .window = "term"});
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// The press the shell's document never saw: a window kept the keys after a
// person clicked into a page.
TEST(DeskFocusAnswerTest, APressOnAPageTakesTheKeysFromAWindow) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusAnswerTest, APressOnAFieldTakesTheKeysFromAWindow) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  desk.PressAnswered(ShellAnswer{.takes = true});
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusAnswerTest, APressThatKeepsLeavesAWindowTheKeys) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  desk.PressAnswered(ShellAnswer{.takes = false});
  desk.PressStarted();
  desk.PressLanded(Landed::kNowhere);
  EXPECT_EQ(desk.KeyWindow(), "term");
}

TEST(DeskFocusAnswerTest, AWindowThatClosesGivesTheKeysBack) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.WindowClosed("foot");
  EXPECT_EQ(desk.KeyWindow(), "term");
  desk.WindowClosed("term");
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusAnswerTest, TheShellCanTakeTheKeysBack) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.FocusWindow("");
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusAnswerTest, TheCompositorCanMoveTheKeysBetweenWindows) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.CompositorFocused("foot");
  EXPECT_EQ(desk.KeyWindow(), "foot");
  desk.CompositorFocused("");
  EXPECT_EQ(desk.KeyWindow(), "");
  desk.CompositorFocused("term");
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// A window that opens while a person types into a page does not take the
// rest of what they type.
TEST(DeskFocusAnswerTest, TheCompositorTakesNoKeysFromAPage) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  desk.CompositorFocused("term");
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusAnswerTest, AWindowCanTakeTheKeysFromAPageWhenTheShellAsks) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  desk.FocusWindow("term");
  EXPECT_EQ(desk.KeyWindow(), "term");
}

TEST(DeskFocusAnswerTest, APressOnAPageAtALockedDeskMovesNothing) {
  DeskFocus desk;
  desk.SetLocked(true);
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kGuest), (Settled{.focuses = {false}}));
}

// The lock screen's password field.
TEST(DeskFocusAnswerTest, AFieldTakesTheFocusAtALockedDesk) {
  DeskFocus desk;
  desk.SetLocked(true);
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  EXPECT_EQ(desk.PressAnswered(ShellAnswer{.takes = true}),
            (Settled{.focuses = {true}}));
}

// The compositor refuses a window's keys while locked, so they would reach
// nothing, and the passphrase must reach the lock screen.
TEST(DeskFocusAnswerTest, NoWindowGetsTheKeysAtALockedDesk) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.SetLocked(true);
  EXPECT_EQ(desk.KeyWindow(), "");
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  EXPECT_EQ(desk.PressAnswered(ShellAnswer{.takes = true, .window = "term"}),
            (Settled{.focuses = {false}}));
  desk.FocusWindow("term");
  desk.CompositorFocused("term");
  EXPECT_EQ(desk.KeyWindow(), "");
  desk.SetLocked(false);
  desk.FocusWindow("term");
  EXPECT_EQ(desk.KeyWindow(), "term");
}

}  // namespace
}  // namespace domicile
