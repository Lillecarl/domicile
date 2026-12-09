// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_focus.h"

#include <deque>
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

// A desk whose presses land, and are answered, in the order they started, as
// most cases need. `DeskFocus::PressLanded` takes the press by its serial.
class InOrder : public DeskFocus {
 public:
  using DeskFocus::PressAnswered;
  using DeskFocus::PressLanded;

  Serial PressStarted() {
    const Serial press = DeskFocus::PressStarted();
    targeting_.push_back(press);
    return press;
  }

  void PressLanded(Landed where) {
    const Serial press = targeting_.front();
    targeting_.pop_front();
    if (where == Landed::kShell) {
      answering_.push_back(press);
    }
    PressLanded(press, where);
  }

  void PressAnswered(ShellAnswer answer) {
    const Serial press = answering_.front();
    answering_.pop_front();
    PressAnswered(press, std::move(answer));
  }

 private:
  std::deque<Serial> targeting_;
  std::deque<Serial> answering_;
};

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

Settled Land(InOrder& desk, Landed where) {
  desk.PressLanded(where);
  return Drain(desk);
}

Settled Answer(InOrder& desk, ShellAnswer answer) {
  desk.PressAnswered(std::move(answer));
  return Drain(desk);
}

void Compositor(InOrder& desk, std::string window) {
  desk.CompositorFocused(std::move(window));
  Drain(desk);
}

Settled Ask(InOrder& desk, std::string window, DeskFocus::Serial serial) {
  desk.Request(std::move(window), serial);
  return Drain(desk);
}

TEST(DeskFocusTest, APressOnAPageFocusesIt) {
  InOrder desk;
  desk.PressStarted();
  EXPECT_EQ(Land(desk, Landed::kGuest), (Settled{.focuses = {true}}));
}

TEST(DeskFocusTest, AKeyWithNoPressPendingGoesAtOnce) {
  InOrder desk;
  EXPECT_TRUE(desk.Key(1));
}

TEST(DeskFocusTest, AKeyTypedBeforeAPressIsNotHeldBehindIt) {
  InOrder desk;
  EXPECT_TRUE(desk.Key(1));
  desk.PressStarted();
  EXPECT_EQ(Land(desk, Landed::kGuest), (Settled{.focuses = {true}}));
}

TEST(DeskFocusTest, ADroppedPressMovesNothing) {
  InOrder desk;
  desk.PressStarted();
  desk.Key(1);
  EXPECT_EQ(Land(desk, Landed::kNowhere),
            (Settled{.focuses = {false}, .released = {1}}));
}

// The browser knows only that the press is the shell's. What was drawn there,
// a menu over a window or the window, only the shell's document knows.
TEST(DeskFocusTest, APressOnShellWaitsForTheShellsAnswer) {
  InOrder desk;
  desk.PressStarted();
  EXPECT_EQ(Land(desk, Landed::kShell), Settled());
  EXPECT_FALSE(desk.Key(1));
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = true}),
            (Settled{.focuses = {true}, .released = {1}}));
  EXPECT_TRUE(desk.Key(2));
}

// A menu drawn over a field or a window: the page keeps typing.
TEST(DeskFocusTest, AnAnswerThatKeepsMovesNothing) {
  InOrder desk;
  desk.PressStarted();
  Land(desk, Landed::kShell);
  desk.Key(1);
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = false}),
            (Settled{.focuses = {false}, .released = {1}}));
}

// The page's press landed first, but the press before it was the shell's: the
// focus moves in the order the person pressed.
TEST(DeskFocusTest, APressAfterAnUnansweredOneSettlesAfterIt) {
  InOrder desk;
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
  InOrder desk;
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
  InOrder desk;
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, APressOnAnAppGivesItsWindowTheKeys) {
  InOrder desk;
  desk.PressStarted();
  Land(desk, Landed::kShell);
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = true, .window = "term"}),
            (Settled{.focuses = {true}}));
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// The keys typed as a window was pressed are that window's.
TEST(DeskFocusTest, KeysHeldBehindAPressGoWhereItSendsThem) {
  InOrder desk;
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
  InOrder desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, APressOnAFieldTakesTheKeysFromAWindow) {
  InOrder desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  Land(desk, Landed::kShell);
  Answer(desk, ShellAnswer{.takes = true});
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, APressThatKeepsLeavesAWindowTheKeys) {
  InOrder desk;
  desk.FocusWindow("term");
  desk.PressStarted();
  Land(desk, Landed::kShell);
  Answer(desk, ShellAnswer{.takes = false});
  desk.PressStarted();
  Land(desk, Landed::kNowhere);
  EXPECT_EQ(desk.KeyWindow(), "term");
}

