// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT
//
// Generated from `platform/core/launch/wire/command.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/core/launch/src/command.rs`, write its schema afresh (see
// `tests/command_schema.rs` there) and run `bun run generate` in
// `platform/sdk/core`.
//
// The engine's replies on the command socket, as structs, and their writer.
// A type the requests hold too is `command_lines.h`'s.

#ifndef COMPONENTS_DOMICILE_COMMON_COMMAND_REPLIES_H_
#define COMPONENTS_DOMICILE_COMMON_COMMAND_REPLIES_H_

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/values.h"
#include "components/domicile/common/command_lines.h"

namespace domicile::command_wire {

// The engine is serving the shell.
struct ReplyLoaded {

  friend bool operator==(const ReplyLoaded&, const ReplyLoaded&) = default;
};

// The engine passed the address to the shell, in this window: the one it
// opened, or the app window it reused. An engine that predates agents'
// browser windows, and `run_app`, name none.
struct ReplyOpened {
  std::optional<std::string> window;

  friend bool operator==(const ReplyOpened&, const ReplyOpened&) = default;
};

// What a site with no setting of its own gets.
struct SiteSettingsDefaults {
  std::optional<Setting> automatic_downloads;
  std::optional<Setting> camera;
  std::optional<Setting> clipboard;
  std::optional<Setting> idle_detection;
  std::optional<Setting> local_fonts;
  std::optional<Setting> location;
  std::optional<Setting> microphone;
  std::optional<Setting> midi;
  std::optional<Setting> notifications;
  std::optional<Setting> window_management;

  friend bool operator==(const SiteSettingsDefaults&,
                         const SiteSettingsDefaults&) = default;
};

// One permission one site has a stored setting for.
struct SitePermission {
  // The site's origin, such as `https://meet.example`.
  std::string origin;
  Permission permission;
  Setting setting;

  friend bool operator==(const SitePermission&,
                         const SitePermission&) = default;
};

// Every permission's default and every site's own setting.
struct SiteSettings {
  // What a site with no setting of its own gets.
  SiteSettingsDefaults defaults;
  std::vector<SitePermission> sites;

  friend bool operator==(const SiteSettings&, const SiteSettings&) = default;
};

// Every permission's default and every site's own setting.
struct ReplySitePermissions : SiteSettings {

  friend bool operator==(const ReplySitePermissions&,
                         const ReplySitePermissions&) = default;
};

// Each protection the site has on or off of its own.
struct SitePrivacyProtections {
  std::optional<bool> block_popups;
  std::optional<bool> hide_cookie_banners;
  std::optional<bool> hide_device_details;
  std::optional<bool> remove_tracking_from_links;

  friend bool operator==(const SitePrivacyProtections&,
                         const SitePrivacyProtections&) = default;
};

// One site with ad blocking or protections of its own in one browser
// profile.
struct SitePrivacy {
  // `None` for a site with only protections of its own.
  std::optional<AdBlocking> block_ads_and_trackers;
  // The browser profile's id.
  std::string profile;
  // Each protection the site has on or off of its own.
  SitePrivacyProtections protections = {};
  // The site, such as `nytimes.com`: a page's registrable domain, or its
  // host when it has none.
  std::string site;

  friend bool operator==(const SitePrivacy&, const SitePrivacy&) = default;
};

// Every browser profile's sites with their own ad blocking.
struct ReplySitePrivacy {
  std::vector<SitePrivacy> sites;

  friend bool operator==(const ReplySitePrivacy&,
                         const ReplySitePrivacy&) = default;
};

// The engine stored a site's setting, a preferred media device, whether
// an extension is enabled or an extension's settings.
struct ReplySet {

  friend bool operator==(const ReplySet&, const ReplySet&) = default;
};

// The engine loaded an unpacked extension, which has this id.
struct ReplyLoadedUnpacked {
  std::string id;

  friend bool operator==(const ReplyLoadedUnpacked&,
                         const ReplyLoadedUnpacked&) = default;
};

// The engine uninstalled an extension.
struct ReplyUninstalled {

  friend bool operator==(const ReplyUninstalled&,
                         const ReplyUninstalled&) = default;
};

// The ids of the extensions the desk's config installed.
struct ReplyConfigExtensions {
  std::vector<std::string> ids;

