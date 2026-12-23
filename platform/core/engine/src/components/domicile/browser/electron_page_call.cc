// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/electron_page_call.h"

#include <algorithm>
#include <array>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include "base/check.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "components/domicile/common/domicile_scheme.h"
#include "components/domicile/common/electron_events.h"
#include "url/gurl.h"
#include "url/url_constants.h"

namespace domicile {
namespace {

// The highest UDP port.
constexpr int kMostPort = 65535;

// Chrome's own pages and DevTools', which no Electron page shows.
constexpr std::array<std::string_view, 3> kChromeSchemes = {
    "chrome", "chrome-untrusted", "devtools"};

using Method = base::expected<ElectronPageMethod, std::string>;

Method Of(electron_wire::RequestPageCallReloadIgnoringCache) {
  return ElectronReloadIgnoringCache{};
}

Method Of(electron_wire::RequestPageCallInsertCss line) {
  return ElectronInsertCss{.css = std::move(line.css), .user = line.user};
}

Method Of(electron_wire::RequestPageCallRemoveInsertedCss line) {
  return ElectronRemoveInsertedCss{.key = std::move(line.key),
                                   .user = line.user};
}

Method Of(electron_wire::RequestPageCallExecuteInIsolatedWorld line) {
  if (line.world < 0 || line.world > kElectronMostWorlds) {
    return base::unexpected(
        base::StrCat({"\"world\" must be from 0 to ",
                      base::NumberToString(kElectronMostWorlds)}));
  } else if (line.scripts.empty()) {
    return base::unexpected("\"scripts\" must be a list of scripts");
  }
  ElectronExecuteInIsolatedWorld execute{.world = line.world,
                                         .user_gesture = line.user_gesture};
  for (auto& script : line.scripts) {
    execute.scripts.push_back({.code = std::move(script.code),
                               .url = std::move(script.url).value_or("")});
  }
  return execute;
}

Method Of(electron_wire::RequestPageCallCopyImageAt line) {
  return ElectronCopyImageAt{.x = line.x, .y = line.y};
}

Method Of(electron_wire::RequestPageCallCopyVideoFrameAt line) {
  return ElectronCopyVideoFrameAt{.x = line.x, .y = line.y};
}

Method Of(electron_wire::RequestPageCallAdjustSelection line) {
  return ElectronAdjustSelection{.start = line.start, .end = line.end};
}

Method Of(electron_wire::RequestPageCallSetCaretBrowsing line) {
  return ElectronSetCaretBrowsing{.enabled = line.enabled};
}

Method Of(electron_wire::RequestPageCallSetWebrtcIpPolicy line) {
  return ElectronSetWebRtcIpPolicy{.policy = line.policy};
}

Method Of(electron_wire::RequestPageCallSetIgnoreInput line) {
  return ElectronSetIgnoreInput{.ignore = line.ignore};
}

Method Of(electron_wire::RequestPageCallSaveVideoFrameAt line) {
  return ElectronSaveVideoFrameAt{.x = line.x, .y = line.y};
}

Method Of(electron_wire::RequestPageCallSetImageAnimationPolicy line) {
  return ElectronSetImageAnimationPolicy{.policy = line.policy};
}

Method Of(electron_wire::RequestPageCallSetWebrtcUdpPortRange line) {
  if (line.min < 0 || line.max > kMostPort || line.min > line.max ||
      (line.min == 0 && line.max != 0)) {
    return base::unexpected(
        "\"min\" and \"max\" must be ports from 1 to 65535, the least "
        "first, or both 0");
  }
  return ElectronSetWebRtcUdpPortRange{.min = line.min, .max = line.max};
}

Method Of(electron_wire::RequestPageCallCrashRenderer) {
  return ElectronCrashRenderer{};
}

Method Of(electron_wire::RequestPageCallPrinters) {
  return ElectronGetPrinters{};
}

Method Of(electron_wire::RequestPageCallDevtools line) {
  // In Electron the browser is the app. Here it is the desktop, which these
  // could close, crash or change for every window.
  if (line.devtools_method.starts_with("Browser.") &&
      line.devtools_method != "Browser.getVersion") {
    return base::unexpected(base::StrCat(
        {line.devtools_method, " would act on the desktop, not the app"}));
  }
  // A method names a target the client attached to by `session_id`, rather than
  // go to it in a message these carry.
  if (line.devtools_method == "Target.sendMessageToTarget" ||
      line.devtools_method == "Target.exposeDevToolsProtocol") {
    return base::unexpected(base::StrCat(
        {line.devtools_method,
         " is not supported; attach with \"flatten\" and pass a session id"}));
  }
  return ElectronDevToolsMethod{
      .method = std::move(line.devtools_method),
      .params = std::move(line.params),
      .debugger = line.debugger,
      .session_id = std::move(line.session_id).value_or("")};
}

Method Of(electron_wire::RequestPageCallDebuggerAttach) {
  return ElectronAttachDebugger{};
}

Method Of(electron_wire::RequestPageCallDebuggerDetach) {
  return ElectronDetachDebugger{};
}

// The number of the method `json`, a DevTools message, answers, read from its
// start, where DevTools writes it; none for an event.
std::optional<int> AnsweredId(std::string_view json) {
  constexpr std::string_view kStart = R"({"id":)";
  if (!json.starts_with(kStart)) {
    return std::nullopt;
  }
  json.remove_prefix(kStart.size());
  int id = 0;
  if (!base::StringToInt(json.substr(0, json.find(',')), &id)) {
    return std::nullopt;
  }
  return id;
}

std::string Line(base::DictValue event) {
  std::string line;
  // The engine's own values, which JSON carries.
  CHECK(base::JSONWriter::Write(event, &line));
  line.push_back('\n');
  return line;
}

}  // namespace

base::expected<ElectronPageMethod, std::string> ElectronPageMethodOf(
    electron_wire::RequestPageCallMethod method) {
  return std::visit([](auto& line) { return Of(std::move(line)); }, method);
}

std::string ElectronPageResult(
    int window,
    int call,
    const base::expected<base::Value, std::string>& result) {
  electron_wire::EventPageResult event{.call = call, .window = window};
  if (!result.has_value()) {
    event.error = result.error();
    return Line(electron_wire::WriteLine(event));
  }
  event.result = result->Clone();
  std::string line;
  if (base::JSONWriter::Write(electron_wire::WriteLine(event), &line)) {
    line.push_back('\n');
    return line;
  }
  // A script's result JSON can't carry is the page's to fix, as Electron's
  // structured clone refuses what it can't carry.
  event.result.reset();
  event.error = "the result can't be carried to the app";
  return Line(electron_wire::WriteLine(event));
}

std::optional<std::variant<ElectronDevToolsAnswer, ElectronDevToolsMessage>>
ElectronDevToolsSaid(std::string_view json, bool debugger) {
  std::optional<base::DictValue> parsed = base::JSONReader::ReadDict(
      json, base::JSON_PARSE_RFC | base::JSON_REPLACE_INVALID_CHARACTERS);
  if (!parsed.has_value()) {
    const std::optional<int> id = AnsweredId(json);
    if (!id.has_value()) {
      return std::nullopt;
    }
    return ElectronDevToolsAnswer{
        .id = *id,
        .result = base::unexpected("the DevTools answer nests too deep")};
  }
  if (const std::optional<int> id = parsed->FindInt("id")) {
    if (const base::DictValue* error = parsed->FindDict("error")) {
      const std::string* why = error->FindString("message");
      return ElectronDevToolsAnswer{
          .id = *id,
          .result = base::unexpected(
              why ? *why : std::string("the DevTools method failed"))};
    }
    base::DictValue* result = parsed->FindDict("result");
    return ElectronDevToolsAnswer{
        .id = *id,
        .result = base::Value(result ? std::move(*result) : base::DictValue())};
  }
  // An event, which DevTools always names; one with no parameters may leave
  // them out.
  std::string* method = parsed->FindString("method");
  base::DictValue* params = parsed->FindDict("params");
  const std::string* session = parsed->FindString("sessionId");
  CHECK(method != nullptr) << "DevTools sent an event with no method";
  return ElectronDevToolsMessage{
      .method = std::move(*method),
      .params = params ? std::move(*params) : base::DictValue(),
      .debugger = debugger,
      .session_id = session ? *session : std::string()};
}

std::string ElectronDevToolsEvent(int window, ElectronDevToolsMessage event) {
  return Line(electron_wire::WriteLine(electron_wire::EventDevtoolsEvent{
      .debugger = event.debugger ? std::optional(true) : std::nullopt,
      .method = std::move(event.method),
      .params = std::move(event.params),
      .session_id = event.session_id.empty()
                        ? std::nullopt
                        : std::optional(std::move(event.session_id)),
      .window = window}));
}

std::string ElectronDebuggerDetached(int window, std::string_view reason) {
  return Line(electron_wire::WriteLine(electron_wire::EventDebuggerDetached{
      .reason = std::string(reason), .window = window}));
}

bool ElectronDevToolsMayAttachTo(const GURL& url, bool is_webui) {
  if (url.SchemeIs(url::kViewSourceScheme)) {
    return ElectronDevToolsMayAttachTo(GURL(url.GetContent()), is_webui);
  }
  return !is_webui && !url.SchemeIs(kDomicileScheme) &&
         std::ranges::none_of(kChromeSchemes, [&](std::string_view scheme) {
           return url.SchemeIs(scheme);
         });
}

}  // namespace domicile
