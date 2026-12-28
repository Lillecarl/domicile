// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/app_scope.h"

#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace domicile {
namespace {

TEST(AppScopeTest, AnAppAtTheRootHasItsWholeSite) {
  const GURL start("https://chat.example/?source=pwa");
  EXPECT_TRUE(InAppScope(start, GURL("https://chat.example/")));
  EXPECT_TRUE(InAppScope(start, GURL("https://chat.example/room/7?m=1#last")));
}

TEST(AppScopeTest, AnAppInAFolderHasThatFolder) {
  const GURL start("https://example.com/mail/inbox.html");
  EXPECT_TRUE(InAppScope(start, GURL("https://example.com/mail/message/3")));
  EXPECT_FALSE(InAppScope(start, GURL("https://example.com/")));
  EXPECT_FALSE(InAppScope(start, GURL("https://example.com/mailing/list")));
}

TEST(AppScopeTest, AnotherOriginIsAnotherApps) {
  const GURL start("https://chat.example/");
  EXPECT_FALSE(InAppScope(start, GURL("https://example.com/")));
  EXPECT_FALSE(InAppScope(start, GURL("http://chat.example/")));
  EXPECT_FALSE(InAppScope(start, GURL("https://chat.example:8443/")));
}

TEST(AppScopeTest, AnAddressWithNoOriginIsNoApps) {
  EXPECT_FALSE(InAppScope(GURL(), GURL()));
  EXPECT_FALSE(InAppScope(GURL("about:blank"), GURL("about:blank")));
}

}  // namespace
}  // namespace domicile
