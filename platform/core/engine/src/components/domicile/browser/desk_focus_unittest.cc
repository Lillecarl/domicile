// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_focus.h"

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

using Landed = DeskFocus::Landed;
using ShellAnswer = DeskFocus::ShellAnswer;
using Step = DeskFocus::Step;

// Every step that became known, by kind, oldest first.
struct Settled {
  std::vector<bool> focuses;
  std::vector<DeskFocus::KeyId> released;
  std::vector<DeskFocus::Grant> grants;

  bool operator==(const Settled&) const = default;
};

Settled Drain(DeskFocus& desk) {
  Settled settled;
  while (std::optional<Step> step = desk.Next()) {
    switch (step->kind) {
      case Step::Kind::kPress:
        settled.focuses.push_back(step->focuses);
        break;
      case Step::Kind::kKey:
        settled.released.push_back(step->key);
        break;
      case Step::Kind::kGrant:
        settled.grants.push_back(step->grant);
        break;
      case Step::Kind::kCompositor:
        break;
    }
  }
  return settled;
}

Settled Land(DeskFocus& desk, Landed where) {
  desk.PressLanded(where);
  return Drain(desk);
}

Settled Answer(DeskFocus& desk, ShellAnswer answer) {
  desk.PressAnswered(std::move(answer));
  return Drain(desk);
}

void Compositor(DeskFocus& desk, std::string window) {
  desk.CompositorFocused(std::move(window));
  Drain(desk);
}

Settled Ask(DeskFocus& desk, std::string window, DeskFocus::Serial serial) {
  desk.Request(std::move(window), serial);
  return Drain(desk);
}

TEST(DeskFocusTest, APressOnAPageFocusesIt) {
  DeskFocus desk;
  desk.PressStarted();
  EXPECT_EQ(Land(desk, Landed::kGuest), (Settled{.focuses = {true}}));
}

TEST(DeskFocusTest, AKeyWithNoPressPendingGoesAtOnce) {
  DeskFocus desk;
  EXPECT_TRUE(desk.Key(1));
}

TEST(DeskFocusTest, AKeyTypedBeforeAPressIsNotHeldBehindIt) {
  DeskFocus desk;
  EXPECT_TRUE(desk.Key(1));
  desk.PressStarted();
  EXPECT_EQ(Land(desk, Landed::kGuest), (Settled{.focuses = {true}}));
}

TEST(DeskFocusTest, ADroppedPressMovesNothing) {
  DeskFocus desk;
  desk.PressStarted();
  desk.Key(1);
  EXPECT_EQ(Land(desk, Landed::kNowhere),
            (Settled{.focuses = {false}, .released = {1}}));
}

// The browser knows only that the press is the shell's. What was drawn there,
// a menu over a window or the window, only the shell's document knows.
TEST(DeskFocusTest, APressOnShellWaitsForTheShellsAnswer) {
  DeskFocus desk;
  desk.PressStarted();
  EXPECT_EQ(Land(desk, Landed::kShell), Settled());
  EXPECT_FALSE(desk.Key(1));
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = true}),
            (Settled{.focuses = {true}, .released = {1}}));
  EXPECT_TRUE(desk.Key(2));
}

// A menu drawn over a field or a window: the page keeps typing.
TEST(DeskFocusTest, AnAnswerThatKeepsMovesNothing) {
  DeskFocus desk;
  desk.PressStarted();
  Land(desk, Landed::kShell);
  desk.Key(1);
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = false}),
            (Settled{.focuses = {false}, .released = {1}}));
}

// The page's press landed first, but the press before it was the shell's: the
// focus moves in the order the person pressed.
TEST(DeskFocusTest, APressAfterAnUnansweredOneSettlesAfterIt) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressStarted();
  EXPECT_EQ(Land(desk, Landed::kShell), Settled());
  EXPECT_FALSE(desk.Key(1));
  EXPECT_EQ(Land(desk, Landed::kGuest), Settled());
  EXPECT_FALSE(desk.Key(2));
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = false}),
            (Settled{.focuses = {false, true}, .released = {1, 2}}));
}

