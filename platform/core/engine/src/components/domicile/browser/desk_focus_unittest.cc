// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_focus.h"

#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

using Landed = DeskFocus::Landed;
using Settled = DeskFocus::Settled;
using ShellAnswer = DeskFocus::ShellAnswer;

TEST(DeskFocusTest, APressOnAPageFocusesIt) {
  DeskFocus desk;
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kGuest), (Settled{.focuses = {true}}));
}

TEST(DeskFocusTest, AKeyWithNoPressPendingGoesAtOnce) {
  DeskFocus desk;
  EXPECT_TRUE(desk.Key(1));
}

TEST(DeskFocusTest, AKeyTypedBeforeAPressIsNotHeldBehindIt) {
  DeskFocus desk;
  EXPECT_TRUE(desk.Key(1));
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kGuest), (Settled{.focuses = {true}}));
}

TEST(DeskFocusTest, ADroppedPressMovesNothing) {
  DeskFocus desk;
  desk.PressStarted();
  desk.Key(1);
  EXPECT_EQ(desk.PressLanded(Landed::kNowhere),
            (Settled{.focuses = {false}, .released = {1}}));
}

// The browser knows only that the press is the shell's. What was drawn there,
// a menu over a window or the window, only the shell's document knows.
TEST(DeskFocusTest, APressOnShellWaitsForTheShellsAnswer) {
  DeskFocus desk;
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kShell), Settled());
  EXPECT_FALSE(desk.Key(1));
  EXPECT_EQ(desk.PressAnswered(ShellAnswer{.takes = true}),
            (Settled{.focuses = {true}, .released = {1}}));
  EXPECT_TRUE(desk.Key(2));
}

// A menu drawn over a field or a window: the page keeps typing.
TEST(DeskFocusTest, AnAnswerThatKeepsMovesNothing) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  desk.Key(1);
  EXPECT_EQ(desk.PressAnswered(ShellAnswer{.takes = false}),
            (Settled{.focuses = {false}, .released = {1}}));
}

// The page's press landed first, but the press before it was the shell's: the
// focus moves in the order the person pressed.
TEST(DeskFocusTest, APressAfterAnUnansweredOneSettlesAfterIt) {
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

TEST(DeskFocusTest, KeysWaitOnlyForThePressesBeforeThem) {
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

TEST(DeskFocusTest, NoWindowHasTheKeysAtFirst) {
  DeskFocus desk;
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, APressOnAnAppGivesItsWindowTheKeys) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  EXPECT_EQ(desk.PressAnswered(ShellAnswer{.takes = true, .window = "term"}),
            (Settled{.focuses = {true}}));
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// The keys typed as a window was pressed are that window's.
TEST(DeskFocusTest, KeysHeldBehindAPressGoWhereItSendsThem) {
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
TEST(DeskFocusTest, APressOnAPageTakesTheKeysFromAWindow) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, APressOnAFieldTakesTheKeysFromAWindow) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  desk.PressAnswered(ShellAnswer{.takes = true});
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, APressThatKeepsLeavesAWindowTheKeys) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  desk.PressAnswered(ShellAnswer{.takes = false});
  desk.PressStarted();
  desk.PressLanded(Landed::kNowhere);
  EXPECT_EQ(desk.KeyWindow(), "term");
}

TEST(DeskFocusTest, AWindowThatClosesGivesTheKeysBack) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.WindowClosed("foot");
  EXPECT_EQ(desk.KeyWindow(), "term");
  desk.WindowClosed("term");
  EXPECT_EQ(desk.KeyWindow(), "");
}

// The shell took the window off its page, as on a switch of workspace: keys
// for it would go where nobody sees them.
TEST(DeskFocusTest, AWindowThatLeavesThePageGivesTheKeysBack) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.WindowLeftPage("foot");
  EXPECT_EQ(desk.KeyWindow(), "term");
  desk.WindowLeftPage("term");
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, AWindowLeavingThePageTakesNoKeysFromAPage) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  desk.WindowLeftPage("term");
  // The page still has them, so a window the compositor focuses gets none.
  desk.CompositorFocused("foot");
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, TheShellCanTakeTheKeysBack) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.FocusWindow("");
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, TheCompositorCanMoveTheKeysBetweenWindows) {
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
TEST(DeskFocusTest, TheCompositorTakesNoKeysFromAPage) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  desk.CompositorFocused("term");
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, AWindowCanTakeTheKeysFromAPageWhenTheShellAsks) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  desk.FocusWindow("term");
  EXPECT_EQ(desk.KeyWindow(), "term");
}

TEST(DeskFocusTest, APressOnAPageAtALockedDeskMovesNothing) {
  DeskFocus desk;
  desk.SetLocked(true);
  desk.PressStarted();
  EXPECT_EQ(desk.PressLanded(Landed::kGuest), (Settled{.focuses = {false}}));
}

