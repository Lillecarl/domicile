// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT
//
// Generated from `platform/core/protocol/wire/protocol.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/core/protocol`, write its schema afresh (see `tests/schema.rs`
// there) and run `bun run generate` in `platform/sdk/core`.
//
// The compositor's lines the control channel reads, as structs, and their
// reader. A key it does not know is ignored, as is an enum's name in a field
// with a default, so a newer compositor can add either.

#include "components/domicile/common/host_lines.h"

#include <cmath>
#include <limits>
#include <type_traits>
#include <utility>

#include "base/memory/raw_ref.h"
#include "base/notreached.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"

namespace domicile::wire {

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

bool ReadFields(const base::DictValue& dict, HostLineKeymap& out, Path& at);
bool Named(std::string_view name, SiteAccessMode& out);
bool Read(const base::Value& value, SiteAccessMode& out, Path& at);
bool Read(const base::Value& value, SiteAccess& out, Path& at);
bool ReadFields(const base::DictValue& dict, ExtensionSettings& out, Path& at);
bool Read(const base::Value& value, ExtensionSettings& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineExtensions& out, Path& at);
bool Named(std::string_view name, AdBlocking& out);
bool Read(const base::Value& value, AdBlocking& out, Path& at);
bool ReadFields(const base::DictValue& dict, BrowserProtections& out, Path& at);
bool Read(const base::Value& value, BrowserProtections& out, Path& at);
bool ReadFields(const base::DictValue& dict, BrowserProfile& out, Path& at);
bool Read(const base::Value& value, BrowserProfile& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineBrowserProfiles& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineForceDark& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineSpellcheck& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineInputMethod& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineScreenReaderGrabs& out, Path& at);
bool ReadFields(const base::DictValue& dict, AgentPageInputPointer& out, Path& at);
bool ReadFields(const base::DictValue& dict, AgentPageInputButton& out, Path& at);
bool ReadFields(const base::DictValue& dict, AgentPageInputScroll& out, Path& at);
bool ReadFields(const base::DictValue& dict, AgentPageInputKey& out, Path& at);
bool ReadFields(const base::DictValue& dict, AgentPageInputFocus& out, Path& at);
bool ReadFields(const base::DictValue& dict, AgentPageInputLeave& out, Path& at);
bool ReadFields(const base::DictValue& dict, AgentPageInputBlur& out, Path& at);
bool ReadFields(const base::DictValue& dict, AgentPageInputLetGo& out, Path& at);
bool ReadFields(const base::DictValue& dict, AgentPageInputGone& out, Path& at);
bool ReadFields(const base::DictValue& dict, AgentPageInput& out, Path& at);
bool Read(const base::Value& value, AgentPageInput& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAgentInput& out, Path& at);
bool ReadFields(const base::DictValue& dict, Preedit& out, Path& at);
bool Read(const base::Value& value, Preedit& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineComposition& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineKeyPassed& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineWelcome& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppTitled& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppDesktopId& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppInhibitsShortcuts& out, Path& at);
bool ReadFields(const base::DictValue& dict, Sandbox& out, Path& at);
bool Read(const base::Value& value, Sandbox& out, Path& at);
bool ReadFields(const base::DictValue& dict, Owner& out, Path& at);
bool Read(const base::Value& value, Owner& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppAppeared& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineBrowserToplevelIds& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppMinSize& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppMaxSize& out, Path& at);
bool ReadFields(const base::DictValue& dict, AppFrame& out, Path& at);
bool Read(const base::Value& value, AppFrame& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLinePopupPlaced& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppResized& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppTransientFor& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppAnchored& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppLaunchedFrom& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppUrgent& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppClosed& out, Path& at);
bool Named(std::string_view name, CursorShape& out);
bool Read(const base::Value& value, CursorShape& out, Path& at);
bool ReadFields(const base::DictValue& dict, AppCursorImage& out, Path& at);
bool Read(const base::Value& value, AppCursorImage& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppCursor& out, Path& at);
bool Named(std::string_view name, PointerConstraint& out);
bool Read(const base::Value& value, PointerConstraint& out, Path& at);
bool ReadFields(const base::DictValue& dict, SurfaceRect& out, Path& at);
bool Read(const base::Value& value, SurfaceRect& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppPointerConstraint& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppPresented& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppSuspended& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineModifiers& out, Path& at);
bool Named(std::string_view name, AdaptiveSync& out);
bool Named(std::string_view name, DisplayHdr& out);
bool Named(std::string_view name, DisplayTransform& out);
bool ReadFields(const base::DictValue& dict, DisplayInfo& out, Path& at);
bool Read(const base::Value& value, DisplayInfo& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineDisplays& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineFoundFiles& out, Path& at);
bool Named(std::string_view name, Theme& out);
bool Read(const base::Value& value, Theme& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineTheme& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineWindowsTheme& out, Path& at);
bool ReadFields(const base::DictValue& dict, CursorTheme& out, Path& at);
bool Read(const base::Value& value, CursorTheme& out, Path& at);
bool ReadFields(const base::DictValue& dict, CursorHiding& out, Path& at);
bool Read(const base::Value& value, CursorHiding& out, Path& at);
bool ReadFields(const base::DictValue& dict, Appearance& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineAppearance& out, Path& at);
bool ReadFields(const base::DictValue& dict, ClipboardEntry& out, Path& at);
bool Read(const base::Value& value, ClipboardEntry& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineClipboard& out, Path& at);
bool ReadFields(const base::DictValue& dict, WindowAsk& out, Path& at);
bool Read(const base::Value& value, WindowAsk& out, Path& at);
bool ReadFields(const base::DictValue& dict, AgentSeat& out, Path& at);
bool Read(const base::Value& value, AgentSeat& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineSeats& out, Path& at);
bool ReadFields(const base::DictValue& dict, TrayItem& out, Path& at);
bool Read(const base::Value& value, TrayItem& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineTray& out, Path& at);
bool ReadFields(const base::DictValue& dict, NotificationAction& out, Path& at);
bool Read(const base::Value& value, NotificationAction& out, Path& at);
bool Named(std::string_view name, Urgency& out);
bool Read(const base::Value& value, Urgency& out, Path& at);
bool ReadFields(const base::DictValue& dict, Notification& out, Path& at);
bool Read(const base::Value& value, Notification& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineNotifications& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineIdle& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineLocked& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineFocusChanged& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLineFocusRequested& out, Path& at);
bool ReadFields(const base::DictValue& dict, HostLine& out, Path& at);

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

bool ReadFields(const base::DictValue& dict, HostLineKeymap& out, Path& at) {
  return Required(dict, "keymap", out.keymap, at);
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
  return Optional(dict, "commands", out.commands, at) &&
         Optional(dict, "file_access", out.file_access, at) &&
         Optional(dict, "site_access", out.site_access, at) &&
         Optional(dict, "user_scripts", out.user_scripts, at);
}

bool ReadFields(const base::DictValue& dict, HostLineExtensions& out, Path& at) {
  return Required(dict, "settings", out.settings, at) &&
         Required(dict, "unpacked", out.unpacked, at) &&
         Required(dict, "web_store", out.web_store, at);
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

bool Read(const base::Value& value, BrowserProtections& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, BrowserProtections& out, Path& at) {
  return Required(dict, "block_ads_and_trackers", out.block_ads_and_trackers, at) &&
         Required(dict, "block_popups", out.block_popups, at) &&
         Required(dict, "block_third_party_cookies", out.block_third_party_cookies, at) &&
         Required(dict, "global_privacy_control", out.global_privacy_control, at) &&
         Required(dict, "hide_cookie_banners", out.hide_cookie_banners, at) &&
         Required(dict, "hide_device_details", out.hide_device_details, at) &&
         Required(dict, "hide_local_ip_address", out.hide_local_ip_address, at) &&
         Required(dict, "remove_tracking_from_links", out.remove_tracking_from_links, at);
}

bool Read(const base::Value& value, BrowserProfile& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, BrowserProfile& out, Path& at) {
  return Required(dict, "color", out.color, at) &&
         Optional(dict, "extensions", out.extensions, at) &&
         Required(dict, "id", out.id, at) &&
         Required(dict, "name", out.name, at) &&
         Required(dict, "private", out.private_, at) &&
         Required(dict, "protections", out.protections, at);
}

bool ReadFields(const base::DictValue& dict, HostLineBrowserProfiles& out, Path& at) {
  return Required(dict, "block_in_electron_apps", out.block_in_electron_apps, at) &&
         Required(dict, "block_lists", out.block_lists, at) &&
         Required(dict, "block_rules", out.block_rules, at) &&
         Required(dict, "cookie_banner_lists", out.cookie_banner_lists, at) &&
         Required(dict, "default_private_profile", out.default_private_profile, at) &&
         Required(dict, "default_profile", out.default_profile, at) &&
         Required(dict, "profiles", out.profiles, at) &&
         Optional(dict, "scriptlet_resources", out.scriptlet_resources, at) &&
         Required(dict, "sites", out.sites, at);
}

bool ReadFields(const base::DictValue& dict, HostLineForceDark& out, Path& at) {
  return Required(dict, "sites", out.sites, at);
}

bool ReadFields(const base::DictValue& dict, HostLineSpellcheck& out, Path& at) {
  return Required(dict, "enabled", out.enabled, at) &&
         Required(dict, "languages", out.languages, at);
}

bool ReadFields(const base::DictValue& dict, HostLineInputMethod& out, Path& at) {
  return Required(dict, "composing", out.composing, at);
}

bool ReadFields(const base::DictValue& dict, HostLineScreenReaderGrabs& out, Path& at) {
  return Required(dict, "grabbed", out.grabbed, at) &&
         Required(dict, "keystrokes", out.keystrokes, at) &&
         Required(dict, "modifiers", out.modifiers, at) &&
         Required(dict, "watched", out.watched, at);
}

bool ReadFields(const base::DictValue& dict, AgentPageInputPointer& out, Path& at) {
  return Required(dict, "x", out.x, at) &&
         Required(dict, "y", out.y, at);
}

bool ReadFields(const base::DictValue& dict, AgentPageInputButton& out, Path& at) {
  return Required(dict, "button", out.button, at) &&
         Required(dict, "pressed", out.pressed, at);
}

bool ReadFields(const base::DictValue& dict, AgentPageInputScroll& out, Path& at) {
  return Required(dict, "dx", out.dx, at) &&
         Required(dict, "dy", out.dy, at);
}

bool ReadFields(const base::DictValue& dict, AgentPageInputKey& out, Path& at) {
  return Required(dict, "keycode", out.keycode, at) &&
         Required(dict, "pressed", out.pressed, at);
}

bool ReadFields(const base::DictValue& dict, AgentPageInputFocus& out, Path& at) {
  return Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, AgentPageInputLeave& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, AgentPageInputBlur& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, AgentPageInputLetGo& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, AgentPageInputGone& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool Read(const base::Value& value, AgentPageInput& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, AgentPageInput& out, Path& at) {
  const std::string* tag = dict.FindString("kind");
  if (!tag) {
    return at.Fail("has no string `kind`");
  }
  if (*tag == "pointer") {
    return ReadFields(dict, out.emplace<AgentPageInputPointer>(), at);
  }
  if (*tag == "button") {
    return ReadFields(dict, out.emplace<AgentPageInputButton>(), at);
  }
  if (*tag == "scroll") {
    return ReadFields(dict, out.emplace<AgentPageInputScroll>(), at);
  }
  if (*tag == "key") {
    return ReadFields(dict, out.emplace<AgentPageInputKey>(), at);
  }
  if (*tag == "focus") {
    return ReadFields(dict, out.emplace<AgentPageInputFocus>(), at);
  }
  if (*tag == "leave") {
    return ReadFields(dict, out.emplace<AgentPageInputLeave>(), at);
  }
  if (*tag == "blur") {
    return ReadFields(dict, out.emplace<AgentPageInputBlur>(), at);
  }
  if (*tag == "let_go") {
    return ReadFields(dict, out.emplace<AgentPageInputLetGo>(), at);
  }
  if (*tag == "gone") {
    return ReadFields(dict, out.emplace<AgentPageInputGone>(), at);
  }
  return at.Fail(base::StrCat(
      {"has a `kind` of `", *tag, "`, which this engine does not read"}));
}

bool ReadFields(const base::DictValue& dict, HostLineAgentInput& out, Path& at) {
  return Optional(dict, "barred", out.barred, at) &&
         Required(dict, "input", out.input, at) &&
         Optional(dict, "quiet", out.quiet, at) &&
         Required(dict, "seat", out.seat, at) &&
         Required(dict, "serial", out.serial, at);
}

bool Read(const base::Value& value, Preedit& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, Preedit& out, Path& at) {
  return Required(dict, "cursor_begin", out.cursor_begin, at) &&
         Required(dict, "cursor_end", out.cursor_end, at) &&
         Required(dict, "text", out.text, at);
}

bool ReadFields(const base::DictValue& dict, HostLineComposition& out, Path& at) {
  return Optional(dict, "commit", out.commit, at) &&
         Optional(dict, "delete", out.delete_, at) &&
         Optional(dict, "preedit", out.preedit, at) &&
         Required(dict, "serial", out.serial, at);
}

bool ReadFields(const base::DictValue& dict, HostLineKeyPassed& out, Path& at) {
  return Required(dict, "keycode", out.keycode, at) &&
         Required(dict, "pressed", out.pressed, at) &&
         Required(dict, "serial", out.serial, at);
}

bool ReadFields(const base::DictValue& dict, HostLineWelcome& out, Path& at) {
  return Required(dict, "protocol_version", out.protocol_version, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppTitled& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Optional(dict, "title", out.title, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppDesktopId& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Required(dict, "desktop_id", out.desktop_id, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppInhibitsShortcuts& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Required(dict, "inhibits", out.inhibits, at);
}

bool Read(const base::Value& value, Sandbox& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, Sandbox& out, Path& at) {
  return Optional(dict, "app_id", out.app_id, at) &&
         Optional(dict, "engine", out.engine, at) &&
         Optional(dict, "instance_id", out.instance_id, at);
}

bool Read(const base::Value& value, Owner& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, Owner& out, Path& at) {
  return Required(dict, "gid", out.gid, at) &&
         Required(dict, "pid", out.pid, at) &&
         Optional(dict, "pidfd_inode", out.pidfd_inode, at) &&
         Optional(dict, "sandbox", out.sandbox, at) &&
         Required(dict, "uid", out.uid, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppAppeared& out, Path& at) {
  return Optional(dict, "already_open", out.already_open, at) &&
         Required(dict, "app_id", out.app_id, at) &&
         Required(dict, "client_frame", out.client_frame, at) &&
         Optional(dict, "desktop_id", out.desktop_id, at) &&
         Required(dict, "dialog", out.dialog, at) &&
         Optional(dict, "frame", out.frame, at) &&
         Required(dict, "owner", out.owner, at) &&
         Required(dict, "size", out.size, at) &&
         Optional(dict, "title", out.title, at) &&
         Required(dict, "toplevel_id", out.toplevel_id, at) &&
         Optional(dict, "transient_for", out.transient_for, at);
}

bool ReadFields(const base::DictValue& dict, HostLineBrowserToplevelIds& out, Path& at) {
  return Required(dict, "toplevel_ids", out.toplevel_ids, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppMinSize& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Required(dict, "size", out.size, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppMaxSize& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Required(dict, "size", out.size, at);
}

bool Read(const base::Value& value, AppFrame& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, AppFrame& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Required(dict, "frame", out.frame, at);
}

bool ReadFields(const base::DictValue& dict, HostLinePopupPlaced& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Optional(dict, "frames", out.frames, at) &&
         Required(dict, "grab", out.grab, at) &&
         Required(dict, "parent", out.parent, at) &&
         Required(dict, "position", out.position, at) &&
         Required(dict, "size", out.size, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppResized& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Required(dict, "size", out.size, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppTransientFor& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Optional(dict, "transient_for", out.transient_for, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppAnchored& out, Path& at) {
  return Optional(dict, "anchor", out.anchor, at) &&
         Required(dict, "app_id", out.app_id, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppLaunchedFrom& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Required(dict, "from", out.from, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppUrgent& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Required(dict, "urgent", out.urgent, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppClosed& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at);
}

bool Named(std::string_view name, CursorShape& out) {
  if (name == "none") {
    out = CursorShape::kNone;
    return true;
  }
  if (name == "default") {
    out = CursorShape::kDefault;
    return true;
  }
  if (name == "context-menu") {
    out = CursorShape::kContextMenu;
    return true;
  }
  if (name == "help") {
    out = CursorShape::kHelp;
    return true;
  }
  if (name == "pointer") {
    out = CursorShape::kPointer;
    return true;
  }
  if (name == "progress") {
    out = CursorShape::kProgress;
    return true;
  }
  if (name == "wait") {
    out = CursorShape::kWait;
    return true;
  }
  if (name == "cell") {
    out = CursorShape::kCell;
    return true;
  }
  if (name == "crosshair") {
    out = CursorShape::kCrosshair;
    return true;
  }
  if (name == "text") {
    out = CursorShape::kText;
    return true;
  }
  if (name == "vertical-text") {
    out = CursorShape::kVerticalText;
    return true;
  }
  if (name == "alias") {
    out = CursorShape::kAlias;
    return true;
  }
  if (name == "copy") {
    out = CursorShape::kCopy;
    return true;
  }
  if (name == "move") {
    out = CursorShape::kMove;
    return true;
  }
  if (name == "no-drop") {
    out = CursorShape::kNoDrop;
    return true;
  }
  if (name == "not-allowed") {
    out = CursorShape::kNotAllowed;
    return true;
  }
  if (name == "grab") {
    out = CursorShape::kGrab;
    return true;
  }
  if (name == "grabbing") {
    out = CursorShape::kGrabbing;
    return true;
  }
  if (name == "e-resize") {
    out = CursorShape::kEResize;
    return true;
  }
  if (name == "n-resize") {
    out = CursorShape::kNResize;
    return true;
  }
  if (name == "ne-resize") {
    out = CursorShape::kNeResize;
    return true;
  }
  if (name == "nw-resize") {
    out = CursorShape::kNwResize;
    return true;
  }
  if (name == "s-resize") {
    out = CursorShape::kSResize;
    return true;
  }
  if (name == "se-resize") {
    out = CursorShape::kSeResize;
    return true;
  }
  if (name == "sw-resize") {
    out = CursorShape::kSwResize;
    return true;
  }
  if (name == "w-resize") {
    out = CursorShape::kWResize;
    return true;
  }
  if (name == "ew-resize") {
    out = CursorShape::kEwResize;
    return true;
  }
  if (name == "ns-resize") {
    out = CursorShape::kNsResize;
    return true;
  }
  if (name == "nesw-resize") {
    out = CursorShape::kNeswResize;
    return true;
  }
  if (name == "nwse-resize") {
    out = CursorShape::kNwseResize;
    return true;
  }
  if (name == "col-resize") {
    out = CursorShape::kColResize;
    return true;
  }
  if (name == "row-resize") {
    out = CursorShape::kRowResize;
    return true;
  }
  if (name == "all-scroll") {
    out = CursorShape::kAllScroll;
    return true;
  }
  if (name == "zoom-in") {
    out = CursorShape::kZoomIn;
    return true;
  }
  if (name == "zoom-out") {
    out = CursorShape::kZoomOut;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, CursorShape& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no CursorShape"}));
}

bool Read(const base::Value& value, AppCursorImage& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, AppCursorImage& out, Path& at) {
  return Required(dict, "hotspot", out.hotspot, at) &&
         Required(dict, "png", out.png, at) &&
         Required(dict, "scale", out.scale, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppCursor& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Required(dict, "cursor", out.cursor, at) &&
         Optional(dict, "image", out.image, at);
}

bool Named(std::string_view name, PointerConstraint& out) {
  if (name == "lock") {
    out = PointerConstraint::kLock;
    return true;
  }
  if (name == "confine") {
    out = PointerConstraint::kConfine;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, PointerConstraint& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no PointerConstraint"}));
}

bool Read(const base::Value& value, SurfaceRect& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, SurfaceRect& out, Path& at) {
  return Required(dict, "height", out.height, at) &&
         Required(dict, "width", out.width, at) &&
         Required(dict, "x", out.x, at) &&
         Required(dict, "y", out.y, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppPointerConstraint& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Optional(dict, "constraint", out.constraint, at) &&
         Optional(dict, "region", out.region, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppPresented& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppSuspended& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Required(dict, "suspended", out.suspended, at);
}

bool ReadFields(const base::DictValue& dict, HostLineModifiers& out, Path& at) {
  return Required(dict, "alt", out.alt, at) &&
         Required(dict, "ctrl", out.ctrl, at) &&
         Required(dict, "logo", out.logo, at) &&
         Required(dict, "shift", out.shift, at);
}

bool Named(std::string_view name, AdaptiveSync& out) {
  if (name == "unsupported") {
    out = AdaptiveSync::kUnsupported;
    return true;
  }
  if (name == "off") {
    out = AdaptiveSync::kOff;
    return true;
  }
  if (name == "on") {
    out = AdaptiveSync::kOn;
    return true;
  }
  return false;
}

bool Named(std::string_view name, DisplayHdr& out) {
  if (name == "unsupported") {
    out = DisplayHdr::kUnsupported;
    return true;
  }
  if (name == "off") {
    out = DisplayHdr::kOff;
    return true;
  }
  if (name == "on") {
    out = DisplayHdr::kOn;
    return true;
  }
  return false;
}

bool Named(std::string_view name, DisplayTransform& out) {
  if (name == "normal") {
    out = DisplayTransform::kNormal;
    return true;
  }
  if (name == "rotate-90") {
    out = DisplayTransform::kRotate90;
    return true;
  }
  if (name == "rotate-180") {
    out = DisplayTransform::kRotate180;
    return true;
  }
  if (name == "rotate-270") {
    out = DisplayTransform::kRotate270;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, DisplayInfo& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, DisplayInfo& out, Path& at) {
  return DefaultedName(dict, "adaptive_sync", out.adaptive_sync, at) &&
         DefaultedName(dict, "hdr", out.hdr, at) &&
         Defaulted(dict, "mode", out.mode, at) &&
         Required(dict, "name", out.name, at) &&
         Defaulted(dict, "peak_luminance", out.peak_luminance, at) &&
         Required(dict, "position", out.position, at) &&
         Defaulted(dict, "refresh_mhz", out.refresh_mhz, at) &&
         Required(dict, "scale", out.scale, at) &&
         Defaulted(dict, "sdr_white", out.sdr_white, at) &&
         Required(dict, "size", out.size, at) &&
         DefaultedName(dict, "transform", out.transform, at);
}

bool ReadFields(const base::DictValue& dict, HostLineDisplays& out, Path& at) {
  return Required(dict, "displays", out.displays, at);
}

bool ReadFields(const base::DictValue& dict, HostLineFoundFiles& out, Path& at) {
  return Required(dict, "files", out.files, at) &&
         Required(dict, "indexing", out.indexing, at) &&
         Required(dict, "matched", out.matched, at) &&
         Required(dict, "query", out.query, at);
}

bool Named(std::string_view name, Theme& out) {
  if (name == "dark") {
    out = Theme::kDark;
    return true;
  }
  if (name == "light") {
    out = Theme::kLight;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, Theme& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no Theme"}));
}

bool ReadFields(const base::DictValue& dict, HostLineTheme& out, Path& at) {
  return Required(dict, "theme", out.theme, at);
}

bool ReadFields(const base::DictValue& dict, HostLineWindowsTheme& out, Path& at) {
  return Required(dict, "theme", out.theme, at);
}

bool Read(const base::Value& value, CursorTheme& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, CursorTheme& out, Path& at) {
  return Required(dict, "name", out.name, at) &&
         Required(dict, "size", out.size, at);
}

bool Read(const base::Value& value, CursorHiding& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, CursorHiding& out, Path& at) {
  return Optional(dict, "after_ms", out.after_ms, at) &&
         Required(dict, "when_typing", out.when_typing, at);
}

bool ReadFields(const base::DictValue& dict, Appearance& out, Path& at) {
  return Optional(dict, "accent_color", out.accent_color, at) &&
         Optional(dict, "cursor", out.cursor, at) &&
         Optional(dict, "cursor_hiding", out.cursor_hiding, at) &&
         Required(dict, "high_contrast", out.high_contrast, at) &&
         Required(dict, "reduced_motion", out.reduced_motion, at);
}

bool ReadFields(const base::DictValue& dict, HostLineAppearance& out, Path& at) {
  return ReadFields(dict, static_cast<Appearance&>(out), at);
}

bool Read(const base::Value& value, ClipboardEntry& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, ClipboardEntry& out, Path& at) {
  return Required(dict, "current", out.current, at) &&
         Required(dict, "id", out.id, at) &&
         Required(dict, "image", out.image, at) &&
         Required(dict, "preview", out.preview, at) &&
         Optional(dict, "thumbnail", out.thumbnail, at);
}

bool ReadFields(const base::DictValue& dict, HostLineClipboard& out, Path& at) {
  return Required(dict, "entries", out.entries, at);
}

bool Read(const base::Value& value, WindowAsk& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, WindowAsk& out, Path& at) {
  return Required(dict, "why", out.why, at) &&
         Required(dict, "window", out.window, at);
}

bool Read(const base::Value& value, AgentSeat& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, AgentSeat& out, Path& at) {
  return Optional(dict, "asking", out.asking, at) &&
         Optional(dict, "focused", out.focused, at) &&
         Required(dict, "holds", out.holds, at) &&
         Required(dict, "id", out.id, at) &&
         Required(dict, "name", out.name, at) &&
         Optional(dict, "pointer", out.pointer, at) &&
         Required(dict, "taken", out.taken, at);
}

bool ReadFields(const base::DictValue& dict, HostLineSeats& out, Path& at) {
  return Required(dict, "seats", out.seats, at);
}

bool Read(const base::Value& value, TrayItem& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, TrayItem& out, Path& at) {
  return Required(dict, "bus", out.bus, at) &&
         Optional(dict, "icon", out.icon, at) &&
         Required(dict, "id", out.id, at) &&
         Required(dict, "item_is_menu", out.item_is_menu, at) &&
         Optional(dict, "menu", out.menu, at) &&
         Required(dict, "title", out.title, at);
}

bool ReadFields(const base::DictValue& dict, HostLineTray& out, Path& at) {
  return Required(dict, "items", out.items, at);
}

bool Read(const base::Value& value, NotificationAction& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, NotificationAction& out, Path& at) {
  return Required(dict, "key", out.key, at) &&
         Required(dict, "label", out.label, at);
}

bool Named(std::string_view name, Urgency& out) {
  if (name == "low") {
    out = Urgency::kLow;
    return true;
  }
  if (name == "normal") {
    out = Urgency::kNormal;
    return true;
  }
  if (name == "critical") {
    out = Urgency::kCritical;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, Urgency& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no Urgency"}));
}

bool Read(const base::Value& value, Notification& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, Notification& out, Path& at) {
  return Required(dict, "actions", out.actions, at) &&
         Required(dict, "app_name", out.app_name, at) &&
         Required(dict, "body", out.body, at) &&
         Optional(dict, "browser_window", out.browser_window, at) &&
         Required(dict, "clickable", out.clickable, at) &&
         Optional(dict, "icon", out.icon, at) &&
         Required(dict, "id", out.id, at) &&
         Required(dict, "summary", out.summary, at) &&
         Required(dict, "time", out.time, at) &&
         Optional(dict, "timeout_ms", out.timeout_ms, at) &&
         Required(dict, "urgency", out.urgency, at);
}

bool ReadFields(const base::DictValue& dict, HostLineNotifications& out, Path& at) {
  return Required(dict, "items", out.items, at);
}

bool ReadFields(const base::DictValue& dict, HostLineIdle& out, Path& at) {
  return Required(dict, "idle", out.idle, at);
}

bool ReadFields(const base::DictValue& dict, HostLineLocked& out, Path& at) {
  return Required(dict, "locked", out.locked, at);
}

bool ReadFields(const base::DictValue& dict, HostLineFocusChanged& out, Path& at) {
  return Optional(dict, "app_id", out.app_id, at);
}

bool ReadFields(const base::DictValue& dict, HostLineFocusRequested& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at);
}

bool ReadFields(const base::DictValue& dict, HostLine& out, Path& at) {
  const std::string* tag = dict.FindString("type");
  if (!tag) {
    return at.Fail("has no string `type`");
  }
  if (*tag == "keymap") {
    return ReadFields(dict, out.emplace<HostLineKeymap>(), at);
  }
  if (*tag == "extensions") {
    return ReadFields(dict, out.emplace<HostLineExtensions>(), at);
  }
  if (*tag == "browser_profiles") {
    return ReadFields(dict, out.emplace<HostLineBrowserProfiles>(), at);
  }
  if (*tag == "force_dark") {
    return ReadFields(dict, out.emplace<HostLineForceDark>(), at);
  }
  if (*tag == "spellcheck") {
    return ReadFields(dict, out.emplace<HostLineSpellcheck>(), at);
  }
  if (*tag == "input_method") {
    return ReadFields(dict, out.emplace<HostLineInputMethod>(), at);
  }
  if (*tag == "screen_reader_grabs") {
    return ReadFields(dict, out.emplace<HostLineScreenReaderGrabs>(), at);
  }
  if (*tag == "agent_input") {
    return ReadFields(dict, out.emplace<HostLineAgentInput>(), at);
  }
  if (*tag == "composition") {
    return ReadFields(dict, out.emplace<HostLineComposition>(), at);
  }
  if (*tag == "key_passed") {
    return ReadFields(dict, out.emplace<HostLineKeyPassed>(), at);
  }
  if (*tag == "welcome") {
    return ReadFields(dict, out.emplace<HostLineWelcome>(), at);
  }
  if (*tag == "app_titled") {
    return ReadFields(dict, out.emplace<HostLineAppTitled>(), at);
  }
  if (*tag == "app_desktop_id") {
    return ReadFields(dict, out.emplace<HostLineAppDesktopId>(), at);
  }
  if (*tag == "app_inhibits_shortcuts") {
    return ReadFields(dict, out.emplace<HostLineAppInhibitsShortcuts>(), at);
  }
  if (*tag == "app_appeared") {
    return ReadFields(dict, out.emplace<HostLineAppAppeared>(), at);
  }
  if (*tag == "browser_toplevel_ids") {
    return ReadFields(dict, out.emplace<HostLineBrowserToplevelIds>(), at);
  }
  if (*tag == "app_min_size") {
    return ReadFields(dict, out.emplace<HostLineAppMinSize>(), at);
  }
  if (*tag == "app_max_size") {
    return ReadFields(dict, out.emplace<HostLineAppMaxSize>(), at);
  }
  if (*tag == "popup_placed") {
    return ReadFields(dict, out.emplace<HostLinePopupPlaced>(), at);
  }
  if (*tag == "app_resized") {
    return ReadFields(dict, out.emplace<HostLineAppResized>(), at);
  }
  if (*tag == "app_transient_for") {
    return ReadFields(dict, out.emplace<HostLineAppTransientFor>(), at);
  }
  if (*tag == "app_anchored") {
    return ReadFields(dict, out.emplace<HostLineAppAnchored>(), at);
  }
  if (*tag == "app_launched_from") {
    return ReadFields(dict, out.emplace<HostLineAppLaunchedFrom>(), at);
  }
  if (*tag == "app_urgent") {
    return ReadFields(dict, out.emplace<HostLineAppUrgent>(), at);
  }
  if (*tag == "app_closed") {
    return ReadFields(dict, out.emplace<HostLineAppClosed>(), at);
  }
  if (*tag == "app_cursor") {
    return ReadFields(dict, out.emplace<HostLineAppCursor>(), at);
  }
  if (*tag == "app_pointer_constraint") {
    return ReadFields(dict, out.emplace<HostLineAppPointerConstraint>(), at);
  }
  if (*tag == "app_presented") {
    return ReadFields(dict, out.emplace<HostLineAppPresented>(), at);
  }
  if (*tag == "app_suspended") {
    return ReadFields(dict, out.emplace<HostLineAppSuspended>(), at);
  }
  if (*tag == "modifiers") {
    return ReadFields(dict, out.emplace<HostLineModifiers>(), at);
  }
  if (*tag == "displays") {
    return ReadFields(dict, out.emplace<HostLineDisplays>(), at);
  }
  if (*tag == "found_files") {
    return ReadFields(dict, out.emplace<HostLineFoundFiles>(), at);
  }
  if (*tag == "theme") {
    return ReadFields(dict, out.emplace<HostLineTheme>(), at);
  }
  if (*tag == "windows_theme") {
    return ReadFields(dict, out.emplace<HostLineWindowsTheme>(), at);
  }
  if (*tag == "appearance") {
    return ReadFields(dict, out.emplace<HostLineAppearance>(), at);
  }
  if (*tag == "clipboard") {
    return ReadFields(dict, out.emplace<HostLineClipboard>(), at);
  }
  if (*tag == "seats") {
    return ReadFields(dict, out.emplace<HostLineSeats>(), at);
  }
  if (*tag == "tray") {
    return ReadFields(dict, out.emplace<HostLineTray>(), at);
  }
  if (*tag == "notifications") {
    return ReadFields(dict, out.emplace<HostLineNotifications>(), at);
  }
  if (*tag == "idle") {
    return ReadFields(dict, out.emplace<HostLineIdle>(), at);
  }
  if (*tag == "locked") {
    return ReadFields(dict, out.emplace<HostLineLocked>(), at);
  }
  if (*tag == "focus_changed") {
    return ReadFields(dict, out.emplace<HostLineFocusChanged>(), at);
  }
  if (*tag == "focus_requested") {
    return ReadFields(dict, out.emplace<HostLineFocusRequested>(), at);
  }
  return at.Fail(base::StrCat(
      {"has a `type` of `", *tag, "`, which this engine does not read"}));
}

}  // namespace

base::expected<HostLine, std::string> ReadHostLine(
    const base::DictValue& line) {
  HostLine read;
  Path at;
  if (!ReadFields(line, read, at)) {
    return base::unexpected(at.error());
  }
  return read;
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

std::string_view NameOf(CursorShape value) {
  switch (value) {
    case CursorShape::kNone:
      return "none";
    case CursorShape::kDefault:
      return "default";
    case CursorShape::kContextMenu:
      return "context-menu";
    case CursorShape::kHelp:
      return "help";
    case CursorShape::kPointer:
      return "pointer";
    case CursorShape::kProgress:
      return "progress";
    case CursorShape::kWait:
      return "wait";
    case CursorShape::kCell:
      return "cell";
    case CursorShape::kCrosshair:
      return "crosshair";
    case CursorShape::kText:
      return "text";
    case CursorShape::kVerticalText:
      return "vertical-text";
    case CursorShape::kAlias:
      return "alias";
    case CursorShape::kCopy:
      return "copy";
    case CursorShape::kMove:
      return "move";
    case CursorShape::kNoDrop:
      return "no-drop";
    case CursorShape::kNotAllowed:
      return "not-allowed";
    case CursorShape::kGrab:
      return "grab";
    case CursorShape::kGrabbing:
      return "grabbing";
    case CursorShape::kEResize:
      return "e-resize";
    case CursorShape::kNResize:
      return "n-resize";
    case CursorShape::kNeResize:
      return "ne-resize";
    case CursorShape::kNwResize:
      return "nw-resize";
    case CursorShape::kSResize:
      return "s-resize";
    case CursorShape::kSeResize:
      return "se-resize";
    case CursorShape::kSwResize:
      return "sw-resize";
    case CursorShape::kWResize:
      return "w-resize";
    case CursorShape::kEwResize:
      return "ew-resize";
    case CursorShape::kNsResize:
      return "ns-resize";
    case CursorShape::kNeswResize:
      return "nesw-resize";
    case CursorShape::kNwseResize:
      return "nwse-resize";
    case CursorShape::kColResize:
      return "col-resize";
    case CursorShape::kRowResize:
      return "row-resize";
    case CursorShape::kAllScroll:
      return "all-scroll";
    case CursorShape::kZoomIn:
      return "zoom-in";
    case CursorShape::kZoomOut:
      return "zoom-out";
  }
  NOTREACHED();
}

std::string_view NameOf(PointerConstraint value) {
  switch (value) {
    case PointerConstraint::kLock:
      return "lock";
    case PointerConstraint::kConfine:
      return "confine";
  }
  NOTREACHED();
}

std::string_view NameOf(AdaptiveSync value) {
  switch (value) {
    case AdaptiveSync::kUnsupported:
      return "unsupported";
    case AdaptiveSync::kOff:
      return "off";
    case AdaptiveSync::kOn:
      return "on";
  }
  NOTREACHED();
}

std::string_view NameOf(DisplayHdr value) {
  switch (value) {
    case DisplayHdr::kUnsupported:
      return "unsupported";
    case DisplayHdr::kOff:
      return "off";
    case DisplayHdr::kOn:
      return "on";
  }
  NOTREACHED();
}

std::string_view NameOf(DisplayTransform value) {
  switch (value) {
    case DisplayTransform::kNormal:
      return "normal";
    case DisplayTransform::kRotate90:
      return "rotate-90";
    case DisplayTransform::kRotate180:
      return "rotate-180";
    case DisplayTransform::kRotate270:
      return "rotate-270";
  }
  NOTREACHED();
}

std::string_view NameOf(Theme value) {
  switch (value) {
    case Theme::kDark:
      return "dark";
    case Theme::kLight:
      return "light";
  }
  NOTREACHED();
}

std::string_view NameOf(Urgency value) {
  switch (value) {
    case Urgency::kLow:
      return "low";
    case Urgency::kNormal:
      return "normal";
    case Urgency::kCritical:
      return "critical";
  }
  NOTREACHED();
}

bool ReadsHostLine(std::string_view type) {
  return type == "keymap" ||
         type == "extensions" ||
         type == "browser_profiles" ||
         type == "force_dark" ||
         type == "spellcheck" ||
         type == "input_method" ||
         type == "screen_reader_grabs" ||
         type == "agent_input" ||
         type == "composition" ||
         type == "key_passed" ||
         type == "welcome" ||
         type == "app_titled" ||
         type == "app_desktop_id" ||
         type == "app_inhibits_shortcuts" ||
         type == "app_appeared" ||
         type == "browser_toplevel_ids" ||
         type == "app_min_size" ||
         type == "app_max_size" ||
         type == "popup_placed" ||
         type == "app_resized" ||
         type == "app_transient_for" ||
         type == "app_anchored" ||
         type == "app_launched_from" ||
         type == "app_urgent" ||
         type == "app_closed" ||
         type == "app_cursor" ||
         type == "app_pointer_constraint" ||
         type == "app_presented" ||
         type == "app_suspended" ||
         type == "modifiers" ||
         type == "displays" ||
         type == "found_files" ||
         type == "theme" ||
         type == "windows_theme" ||
         type == "appearance" ||
         type == "clipboard" ||
         type == "seats" ||
         type == "tray" ||
         type == "notifications" ||
         type == "idle" ||
         type == "locked" ||
         type == "focus_changed" ||
         type == "focus_requested";
}

}  // namespace domicile::wire
