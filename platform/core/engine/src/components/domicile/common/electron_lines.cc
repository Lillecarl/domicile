// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT
//
// Generated from `platform/app-runtimes/electron/wire/electron.schema.json`
// by `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change the
// schema and run `bun run generate` in `platform/sdk/core`.
//
// The Electron socket's lines electron-host writes, as structs, and their
// reader. A key it does not know is ignored.

#include "components/domicile/common/electron_lines.h"

#include <cmath>
#include <limits>
#include <type_traits>
#include <utility>

#include "base/memory/raw_ref.h"
#include "base/notreached.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"

namespace domicile::electron_wire {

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

bool ReadFields(const base::DictValue& dict, RequestHello& out, Path& at);
bool ReadFields(const base::DictValue& dict, HistoryEntry& out, Path& at);
bool Read(const base::Value& value, HistoryEntry& out, Path& at);
bool ReadFields(const base::DictValue& dict, History& out, Path& at);
bool Read(const base::Value& value, History& out, Path& at);
bool ReadFields(const base::DictValue& dict, Node& out, Path& at);
bool Read(const base::Value& value, Node& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestOpenWindow& out, Path& at);
bool Named(std::string_view name, WindowOpenAction& out);
bool Read(const base::Value& value, WindowOpenAction& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestWindowOpenAnswer& out, Path& at);
bool ReadFields(const base::DictValue& dict, ViewPlacement& out, Path& at);
bool Read(const base::Value& value, ViewPlacement& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetViews& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestLoadUrl& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestFocusWindow& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestGoToIndex& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestClearHistory& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestRemoveHistoryEntry& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestNavigationListen& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestNavigationAnswer& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestUnloadAnswer& out, Path& at);
bool Named(std::string_view name, EditCommand& out);
bool Read(const base::Value& value, EditCommand& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestEdit& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestReplace& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestFindInPage& out, Path& at);
bool Named(std::string_view name, StopFindAction& out);
bool Read(const base::Value& value, StopFindAction& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestStopFindInPage& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetTitle& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetHidden& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetUserAgentFallback& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetWindowState& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestFlashFrame& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetIgnoreMouseEvents& out, Path& at);
bool ReadFields(const base::DictValue& dict, Rect& out, Path& at);
bool Read(const base::Value& value, Rect& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetShape& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestClosePopupMenu& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestCloseWindow& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestDestroyWindow& out, Path& at);
bool Named(std::string_view name, MenuItemType& out);
bool Read(const base::Value& value, MenuItemType& out, Path& at);
bool ReadFields(const base::DictValue& dict, MenuEntry& out, Path& at);
bool Read(const base::Value& value, MenuEntry& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetMenuBar& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPopupMenu& out, Path& at);
bool Named(std::string_view name, MessageBoxType& out);
bool Read(const base::Value& value, MessageBoxType& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestShowMessageBox& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestIpcSend& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestIpcPost& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPortPost& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPortClose& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestExecuteJavascript& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestIpcReply& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestHandleProtocol& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestUnhandleProtocol& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestProtocolResponse& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestProtocolData& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestProtocolEnd& out, Path& at);
bool Named(std::string_view name, WebRequestEvent& out);
bool Read(const base::Value& value, WebRequestEvent& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestWebRequestListen& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestWebRequestAnswer& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPermissionHandler& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPermissionAnswer& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPermissionCheckHandler& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPermissionCheckAnswers& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestDownloadAnswer& out, Path& at);
bool Named(std::string_view name, DownloadAction& out);
bool Read(const base::Value& value, DownloadAction& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestDownloadControl& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesGetFilter& out, Path& at);
bool Read(const base::Value& value, RequestSessionCallCookiesGetFilter& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesGet& out, Path& at);
bool Named(std::string_view name, CookieSameSite& out);
bool Read(const base::Value& value, CookieSameSite& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesSetDetails& out, Path& at);
bool Read(const base::Value& value, RequestSessionCallCookiesSetDetails& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesSet& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesRemove& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesFlush& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesWatch& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallClearStorageData& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallClearCache& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallSetUserAgent& out, Path& at);
bool Named(std::string_view name, OriginMatchingMode& out);
bool Read(const base::Value& value, OriginMatchingMode& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallClearData& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallClearAuthCache& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallClearCodeCaches& out, Path& at);
bool Named(std::string_view name, HostCacheUsage& out);
bool Read(const base::Value& value, HostCacheUsage& out, Path& at);
bool Named(std::string_view name, DnsQueryType& out);
bool Read(const base::Value& value, DnsQueryType& out, Path& at);
bool Named(std::string_view name, SecureDnsPolicy& out);
bool Read(const base::Value& value, SecureDnsPolicy& out, Path& at);
bool Named(std::string_view name, HostResolverSource& out);
bool Read(const base::Value& value, HostResolverSource& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallResolveHost& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallPreconnectSockets& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallStoragePath& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallSetCodeCachePath& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallClearSharedDictionaryCache& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallClearSharedDictionaryCacheForIsolationKey& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallGetSharedDictionaryInfo& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallGetSharedDictionaryUsageInfo& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallServiceWorkersWatch& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCallMethod& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSessionCall& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallReloadIgnoringCache& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallInsertCss& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallRemoveInsertedCss& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallExecuteInIsolatedWorldScriptsItem& out, Path& at);
bool Read(const base::Value& value, RequestPageCallExecuteInIsolatedWorldScriptsItem& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallExecuteInIsolatedWorld& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallCopyImageAt& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallCopyVideoFrameAt& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallAdjustSelection& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallSetCaretBrowsing& out, Path& at);
bool Named(std::string_view name, WebRtcIpPolicy& out);
bool Read(const base::Value& value, WebRtcIpPolicy& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallSetWebrtcIpPolicy& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallSetIgnoreInput& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallSaveVideoFrameAt& out, Path& at);
bool Named(std::string_view name, ImageAnimationPolicy& out);
bool Read(const base::Value& value, ImageAnimationPolicy& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallSetImageAnimationPolicy& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallSetWebrtcUdpPortRange& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallCrashRenderer& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallPrinters& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallDevtools& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallDebuggerAttach& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallDebuggerDetach& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCallMethod& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestPageCall& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestListenInput& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestInputAnswer& out, Path& at);
bool Named(std::string_view name, MouseButton& out);
bool Read(const base::Value& value, MouseButton& out, Path& at);
bool Named(std::string_view name, InputType& out);
bool Read(const base::Value& value, InputType& out, Path& at);
bool ReadFields(const base::DictValue& dict, SyntheticInput& out, Path& at);
bool Read(const base::Value& value, SyntheticInput& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSendInputEvent& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetAudioMuted& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetIgnoreMenuShortcuts& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetBackgroundColor& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetZoomLevel& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestEnablePreferredSizeMode& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestSetPageUserAgent& out, Path& at);
bool Named(std::string_view name, LoginAction& out);
bool Read(const base::Value& value, LoginAction& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestLoginAnswer& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestCertificateAnswer& out, Path& at);
bool ReadFields(const base::DictValue& dict, RequestClientCertificateAnswer& out, Path& at);
bool ReadFields(const base::DictValue& dict, Request& out, Path& at);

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

bool ReadFields(const base::DictValue& dict, RequestHello& out, Path& at) {
  return Required(dict, "app_id", out.app_id, at) &&
         Required(dict, "electron_version", out.electron_version, at) &&
         Required(dict, "partition", out.partition, at) &&
         Required(dict, "resources_path", out.resources_path, at) &&
         Required(dict, "version", out.version, at);
}

bool Read(const base::Value& value, HistoryEntry& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, HistoryEntry& out, Path& at) {
  return Required(dict, "title", out.title, at) &&
         Required(dict, "url", out.url, at);
}

bool Read(const base::Value& value, History& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, History& out, Path& at) {
  return Required(dict, "entries", out.entries, at) &&
         Required(dict, "index", out.index, at);
}

bool Read(const base::Value& value, Node& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, Node& out, Path& at) {
  return Defaulted(dict, "app_path", out.app_path, at) &&
         Defaulted(dict, "context_isolation", out.context_isolation, at) &&
         Optional(dict, "env", out.env, at) &&
         Defaulted(dict, "integration", out.integration, at) &&
         Optional(dict, "preloads", out.preloads, at);
}

bool ReadFields(const base::DictValue& dict, RequestOpenWindow& out, Path& at) {
  return Optional(dict, "arguments", out.arguments, at) &&
         Defaulted(dict, "context_isolation", out.context_isolation, at) &&
         Defaulted(dict, "hidden", out.hidden, at) &&
         Optional(dict, "history", out.history, at) &&
         Optional(dict, "node", out.node, at) &&
         Optional(dict, "preload", out.preload, at) &&
         Optional(dict, "session", out.session, at) &&
         Optional(dict, "title", out.title, at) &&
         Required(dict, "url", out.url, at) &&
         Optional(dict, "user_agent", out.user_agent, at) &&
         Defaulted(dict, "view", out.view, at) &&
         Defaulted(dict, "web_security", out.web_security, at) &&
         Required(dict, "window", out.window, at);
}

bool Named(std::string_view name, WindowOpenAction& out) {
  if (name == "allow") {
    out = WindowOpenAction::kAllow;
    return true;
  }
  if (name == "deny") {
    out = WindowOpenAction::kDeny;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, WindowOpenAction& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no WindowOpenAction"}));
}

bool ReadFields(const base::DictValue& dict, RequestWindowOpenAnswer& out, Path& at) {
  return Required(dict, "action", out.action, at) &&
         Optional(dict, "arguments", out.arguments, at) &&
         Required(dict, "ask", out.ask, at) &&
         Defaulted(dict, "context_isolation", out.context_isolation, at) &&
         Defaulted(dict, "hidden", out.hidden, at) &&
         Optional(dict, "node", out.node, at) &&
         Optional(dict, "preload", out.preload, at) &&
         Optional(dict, "session", out.session, at) &&
         Optional(dict, "title", out.title, at) &&
         Optional(dict, "user_agent", out.user_agent, at) &&
         Defaulted(dict, "view", out.view, at) &&
         Defaulted(dict, "web_security", out.web_security, at) &&
         Optional(dict, "window", out.window, at);
}

bool Read(const base::Value& value, ViewPlacement& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, ViewPlacement& out, Path& at) {
  return Required(dict, "height", out.height, at) &&
         Defaulted(dict, "hidden", out.hidden, at) &&
         Required(dict, "width", out.width, at) &&
         Required(dict, "window", out.window, at) &&
         Required(dict, "x", out.x, at) &&
         Required(dict, "y", out.y, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetViews& out, Path& at) {
  return Required(dict, "views", out.views, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestLoadUrl& out, Path& at) {
  return Required(dict, "url", out.url, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestFocusWindow& out, Path& at) {
  return Required(dict, "focused", out.focused, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestGoToIndex& out, Path& at) {
  return Required(dict, "index", out.index, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestClearHistory& out, Path& at) {
  return Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestRemoveHistoryEntry& out, Path& at) {
  return Required(dict, "index", out.index, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestNavigationListen& out, Path& at) {
  return Required(dict, "listening", out.listening, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestNavigationAnswer& out, Path& at) {
  return Required(dict, "ask", out.ask, at) &&
         Required(dict, "proceed", out.proceed, at);
}

bool ReadFields(const base::DictValue& dict, RequestUnloadAnswer& out, Path& at) {
  return Required(dict, "ask", out.ask, at) &&
         Required(dict, "unload", out.unload, at);
}

bool Named(std::string_view name, EditCommand& out) {
  if (name == "undo") {
    out = EditCommand::kUndo;
    return true;
  }
  if (name == "redo") {
    out = EditCommand::kRedo;
    return true;
  }
  if (name == "cut") {
    out = EditCommand::kCut;
    return true;
  }
  if (name == "copy") {
    out = EditCommand::kCopy;
    return true;
  }
  if (name == "paste") {
    out = EditCommand::kPaste;
    return true;
  }
  if (name == "paste_and_match_style") {
    out = EditCommand::kPasteAndMatchStyle;
    return true;
  }
  if (name == "delete") {
    out = EditCommand::kDelete;
    return true;
  }
  if (name == "select_all") {
    out = EditCommand::kSelectAll;
    return true;
  }
  if (name == "unselect") {
    out = EditCommand::kUnselect;
    return true;
  }
  if (name == "center_selection") {
    out = EditCommand::kCenterSelection;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, EditCommand& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no EditCommand"}));
}

bool ReadFields(const base::DictValue& dict, RequestEdit& out, Path& at) {
  return Required(dict, "command", out.command, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestReplace& out, Path& at) {
  return Required(dict, "misspelling", out.misspelling, at) &&
         Required(dict, "text", out.text, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestFindInPage& out, Path& at) {
  return Required(dict, "find_next", out.find_next, at) &&
         Required(dict, "forward", out.forward, at) &&
         Required(dict, "match_case", out.match_case, at) &&
         Required(dict, "request", out.request, at) &&
         Required(dict, "text", out.text, at) &&
         Required(dict, "window", out.window, at);
}

bool Named(std::string_view name, StopFindAction& out) {
  if (name == "clear_selection") {
    out = StopFindAction::kClearSelection;
    return true;
  }
  if (name == "keep_selection") {
    out = StopFindAction::kKeepSelection;
    return true;
  }
  if (name == "activate_selection") {
    out = StopFindAction::kActivateSelection;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, StopFindAction& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no StopFindAction"}));
}

bool ReadFields(const base::DictValue& dict, RequestStopFindInPage& out, Path& at) {
  return Required(dict, "action", out.action, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetTitle& out, Path& at) {
  return Required(dict, "title", out.title, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetHidden& out, Path& at) {
  return Required(dict, "hidden", out.hidden, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetUserAgentFallback& out, Path& at) {
  return Required(dict, "user_agent", out.user_agent, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetWindowState& out, Path& at) {
  return Required(dict, "fullscreen", out.fullscreen, at) &&
         Required(dict, "maximized", out.maximized, at) &&
         Required(dict, "minimized", out.minimized, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestFlashFrame& out, Path& at) {
  return Required(dict, "flash", out.flash, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetIgnoreMouseEvents& out, Path& at) {
  return Required(dict, "ignore", out.ignore, at) &&
         Required(dict, "window", out.window, at);
}

bool Read(const base::Value& value, Rect& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, Rect& out, Path& at) {
  return Required(dict, "height", out.height, at) &&
         Required(dict, "width", out.width, at) &&
         Required(dict, "x", out.x, at) &&
         Required(dict, "y", out.y, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetShape& out, Path& at) {
  return Required(dict, "rects", out.rects, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestClosePopupMenu& out, Path& at) {
  return Required(dict, "popup", out.popup, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestCloseWindow& out, Path& at) {
  return Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestDestroyWindow& out, Path& at) {
  return Required(dict, "window", out.window, at);
}

bool Named(std::string_view name, MenuItemType& out) {
  if (name == "normal") {
    out = MenuItemType::kNormal;
    return true;
  }
  if (name == "separator") {
    out = MenuItemType::kSeparator;
    return true;
  }
  if (name == "submenu") {
    out = MenuItemType::kSubmenu;
    return true;
  }
  if (name == "checkbox") {
    out = MenuItemType::kCheckbox;
    return true;
  }
  if (name == "radio") {
    out = MenuItemType::kRadio;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, MenuItemType& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no MenuItemType"}));
}

bool Read(const base::Value& value, MenuEntry& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, MenuEntry& out, Path& at) {
  return Optional(dict, "accelerator", out.accelerator, at) &&
         Required(dict, "checked", out.checked, at) &&
         Required(dict, "enabled", out.enabled, at) &&
         Optional(dict, "icon", out.icon, at) &&
         Required(dict, "id", out.id, at) &&
         Required(dict, "label", out.label, at) &&
         Optional(dict, "submenu", out.submenu, at) &&
         Required(dict, "type", out.type, at) &&
         Required(dict, "visible", out.visible, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetMenuBar& out, Path& at) {
  return Required(dict, "auto_hide", out.auto_hide, at) &&
         Optional(dict, "menu", out.menu, at) &&
         Required(dict, "visible", out.visible, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestPopupMenu& out, Path& at) {
  return Required(dict, "menu", out.menu, at) &&
         Required(dict, "popup", out.popup, at) &&
         Required(dict, "window", out.window, at) &&
         Optional(dict, "x", out.x, at) &&
         Optional(dict, "y", out.y, at);
}

bool Named(std::string_view name, MessageBoxType& out) {
  if (name == "none") {
    out = MessageBoxType::kNone;
    return true;
  }
  if (name == "info") {
    out = MessageBoxType::kInfo;
    return true;
  }
  if (name == "error") {
    out = MessageBoxType::kError;
    return true;
  }
  if (name == "question") {
    out = MessageBoxType::kQuestion;
    return true;
  }
  if (name == "warning") {
    out = MessageBoxType::kWarning;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, MessageBoxType& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no MessageBoxType"}));
}

bool ReadFields(const base::DictValue& dict, RequestShowMessageBox& out, Path& at) {
  return Required(dict, "box", out.box, at) &&
         Required(dict, "box_type", out.box_type, at) &&
         Required(dict, "buttons", out.buttons, at) &&
         Required(dict, "cancel_id", out.cancel_id, at) &&
         Required(dict, "checkbox_checked", out.checkbox_checked, at) &&
         Required(dict, "checkbox_label", out.checkbox_label, at) &&
         Required(dict, "default_id", out.default_id, at) &&
         Required(dict, "detail", out.detail, at) &&
         Required(dict, "message", out.message, at) &&
         Required(dict, "title", out.title, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestIpcSend& out, Path& at) {
  return Required(dict, "args", out.args, at) &&
         Required(dict, "channel", out.channel, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestIpcPost& out, Path& at) {
  return Required(dict, "channel", out.channel, at) &&
         Required(dict, "message", out.message, at) &&
         Optional(dict, "ports", out.ports, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestPortPost& out, Path& at) {
  return Required(dict, "data", out.data, at) &&
         Required(dict, "port", out.port, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestPortClose& out, Path& at) {
  return Required(dict, "port", out.port, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestExecuteJavascript& out, Path& at) {
  return Required(dict, "call", out.call, at) &&
         Required(dict, "code", out.code, at) &&
         Defaulted(dict, "user_gesture", out.user_gesture, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestIpcReply& out, Path& at) {
  return Optional(dict, "error", out.error, at) &&
         Required(dict, "invoke", out.invoke, at) &&
         Optional(dict, "result", out.result, at);
}

bool ReadFields(const base::DictValue& dict, RequestHandleProtocol& out, Path& at) {
  return Required(dict, "scheme", out.scheme, at) &&
         Required(dict, "session", out.session, at);
}

bool ReadFields(const base::DictValue& dict, RequestUnhandleProtocol& out, Path& at) {
  return Required(dict, "scheme", out.scheme, at) &&
         Required(dict, "session", out.session, at);
}

bool ReadFields(const base::DictValue& dict, RequestProtocolResponse& out, Path& at) {
  return Optional(dict, "body", out.body, at) &&
         Optional(dict, "error", out.error, at) &&
         Optional(dict, "file", out.file, at) &&
         Optional(dict, "headers", out.headers, at) &&
         Required(dict, "request", out.request, at) &&
         Optional(dict, "status", out.status, at) &&
         Optional(dict, "stream", out.stream, at);
}

bool ReadFields(const base::DictValue& dict, RequestProtocolData& out, Path& at) {
  return Required(dict, "data", out.data, at) &&
         Required(dict, "request", out.request, at);
}

bool ReadFields(const base::DictValue& dict, RequestProtocolEnd& out, Path& at) {
  return Optional(dict, "error", out.error, at) &&
         Required(dict, "request", out.request, at);
}

bool Named(std::string_view name, WebRequestEvent& out) {
  if (name == "before_request") {
    out = WebRequestEvent::kBeforeRequest;
    return true;
  }
  if (name == "before_send_headers") {
    out = WebRequestEvent::kBeforeSendHeaders;
    return true;
  }
  if (name == "send_headers") {
    out = WebRequestEvent::kSendHeaders;
    return true;
  }
  if (name == "headers_received") {
    out = WebRequestEvent::kHeadersReceived;
    return true;
  }
  if (name == "response_started") {
    out = WebRequestEvent::kResponseStarted;
    return true;
  }
  if (name == "before_redirect") {
    out = WebRequestEvent::kBeforeRedirect;
    return true;
  }
  if (name == "completed") {
    out = WebRequestEvent::kCompleted;
    return true;
  }
  if (name == "error_occurred") {
    out = WebRequestEvent::kErrorOccurred;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, WebRequestEvent& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no WebRequestEvent"}));
}

bool ReadFields(const base::DictValue& dict, RequestWebRequestListen& out, Path& at) {
  return Required(dict, "events", out.events, at) &&
         Required(dict, "session", out.session, at);
}

bool ReadFields(const base::DictValue& dict, RequestWebRequestAnswer& out, Path& at) {
  return Required(dict, "ask", out.ask, at) &&
         Defaulted(dict, "cancel", out.cancel, at) &&
         Optional(dict, "redirect_url", out.redirect_url, at) &&
         Optional(dict, "request_headers", out.request_headers, at) &&
         Optional(dict, "response_headers", out.response_headers, at) &&
         Optional(dict, "status_line", out.status_line, at);
}

bool ReadFields(const base::DictValue& dict, RequestPermissionHandler& out, Path& at) {
  return Required(dict, "handle", out.handle, at) &&
         Required(dict, "session", out.session, at);
}

bool ReadFields(const base::DictValue& dict, RequestPermissionAnswer& out, Path& at) {
  return Required(dict, "ask", out.ask, at) &&
         Required(dict, "granted", out.granted, at);
}

bool ReadFields(const base::DictValue& dict, RequestPermissionCheckHandler& out, Path& at) {
  return Required(dict, "handle", out.handle, at) &&
         Required(dict, "session", out.session, at);
}

bool ReadFields(const base::DictValue& dict, RequestPermissionCheckAnswers& out, Path& at) {
  return Required(dict, "embedding_origin", out.embedding_origin, at) &&
         Required(dict, "granted", out.granted, at) &&
         Required(dict, "requesting_origin", out.requesting_origin, at) &&
         Required(dict, "session", out.session, at);
}

bool ReadFields(const base::DictValue& dict, RequestDownloadAnswer& out, Path& at) {
  return Defaulted(dict, "cancel", out.cancel, at) &&
         Required(dict, "download", out.download, at) &&
         Optional(dict, "path", out.path, at);
}

bool Named(std::string_view name, DownloadAction& out) {
  if (name == "pause") {
    out = DownloadAction::kPause;
    return true;
  }
  if (name == "resume") {
    out = DownloadAction::kResume;
    return true;
  }
  if (name == "cancel") {
    out = DownloadAction::kCancel;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, DownloadAction& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no DownloadAction"}));
}

bool ReadFields(const base::DictValue& dict, RequestDownloadControl& out, Path& at) {
  return Required(dict, "action", out.action, at) &&
         Required(dict, "download", out.download, at);
}

bool Read(const base::Value& value, RequestSessionCallCookiesGetFilter& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesGetFilter& out, Path& at) {
  return Optional(dict, "domain", out.domain, at) &&
         Optional(dict, "http_only", out.http_only, at) &&
         Optional(dict, "name", out.name, at) &&
         Optional(dict, "path", out.path, at) &&
         Optional(dict, "secure", out.secure, at) &&
         Optional(dict, "session", out.session, at) &&
         Optional(dict, "url", out.url, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesGet& out, Path& at) {
  return Optional(dict, "filter", out.filter, at);
}

bool Named(std::string_view name, CookieSameSite& out) {
  if (name == "unspecified") {
    out = CookieSameSite::kUnspecified;
    return true;
  }
  if (name == "no_restriction") {
    out = CookieSameSite::kNoRestriction;
    return true;
  }
  if (name == "lax") {
    out = CookieSameSite::kLax;
    return true;
  }
  if (name == "strict") {
    out = CookieSameSite::kStrict;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, CookieSameSite& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no CookieSameSite"}));
}

bool Read(const base::Value& value, RequestSessionCallCookiesSetDetails& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesSetDetails& out, Path& at) {
  return Optional(dict, "domain", out.domain, at) &&
         Optional(dict, "expiration_date", out.expiration_date, at) &&
         Defaulted(dict, "http_only", out.http_only, at) &&
         Optional(dict, "name", out.name, at) &&
         Optional(dict, "path", out.path, at) &&
         Optional(dict, "same_site", out.same_site, at) &&
         Defaulted(dict, "secure", out.secure, at) &&
         Required(dict, "url", out.url, at) &&
         Optional(dict, "value", out.value, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesSet& out, Path& at) {
  return Required(dict, "details", out.details, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesRemove& out, Path& at) {
  return Required(dict, "name", out.name, at) &&
         Required(dict, "url", out.url, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesFlush& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallCookiesWatch& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallClearStorageData& out, Path& at) {
  return Optional(dict, "origin", out.origin, at) &&
         Optional(dict, "storages", out.storages, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallClearCache& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallSetUserAgent& out, Path& at) {
  return Required(dict, "user_agent", out.user_agent, at);
}

bool Named(std::string_view name, OriginMatchingMode& out) {
  if (name == "third-parties-included") {
    out = OriginMatchingMode::kThirdPartiesIncluded;
    return true;
  }
  if (name == "origin-in-all-contexts") {
    out = OriginMatchingMode::kOriginInAllContexts;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, OriginMatchingMode& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no OriginMatchingMode"}));
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallClearData& out, Path& at) {
  return Defaulted(dict, "avoid_closing_connections", out.avoid_closing_connections, at) &&
         Optional(dict, "data_types", out.data_types, at) &&
         Optional(dict, "exclude_origins", out.exclude_origins, at) &&
         Optional(dict, "origin_matching_mode", out.origin_matching_mode, at) &&
         Optional(dict, "origins", out.origins, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallClearAuthCache& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallClearCodeCaches& out, Path& at) {
  return Optional(dict, "urls", out.urls, at);
}

bool Named(std::string_view name, HostCacheUsage& out) {
  if (name == "allowed") {
    out = HostCacheUsage::kAllowed;
    return true;
  }
  if (name == "staleAllowed") {
    out = HostCacheUsage::kStaleAllowed;
    return true;
  }
  if (name == "disallowed") {
    out = HostCacheUsage::kDisallowed;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, HostCacheUsage& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no HostCacheUsage"}));
}

bool Named(std::string_view name, DnsQueryType& out) {
  if (name == "A") {
    out = DnsQueryType::kA;
    return true;
  }
  if (name == "AAAA") {
    out = DnsQueryType::kAAAA;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, DnsQueryType& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no DnsQueryType"}));
}

bool Named(std::string_view name, SecureDnsPolicy& out) {
  if (name == "allow") {
    out = SecureDnsPolicy::kAllow;
    return true;
  }
  if (name == "disable") {
    out = SecureDnsPolicy::kDisable;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, SecureDnsPolicy& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no SecureDnsPolicy"}));
}

bool Named(std::string_view name, HostResolverSource& out) {
  if (name == "any") {
    out = HostResolverSource::kAny;
    return true;
  }
  if (name == "system") {
    out = HostResolverSource::kSystem;
    return true;
  }
  if (name == "dns") {
    out = HostResolverSource::kDns;
    return true;
  }
  if (name == "mdns") {
    out = HostResolverSource::kMdns;
    return true;
  }
  if (name == "localOnly") {
    out = HostResolverSource::kLocalOnly;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, HostResolverSource& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no HostResolverSource"}));
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallResolveHost& out, Path& at) {
  return Optional(dict, "cache_usage", out.cache_usage, at) &&
         Required(dict, "host", out.host, at) &&
         Optional(dict, "query_type", out.query_type, at) &&
         Optional(dict, "secure_dns_policy", out.secure_dns_policy, at) &&
         Optional(dict, "source", out.source, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallPreconnectSockets& out, Path& at) {
  return Required(dict, "sockets", out.sockets, at) &&
         Required(dict, "url", out.url, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallStoragePath& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallSetCodeCachePath& out, Path& at) {
  return Required(dict, "path", out.path, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallClearSharedDictionaryCache& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallClearSharedDictionaryCacheForIsolationKey& out, Path& at) {
  return Required(dict, "frame_origin", out.frame_origin, at) &&
         Required(dict, "top_frame_site", out.top_frame_site, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallGetSharedDictionaryInfo& out, Path& at) {
  return Required(dict, "frame_origin", out.frame_origin, at) &&
         Required(dict, "top_frame_site", out.top_frame_site, at);
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallGetSharedDictionaryUsageInfo& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallServiceWorkersWatch& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestSessionCallMethod& out, Path& at) {
  const std::string* tag = dict.FindString("method");
  if (!tag) {
    return at.Fail("has no string `method`");
  }
  if (*tag == "cookies_get") {
    return ReadFields(dict, out.emplace<RequestSessionCallCookiesGet>(), at);
  }
  if (*tag == "cookies_set") {
    return ReadFields(dict, out.emplace<RequestSessionCallCookiesSet>(), at);
  }
  if (*tag == "cookies_remove") {
    return ReadFields(dict, out.emplace<RequestSessionCallCookiesRemove>(), at);
  }
  if (*tag == "cookies_flush") {
    return ReadFields(dict, out.emplace<RequestSessionCallCookiesFlush>(), at);
  }
  if (*tag == "cookies_watch") {
    return ReadFields(dict, out.emplace<RequestSessionCallCookiesWatch>(), at);
  }
  if (*tag == "clear_storage_data") {
    return ReadFields(dict, out.emplace<RequestSessionCallClearStorageData>(), at);
  }
  if (*tag == "clear_cache") {
    return ReadFields(dict, out.emplace<RequestSessionCallClearCache>(), at);
  }
  if (*tag == "set_user_agent") {
    return ReadFields(dict, out.emplace<RequestSessionCallSetUserAgent>(), at);
  }
  if (*tag == "clear_data") {
    return ReadFields(dict, out.emplace<RequestSessionCallClearData>(), at);
  }
  if (*tag == "clear_auth_cache") {
    return ReadFields(dict, out.emplace<RequestSessionCallClearAuthCache>(), at);
  }
  if (*tag == "clear_code_caches") {
    return ReadFields(dict, out.emplace<RequestSessionCallClearCodeCaches>(), at);
  }
  if (*tag == "resolve_host") {
    return ReadFields(dict, out.emplace<RequestSessionCallResolveHost>(), at);
  }
  if (*tag == "preconnect_sockets") {
    return ReadFields(dict, out.emplace<RequestSessionCallPreconnectSockets>(), at);
  }
  if (*tag == "storage_path") {
    return ReadFields(dict, out.emplace<RequestSessionCallStoragePath>(), at);
  }
  if (*tag == "set_code_cache_path") {
    return ReadFields(dict, out.emplace<RequestSessionCallSetCodeCachePath>(), at);
  }
  if (*tag == "clear_shared_dictionary_cache") {
    return ReadFields(dict, out.emplace<RequestSessionCallClearSharedDictionaryCache>(), at);
  }
  if (*tag == "clear_shared_dictionary_cache_for_isolation_key") {
    return ReadFields(dict, out.emplace<RequestSessionCallClearSharedDictionaryCacheForIsolationKey>(), at);
  }
  if (*tag == "get_shared_dictionary_info") {
    return ReadFields(dict, out.emplace<RequestSessionCallGetSharedDictionaryInfo>(), at);
  }
  if (*tag == "get_shared_dictionary_usage_info") {
    return ReadFields(dict, out.emplace<RequestSessionCallGetSharedDictionaryUsageInfo>(), at);
  }
  if (*tag == "service_workers_watch") {
    return ReadFields(dict, out.emplace<RequestSessionCallServiceWorkersWatch>(), at);
  }
  return at.Fail(base::StrCat(
      {"has a `method` of `", *tag, "`, which this engine does not read"}));
}

bool ReadFields(const base::DictValue& dict, RequestSessionCall& out, Path& at) {
  return Required(dict, "call", out.call, at) &&
         Required(dict, "session", out.session, at) &&
         ReadFields(dict, out.method, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallReloadIgnoringCache& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestPageCallInsertCss& out, Path& at) {
  return Required(dict, "css", out.css, at) &&
         Required(dict, "user", out.user, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallRemoveInsertedCss& out, Path& at) {
  return Required(dict, "key", out.key, at) &&
         Required(dict, "user", out.user, at);
}

bool Read(const base::Value& value, RequestPageCallExecuteInIsolatedWorldScriptsItem& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallExecuteInIsolatedWorldScriptsItem& out, Path& at) {
  return Required(dict, "code", out.code, at) &&
         Optional(dict, "url", out.url, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallExecuteInIsolatedWorld& out, Path& at) {
  return Required(dict, "scripts", out.scripts, at) &&
         Required(dict, "user_gesture", out.user_gesture, at) &&
         Required(dict, "world", out.world, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallCopyImageAt& out, Path& at) {
  return Required(dict, "x", out.x, at) &&
         Required(dict, "y", out.y, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallCopyVideoFrameAt& out, Path& at) {
  return Required(dict, "x", out.x, at) &&
         Required(dict, "y", out.y, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallAdjustSelection& out, Path& at) {
  return Required(dict, "end", out.end, at) &&
         Required(dict, "start", out.start, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallSetCaretBrowsing& out, Path& at) {
  return Required(dict, "enabled", out.enabled, at);
}

bool Named(std::string_view name, WebRtcIpPolicy& out) {
  if (name == "default") {
    out = WebRtcIpPolicy::kDefault;
    return true;
  }
  if (name == "default_public_interface_only") {
    out = WebRtcIpPolicy::kDefaultPublicInterfaceOnly;
    return true;
  }
  if (name == "default_public_and_private_interfaces") {
    out = WebRtcIpPolicy::kDefaultPublicAndPrivateInterfaces;
    return true;
  }
  if (name == "disable_non_proxied_udp") {
    out = WebRtcIpPolicy::kDisableNonProxiedUdp;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, WebRtcIpPolicy& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no WebRtcIpPolicy"}));
}

bool ReadFields(const base::DictValue& dict, RequestPageCallSetWebrtcIpPolicy& out, Path& at) {
  return Required(dict, "policy", out.policy, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallSetIgnoreInput& out, Path& at) {
  return Required(dict, "ignore", out.ignore, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallSaveVideoFrameAt& out, Path& at) {
  return Required(dict, "x", out.x, at) &&
         Required(dict, "y", out.y, at);
}

bool Named(std::string_view name, ImageAnimationPolicy& out) {
  if (name == "animate") {
    out = ImageAnimationPolicy::kAnimate;
    return true;
  }
  if (name == "animate_once") {
    out = ImageAnimationPolicy::kAnimateOnce;
    return true;
  }
  if (name == "no_animation") {
    out = ImageAnimationPolicy::kNoAnimation;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, ImageAnimationPolicy& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no ImageAnimationPolicy"}));
}

bool ReadFields(const base::DictValue& dict, RequestPageCallSetImageAnimationPolicy& out, Path& at) {
  return Required(dict, "policy", out.policy, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallSetWebrtcUdpPortRange& out, Path& at) {
  return Required(dict, "max", out.max, at) &&
         Required(dict, "min", out.min, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallCrashRenderer& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestPageCallPrinters& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestPageCallDevtools& out, Path& at) {
  return Defaulted(dict, "debugger", out.debugger, at) &&
         Required(dict, "devtools_method", out.devtools_method, at) &&
         Required(dict, "params", out.params, at) &&
         Optional(dict, "session_id", out.session_id, at);
}

bool ReadFields(const base::DictValue& dict, RequestPageCallDebuggerAttach& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestPageCallDebuggerDetach& out, Path& at) {
  (void)dict;
  (void)out;
  (void)at;
  return true;
}

bool ReadFields(const base::DictValue& dict, RequestPageCallMethod& out, Path& at) {
  const std::string* tag = dict.FindString("method");
  if (!tag) {
    return at.Fail("has no string `method`");
  }
  if (*tag == "reload_ignoring_cache") {
    return ReadFields(dict, out.emplace<RequestPageCallReloadIgnoringCache>(), at);
  }
  if (*tag == "insert_css") {
    return ReadFields(dict, out.emplace<RequestPageCallInsertCss>(), at);
  }
  if (*tag == "remove_inserted_css") {
    return ReadFields(dict, out.emplace<RequestPageCallRemoveInsertedCss>(), at);
  }
  if (*tag == "execute_in_isolated_world") {
    return ReadFields(dict, out.emplace<RequestPageCallExecuteInIsolatedWorld>(), at);
  }
  if (*tag == "copy_image_at") {
    return ReadFields(dict, out.emplace<RequestPageCallCopyImageAt>(), at);
  }
  if (*tag == "copy_video_frame_at") {
    return ReadFields(dict, out.emplace<RequestPageCallCopyVideoFrameAt>(), at);
  }
  if (*tag == "adjust_selection") {
    return ReadFields(dict, out.emplace<RequestPageCallAdjustSelection>(), at);
  }
  if (*tag == "set_caret_browsing") {
    return ReadFields(dict, out.emplace<RequestPageCallSetCaretBrowsing>(), at);
  }
  if (*tag == "set_webrtc_ip_policy") {
    return ReadFields(dict, out.emplace<RequestPageCallSetWebrtcIpPolicy>(), at);
  }
  if (*tag == "set_ignore_input") {
    return ReadFields(dict, out.emplace<RequestPageCallSetIgnoreInput>(), at);
  }
  if (*tag == "save_video_frame_at") {
    return ReadFields(dict, out.emplace<RequestPageCallSaveVideoFrameAt>(), at);
  }
  if (*tag == "set_image_animation_policy") {
    return ReadFields(dict, out.emplace<RequestPageCallSetImageAnimationPolicy>(), at);
  }
  if (*tag == "set_webrtc_udp_port_range") {
    return ReadFields(dict, out.emplace<RequestPageCallSetWebrtcUdpPortRange>(), at);
  }
  if (*tag == "crash_renderer") {
    return ReadFields(dict, out.emplace<RequestPageCallCrashRenderer>(), at);
  }
  if (*tag == "printers") {
    return ReadFields(dict, out.emplace<RequestPageCallPrinters>(), at);
  }
  if (*tag == "devtools") {
    return ReadFields(dict, out.emplace<RequestPageCallDevtools>(), at);
  }
  if (*tag == "debugger_attach") {
    return ReadFields(dict, out.emplace<RequestPageCallDebuggerAttach>(), at);
  }
  if (*tag == "debugger_detach") {
    return ReadFields(dict, out.emplace<RequestPageCallDebuggerDetach>(), at);
  }
  return at.Fail(base::StrCat(
      {"has a `method` of `", *tag, "`, which this engine does not read"}));
}

bool ReadFields(const base::DictValue& dict, RequestPageCall& out, Path& at) {
  return Required(dict, "call", out.call, at) &&
         Required(dict, "window", out.window, at) &&
         ReadFields(dict, out.method, at);
}

bool ReadFields(const base::DictValue& dict, RequestListenInput& out, Path& at) {
  return Required(dict, "events", out.events, at) &&
         Required(dict, "keys", out.keys, at) &&
         Required(dict, "mouse", out.mouse, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestInputAnswer& out, Path& at) {
  return Required(dict, "ask", out.ask, at) &&
         Required(dict, "prevent", out.prevent, at) &&
         Required(dict, "window", out.window, at);
}

bool Named(std::string_view name, MouseButton& out) {
  if (name == "left") {
    out = MouseButton::kLeft;
    return true;
  }
  if (name == "middle") {
    out = MouseButton::kMiddle;
    return true;
  }
  if (name == "right") {
    out = MouseButton::kRight;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, MouseButton& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no MouseButton"}));
}

bool Named(std::string_view name, InputType& out) {
  if (name == "keyDown") {
    out = InputType::kKeyDown;
    return true;
  }
  if (name == "keyUp") {
    out = InputType::kKeyUp;
    return true;
  }
  if (name == "char") {
    out = InputType::kChar;
    return true;
  }
  if (name == "mouseDown") {
    out = InputType::kMouseDown;
    return true;
  }
  if (name == "mouseUp") {
    out = InputType::kMouseUp;
    return true;
  }
  if (name == "mouseMove") {
    out = InputType::kMouseMove;
    return true;
  }
  if (name == "mouseEnter") {
    out = InputType::kMouseEnter;
    return true;
  }
  if (name == "mouseLeave") {
    out = InputType::kMouseLeave;
    return true;
  }
  if (name == "contextMenu") {
    out = InputType::kContextMenu;
    return true;
  }
  if (name == "mouseWheel") {
    out = InputType::kMouseWheel;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, InputType& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no InputType"}));
}

bool Read(const base::Value& value, SyntheticInput& out, Path& at) {
  const base::DictValue* dict = value.GetIfDict();
  if (!dict) {
    return at.Fail("is not an object");
  }
  return ReadFields(*dict, out, at);
}

bool ReadFields(const base::DictValue& dict, SyntheticInput& out, Path& at) {
  return Optional(dict, "button", out.button, at) &&
         Optional(dict, "can_scroll", out.can_scroll, at) &&
         Optional(dict, "click_count", out.click_count, at) &&
         Optional(dict, "delta_x", out.delta_x, at) &&
         Optional(dict, "delta_y", out.delta_y, at) &&
         Optional(dict, "global_x", out.global_x, at) &&
         Optional(dict, "global_y", out.global_y, at) &&
         Optional(dict, "has_precise_scrolling_deltas", out.has_precise_scrolling_deltas, at) &&
         Optional(dict, "key_code", out.key_code, at) &&
         Optional(dict, "modifiers", out.modifiers, at) &&
         Optional(dict, "movement_x", out.movement_x, at) &&
         Optional(dict, "movement_y", out.movement_y, at) &&
         Required(dict, "type", out.type, at) &&
         Optional(dict, "wheel_ticks_x", out.wheel_ticks_x, at) &&
         Optional(dict, "wheel_ticks_y", out.wheel_ticks_y, at) &&
         Optional(dict, "x", out.x, at) &&
         Optional(dict, "y", out.y, at);
}

bool ReadFields(const base::DictValue& dict, RequestSendInputEvent& out, Path& at) {
  return Required(dict, "event", out.event, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetAudioMuted& out, Path& at) {
  return Required(dict, "muted", out.muted, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetIgnoreMenuShortcuts& out, Path& at) {
  return Required(dict, "ignore", out.ignore, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetBackgroundColor& out, Path& at) {
  return Required(dict, "color", out.color, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetZoomLevel& out, Path& at) {
  return Required(dict, "level", out.level, at) &&
         Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestEnablePreferredSizeMode& out, Path& at) {
  return Required(dict, "window", out.window, at);
}

bool ReadFields(const base::DictValue& dict, RequestSetPageUserAgent& out, Path& at) {
  return Required(dict, "user_agent", out.user_agent, at) &&
         Required(dict, "window", out.window, at);
}

bool Named(std::string_view name, LoginAction& out) {
  if (name == "sign_in") {
    out = LoginAction::kSignIn;
    return true;
  }
  if (name == "cancel") {
    out = LoginAction::kCancel;
    return true;
  }
  if (name == "default") {
    out = LoginAction::kDefault;
    return true;
  }
  return false;
}

bool Read(const base::Value& value, LoginAction& out, Path& at) {
  const std::string* name = value.GetIfString();
  if (!name) {
    return at.Fail("is not a string");
  }
  return Named(*name, out) ||
         at.Fail(base::StrCat(
             {"is `", *name, "`, which names no LoginAction"}));
}

bool ReadFields(const base::DictValue& dict, RequestLoginAnswer& out, Path& at) {
  return Required(dict, "action", out.action, at) &&
         Required(dict, "ask", out.ask, at) &&
         Optional(dict, "password", out.password, at) &&
         Optional(dict, "username", out.username, at);
}

bool ReadFields(const base::DictValue& dict, RequestCertificateAnswer& out, Path& at) {
  return Required(dict, "allow", out.allow, at) &&
         Required(dict, "ask", out.ask, at);
}

bool ReadFields(const base::DictValue& dict, RequestClientCertificateAnswer& out, Path& at) {
  return Required(dict, "ask", out.ask, at) &&
         Optional(dict, "certificate", out.certificate, at);
}

bool ReadFields(const base::DictValue& dict, Request& out, Path& at) {
  const std::string* tag = dict.FindString("type");
  if (!tag) {
    return at.Fail("has no string `type`");
  }
  if (*tag == "hello") {
    return ReadFields(dict, out.emplace<RequestHello>(), at);
  }
  if (*tag == "open_window") {
    return ReadFields(dict, out.emplace<RequestOpenWindow>(), at);
  }
  if (*tag == "window_open_answer") {
    return ReadFields(dict, out.emplace<RequestWindowOpenAnswer>(), at);
  }
  if (*tag == "set_views") {
    return ReadFields(dict, out.emplace<RequestSetViews>(), at);
  }
  if (*tag == "load_url") {
    return ReadFields(dict, out.emplace<RequestLoadUrl>(), at);
  }
  if (*tag == "focus_window") {
    return ReadFields(dict, out.emplace<RequestFocusWindow>(), at);
  }
  if (*tag == "go_to_index") {
    return ReadFields(dict, out.emplace<RequestGoToIndex>(), at);
  }
  if (*tag == "clear_history") {
    return ReadFields(dict, out.emplace<RequestClearHistory>(), at);
  }
  if (*tag == "remove_history_entry") {
    return ReadFields(dict, out.emplace<RequestRemoveHistoryEntry>(), at);
  }
  if (*tag == "navigation_listen") {
    return ReadFields(dict, out.emplace<RequestNavigationListen>(), at);
  }
  if (*tag == "navigation_answer") {
    return ReadFields(dict, out.emplace<RequestNavigationAnswer>(), at);
  }
  if (*tag == "unload_answer") {
    return ReadFields(dict, out.emplace<RequestUnloadAnswer>(), at);
  }
  if (*tag == "edit") {
    return ReadFields(dict, out.emplace<RequestEdit>(), at);
  }
  if (*tag == "replace") {
    return ReadFields(dict, out.emplace<RequestReplace>(), at);
  }
  if (*tag == "find_in_page") {
    return ReadFields(dict, out.emplace<RequestFindInPage>(), at);
  }
  if (*tag == "stop_find_in_page") {
    return ReadFields(dict, out.emplace<RequestStopFindInPage>(), at);
  }
  if (*tag == "set_title") {
    return ReadFields(dict, out.emplace<RequestSetTitle>(), at);
  }
  if (*tag == "set_hidden") {
    return ReadFields(dict, out.emplace<RequestSetHidden>(), at);
  }
  if (*tag == "set_user_agent_fallback") {
    return ReadFields(dict, out.emplace<RequestSetUserAgentFallback>(), at);
  }
  if (*tag == "set_window_state") {
    return ReadFields(dict, out.emplace<RequestSetWindowState>(), at);
  }
  if (*tag == "flash_frame") {
    return ReadFields(dict, out.emplace<RequestFlashFrame>(), at);
  }
  if (*tag == "set_ignore_mouse_events") {
    return ReadFields(dict, out.emplace<RequestSetIgnoreMouseEvents>(), at);
  }
  if (*tag == "set_shape") {
    return ReadFields(dict, out.emplace<RequestSetShape>(), at);
  }
  if (*tag == "close_popup_menu") {
    return ReadFields(dict, out.emplace<RequestClosePopupMenu>(), at);
  }
  if (*tag == "close_window") {
    return ReadFields(dict, out.emplace<RequestCloseWindow>(), at);
  }
  if (*tag == "destroy_window") {
    return ReadFields(dict, out.emplace<RequestDestroyWindow>(), at);
  }
  if (*tag == "set_menu_bar") {
    return ReadFields(dict, out.emplace<RequestSetMenuBar>(), at);
  }
  if (*tag == "popup_menu") {
    return ReadFields(dict, out.emplace<RequestPopupMenu>(), at);
  }
  if (*tag == "show_message_box") {
    return ReadFields(dict, out.emplace<RequestShowMessageBox>(), at);
  }
  if (*tag == "ipc_send") {
    return ReadFields(dict, out.emplace<RequestIpcSend>(), at);
  }
  if (*tag == "ipc_post") {
    return ReadFields(dict, out.emplace<RequestIpcPost>(), at);
  }
  if (*tag == "port_post") {
    return ReadFields(dict, out.emplace<RequestPortPost>(), at);
  }
  if (*tag == "port_close") {
    return ReadFields(dict, out.emplace<RequestPortClose>(), at);
  }
  if (*tag == "execute_javascript") {
    return ReadFields(dict, out.emplace<RequestExecuteJavascript>(), at);
  }
  if (*tag == "ipc_reply") {
    return ReadFields(dict, out.emplace<RequestIpcReply>(), at);
  }
  if (*tag == "handle_protocol") {
    return ReadFields(dict, out.emplace<RequestHandleProtocol>(), at);
  }
  if (*tag == "unhandle_protocol") {
    return ReadFields(dict, out.emplace<RequestUnhandleProtocol>(), at);
  }
  if (*tag == "protocol_response") {
    return ReadFields(dict, out.emplace<RequestProtocolResponse>(), at);
  }
  if (*tag == "protocol_data") {
    return ReadFields(dict, out.emplace<RequestProtocolData>(), at);
  }
  if (*tag == "protocol_end") {
    return ReadFields(dict, out.emplace<RequestProtocolEnd>(), at);
  }
  if (*tag == "web_request_listen") {
    return ReadFields(dict, out.emplace<RequestWebRequestListen>(), at);
  }
  if (*tag == "web_request_answer") {
    return ReadFields(dict, out.emplace<RequestWebRequestAnswer>(), at);
  }
  if (*tag == "permission_handler") {
    return ReadFields(dict, out.emplace<RequestPermissionHandler>(), at);
  }
  if (*tag == "permission_answer") {
    return ReadFields(dict, out.emplace<RequestPermissionAnswer>(), at);
  }
  if (*tag == "permission_check_handler") {
    return ReadFields(dict, out.emplace<RequestPermissionCheckHandler>(), at);
  }
  if (*tag == "permission_check_answers") {
    return ReadFields(dict, out.emplace<RequestPermissionCheckAnswers>(), at);
  }
  if (*tag == "download_answer") {
    return ReadFields(dict, out.emplace<RequestDownloadAnswer>(), at);
  }
  if (*tag == "download_control") {
    return ReadFields(dict, out.emplace<RequestDownloadControl>(), at);
  }
  if (*tag == "session_call") {
    return ReadFields(dict, out.emplace<RequestSessionCall>(), at);
  }
  if (*tag == "page_call") {
    return ReadFields(dict, out.emplace<RequestPageCall>(), at);
  }
  if (*tag == "listen_input") {
    return ReadFields(dict, out.emplace<RequestListenInput>(), at);
  }
  if (*tag == "input_answer") {
    return ReadFields(dict, out.emplace<RequestInputAnswer>(), at);
  }
  if (*tag == "send_input_event") {
    return ReadFields(dict, out.emplace<RequestSendInputEvent>(), at);
  }
  if (*tag == "set_audio_muted") {
    return ReadFields(dict, out.emplace<RequestSetAudioMuted>(), at);
  }
  if (*tag == "set_ignore_menu_shortcuts") {
    return ReadFields(dict, out.emplace<RequestSetIgnoreMenuShortcuts>(), at);
  }
  if (*tag == "set_background_color") {
    return ReadFields(dict, out.emplace<RequestSetBackgroundColor>(), at);
  }
  if (*tag == "set_zoom_level") {
    return ReadFields(dict, out.emplace<RequestSetZoomLevel>(), at);
  }
  if (*tag == "enable_preferred_size_mode") {
    return ReadFields(dict, out.emplace<RequestEnablePreferredSizeMode>(), at);
  }
  if (*tag == "set_page_user_agent") {
    return ReadFields(dict, out.emplace<RequestSetPageUserAgent>(), at);
  }
  if (*tag == "login_answer") {
    return ReadFields(dict, out.emplace<RequestLoginAnswer>(), at);
  }
  if (*tag == "certificate_answer") {
    return ReadFields(dict, out.emplace<RequestCertificateAnswer>(), at);
  }
  if (*tag == "client_certificate_answer") {
    return ReadFields(dict, out.emplace<RequestClientCertificateAnswer>(), at);
  }
  return at.Fail(base::StrCat(
      {"has a `type` of `", *tag, "`, which this engine does not read"}));
}

}  // namespace

base::expected<Request, std::string> ReadRequest(
    const base::DictValue& line) {
  Request read;
  Path at;
  if (!ReadFields(line, read, at)) {
    return base::unexpected(at.error());
  }
  return read;
}

std::string_view NameOf(WindowOpenAction value) {
  switch (value) {
    case WindowOpenAction::kAllow:
      return "allow";
    case WindowOpenAction::kDeny:
      return "deny";
  }
  NOTREACHED();
}

std::string_view NameOf(EditCommand value) {
  switch (value) {
    case EditCommand::kUndo:
      return "undo";
    case EditCommand::kRedo:
      return "redo";
    case EditCommand::kCut:
      return "cut";
    case EditCommand::kCopy:
      return "copy";
    case EditCommand::kPaste:
      return "paste";
    case EditCommand::kPasteAndMatchStyle:
      return "paste_and_match_style";
    case EditCommand::kDelete:
      return "delete";
    case EditCommand::kSelectAll:
      return "select_all";
    case EditCommand::kUnselect:
      return "unselect";
    case EditCommand::kCenterSelection:
      return "center_selection";
  }
  NOTREACHED();
}

std::string_view NameOf(StopFindAction value) {
  switch (value) {
    case StopFindAction::kClearSelection:
      return "clear_selection";
    case StopFindAction::kKeepSelection:
      return "keep_selection";
    case StopFindAction::kActivateSelection:
      return "activate_selection";
  }
  NOTREACHED();
}

std::string_view NameOf(MenuItemType value) {
  switch (value) {
    case MenuItemType::kNormal:
      return "normal";
    case MenuItemType::kSeparator:
      return "separator";
    case MenuItemType::kSubmenu:
      return "submenu";
    case MenuItemType::kCheckbox:
      return "checkbox";
    case MenuItemType::kRadio:
      return "radio";
  }
  NOTREACHED();
}

std::string_view NameOf(MessageBoxType value) {
  switch (value) {
    case MessageBoxType::kNone:
      return "none";
    case MessageBoxType::kInfo:
      return "info";
    case MessageBoxType::kError:
      return "error";
    case MessageBoxType::kQuestion:
      return "question";
    case MessageBoxType::kWarning:
      return "warning";
  }
  NOTREACHED();
}

std::string_view NameOf(WebRequestEvent value) {
  switch (value) {
    case WebRequestEvent::kBeforeRequest:
      return "before_request";
    case WebRequestEvent::kBeforeSendHeaders:
      return "before_send_headers";
    case WebRequestEvent::kSendHeaders:
      return "send_headers";
    case WebRequestEvent::kHeadersReceived:
      return "headers_received";
    case WebRequestEvent::kResponseStarted:
      return "response_started";
    case WebRequestEvent::kBeforeRedirect:
      return "before_redirect";
    case WebRequestEvent::kCompleted:
      return "completed";
    case WebRequestEvent::kErrorOccurred:
      return "error_occurred";
  }
  NOTREACHED();
}

std::string_view NameOf(DownloadAction value) {
  switch (value) {
    case DownloadAction::kPause:
      return "pause";
    case DownloadAction::kResume:
      return "resume";
    case DownloadAction::kCancel:
      return "cancel";
  }
  NOTREACHED();
}

std::string_view NameOf(CookieSameSite value) {
  switch (value) {
    case CookieSameSite::kUnspecified:
      return "unspecified";
    case CookieSameSite::kNoRestriction:
      return "no_restriction";
    case CookieSameSite::kLax:
      return "lax";
    case CookieSameSite::kStrict:
      return "strict";
  }
  NOTREACHED();
}

std::string_view NameOf(OriginMatchingMode value) {
  switch (value) {
    case OriginMatchingMode::kThirdPartiesIncluded:
      return "third-parties-included";
    case OriginMatchingMode::kOriginInAllContexts:
      return "origin-in-all-contexts";
  }
  NOTREACHED();
}

std::string_view NameOf(HostCacheUsage value) {
  switch (value) {
    case HostCacheUsage::kAllowed:
      return "allowed";
    case HostCacheUsage::kStaleAllowed:
      return "staleAllowed";
    case HostCacheUsage::kDisallowed:
      return "disallowed";
  }
  NOTREACHED();
}

std::string_view NameOf(DnsQueryType value) {
  switch (value) {
    case DnsQueryType::kA:
      return "A";
    case DnsQueryType::kAAAA:
      return "AAAA";
  }
  NOTREACHED();
}

std::string_view NameOf(SecureDnsPolicy value) {
  switch (value) {
    case SecureDnsPolicy::kAllow:
      return "allow";
    case SecureDnsPolicy::kDisable:
      return "disable";
  }
  NOTREACHED();
}

std::string_view NameOf(HostResolverSource value) {
  switch (value) {
    case HostResolverSource::kAny:
      return "any";
    case HostResolverSource::kSystem:
      return "system";
    case HostResolverSource::kDns:
      return "dns";
    case HostResolverSource::kMdns:
      return "mdns";
    case HostResolverSource::kLocalOnly:
      return "localOnly";
  }
  NOTREACHED();
}

std::string_view NameOf(WebRtcIpPolicy value) {
  switch (value) {
    case WebRtcIpPolicy::kDefault:
      return "default";
    case WebRtcIpPolicy::kDefaultPublicInterfaceOnly:
      return "default_public_interface_only";
    case WebRtcIpPolicy::kDefaultPublicAndPrivateInterfaces:
      return "default_public_and_private_interfaces";
    case WebRtcIpPolicy::kDisableNonProxiedUdp:
      return "disable_non_proxied_udp";
  }
  NOTREACHED();
}

std::string_view NameOf(ImageAnimationPolicy value) {
  switch (value) {
    case ImageAnimationPolicy::kAnimate:
      return "animate";
    case ImageAnimationPolicy::kAnimateOnce:
      return "animate_once";
    case ImageAnimationPolicy::kNoAnimation:
      return "no_animation";
  }
  NOTREACHED();
}

std::string_view NameOf(MouseButton value) {
  switch (value) {
    case MouseButton::kLeft:
      return "left";
    case MouseButton::kMiddle:
      return "middle";
    case MouseButton::kRight:
      return "right";
  }
  NOTREACHED();
}

std::string_view NameOf(InputType value) {
  switch (value) {
    case InputType::kKeyDown:
      return "keyDown";
    case InputType::kKeyUp:
      return "keyUp";
    case InputType::kChar:
      return "char";
    case InputType::kMouseDown:
      return "mouseDown";
    case InputType::kMouseUp:
      return "mouseUp";
    case InputType::kMouseMove:
      return "mouseMove";
    case InputType::kMouseEnter:
      return "mouseEnter";
    case InputType::kMouseLeave:
      return "mouseLeave";
    case InputType::kContextMenu:
      return "contextMenu";
    case InputType::kMouseWheel:
      return "mouseWheel";
  }
  NOTREACHED();
}

std::string_view NameOf(LoginAction value) {
  switch (value) {
    case LoginAction::kSignIn:
      return "sign_in";
    case LoginAction::kCancel:
      return "cancel";
    case LoginAction::kDefault:
      return "default";
  }
  NOTREACHED();
}

bool ReadsRequest(std::string_view type) {
  return type == "hello" ||
         type == "open_window" ||
         type == "window_open_answer" ||
         type == "set_views" ||
         type == "load_url" ||
         type == "focus_window" ||
         type == "go_to_index" ||
         type == "clear_history" ||
         type == "remove_history_entry" ||
         type == "navigation_listen" ||
         type == "navigation_answer" ||
         type == "unload_answer" ||
         type == "edit" ||
         type == "replace" ||
         type == "find_in_page" ||
         type == "stop_find_in_page" ||
         type == "set_title" ||
         type == "set_hidden" ||
         type == "set_user_agent_fallback" ||
         type == "set_window_state" ||
         type == "flash_frame" ||
         type == "set_ignore_mouse_events" ||
         type == "set_shape" ||
         type == "close_popup_menu" ||
         type == "close_window" ||
         type == "destroy_window" ||
         type == "set_menu_bar" ||
         type == "popup_menu" ||
         type == "show_message_box" ||
         type == "ipc_send" ||
         type == "ipc_post" ||
         type == "port_post" ||
         type == "port_close" ||
         type == "execute_javascript" ||
         type == "ipc_reply" ||
         type == "handle_protocol" ||
         type == "unhandle_protocol" ||
         type == "protocol_response" ||
         type == "protocol_data" ||
         type == "protocol_end" ||
         type == "web_request_listen" ||
         type == "web_request_answer" ||
         type == "permission_handler" ||
         type == "permission_answer" ||
         type == "permission_check_handler" ||
         type == "permission_check_answers" ||
         type == "download_answer" ||
         type == "download_control" ||
         type == "session_call" ||
         type == "page_call" ||
         type == "listen_input" ||
         type == "input_answer" ||
         type == "send_input_event" ||
         type == "set_audio_muted" ||
         type == "set_ignore_menu_shortcuts" ||
         type == "set_background_color" ||
         type == "set_zoom_level" ||
         type == "enable_preferred_size_mode" ||
         type == "set_page_user_agent" ||
         type == "login_answer" ||
         type == "certificate_answer" ||
         type == "client_certificate_answer";
}

}  // namespace domicile::electron_wire
