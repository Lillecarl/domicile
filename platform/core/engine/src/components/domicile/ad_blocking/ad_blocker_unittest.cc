// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/ad_blocking/ad_blocker.h"

#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/base64.h"
#include "base/no_destructor.h"
#include "base/strings/string_number_conversions.h"
#include "components/domicile/ad_blocking/domains.h"
#include "testing/gmock/include/gmock/gmock.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace domicile {
namespace {

using network::mojom::RequestDestination;

constexpr bool kStandard = false;
constexpr bool kStrict = true;
constexpr bool kCookieBannersShown = false;
constexpr bool kCookieBannersHidden = true;

using testing::HasSubstr;
using testing::Not;

AdBlocker::Scriptlet ScriptletOf(std::string name,
                                 std::string kind,
                                 const std::string& text,
                                 std::vector<std::string> dependencies = {}) {
  AdBlocker::Scriptlet scriptlet;
  scriptlet.name = std::move(name);
  scriptlet.kind = std::move(kind);
  scriptlet.content = base::Base64Encode(text);
  scriptlet.dependencies = std::move(dependencies);
  return scriptlet;
}

// A scriptlet as uBlock Origin's are, which needs another.
const std::vector<AdBlocker::Scriptlet>& Scriptlets() {
  static const base::NoDestructor<std::vector<AdBlocker::Scriptlet>> scriptlets(
      std::vector<AdBlocker::Scriptlet>{
          ScriptletOf("mark.js", "application/javascript",
                      "function mark(a) { helper(); window.marked = a; }",
                      {"helper.fn"}),
          ScriptletOf("helper.fn", "fn/javascript", "function helper() {}")});
  return *scriptlets;
}

// Lists of `texts`, none of them trusted.
std::vector<AdBlocker::List> Untrusted(const std::vector<std::string>& texts) {
  std::vector<AdBlocker::List> lists;
  for (const std::string& text : texts) {
    lists.push_back(AdBlocker::List{.text = text});
  }
  return lists;
}

class AdBlockerTest : public testing::Test {
 protected:
  void Build(std::vector<std::string> lists,
             std::vector<std::string> rules,
             std::vector<std::string> cookie_banner_lists = {}) {
    blocker_ = AdBlocker::Build(Untrusted(lists), rules,
                                Untrusted(cookie_banner_lists), Scriptlets());
  }

  bool Blocks(const char* url,
              const char* page,
              bool strict = kStandard,
              const char* type = "script",
              bool cookie_banners = kCookieBannersHidden) {
    return blocker_->ShouldBlock(GURL(url), GURL(page), type, "GET", strict,
                                 cookie_banners);
  }

  AdBlocker::Cosmetics CosmeticsFor(
      const char* page,
      bool cookie_banners = kCookieBannersHidden) {
    return blocker_->CosmeticsFor(GURL(page), cookie_banners);
  }

