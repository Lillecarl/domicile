// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/browser_profiles.h"

#include <map>
#include <optional>
#include <string>
#include <variant>
#include <vector>

#include "base/check.h"
#include "base/json/json_reader.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "components/prefs/testing_pref_service.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace domicile {
namespace {

base::DictValue Dict(const std::string& json) {
  std::optional<base::DictValue> parsed =
      base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  CHECK(parsed) << json;
  return *std::move(parsed);
}

// `message` as a `browser_profiles` line, through the generated reader and on
// to the profiles it names; nothing where either refuses it.
std::optional<BrowserProfiles> ReadProfiles(const std::string& message) {
  base::DictValue line = Dict(message);
  line.Set("type", "browser_profiles");
  base::expected<wire::HostLine, std::string> read = wire::ReadHostLine(line);
  if (!read.has_value()) {
    return std::nullopt;
  }
  return BrowserProfilesOf(std::get<wire::HostLineBrowserProfiles>(*read));
}

// Each protection on, as the config has it by default.
constexpr char kProtections[] =
    R"("protections":{"block_ads_and_trackers":"standard",)"
    R"("block_third_party_cookies":true,)"
    R"("global_privacy_control":true,"hide_local_ip_address":true,)"
    R"("remove_tracking_from_links":true,"hide_device_details":true,)"
    R"("hide_cookie_banners":true,"block_popups":true})";

// The block lists and rules every message carries.
constexpr char kBlocking[] =
    R"("block_lists":["https://easylist.to/easylist/easylist.txt"],)"
    R"("block_rules":["||ads.example^"],)"
    R"("cookie_banner_lists":["/etc/domicile/cookies.txt"],)"
    R"("scriptlet_resources":"/etc/domicile/scriptlets.json",)"
    R"("block_in_electron_apps":true,)";

// A message with these sites and a Personal, Work and Private profile. Work
// lets third-party cookies through and blocks no ads.
std::string Message(const std::string& sites) {
  return std::string(R"({"profiles":[)"
                     R"({"id":"personal","name":"Personal","color":"#0d9488",)"
                     R"("private":false,"extensions":null,)") +
         kProtections +
         R"(},{"id":"work","name":"Work","color":"#d97706","private":false,)"
         R"("extensions":["aeblfdkhhhdcdjpifhhbdiojplfjncoa"],)"
         R"("protections":{"block_ads_and_trackers":"off",)"
         R"("block_third_party_cookies":false,)"
         R"("global_privacy_control":true,"hide_local_ip_address":true,)"
         R"("remove_tracking_from_links":true,"hide_device_details":true,)"
         R"("hide_cookie_banners":false,"block_popups":false}},)"
         R"({"id":"incognito","name":"Private","color":"#a78bfa",)"
         R"("private":true,"extensions":null,)" +
         kProtections +
         R"(}],"default_profile":"personal",)"
         R"("default_private_profile":"incognito",)" +
         kBlocking + R"("sites":)" + sites + "}";
}

TEST(BrowserProfilesTest, AMessageReadsAsTheConfigWroteIt) {
  std::optional<BrowserProfiles> read =
      ReadProfiles(Message(R"({"github.com/acme":"work"})"));

  ASSERT_TRUE(read.has_value());
  ASSERT_EQ(read->profiles.size(), 3u);
  EXPECT_EQ(read->default_profile, "personal");
  EXPECT_EQ(read->default_private_profile, "incognito");
  EXPECT_EQ(read->sites.at("github.com/acme"), "work");
  const BrowserProfile* work = read->Find("work");
  ASSERT_NE(work, nullptr);
  EXPECT_EQ(work->name, "Work");
  EXPECT_FALSE(work->is_private);
  EXPECT_EQ(work->extensions,
            std::vector<std::string>{"aeblfdkhhhdcdjpifhhbdiojplfjncoa"});
  EXPECT_EQ(read->Find("personal")->extensions, std::nullopt);
  EXPECT_TRUE(read->Find("incognito")->is_private);
}

TEST(BrowserProfilesTest, AMessageThatContradictsItselfIsRefused) {
  // A site in no profile, and one in the default profile.
  EXPECT_FALSE(ReadProfiles(Message(R"({"acme.com":"office"})")));
  EXPECT_FALSE(
      ReadProfiles(Message(R"({"acme.com":"personal"})")));
  // A private default, and a default private profile that is not private.
  EXPECT_FALSE(ReadProfiles(
      std::string(R"({"profiles":[{"id":"incognito","name":"P",)"
                  R"("color":"#000000","private":true,"extensions":null,)") +
      kProtections +
      R"(}],"default_profile":"incognito",)"
      R"("default_private_profile":"incognito",)" + kBlocking +
      R"("sites":{}})"));
  EXPECT_FALSE(ReadProfiles(
      std::string(R"({"profiles":[{"id":"personal","name":"P",)"
                  R"("color":"#000000","private":false,"extensions":null,)") +
      kProtections +
      R"(}],"default_profile":"personal",)"
      R"("default_private_profile":"personal",)" + kBlocking +
      R"("sites":{}})"));
  // An id that is no directory name.
  EXPECT_FALSE(ReadProfiles(
      std::string(R"({"profiles":[{"id":"../p","name":"P","color":"#000000",)"
                  R"("private":false,"extensions":null,)") +
      kProtections +
      R"(}],"default_profile":"../p",)"
      R"("default_private_profile":"../p",)" + kBlocking +
      R"("sites":{}})"));
}

TEST(BrowserProfilesTest, EachProfileReadsItsOwnProtections) {
  std::optional<BrowserProfiles> read =
      ReadProfiles(Message("{}"));

  ASSERT_TRUE(read.has_value());
  EXPECT_EQ(read->Find("personal")->protections, BrowserProtections{});
  EXPECT_EQ(
      read->Find("work")->protections,
      (BrowserProtections{.block_third_party_cookies = false,
                          .hide_cookie_banners = false,
                          .block_popups = false,
                          .block_ads_and_trackers = AdBlockingMode::kOff}));
}

TEST(BrowserProfilesTest, AMessageReadsTheBlockListsAndRules) {
  std::optional<BrowserProfiles> read =
      ReadProfiles(Message("{}"));

  ASSERT_TRUE(read.has_value());
  EXPECT_EQ(read->block_lists, std::vector<std::string>{
                                   "https://easylist.to/easylist/easylist.txt"});
  EXPECT_EQ(read->block_rules, std::vector<std::string>{"||ads.example^"});
  EXPECT_EQ(read->cookie_banner_lists,
            std::vector<std::string>{"/etc/domicile/cookies.txt"});
  EXPECT_EQ(read->scriptlet_resources, "/etc/domicile/scriptlets.json");
  EXPECT_TRUE(read->block_in_electron_apps);
}

TEST(BrowserProfilesTest, AMessageMayRunNoScriptlets) {
  std::string message = Message("{}");
  const std::string resources =
      R"("scriptlet_resources":"/etc/domicile/scriptlets.json")";
  message.replace(message.find(resources), resources.size(),
                  R"("scriptlet_resources":null)");

  std::optional<BrowserProfiles> read = ReadProfiles(message);

  ASSERT_TRUE(read.has_value());
  EXPECT_EQ(read->scriptlet_resources, std::nullopt);
}

// The schema's `scriptlet_resources` may be left out, as `null`.
TEST(BrowserProfilesTest, AMessageWithoutScriptletResourcesRunsNone) {
  std::string message = Message("{}");
  const std::string resources =
      R"("scriptlet_resources":"/etc/domicile/scriptlets.json",)";
  message.erase(message.find(resources), resources.size());

  std::optional<BrowserProfiles> read = ReadProfiles(message);

  ASSERT_TRUE(read.has_value());
  EXPECT_EQ(read->scriptlet_resources, std::nullopt);
}

TEST(BrowserProfilesTest, AMessageWithoutBlockInElectronAppsIsRefused) {
  std::string message = Message("{}");
  const std::string electron = R"("block_in_electron_apps":true,)";
  message.erase(message.find(electron), electron.size());

  EXPECT_FALSE(ReadProfiles(message));
}

TEST(BrowserProfilesTest, AMessageWithoutCookieBannerListsIsRefused) {
  std::string message = Message("{}");
  const std::string lists =
      R"("cookie_banner_lists":["/etc/domicile/cookies.txt"],)";
  message.erase(message.find(lists), lists.size());

  EXPECT_FALSE(ReadProfiles(message));
}

TEST(BrowserProfilesTest, AnAdBlockingModeTheEngineDoesNotKnowIsRefused) {
  std::string message = Message("{}");
  const std::string standard = R"("block_ads_and_trackers":"standard")";
  message.replace(message.find(standard), standard.size(),
                  R"("block_ads_and_trackers":"everything")");

  EXPECT_FALSE(ReadProfiles(message));
}

TEST(BrowserProfilesTest, AProfileMissingAProtectionIsRefused) {
  // Personal's protections, the first in the message, lose their last.
  std::string message = Message("{}");
  const std::string last = R"(,"block_popups":true})";
  message.replace(message.find(last), last.size(), "}");

  EXPECT_FALSE(ReadProfiles(message));
}

// Every profile gets every extension, so each can switch each one and keep
// its data while it is off.
TEST(BrowserProfilesTest, EveryProfileGetsEveryExtension) {
  const ExtensionList all{
      .web_store = {"aeblfdkhhhdcdjpifhhbdiojplfjncoa",
                    "nngceckbapebfimnlniiiahkandclblb"},
      .unpacked = {"/home/me/src/mine"},
  };
  const auto unpacked_id = [](const std::string&) {
    return std::string("mmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmm");
  };
  const BrowserProfile work{.id = "work",
                            .extensions = std::vector<std::string>{
                                "aeblfdkhhhdcdjpifhhbdiojplfjncoa"}};

  const ExtensionList chosen = ExtensionsFor(work, all, unpacked_id);
  EXPECT_EQ(chosen.web_store, all.web_store);
  EXPECT_EQ(chosen.unpacked, all.unpacked);
  // Its pages are not private, so it leaves where its extensions run as set.
  EXPECT_TRUE(chosen.settings.empty());
}

// A private profile's pages are off the record, so its extensions are allowed
// there; its switches say which run.
TEST(BrowserProfilesTest, APrivateProfilesExtensionsRunInItsPages) {
  const ExtensionList all{
      .web_store = {"nngceckbapebfimnlniiiahkandclblb"},
      .unpacked = {"/home/me/src/mine"},
  };
  const auto unpacked_id = [](const std::string&) {
    return std::string("mmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmm");
  };
  const BrowserProfile hidden{.id = "private", .is_private = true};

  const ExtensionList chosen = ExtensionsFor(hidden, all, unpacked_id);
  EXPECT_EQ(chosen.settings.at("nngceckbapebfimnlniiiahkandclblb").in_private,
            true);
  EXPECT_EQ(chosen.settings.at("mmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmm").in_private,
            true);
}

// A profile that names its extensions switches them for the user; one that
// names none leaves them to the user, starting on, or off when private.
TEST(BrowserProfilesTest, TheConfigSwitchesTheExtensionsAProfileNames) {
  const BrowserProfile work{.id = "work",
                            .extensions = std::vector<std::string>{
                                "aeblfdkhhhdcdjpifhhbdiojplfjncoa"}};
  const BrowserProfile personal{.id = "personal"};
  const BrowserProfile hidden{.id = "private", .is_private = true};

  EXPECT_EQ(ConfigSwitch(work, "aeblfdkhhhdcdjpifhhbdiojplfjncoa"), true);
  EXPECT_EQ(ConfigSwitch(work, "nngceckbapebfimnlniiiahkandclblb"), false);
  EXPECT_EQ(ConfigSwitch(personal, "aeblfdkhhhdcdjpifhhbdiojplfjncoa"),
            std::nullopt);
  EXPECT_TRUE(DefaultSwitch(personal));
  EXPECT_FALSE(DefaultSwitch(hidden));
}

// The profiles of Message(sites), as ReadProfiles reads them.
BrowserProfiles WithSites(const std::string& sites) {
  std::optional<BrowserProfiles> profiles =
      ReadProfiles(Message(sites));
  CHECK(profiles);
  return *std::move(profiles);
}

TEST(BrowserProfilesTest, TheMostSpecificSiteWins) {
  const BrowserProfiles profiles = WithSites(
      R"({"*.acme.com":"work","mail.acme.com":"incognito",)"
      R"("github.com/acme":"work","github.com/acme/public":"incognito"})");
  const auto profile_for = [&profiles](const char* url) {
    return ProfileForUrl(profiles, GURL(url));
  };

  // `*.host` is the host and its subdomains, not a host that ends the same.
  EXPECT_EQ(profile_for("https://acme.com/"), "work");
  EXPECT_EQ(profile_for("https://docs.acme.com/x"), "work");
  EXPECT_EQ(profile_for("https://notacme.com/"), "personal");
  // A host beats `*.host`.
  EXPECT_EQ(profile_for("https://mail.acme.com/"), "incognito");
  // A path is its segments, not a prefix of one.
  EXPECT_EQ(profile_for("https://github.com/acme"), "work");
  EXPECT_EQ(profile_for("https://github.com/acme/repo?q=1"), "work");
  EXPECT_EQ(profile_for("https://github.com/acmecorp"), "personal");
  EXPECT_EQ(profile_for("https://github.com/acme/public/x"), "incognito");
  EXPECT_EQ(profile_for("https://github.com/"), "personal");
  // Only web addresses are routed.
  EXPECT_EQ(profile_for("about:blank"), "personal");
  EXPECT_EQ(profile_for("chrome-extension://aeblfdkhhhdcdjpifhhbdiojplfjncoa/"
                        "x.html"),
            "personal");
}

TEST(BrowserProfilesTest, ASiteMatchesHoweverTheConfigSpellsIt) {
  const BrowserProfiles profiles = WithSites(
      R"({"GitHub.com":"work","*.Acme.com":"work",)"
      R"("example.com/caf\u00e9":"work","NEWS.example":"work",)"
      R"("news.example":"incognito","example.com/a?b":"work"})");
  const auto profile_for = [&profiles](const char* url) {
    return ProfileForUrl(profiles, GURL(url));
  };

  EXPECT_EQ(profile_for("https://github.com/"), "work");
  EXPECT_EQ(profile_for("https://mail.acme.com/"), "work");
  EXPECT_EQ(profile_for("https://example.com/caf\u00e9"), "work");
  // Of two spellings of a site, the one addresses have wins.
  EXPECT_EQ(profile_for("https://news.example/"), "incognito");
  EXPECT_EQ(profile_for("https://example.com/a"), "personal");
}

TEST(BrowserProfilesTest, ASiteForAnAddressIsTheEntryThatRoutesIt) {
  const BrowserProfiles profiles =
      WithSites(R"({"*.acme.com":"work","github.com/acme":"work"})");
  const auto site_for = [&profiles](const char* url) -> std::string {
    const std::string* site = SiteForUrl(profiles, GURL(url));
    return site == nullptr ? "(none)" : *site;
  };

  EXPECT_EQ(site_for("https://docs.acme.com/x"), "*.acme.com");
  EXPECT_EQ(site_for("https://github.com/acme/repo"), "github.com/acme");
  EXPECT_EQ(site_for("https://github.com/"), "(none)");
  EXPECT_EQ(site_for("about:blank"), "(none)");
}

TEST(BrowserProfilesTest, AnExtensionsPageOpensInTheProfileThatAskedForIt) {
  const BrowserProfiles profiles = WithSites(R"({"github.com/acme":"work"})");

  EXPECT_EQ(ProfileForNewWindow(
                profiles, "work", NewWindowFrom::kExtension,
                GURL("chrome-extension://aeblfdkhhhdcdjpifhhbdiojplfjncoa/"
                     "app/app.html#/setup")),
            "work");
  // A web address goes by its site, whoever asked.
  EXPECT_EQ(ProfileForNewWindow(profiles, "work", NewWindowFrom::kExtension,
                                GURL("https://example.com/")),
            profiles.default_profile);
  EXPECT_EQ(ProfileForNewWindow(profiles, profiles.default_profile,
                                NewWindowFrom::kExtension,
                                GURL("https://github.com/acme/repo")),
            "work");
}

TEST(BrowserProfilesTest, APagesNewWindowOpensInThePagesProfile) {
  const BrowserProfiles profiles = WithSites(R"({"github.com/acme":"work"})");

  // An address no site names, which would open in the default profile.
  EXPECT_EQ(ProfileForNewWindow(profiles, "work", NewWindowFrom::kPage,
                                GURL("https://example.com/")),
            "work");
  // Another profile's site.
  EXPECT_EQ(ProfileForNewWindow(profiles, profiles.default_profile,
                                NewWindowFrom::kPage,
                                GURL("https://github.com/acme/repo")),
            profiles.default_profile);
}

TEST(BrowserProfilesTest, PinnedSitesGoUnderTheConfigs) {
  const BrowserProfiles config = WithSites(R"({"*.acme.com":"work"})");
  const BrowserProfiles profiles = WithPinnedSites(
      config, {{"github.com/acme", "work"},
               {"news.example", "incognito"},
               // The config's own site keeps the config's profile.
               {"*.acme.com", "incognito"},
               // No site maps to the default profile.
               {"mail.example", "personal"},
               // A profile the config no longer has.
               {"old.example", "gone"}});

  EXPECT_EQ(profiles.sites,
            (std::map<std::string, std::string>{
                {"*.acme.com", "work"},
                {"github.com/acme", "work"},
                {"news.example", "incognito"}}));
  EXPECT_EQ(ProfileForUrl(profiles, GURL("https://news.example/")),
            "incognito");
}

TEST(BrowserProfilesTest, ASiteKeyIsAHostAWildcardOrAHostAndPath) {
  EXPECT_TRUE(IsSiteKey("github.com"));
  EXPECT_TRUE(IsSiteKey("*.acme.com"));
  EXPECT_TRUE(IsSiteKey("github.com/acme"));
  EXPECT_TRUE(IsSiteKey("github.com/acme/public"));
  EXPECT_TRUE(IsSiteKey("localhost"));

  EXPECT_FALSE(IsSiteKey(""));
  EXPECT_FALSE(IsSiteKey("GitHub.com"));
  EXPECT_FALSE(IsSiteKey("https://github.com"));
  EXPECT_FALSE(IsSiteKey("github.com/"));
  EXPECT_FALSE(IsSiteKey("github.com/acme/"));
  EXPECT_FALSE(IsSiteKey("github.com/acme?x"));
  EXPECT_FALSE(IsSiteKey("*."));
  EXPECT_FALSE(IsSiteKey(".github.com"));
  EXPECT_FALSE(IsSiteKey("github.com:443"));
}

TEST(BrowserProfilesTest, APageMovesWhenRoutingDisagreesAtEitherEnd) {
  const BrowserProfiles profiles =
      WithSites(R"({"*.acme.com":"work"})");
  const GURL personal("https://news.example/");
  const GURL personal_too("https://mail.example/");
  const GURL work("https://docs.acme.com/");
  const GURL work_too("https://mail.acme.com/");

  EXPECT_EQ(RouteNavigation(profiles, "personal", personal, work), "work");
  EXPECT_EQ(RouteNavigation(profiles, "work", work, personal), "personal");
  // Within one profile's sites it stays.
  EXPECT_EQ(RouteNavigation(profiles, "work", work, work_too), std::nullopt);
  EXPECT_EQ(RouteNavigation(profiles, "personal", personal, personal_too),
            std::nullopt);
  // A page the user moved to Work stays there on its own site...
  EXPECT_EQ(RouteNavigation(profiles, "work", personal, personal_too),
            std::nullopt);
  // ...and follows routing when it leaves for another profile's site.
  EXPECT_EQ(RouteNavigation(profiles, "incognito", personal, work), "work");
  // Already where routing would put it.
  EXPECT_EQ(RouteNavigation(profiles, "work", personal, work), std::nullopt);
  // From a page that is no site, such as a new tab page.
  EXPECT_EQ(RouteNavigation(profiles, "personal", GURL("about:blank"), work),
            "work");
  // To one that is no site.
  EXPECT_EQ(
      RouteNavigation(profiles, "work", work, GURL("about:blank")),
      std::nullopt);
}

TEST(BrowserProfilesTest, APageStaysOnItsSiteWhereNoSiteRoutesIt) {
  const BrowserProfiles profiles =
      WithSites(R"({"www.docusign.com":"work"})");
  const GURL home("https://www.docusign.com/");
  const GURL sign_in("https://account.docusign.com/");

  // A pinned host's sign-in on another host of its site stays in its
  // profile...
  EXPECT_EQ(RouteNavigation(profiles, "work", home, sign_in), std::nullopt);
  // ...and back again.
  EXPECT_EQ(RouteNavigation(profiles, "work", sign_in, home), std::nullopt);
  // Another site still routes.
  EXPECT_EQ(
      RouteNavigation(profiles, "work", home, GURL("https://news.example/")),
      "personal");
  // As does a host of the site that a site routes.
  EXPECT_EQ(RouteNavigation(
                WithSites(R"({"www.docusign.com":"work",)"
                          R"("account.docusign.com":"incognito"})"),
                "work", home, sign_in),
            "incognito");
}

TEST(BrowserProfilesTest, AProfileGetsTheExtensionsTheUserInstalledInAnother) {
  const UserExtension rabby{"acmacodkjbdgmoleebolmdjonilkdbch", ""};
  const UserExtension ublock{"ddkjiahejlhfcafbddmgiahcphecmpfh", ""};
  const UserExtension mine{"abcdefghijklmnopabcdefghijklmnop",
                           "/home/me/src/mine"};
  const std::vector<std::vector<UserExtension>> each = {
      {rabby, ublock}, {mine, rabby}, {}};
  // A profile with none gets each once, in the order first found.
  EXPECT_EQ(UserExtensionsMissing(each, {}, {}),
            (std::vector<UserExtension>{rabby, ublock, mine}));
  // One with some gets the rest.
  EXPECT_EQ(UserExtensionsMissing(each, {rabby.id, mine.id}, {}),
            (std::vector<UserExtension>{ublock}));
  // The config's own are the config's to install.
  EXPECT_EQ(UserExtensionsMissing(each, {}, {ublock.id}),
            (std::vector<UserExtension>{rabby, mine}));
}

// The shell asks where to turn on one the user installs, however many times
// they do.
TEST(BrowserProfilesTest, AnExtensionInstalledAgainIsSwitchedAsAtFirst) {
  TestingPrefServiceSimple prefs;
  RegisterExtensionRecordPrefs(prefs.registry());
  EXPECT_TRUE(RecordSwitch(prefs, "rabby", /*reinstalls=*/0));
  EXPECT_TRUE(RecordSwitch(prefs, "ublock", /*reinstalls=*/0));
  EXPECT_FALSE(RecordSwitch(prefs, "rabby", /*reinstalls=*/0));

  ForgetSwitch(prefs, "rabby");
  EXPECT_TRUE(RecordSwitch(prefs, "rabby", /*reinstalls=*/0));
  EXPECT_FALSE(RecordSwitch(prefs, "ublock", /*reinstalls=*/0));
}

// A private profile that was not loaded meanwhile still has the old copy, and
// its switch.
TEST(BrowserProfilesTest, AReinstallOutdatesTheSwitchOfAProfileThatMissedIt) {
  TestingPrefServiceSimple shell;
  RegisterExtensionRecordPrefs(shell.registry());
  TestingPrefServiceSimple incognito;
  RegisterExtensionRecordPrefs(incognito.registry());
  RecordSwitch(incognito, "rabby", Reinstalls(shell, "rabby"));
  RecordSwitch(incognito, "ublock", Reinstalls(shell, "ublock"));

  RememberUninstall(shell, "rabby");
  ForgetUninstall(shell, "rabby");
  EXPECT_TRUE(HasSwitchFromBeforeReinstall(incognito, "rabby",
                                           Reinstalls(shell, "rabby")));
  EXPECT_FALSE(HasSwitchFromBeforeReinstall(incognito, "ublock",
                                            Reinstalls(shell, "ublock")));

  // Switched once for the reinstall, then the user's again.
  EXPECT_TRUE(RecordSwitch(incognito, "rabby", Reinstalls(shell, "rabby")));
  EXPECT_FALSE(HasSwitchFromBeforeReinstall(incognito, "rabby",
                                            Reinstalls(shell, "rabby")));
  EXPECT_FALSE(RecordSwitch(incognito, "rabby", Reinstalls(shell, "rabby")));
}

// ForgetUninstall hears every install, a first one or another profile's too.
TEST(BrowserProfilesTest, OnlyAnInstallAfterAnUninstallIsAReinstall) {
  TestingPrefServiceSimple shell;
  RegisterExtensionRecordPrefs(shell.registry());
  ForgetUninstall(shell, "rabby");
  EXPECT_EQ(Reinstalls(shell, "rabby"), 0);

  RememberUninstall(shell, "rabby");
  EXPECT_EQ(Reinstalls(shell, "rabby"), 0);
  ForgetUninstall(shell, "rabby");
  ForgetUninstall(shell, "rabby");
  EXPECT_EQ(Reinstalls(shell, "rabby"), 1);

  RememberUninstall(shell, "rabby");
  ForgetUninstall(shell, "rabby");
  EXPECT_EQ(Reinstalls(shell, "rabby"), 2);
}

// A private profile loads with its first page, long after the uninstall.
TEST(BrowserProfilesTest, AnUninstallIsRememberedUntilTheExtensionIsBack) {
  TestingPrefServiceSimple prefs;
  RegisterExtensionRecordPrefs(prefs.registry());
  EXPECT_TRUE(RememberedUninstalls(prefs).empty());
  RememberUninstall(prefs, "rabby");
  RememberUninstall(prefs, "ublock");
  RememberUninstall(prefs, "rabby");
  EXPECT_EQ(RememberedUninstalls(prefs),
            (std::vector<std::string>{"rabby", "ublock"}));

  ForgetUninstall(prefs, "rabby");
  EXPECT_EQ(RememberedUninstalls(prefs), std::vector<std::string>{"ublock"});
}

TEST(BrowserProfilesTest, OnlyNavigationsTheUserTookMoveAPage) {
  const auto user = [](bool renderer_initiated, bool user_gesture,
                       ui::PageTransition transition) {
    return IsUserNavigation(/*main_frame=*/true, /*same_document=*/false,
                            renderer_initiated, user_gesture, /*post=*/false,
                            transition);
  };
  // A click, the address bar, back and forward.
  EXPECT_TRUE(user(true, true, ui::PAGE_TRANSITION_LINK));
  EXPECT_TRUE(user(false, false, ui::PAGE_TRANSITION_TYPED));
  EXPECT_TRUE(user(false, false, ui::PageTransitionFromInt(
                                     ui::PAGE_TRANSITION_LINK |
                                     ui::PAGE_TRANSITION_FORWARD_BACK)));
  // The page's own script, and reloads.
  EXPECT_FALSE(user(true, false, ui::PAGE_TRANSITION_LINK));
  EXPECT_FALSE(user(false, false, ui::PAGE_TRANSITION_RELOAD));
  // A subframe, a fragment, a POST.
  EXPECT_FALSE(IsUserNavigation(false, false, true, true, false,
                                ui::PAGE_TRANSITION_LINK));
  EXPECT_FALSE(IsUserNavigation(true, true, true, true, false,
                                ui::PAGE_TRANSITION_LINK));
  EXPECT_FALSE(IsUserNavigation(true, false, true, true, true,
                                ui::PAGE_TRANSITION_FORM_SUBMIT));
}

}  // namespace
}  // namespace domicile
