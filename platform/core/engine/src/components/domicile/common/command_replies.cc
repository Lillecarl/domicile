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

#include "components/domicile/common/command_replies.h"

#include <cmath>
#include <type_traits>
#include <utility>

#include "base/check_op.h"
#include "base/containers/span.h"
#include "base/notreached.h"
#include "base/numerics/safe_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"

namespace domicile::command_wire {

namespace {

template <typename T>
  requires std::is_same_v<T, std::string>
base::Value ValueOf(const T& value) {
  if (base::IsStringUTF8AllowingNoncharacters(value)) {
    return base::Value(value);
  }
  // A server's cookies, headers and certificates may hold bytes that are not
  // UTF-8, which base::Value refuses. They become the characters with their
  // codes, as fetch's Headers shows them.
  const auto bytes = base::as_byte_span(value);
  return base::Value(
      base::UTF16ToUTF8(std::u16string(bytes.begin(), bytes.end())));
}

template <typename T>
  requires std::is_same_v<T, bool>
base::Value ValueOf(T value) {
  return base::Value(value);
}

// base::Value holds a whole number that fits an int as one. A 64-bit one past
// that goes as a double, exact to 2^53, which the compositor reads with
// `whole_number`. A 32-bit one past it cannot go at all: serde refuses a
// double for a `u32`.
template <typename T>
  requires(std::is_integral_v<T> && !std::is_same_v<T, bool>)
base::Value ValueOf(T value) {
  if (base::IsValueInRangeForNumericType<int>(value)) {
    return base::Value(static_cast<int>(value));
  }
  CHECK_EQ(sizeof(T), 8u) << "domicile: " << value
                          << " is past what base::Value holds as a whole "
                             "number, and the compositor reads no double here";
  CHECK_LE(std::fabs(static_cast<double>(value)), std::ldexp(1.0, 53))
      << "domicile: " << value << " is past what a double holds exactly";
  return base::Value(static_cast<double>(value));
}

template <typename T>
  requires std::is_floating_point_v<T>
base::Value ValueOf(T value) {
  return base::Value(static_cast<double>(value));
}

template <typename T>
  requires std::is_enum_v<T>
base::Value ValueOf(T value) {
  return base::Value(NameOf(value));
}

template <typename T>
  requires std::is_same_v<T, base::Value>
base::Value ValueOf(const T& value) {
  return value.Clone();
}

template <typename T>
  requires std::is_same_v<T, base::DictValue>
base::Value ValueOf(const T& value) {
  return base::Value(value.Clone());
}

template <typename T>
base::Value ValueOf(const std::optional<T>& value);
template <typename T>
base::Value ValueOf(const std::vector<T>& value);
template <typename T, size_t N>
base::Value ValueOf(const std::array<T, N>& value);
template <typename T>
base::Value ValueOf(const base::flat_map<std::string, T>& value);

base::DictValue FieldsOf(const ReplyLoaded& value);
base::DictValue FieldsOf(const ReplyOpened& value);
base::DictValue FieldsOf(const SiteSettingsDefaults& value);
base::Value ValueOf(const SiteSettingsDefaults& value);
base::DictValue FieldsOf(const SitePermission& value);
base::Value ValueOf(const SitePermission& value);
base::DictValue FieldsOf(const SiteSettings& value);
base::DictValue FieldsOf(const ReplySitePermissions& value);
base::DictValue FieldsOf(const HiddenElement& value);
base::Value ValueOf(const HiddenElement& value);
base::DictValue FieldsOf(const SitePrivacyProtections& value);
base::Value ValueOf(const SitePrivacyProtections& value);
base::DictValue FieldsOf(const SitePrivacy& value);
base::Value ValueOf(const SitePrivacy& value);
base::DictValue FieldsOf(const ReplySitePrivacy& value);
base::DictValue FieldsOf(const ReplySet& value);
base::DictValue FieldsOf(const ReplyLoadedUnpacked& value);
base::DictValue FieldsOf(const ReplyUninstalled& value);
base::DictValue FieldsOf(const ReplyConfigExtensions& value);
base::DictValue FieldsOf(const MediaDevice& value);
base::Value ValueOf(const MediaDevice& value);
base::DictValue FieldsOf(const MediaDevices& value);
base::DictValue FieldsOf(const ReplyMediaDevices& value);
base::DictValue FieldsOf(const BlockedKeys& value);
base::Value ValueOf(const BlockedKeys& value);
base::DictValue FieldsOf(const ExtensionCommand& value);
base::Value ValueOf(const ExtensionCommand& value);
base::Value ValueOf(const SiteAccess& value);
base::DictValue FieldsOf(const ExtensionSettings& value);
base::Value ValueOf(const ExtensionSettings& value);
base::DictValue FieldsOf(const InstalledExtension& value);
base::Value ValueOf(const InstalledExtension& value);
base::DictValue FieldsOf(const ReplyExtensions& value);
base::DictValue FieldsOf(const ProfileExtension& value);
base::Value ValueOf(const ProfileExtension& value);
base::DictValue FieldsOf(const ListedBrowserProfile& value);
base::Value ValueOf(const ListedBrowserProfile& value);
base::DictValue FieldsOf(const ListedBrowserSite& value);
base::Value ValueOf(const ListedBrowserSite& value);
base::DictValue FieldsOf(const BrowserProfileList& value);
base::DictValue FieldsOf(const ReplyBrowserProfiles& value);
base::DictValue FieldsOf(const HistoryItem& value);
base::Value ValueOf(const HistoryItem& value);
base::DictValue FieldsOf(const ReplyHistory& value);
base::DictValue FieldsOf(const ReplyVisits& value);
base::DictValue FieldsOf(const ReplyDeleted& value);
base::DictValue FieldsOf(const ReplyImportedVisits& value);
base::DictValue FieldsOf(const ReplyCleared& value);
base::DictValue FieldsOf(const SiteData& value);
base::Value ValueOf(const SiteData& value);
base::DictValue FieldsOf(const ReplySiteData& value);
base::DictValue FieldsOf(const FlagUnavailable& value);
base::Value ValueOf(const FlagUnavailable& value);
base::DictValue FieldsOf(const EngineFlag& value);
base::Value ValueOf(const EngineFlag& value);
base::DictValue FieldsOf(const EngineFlags& value);
base::DictValue FieldsOf(const ReplyEngineFlags& value);
base::DictValue FieldsOf(const ReplyDisableWhileTyping& value);
base::DictValue FieldsOf(const ReplyDevtools& value);
base::DictValue FieldsOf(const ReplyDebugPipe& value);
base::DictValue FieldsOf(const BrowserWindowLayout& value);
base::Value ValueOf(const BrowserWindowLayout& value);
base::DictValue FieldsOf(const ReplyBrowserWindows& value);
base::DictValue FieldsOf(const PrivateArea& value);
base::Value ValueOf(const PrivateArea& value);
base::DictValue FieldsOf(const ReplyPrivateAreas& value);
base::DictValue FieldsOf(const ReplyRefused& value);

template <typename T>
base::Value ValueOf(const std::optional<T>& value) {
  return value ? ValueOf(*value) : base::Value();
}

template <typename T>
base::Value ValueOf(const std::vector<T>& value) {
  base::ListValue list;
  for (const T& item : value) {
    list.Append(ValueOf(item));
  }
  return base::Value(std::move(list));
}

template <typename T, size_t N>
base::Value ValueOf(const std::array<T, N>& value) {
  base::ListValue list;
  for (const T& item : value) {
    list.Append(ValueOf(item));
  }
  return base::Value(std::move(list));
}

template <typename T>
base::Value ValueOf(const base::flat_map<std::string, T>& value) {
  base::DictValue dict;
  for (const auto& [key, entry] : value) {
    dict.Set(key, ValueOf(entry));
  }
  return base::Value(std::move(dict));
}

base::DictValue FieldsOf(const ReplyLoaded& value) {
  (void)value;
  base::DictValue dict;
  return dict;
}

base::DictValue FieldsOf(const ReplyOpened& value) {
  base::DictValue dict;
  if (value.window) {
    dict.Set("window", ValueOf(*value.window));
  }
  return dict;
}

base::DictValue FieldsOf(const SiteSettingsDefaults& value) {
  base::DictValue dict;
  if (value.automatic_downloads) {
    dict.Set("automatic-downloads", ValueOf(*value.automatic_downloads));
  }
  if (value.camera) {
    dict.Set("camera", ValueOf(*value.camera));
  }
  if (value.clipboard) {
    dict.Set("clipboard", ValueOf(*value.clipboard));
  }
  if (value.idle_detection) {
    dict.Set("idle-detection", ValueOf(*value.idle_detection));
  }
  if (value.local_fonts) {
    dict.Set("local-fonts", ValueOf(*value.local_fonts));
  }
  if (value.location) {
    dict.Set("location", ValueOf(*value.location));
  }
  if (value.microphone) {
    dict.Set("microphone", ValueOf(*value.microphone));
  }
  if (value.midi) {
    dict.Set("midi", ValueOf(*value.midi));
  }
  if (value.notifications) {
    dict.Set("notifications", ValueOf(*value.notifications));
  }
  if (value.window_management) {
    dict.Set("window-management", ValueOf(*value.window_management));
  }
  return dict;
}

base::Value ValueOf(const SiteSettingsDefaults& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const SitePermission& value) {
  base::DictValue dict;
  dict.Set("origin", ValueOf(value.origin));
  dict.Set("permission", ValueOf(value.permission));
  dict.Set("setting", ValueOf(value.setting));
  return dict;
}

base::Value ValueOf(const SitePermission& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const SiteSettings& value) {
  base::DictValue dict;
  dict.Set("defaults", ValueOf(value.defaults));
  dict.Set("sites", ValueOf(value.sites));
  return dict;
}

base::DictValue FieldsOf(const ReplySitePermissions& value) {
  base::DictValue dict =
      FieldsOf(static_cast<const SiteSettings&>(value));
  return dict;
}

base::DictValue FieldsOf(const HiddenElement& value) {
  base::DictValue dict;
  dict.Set("name", ValueOf(value.name));
  dict.Set("selector", ValueOf(value.selector));
  return dict;
}

base::Value ValueOf(const HiddenElement& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const SitePrivacyProtections& value) {
  base::DictValue dict;
  if (value.block_popups) {
    dict.Set("block_popups", ValueOf(*value.block_popups));
  }
  if (value.hide_cookie_banners) {
    dict.Set("hide_cookie_banners", ValueOf(*value.hide_cookie_banners));
  }
  if (value.hide_device_details) {
    dict.Set("hide_device_details", ValueOf(*value.hide_device_details));
  }
  if (value.remove_tracking_from_links) {
    dict.Set("remove_tracking_from_links", ValueOf(*value.remove_tracking_from_links));
  }
  return dict;
}

base::Value ValueOf(const SitePrivacyProtections& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const SitePrivacy& value) {
  base::DictValue dict;
  if (value.block_ads_and_trackers) {
    dict.Set("block_ads_and_trackers", ValueOf(*value.block_ads_and_trackers));
  }
  dict.Set("hidden", ValueOf(value.hidden));
  dict.Set("profile", ValueOf(value.profile));
  dict.Set("protections", ValueOf(value.protections));
  dict.Set("site", ValueOf(value.site));
  return dict;
}

base::Value ValueOf(const SitePrivacy& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const ReplySitePrivacy& value) {
  base::DictValue dict;
  dict.Set("sites", ValueOf(value.sites));
  return dict;
}

base::DictValue FieldsOf(const ReplySet& value) {
  (void)value;
  base::DictValue dict;
  return dict;
}

base::DictValue FieldsOf(const ReplyLoadedUnpacked& value) {
  base::DictValue dict;
  dict.Set("id", ValueOf(value.id));
  return dict;
}

base::DictValue FieldsOf(const ReplyUninstalled& value) {
  (void)value;
  base::DictValue dict;
  return dict;
}

base::DictValue FieldsOf(const ReplyConfigExtensions& value) {
  base::DictValue dict;
  dict.Set("ids", ValueOf(value.ids));
  return dict;
}

base::DictValue FieldsOf(const MediaDevice& value) {
  base::DictValue dict;
  dict.Set("id", ValueOf(value.id));
  dict.Set("name", ValueOf(value.name));
  return dict;
}

base::Value ValueOf(const MediaDevice& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const MediaDevices& value) {
  base::DictValue dict;
  dict.Set("cameras", ValueOf(value.cameras));
  dict.Set("microphones", ValueOf(value.microphones));
  return dict;
}

base::DictValue FieldsOf(const ReplyMediaDevices& value) {
  base::DictValue dict =
      FieldsOf(static_cast<const MediaDevices&>(value));
  return dict;
}

base::DictValue FieldsOf(const BlockedKeys& value) {
  base::DictValue dict;
  dict.Set("holder", ValueOf(value.holder));
  dict.Set("keys", ValueOf(value.keys));
  return dict;
}

base::Value ValueOf(const BlockedKeys& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const ExtensionCommand& value) {
  base::DictValue dict;
  if (value.blocked) {
    dict.Set("blocked", ValueOf(*value.blocked));
  }
  dict.Set("description", ValueOf(value.description));
  dict.Set("keys", ValueOf(value.keys));
  dict.Set("name", ValueOf(value.name));
  return dict;
}

base::Value ValueOf(const ExtensionCommand& value) {
  return base::Value(FieldsOf(value));
}

base::Value ValueOf(const SiteAccess& value) {
  return std::visit([](const auto& held) { return ValueOf(held); }, value);
}

base::DictValue FieldsOf(const ExtensionSettings& value) {
  base::DictValue dict;
  if (value.commands) {
    dict.Set("commands", ValueOf(*value.commands));
  }
  if (value.file_access) {
    dict.Set("file_access", ValueOf(*value.file_access));
  }
  if (value.site_access) {
    dict.Set("site_access", ValueOf(*value.site_access));
  }
  if (value.user_scripts) {
    dict.Set("user_scripts", ValueOf(*value.user_scripts));
  }
  return dict;
}

base::Value ValueOf(const ExtensionSettings& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const InstalledExtension& value) {
  base::DictValue dict;
  dict.Set("commands", ValueOf(value.commands));
  dict.Set("description", ValueOf(value.description));
  dict.Set("enabled", ValueOf(value.enabled));
  if (value.icon_path) {
    dict.Set("icon_path", ValueOf(*value.icon_path));
  }
  dict.Set("id", ValueOf(value.id));
  dict.Set("name", ValueOf(value.name));
  if (value.options_url) {
    dict.Set("options_url", ValueOf(*value.options_url));
  }
  dict.Set("settings", ValueOf(value.settings));
  dict.Set("version", ValueOf(value.version));
  return dict;
}

base::Value ValueOf(const InstalledExtension& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const ReplyExtensions& value) {
  base::DictValue dict;
  dict.Set("extensions", ValueOf(value.extensions));
  return dict;
}

base::DictValue FieldsOf(const ProfileExtension& value) {
  base::DictValue dict;
  dict.Set("enabled", ValueOf(value.enabled));
  dict.Set("id", ValueOf(value.id));
  dict.Set("locked", ValueOf(value.locked));
  return dict;
}

base::Value ValueOf(const ProfileExtension& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const ListedBrowserProfile& value) {
  base::DictValue dict;
  dict.Set("color", ValueOf(value.color));
  dict.Set("extensions", ValueOf(value.extensions));
  dict.Set("id", ValueOf(value.id));
  dict.Set("name", ValueOf(value.name));
  dict.Set("private", ValueOf(value.private_));
  return dict;
}

base::Value ValueOf(const ListedBrowserProfile& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const ListedBrowserSite& value) {
  base::DictValue dict;
  dict.Set("pinned", ValueOf(value.pinned));
  dict.Set("profile", ValueOf(value.profile));
  dict.Set("site", ValueOf(value.site));
  return dict;
}

base::Value ValueOf(const ListedBrowserSite& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const BrowserProfileList& value) {
  base::DictValue dict;
  dict.Set("default_private_profile", ValueOf(value.default_private_profile));
  dict.Set("default_profile", ValueOf(value.default_profile));
  dict.Set("profiles", ValueOf(value.profiles));
  dict.Set("sites", ValueOf(value.sites));
  return dict;
}

base::DictValue FieldsOf(const ReplyBrowserProfiles& value) {
  base::DictValue dict =
      FieldsOf(static_cast<const BrowserProfileList&>(value));
  return dict;
}

base::DictValue FieldsOf(const HistoryItem& value) {
  base::DictValue dict;
  if (value.favicon) {
    dict.Set("favicon", ValueOf(*value.favicon));
  }
  dict.Set("title", ValueOf(value.title));
  dict.Set("url", ValueOf(value.url));
  return dict;
}

base::Value ValueOf(const HistoryItem& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const ReplyHistory& value) {
  base::DictValue dict;
  dict.Set("items", ValueOf(value.items));
  return dict;
}

base::DictValue FieldsOf(const ReplyVisits& value) {
  base::DictValue dict;
  dict.Set("times", ValueOf(value.times));
  return dict;
}

base::DictValue FieldsOf(const ReplyDeleted& value) {
  (void)value;
  base::DictValue dict;
  return dict;
}

base::DictValue FieldsOf(const ReplyImportedVisits& value) {
  base::DictValue dict;
  dict.Set("added", ValueOf(value.added));
  return dict;
}

base::DictValue FieldsOf(const ReplyCleared& value) {
  (void)value;
  base::DictValue dict;
  return dict;
}

base::DictValue FieldsOf(const SiteData& value) {
  base::DictValue dict;
  dict.Set("bytes", ValueOf(value.bytes));
  dict.Set("cookies", ValueOf(value.cookies));
  dict.Set("host", ValueOf(value.host));
  return dict;
}

base::Value ValueOf(const SiteData& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const ReplySiteData& value) {
  base::DictValue dict;
  dict.Set("sites", ValueOf(value.sites));
  return dict;
}

base::DictValue FieldsOf(const FlagUnavailable& value) {
  base::DictValue dict;
  dict.Set("detail", ValueOf(value.detail));
  dict.Set("reason", ValueOf(value.reason));
  return dict;
}

base::Value ValueOf(const FlagUnavailable& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EngineFlag& value) {
  base::DictValue dict;
  dict.Set("chosen", ValueOf(value.chosen));
  dict.Set("description", ValueOf(value.description));
  dict.Set("id", ValueOf(value.id));
  dict.Set("name", ValueOf(value.name));
  if (value.on) {
    dict.Set("on", ValueOf(*value.on));
  }
  dict.Set("options", ValueOf(value.options));
  dict.Set("running", ValueOf(value.running));
  if (value.running_text) {
    dict.Set("running_text", ValueOf(*value.running_text));
  }
  if (value.text) {
    dict.Set("text", ValueOf(*value.text));
  }
  if (value.unavailable) {
    dict.Set("unavailable", ValueOf(*value.unavailable));
  }
  return dict;
}

base::Value ValueOf(const EngineFlag& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EngineFlags& value) {
  base::DictValue dict;
  dict.Set("flags", ValueOf(value.flags));
  dict.Set("left_out", ValueOf(value.left_out));
  return dict;
}

base::DictValue FieldsOf(const ReplyEngineFlags& value) {
  base::DictValue dict =
      FieldsOf(static_cast<const EngineFlags&>(value));
  return dict;
}

base::DictValue FieldsOf(const ReplyDisableWhileTyping& value) {
  base::DictValue dict;
  dict.Set("enabled", ValueOf(value.enabled));
  return dict;
}

base::DictValue FieldsOf(const ReplyDevtools& value) {
  base::DictValue dict;
  dict.Set("result", ValueOf(value.result));
  return dict;
}

base::DictValue FieldsOf(const ReplyDebugPipe& value) {
  (void)value;
  base::DictValue dict;
  return dict;
}

base::DictValue FieldsOf(const BrowserWindowLayout& value) {
  base::DictValue dict;
  dict.Set("focused", ValueOf(value.focused));
  if (value.height) {
    dict.Set("height", ValueOf(*value.height));
  }
  dict.Set("id", ValueOf(value.id));
  if (value.pid) {
    dict.Set("pid", ValueOf(*value.pid));
  }
  if (value.width) {
    dict.Set("width", ValueOf(*value.width));
  }
  return dict;
}

base::Value ValueOf(const BrowserWindowLayout& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const ReplyBrowserWindows& value) {
  base::DictValue dict;
  dict.Set("windows", ValueOf(value.windows));
  return dict;
}

base::DictValue FieldsOf(const PrivateArea& value) {
  base::DictValue dict;
  dict.Set("height", ValueOf(value.height));
  dict.Set("width", ValueOf(value.width));
  dict.Set("x", ValueOf(value.x));
  dict.Set("y", ValueOf(value.y));
  return dict;
}

base::Value ValueOf(const PrivateArea& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const ReplyPrivateAreas& value) {
  base::DictValue dict;
  dict.Set("areas", ValueOf(value.areas));
  return dict;
}

base::DictValue FieldsOf(const ReplyRefused& value) {
  base::DictValue dict;
  dict.Set("why", ValueOf(value.why));
  return dict;
}

}  // namespace

base::DictValue WriteLine(const ReplyLoaded& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "loaded");
  return dict;
}

