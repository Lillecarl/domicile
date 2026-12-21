// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT
//
// Generated from `platform/core/launch/wire/command.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/core/launch/src/command.rs`, write its schema afresh (see
// `tests/command_schema.rs` there) and run `bun run generate` in
// `platform/sdk/core`.
//
// The command socket's requests, as structs, and their reader: what
// `domicile` asks the engine. A key it does not know is ignored.

#ifndef COMPONENTS_DOMICILE_COMMON_COMMAND_LINES_H_
#define COMPONENTS_DOMICILE_COMMON_COMMAND_LINES_H_

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/types/expected.h"
#include "base/values.h"

namespace domicile::command_wire {

struct CommandLoadShell {
  // Left out for a directory, which every engine reads.
  std::optional<bool> dev_server;
  std::string module;
  std::string root;
  uint32_t version = 0;

  friend bool operator==(const CommandLoadShell&,
                         const CommandLoadShell&) = default;
};

struct CommandRunApp {
  std::optional<std::string> fragment;
  std::string module;
  std::string root;
  uint32_t version = 0;

  friend bool operator==(const CommandRunApp&, const CommandRunApp&) = default;
};

// What [`Request::OpenApp`] does when an app window with its id is open.
enum class AppReuse {
  kNew,
  kFocus,
  kNavigate,
};

struct CommandOpenUrl {
  std::optional<std::string> agent;
  std::optional<bool> app;
  std::optional<std::string> app_id;
  std::optional<std::string> profile;
  std::optional<AppReuse> reuse;
  std::string url;
  uint32_t version = 0;

  friend bool operator==(const CommandOpenUrl&,
                         const CommandOpenUrl&) = default;
};

struct CommandSitePermissions {
  uint32_t version = 0;

  friend bool operator==(const CommandSitePermissions&,
                         const CommandSitePermissions&) = default;
};

// A permission a site can be granted.
enum class Permission {
  kCamera,
  kMicrophone,
  kLocation,
  kNotifications,
  kClipboard,
  kMidi,
  kWindowManagement,
  kLocalFonts,
  kIdleDetection,
  kAutomaticDownloads,
};

// What a site gets when it asks. Setting a permission's default removes the
// site's own setting.
enum class Setting {
  kAsk,
  kAllow,
  kBlock,
};

struct CommandSetSitePermission {
  std::string origin;
  Permission permission;
  Setting setting;
  uint32_t version = 0;

  friend bool operator==(const CommandSetSitePermission&,
                         const CommandSetSitePermission&) = default;
};

struct CommandSitePrivacy {
  uint32_t version = 0;

  friend bool operator==(const CommandSitePrivacy&,
                         const CommandSitePrivacy&) = default;
};

// How a profile's pages block ads and trackers. See
// [`Protections::block_ads_and_trackers`].
enum class AdBlocking {
  kStandard,
  kStrict,
  kOff,
};

struct CommandSetSitePrivacyProtections {
  std::optional<std::optional<bool>> block_popups;
  std::optional<std::optional<bool>> hide_cookie_banners;
  std::optional<std::optional<bool>> hide_device_details;
  std::optional<std::optional<bool>> remove_tracking_from_links;

  friend bool operator==(const CommandSetSitePrivacyProtections&,
                         const CommandSetSitePrivacyProtections&) = default;
};

struct CommandSetSitePrivacy {
  std::optional<std::optional<AdBlocking>> block_ads_and_trackers;
  std::string profile;
  std::optional<CommandSetSitePrivacyProtections> protections;
  std::string site;
  uint32_t version = 0;

  friend bool operator==(const CommandSetSitePrivacy&,
                         const CommandSetSitePrivacy&) = default;
};

struct CommandLoadUnpacked {
  std::string directory;
  uint32_t version = 0;

  friend bool operator==(const CommandLoadUnpacked&,
                         const CommandLoadUnpacked&) = default;
};

struct CommandUninstallExtension {
  std::string id;
  uint32_t version = 0;

  friend bool operator==(const CommandUninstallExtension&,
                         const CommandUninstallExtension&) = default;
};

struct CommandConfigExtensions {
  uint32_t version = 0;

  friend bool operator==(const CommandConfigExtensions&,
                         const CommandConfigExtensions&) = default;
};

struct CommandMediaDevices {
  uint32_t version = 0;

  friend bool operator==(const CommandMediaDevices&,
                         const CommandMediaDevices&) = default;
};

// Which list a device is in.
enum class MediaKind {
  kCamera,
  kMicrophone,
};

struct CommandSetMediaDevice {
  std::string id;
  MediaKind kind;
  uint32_t version = 0;

  friend bool operator==(const CommandSetMediaDevice&,
                         const CommandSetMediaDevice&) = default;
};

struct CommandExtensions {
  uint32_t version = 0;