  std::unique_ptr<AdBlocker> blocker_;
};

TEST_F(AdBlockerTest, BlocksAnotherSitesRequestAListNames) {
  Build({"/ads/*\n"}, {});
  EXPECT_TRUE(Blocks("https://cdn.example/ads/a.js", "https://news.example/"));
  EXPECT_TRUE(Blocks("https://cdn.example/ads/a.js", "https://news.example/",
                     kStrict));
  EXPECT_FALSE(Blocks("https://cdn.example/app.js", "https://news.example/"));
}

TEST_F(AdBlockerTest, StandardLetsASitesOwnRequestThroughAndStrictDoesNot) {
  Build({"/ads/*\n"}, {});
  // Another subdomain is the same site: Chromium's registry decides.
  EXPECT_FALSE(
      Blocks("https://static.news.example/ads/a.js", "https://www.news.example/"));
  EXPECT_TRUE(Blocks("https://static.news.example/ads/a.js",
                     "https://www.news.example/", kStrict));
  // A private registry counts too: two github.io sites are different sites.
  EXPECT_TRUE(
      Blocks("https://ads.github.io/ads/a.js", "https://news.github.io/"));
}

TEST_F(AdBlockerTest, AnImportantRuleBlocksASitesOwnRequestOnStandard) {
  Build({"/ads/*$important\n@@/ads/*\n"}, {});
  EXPECT_TRUE(Blocks("https://news.example/ads/a.js", "https://news.example/"));
}

TEST_F(AdBlockerTest, AListsExceptionLetsARequestThrough) {
  Build({"/ads/*\n@@/ads/allowed.js\n"}, {});
  EXPECT_FALSE(
      Blocks("https://cdn.example/ads/allowed.js", "https://news.example/"));
  EXPECT_TRUE(Blocks("https://cdn.example/ads/a.js", "https://news.example/"));
}

TEST_F(AdBlockerTest, YourOwnRulesBlockASitesOwnRequestOnStandard) {
  Build({}, {"/mine/*"});
  EXPECT_TRUE(Blocks("https://news.example/mine/a.js", "https://news.example/"));
}

TEST_F(AdBlockerTest, YourOwnExceptionLiftsAListsRule) {
  Build({"||cdn.example^\n"}, {"@@||cdn.example^$script"});
  EXPECT_FALSE(Blocks("https://cdn.example/a.js", "https://news.example/"));
  EXPECT_TRUE(Blocks("https://cdn.example/a.png", "https://news.example/",
                     kStandard, "image"));
}

TEST_F(AdBlockerTest, ARuleForOneTypeLeavesTheOthers) {
  Build({"||pixel.example^$image\n"}, {});
  EXPECT_TRUE(Blocks("https://pixel.example/p", "https://news.example/",
                     kStandard, "image"));
  EXPECT_FALSE(Blocks("https://pixel.example/p", "https://news.example/"));
}

TEST_F(AdBlockerTest, ADomainOptionReadsThePage) {
  Build({"||widget.example^$domain=news.example\n"}, {});
  EXPECT_TRUE(Blocks("https://widget.example/w.js", "https://www.news.example/"));
  EXPECT_FALSE(Blocks("https://widget.example/w.js", "https://shop.example/"));
}

// uBlock Origin's lists name entities, `amazon.*`, in `$to=`, which are no
// host Chromium's registry can be asked about: it CHECKs a host is canonical,
// so these rules crashed the engine as it checked a request.
TEST_F(AdBlockerTest, AnEntityInAToOptionIsReadWithoutCrashing) {
  Build({"$removeparam=asc_source,to=aboutamazon.com|amazon.*|amzn.to\n"
         "||tikimall.$doc,to=tikimall.*|~tiki.vn\n"
         "||ads.example^$to=shop.*\n"
         "||ip.example^$to=1.2.3.4|[::1]\n"},
        {});
  EXPECT_FALSE(
      Blocks("https://www.amazon.com/dp/1?asc_source=x", "https://news.example/"));
  EXPECT_FALSE(Blocks("https://tikimall.example/", "https://news.example/",
                      kStandard, "document"));
  EXPECT_FALSE(Blocks("https://other.example/a.js", "https://news.example/"));
}

TEST_F(AdBlockerTest, AHostThatIsNotCanonicalHasNoDomain) {
  EXPECT_EQ(ad_blocking::domain_length("amazon.*"), 8u);
  EXPECT_EQ(ad_blocking::domain_length("Shop.Example.com"), 16u);
  EXPECT_FALSE(ad_blocking::is_public_suffix("*"));
  EXPECT_FALSE(ad_blocking::is_public_suffix("co.*"));
  // Nor is an IP address, which the registry CHECKs a suffix is not.
  EXPECT_FALSE(ad_blocking::is_public_suffix("1.2.3.4"));
  EXPECT_FALSE(ad_blocking::is_public_suffix("[::1]"));
  EXPECT_EQ(ad_blocking::domain_length("1.2.3.4"), 7u);
  // A canonical host still reads Chromium's registry.
  EXPECT_EQ(ad_blocking::domain_length("www.news.example.co.uk"), 13u);
  EXPECT_TRUE(ad_blocking::is_public_suffix("co.uk"));
}

TEST_F(AdBlockerTest, AHostsOnlyListKeepsItsHostsAndNothingElse) {
  EXPECT_EQ(AdBlocker::HostsOnly("[Adblock Plus 2.0]\n"
                                 "! Expires: 1 day\n"
                                 "||ads.example^\n"
                                 "  ||track-1.ads_2.example^  \r\n"
                                 "@@||news.example^\n"
                                 "||cdn.example^$redirect=noop.js\n"
                                 "||page.example^$csp=script-src 'none'\n"
                                 "||Upper.example^\n"
                                 "||a..example^\n"
                                 "||.example^\n"
                                 "||^\n"
                                 "||ads.example/path^\n"
                                 "||amazon.*^\n"
                                 "news.example##.ad\n"
                                 "news.example##+js(set, a, 1)\n"
                                 "!#include more.txt\n"
                                 "/ads/*\n"),
            "||ads.example^\n||track-1.ads_2.example^\n");
}

TEST_F(AdBlockerTest, OnlyAnHttpsListCanBeHostsOnly) {
  EXPECT_TRUE(AdBlocker::IsHostsOnly(
      "https://lists.example/serverlist.php?format=abp#hosts-only"));
  EXPECT_FALSE(AdBlocker::IsHostsOnly("https://lists.example/list.txt"));
  EXPECT_FALSE(AdBlocker::IsHostsOnly("/etc/lists/mine.txt#hosts-only"));
  EXPECT_FALSE(
      AdBlocker::IsHostsOnly("https://lists.example/list.txt#hosts-only-not"));
}

TEST_F(AdBlockerTest, OnlyUblockOriginsOwnAddressIsTrusted) {
  EXPECT_TRUE(AdBlocker::IsTrusted(
      "https://ublockorigin.github.io/uAssets/filters/annoyances-cookies.txt"));
  for (const char* list :
       {"https://easylist.to/easylist/easylist.txt",
        "https://ublockorigin.github.io.evil.example/uAssets/filters/"
        "filters.txt",
        "https://ublockorigin.github.io@evil.example/uAssets/filters/"
        "filters.txt",
        "https://ublockorigin.github.io/other/filters.txt",
        "https://ublockorigin.github.io/uAssets/thirdparties/easylist.txt",
        "https://ublockorigin.github.io/uAssets/filters/privacy-removeparam.txt",
        "https://ublockorigin.github.io/uAssets/filters/lan-block.txt",
        "https://ublockorigin.github.io/uAssets/filters/"
        "..%2Fthirdparties/easylist.txt",
        "https://ublockorigin.github.io/uAssets/../other/filters.txt",
        "https://evil.example/"
        "?https://ublockorigin.github.io/uAssets/filters/filters.txt",
        "http://ublockorigin.github.io/uAssets/filters/filters.txt",
        "HTTPS://ublockorigin.github.io/uAssets/filters/filters.txt",
        " https://ublockorigin.github.io/uAssets/filters/filters.txt",
        "/etc/lists/uAssets/filters.txt"}) {
    EXPECT_FALSE(AdBlocker::IsTrusted(list)) << list;
  }
}

TEST_F(AdBlockerTest, SeveralListsAllApply) {
  Build({"||one.example^\n", "||two.example^\n"}, {});
  EXPECT_TRUE(Blocks("https://one.example/a.js", "https://news.example/"));
  EXPECT_TRUE(Blocks("https://two.example/a.js", "https://news.example/"));
}

TEST_F(AdBlockerTest, NoListsAndNoRulesBlockNothing) {
  Build({}, {});
  EXPECT_FALSE(Blocks("https://cdn.example/ads/a.js", "https://news.example/",
                      kStrict));
}

TEST_F(AdBlockerTest, HidesWhatASitesRulesAndTheGenericOnesName) {
  Build({"example.com##.site-ad\n##div[data-ad]\nother.example##.theirs\n"},
        {"example.com##.mine\n"});
  const AdBlocker::Cosmetics cosmetics =
      CosmeticsFor("https://www.example.com/page");
  EXPECT_EQ(cosmetics.hide_selectors,
            (std::vector<std::string>{".mine", ".site-ad", "div[data-ad]"}));
  EXPECT_FALSE(cosmetics.generichide);
}

TEST_F(AdBlockerTest, HidesAPagesClassesAndIdsTheGenericRulesName) {
  Build({"##.ad-banner\n###sponsor\n##.other-ad\n"}, {"##.my-ad\n"});
  const AdBlocker::Cosmetics cosmetics = CosmeticsFor("https://news.example/");
  EXPECT_EQ(blocker_->HiddenClassIdSelectors({"ad-banner", "my-ad", "story"},
                                             {"sponsor"}, cosmetics.exceptions,
                                             kCookieBannersHidden),
            (std::vector<std::string>{"#sponsor", ".ad-banner", ".my-ad"}));
}

TEST_F(AdBlockerTest, ASitesExceptionKeepsAGenericRuleOffItsPages) {
  Build({"##.ad-banner\nexample.com#@#.ad-banner\n"}, {});
  const AdBlocker::Cosmetics cosmetics = CosmeticsFor("https://example.com/");
  EXPECT_EQ(cosmetics.exceptions, (std::vector<std::string>{".ad-banner"}));
  EXPECT_TRUE(blocker_
                  ->HiddenClassIdSelectors({"ad-banner"}, {},
                                           cosmetics.exceptions,
                                           kCookieBannersHidden)
                  .empty());
}

TEST_F(AdBlockerTest, AGenerichideExceptionLeavesOnlyTheSitesOwn) {
  Build({"##div[data-ad]\n@@||example.com^$generichide\n"
         "example.com##.site-ad\n"},
        {});
  const AdBlocker::Cosmetics cosmetics = CosmeticsFor("https://example.com/");
  EXPECT_TRUE(cosmetics.generichide);
  EXPECT_EQ(cosmetics.hide_selectors,
            (std::vector<std::string>{".site-ad"}));
}

TEST_F(AdBlockerTest, APageThatIsNotAWebsiteHidesNothing) {
  Build({"##div[data-ad]\n"}, {});
  EXPECT_TRUE(CosmeticsFor("domicile://shell/").hide_selectors.empty());
}

TEST_F(AdBlockerTest, TheCookieBannerListsBlockOnlyWhereBannersAreHidden) {
  Build({}, {}, {"||consent.example^\n"});
  EXPECT_TRUE(
      Blocks("https://consent.example/banner.js", "https://news.example/"));
  EXPECT_FALSE(Blocks("https://consent.example/banner.js",
                      "https://news.example/", kStandard, "script",
                      kCookieBannersShown));
}

TEST_F(AdBlockerTest, TheCookieBannerListsLetASitesOwnThroughAsTheListsDo) {
  Build({}, {}, {"/consent/*\n"});
  EXPECT_FALSE(Blocks("https://news.example/consent/banner.js",
                      "https://news.example/"));
  EXPECT_TRUE(Blocks("https://news.example/consent/banner.js",
                     "https://news.example/", kStrict));
}

TEST_F(AdBlockerTest, ACookieBannerListsExceptionIsItsOwn) {
  // The lists' exception does not lift the cookie list's rule, nor its the
  // lists'.
  Build({"||cdn.example^\n@@||cdn.example/consent.js\n"}, {},
        {"||cdn.example/consent.js\n@@||cdn.example/ads.js\n"});
  EXPECT_TRUE(
      Blocks("https://cdn.example/consent.js", "https://news.example/"));
  EXPECT_TRUE(Blocks("https://cdn.example/ads.js", "https://news.example/"));
  // Your own exception lifts both.
  Build({}, {"@@||cdn.example^"}, {"||cdn.example^\n"});
  EXPECT_FALSE(
      Blocks("https://cdn.example/consent.js", "https://news.example/"));
}

TEST_F(AdBlockerTest, HidesTheCookieBannerListsBannersOnlyWhereTheyAreHidden) {
  Build({"##.ad-banner\n"}, {},
        {"news.example###cookie-notice\n##.consent-popup\n##[data-consent]\n"});
  EXPECT_EQ(CosmeticsFor("https://news.example/").hide_selectors,
            (std::vector<std::string>{"#cookie-notice", "[data-consent]"}));
  EXPECT_TRUE(CosmeticsFor("https://news.example/", kCookieBannersShown)
                  .hide_selectors.empty());
  const AdBlocker::Cosmetics cosmetics = CosmeticsFor("https://news.example/");
  EXPECT_EQ(blocker_->HiddenClassIdSelectors({"ad-banner", "consent-popup"}, {},
                                             cosmetics.exceptions,
                                             kCookieBannersHidden),
            (std::vector<std::string>{".ad-banner", ".consent-popup"}));
  EXPECT_EQ(blocker_->HiddenClassIdSelectors({"ad-banner", "consent-popup"}, {},
                                             cosmetics.exceptions,
                                             kCookieBannersShown),
            (std::vector<std::string>{".ad-banner"}));
}

TEST_F(AdBlockerTest, SendsTheProceduralFiltersASiteNamesAsTheirJson) {
  Build({"news.example##div:has-text(a procedural ad)\n"
         "other.example##.theirs:has-text(ad)\n"},
        {"news.example##.x:style(color: red)\n"},
        {"news.example##.consent:has-text(cookies)\n"});
  const AdBlocker::Cosmetics cosmetics = CosmeticsFor("https://news.example/");
  EXPECT_EQ(cosmetics.procedural_filters,
            (std::vector<std::string>{
                R"({"selector":[{"type":"css-selector","arg":".consent"},)"
                R"({"type":"has-text","arg":"cookies"}]})",
                R"({"selector":[{"type":"css-selector","arg":".x"}],)"
                R"("action":{"type":"style","arg":"color: red"}})",
                R"({"selector":[{"type":"css-selector","arg":"div"},)"
                R"({"type":"has-text","arg":"a procedural ad"}]})"}));
  // CSS can't say them, so they are no plain selector to hide.
  EXPECT_TRUE(cosmetics.hide_selectors.empty());
  EXPECT_EQ(CosmeticsFor("https://news.example/", kCookieBannersShown)
                .procedural_filters.size(),
            2u);
  EXPECT_TRUE(
      CosmeticsFor("https://third.example/").procedural_filters.empty());
}

TEST_F(AdBlockerTest, RunsTheScriptletsASitesRulesName) {
  Build({"news.example##+js(mark, 1)\n"}, {"other.example##+js(mark, 2)"});
  const std::string script = CosmeticsFor("https://news.example/").script;
  EXPECT_THAT(script, HasSubstr("function helper() {}"));
  EXPECT_THAT(script, HasSubstr("function mark(a)"));
  EXPECT_THAT(script, HasSubstr(R"(mark("1"))"));
  EXPECT_THAT(CosmeticsFor("https://other.example/").script,
              HasSubstr(R"(mark("2"))"));
  EXPECT_EQ(CosmeticsFor("https://third.example/").script, "");
}

TEST_F(AdBlockerTest, AScriptletNoneHaveRunsNothing) {
  Build({"news.example##+js(missing, 1)\n"}, {});
  EXPECT_EQ(CosmeticsFor("https://news.example/").script, "");
}

TEST_F(AdBlockerTest, AScriptletExceptionKeepsItOffTheSite) {
  Build({"news.example,other.example##+js(mark, 1)\n"
         "news.example#@#+js(mark, 1)\n"},
        {});
  EXPECT_EQ(CosmeticsFor("https://news.example/").script, "");
  EXPECT_THAT(CosmeticsFor("https://other.example/").script,
              HasSubstr(R"(mark("1"))"));
}

TEST_F(AdBlockerTest,
       TheCookieBannerListsScriptletsRunOnlyWhereBannersAreHidden) {
  Build({}, {}, {"news.example##+js(mark, banner)\n"});
  EXPECT_THAT(CosmeticsFor("https://news.example/").script,
              HasSubstr(R"(mark("banner"))"));
  EXPECT_THAT(CosmeticsFor("https://news.example/", kCookieBannersShown).script,
              Not(HasSubstr("mark(")));
}

using Kind = AdBlocker::Decision::Kind;

// The `$removeparam` rules here name `$script`: an untyped one applies to
// documents, frames and fetches only, as in uBlock Origin.
AdBlocker::Decision Decide(const AdBlocker& blocker,
                           const char* url,
                           const char* page,
                           bool strict = kStandard,
                           const char* method = "GET",
                           bool cookie_banners = kCookieBannersHidden) {
  return blocker.Decide(GURL(url), GURL(page), "script", method, strict,
                        cookie_banners);
}

std::unique_ptr<AdBlocker> BuiltOf(std::vector<std::string> lists,
                                   std::vector<std::string> rules = {},
                                   std::vector<std::string> cookies = {}) {
  return AdBlocker::Build(Untrusted(lists), rules, Untrusted(cookies),
                          Scriptlets());
}

TEST(AdBlockerDecideTest, BlocksARedirectItHasNoStandInFor) {
  EXPECT_EQ(Decide(*BuiltOf({"||ads.example^$script,redirect=noop.js\n"}),
                   "https://ads.example/a.js", "https://news.example/")
                .kind,
            Kind::kBlock);
}

TEST(AdBlockerDecideTest, AnswersARedirectWithItsStandIn) {
  std::vector<AdBlocker::Scriptlet> resources = Scriptlets();
  resources.push_back(
      ScriptletOf("noop.js", "application/javascript", "(function() {})();"));
  const std::unique_ptr<AdBlocker> blocker = AdBlocker::Build(
      Untrusted({"||ads.example^$script,redirect=noop.js\n"}), {}, {},
      resources);

  const AdBlocker::Decision decision =
      Decide(*blocker, "https://ads.example/a.js", "https://news.example/");

  EXPECT_EQ(decision.kind, Kind::kRedirect);
  EXPECT_TRUE(decision.url.SchemeIs("data")) << decision.url;
  EXPECT_TRUE(decision.blocks());
}

TEST(AdBlockerDecideTest, RemovesTheParametersAListNames) {
  EXPECT_EQ(Decide(*BuiltOf({"||cdn.example^$script,removeparam=utm_source\n"}),
                   "https://cdn.example/a.js?utm_source=x&b=1",
                   "https://news.example/"),
            (AdBlocker::Decision{.kind = Kind::kRewrite,
                                 .url = GURL("https://cdn.example/a.js?b=1")}));
}

TEST(AdBlockerDecideTest, LeavesAPostsParameters) {
  EXPECT_EQ(Decide(*BuiltOf({"||cdn.example^$script,removeparam=utm_source\n"}),
                   "https://cdn.example/a.js?utm_source=x",
                   "https://news.example/", kStandard, "POST")
                .kind,
            Kind::kAllow);
}

TEST(AdBlockerDecideTest, RemovesAListsParametersFromASitesOwnOnlyInStrict) {
  std::unique_ptr<AdBlocker> blocker =
      BuiltOf({"$script,removeparam=utm_source\n"});
  const char* own = "https://news.example/a.js?utm_source=x";
  EXPECT_EQ(Decide(*blocker, own, "https://news.example/").kind, Kind::kAllow);
  EXPECT_EQ(Decide(*blocker, own, "https://news.example/", kStrict).kind,
            Kind::kRewrite);
}

TEST(AdBlockerDecideTest, RemovesTheUsersParametersEverywhere) {
  EXPECT_EQ(
      Decide(*BuiltOf({}, {"$script,removeparam=utm_source"}),
             "https://news.example/a.js?utm_source=x", "https://news.example/")
          .kind,
      Kind::kRewrite);
}

TEST(AdBlockerDecideTest, RemovesTheCookieListsParametersOnlyWhereItApplies) {
  std::unique_ptr<AdBlocker> blocker =
      BuiltOf({}, {}, {"||cdn.example^$script,removeparam=consent\n"});
  const char* url = "https://cdn.example/a.js?consent=1";
  EXPECT_EQ(Decide(*blocker, url, "https://news.example/").kind,
            Kind::kRewrite);
  EXPECT_EQ(Decide(*blocker, url, "https://news.example/", kStandard, "GET",
                   !kCookieBannersHidden)
                .kind,
            Kind::kAllow);
}

TEST(AdBlockerCspTest, AddsTheListsAndTheUsersPolicies) {
  std::unique_ptr<AdBlocker> blocker =
      BuiltOf({"||news.example^$csp=script-src 'none'\n"},
              {"||news.example^$csp=img-src 'self'"});
  EXPECT_EQ(blocker->CspDirectives(GURL("https://news.example/"),
                                   GURL("https://news.example/"), "document",
                                   "GET", kCookieBannersHidden),
            "script-src 'none',img-src 'self'");
}

TEST(AdBlockerDecideTest, LetsARequestWithAMethodThatIsNotUtf8Through) {
  // A compromised renderer writes the method, and rust aborts on such text.
  const std::unique_ptr<AdBlocker> blocker =
      BuiltOf({"||ads.example^\n||ads.example^$csp=script-src 'none'\n"});
  const GURL ad("https://ads.example/");
  const GURL page("https://news.example/");
  EXPECT_FALSE(blocker
                   ->Decide(ad, page, "document", "\xff", kStrict,
                            kCookieBannersShown)
                   .blocks());
  EXPECT_EQ(blocker->CspDirectives(ad, page, "document", "\xff",
                                   kCookieBannersShown),
            "");
}

TEST(AdBlockerDecideTest, TakesANoncharacterInTheUsersRules) {
  const std::unique_ptr<AdBlocker> blocker = AdBlocker::Build(
      {}, {"||a\xEF\xBF\xBE.example^", "||ads.example^"}, {}, {});
  EXPECT_EQ(Decide(*blocker, "https://ads.example/a.js",
                   "https://news.example/")
                .kind,
            Kind::kBlock);
}

TEST(AdBlockerCspTest, IsEmptyWithoutACspRule) {
  EXPECT_EQ(BuiltOf({"||ads.example^\n"})
                ->CspDirectives(GURL("https://news.example/"),
                                GURL("https://news.example/"), "document",
                                "GET", kCookieBannersHidden),
            "");
}

TEST(AdBlockerListExpiryTest, ReadsTheListsExpires) {
  EXPECT_EQ(
      AdBlocker::ListExpiry("! Title: A\n! Expires: 4 days\n||ads.example^\n"),
      base::Days(4));
  EXPECT_EQ(AdBlocker::ListExpiry("! Expires: 12 hours (update frequency)\n"),
            base::Hours(12));
}

TEST(AdBlockerListExpiryTest, IsNothingWithoutOne) {
  EXPECT_EQ(AdBlocker::ListExpiry("! Title: A\n||ads.example^\n"),
            std::nullopt);
  EXPECT_EQ(AdBlocker::ListExpiry("! Expires: soon\n"), std::nullopt);
  EXPECT_EQ(AdBlocker::ListExpiry(""), std::nullopt);
}

TEST(AdBlockerIncludesTest, AreThoseInTheBranchesThatHold) {
  EXPECT_EQ(AdBlocker::IncludesIn("! Title: A\n"
                                  "||ads.example^\n"
                                  "!#include filters-2024.txt\n"
                                  "!#if env_mobile\n"
                                  "!#include filters-mobile.txt\n"
                                  "!#endif\n"
                                  "!#if env_chromium && !cap_html_filtering\n"
                                  "!#include sub/chromium.txt\n"
                                  "!#else\n"
                                  "!#include firefox.txt\n"
                                  "!#endif\n"),
            (std::vector<std::string>{"filters-2024.txt", "sub/chromium.txt"}));
  EXPECT_EQ(AdBlocker::IncludesIn("||ads.example^\n"),
            std::vector<std::string>{});
}

TEST(AdBlockerIncludesTest, AreReadOnceAndNotWithoutEnd) {
  EXPECT_EQ(AdBlocker::IncludesIn("!#include a.txt\n"
                                  "!#include b.txt\n"
                                  "!#include a.txt\n"),
            (std::vector<std::string>{"a.txt", "b.txt"}));
  std::string many;
  for (int i = 0; i < 1000; ++i) {
    many += "!#include " + base::NumberToString(i) + ".txt\n";
  }
  EXPECT_EQ(AdBlocker::IncludesIn(many).size(), 64u);

  EXPECT_EQ(AdBlocker::Assembled("!#include a.txt\n"
                                 "!#include a.txt\n",
                                 {{"a.txt", "||a.example^\n"}}),
            "||a.example^\n"
            "! !#include a.txt (not followed)\n");
}

TEST(AdBlockerIncludesTest, AreLeftOutPastTheMostAListComesTo) {
  const std::string long_list(20 * 1024 * 1024, 'x');
  const std::string assembled =
      AdBlocker::Assembled("!#include a.txt\n"
                           "!#include b.txt\n",
                           {{"a.txt", long_list}, {"b.txt", long_list}});
  EXPECT_LT(assembled.size(), 32u * 1024 * 1024);
  EXPECT_TRUE(assembled.ends_with("! !#include b.txt (not followed)\n"));
}

TEST(AdBlockerIncludesTest, AConditionTooLongToReadIsFalse) {
  // The parser recurses for each of these, and the list is the network's.
  for (const char symbol : {'(', '!'}) {
    EXPECT_EQ(AdBlocker::IncludesIn("!#if " + std::string(1'000'000, symbol) +
                                    "env_chromium\n"
                                    "!#include a.txt\n"
                                    "!#else\n"
                                    "!#include b.txt\n"
                                    "!#endif\n"
                                    "!#include c.txt\n"),
              (std::vector<std::string>{"b.txt", "c.txt"}));
  }
}

TEST(AdBlockerIncludesTest, AreThoseInNestedBranchesThatHold) {
  EXPECT_EQ(AdBlocker::IncludesIn("!#if env_firefox\n"
                                  "!#if env_chromium\n"
                                  "!#include a.txt\n"
                                  "!#else\n"
                                  "!#include b.txt\n"
                                  "!#endif\n"
                                  "!#else\n"
                                  "!#include c.txt\n"
                                  "!#endif\n"
                                  "!#include d.txt\n"),
            (std::vector<std::string>{"c.txt", "d.txt"}));
}

TEST(AdBlockerIncludesTest, AreBesideTheList) {
  EXPECT_EQ(AdBlocker::IncludedFrom(
                "https://ublockorigin.github.io/uAssets/filters/filters.txt",
                "filters-2024.txt"),
            "https://ublockorigin.github.io/uAssets/filters/filters-2024.txt");
  EXPECT_EQ(
      AdBlocker::IncludedFrom("https://lists.example/a/list.txt", "more/b.txt"),
      "https://lists.example/a/more/b.txt");
  EXPECT_EQ(AdBlocker::IncludedFrom("/etc/lists/mine.txt", "more.txt"),
            "/etc/lists/more.txt");
}

TEST(AdBlockerIncludesTest, AreNothingAnywhereElse) {
  for (const char* path :
       {"", "../up.txt", "a/../../up.txt", "/etc/passwd", "//evil.example/x",
        "https://evil.example/x", "a//b.txt", "./a.txt", "a.txt?x", "a\\b",
        "%2e%2e/up.txt", "a%2Fb.txt"}) {
    EXPECT_FALSE(
        AdBlocker::IncludedFrom("https://lists.example/a/list.txt", path)
            .has_value())
        << path;
    EXPECT_FALSE(
        AdBlocker::IncludedFrom("/etc/lists/mine.txt", path).has_value())
        << path;
  }
}

TEST(AdBlockerIncludesTest, AreReadInTheirPlace) {
  EXPECT_EQ(AdBlocker::Assembled("! Expires: 4 days\n"
                                 "||a.example^\n"
                                 "!#include one.txt\n"
                                 "!#if env_firefox\n"
                                 "||firefox.example^\n"
                                 "!#endif\n"
                                 "!#include two.txt\n"
                                 "||z.example^\n",
                                 {{"one.txt",
                                   "||b.example^\r\n"
                                   "!#if !env_chromium\n"
                                   "||c.example^\n"
                                   "!#endif\n"
                                   "!#include deeper.txt\n"}}),
            "! Expires: 4 days\n"
            "||a.example^\n"
            "||b.example^\n"
            "! !#include deeper.txt (not followed: included by an included "
            "list)\n"
            "! !#include two.txt (not followed)\n"
            "||z.example^\n");
}

TEST(AdBlockerIncludesTest, BlockWhatAnIncludedListNames) {
  EXPECT_EQ(
      Decide(*BuiltOf({AdBlocker::Assembled(
                 "!#include more.txt\n", {{"more.txt", "||ads.example^\n"}})}),
             "https://ads.example/a.js", "https://news.example/")
          .kind,
      Kind::kBlock);
}

TEST(AdBlockerScriptletsTest, ReadsAResourcesFilesScriptlets) {
  const std::optional<std::vector<AdBlocker::Scriptlet>> scriptlets =
      AdBlocker::ScriptletsIn(R"([
        {"name": "set-constant.js", "aliases": ["set.js"],
         "kind": {"mime": "application/javascript"}, "content": "Zm4=",
         "dependencies": ["safe-self.fn"]},
        {"name": "safe-self.fn", "kind": {"mime": "fn/javascript"},
         "content": "Zm4="},
        {"name": "old.js", "kind": "template", "content": "Zm4="}
      ])");
  ASSERT_TRUE(scriptlets.has_value());
  ASSERT_EQ(scriptlets->size(), 3u);
  EXPECT_EQ((*scriptlets)[0].name, "set-constant.js");
  EXPECT_EQ((*scriptlets)[0].aliases, std::vector<std::string>{"set.js"});
  EXPECT_EQ((*scriptlets)[0].kind, "application/javascript");
  EXPECT_EQ((*scriptlets)[0].content, "Zm4=");
  EXPECT_EQ((*scriptlets)[0].dependencies,
            std::vector<std::string>{"safe-self.fn"});
  EXPECT_EQ((*scriptlets)[1].kind, "fn/javascript");
  EXPECT_EQ((*scriptlets)[2].kind, "application/javascript");
}