base::DictValue WriteLine(const ReplyOpened& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "opened");
  return dict;
}

base::DictValue WriteLine(const ReplySitePermissions& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "site_permissions");
  return dict;
}

base::DictValue WriteLine(const ReplySitePrivacy& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "site_privacy");
  return dict;
}

base::DictValue WriteLine(const ReplySet& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "set");
  return dict;
}

base::DictValue WriteLine(const ReplyLoadedUnpacked& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "loaded_unpacked");
  return dict;
}

base::DictValue WriteLine(const ReplyUninstalled& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "uninstalled");
  return dict;
}

base::DictValue WriteLine(const ReplyConfigExtensions& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "config_extensions");
  return dict;
}

base::DictValue WriteLine(const ReplyMediaDevices& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "media_devices");
  return dict;
}

base::DictValue WriteLine(const ReplyExtensions& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "extensions");
  return dict;
}

base::DictValue WriteLine(const ReplyBrowserProfiles& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "browser_profiles");
  return dict;
}

base::DictValue WriteLine(const ReplyHistory& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "history");
  return dict;
}

base::DictValue WriteLine(const ReplyVisits& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "visits");
  return dict;
}

base::DictValue WriteLine(const ReplyDeleted& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "deleted");
  return dict;
}

base::DictValue WriteLine(const ReplyImportedVisits& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "imported_visits");
  return dict;
}