  friend bool operator==(const CommandExtensions&,
                         const CommandExtensions&) = default;
};

struct CommandSetExtensionEnabled {
  bool enabled = false;
  std::string id;
  std::optional<std::string> profile;
  uint32_t version = 0;

  friend bool operator==(const CommandSetExtensionEnabled&,
                         const CommandSetExtensionEnabled&) = default;
};

struct CommandBrowserProfiles {
  uint32_t version = 0;

  friend bool operator==(const CommandBrowserProfiles&,
                         const CommandBrowserProfiles&) = default;
};

struct CommandPinBrowserSite {
  std::string profile;
  std::string site;
  uint32_t version = 0;

  friend bool operator==(const CommandPinBrowserSite&,
                         const CommandPinBrowserSite&) = default;
};

// [`SiteAccess`] other than a list of sites.
enum class SiteAccessMode {
  kOnClick,
  kAllSites,
};

// Which sites an extension runs on: a mode, or only the hosts listed (each
// also as `*.host` for its subdomains).
using SiteAccess = std::variant<SiteAccessMode, std::vector<std::string>>;

// One extension's chrome://extensions settings, in
// [`HostMessage::Extensions`]. Each is left as the user set it when absent.
struct ExtensionSettings {
  // Runs on `file://` pages.
  std::optional<bool> file_access;
  // Which sites it runs on.
  std::optional<SiteAccess> site_access;
  // May use `chrome.userScripts`.
  std::optional<bool> user_scripts;

  friend bool operator==(const ExtensionSettings&,
                         const ExtensionSettings&) = default;
};

struct CommandConfigureExtension {
  std::string id;
  ExtensionSettings settings;
  uint32_t version = 0;

  friend bool operator==(const CommandConfigureExtension&,
                         const CommandConfigureExtension&) = default;
};

struct CommandHistory {
  double end_time = 0;
  uint32_t max_results = 0;
  std::string text;
  uint32_t version = 0;

  friend bool operator==(const CommandHistory&,
                         const CommandHistory&) = default;
};

struct CommandVisits {
  std::string url;
  uint32_t version = 0;

  friend bool operator==(const CommandVisits&, const CommandVisits&) = default;
};

struct CommandDeleteHistory {
  uint32_t version = 0;
  std::vector<double> visits;

  friend bool operator==(const CommandDeleteHistory&,
                         const CommandDeleteHistory&) = default;
};

struct CommandClearBrowsingData {
  std::optional<std::vector<std::string>> origins;
  double since = 0;
  std::vector<std::string> types;
  uint32_t version = 0;

  friend bool operator==(const CommandClearBrowsingData&,
                         const CommandClearBrowsingData&) = default;
};

struct CommandSiteData {
  uint32_t version = 0;

  friend bool operator==(const CommandSiteData&,
                         const CommandSiteData&) = default;
};

struct CommandClearSiteData {
  std::string host;
  uint32_t version = 0;

  friend bool operator==(const CommandClearSiteData&,
                         const CommandClearSiteData&) = default;
};

struct CommandSetLogLevels {
  int32_t min_level = 0;
  uint32_t version = 0;
  std::string vmodule;

  friend bool operator==(const CommandSetLogLevels&,
                         const CommandSetLogLevels&) = default;
};

struct CommandDisableWhileTyping {
  std::optional<bool> enabled;
  uint32_t version = 0;

  friend bool operator==(const CommandDisableWhileTyping&,
                         const CommandDisableWhileTyping&) = default;
};

struct CommandDevtools {
  std::optional<std::string> agent;
  std::string method;
  std::optional<base::Value> params;
  uint32_t version = 0;
  std::string window;

  friend bool operator==(const CommandDevtools&,
                         const CommandDevtools&) = default;
};

struct CommandOpenDevtools {
  uint32_t version = 0;
  std::string window;

  friend bool operator==(const CommandOpenDevtools&,
                         const CommandOpenDevtools&) = default;
};

struct CommandBrowserWindows {
  uint32_t version = 0;

  friend bool operator==(const CommandBrowserWindows&,
                         const CommandBrowserWindows&) = default;
};

struct CommandPrivateAreas {
  uint32_t version = 0;