TEST(AdBlockerScriptletsTest, KeepsStandInsAndThePermissionAScriptletNeeds) {
  const std::optional<std::vector<AdBlocker::Scriptlet>> scriptlets =
      AdBlocker::ScriptletsIn(R"([
        {"name": "1x1.gif", "kind": {"mime": "image/gif"}, "content": "Zm4="},
        {"name": "trusted-set.js", "kind": {"mime": "application/javascript"},
         "content": "Zm4=", "permission": 1},
        {"name": "set.js", "kind": {"mime": "application/javascript"},
         "content": "Zm4="},
        {"name": "a.wasm", "kind": {"mime": "application/wasm"},
         "content": "Zm4="}
      ])");
  ASSERT_TRUE(scriptlets.has_value());
  ASSERT_EQ(scriptlets->size(), 3u);
  EXPECT_EQ((*scriptlets)[0].name, "1x1.gif");
  EXPECT_EQ((*scriptlets)[0].kind, "image/gif");
  EXPECT_EQ((*scriptlets)[1].name, "trusted-set.js");
  EXPECT_EQ((*scriptlets)[1].permission, AdBlocker::kTrustedPermission);
  EXPECT_EQ((*scriptlets)[2].name, "set.js");
  EXPECT_EQ((*scriptlets)[2].permission, 0);
}