  friend bool operator==(const ReplyConfigExtensions&,
                         const ReplyConfigExtensions&) = default;
};

// One camera or microphone.
struct MediaDevice {
  // The engine's id for the device, such as `/dev/video2`.
  std::string id;
  // The name the system gives it.
  std::string name;

  friend bool operator==(const MediaDevice&, const MediaDevice&) = default;
};

// Each kind's devices, most preferred first. A site that names no device gets
// the first.
struct MediaDevices {
  std::vector<MediaDevice> cameras;
  std::vector<MediaDevice> microphones;

  friend bool operator==(const MediaDevices&, const MediaDevices&) = default;
};

// Each kind's media devices, most preferred first.
struct ReplyMediaDevices : MediaDevices {

  friend bool operator==(const ReplyMediaDevices&,
                         const ReplyMediaDevices&) = default;
};

// One installed extension.
struct InstalledExtension {
  std::string description;
  bool enabled = false;
  // The file of its manifest icon closest to 128px, or none when its
  // manifest names no icon. `domicile-app-host` sends the Settings app the
  // image itself, and none of the path.
  std::optional<std::string> icon_path;
  std::string id;
  std::string name;
  // The extension's options page, or none when it has no options page.
  std::optional<std::string> options_url;
  // Its settings, each one it can use.
  ExtensionSettings settings;
  // The manifest's version, such as `1.0`.
  std::string version;

  friend bool operator==(const InstalledExtension&,
                         const InstalledExtension&) = default;
};

// Every extension installed in the engine's profile.
struct ReplyExtensions {
  std::vector<InstalledExtension> extensions;

  friend bool operator==(const ReplyExtensions&,
                         const ReplyExtensions&) = default;
};

// One extension's switch in a profile.
struct ProfileExtension {
  bool enabled = false;
  std::string id;
  // The config switches it, so the user cannot.
  bool locked = false;

  friend bool operator==(const ProfileExtension&,
                         const ProfileExtension&) = default;
};

// One browser profile.
struct ListedBrowserProfile {
  std::string color;
  // Every extension in the profile, switched on or off. Empty while the
  // profile loads.
  std::vector<ProfileExtension> extensions;
  std::string id;
  std::string name;
  bool private_ = false;

  friend bool operator==(const ListedBrowserProfile&,
                         const ListedBrowserProfile&) = default;
};

// A site that opens in a profile other than the default.
struct ListedBrowserSite {
  // The user pinned it, from a browser window or Settings; otherwise the
  // config lists it, and only the config changes it.
  bool pinned = false;
  std::string profile;
  std::string site;

  friend bool operator==(const ListedBrowserSite&,
                         const ListedBrowserSite&) = default;
};

// Every browser profile, and where each listed site opens.
struct BrowserProfileList {
  std::string default_private_profile;
  std::string default_profile;
  std::vector<ListedBrowserProfile> profiles;
  std::vector<ListedBrowserSite> sites;

  friend bool operator==(const BrowserProfileList&,
                         const BrowserProfileList&) = default;
};

// The desk's browser profiles and the sites that open outside the
// default one.
struct ReplyBrowserProfiles : BrowserProfileList {

  friend bool operator==(const ReplyBrowserProfiles&,
                         const ReplyBrowserProfiles&) = default;
};

// One page in the history.
struct HistoryItem {
  // The page's favicon as a `data:` URL, or none when the engine has none.
  // An app page cannot load `chrome://favicon2`.
  std::optional<std::string> favicon;
  std::string title;
  std::string url;

  friend bool operator==(const HistoryItem&, const HistoryItem&) = default;
};

// The history rows a search found, newest first.
struct ReplyHistory {
  std::vector<HistoryItem> items;

  friend bool operator==(const ReplyHistory&, const ReplyHistory&) = default;
};

// When a page was visited, in milliseconds since the epoch.
struct ReplyVisits {
  std::vector<double> times;

  friend bool operator==(const ReplyVisits&, const ReplyVisits&) = default;
};

// The engine deleted the visits.
struct ReplyDeleted {

  friend bool operator==(const ReplyDeleted&, const ReplyDeleted&) = default;
};

// The engine cleared the browsing data or a host's site data.
struct ReplyCleared {