TEST(DeskFocusTest, AWindowThatClosesGivesTheKeysBack) {
  InOrder desk;
  desk.FocusWindow("term");
  desk.WindowClosed("foot");
  EXPECT_EQ(desk.KeyWindow(), "term");
  desk.WindowClosed("term");
  EXPECT_EQ(desk.KeyWindow(), "");
}

// The shell took the window off its page, as on a switch of workspace: keys
// for it would go where nobody sees them.
TEST(DeskFocusTest, AWindowThatLeavesThePageGivesTheKeysBack) {
  InOrder desk;
  desk.FocusWindow("term");
  desk.WindowLeftPage("foot");
  EXPECT_EQ(desk.KeyWindow(), "term");
  desk.WindowLeftPage("term");
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, AWindowLeavingThePageTakesNoKeysFromAPage) {
  InOrder desk;
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  desk.WindowLeftPage("term");
  // The page still has them, so a window the compositor focuses gets none.
  Compositor(desk, "foot");
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, TheShellCanTakeTheKeysBack) {
  InOrder desk;
  desk.FocusWindow("term");
  desk.FocusWindow("");
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, TheCompositorCanMoveTheKeysBetweenWindows) {
  InOrder desk;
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
  InOrder desk;
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  Compositor(desk, "term");
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, AWindowCanTakeTheKeysFromAPageWhenTheShellAsks) {
  InOrder desk;
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  desk.FocusWindow("term");
  EXPECT_EQ(desk.KeyWindow(), "term");
}

TEST(DeskFocusTest, APressOnAPageAtALockedDeskMovesNothing) {
  InOrder desk;
  desk.SetLocked(true);
  desk.PressStarted();
  EXPECT_EQ(Land(desk, Landed::kGuest), (Settled{.focuses = {false}}));
}

// The lock screen's password field.
TEST(DeskFocusTest, AFieldTakesTheFocusAtALockedDesk) {
  InOrder desk;
  desk.SetLocked(true);
  desk.PressStarted();
  Land(desk, Landed::kShell);
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = true}),
            (Settled{.focuses = {true}}));
}

// The compositor refuses a window's keys while locked, so they would reach
// nothing, and the passphrase must reach the lock screen.
TEST(DeskFocusTest, NoWindowGetsTheKeysAtALockedDesk) {
  InOrder desk;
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
  InOrder desk;
  const DeskFocus::Serial press = desk.PressStarted();
  const DeskFocus::Serial key = desk.Stamp();
  EXPECT_LT(press, key);
  EXPECT_LT(key, desk.PressStarted());
}