TEST(AdBlockerScriptletsTest, RefusesAFileThatIsNotAResourcesFile) {
  for (const char* text :
       {"", "{}", "[1]", R"([{"name": "a.js"}])",
        R"([{"name": "a.js", "kind": {"mime": "application/javascript"},
             "content": "Zm4=", "dependencies": [1]}])",
        R"([{"name": "a.js", "kind": "image", "content": "Zm4="}])",
        R"([{"name": "a.js", "kind": "template", "content": "Zm4=",
             "permission": "1"}])",
        R"([{"name": "a.js", "kind": "template", "content": "Zm4=",
             "permission": 256}])",
        R"([{"name": "a.js", "kind": "template", "content": "Zm4=",
             "permission": -1}])"}) {
    EXPECT_FALSE(AdBlocker::ScriptletsIn(text).has_value()) << text;
  }
}

// Scriptlets as uBlock Origin's are, and one that needs a trusted list.
std::vector<AdBlocker::Scriptlet> WithATrustedScriptlet() {
  std::vector<AdBlocker::Scriptlet> resources = Scriptlets();
  AdBlocker::Scriptlet trusted =
      ScriptletOf("trusted-mark.js", "application/javascript",
                  "function trustedMark(a) { window.trusted = a; }");
  trusted.permission = AdBlocker::kTrustedPermission;
  resources.push_back(std::move(trusted));
  return resources;
}

