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

#include "components/domicile/common/command_lines.h"

#include <cmath>
#include <limits>
#include <type_traits>
#include <utility>

#include "base/memory/raw_ref.h"
#include "base/notreached.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"

namespace domicile::command_wire {

namespace {

// Where in the line a reader is, so a failure says which value it was.
class Path {
 public:
  // Records why the value here is not what the schema says. Returns false,
  // for the reader to return.
  bool Fail(std::string_view why) {
    error_ = keys_.empty() ? std::string(why)
                           : base::StrCat({"`", Where(), "` ", why});
    return false;
  }

  const std::string& error() const { return error_; }

  // One step down, for as long as it lives.
  class Into {
   public:
    Into(Path& path, std::string step) : path_(path) {
      path_->keys_.push_back(std::move(step));
    }
    ~Into() { path_->keys_.pop_back(); }
    Into(const Into&) = delete;
    Into& operator=(const Into&) = delete;

   private:
    const raw_ref<Path> path_;
  };

 private:
  std::string Where() const {
    std::string where;
    for (const std::string& key : keys_) {
      if (!where.empty() && key.front() != '[') {
        where += '.';
      }
      where += key;
    }
    return where;
  }

  std::vector<std::string> keys_;
  std::string error_;
};

template <typename T>
bool Read(const base::Value& value, std::optional<T>& out, Path& at);
template <typename T>
bool Read(const base::Value& value, std::vector<T>& out, Path& at);
template <typename T, size_t N>
bool Read(const base::Value& value, std::array<T, N>& out, Path& at);
template <typename T>
bool Read(const base::Value& value,
          base::flat_map<std::string, T>& out,
          Path& at);
template <typename T>
  requires(std::is_integral_v<T> && !std::is_same_v<T, bool>)
bool Read(const base::Value& value, T& out, Path& at);
template <typename T>
  requires std::is_floating_point_v<T>
bool Read(const base::Value& value, T& out, Path& at);
template <typename T>
  requires std::is_same_v<T, base::Value>
bool Read(const base::Value& value, T& out, Path& at);
template <typename T>
  requires std::is_same_v<T, base::DictValue>
bool Read(const base::Value& value, T& out, Path& at);

bool Read(const base::Value& value, std::string& out, Path& at) {
  if (const std::string* text = value.GetIfString()) {
    out = *text;
    return true;
  }
  return at.Fail("is not a string");
}

bool Read(const base::Value& value, bool& out, Path& at) {
  if (const std::optional<bool> flag = value.GetIfBool()) {
    out = *flag;
    return true;
  }
  return at.Fail("is not true or false");
}

bool ReadFields(const base::DictValue& dict, CommandLoadShell& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandRunApp& out, Path& at);
bool Named(std::string_view name, AppReuse& out);
bool Read(const base::Value& value, AppReuse& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandOpenUrl& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandSitePermissions& out, Path& at);
bool Named(std::string_view name, Permission& out);
bool Read(const base::Value& value, Permission& out, Path& at);
bool Named(std::string_view name, Setting& out);
bool Read(const base::Value& value, Setting& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandSetSitePermission& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandSitePrivacy& out, Path& at);
bool Named(std::string_view name, AdBlocking& out);
bool Read(const base::Value& value, AdBlocking& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandSetSitePrivacyProtections& out, Path& at);
bool Read(const base::Value& value, CommandSetSitePrivacyProtections& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandSetSitePrivacy& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandLoadUnpacked& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandUninstallExtension& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandConfigExtensions& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandMediaDevices& out, Path& at);
bool Named(std::string_view name, MediaKind& out);
bool Read(const base::Value& value, MediaKind& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandSetMediaDevice& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandExtensions& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandSetExtensionEnabled& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandBrowserProfiles& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandPinBrowserSite& out, Path& at);
bool Named(std::string_view name, SiteAccessMode& out);
bool Read(const base::Value& value, SiteAccessMode& out, Path& at);
bool Read(const base::Value& value, SiteAccess& out, Path& at);
bool ReadFields(const base::DictValue& dict, ExtensionSettings& out, Path& at);
bool Read(const base::Value& value, ExtensionSettings& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandConfigureExtension& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandHistory& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandVisits& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandDeleteHistory& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandClearBrowsingData& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandSiteData& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandClearSiteData& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandSetLogLevels& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandDisableWhileTyping& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandDevtools& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandOpenDevtools& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandBrowserWindows& out, Path& at);
bool ReadFields(const base::DictValue& dict, CommandPrivateAreas& out, Path& at);
bool ReadFields(const base::DictValue& dict, Command& out, Path& at);

template <typename T>
  requires(std::is_integral_v<T> && !std::is_same_v<T, bool>)
bool Read(const base::Value& value, T& out, Path& at) {
  // base::Value holds a whole number that fits an int as one, and any other
  // as a double: a u32 over INT32_MAX arrives as a double.
  const std::optional<double> number = value.GetIfDouble();
  if (!number) {
    return at.Fail("is not a number");
  }
  // Every T's range is [min, 2^digits), and both ends are exact doubles.
  const double above = std::ldexp(1.0, std::numeric_limits<T>::digits);
  const double below = std::is_signed_v<T> ? -above : 0.0;
  if (*number != std::trunc(*number) || *number < below || *number >= above) {
    return at.Fail("is not a whole number in its type's range");
  }
  out = static_cast<T>(*number);
  return true;
}

template <typename T>
  requires std::is_floating_point_v<T>
bool Read(const base::Value& value, T& out, Path& at) {
  if (const std::optional<double> number = value.GetIfDouble()) {
    out = static_cast<T>(*number);
    return true;
  }
  return at.Fail("is not a number");
}

// Any value, handed on as it is.
template <typename T>
  requires std::is_same_v<T, base::Value>
bool Read(const base::Value& value, T& out, Path& at) {
  (void)at;
  out = value.Clone();
  return true;
}

// Any object, handed on as it is.
template <typename T>
  requires std::is_same_v<T, base::DictValue>
bool Read(const base::Value& value, T& out, Path& at) {
  if (const base::DictValue* dict = value.GetIfDict()) {
    out = dict->Clone();
    return true;
  }
  return at.Fail("is not an object");
}

template <typename T>
bool Read(const base::Value& value, std::optional<T>& out, Path& at) {
  if (value.is_none()) {
    out.reset();
    return true;
  }
  return Read(value, out.emplace(), at);
}

template <typename T>
bool Read(const base::Value& value, std::vector<T>& out, Path& at) {
  const base::ListValue* list = value.GetIfList();
  if (!list) {
    return at.Fail("is not a list");
  }
  out.clear();
  out.reserve(list->size());
  for (size_t index = 0; index < list->size(); ++index) {
    Path::Into into(at, base::StrCat({"[", base::NumberToString(index), "]"}));
    if (!Read((*list)[index], out.emplace_back(), at)) {
      return false;
    }
  }
  return true;
}

template <typename T, size_t N>
bool Read(const base::Value& value, std::array<T, N>& out, Path& at) {
  const base::ListValue* list = value.GetIfList();
  if (!list || list->size() != N) {
    return at.Fail(
        base::StrCat({"is not a list of ", base::NumberToString(N)}));
  }
  for (size_t index = 0; index < N; ++index) {
    Path::Into into(at, base::StrCat({"[", base::NumberToString(index), "]"}));
    if (!Read((*list)[index], out[index], at)) {
      return false;
    }
  }
  return true;
}

template <typename T>
bool Read(const base::Value& value,
          base::flat_map<std::string, T>& out,
          Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  out.clear();
  for (const auto [key, entry] : *dict) {
    Path::Into into(at, base::StrCat({"[", key, "]"}));
    if (!Read(entry, out[key], at)) {
      return false;
    }
  }
  return true;
}

// A key the line must have.
template <typename T>
bool Required(const base::DictValue& dict,
              std::string_view key,
              T& out,
              Path& at) {
  const base::Value* value = dict.Find(key);
  if (!value) {
    return at.Fail(base::StrCat({"has no `", key, "`"}));
  }
  Path::Into into(at, std::string(key));
  return Read(*value, out, at);
}

// A key that may be absent or null, as an `Option` is.
template <typename T>
bool Optional(const base::DictValue& dict,
              std::string_view key,
              std::optional<T>& out,
              Path& at) {
  const base::Value* value = dict.Find(key);
  if (!value) {
    out.reset();
    return true;
  }
  Path::Into into(at, std::string(key));
  return Read(*value, out, at);
}

// An enum that may be absent or name a value this engine does not know,
// which keeps the member's default: a newer compositor may write one.
template <typename T>
bool DefaultedName(const base::DictValue& dict,
                   std::string_view key,
                   T& out,
                   Path& at) {
  const base::Value* value = dict.Find(key);
  if (!value) {
    return true;
  }
  Path::Into into(at, std::string(key));
  const std::string* name = value->GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  Named(*name, out);
  return true;
}

// A key whose `null` unsets it, apart from its absence, which leaves it.
template <typename T>
bool Unsettable(const base::DictValue& dict,
                std::string_view key,
                std::optional<std::optional<T>>& out,
                Path& at) {
  const base::Value* value = dict.Find(key);
  if (!value) {
    out.reset();
    return true;
  }
  if (value->is_none()) {
    out.emplace();
    return true;
  }
  Path::Into into(at, std::string(key));
  return Read(*value, out.emplace().emplace(), at);
}

// A key that may be absent, which keeps the member's default.
template <typename T>
bool Defaulted(const base::DictValue& dict,
               std::string_view key,
               T& out,
               Path& at) {
  const base::Value* value = dict.Find(key);
  if (!value) {
    return true;
  }
  Path::Into into(at, std::string(key));
  return Read(*value, out, at);
}

bool ReadFields(const base::DictValue& dict, CommandLoadShell& out, Path& at) {
  return Optional(dict, "dev_server", out.dev_server, at) &&
         Required(dict, "module", out.module, at) &&
         Required(dict, "root", out.root, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandRunApp& out, Path& at) {
  return Optional(dict, "fragment", out.fragment, at) &&
         Required(dict, "module", out.module, at) &&
         Required(dict, "root", out.root, at) &&
         Required(dict, "version", out.version, at);
}

bool Named(std::string_view name, AppReuse& out) {
  if (name == "new") {
    out = AppReuse::kNew;
    return true;
  }
  if (name == "focus") {
    out = AppReuse::kFocus;
    return true;
  }
  if (name == "navigate") {
    out = AppReuse::kNavigate;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, AppReuse& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no AppReuse"}));
}

bool ReadFields(const base::DictValue& dict, CommandOpenUrl& out, Path& at) {
  return Optional(dict, "agent", out.agent, at) &&
         Optional(dict, "app", out.app, at) &&
         Optional(dict, "app_id", out.app_id, at) &&
         Optional(dict, "profile", out.profile, at) &&
         Optional(dict, "reuse", out.reuse, at) &&
         Required(dict, "url", out.url, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandSitePermissions& out, Path& at) {
  return Required(dict, "version", out.version, at);
}

bool Named(std::string_view name, Permission& out) {
  if (name == "camera") {
    out = Permission::kCamera;
    return true;
  }
  if (name == "microphone") {
    out = Permission::kMicrophone;
    return true;
  }
  if (name == "location") {
    out = Permission::kLocation;
    return true;
  }
  if (name == "notifications") {
    out = Permission::kNotifications;
    return true;
  }
  if (name == "clipboard") {
    out = Permission::kClipboard;
    return true;
  }
  if (name == "midi") {
    out = Permission::kMidi;
    return true;
  }
  if (name == "window-management") {
    out = Permission::kWindowManagement;
    return true;
  }
  if (name == "local-fonts") {
    out = Permission::kLocalFonts;
    return true;
  }
  if (name == "idle-detection") {
    out = Permission::kIdleDetection;
    return true;
  }
  if (name == "automatic-downloads") {
    out = Permission::kAutomaticDownloads;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, Permission& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no Permission"}));
}

bool Named(std::string_view name, Setting& out) {
  if (name == "ask") {
    out = Setting::kAsk;
    return true;
  }
  if (name == "allow") {
    out = Setting::kAllow;
    return true;
  }
  if (name == "block") {
    out = Setting::kBlock;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, Setting& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no Setting"}));
}

bool ReadFields(const base::DictValue& dict, CommandSetSitePermission& out, Path& at) {
  return Required(dict, "origin", out.origin, at) &&
         Required(dict, "permission", out.permission, at) &&
         Required(dict, "setting", out.setting, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandSitePrivacy& out, Path& at) {
  return Required(dict, "version", out.version, at);
}

bool Named(std::string_view name, AdBlocking& out) {
  if (name == "standard") {
    out = AdBlocking::kStandard;
    return true;
  }
  if (name == "strict") {
    out = AdBlocking::kStrict;
    return true;
  }
  if (name == "off") {
    out = AdBlocking::kOff;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, AdBlocking& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no AdBlocking"}));
}

bool Read(const base::Value& value, CommandSetSitePrivacyProtections& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, CommandSetSitePrivacyProtections& out, Path& at) {
  return Unsettable(dict, "block_popups", out.block_popups, at) &&
         Unsettable(dict, "hide_cookie_banners", out.hide_cookie_banners, at) &&
         Unsettable(dict, "hide_device_details", out.hide_device_details, at) &&
         Unsettable(dict, "remove_tracking_from_links", out.remove_tracking_from_links, at);
}

bool ReadFields(const base::DictValue& dict, CommandSetSitePrivacy& out, Path& at) {
  return Unsettable(dict, "block_ads_and_trackers", out.block_ads_and_trackers, at) &&
         Required(dict, "profile", out.profile, at) &&
         Optional(dict, "protections", out.protections, at) &&
         Required(dict, "site", out.site, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandLoadUnpacked& out, Path& at) {
  return Required(dict, "directory", out.directory, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandUninstallExtension& out, Path& at) {
  return Required(dict, "id", out.id, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandConfigExtensions& out, Path& at) {
  return Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandMediaDevices& out, Path& at) {
  return Required(dict, "version", out.version, at);
}

bool Named(std::string_view name, MediaKind& out) {
  if (name == "camera") {
    out = MediaKind::kCamera;
    return true;
  }
  if (name == "microphone") {
    out = MediaKind::kMicrophone;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, MediaKind& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no MediaKind"}));
}

bool ReadFields(const base::DictValue& dict, CommandSetMediaDevice& out, Path& at) {
  return Required(dict, "id", out.id, at) &&
         Required(dict, "kind", out.kind, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandExtensions& out, Path& at) {
  return Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandSetExtensionEnabled& out, Path& at) {
  return Required(dict, "enabled", out.enabled, at) &&
         Required(dict, "id", out.id, at) &&
         Optional(dict, "profile", out.profile, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandBrowserProfiles& out, Path& at) {
  return Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandPinBrowserSite& out, Path& at) {
  return Required(dict, "profile", out.profile, at) &&
         Required(dict, "site", out.site, at) &&
         Required(dict, "version", out.version, at);
}

bool Named(std::string_view name, SiteAccessMode& out) {
  if (name == "on_click") {
    out = SiteAccessMode::kOnClick;
    return true;
  }
  if (name == "all_sites") {
    out = SiteAccessMode::kAllSites;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, SiteAccessMode& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no SiteAccessMode"}));
}

bool Read(const base::Value& value, SiteAccess& out, Path& at) {
  if (value.is_string()) {
    return Read(value, out.emplace<0>(), at);
  }
  if (value.is_list()) {
    return Read(value, out.emplace<1>(), at);
  }
  return at.Fail("is none of the values a SiteAccess may be");
}

bool Read(const base::Value& value, ExtensionSettings& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, ExtensionSettings& out, Path& at) {
  return Optional(dict, "file_access", out.file_access, at) &&
         Optional(dict, "site_access", out.site_access, at) &&
         Optional(dict, "user_scripts", out.user_scripts, at);
}

bool ReadFields(const base::DictValue& dict, CommandConfigureExtension& out, Path& at) {
  return Required(dict, "id", out.id, at) &&
         Required(dict, "settings", out.settings, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandHistory& out, Path& at) {
  return Required(dict, "end_time", out.end_time, at) &&
         Required(dict, "max_results", out.max_results, at) &&
         Required(dict, "text", out.text, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandVisits& out, Path& at) {
  return Required(dict, "url", out.url, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandDeleteHistory& out, Path& at) {
  return Required(dict, "version", out.version, at) &&
         Required(dict, "visits", out.visits, at);
}

bool ReadFields(const base::DictValue& dict, CommandClearBrowsingData& out, Path& at) {
  return Optional(dict, "origins", out.origins, at) &&
         Required(dict, "since", out.since, at) &&
         Required(dict, "types", out.types, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandSiteData& out, Path& at) {
  return Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandClearSiteData& out, Path& at) {
  return Required(dict, "host", out.host, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandSetLogLevels& out, Path& at) {
  return Required(dict, "min_level", out.min_level, at) &&
         Required(dict, "version", out.version, at) &&
         Required(dict, "vmodule", out.vmodule, at);
}

bool ReadFields(const base::DictValue& dict, CommandDisableWhileTyping& out, Path& at) {
  return Optional(dict, "enabled", out.enabled, at) &&
         Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandDevtools& out, Path& at) {
  return Optional(dict, "agent", out.agent, at) &&
         Required(dict, "method", out.method, at) &&
         Optional(dict, "params", out.params, at) &&
         Required(dict, "version", out.version, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, CommandOpenDevtools& out, Path& at) {
  return Required(dict, "version", out.version, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, CommandBrowserWindows& out, Path& at) {
  return Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, CommandPrivateAreas& out, Path& at) {
  return Required(dict, "version", out.version, at);
}

bool ReadFields(const base::DictValue& dict, Command& out, Path& at) {
  const std::string* tag = dict.FindString("type");
  if (!tag) {
    return at.Fail("has no string `type`");
  }
  if (*tag == "load_shell") {
    return ReadFields(dict, out.emplace<CommandLoadShell>(), at);
  }
  if (*tag == "run_app") {
    return ReadFields(dict, out.emplace<CommandRunApp>(), at);
  }
  if (*tag == "open_url") {
    return ReadFields(dict, out.emplace<CommandOpenUrl>(), at);
  }
  if (*tag == "site_permissions") {
    return ReadFields(dict, out.emplace<CommandSitePermissions>(), at);
  }
  if (*tag == "set_site_permission") {
    return ReadFields(dict, out.emplace<CommandSetSitePermission>(), at);
  }
  if (*tag == "site_privacy") {
    return ReadFields(dict, out.emplace<CommandSitePrivacy>(), at);
  }
  if (*tag == "set_site_privacy") {
    return ReadFields(dict, out.emplace<CommandSetSitePrivacy>(), at);
  }
  if (*tag == "load_unpacked") {
    return ReadFields(dict, out.emplace<CommandLoadUnpacked>(), at);
  }
  if (*tag == "uninstall_extension") {
    return ReadFields(dict, out.emplace<CommandUninstallExtension>(), at);
  }
  if (*tag == "config_extensions") {
    return ReadFields(dict, out.emplace<CommandConfigExtensions>(), at);
  }
  if (*tag == "media_devices") {
    return ReadFields(dict, out.emplace<CommandMediaDevices>(), at);
  }
  if (*tag == "set_media_device") {
    return ReadFields(dict, out.emplace<CommandSetMediaDevice>(), at);
  }
  if (*tag == "extensions") {
    return ReadFields(dict, out.emplace<CommandExtensions>(), at);
  }
  if (*tag == "set_extension_enabled") {
    return ReadFields(dict, out.emplace<CommandSetExtensionEnabled>(), at);
  }
  if (*tag == "browser_profiles") {
    return ReadFields(dict, out.emplace<CommandBrowserProfiles>(), at);
  }
  if (*tag == "pin_browser_site") {
    return ReadFields(dict, out.emplace<CommandPinBrowserSite>(), at);
  }
  if (*tag == "configure_extension") {
    return ReadFields(dict, out.emplace<CommandConfigureExtension>(), at);
  }
  if (*tag == "history") {
    return ReadFields(dict, out.emplace<CommandHistory>(), at);
  }
  if (*tag == "visits") {
    return ReadFields(dict, out.emplace<CommandVisits>(), at);
  }
  if (*tag == "delete_history") {
    return ReadFields(dict, out.emplace<CommandDeleteHistory>(), at);
  }
  if (*tag == "clear_browsing_data") {
    return ReadFields(dict, out.emplace<CommandClearBrowsingData>(), at);
  }
  if (*tag == "site_data") {
    return ReadFields(dict, out.emplace<CommandSiteData>(), at);
  }
  if (*tag == "clear_site_data") {
    return ReadFields(dict, out.emplace<CommandClearSiteData>(), at);
  }
  if (*tag == "set_log_levels") {
    return ReadFields(dict, out.emplace<CommandSetLogLevels>(), at);
  }
  if (*tag == "disable_while_typing") {
    return ReadFields(dict, out.emplace<CommandDisableWhileTyping>(), at);
  }
  if (*tag == "devtools") {
    return ReadFields(dict, out.emplace<CommandDevtools>(), at);
  }
  if (*tag == "open_devtools") {
    return ReadFields(dict, out.emplace<CommandOpenDevtools>(), at);
  }
  if (*tag == "browser_windows") {
    return ReadFields(dict, out.emplace<CommandBrowserWindows>(), at);
  }
  if (*tag == "private_areas") {
    return ReadFields(dict, out.emplace<CommandPrivateAreas>(), at);
  }
  return at.Fail(base::StrCat(
      {"has a `type` of `", *tag, "`, which this engine does not read"}));
}

}  // namespace

base::expected<Command, std::string> ReadCommand(
    const base::DictValue& line) {
  Command read;
  Path at;
  if (!ReadFields(line, read, at)) {
    return base::unexpected(at.error());
  }
  return read;
}

std::string_view NameOf(AppReuse value) {
  switch (value) {
    case AppReuse::kNew:
      return "new";
    case AppReuse::kFocus:
      return "focus";
    case AppReuse::kNavigate:
      return "navigate";
  }
  NOTREACHED();
}

std::string_view NameOf(Permission value) {
  switch (value) {
    case Permission::kCamera:
      return "camera";
    case Permission::kMicrophone:
      return "microphone";
    case Permission::kLocation:
      return "location";
    case Permission::kNotifications:
      return "notifications";
    case Permission::kClipboard:
      return "clipboard";
    case Permission::kMidi:
      return "midi";
    case Permission::kWindowManagement:
      return "window-management";
    case Permission::kLocalFonts:
      return "local-fonts";
    case Permission::kIdleDetection:
      return "idle-detection";
    case Permission::kAutomaticDownloads:
      return "automatic-downloads";
  }
  NOTREACHED();
}

std::string_view NameOf(Setting value) {
  switch (value) {
    case Setting::kAsk:
      return "ask";
    case Setting::kAllow:
      return "allow";
    case Setting::kBlock:
      return "block";
  }
  NOTREACHED();
}

std::string_view NameOf(AdBlocking value) {
  switch (value) {
    case AdBlocking::kStandard:
      return "standard";
    case AdBlocking::kStrict:
      return "strict";
    case AdBlocking::kOff:
      return "off";
  }
  NOTREACHED();
}

std::string_view NameOf(MediaKind value) {
  switch (value) {
    case MediaKind::kCamera:
      return "camera";
    case MediaKind::kMicrophone:
      return "microphone";
  }
  NOTREACHED();
}

std::string_view NameOf(SiteAccessMode value) {
  switch (value) {
    case SiteAccessMode::kOnClick:
      return "on_click";
    case SiteAccessMode::kAllSites:
      return "all_sites";
  }
  NOTREACHED();
}

bool ReadsCommand(std::string_view type) {
  return type == "load_shell" ||
         type == "run_app" ||
         type == "open_url" ||
         type == "site_permissions" ||
         type == "set_site_permission" ||
         type == "site_privacy" ||
         type == "set_site_privacy" ||
         type == "load_unpacked" ||
         type == "uninstall_extension" ||
         type == "config_extensions" ||
         type == "media_devices" ||
         type == "set_media_device" ||
         type == "extensions" ||
         type == "set_extension_enabled" ||
         type == "browser_profiles" ||
         type == "pin_browser_site" ||
         type == "configure_extension" ||
         type == "history" ||
         type == "visits" ||
         type == "delete_history" ||
         type == "clear_browsing_data" ||
         type == "site_data" ||
         type == "clear_site_data" ||
         type == "set_log_levels" ||
         type == "disable_while_typing" ||
         type == "devtools" ||
         type == "open_devtools" ||
         type == "browser_windows" ||
         type == "private_areas";
}

}  // namespace domicile::command_wire
