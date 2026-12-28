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
#include "url/origin.h"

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

// UrlsOf, each with an origin, as Electron's clearData takes them.
base::expected<std::vector<GURL>, std::string> OriginUrlsOf(
    std::string_view key,
    const std::optional<std::vector<std::string>>& strings) {
  ASSIGN_OR_RETURN(std::vector<GURL> urls, UrlsOf(key, strings));
  for (const GURL& url : urls) {
    if (url::Origin::Create(url).opaque()) {
      return base::unexpected(base::StrCat(
          {"\"", key, "\" holds \"", url.spec(), "\", which has no origin"}));
    }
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
  ASSIGN_OR_RETURN(clear.origins, OriginUrlsOf("origins", line.origins));
  ASSIGN_OR_RETURN(clear.exclude_origins,
                   OriginUrlsOf("exclude_origins", line.exclude_origins));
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
  // The network service ends on a URL that has no host to connect to.
  if (!url.SchemeIsHTTPOrHTTPS()) {
    return base::unexpected("\"url\" must be an http or https URL");
  }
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

electron_wire::RunningServiceWorker WireWorkerOf(
    const ElectronRunningServiceWorker& worker) {
  return {.render_process_id = worker.render_process_id,
          .scope = worker.scope.spec(),
          .script_url = worker.script_url.spec(),
          .version_id = worker.version_id};
}

std::string Line(const base::DictValue& line) {
  std::string text;
  // A change holds strings and numbers: a write failure is a bug.
  CHECK(base::JSONWriter::Write(line, &text));
  text.push_back('\n');
  return text;
}

std::string LineOf(std::string_view session,
                   const ElectronServiceWorkerStatus& status) {
  electron_wire::EventServiceWorkerRunningStatus line{
      .running_status = status.running_status,
      .session = std::string(session),
      .version_id = status.version_id};
  if (status.worker.has_value()) {
    line.worker = WireWorkerOf(*status.worker);
  }
  return Line(electron_wire::WriteLine(line));
}

std::string LineOf(std::string_view session,
                   const ElectronServiceWorkerRegistered& registered) {
  return Line(electron_wire::WriteLine(
      electron_wire::EventServiceWorkerRegistrationCompleted{
          .scope = registered.scope.spec(), .session = std::string(session)}));
}

std::string LineOf(std::string_view session,
                   const ElectronServiceWorkerConsole& console) {
  return Line(
      electron_wire::WriteLine(electron_wire::EventServiceWorkerConsoleMessage{
          .level = console.level,
          .line_number = console.line_number,
          .message = console.message,
          .session = std::string(session),
          .source = console.source,
          .source_url = console.source_url.spec(),
          .version_id = console.version_id}));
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
    // The worker as a running_status line says it, so the result and the
    // events say a worker alike.
    base::DictValue line =
        electron_wire::WriteLine(electron_wire::EventServiceWorkerRunningStatus{
            .running_status =
                electron_wire::ServiceWorkerRunningStatus::kRunning,
            .worker = WireWorkerOf(worker)});
    list.Append(std::move(*line.FindDict("worker")));
  }
  return base::Value(std::move(list));
}

std::string ElectronServiceWorkerChanged(
    std::string_view session,
    const ElectronServiceWorkerChange& change) {
  return std::visit(
      [session](const auto& held) { return LineOf(session, held); }, change);
}

}  // namespace domicile