TEST(AdBlockerScriptletsTest, OneThatNeedsATrustedListRunsForATrustedList) {
  const std::vector<AdBlocker::List> trusted = {AdBlocker::List{
      .text = "news.example##+js(trusted-mark, 1)\n", .trusted = true}};

  const std::unique_ptr<AdBlocker> as_a_list =
      AdBlocker::Build(trusted, {}, {}, WithATrustedScriptlet());
  const std::unique_ptr<AdBlocker> as_a_cookie_banner_list =
      AdBlocker::Build({}, {}, trusted, WithATrustedScriptlet());

  for (const AdBlocker* blocker :
       {as_a_list.get(), as_a_cookie_banner_list.get()}) {
    const std::string script =
        blocker->CosmeticsFor(GURL("https://news.example/"),
                              kCookieBannersHidden)
            .script;
    EXPECT_THAT(script, HasSubstr("function trustedMark(a)"));
    EXPECT_THAT(script, HasSubstr(R"(trustedMark("1"))"));
  }
}

TEST(AdBlockerScriptletsTest,
     OneThatNeedsATrustedListRunsForNoOtherListOrRule) {
  const std::unique_ptr<AdBlocker> from_a_list = AdBlocker::Build(
      Untrusted({"news.example##+js(trusted-mark, 1)\n"
                 "news.example##+js(mark, 2)\n"}),
      {}, {}, WithATrustedScriptlet());
  const std::unique_ptr<AdBlocker> from_a_rule = AdBlocker::Build(
      {}, {"news.example##+js(trusted-mark, 1)"}, {}, WithATrustedScriptlet());
  const std::unique_ptr<AdBlocker> from_a_cookie_banner_list =
      AdBlocker::Build({}, {},
                       Untrusted({"news.example##+js(trusted-mark, 1)\n"}),
                       WithATrustedScriptlet());

  const std::string script =
      from_a_list
          ->CosmeticsFor(GURL("https://news.example/"), kCookieBannersHidden)
          .script;
  EXPECT_THAT(script, Not(HasSubstr("trustedMark")));
  EXPECT_THAT(script, HasSubstr(R"(mark("2"))"));
  for (const AdBlocker* blocker :
       {from_a_rule.get(), from_a_cookie_banner_list.get()}) {
    EXPECT_THAT(blocker
                    ->CosmeticsFor(GURL("https://news.example/"),
                                   kCookieBannersHidden)
                    .script,
                Not(HasSubstr("trustedMark")));
  }
}