  friend bool operator==(const ReplyCleared&, const ReplyCleared&) = default;
};

// What one host stores: cookies, local storage, IndexedDB and the rest.
struct SiteData {
  // On disk, summed over every kind. A float, as the engine writes it, since
  // it can pass what a JSON integer holds there.
  double bytes = 0;
  uint32_t cookies = 0;
  std::string host;

  friend bool operator==(const SiteData&, const SiteData&) = default;
};

// Every host that stores data.
struct ReplySiteData {
  std::vector<SiteData> sites;

  friend bool operator==(const ReplySiteData&, const ReplySiteData&) = default;
};

// Whether the touchpads rest while a keyboard types.
struct ReplyDisableWhileTyping {
  bool enabled = false;

  friend bool operator==(const ReplyDisableWhileTyping&,
                         const ReplyDisableWhileTyping&) = default;
};

// A DevTools Protocol method's result.
struct ReplyDevtools {
  base::Value result;

  friend bool operator==(const ReplyDevtools&, const ReplyDevtools&) = default;
};

// A browser window as the user has it now, as `browser_windows` lists it.
struct BrowserWindowLayout {
  // The shell's focused page is this window's. The user's keyboard is in
  // it only while no native window has it.
  bool focused = false;
  std::optional<uint32_t> height;
  // Its id in the engine.
  std::string id;
  // Its page's size in CSS pixels, absent while the shell doesn't draw it.
  std::optional<uint32_t> width;

  friend bool operator==(const BrowserWindowLayout&,
                         const BrowserWindowLayout&) = default;
};

// Every browser window as the user has it now, in open order.
struct ReplyBrowserWindows {
  std::vector<BrowserWindowLayout> windows;

  friend bool operator==(const ReplyBrowserWindows&,
                         const ReplyBrowserWindows&) = default;
};

// A rectangle of the desk that shows a private page: the page itself, or
// what the shell marks `data-domicile-private`, such as its title. In the
// shell page's CSS pixels, which are the desk's logical pixels.
struct PrivateArea {
  int32_t height = 0;
  int32_t width = 0;
  int32_t x = 0;
  int32_t y = 0;

  friend bool operator==(const PrivateArea&, const PrivateArea&) = default;
};

// Where private pages, and what the shell marks as showing them, are
// drawn now.
struct ReplyPrivateAreas {
  std::vector<PrivateArea> areas;

  friend bool operator==(const ReplyPrivateAreas&,
                         const ReplyPrivateAreas&) = default;
};

// The engine refused, with its reason.
struct ReplyRefused {
  std::string why;

  friend bool operator==(const ReplyRefused&, const ReplyRefused&) = default;
};

// Each line as its reader reads it, tag and all.
base::DictValue WriteLine(const ReplyLoaded& line);
base::DictValue WriteLine(const ReplyOpened& line);
base::DictValue WriteLine(const ReplySitePermissions& line);
base::DictValue WriteLine(const ReplySitePrivacy& line);
base::DictValue WriteLine(const ReplySet& line);
base::DictValue WriteLine(const ReplyLoadedUnpacked& line);
base::DictValue WriteLine(const ReplyUninstalled& line);
base::DictValue WriteLine(const ReplyConfigExtensions& line);
base::DictValue WriteLine(const ReplyMediaDevices& line);
base::DictValue WriteLine(const ReplyExtensions& line);
base::DictValue WriteLine(const ReplyBrowserProfiles& line);
base::DictValue WriteLine(const ReplyHistory& line);
base::DictValue WriteLine(const ReplyVisits& line);
base::DictValue WriteLine(const ReplyDeleted& line);
base::DictValue WriteLine(const ReplyCleared& line);
base::DictValue WriteLine(const ReplySiteData& line);
base::DictValue WriteLine(const ReplyDisableWhileTyping& line);
base::DictValue WriteLine(const ReplyDevtools& line);
base::DictValue WriteLine(const ReplyBrowserWindows& line);
base::DictValue WriteLine(const ReplyPrivateAreas& line);
base::DictValue WriteLine(const ReplyRefused& line);

}  // namespace domicile::command_wire

#endif  // COMPONENTS_DOMICILE_COMMON_COMMAND_REPLIES_H_