TEST(DeskFocusTest, KeysWaitOnlyForThePressesBeforeThem) {
  DeskFocus desk;
  desk.PressStarted();
  desk.Key(1);
  desk.PressStarted();
  desk.Key(2);
  EXPECT_EQ(Land(desk, Landed::kGuest),
            (Settled{.focuses = {true}, .released = {1}}));
  EXPECT_EQ(Land(desk, Landed::kShell), Settled());
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = true}),
            (Settled{.focuses = {true}, .released = {2}}));
}

TEST(DeskFocusTest, NoWindowHasTheKeysAtFirst) {
  DeskFocus desk;
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, APressOnAnAppGivesItsWindowTheKeys) {
  DeskFocus desk;
  desk.PressStarted();
  Land(desk, Landed::kShell);
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = true, .window = "term"}),
            (Settled{.focuses = {true}}));
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// The keys typed as a window was pressed are that window's.
TEST(DeskFocusTest, KeysHeldBehindAPressGoWhereItSendsThem) {
  DeskFocus desk;
  desk.FocusWindow("foot");
  desk.PressStarted();
  desk.Key(1);
  Land(desk, Landed::kShell);
  Answer(desk, ShellAnswer{.takes = true, .window = "term"});
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// The press the shell's document never saw: a window kept the keys after a
// person clicked into a page.
TEST(DeskFocusTest, APressOnAPageTakesTheKeysFromAWindow) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, APressOnAFieldTakesTheKeysFromAWindow) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  Land(desk, Landed::kShell);
  Answer(desk, ShellAnswer{.takes = true});
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, APressThatKeepsLeavesAWindowTheKeys) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  Land(desk, Landed::kShell);
  Answer(desk, ShellAnswer{.takes = false});
  desk.PressStarted();
  Land(desk, Landed::kNowhere);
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
  Land(desk, Landed::kGuest);
  desk.WindowLeftPage("term");
  // The page still has them, so a window the compositor focuses gets none.
  Compositor(desk, "foot");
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
  Compositor(desk, "foot");
  EXPECT_EQ(desk.KeyWindow(), "foot");
  Compositor(desk, "");
  EXPECT_EQ(desk.KeyWindow(), "");
  Compositor(desk, "term");
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// A window that opens while a person types into a page does not take the
// rest of what they type.
TEST(DeskFocusTest, TheCompositorTakesNoKeysFromAPage) {
  DeskFocus desk;
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  Compositor(desk, "term");
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, AWindowCanTakeTheKeysFromAPageWhenTheShellAsks) {
  DeskFocus desk;
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  desk.FocusWindow("term");
  EXPECT_EQ(desk.KeyWindow(), "term");
}

TEST(DeskFocusTest, APressOnAPageAtALockedDeskMovesNothing) {
  DeskFocus desk;
  desk.SetLocked(true);
  desk.PressStarted();
  EXPECT_EQ(Land(desk, Landed::kGuest), (Settled{.focuses = {false}}));
}

// The lock screen's password field.
TEST(DeskFocusTest, AFieldTakesTheFocusAtALockedDesk) {
  DeskFocus desk;
  desk.SetLocked(true);
  desk.PressStarted();
  Land(desk, Landed::kShell);
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = true}),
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
  Land(desk, Landed::kShell);
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = true, .window = "term"}),
            (Settled{.focuses = {false}}));
  desk.FocusWindow("term");
  Compositor(desk, "term");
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
  Land(desk, Landed::kGuest);
  EXPECT_EQ(Ask(desk, "term", press),
            (Settled{.grants = {Grant{.window = "term", .granted = true}}}));
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// A person clicks a taskbar entry and then the page at once; a busy shell asks
// for the entry's window after both.
TEST(DeskFocusTest, ARequestOlderThanAPressThatFocusedIsRefused) {
  DeskFocus desk;
  const DeskFocus::Serial entry = desk.PressStarted();
  Land(desk, Landed::kShell);
  Answer(desk, ShellAnswer{.takes = false});
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  EXPECT_EQ(Ask(desk, "term", entry),
            (Settled{.grants = {Grant{.window = "term", .granted = false}}}));
  EXPECT_EQ(desk.KeyWindow(), "");
}

