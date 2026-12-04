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

}  // namespace
}  // namespace domicile