TEST_F(AdBlockerTest, BlocksAWindowAPopupRuleNames) {
  Build({"||ads.example^$popup,third-party\n||all.example^$all\n"}, {});
  EXPECT_TRUE(blocker_->BlocksPopup(GURL("https://ads.example/win"),
                                    GURL("https://news.example/")));
  EXPECT_TRUE(blocker_->BlocksPopup(GURL("https://all.example/"),
                                    GURL("https://news.example/")));
  // `$third-party`: the opener is the context, as for a request.
  EXPECT_FALSE(blocker_->BlocksPopup(GURL("https://ads.example/win"),
                                     GURL("https://www.ads.example/")));
  // A popup rule is no request rule.
  EXPECT_FALSE(Blocks("https://ads.example/a.js", "https://news.example/"));
  // `$all` is both.
  EXPECT_TRUE(Blocks("https://all.example/a.js", "https://news.example/"));
}

TEST_F(AdBlockerTest, KeepsARulesOtherTypesBesideItsPopup) {
  // adblock-rust alone leaves out the whole rule.
  Build({"||both.example^$script,popup\n"}, {});
  EXPECT_TRUE(Blocks("https://both.example/a.js", "https://news.example/"));
  EXPECT_FALSE(Blocks("https://both.example/a.png", "https://news.example/",
                      kStandard, "image"));
  EXPECT_TRUE(blocker_->BlocksPopup(GURL("https://both.example/"),
                                    GURL("https://news.example/")));
}