  friend bool operator==(const CommandPrivateAreas&,
                         const CommandPrivateAreas&) = default;
};

// A request to the engine, as `command_schema` names it.
//
// Field order matches the documented key order, so live lines are easy to
// compare against the docs.
// Which one its `type` names.
using Command = std::variant<
    CommandLoadShell,
    CommandRunApp,
    CommandOpenUrl,
    CommandSitePermissions,
    CommandSetSitePermission,
    CommandSitePrivacy,
    CommandSetSitePrivacy,
    CommandLoadUnpacked,
    CommandUninstallExtension,
    CommandConfigExtensions,
    CommandMediaDevices,
    CommandSetMediaDevice,
    CommandExtensions,
    CommandSetExtensionEnabled,
    CommandBrowserProfiles,
    CommandPinBrowserSite,
    CommandConfigureExtension,
    CommandHistory,
    CommandVisits,
    CommandDeleteHistory,
    CommandClearBrowsingData,
    CommandSiteData,
    CommandClearSiteData,
    CommandSetLogLevels,
    CommandDisableWhileTyping,
    CommandDevtools,
    CommandOpenDevtools,
    CommandBrowserWindows,
    CommandPrivateAreas>;

// Each enum's value by its name on the wire.
std::string_view NameOf(AppReuse value);
std::string_view NameOf(Permission value);
std::string_view NameOf(Setting value);
std::string_view NameOf(AdBlocking value);
std::string_view NameOf(MediaKind value);
std::string_view NameOf(SiteAccessMode value);

// `line` as the Command its `type` names, or where and why it is not
// one. A `type` this engine does not read is an error too: ask
// ReadsCommand first.
base::expected<Command, std::string> ReadCommand(
    const base::DictValue& line);

// Whether `type` is a line ReadCommand reads.
bool ReadsCommand(std::string_view type);

// The `type` each line ReadCommand reads has, by its struct.
template <typename Line>
inline constexpr std::string_view kTypeOf = std::string_view();
template <>
inline constexpr std::string_view kTypeOf<CommandLoadShell> =
    "load_shell";
template <>
inline constexpr std::string_view kTypeOf<CommandRunApp> =
    "run_app";
template <>
inline constexpr std::string_view kTypeOf<CommandOpenUrl> =
    "open_url";
template <>
inline constexpr std::string_view kTypeOf<CommandSitePermissions> =
    "site_permissions";
template <>
inline constexpr std::string_view kTypeOf<CommandSetSitePermission> =
    "set_site_permission";
template <>
inline constexpr std::string_view kTypeOf<CommandSitePrivacy> =
    "site_privacy";
template <>
inline constexpr std::string_view kTypeOf<CommandSetSitePrivacy> =
    "set_site_privacy";
template <>
inline constexpr std::string_view kTypeOf<CommandLoadUnpacked> =
    "load_unpacked";
template <>
inline constexpr std::string_view kTypeOf<CommandUninstallExtension> =
    "uninstall_extension";
template <>
inline constexpr std::string_view kTypeOf<CommandConfigExtensions> =
    "config_extensions";
template <>
inline constexpr std::string_view kTypeOf<CommandMediaDevices> =
    "media_devices";
template <>
inline constexpr std::string_view kTypeOf<CommandSetMediaDevice> =
    "set_media_device";
template <>
inline constexpr std::string_view kTypeOf<CommandExtensions> =
    "extensions";
template <>
inline constexpr std::string_view kTypeOf<CommandSetExtensionEnabled> =
    "set_extension_enabled";
template <>
inline constexpr std::string_view kTypeOf<CommandBrowserProfiles> =
    "browser_profiles";
template <>
inline constexpr std::string_view kTypeOf<CommandPinBrowserSite> =
    "pin_browser_site";
template <>
inline constexpr std::string_view kTypeOf<CommandConfigureExtension> =
    "configure_extension";
template <>
inline constexpr std::string_view kTypeOf<CommandHistory> =
    "history";
template <>
inline constexpr std::string_view kTypeOf<CommandVisits> =
    "visits";
template <>
inline constexpr std::string_view kTypeOf<CommandDeleteHistory> =
    "delete_history";
template <>
inline constexpr std::string_view kTypeOf<CommandClearBrowsingData> =
    "clear_browsing_data";
template <>
inline constexpr std::string_view kTypeOf<CommandSiteData> =
    "site_data";
template <>
inline constexpr std::string_view kTypeOf<CommandClearSiteData> =
    "clear_site_data";
template <>
inline constexpr std::string_view kTypeOf<CommandSetLogLevels> =
    "set_log_levels";
template <>
inline constexpr std::string_view kTypeOf<CommandDisableWhileTyping> =
    "disable_while_typing";
template <>
inline constexpr std::string_view kTypeOf<CommandDevtools> =
    "devtools";
template <>
inline constexpr std::string_view kTypeOf<CommandOpenDevtools> =
    "open_devtools";
template <>
inline constexpr std::string_view kTypeOf<CommandBrowserWindows> =
    "browser_windows";
template <>
inline constexpr std::string_view kTypeOf<CommandPrivateAreas> =
    "private_areas";

}  // namespace domicile::command_wire

#endif  // COMPONENTS_DOMICILE_COMMON_COMMAND_LINES_H_