// The lock screen's password field.
TEST(DeskFocusTest, AFieldTakesTheFocusAtALockedDesk) {
  DeskFocus desk;
  desk.SetLocked(true);
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  EXPECT_EQ(desk.PressAnswered(ShellAnswer{.takes = true}),
            (Settled{.focuses = {true}}));
}

// The compositor refuses a window's keys while locked, so they would reach
// nothing, and the passphrase must reach the lock screen.
TEST(DeskFocusTest, NoWindowGetsTheKeysAtALockedDesk) {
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

using Grant = DeskFocus::Grant;

TEST(DeskFocusTest, InputsAreNumberedInOrder) {
  DeskFocus desk;
  const DeskFocus::Serial press = desk.PressStarted();
  const DeskFocus::Serial key = desk.Stamp();
  EXPECT_LT(press, key);
  EXPECT_LT(key, desk.PressStarted());
}

TEST(DeskFocusTest, ARequestWithNoNewerPressIsGranted) {
  DeskFocus desk;
  const DeskFocus::Serial press = desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  EXPECT_EQ(desk.Request("term", press),
            (Settled{.grants = {Grant{.window = "term", .granted = true}}}));
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// A person clicks a taskbar entry and then the page at once; a busy shell asks
// for the entry's window after both.
TEST(DeskFocusTest, ARequestOlderThanAPressThatFocusedIsRefused) {
  DeskFocus desk;
  const DeskFocus::Serial entry = desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  desk.PressAnswered(ShellAnswer{.takes = false});
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  EXPECT_EQ(desk.Request("term", entry),
            (Settled{.grants = {Grant{.window = "term", .granted = false}}}));
  EXPECT_EQ(desk.KeyWindow(), "");
}

// The page had the keys already: the press in it moved nothing, and still
// says where the person wants them.
TEST(DeskFocusTest, APressThatKeepsAPageFocusedStillWinsOverAnOlderRequest) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  const DeskFocus::Serial entry = desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  desk.PressAnswered(ShellAnswer{.takes = false});
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  EXPECT_FALSE(desk.Request("term", entry).grants.front().granted);
}

// A press on a button drawn over the page moves no focus, so it makes no
// request stale.
TEST(DeskFocusTest, APressThatKeepsMakesNoRequestStale) {
  DeskFocus desk;
  const DeskFocus::Serial entry = desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  desk.PressAnswered(ShellAnswer{.takes = false});
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  desk.PressAnswered(ShellAnswer{.takes = false});
  EXPECT_TRUE(desk.Request("term", entry).grants.front().granted);
}

// A shell chord the shell answered after the press: the chord is newer.
TEST(DeskFocusTest, ARequestForAKeyAfterAPressIsGranted) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  const DeskFocus::Serial chord = desk.Stamp();
  EXPECT_TRUE(desk.Request("term", chord).grants.front().granted);
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// A stale request for the shell's own document: the page keeps the keys.
TEST(DeskFocusTest, AStaleRequestForTheShellIsRefused) {
  DeskFocus desk;
  const DeskFocus::Serial entry = desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  EXPECT_EQ(desk.Request("", entry),
            (Settled{.grants = {Grant{.window = "", .granted = false}}}));
}

// The shell's answer and its request travel apart: the request can come
// first. It is decided right after its press, so keys typed after the press
// follow it.
TEST(DeskFocusTest, ARequestForAPressStillSettlingWaitsForIt) {
  DeskFocus desk;
  const DeskFocus::Serial entry = desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  EXPECT_FALSE(desk.Key(desk.Stamp()));
  EXPECT_EQ(desk.Request("term", entry), Settled());
  const Settled settled = desk.PressAnswered(ShellAnswer{.takes = false});
  EXPECT_EQ(settled.focuses, std::vector<bool>({false}));
  EXPECT_EQ(settled.grants,
            std::vector<Grant>({Grant{.window = "term", .granted = true}}));
  EXPECT_EQ(settled.released.size(), 1u);
  EXPECT_EQ(desk.KeyWindow(), "term");
}

TEST(DeskFocusTest, AWaitingRequestStillGivesWayToALaterPress) {
  DeskFocus desk;
  const DeskFocus::Serial entry = desk.PressStarted();
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  desk.PressLanded(Landed::kGuest);
  desk.Request("term", entry);
  const Settled settled = desk.PressAnswered(ShellAnswer{.takes = false});
  EXPECT_EQ(settled.focuses, std::vector<bool>({false, true}));
  EXPECT_EQ(settled.grants,
            std::vector<Grant>({Grant{.window = "term", .granted = true}}));
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, NoRequestGivesAWindowTheKeysAtALockedDesk) {
  DeskFocus desk;
  desk.SetLocked(true);
  EXPECT_FALSE(desk.Request("term", desk.Stamp()).grants.front().granted);
  EXPECT_EQ(desk.KeyWindow(), "");
}

}  // namespace
}  // namespace domicile
