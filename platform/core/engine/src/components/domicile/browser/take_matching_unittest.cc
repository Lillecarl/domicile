// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/take_matching.h"

#include <memory>
#include <tuple>
#include <vector>

#include "base/functional/callback_helpers.h"
#include "base/test/bind.h"
#include "testing/gmock/include/gmock/gmock.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

using ::testing::ElementsAre;

// Runs a closure when it is destroyed, as a page's end tells its window list.
struct Page {
  int id;
  std::unique_ptr<base::ScopedClosureRunner> ended;
};

std::vector<int> IdsOf(const std::vector<Page>& pages) {
  std::vector<int> ids;
  for (const Page& page : pages) {
    // A moved-from page here is one a reader would crash on.
    EXPECT_TRUE(page.ended);
    ids.push_back(page.id);
  }
  return ids;
}

TEST(TakeMatchingTest, LeavesTheRestWholeBeforeAnyIsDestroyed) {
  std::vector<Page> pages;
  std::vector<std::vector<int>> seen;
  for (int id : {1, 2, 3, 4}) {
    pages.push_back(
        Page{id, std::make_unique<base::ScopedClosureRunner>(
                     base::BindLambdaForTesting(
                         [&] { seen.push_back(IdsOf(pages)); }))});
  }

  {
    const std::vector<Page> taken =
        TakeMatching(pages, [](const Page& page) { return page.id % 2 == 1; });
    EXPECT_THAT(IdsOf(taken), ElementsAre(1, 3));
    EXPECT_TRUE(seen.empty());
  }
  EXPECT_THAT(seen, ElementsAre(ElementsAre(2, 4), ElementsAre(2, 4)));

  // Not told of this one's end, which would read `pages` as it goes.
  for (Page& page : pages) {
    std::ignore = page.ended->Release();
  }
}

TEST(TakeMatchingTest, TakesNothingThatDoesNotMatch) {
  std::vector<int> numbers = {1, 2, 3};
  EXPECT_TRUE(TakeMatching(numbers, [](int number) { return number > 3; })
                  .empty());
  EXPECT_THAT(numbers, ElementsAre(1, 2, 3));
}

}  // namespace
}  // namespace domicile