TEST(DeskFocusTest, ARequestWithNoNewerPressIsGranted) {
  InOrder desk;
  const DeskFocus::Serial press = desk.PressStarted();
  Land(desk, Landed::kGuest);
  EXPECT_EQ(Ask(desk, "term", press),
            (Settled{.grants = {Grant{.window = "term", .granted = true}}}));
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// A person clicks a taskbar entry and then the page at once; a busy shell asks
// for the entry's window after both.
TEST(DeskFocusTest, ARequestOlderThanAPressThatFocusedIsRefused) {
  InOrder desk;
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
  InOrder desk;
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
  InOrder desk;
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
  InOrder desk;
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  const DeskFocus::Serial chord = desk.Stamp();
  EXPECT_TRUE(Ask(desk, "term", chord).grants.front().granted);
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// A stale request for the shell's own document: the page keeps the keys.
TEST(DeskFocusTest, AStaleRequestForTheShellIsRefused) {
  InOrder desk;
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
  InOrder desk;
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
  InOrder desk;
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
  InOrder desk;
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
  InOrder desk;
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
  InOrder desk;
  const DeskFocus::Serial entry = desk.PressStarted();
  Land(desk, Landed::kShell);
  Ask(desk, "term", entry);
  Ask(desk, "foot", entry);
  Answer(desk, ShellAnswer{.takes = false});
  EXPECT_EQ(desk.KeyWindow(), "foot");
}

TEST(DeskFocusTest, ACompositorFocusWaitsBehindTheKeysTypedBeforeIt) {
  InOrder desk;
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
  InOrder desk;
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
  InOrder desk;
  desk.PressStarted();
  Land(desk, Landed::kShell);
  desk.WindowClosed("term");
  EXPECT_EQ(Answer(desk, ShellAnswer{.takes = true, .window = "term"}),
            (Settled{.focuses = {false}}));
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, AnAskForAClosedWindowIsRefused) {
  InOrder desk;
  desk.WindowClosed("term");
  EXPECT_EQ(Ask(desk, "term", desk.Stamp()),
            (Settled{.grants = {{.window = "term", .granted = false}}}));
  EXPECT_EQ(desk.KeyWindow(), "");
}

TEST(DeskFocusTest, TheCompositorsWordOfAClosedWindowMovesNothing) {
  InOrder desk;
  desk.PressStarted();
  desk.CompositorFocused("term");
  desk.WindowClosed("term");
  Land(desk, Landed::kNowhere);
  EXPECT_EQ(desk.KeyWindow(), "");
}

// A compositor that restarts numbers its windows from the start again.
TEST(DeskFocusTest, ANewCompositorsWindowMayHaveAClosedOnesId) {
  InOrder desk;
  desk.WindowClosed("term");
  desk.CompositorReplaced();
  EXPECT_TRUE(Ask(desk, "term", desk.Stamp()).grants.front().granted);
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// A workspace switch takes a window off the page while the compositor's
// focus of it waits behind a press: the window gets no keys from it.
TEST(DeskFocusTest, AWaitingFocusOfAWindowOffThePageMovesNothing) {
  InOrder desk;
  desk.PressStarted();
  desk.CompositorFocused("term");
  desk.WindowLeftPage("term");
  EXPECT_EQ(Land(desk, Landed::kNowhere), (Settled{.focuses = {false}}));
  EXPECT_EQ(desk.KeyWindow(), "");
}

// A tap lands at once, while a press before it waits on a hit test. The tap
// waits for the press, and so do the keys after the press.
TEST(DeskFocusTest, APressLandedOutOfOrderSettlesInOrder) {
  DeskFocus desk;
  const DeskFocus::Serial press = desk.PressStarted();
  desk.Key(1);
  const DeskFocus::Serial tap = desk.PressStarted();
  desk.Key(2);
  desk.PressLanded(tap, Landed::kGuest);
  EXPECT_EQ(Drain(desk), Settled());
  desk.PressLanded(press, Landed::kShell);
  EXPECT_EQ(Drain(desk), Settled());
  desk.PressAnswered(press, ShellAnswer{.takes = true, .window = "term"});
  EXPECT_EQ(Drain(desk),
            (Settled{.focuses = {true, true}, .released = {1, 2}}));
  EXPECT_EQ(desk.KeyWindow(), "");
}

// A window opens and a key follows at once: the key waits until the shell
// handled the window, and goes where the shell's ask sent the focus.
TEST(DeskFocusTest, AKeyAfterAShellEventGoesWhereTheShellSendsTheFocus) {
  InOrder desk;
  desk.FocusWindow("term");
  const DeskFocus::Serial opened = desk.Stamp();
  desk.ShellEvent(opened);
  const DeskFocus::Serial key = desk.Stamp();
  EXPECT_FALSE(desk.Key(key));
  EXPECT_EQ(Ask(desk, "vim", opened), Settled());
  EXPECT_TRUE(desk.EventWaits(opened));
  desk.EventHandled(opened);
  EXPECT_FALSE(desk.EventWaits(opened));
  EXPECT_EQ(Drain(desk),
            (Settled{.released = {key},
                     .grants = {Grant{.window = "vim", .granted = true}}}));
  EXPECT_EQ(desk.KeyWindow(), "vim");
}

// A click in a page, then a hover over a window, and a key typed at once.
// The key waits until the shell says it handled the hover, and the shell's
// ask from the hover reaches the owner before that: the ask goes first.
TEST(DeskFocusTest, AnAskBeforeTheShellSaysItHandledItsInputGoesBeforeTheKeys) {
  InOrder desk;
  const DeskFocus::Serial click = desk.PressStarted();
  Land(desk, Landed::kGuest);
  EXPECT_EQ(Drain(desk), Settled());
  const DeskFocus::Serial key = desk.Stamp();
  desk.KeyEvent(key, {key});
  desk.Request("term", click);
  EXPECT_EQ(desk.Next(), std::nullopt);
  desk.EventHandled(key);
  EXPECT_EQ(desk.Next(),
            (Step{.kind = Step::Kind::kGrant,
                  .grant = DeskFocus::Grant{.window = "term", .granted = true}}));
  EXPECT_EQ(desk.Next(), (Step{.kind = Step::Kind::kKey, .key = key}));
}

// An ask from input older than a key came while the key waited for that
// input: it goes before the key's mark. A newer ask goes after the keys.
TEST(DeskFocusTest, AKeysMarkGoesAfterAnAskFromOlderInput) {
  InOrder desk;
  const DeskFocus::Serial hover = desk.Stamp();
  const DeskFocus::Serial key = desk.Stamp();
  desk.Request("term", hover);
  desk.Request("files", desk.Stamp());
  const DeskFocus::Serial mark = desk.Stamp();
  desk.KeyEvent(mark, {key});
  EXPECT_EQ(desk.Next(),
            (Step{.kind = Step::Kind::kGrant,
                  .grant = DeskFocus::Grant{.window = "term", .granted = true}}));
  EXPECT_EQ(desk.Next(), std::nullopt);
  desk.EventHandled(mark);
  EXPECT_EQ(desk.Next(), (Step{.kind = Step::Kind::kKey, .key = key}));
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// The shell handled the event and moved nothing: the keys go where they were.
TEST(DeskFocusTest, AShellEventTheShellIgnoresMovesNothing) {
  InOrder desk;
  desk.FocusWindow("term");
  const DeskFocus::Serial closed = desk.Stamp();
  desk.ShellEvent(closed);
  EXPECT_FALSE(desk.Key(desk.Stamp()));
  desk.EventHandled(closed);
  EXPECT_EQ(Drain(desk).released.size(), 1u);
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// A page had the keys by a press; a window opens after it, and the shell
// gives it the keys: the window is newer than the press.
TEST(DeskFocusTest, AnAskForAWindowThatOpenedAfterAPressIsGranted) {
  InOrder desk;
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  const DeskFocus::Serial opened = desk.Stamp();
  desk.ShellEvent(opened);
  desk.EventHandled(opened);
  EXPECT_EQ(Drain(desk), Settled());
  EXPECT_TRUE(Ask(desk, "term", opened).grants.front().granted);
  EXPECT_EQ(desk.KeyWindow(), "term");
}

// A press after the event still wins over the shell's ask for it.
TEST(DeskFocusTest, APressAfterAShellEventWinsOverItsAsk) {
  InOrder desk;
  const DeskFocus::Serial opened = desk.Stamp();
  desk.ShellEvent(opened);
  desk.PressStarted();
  Land(desk, Landed::kGuest);
  desk.EventHandled(opened);
  Drain(desk);
  EXPECT_FALSE(Ask(desk, "term", opened).grants.front().granted);
}

// Meta+2 goes, and the keys typed after it wait behind it, the ones already
// waiting and the ones Next gave back but that have not gone. They go where
// the shell's answer to the chord sent the focus.
TEST(DeskFocusTest, TheKeysAfterAChordWaitForTheShellsAnswer) {
  InOrder desk;
  desk.PressStarted();
  const DeskFocus::Serial chord = desk.Stamp();
  EXPECT_FALSE(desk.Key(chord));
  EXPECT_FALSE(desk.Key(chord + 100));
  EXPECT_FALSE(desk.Key(chord + 101));
  desk.PressLanded(Landed::kGuest);
  EXPECT_EQ(desk.Next()->kind, Step::Kind::kPress);
  EXPECT_EQ(desk.Next()->key, chord);
  EXPECT_EQ(desk.Next()->key, chord + 100);
  // chord + 100 was given back but waits in the owner for input before it.
  desk.KeyEvent(chord, {chord + 100});
  EXPECT_EQ(Drain(desk), Settled());
  EXPECT_EQ(Ask(desk, "", chord), Settled());
  desk.EventHandled(chord);
  EXPECT_EQ(Drain(desk),
            (Settled{.released = {chord + 100, chord + 101},
                     .grants = {Grant{.window = "", .granted = true}}}));
}

// A shell that went away handles nothing: the keys after its events go.
TEST(DeskFocusTest, TheKeysAfterAnEventGoWhenTheShellIsGone) {
  InOrder desk;
  const DeskFocus::Serial opened = desk.Stamp();
  desk.ShellEvent(opened);
  const DeskFocus::Serial key = desk.Stamp();
  EXPECT_FALSE(desk.Key(key));
  desk.EventsGone();
  EXPECT_EQ(Drain(desk), (Settled{.released = {key}}));
}

}  // namespace
}  // namespace domicile
