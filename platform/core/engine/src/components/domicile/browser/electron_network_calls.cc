// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/electron_network_calls.h"

#include <algorithm>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include "base/check.h"
#include "base/files/file_path.h"
#include "base/json/json_writer.h"
#include "base/strings/strcat.h"
#include "base/types/expected.h"
#include "base/types/expected_macros.h"
#include "base/values.h"
#include "url/gurl.h"

namespace domicile {
namespace {

constexpr std::string_view kDataTypes[] = {
    "backgroundFetch", "cache",          "cookies",
    "downloads",       "fileSystems",    "indexedDB",
    "localStorage",    "serviceWorkers", "webSQL"};

using Call = base::expected<ElectronNetworkCall, std::string>;

base::expected<std::vector<GURL>, std::string> UrlsOf(
    std::string_view key,
    const std::optional<std::vector<std::string>>& strings) {
  std::vector<GURL> urls;
  for (const std::string& each : strings.value_or(std::vector<std::string>())) {
    GURL url(each);
    if (!url.is_valid()) {
      return base::unexpected(
          base::StrCat({"\"", key, "\" holds \"", each, "\", not a URL"}));
    }
    urls.push_back(std::move(url));
  }
  return urls;
}

base::expected<GURL, std::string> UrlOf(std::string_view key,
                                        const std::string& text) {
  GURL url(text);
  if (!url.is_valid()) {
    return base::unexpected(base::StrCat({"\"", key, "\" must be a URL"}));
  }
  return url;
}

// The name of `value`, or `fallback` when it is left out.
template <typename Enum>
std::string NameOr(const std::optional<Enum>& value,
                   std::string_view fallback) {
  return std::string(value.has_value() ? electron_wire::NameOf(*value)
                                       : fallback);
}

template <typename Line>
base::expected<ElectronSharedDictionaryKey, std::string> KeyOf(
    const Line& line) {
  ASSIGN_OR_RETURN(GURL frame_origin, UrlOf("frame_origin", line.frame_origin));
  ASSIGN_OR_RETURN(GURL top_frame_site,
                   UrlOf("top_frame_site", line.top_frame_site));
  return ElectronSharedDictionaryKey{
      .frame_origin = std::move(frame_origin),
      .top_frame_site = std::move(top_frame_site)};
}

Call Of(const electron_wire::RequestSessionCallClearData& line) {
  ElectronClearData clear;
  for (const std::string& type :
       line.data_types.value_or(std::vector<std::string>())) {
    if (std::ranges::find(kDataTypes, type) == std::end(kDataTypes)) {
      return base::unexpected(
          base::StrCat({"\"", type, "\" is not a type clearData knows"}));
    }
    clear.data_types.insert(type);
  }
  ASSIGN_OR_RETURN(clear.origins, UrlsOf("origins", line.origins));
  ASSIGN_OR_RETURN(clear.exclude_origins,
                   UrlsOf("exclude_origins", line.exclude_origins));
  if (!clear.origins.empty() && !clear.exclude_origins.empty()) {
    return base::unexpected(
        "clearData takes \"origins\" or \"exclude_origins\", not both");
  }
  clear.avoid_closing_connections = line.avoid_closing_connections;
  clear.origin_in_all_contexts =
      line.origin_matching_mode ==
      electron_wire::OriginMatchingMode::kOriginInAllContexts;
  return clear;
}

Call Of(const electron_wire::RequestSessionCallClearAuthCache&) {
  return ElectronClearAuthCache{};
}

Call Of(const electron_wire::RequestSessionCallClearCodeCaches& line) {
  ASSIGN_OR_RETURN(std::vector<GURL> urls, UrlsOf("urls", line.urls));
  return ElectronClearCodeCaches{.urls =
                                     std::set<GURL>(urls.begin(), urls.end())};
}

Call Of(const electron_wire::RequestSessionCallResolveHost& line) {
  if (line.host.empty()) {
    return base::unexpected("\"host\" must be a host name");
  }
  return ElectronResolveHost{
      .host = line.host,
      .query_type = NameOr(line.query_type, ""),
      .source = NameOr(line.source, "any"),
      .cache_usage = NameOr(line.cache_usage, "allowed"),
      .secure_dns_policy = NameOr(line.secure_dns_policy, "allow")};
}

Call Of(const electron_wire::RequestSessionCallPreconnectSockets& line) {
  ASSIGN_OR_RETURN(GURL url, UrlOf("url", line.url));
  if (line.sockets < 1 || line.sockets > 6) {
    return base::unexpected("\"sockets\" must be a whole number from 1 to 6");
  }
  return ElectronPreconnect{.url = std::move(url), .sockets = line.sockets};
}

Call Of(const electron_wire::RequestSessionCallStoragePath&) {
  return ElectronStoragePath{};
}

Call Of(const electron_wire::RequestSessionCallSetCodeCachePath& line) {
  if (!base::FilePath(line.path).IsAbsolute()) {
    return base::unexpected("\"path\" must be an absolute path");
  }
  return ElectronSetCodeCachePath{.path = base::FilePath(line.path)};
}

Call Of(const electron_wire::RequestSessionCallClearSharedDictionaryCache&) {
  return ElectronClearSharedDictionaries{};
}

Call Of(const electron_wire::
            RequestSessionCallClearSharedDictionaryCacheForIsolationKey& line) {
  ASSIGN_OR_RETURN(ElectronSharedDictionaryKey key, KeyOf(line));
  return ElectronClearSharedDictionaries{.key = std::move(key)};
}

Call Of(const electron_wire::RequestSessionCallGetSharedDictionaryInfo& line) {
  ASSIGN_OR_RETURN(ElectronSharedDictionaryKey key, KeyOf(line));
  return ElectronGetSharedDictionaryInfo{.key = std::move(key)};
}

Call Of(const electron_wire::RequestSessionCallGetSharedDictionaryUsageInfo&) {
  return ElectronGetSharedDictionaryUsage{};
}

base::DictValue WorkerValue(const ElectronRunningServiceWorker& worker) {
  return base::DictValue()
      .Set("version_id", static_cast<double>(worker.version_id))
      .Set("scope", worker.scope.spec())
      .Set("script_url", worker.script_url.spec())
      .Set("render_process_id", worker.render_process_id);
}

}  // namespace

std::vector<ElectronRunningServiceWorker> ElectronServiceWorkerWatch::Running()
    const {
  return {};
}

std::optional<base::expected<ElectronNetworkCall, std::string>>
ElectronNetworkCallOf(electron_wire::RequestSessionCallMethod method) {
  return std::visit(
      [](const auto& line) -> std::optional<Call> {
        if constexpr (requires { Of(line); }) {
          return Of(line);
        } else {
          return std::nullopt;
        }
      },
      method);
}

base::Value ElectronRunningServiceWorkersValue(
    const std::vector<ElectronRunningServiceWorker>& workers) {
  base::ListValue list;
  for (const ElectronRunningServiceWorker& worker : workers) {
    list.Append(WorkerValue(worker));
  }
  return base::Value(std::move(list));
}

std::string ElectronServiceWorkerChanged(
    std::string_view session,
    const ElectronServiceWorkerChange& change) {
  base::DictValue line;
  line.Set("type", "service_worker");
  line.Set("session", session);
  if (const auto* status = std::get_if<ElectronServiceWorkerStatus>(&change)) {
    line.Set("event", "running_status");
    line.Set("version_id", static_cast<double>(status->version_id));
    line.Set("running_status", status->running_status);
    if (status->worker.has_value()) {
      line.Set("worker", WorkerValue(*status->worker));
    }
  } else if (const auto* registered =
                 std::get_if<ElectronServiceWorkerRegistered>(&change)) {
    line.Set("event", "registration_completed");
    line.Set("scope", registered->scope.spec());
  } else {
    const auto& console = std::get<ElectronServiceWorkerConsole>(change);
    line.Set("event", "console_message");
    line.Set("version_id", static_cast<double>(console.version_id));
    line.Set("message", console.message);
    line.Set("source", console.source);
    line.Set("level", console.level);
    line.Set("source_url", console.source_url.spec());
    line.Set("line_number", console.line_number);
  }
  std::string text;
  // A change holds strings and numbers: a write failure is a bug.
  CHECK(base::JSONWriter::Write(line, &text));
  text.push_back('\n');
  return text;
}

}  // namespace domicile
