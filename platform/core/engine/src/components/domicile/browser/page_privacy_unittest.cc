// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/page_privacy.h"

#include <optional>
#include <string>

#include "base/strings/string_number_conversions.h"
#include "content/public/common/referrer.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace domicile {
namespace {

GURL Numbered(size_t number) {
  return GURL("https://ads.example/" + base::NumberToString(number));
}

TEST(BlockedPopupListTest, KeepsTheLastFew) {
  BlockedPopupList list;
  for (size_t i = 0; i <= BlockedPopupList::kMost; ++i) {
    EXPECT_TRUE(list.Add(Numbered(i), content::Referrer(),
                         BlockedPopup::Reason::kNoClick));
  }
  ASSERT_EQ(list.popups().size(), BlockedPopupList::kMost);
  EXPECT_EQ(list.popups().front().url, Numbered(1));
  EXPECT_EQ(list.popups().back().url, Numbered(BlockedPopupList::kMost));
}

TEST(BlockedPopupListTest, LeavesOutAUrlTooLongToSendTheShell) {
  // window.open() in a loop, each with a URL of a few MB.
  BlockedPopupList list;
  EXPECT_FALSE(list.Add(
      GURL("https://ads.example/" +
           std::string(BlockedPopupList::kLongestUrl, 'x')),
      content::Referrer(), BlockedPopup::Reason::kNoClick));
  EXPECT_TRUE(list.popups().empty());
}

TEST(BlockedPopupListTest, GivesEachPopupOnce) {
  BlockedPopupList list;
  list.Add(Numbered(1), content::Referrer(), BlockedPopup::Reason::kAdPopup);
  const int id = list.popups().front().id;

  const std::optional<BlockedPopup> popup = list.Take(id);
  ASSERT_TRUE(popup.has_value());
  EXPECT_EQ(popup->url, Numbered(1));
  EXPECT_EQ(popup->reason, BlockedPopup::Reason::kAdPopup);
  EXPECT_FALSE(list.Take(id).has_value());
}

}  // namespace
}  // namespace domicile
