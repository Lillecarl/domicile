// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/browser_profiles.h"

#include <algorithm>
#include <set>
#include <tuple>
#include <utility>

#include "base/notreached.h"
#include "base/strings/string_util.h"
#include "base/values.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "url/gurl.h"

namespace domicile {
namespace {

// The extensions a Chrome profile has switched to their DefaultSwitch, so the
// user's later switch is theirs to keep.
constexpr char kSwitchedPref[] =
    "domicile.browser_profiles.switched_extensions";

// The extensions the user uninstalled and has not installed since, in the
// shell's profile.
constexpr char kUninstalledPref[] =
    "domicile.browser_profiles.uninstalled_extensions";

// How many times each extension was installed again after an uninstall, in
// the shell's profile.
constexpr char kReinstallsPref[] =
    "domicile.browser_profiles.extension_reinstalls";

// What Reinstalls was when a Chrome profile last recorded each extension's
// switch. None is 0.
constexpr char kSwitchedAtPref[] =
    "domicile.browser_profiles.switched_at_reinstalls";

bool IsProfileId(std::string_view id) {
  return !id.empty() && std::ranges::all_of(id, [](char c) {
    return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-';
  });
}

AdBlockingMode AdBlockingModeOf(wire::AdBlocking mode) {
  switch (mode) {
    case wire::AdBlocking::kStandard:
      return AdBlockingMode::kStandard;
    case wire::AdBlocking::kStrict:
      return AdBlockingMode::kStrict;
    case wire::AdBlocking::kOff:
      return AdBlockingMode::kOff;
  }
  NOTREACHED();
}

BrowserProfile ProfileOf(const wire::BrowserProfile& profile) {
  const wire::BrowserProtections& protections = profile.protections;
  return BrowserProfile{
      .id = profile.id,
      .name = profile.name,
      .color = profile.color,
      .is_private = profile.private_,
      .extensions = profile.extensions,
      .protections = {
          .block_third_party_cookies = protections.block_third_party_cookies,
          .global_privacy_control = protections.global_privacy_control,
          .hide_local_ip_address = protections.hide_local_ip_address,
          .remove_tracking_from_links = protections.remove_tracking_from_links,
          .hide_device_details = protections.hide_device_details,
          .hide_cookie_banners = protections.hide_cookie_banners,
          .block_popups = protections.block_popups,
          .block_ads_and_trackers =
              AdBlockingModeOf(protections.block_ads_and_trackers),
      }};
}

// `site`, a key of the config's sites, as SiteMatch compares it with a GURL:
// its host in lowercase and its path escaped. The config takes a host in any
// case, and a path as a person writes it.
std::string AsUrlsHaveIt(const std::string& site) {
  const size_t slash = site.find('/');
  std::string key = base::ToLowerASCII(site.substr(0, slash));
  if (slash != std::string::npos) {
    const std::string path = site.substr(slash);
    // With a query or a fragment it is no path, and matches nothing.
    key += path.find_first_of("?#") == std::string::npos
               ? std::string(GURL("https://site.example" + path).path())
               : path;
  }
  return key;
}

// Whether `profiles` agrees with itself, as the config checks.
bool Consistent(const BrowserProfiles& profiles) {
  std::set<std::string> ids;
  for (const BrowserProfile& profile : profiles.profiles) {
    if (!IsProfileId(profile.id) || !ids.insert(profile.id).second) {
      return false;
    }
  }
  const BrowserProfile* fallback = profiles.Find(profiles.default_profile);
  const BrowserProfile* fallback_private =
      profiles.Find(profiles.default_private_profile);
  return fallback != nullptr && !fallback->is_private &&
         fallback_private != nullptr && fallback_private->is_private &&
         std::ranges::all_of(profiles.sites, [&profiles](const auto& site) {
           return profiles.Find(site.second) != nullptr &&
                  site.second != profiles.default_profile;
         });
}

// How specifically `site` matches `url`, or nothing when it does not. Higher
// is more specific: path segments, then an exact host, then host length.
std::optional<std::tuple<size_t, bool, size_t>> SiteMatch(
    std::string_view site,
    const GURL& url) {
  std::string_view host = site;
  std::string_view path;
  if (const size_t slash = site.find('/'); slash != std::string_view::npos) {
    host = site.substr(0, slash);
    path = site.substr(slash);
  }
  const std::string_view url_host = url.host();
  const bool wildcard = host.starts_with("*.");
  if (wildcard) {
    const std::string_view parent = host.substr(2);
    if (url_host != parent &&
        !(url_host.ends_with(parent) &&
          url_host[url_host.size() - parent.size() - 1] == '.')) {
      return std::nullopt;
    }
  } else if (url_host != host) {
    return std::nullopt;
  }
  if (!path.empty()) {
    const std::string_view url_path = url.path();
    if (!(url_path == path ||
          (url_path.starts_with(path) && url_path[path.size()] == '/'))) {
      return std::nullopt;
    }
  }
  return std::tuple(static_cast<size_t>(std::ranges::count(path, '/')),
                    !wildcard, host.size());
}

}  // namespace

BrowserProfiles::BrowserProfiles() = default;
BrowserProfiles::BrowserProfiles(const BrowserProfiles&) = default;
BrowserProfiles& BrowserProfiles::operator=(const BrowserProfiles&) = default;
BrowserProfiles::~BrowserProfiles() = default;

const BrowserProfile* BrowserProfiles::Find(std::string_view id) const {
  auto found = std::ranges::find(profiles, id, &BrowserProfile::id);
  return found == profiles.end() ? nullptr : &*found;
}

BrowserProfiles DefaultBrowserProfiles() {
  BrowserProfiles profiles;
  profiles.profiles = {
      BrowserProfile{.id = "default", .name = "Default", .color = "#0d9488"},
      BrowserProfile{
          .id = "private",
          .name = "Private",
          .color = "#a78bfa",
          .is_private = true,
          .protections = {.block_ads_and_trackers = AdBlockingMode::kStrict}},
  };
  profiles.default_profile = "default";
  profiles.default_private_profile = "private";
  return profiles;
}

std::optional<BrowserProfiles> BrowserProfilesOf(
    const wire::HostLineBrowserProfiles& line) {
  BrowserProfiles profiles;
  for (const wire::BrowserProfile& profile : line.profiles) {
    profiles.profiles.push_back(ProfileOf(profile));
  }
  for (const auto& [site, profile] : line.sites) {
    const std::string key = AsUrlsHaveIt(site);
    if (key == site) {
      profiles.sites.insert_or_assign(key, profile);
    } else {
      // A site written as addresses have it wins over another spelling of it.
      profiles.sites.emplace(key, profile);
    }
  }
  profiles.block_lists = line.block_lists;
  profiles.block_rules = line.block_rules;
  profiles.cookie_banner_lists = line.cookie_banner_lists;
  profiles.scriptlet_resources = line.scriptlet_resources;
  profiles.block_in_electron_apps = line.block_in_electron_apps;
  profiles.default_profile = line.default_profile;
  profiles.default_private_profile = line.default_private_profile;
  if (!Consistent(profiles)) {
    return std::nullopt;
  }
  return profiles;
}

BrowserProfiles WithPinnedSites(const BrowserProfiles& config,
                                const PinnedSites& pinned) {
  BrowserProfiles profiles = config;
  for (const auto& [site, profile] : pinned) {
    if (profile != config.default_profile && config.Find(profile) != nullptr) {
      // emplace leaves the config's own entry for the site.
      profiles.sites.emplace(site, profile);
    }
  }
  return profiles;
}

bool IsSiteKey(std::string_view site) {
  std::string_view host = site;
  if (const size_t slash = site.find('/'); slash != std::string_view::npos) {
    host = site.substr(0, slash);
    const std::string_view path = site.substr(slash);
    if (path.size() < 2 || path.ends_with('/') ||
        path.find_first_of("?#") != std::string_view::npos) {
      return false;
    }
  }
  if (host.starts_with("*.")) {
    host.remove_prefix(2);
  }
  return !host.empty() && !host.starts_with('.') && !host.ends_with('.') &&
         std::ranges::all_of(host, [](char c) {
           return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
                  c == '-' || c == '.';
         });
}

const std::string* SiteForUrl(const BrowserProfiles& profiles,
                              const GURL& url) {
  if (!url.SchemeIsHTTPOrHTTPS()) {
    return nullptr;
  }
  const std::string* best = nullptr;
  std::optional<std::tuple<size_t, bool, size_t>> best_match;
  for (const auto& entry : profiles.sites) {
    const auto match = SiteMatch(entry.first, url);
    if (match.has_value() && (!best_match.has_value() || *match > *best_match)) {
      best = &entry.first;
      best_match = match;
    }
  }
  return best;
}

const std::string& ProfileForUrl(const BrowserProfiles& profiles,
                                 const GURL& url) {
  const std::string* site = SiteForUrl(profiles, url);
  return site == nullptr ? profiles.default_profile : profiles.sites.at(*site);
}

const std::string& ProfileForNewWindow(const BrowserProfiles& profiles,
                                       const std::string& asker,
                                       NewWindowFrom from,
                                       const GURL& url) {
  switch (from) {
    case NewWindowFrom::kPage:
      return asker;
    case NewWindowFrom::kExtension:
      return url.SchemeIsHTTPOrHTTPS() ? ProfileForUrl(profiles, url) : asker;
  }
  NOTREACHED();
}

std::optional<std::string> RouteNavigation(const BrowserProfiles& profiles,
                                           const std::string& page_profile,
                                           const GURL& from,
                                           const GURL& to) {
  // Another host of the page's own site that no site routes, such as a
  // pinned host's sign-in page, is the same site to the user.
  if (!to.SchemeIsHTTPOrHTTPS() ||
      (SiteForUrl(profiles, to) == nullptr &&
       net::registry_controlled_domains::SameDomainOrHost(
           from, to,
           net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES))) {
    return std::nullopt;
  }
  const std::string& target = ProfileForUrl(profiles, to);
  if (target == ProfileForUrl(profiles, from) || target == page_profile) {
    return std::nullopt;
  }
  return target;
}

bool IsUserNavigation(bool main_frame,
                      bool same_document,
                      bool renderer_initiated,
                      bool user_gesture,
                      bool post,
                      ui::PageTransition transition) {
  if (!main_frame || same_document || post ||
      ui::PageTransitionCoreTypeIs(transition, ui::PAGE_TRANSITION_RELOAD)) {
    return false;
  }
  return (transition & ui::PAGE_TRANSITION_FORWARD_BACK) ||
         !renderer_initiated || user_gesture;
}

ExtensionList ExtensionsFor(
    const BrowserProfile& profile,
    const ExtensionList& all,
    base::FunctionRef<std::string(const std::string&)> unpacked_id) {
  ExtensionList chosen = all;
  // A private profile's pages are off the record, where an extension runs
  // only when allowed to. Its switch is that permission: one switched off
  // runs nowhere.
  if (profile.is_private) {
    for (const std::string& id : all.web_store) {
      chosen.settings[id].in_private = true;
    }
    for (const std::string& directory : all.unpacked) {
      chosen.settings[unpacked_id(directory)].in_private = true;
    }
  }
  return chosen;
}

std::vector<UserExtension> UserExtensionsMissing(
    const std::vector<std::vector<UserExtension>>& each,
    const std::set<std::string>& installed,
    const std::set<std::string>& config_ids) {
  std::vector<UserExtension> missing;
  std::set<std::string> seen;
  for (const std::vector<UserExtension>& profile : each) {
    for (const UserExtension& extension : profile) {
      if (installed.contains(extension.id) ||
          config_ids.contains(extension.id) ||
          !seen.insert(extension.id).second) {
        continue;
      }
      missing.push_back(extension);
    }
  }
  return missing;
}

std::optional<bool> ConfigSwitch(const BrowserProfile& profile,
                                 std::string_view id) {
  if (!profile.extensions.has_value()) {
    return std::nullopt;
  }
  return std::ranges::contains(*profile.extensions, id);
}

bool DefaultSwitch(const BrowserProfile& profile) {
  return !profile.is_private;
}

void RegisterExtensionRecordPrefs(PrefRegistrySimple* registry) {
  registry->RegisterListPref(kSwitchedPref);
  registry->RegisterListPref(kUninstalledPref);
  registry->RegisterDictionaryPref(kReinstallsPref);
  registry->RegisterDictionaryPref(kSwitchedAtPref);
}

bool RecordSwitch(PrefService& prefs, std::string_view id, int reinstalls) {
  const bool switched = prefs.GetList(kSwitchedPref).contains(id);
  if (switched && !HasSwitchFromBeforeReinstall(prefs, id, reinstalls)) {
    return false;
  }
  if (!switched) {
    ScopedListPrefUpdate(prefs, kSwitchedPref)->Append(id);
  }
  if (reinstalls > 0) {
    ScopedDictPrefUpdate(prefs, kSwitchedAtPref)->Set(id, reinstalls);
  }
  return true;
}

bool HasSwitchFromBeforeReinstall(const PrefService& prefs,
                                  std::string_view id,
                                  int reinstalls) {
  return prefs.GetList(kSwitchedPref).contains(id) &&
         prefs.GetDict(kSwitchedAtPref).FindInt(id).value_or(0) < reinstalls;
}

void ForgetSwitch(PrefService& prefs, std::string_view id) {
  ScopedListPrefUpdate(prefs, kSwitchedPref)->EraseValue(base::Value(id));
  ScopedDictPrefUpdate(prefs, kSwitchedAtPref)->Remove(id);
}

void RememberUninstall(PrefService& prefs, std::string_view id) {
  if (!prefs.GetList(kUninstalledPref).contains(id)) {
    ScopedListPrefUpdate(prefs, kUninstalledPref)->Append(id);
  }
}

void ForgetUninstall(PrefService& prefs, std::string_view id) {
  if (!prefs.GetList(kUninstalledPref).contains(id)) {
    return;
  }
  ScopedListPrefUpdate(prefs, kUninstalledPref)->EraseValue(base::Value(id));
  ScopedDictPrefUpdate(prefs, kReinstallsPref)
      ->Set(id, Reinstalls(prefs, id) + 1);
}

int Reinstalls(const PrefService& prefs, std::string_view id) {
  return prefs.GetDict(kReinstallsPref).FindInt(id).value_or(0);
}

std::vector<std::string> RememberedUninstalls(const PrefService& prefs) {
  std::vector<std::string> ids;
  for (const base::Value& id : prefs.GetList(kUninstalledPref)) {
    ids.push_back(id.GetString());
  }
  return ids;
}

}  // namespace domicile
