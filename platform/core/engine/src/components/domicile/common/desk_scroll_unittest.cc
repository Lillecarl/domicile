// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "ui/events/domicile/desk_scroll.h"

#include <vector>

#include "testing/gmock/include/gmock/gmock.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

using ui::DeskScroll;
using Phase = ui::DeskScroll::Phase;
using Step = ui::DeskScroll::Step;
using testing::ElementsAre;
using testing::IsEmpty;

TEST(DeskScrollTest, AScrollBegunWithMetaIsOnePinch) {
  DeskScroll scroll;
  DeskScroll::Answer answer = scroll.Scroll(Phase::kBegan, true, true);
  EXPECT_TRUE(answer.is_desks);
  EXPECT_THAT(answer.steps, ElementsAre(Step::kBegin, Step::kUpdate));
  // A pinch that ends near 1x makes Chromium animate back to 1x, so an end
  // between two events would zoom against the scroll.
  EXPECT_THAT(scroll.Scroll(Phase::kChanged, true, true).steps,
              ElementsAre(Step::kUpdate));
  EXPECT_THAT(scroll.Scroll(Phase::kChanged, true, false).steps, IsEmpty());
  answer = scroll.Scroll(Phase::kEnded, true, false);
  EXPECT_TRUE(answer.is_desks);
  EXPECT_THAT(answer.steps, ElementsAre(Step::kEnd));
}

TEST(DeskScrollTest, WhoseScrollItIsIsSetAsItBegins) {
  DeskScroll scroll;
  // Meta let go mid-scroll: the desk's until the end.
  scroll.Scroll(Phase::kBegan, true, true);
  EXPECT_THAT(scroll.Scroll(Phase::kChanged, false, true).steps,
              ElementsAre(Step::kUpdate));
  EXPECT_TRUE(scroll.Scroll(Phase::kEnded, false, false).is_desks);

  // Meta pressed mid-scroll: the page's until the end, which it gets.
  EXPECT_FALSE(scroll.Scroll(Phase::kBegan, false, true).is_desks);
  EXPECT_FALSE(scroll.Scroll(Phase::kChanged, true, true).is_desks);
  const DeskScroll::Answer end = scroll.Scroll(Phase::kEnded, true, false);
  EXPECT_FALSE(end.is_desks);
  EXPECT_THAT(end.steps, IsEmpty());
}

TEST(DeskScrollTest, AScrollThatBeginsEndsAnUnfinishedPinch) {
  DeskScroll scroll;
  scroll.Scroll(Phase::kBegan, true, true);
  EXPECT_THAT(scroll.Scroll(Phase::kBegan, true, true).steps,
              ElementsAre(Step::kEnd, Step::kBegin, Step::kUpdate));
  const DeskScroll::Answer pages = scroll.Scroll(Phase::kBegan, false, true);
  EXPECT_FALSE(pages.is_desks);
  EXPECT_THAT(pages.steps, ElementsAre(Step::kEnd));
}

TEST(DeskScrollTest, AnInterruptedScrollZoomsNoMoreAndReachesNoPage) {
  DeskScroll scroll;
  EXPECT_FALSE(scroll.Interrupt());
  scroll.Scroll(Phase::kBegan, true, true);
  EXPECT_TRUE(scroll.Interrupt());
  EXPECT_FALSE(scroll.Interrupt());
  for (const Phase phase : {Phase::kChanged, Phase::kEnded}) {
    const DeskScroll::Answer rest = scroll.Scroll(phase, true, true);
    EXPECT_TRUE(rest.is_desks);
    EXPECT_THAT(rest.steps, IsEmpty());
  }
}

}  // namespace
}  // namespace domicile