TEST_F(AdBlockerTest, APopupRuleWithoutPopupsIsARequestRule) {
  Build({"||neg.example^$~popup\n"}, {});
  EXPECT_TRUE(Blocks("https://neg.example/a.js", "https://news.example/"));
  EXPECT_FALSE(blocker_->BlocksPopup(GURL("https://neg.example/"),
                                     GURL("https://news.example/")));
}

TEST_F(AdBlockerTest, APopupRuleAppliesOnTheSitesItNames) {
  Build({"||ads.example^$popup,domain=opener.example\n"}, {});
  EXPECT_TRUE(blocker_->BlocksPopup(GURL("https://ads.example/"),
                                    GURL("https://opener.example/")));
  EXPECT_FALSE(blocker_->BlocksPopup(GURL("https://ads.example/"),
                                     GURL("https://other.example/")));
}

TEST_F(AdBlockerTest, APopupExceptionLiftsAListsPopupRule) {
  Build({"||ads.example^$popup\n@@||ads.example/ok^$popup\n"},
        {"@@||ads.example/mine^$popup", "||mine.example^$popup"});
  EXPECT_FALSE(blocker_->BlocksPopup(GURL("https://ads.example/ok/1"),
                                     GURL("https://news.example/")));
  EXPECT_FALSE(blocker_->BlocksPopup(GURL("https://ads.example/mine/1"),
                                     GURL("https://news.example/")));
  EXPECT_TRUE(blocker_->BlocksPopup(GURL("https://mine.example/"),
                                    GURL("https://news.example/")));
}