base::DictValue WriteLine(const ReplyCleared& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "cleared");
  return dict;
}

base::DictValue WriteLine(const ReplySiteData& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "site_data");
  return dict;
}

base::DictValue WriteLine(const ReplyEngineFlags& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "engine_flags");
  return dict;
}

base::DictValue WriteLine(const ReplyDisableWhileTyping& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "disable_while_typing");
  return dict;
}

base::DictValue WriteLine(const ReplyDevtools& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "devtools");
  return dict;
}

base::DictValue WriteLine(const ReplyDebugPipe& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "debug_pipe");
  return dict;
}

base::DictValue WriteLine(const ReplyBrowserWindows& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "browser_windows");
  return dict;
}

base::DictValue WriteLine(const ReplyPrivateAreas& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "private_areas");
  return dict;
}

base::DictValue WriteLine(const ReplyRefused& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "refused");
  return dict;
}

std::string_view NameOf(FlagReason value) {
  switch (value) {
    case FlagReason::kPlatform:
      return "platform";
    case FlagReason::kMissingPart:
      return "missing_part";
    case FlagReason::kProtection:
      return "protection";
    case FlagReason::kUnchecked:
      return "unchecked";
    case FlagReason::kCommandLine:
      return "command_line";
  }
  NOTREACHED();
}

}  // namespace domicile::command_wire