// The page had the keys already: the press in it moved nothing, and still
// says where the person wants them.
TEST(DeskFocusTest, APressThatKeepsAPageFocusedStillWinsOverAnOlderRequest) {
  DeskFocus desk;
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  const DeskFocus::Serial entry = desk.PressStarted();
  Land(desk, Landed::kShell);
  Answer(desk, ShellAnswer{.takes = false});
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  EXPECT_FALSE(Ask(desk, "term", entry).grants.front().granted);
}

// A press on a button drawn over the page moves no focus, so it makes no
// request stale.
TEST(DeskFocusTest, APressThatKeepsMakesNoRequestStale) {
  DeskFocus desk;
  const DeskFocus::Serial entry = desk.PressStarted();
  Land(desk, Landed::kShell);
  Answer(desk, ShellAnswer{.takes = false});
  desk.PressStarted();
  Land(desk, Landed::kShell);
  Answer(desk, ShellAnswer{.takes = false});
  EXPECT_TRUE(Ask(desk, "term", entry).grants.front().granted);
}

// A shell chord the shell answered after the press: the chord is newer.
TEST(DeskFocusTest, ARequestForAKeyAfterAPressIsGranted) {
  DeskFocus desk;
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  const DeskFocus::Serial chord = desk.Stamp();
  EXPECT_TRUE(Ask(desk, "term", chord).grants.front().granted);
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// A stale request for the shell's own document: the page keeps the keys.
TEST(DeskFocusTest, AStaleRequestForTheShellIsRefused) {
  DeskFocus desk;
  const DeskFocus::Serial entry = desk.PressStarted();
  Land(desk, Landed::kGuest);
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  EXPECT_EQ(Ask(desk, "", entry),
            (Settled{.grants = {Grant{.window = "", .granted = false}}}));
}

// The shell's answer and its request travel apart: the request can come
// first. It is decided right after its press, so keys typed after the press
// follow it.
TEST(DeskFocusTest, ARequestForAPressStillSettlingWaitsForIt) {
  DeskFocus desk;
  const DeskFocus::Serial entry = desk.PressStarted();
  Land(desk, Landed::kShell);
  EXPECT_FALSE(desk.Key(desk.Stamp()));
  EXPECT_EQ(Ask(desk, "term", entry), Settled());
  const Settled settled = Answer(desk, ShellAnswer{.takes = false});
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
  Land(desk, Landed::kShell);
  Land(desk, Landed::kGuest);
  Ask(desk, "term", entry);
  const Settled settled = Answer(desk, ShellAnswer{.takes = false});
  EXPECT_EQ(settled.focuses, std::vector<bool>({false, true}));
  EXPECT_EQ(settled.grants,
            std::vector<Grant>({Grant{.window = "term", .granted = true}}));
  EXPECT_EQ(desk.KeyWindow(), "");
}

// The steps come out one at a time, each applied as it is taken: a key typed
// before a press goes where the focus was before that press moves it.
TEST(DeskFocusTest, AKeyGoesBeforeALaterPressMovesTheFocus) {
  DeskFocus desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  EXPECT_FALSE(desk.Key(1));
  desk.PressStarted();
  desk.PressLanded(Landed::kGuest);
  desk.PressAnswered(ShellAnswer{.takes = false});
  EXPECT_EQ(desk.Next(), (Step{.kind = Step::Kind::kPress}));
  EXPECT_EQ(desk.Next(), (Step{.kind = Step::Kind::kKey, .key = 1}));
  EXPECT_EQ(desk.KeyWindow(), "term");
  EXPECT_EQ(desk.Next(), (Step{.kind = Step::Kind::kPress, .focuses = true}));
  EXPECT_EQ(desk.KeyWindow(), "");
  EXPECT_EQ(desk.Next(), std::nullopt);
}

// The shell asks for an input it handled before a press still settling: the
// ask comes after the keys typed behind that press, which go first.
TEST(DeskFocusTest, AnAskForAnOlderInputWaitsBehindTheKeysTypedBeforeIt) {
  DeskFocus desk;
  const DeskFocus::Serial entry = desk.PressStarted();
  Land(desk, Landed::kGuest);
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  EXPECT_FALSE(desk.Key(2));
  desk.Request("term", entry);
  EXPECT_EQ(desk.Next(), std::nullopt);
  desk.PressAnswered(ShellAnswer{.takes = false});
  EXPECT_EQ(desk.Next(), (Step{.kind = Step::Kind::kPress}));
  EXPECT_EQ(desk.Next(), (Step{.kind = Step::Kind::kKey, .key = 2}));
  EXPECT_EQ(desk.KeyWindow(), "");
  EXPECT_EQ(desk.Next(),
            (Step{.kind = Step::Kind::kGrant,
                  .grant = DeskFocus::Grant{.window = "term", .granted = true}}));
  EXPECT_EQ(desk.KeyWindow(), "term");
}

TEST(DeskFocusTest, TwoAsksForOnePressAreDecidedInTheOrderTheyCame) {
  DeskFocus desk;
  const DeskFocus::Serial entry = desk.PressStarted();
  Land(desk, Landed::kShell);
  Ask(desk, "term", entry);
  Ask(desk, "foot", entry);
  Answer(desk, ShellAnswer{.takes = false});
  EXPECT_EQ(desk.KeyWindow(), "foot");
}

TEST(DeskFocusTest, ACompositorFocusWaitsBehindTheKeysTypedBeforeIt) {
  DeskFocus desk;
  desk.PressStarted();
  desk.PressLanded(Landed::kShell);
  EXPECT_FALSE(desk.Key(1));
  desk.CompositorFocused("term");
  EXPECT_EQ(desk.KeyWindow(), "");
  desk.PressAnswered(ShellAnswer{.takes = false});
  EXPECT_EQ(desk.Next(), (Step{.kind = Step::Kind::kPress}));
  EXPECT_EQ(desk.Next(), (Step{.kind = Step::Kind::kKey, .key = 1}));
  EXPECT_EQ(desk.KeyWindow(), "");
  EXPECT_EQ(desk.Next(),
            (Step{.kind = Step::Kind::kCompositor, .window = "term"}));
  EXPECT_EQ(desk.KeyWindow(), "term");
  EXPECT_EQ(desk.Next(), std::nullopt);
}

TEST(DeskFocusTest, NoRequestGivesAWindowTheKeysAtALockedDesk) {
  DeskFocus desk;
  desk.SetLocked(true);
  EXPECT_FALSE(Ask(desk, "term", desk.Stamp()).grants.front().granted);
  EXPECT_EQ(desk.KeyWindow(), "");
}

// A chord reaches a page with the newest serial of the whole process, so the
// pages of all monitors number their inputs in one order.
TEST(DeskFocusTest, TwoDesksNumberTheirInputsInOneOrder) {
  DeskFocus first;
  DeskFocus second;
  const DeskFocus::Serial key = first.Stamp();
  const DeskFocus::Serial press = second.PressStarted();
  EXPECT_GT(press, key);
  EXPECT_GT(first.Stamp(), press);
}

// Window ids are never reused: a window that closed gets no keys again.
TEST(DeskFocusTest, APressOnTheAppOfAClosedWindowMovesNothing) {
  DeskFocus desk;
  desk.PressStarted();
  Land(desk, Landed::kShell);
  desk.WindowClosed("term");
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = true, .window = "term"}),
            (Settled{.focuses = {false}}));
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, AnAskForAClosedWindowIsRefused) {
  DeskFocus desk;
  desk.WindowClosed("term");
  EXPECT_EQ(Ask(desk, "term", desk.Stamp()),
            (Settled{.grants = {{.window = "term", .granted = false}}}));
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, TheCompositorsWordOfAClosedWindowMovesNothing) {
  DeskFocus desk;
  desk.PressStarted();
  desk.CompositorFocused("term");
  desk.WindowClosed("term");
  Land(desk, Landed::kNowhere);
  EXPECT_EQ(desk.KeyWindow(), "");
}

}  // namespace
}  // namespace domicile