TEST_F(AdBlockerTest, ARuleThatChangesARequestNamesNoPopup) {
  Build({"||red.example^$popup,redirect=noop.js\n"}, {});
  EXPECT_FALSE(blocker_->BlocksPopup(GURL("https://red.example/"),
                                     GURL("https://news.example/")));
}

TEST_F(AdBlockerTest, APopunderRuleNamesTheOpenerLeavingForAnAd) {
  Build({"||track.example^$popunder\n"}, {});
  EXPECT_TRUE(blocker_->BlocksPopunder(GURL("https://track.example/go"),
                                       GURL("https://news.example/")));
  // A popunder rule is no popup rule.
  EXPECT_FALSE(blocker_->BlocksPopup(GURL("https://track.example/go"),
                                     GURL("https://news.example/")));
}

TEST(AdBlockRequestTypeTest, NamesWhatARequestFetchesAsFiltersDo) {
  EXPECT_EQ(AdBlockRequestType(RequestDestination::kScript, false), "script");
  EXPECT_EQ(AdBlockRequestType(RequestDestination::kServiceWorker, false),
            "script");
  EXPECT_EQ(AdBlockRequestType(RequestDestination::kImage, false), "image");
  EXPECT_EQ(AdBlockRequestType(RequestDestination::kStyle, false), "stylesheet");
  EXPECT_EQ(AdBlockRequestType(RequestDestination::kIframe, false),
            "subdocument");
  EXPECT_EQ(AdBlockRequestType(RequestDestination::kVideo, false), "media");
  EXPECT_EQ(AdBlockRequestType(RequestDestination::kEmpty, false),
            "xmlhttprequest");
  EXPECT_EQ(AdBlockRequestType(RequestDestination::kManifest, false), "other");
}

TEST(AdBlockRequestTypeTest, ABlockedPictureOrFrameCollapses) {
  EXPECT_TRUE(CollapsesWhenBlocked(RequestDestination::kImage));
  EXPECT_TRUE(CollapsesWhenBlocked(RequestDestination::kIframe));
  EXPECT_FALSE(CollapsesWhenBlocked(RequestDestination::kScript));
  EXPECT_FALSE(CollapsesWhenBlocked(RequestDestination::kDocument));
}

TEST(AdBlockRequestTypeTest, ABeaconIsAPing) {
  EXPECT_EQ(AdBlockRequestType(RequestDestination::kEmpty, true), "ping");
}

}  // namespace
}  // namespace domicile
