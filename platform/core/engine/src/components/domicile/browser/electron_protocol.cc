// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/electron_protocol.h"

#include <algorithm>
#include <array>
#include <cstddef>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/base64.h"
#include "base/check.h"
#include "base/check_op.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/no_destructor.h"
#include "base/notreached.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/types/expected.h"
#include "base/types/expected_macros.h"
#include "base/values.h"
#include "net/http/http_util.h"
#include "url/gurl.h"
#include "url/origin.h"
#include "url/url_constants.h"

namespace domicile {
namespace {

// A JavaScript string may hold half of a surrogate pair, which JSON.stringify
// escapes and only this reads, as U+FFFD.
constexpr int kScriptJson =
    base::JSON_PARSE_RFC | base::JSON_REPLACE_INVALID_CHARACTERS;

// base's reader and writer both stop one container short of 200. A page's
// value goes one deeper in the event that carries it, so it is read one short
// of that.
constexpr size_t kPageMaxDepth = 199;

std::string Line(base::DictValue event) {
  std::string line;
  // Events hold strings, small integers and values that came from JSON, the
  // page's (ElectronPageJson) or the app's, so a write failure is a bug.
  CHECK(base::JSONWriter::Write(event, &line));
  line.push_back('\n');
  return line;
}

// Whether `type` names a line read as one of `Lines`.
template <typename... Lines>
bool IsLineOf(std::string_view type) {
  return ((type == electron_wire::kTypeOf<Lines>) || ...);
}

// `event`'s line, as its generated writer writes it.
template <typename Wire>
std::string LineOf(const Wire& event) {
  return Line(electron_wire::WriteLine(event));
}

// `list`'s values, for a line that holds a page's structured clone.
std::vector<base::Value> ValuesOf(const base::ListValue& list) {
  std::vector<base::Value> values;
  values.reserve(list.size());
  for (const base::Value& value : list) {
    values.push_back(value.Clone());
  }
  return values;
}

base::expected<ElectronWindow, std::string> WindowIn(
    const base::DictValue& request) {
  const std::optional<int> window = request.FindInt("window");
  if (!window.has_value() || *window < 1) {
    return base::unexpected("\"window\" must be a whole number from 1");
  } else {
    return *window;
  }
}

base::expected<ElectronRequest, ElectronRefusal> Refuse(
    std::string why,
    std::optional<ElectronWindow> window = std::nullopt) {
  return base::unexpected(
      ElectronRefusal{.why = std::move(why), .window = window});
}

base::expected<ElectronRequest, ElectronRefusal> RefuseRequest(std::string why,
                                                               int request) {
  return base::unexpected(
      ElectronRefusal{.why = std::move(why), .request = request});
}

// `headers` as the wire's [name, value] pairs.
std::vector<std::array<std::string, 2>> PairsOf(
    const ElectronHeaders& headers) {
  std::vector<std::array<std::string, 2>> pairs;
  pairs.reserve(headers.size());
  for (const auto& [name, value] : headers) {
    pairs.push_back({name, value});
  }
  return pairs;
}

// The wire's [name, value] pairs as headers, or why one is no header.
base::expected<ElectronHeaders, std::string> HeadersOf(
    std::vector<std::array<std::string, 2>> pairs) {
  ElectronHeaders headers;
  headers.reserve(pairs.size());
  for (auto& [name, value] : pairs) {
    if (!net::HttpUtil::IsValidHeaderName(name)) {
      return base::unexpected(
          base::StrCat({"\"", name, "\" is not a header name"}));
    } else if (!net::HttpUtil::IsValidHeaderValue(value)) {
      return base::unexpected(base::StrCat(
          {"header ", name, " has a value no response can carry"}));
    }
    headers.emplace_back(std::move(name), std::move(value));
  }
  return base::ok(std::move(headers));
}

constexpr std::string_view kElectronStorages[] = {
    "cookies",     "filesystem", "indexdb",        "localstorage",
    "shadercache", "websql",     "serviceworkers", "cachestorage",
};

}  // namespace

base::expected<WebViewPartition, std::string> ElectronSessionPartition(
    const WebViewPartition& app,
    std::string_view session) {
  base::expected<std::optional<WebViewPartition>, std::string> parsed =
      ParseWebViewPartition(session);
  if (!parsed.has_value()) {
    return base::unexpected(std::move(parsed.error()));
  } else if (!parsed->has_value()) {
    return app;
  }
  // ":" keeps a session's name apart from the app's own and from any other
  // app's, whose names never hold one.
  return WebViewPartition{
      .name = base::StrCat({app.name, ":", (*parsed)->name}),
      .persist = (*parsed)->persist};
}

bool IsElectronPortName(std::string_view name) {
  // Short enough that no count reaches it, and a name is never a number
  // that overflows anything that reads it.
  return name.size() >= 2 && name.size() <= 16 &&
         (name[0] == 'm' || name[0] == 'r') &&
         std::ranges::all_of(name.substr(1), base::IsAsciiDigit<char>);
}

namespace {

// What a read line asks, or why it is no request: the checks the schema
// can't say, and the engine's own types, one overload a line.
using Read = base::expected<ElectronRequest, ElectronRefusal>;

// `text` as the address of a page an app window may open.
base::expected<GURL, std::string> UrlFrom(const std::string& text) {
  GURL url(text);
  if (!url.is_valid()) {
    return base::unexpected(base::StrCat({text, " is not a URL"}));
  } else if (!IsElectronHandleableScheme(url.scheme()) &&
             !IsElectronEnginePage(url)) {
    // Whether the app's session serves the scheme is the app's to say; a
    // scheme no app may handle never opens.
    return base::unexpected(
        base::StrCat({url.scheme(), ": URLs do not open in an app window"}));
  } else {
    return url;
  }
}

Read Convert(electron_wire::RequestHello hello) {
  if (hello.version != kElectronProtocolVersion) {
    return Refuse(
        base::StrCat({"this engine speaks version ",
                      base::NumberToString(kElectronProtocolVersion)}));
  } else if (hello.app_id.empty()) {
    return Refuse("\"app_id\" must be a string that is not empty");
  }
  base::expected<std::optional<WebViewPartition>, std::string> partition =
      ParseWebViewPartition(hello.partition);
  if (!partition.has_value()) {
    return Refuse(std::move(partition.error()));
  } else if (!partition->has_value()) {
    return Refuse("an app cannot use the profile's own partition");
  } else if (hello.electron_version.empty()) {
    return Refuse(
        "\"electron_version\" must be a string that is not empty: the "
        "Electron the app's pages are told they run on");
  } else if (!base::FilePath(hello.resources_path).IsAbsolute()) {
    return Refuse("\"resources_path\" must be an absolute path");
  }
  return ElectronHello{.app_id = std::move(hello.app_id),
                       .partition = std::move(**partition),
                       .electron_version = std::move(hello.electron_version),
                       .resources_path = std::move(hello.resources_path)};
}

base::expected<ElectronNode, std::string> NodeOf(electron_wire::Node node) {
  std::vector<std::string> preloads =
      std::move(node.preloads).value_or(std::vector<std::string>());
  if (!std::ranges::all_of(preloads, [](const std::string& preload) {
        return base::FilePath(preload).IsAbsolute();
      })) {
    return base::unexpected(
        "\"node\"'s \"preloads\" must be absolute paths");
  }
  ElectronNode made{.preloads = std::move(preloads),
                    .integration = node.integration,
                    .context_isolation = node.context_isolation,
                    .app_path = std::move(node.app_path)};
  if (node.env.has_value()) {
    for (auto& [name, value] : *node.env) {
      made.env.emplace_back(name, std::move(value));
    }
  }
  return made;
}

// The history an open_window's page opens with, in which it shows `url`.
base::expected<ElectronHistory, std::string> HistoryOf(
    electron_wire::History history,
    const GURL& url) {
  if (history.entries.empty()) {
    return base::unexpected("\"history\" must have an entry");
  }
  ElectronHistory made{.index = history.index};
  for (electron_wire::HistoryEntry& entry : history.entries) {
    ASSIGN_OR_RETURN(GURL entry_url, UrlFrom(entry.url));
    made.entries.push_back(
        {.url = std::move(entry_url), .title = std::move(entry.title)});
  }
  if (made.index < 0 || made.index >= static_cast<int>(made.entries.size())) {
    return base::unexpected(
        "\"history\"'s \"index\" must be one of its entries");
  } else if (made.entries[made.index].url != url) {
    return base::unexpected(
        "\"url\" must be the address of the history's entry \"index\"");
  }
  return made;
}

// The page `line` opens, for window `window` at `url`: an open_window's, or a
// window_open_answer's that allows the window.
template <typename Line>
Read OpenWindowOf(Line& line, ElectronWindow window, GURL url) {
  std::optional<ElectronNode> node;
  if (line.node.has_value()) {
    base::expected<ElectronNode, std::string> made =
        NodeOf(std::move(*line.node));
    if (!made.has_value()) {
      return Refuse(std::move(made.error()), window);
    }
    node = std::move(*made);
  }
  if (node.has_value() && line.preload.has_value()) {
    return Refuse(
        "a page with Node.js loads its preload from a file, "
        "\"node\"'s \"preload\", not from \"preload\"",
        window);
  } else if (node.has_value() && !line.context_isolation) {
    return Refuse(
        "a page with Node.js has its context isolation in \"node\"'s "
        "\"context_isolation\"",
        window);
  } else if (line.view && (line.title.has_value() || line.hidden)) {
    return Refuse(
        "a view has no title or hidden of its own: its window has them",
        window);
  }
  return ElectronOpenWindow{
      .window = window,
      .url = std::move(url),
      .preload = std::move(line.preload).value_or(""),
      .context_isolation = line.context_isolation,
      .node = std::move(node),
      .arguments =
          std::move(line.arguments).value_or(std::vector<std::string>()),
      .session = std::move(line.session).value_or(""),
      .view = line.view,
      .title = std::move(line.title).value_or(""),
      .hidden = line.hidden,
      .user_agent = std::move(line.user_agent).value_or(""),
      .web_security = line.web_security};
}

Read Convert(electron_wire::RequestOpenWindow line) {
  base::expected<GURL, std::string> url = UrlFrom(line.url);
  if (!url.has_value()) {
    return Refuse(std::move(url.error()), line.window);
  }
  std::optional<ElectronHistory> history;
  if (line.history.has_value()) {
    base::expected<ElectronHistory, std::string> made =
        HistoryOf(std::move(*line.history), *url);
    if (!made.has_value()) {
      return Refuse(std::move(made.error()), line.window);
    }
    history = std::move(*made);
  }
  Read open = OpenWindowOf(line, line.window, std::move(*url));
  if (open.has_value()) {
    std::get<ElectronOpenWindow>(*open).history = std::move(history);
  }
  return open;
}

// An `ask` the engine numbered, from 1.
bool IsAsk(int ask) {
  return ask >= 1;
}

constexpr char kNotAsk[] = "\"ask\" must be a whole number from 1";

// The app's answer to window_open `ask`. An allowed window opens at the
// address the page asked for, so the answer names none.
Read Convert(electron_wire::RequestWindowOpenAnswer line) {
  if (!IsAsk(line.ask)) {
    return Refuse(kNotAsk);
  } else if (line.action == electron_wire::WindowOpenAction::kDeny) {
    return ElectronWindowOpenAnswer{.ask = line.ask};
  } else if (!line.window.has_value() || *line.window < 1) {
    return Refuse("\"window\" must be a whole number from 1");
  } else if (line.view) {
    return Refuse("a page's new window is a window, not a view", *line.window);
  }
  Read open = OpenWindowOf(line, *line.window, GURL());
  if (!open.has_value()) {
    return open;
  }
  return ElectronWindowOpenAnswer{
      .ask = line.ask, .open = std::get<ElectronOpenWindow>(std::move(*open))};
}

Read Convert(electron_wire::RequestSetViews line) {
  ElectronSetViews set{.window = line.window};
  for (const electron_wire::ViewPlacement& view : line.views) {
    if (view.window < 1) {
      return Refuse("a view's \"window\" must be a whole number from 1",
                    line.window);
    } else if (view.width < 0 || view.height < 0) {
      return Refuse(
          "a view's \"width\" and \"height\" must be whole numbers from 0",
          line.window);
    }
    set.views.push_back(ElectronViewPlacement{.view = view.window,
                                              .x = view.x,
                                              .y = view.y,
                                              .width = view.width,
                                              .height = view.height,
                                              .hidden = view.hidden});
  }
  return set;
}

Read Convert(electron_wire::RequestLoadUrl line) {
  base::expected<GURL, std::string> url = UrlFrom(line.url);
  if (!url.has_value()) {
    return Refuse(std::move(url.error()), line.window);
  }
  return ElectronLoadUrl{.window = line.window, .url = std::move(*url)};
}

Read Convert(electron_wire::RequestFocusWindow line) {
  return ElectronFocusWindow{.window = line.window, .focused = line.focused};
}

Read Convert(electron_wire::RequestGoToIndex line) {
  if (line.index < 0) {
    return Refuse("\"index\" must be a whole number from 0", line.window);
  }
  return ElectronGoToIndex{.window = line.window, .index = line.index};
}

Read Convert(electron_wire::RequestClearHistory line) {
  return ElectronClearHistory{.window = line.window};
}

Read Convert(electron_wire::RequestRemoveHistoryEntry line) {
  if (line.index < 0) {
    return Refuse("\"index\" must be a whole number from 0", line.window);
  }
  return ElectronRemoveHistoryEntry{.window = line.window, .index = line.index};
}

Read Convert(electron_wire::RequestNavigationListen line) {
  return ElectronNavigationListen{.window = line.window,
                                  .listening = line.listening};
}

Read Convert(electron_wire::RequestNavigationAnswer line) {
  if (!IsAsk(line.ask)) {
    return Refuse(kNotAsk);
  }
  return ElectronNavigationAnswer{.ask = line.ask, .proceed = line.proceed};
}

Read Convert(electron_wire::RequestUnloadAnswer line) {
  if (!IsAsk(line.ask)) {
    return Refuse(kNotAsk);
  }
  return ElectronUnloadAnswer{.ask = line.ask, .unload = line.unload};
}

Read Convert(electron_wire::RequestEdit line) {
  return ElectronEdit{.window = line.window, .command = line.command};
}

Read Convert(electron_wire::RequestReplace line) {
  return ElectronReplace{.window = line.window,
                         .text = std::move(line.text),
                         .misspelling = line.misspelling};
}

Read Convert(electron_wire::RequestFindInPage line) {
  if (line.request < 1) {
    return Refuse("\"request\" must be a whole number from 1", line.window);
  } else if (line.text.empty()) {
    return Refuse("\"text\" must be a string that is not empty", line.window);
  }
  return ElectronFindInPage{.window = line.window,
                            .request = line.request,
                            .text = std::move(line.text),
                            .forward = line.forward,
                            .find_next = line.find_next,
                            .match_case = line.match_case};
}

Read Convert(electron_wire::RequestStopFindInPage line) {
  return ElectronStopFindInPage{.window = line.window, .action = line.action};
}

Read Convert(electron_wire::RequestSetTitle line) {
  return ElectronSetTitle{.window = line.window,
                          .title = std::move(line.title)};
}

Read Convert(electron_wire::RequestSetHidden line) {
  return ElectronSetHidden{.window = line.window, .hidden = line.hidden};
}

Read Convert(electron_wire::RequestSetUserAgentFallback line) {
  return ElectronSetUserAgentFallback{.user_agent = std::move(line.user_agent)};
}

Read Convert(electron_wire::RequestSetWindowState line) {
  return ElectronSetWindowState{.window = line.window,
                                .state = {.maximized = line.maximized,
                                          .minimized = line.minimized,
                                          .fullscreen = line.fullscreen}};
}

Read Convert(electron_wire::RequestFlashFrame line) {
  return ElectronFlashFrame{.window = line.window, .flash = line.flash};
}

Read Convert(electron_wire::RequestSetIgnoreMouseEvents line) {
  return ElectronSetIgnoreMouseEvents{.window = line.window,
                                      .ignore = line.ignore};
}

Read Convert(electron_wire::RequestSetShape line) {
  ElectronSetShape shape{.window = line.window};
  for (const electron_wire::Rect& rect : line.rects) {
    if (rect.width < 0 || rect.height < 0) {
      return Refuse(
          "a rect's \"width\" and \"height\" must be whole numbers from 0",
          line.window);
    }
    shape.rects.push_back(ElectronShapeRect{
        .x = rect.x, .y = rect.y, .width = rect.width, .height = rect.height});
  }
  return shape;
}

Read Convert(electron_wire::RequestClosePopupMenu line) {
  if (line.popup < 1) {
    return Refuse("\"popup\" must be a whole number from 1", line.window);
  }
  return ElectronClosePopupMenu{.window = line.window, .popup = line.popup};
}

// `entry`, with only the keys the shell reads, or why it is not one. `depth`
// counts the submenus it is in.
base::expected<base::DictValue, std::string> MenuEntryOf(
    const electron_wire::MenuEntry& entry,
    int depth) {
  // Electron's menus nest a few deep. The JSON reader bounds how deep a line
  // goes; this bounds what the shell is asked to draw.
  constexpr int kDeepest = 16;
  if (entry.id < 1) {
    return base::unexpected(
        "a menu entry's \"id\" must be a whole number from 1");
  } else if (entry.icon.has_value() &&
             !entry.icon->starts_with("data:image/png;base64,")) {
    return base::unexpected("a menu entry's \"icon\" must be a PNG data: URL");
  } else if (entry.submenu.has_value() && depth == kDeepest) {
    return base::unexpected("a menu nests more than 16 submenus deep");
  }
  base::DictValue kept;
  kept.Set("id", entry.id);
  kept.Set("type", electron_wire::NameOf(entry.type));
  kept.Set("label", entry.label);
  kept.Set("enabled", entry.enabled);
  kept.Set("visible", entry.visible);
  kept.Set("checked", entry.checked);
  if (entry.accelerator.has_value()) {
    kept.Set("accelerator", *entry.accelerator);
  }
  if (entry.icon.has_value()) {
    kept.Set("icon", *entry.icon);
  }
  if (entry.submenu.has_value()) {
    base::ListValue entries;
    for (const electron_wire::MenuEntry& child : *entry.submenu) {
      ASSIGN_OR_RETURN(base::DictValue kept_child,
                       MenuEntryOf(child, depth + 1));
      entries.Append(std::move(kept_child));
    }
    kept.Set("submenu", std::move(entries));
  }
  return kept;
}

// `menu` as the JSON the shell reads, or why it is not a menu.
base::expected<std::string, std::string> MenuJson(
    const std::vector<electron_wire::MenuEntry>& menu) {
  base::ListValue entries;
  for (const electron_wire::MenuEntry& entry : menu) {
    ASSIGN_OR_RETURN(base::DictValue kept, MenuEntryOf(entry, 0));
    entries.Append(std::move(kept));
  }
  std::string json;
  CHECK(base::JSONWriter::Write(entries, &json));
  return base::ok(std::move(json));
}

Read Convert(electron_wire::RequestSetMenuBar line) {
  ElectronSetMenuBar set{.window = line.window,
                         .visible = line.visible,
                         .auto_hide = line.auto_hide};
  if (line.menu.has_value()) {
    base::expected<std::string, std::string> json = MenuJson(*line.menu);
    if (!json.has_value()) {
      return Refuse(std::move(json.error()), line.window);
    }
    set.menu = std::move(*json);
  }
  return set;
}

Read Convert(electron_wire::RequestPopupMenu line) {
  if (line.popup < 1) {
    return Refuse("\"popup\" must be a whole number from 1", line.window);
  } else if (line.menu.empty()) {
    return Refuse("\"menu\" must be a list of entries, not empty",
                  line.window);
  } else if (line.x.has_value() != line.y.has_value()) {
    return Refuse("\"x\" and \"y\" must both be given, or both be left out",
                  line.window);
  }
  base::expected<std::string, std::string> json = MenuJson(line.menu);
  if (!json.has_value()) {
    return Refuse(std::move(json.error()), line.window);
  }
  return ElectronPopupMenu{.window = line.window,
                           .popup = line.popup,
                           .menu = std::move(*json),
                           .x = line.x,
                           .y = line.y};
}

Read Convert(electron_wire::RequestShowMessageBox line) {
  constexpr size_t kMostButtons = 16;
  if (line.box < 1) {
    return Refuse("\"box\" must be a whole number from 1", line.window);
  } else if (line.buttons.empty() || line.buttons.size() > kMostButtons) {
    return Refuse("\"buttons\" must be a list of 1 to 16 labels",
                  line.window);
  }
  const int count = static_cast<int>(line.buttons.size());
  if (line.default_id < -1 || line.default_id >= count) {
    return Refuse(
        "\"default_id\" must be a button's index, or -1 for no default",
        line.window);
  } else if (line.cancel_id < 0 || line.cancel_id >= count) {
    return Refuse("\"cancel_id\" must be a button's index", line.window);
  }
  base::ListValue buttons;
  for (std::string& label : line.buttons) {
    buttons.Append(std::move(label));
  }
  base::DictValue kept;
  kept.Set("type", electron_wire::NameOf(line.box_type));
  kept.Set("title", std::move(line.title));
  kept.Set("message", std::move(line.message));
  kept.Set("detail", std::move(line.detail));
  kept.Set("buttons", std::move(buttons));
  kept.Set("defaultId", line.default_id);
  kept.Set("cancelId", line.cancel_id);
  kept.Set("checkboxLabel", std::move(line.checkbox_label));
  kept.Set("checkboxChecked", line.checkbox_checked);
  std::string json;
  CHECK(base::JSONWriter::Write(kept, &json));
  return ElectronShowMessageBox{.window = line.window,
                                .box = line.box,
                                .message_box = std::move(json),
                                .buttons = count,
                                .cancel_id = line.cancel_id};
}

constexpr char kNotPort[] =
    "\"port\" must name a port: \"m\" or \"r\", then a number";

// The values of a page's structured clone, as a list again.
base::ListValue ListOf(std::vector<base::Value> values) {
  base::ListValue list;
  for (base::Value& value : values) {
    list.Append(std::move(value));
  }
  return list;
}

Read Convert(electron_wire::RequestIpcSend line) {
  return ElectronSendToPage{.window = line.window,
                            .channel = std::move(line.channel),
                            .args = ListOf(std::move(line.args))};
}

Read Convert(electron_wire::RequestIpcPost line) {
  std::vector<std::string> ports =
      std::move(line.ports).value_or(std::vector<std::string>());
  for (auto port = ports.begin(); port != ports.end(); ++port) {
    // The main process posts only ports it made: the page's own are already
    // the page's.
    if (!IsElectronPortName(*port) || (*port)[0] != 'm') {
      return Refuse(
          "\"ports\" must name the main process's own ports: \"m\", then a "
          "number",
          line.window);
    } else if (std::find(ports.begin(), port, *port) != port) {
      return Refuse("a port is posted once", line.window);
    }
  }
  return ElectronPostToPage{.window = line.window,
                            .channel = std::move(line.channel),
                            .message = std::move(line.message),
                            .ports = std::move(ports)};
}

Read Convert(electron_wire::RequestPortPost line) {
  if (!IsElectronPortName(line.port)) {
    return Refuse(kNotPort, line.window);
  }
  return ElectronPortPost{.window = line.window,
                          .port = std::move(line.port),
                          .data = std::move(line.data)};
}

Read Convert(electron_wire::RequestPortClose line) {
  if (!IsElectronPortName(line.port)) {
    return Refuse(kNotPort, line.window);
  }
  return ElectronPortClose{.window = line.window, .port = std::move(line.port)};
}

Read Convert(electron_wire::RequestExecuteJavascript line) {
  if (line.call < 1) {
    return Refuse("\"call\" must be a whole number from 1", line.window);
  }
  return ElectronExecuteJavaScript{.window = line.window,
                                   .call = line.call,
                                   .code = std::move(line.code),
                                   .user_gesture = line.user_gesture};
}

Read Convert(electron_wire::RequestIpcReply line) {
  if (line.invoke < 1) {
    return Refuse("\"invoke\" must be a whole number from 1");
  } else if (line.error.has_value() && line.result.has_value()) {
    return Refuse("a reply has a \"result\" or an \"error\", not both");
  } else if (line.error.has_value()) {
    return ElectronReply{.invoke = line.invoke,
                         .answer = base::unexpected(std::move(*line.error))};
  }
  // A handler that returns nothing answers null, as JSON has no undefined.
  return ElectronReply{
      .invoke = line.invoke,
      .answer = std::move(line.result).value_or(base::Value())};
}

Read Convert(electron_wire::RequestCloseWindow line) {
  return ElectronCloseWindow{.window = line.window};
}

Read Convert(electron_wire::RequestDestroyWindow line) {
  return ElectronDestroyWindow{.window = line.window};
}

Read HandleProtocol(std::string session, std::string scheme, bool handle) {
  if (!IsElectronHandleableScheme(scheme)) {
    return Refuse(base::StrCat({"an app cannot handle ", scheme, ":"}));
  }
  return ElectronHandleProtocol{.session = std::move(session),
                                .scheme = std::move(scheme),
                                .handle = handle};
}

Read Convert(electron_wire::RequestHandleProtocol line) {
  return HandleProtocol(std::move(line.session), std::move(line.scheme),
                        /*handle=*/true);
}

Read Convert(electron_wire::RequestUnhandleProtocol line) {
  return HandleProtocol(std::move(line.session), std::move(line.scheme),
                        /*handle=*/false);
}

constexpr std::string_view kNotProtocolRequest =
    "\"request\" must be a whole number from 1";

// The bytes `text` holds in base64, or why it holds none.
base::expected<std::string, std::string> Base64Of(std::string_view key,
                                                  std::string_view text) {
  std::string bytes;
  if (!base::Base64Decode(text, &bytes)) {
    return base::unexpected(base::StrCat({"\"", key, "\" must be base64"}));
  }
  return base::ok(std::move(bytes));
}

base::expected<ElectronResponse, std::string> ResponseOf(
    electron_wire::RequestProtocolResponse line) {
  if (!line.status.has_value() || *line.status < 100 || *line.status > 599) {
    return base::unexpected("\"status\" must be from 100 to 599");
  } else if (!line.headers.has_value()) {
    return base::unexpected("\"headers\" must be an array");
  }
  ASSIGN_OR_RETURN(ElectronHeaders headers,
                   HeadersOf(std::move(*line.headers)));
  if (line.body.has_value() + line.file.has_value() + line.stream.has_value() !=
      1) {
    return base::unexpected(
        "a response has one of \"body\", \"file\" and \"stream\"");
  }
  ElectronResponse response{.status = *line.status,
                            .headers = std::move(headers),
                            .body = ElectronStreamedBody()};
  if (line.body.has_value()) {
    ASSIGN_OR_RETURN(response.body, Base64Of("body", *line.body));
  } else if (line.file.has_value()) {
    if (!base::FilePath(*line.file).IsAbsolute()) {
      return base::unexpected("\"file\" must be an absolute path");
    }
    response.body = base::FilePath(*line.file);
  } else if (!*line.stream) {
    return base::unexpected("\"stream\" must be true");
  }
  return base::ok(std::move(response));
}

Read Convert(electron_wire::RequestProtocolResponse line) {
  const int request = line.request;
  if (request < 1) {
    return Refuse(std::string(kNotProtocolRequest));
  } else if (line.error.has_value()) {
    return ElectronProtocolResponse{
        .request = request,
        .response = base::unexpected(std::move(*line.error))};
  }
  base::expected<ElectronResponse, std::string> response =
      ResponseOf(std::move(line));
  if (!response.has_value()) {
    return RefuseRequest(std::move(response.error()), request);
  }
  return ElectronProtocolResponse{.request = request,
                                  .response = std::move(*response)};
}

Read Convert(electron_wire::RequestProtocolData line) {
  if (line.request < 1) {
    return Refuse(std::string(kNotProtocolRequest));
  }
  base::expected<std::string, std::string> data = Base64Of("data", line.data);
  if (!data.has_value()) {
    return RefuseRequest(std::move(data.error()), line.request);
  }
  return ElectronProtocolData{.request = line.request,
                              .bytes = std::move(*data)};
}

Read Convert(electron_wire::RequestProtocolEnd line) {
  if (line.request < 1) {
    return Refuse(std::string(kNotProtocolRequest));
  }
  return ElectronProtocolEnd{.request = line.request,
                             .error = std::move(line.error)};
}

Read Convert(electron_wire::RequestWebRequestListen line) {
  return ElectronWebRequestListen{.session = std::move(line.session),
                                  .events = std::set<ElectronWebRequestEvent>(
                                      line.events.begin(), line.events.end())};
}

Read Convert(electron_wire::RequestPermissionHandler line) {
  return ElectronPermissionHandler{.session = std::move(line.session),
                                   .handle = line.handle};
}

Read Convert(electron_wire::RequestPermissionAnswer line) {
  if (line.ask < 1) {
    return Refuse("\"ask\" must be a whole number from 1");
  }
  return ElectronPermissionAnswer{.ask = line.ask, .granted = line.granted};
}

// The permissions a check handler is asked about, by Electron's names but
// media's kinds apart, as electron-host's permissions.ts asks them.
const std::set<std::string_view>& ElectronPermissionCheckNames() {
  static const base::NoDestructor<std::set<std::string_view>> names(
      std::set<std::string_view>{
          "clipboard-read", "clipboard-sanitized-write", "geolocation",
          "idle-detection", "media:audio", "media:video", "midi", "midiSysex",
          "notifications", "storage-access", "top-level-storage-access",
          "window-management"});
  return *names;
}

// `text` as a serialized origin a page can have, or nothing.
std::optional<std::string> CheckedOrigin(const std::string& text) {
  const url::Origin origin = url::Origin::Create(GURL(text));
  if (origin.opaque()) {
    return std::nullopt;
  }
  return origin.Serialize();
}

Read Convert(electron_wire::RequestPermissionCheckHandler line) {
  return ElectronPermissionCheckHandler{.session = std::move(line.session),
                                        .handle = line.handle};
}

Read Convert(electron_wire::RequestPermissionCheckAnswers line) {
  const std::optional<std::string> requesting =
      CheckedOrigin(line.requesting_origin);
  const std::optional<std::string> embedding =
      CheckedOrigin(line.embedding_origin);
  if (!requesting.has_value() || !embedding.has_value()) {
    return Refuse(
        "\"requesting_origin\" and \"embedding_origin\" must be origins");
  }
  std::set<std::string> granted;
  for (std::string& name : line.granted) {
    if (!ElectronPermissionCheckNames().contains(name)) {
      return Refuse(
          base::StrCat({"no permission check is named \"", name, "\""}));
    }
    granted.insert(std::move(name));
  }
  return ElectronPermissionCheckAnswers{.session = std::move(line.session),
                                        .requesting_origin = *requesting,
                                        .embedding_origin = *embedding,
                                        .granted = std::move(granted)};
}

constexpr std::string_view kNotDownload =
    "\"download\" must be a whole number from 1";

Read Convert(electron_wire::RequestDownloadAnswer line) {
  if (line.download < 1) {
    return Refuse(std::string(kNotDownload));
  } else if (line.path.has_value() &&
             !base::FilePath(*line.path).IsAbsolute()) {
    return Refuse("\"path\" must be an absolute path");
  } else if (line.path.has_value() && line.cancel) {
    return Refuse("a download_answer cancels or names a path, not both");
  }
  return ElectronDownloadAnswer{
      .download = line.download,
      .path = line.path.has_value() ? std::optional(base::FilePath(*line.path))
                                    : std::nullopt,
      .cancel = line.cancel};
}

Read Convert(electron_wire::RequestDownloadControl line) {
  if (line.download < 1) {
    return Refuse(std::string(kNotDownload));
  }
  return ElectronDownloadControlCall{.download = line.download,
                                     .action = line.action};
}

using Method = base::expected<ElectronSessionMethod, std::string>;

base::expected<std::optional<GURL>, std::string> OptionalUrlOf(
    std::string_view key,
    const std::optional<std::string>& text) {
  if (!text.has_value()) {
    return std::nullopt;
  }
  GURL url(*text);
  if (!url.is_valid()) {
    return base::unexpected(base::StrCat({"\"", key, "\" must be a URL"}));
  }
  return std::optional(std::move(url));
}

Method MethodOf(electron_wire::RequestSessionCallCookiesGet line) {
  if (!line.filter.has_value()) {
    return ElectronGetCookies{};
  }
  electron_wire::RequestSessionCallCookiesGetFilter& filter = *line.filter;
  ASSIGN_OR_RETURN(std::optional<GURL> url, OptionalUrlOf("url", filter.url));
  return ElectronGetCookies{
      .filter = ElectronCookieFilter{.url = std::move(url),
                                     .name = std::move(filter.name),
                                     .domain = std::move(filter.domain),
                                     .path = std::move(filter.path),
                                     .secure = filter.secure,
                                     .session = filter.session,
                                     .http_only = filter.http_only}};
}

Method MethodOf(electron_wire::RequestSessionCallCookiesSet line) {
  electron_wire::RequestSessionCallCookiesSetDetails& details = line.details;
  ASSIGN_OR_RETURN(std::optional<GURL> url,
                   OptionalUrlOf("url", std::move(details.url)));
  ElectronCookieDetails cookie{.url = std::move(*url),
                               .name = std::move(details.name).value_or(""),
                               .value = std::move(details.value).value_or(""),
                               .domain = std::move(details.domain),
                               .path = std::move(details.path),
                               .secure = details.secure,
                               .http_only = details.http_only,
                               .expiration_date = details.expiration_date};
  if (details.same_site.has_value()) {
    cookie.same_site = *details.same_site;
  }
  return ElectronSetCookie{.details = std::move(cookie)};
}

Method MethodOf(electron_wire::RequestSessionCallCookiesRemove line) {
  ASSIGN_OR_RETURN(std::optional<GURL> url,
                   OptionalUrlOf("url", std::move(line.url)));
  return ElectronRemoveCookie{.url = std::move(*url),
                              .name = std::move(line.name)};
}

Method MethodOf(electron_wire::RequestSessionCallCookiesFlush) {
  return ElectronFlushCookies{};
}

Method MethodOf(electron_wire::RequestSessionCallCookiesWatch) {
  return ElectronWatchCookies{};
}

Method MethodOf(electron_wire::RequestSessionCallClearStorageData line) {
  ElectronClearStorage clear;
  ASSIGN_OR_RETURN(clear.origin, OptionalUrlOf("origin", line.origin));
  for (std::string& storage :
       line.storages.value_or(std::vector<std::string>())) {
    if (!IsElectronStorage(storage)) {
      return base::unexpected(base::StrCat(
          {"\"", storage, "\" is not a storage clearStorageData knows"}));
    }
    clear.storages.insert(std::move(storage));
  }
  return clear;
}

Method MethodOf(electron_wire::RequestSessionCallClearCache) {
  return ElectronClearCache{};
}

Method MethodOf(electron_wire::RequestSessionCallSetUserAgent line) {
  return ElectronSetUserAgent{.user_agent = std::move(line.user_agent)};
}

Method MethodOf(electron_wire::RequestSessionCallServiceWorkersWatch) {
  return ElectronWatchServiceWorkers{};
}

Read Convert(electron_wire::RequestSessionCall line) {
  if (line.call < 1) {
    return Refuse("\"call\" must be a whole number from 1");
  }
  std::optional<base::expected<ElectronNetworkCall, std::string>> network =
      ElectronNetworkCallOf(line.method);
  Method method =
      network.has_value()
          ? std::move(*network).transform(
                [](ElectronNetworkCall call) -> ElectronSessionMethod {
                  return call;
                })
          : std::visit(
                [](auto& held) -> Method {
                  if constexpr (requires { MethodOf(std::move(held)); }) {
                    return MethodOf(std::move(held));
                  } else {
                    NOTREACHED();
                  }
                },
                line.method);
  if (!method.has_value()) {
    return base::unexpected(
        ElectronRefusal{.why = std::move(method.error()), .call = line.call});
  }
  return ElectronSessionCall{.call = line.call,
                             .session = std::move(line.session),
                             .method = std::move(*method)};
}

Read Convert(electron_wire::RequestPageCall line) {
  if (line.call < 1) {
    return Refuse("\"call\" must be a whole number from 1", line.window);
  }
  base::expected<ElectronPageMethod, std::string> method =
      ElectronPageMethodOf(std::move(line.method));
  if (!method.has_value()) {
    return base::unexpected(ElectronRefusal{.why = std::move(method.error()),
                                            .window = line.window,
                                            .page_call = line.call});
  }
  return ElectronPageCall{
      .window = line.window, .call = line.call, .method = std::move(*method)};
}

Read Convert(electron_wire::RequestListenInput line) {
  return ElectronPageRequest{
      .window = line.window,
      .action = ElectronListenInput{
          .keys = line.keys, .mouse = line.mouse, .events = line.events}};
}

Read Convert(electron_wire::RequestInputAnswer line) {
  if (line.ask < 1) {
    return Refuse("\"ask\" must be a whole number from 1", line.window);
  }
  return ElectronPageRequest{
      .window = line.window,
      .action = ElectronInputAnswer{.ask = line.ask, .prevent = line.prevent}};
}

Read Convert(electron_wire::RequestSendInputEvent line) {
  base::expected<ElectronSyntheticInput, std::string> event =
      ElectronSyntheticInputOf(std::move(line.event));
  if (!event.has_value()) {
    return Refuse(std::move(event.error()), line.window);
  }
  return ElectronPageRequest{
      .window = line.window,
      .action = ElectronSendInputEvent{.event = std::move(*event)}};
}

Read Convert(electron_wire::RequestSetAudioMuted line) {
  return ElectronPageRequest{
      .window = line.window,
      .action = ElectronSetAudioMuted{.muted = line.muted}};
}

Read Convert(electron_wire::RequestSetIgnoreMenuShortcuts line) {
  return ElectronPageRequest{
      .window = line.window,
      .action = ElectronSetIgnoreMenuShortcuts{.ignore = line.ignore}};
}

Read Convert(electron_wire::RequestSetBackgroundColor line) {
  return ElectronPageRequest{
      .window = line.window,
      .action = ElectronSetBackgroundColor{.color = std::move(line.color)}};
}

Read Convert(electron_wire::RequestSetZoomLevel line) {
  return ElectronPageRequest{
      .window = line.window,
      .action = ElectronSetZoomLevel{.level = line.level}};
}

Read Convert(electron_wire::RequestEnablePreferredSizeMode line) {
  return ElectronPageRequest{.window = line.window,
                             .action = ElectronEnablePreferredSizeMode{}};
}

Read Convert(electron_wire::RequestSetPageUserAgent line) {
  return ElectronPageRequest{.window = line.window,
                             .action = ElectronSetPageUserAgent{
                                 .user_agent = std::move(line.user_agent)}};
}

Read Convert(electron_wire::RequestLoginAnswer line) {
  if (line.ask < 1) {
    return Refuse("\"ask\" must be a whole number from 1");
  }
  ElectronLoginAnswer answer{.action = line.action};
  if (line.action == ElectronLoginAction::kSignIn) {
    if (!line.username.has_value() || !line.password.has_value()) {
      return Refuse(
          "a sign-in's \"username\" and \"password\" must be strings");
    }
    answer.username = base::UTF8ToUTF16(*line.username);
    answer.password = base::UTF8ToUTF16(*line.password);
  }
  return ElectronSignInReply(
      ElectronLoginReply{.ask = line.ask, .answer = std::move(answer)});
}

Read Convert(electron_wire::RequestCertificateAnswer line) {
  if (line.ask < 1) {
    return Refuse("\"ask\" must be a whole number from 1");
  }
  return ElectronSignInReply(
      ElectronCertificateReply{.ask = line.ask, .allow = line.allow});
}

Read Convert(electron_wire::RequestClientCertificateAnswer line) {
  if (line.ask < 1) {
    return Refuse("\"ask\" must be a whole number from 1");
  } else if (line.certificate.value_or(0) < 0) {
    return Refuse(
        "\"certificate\" must be the index of one the engine offered");
  }
  return ElectronSignInReply(ElectronClientCertificateReply{
      .ask = line.ask, .certificate = line.certificate});
}

Read Convert(electron_wire::RequestWebRequestAnswer line) {
  if (line.ask < 1) {
    return Refuse("\"ask\" must be a whole number from 1");
  }
  ElectronWebRequestAnswer answer{.ask = line.ask, .cancel = line.cancel};
  if (line.redirect_url.has_value()) {
    GURL url(*line.redirect_url);
    if (!url.is_valid()) {
      return Refuse("\"redirect_url\" must be a URL");
    }
    answer.redirect_url = std::move(url);
  }
  for (auto [pairs, field] :
       {std::pair(&line.request_headers, &answer.request_headers),
        std::pair(&line.response_headers, &answer.response_headers)}) {
    if (pairs->has_value()) {
      base::expected<ElectronHeaders, std::string> headers =
          HeadersOf(std::move(**pairs));
      if (!headers.has_value()) {
        return Refuse(std::move(headers.error()));
      }
      *field = std::move(*headers);
    }
  }
  if (line.status_line.has_value()) {
    if (!base::StartsWith(*line.status_line, "HTTP/") ||
        !net::HttpUtil::IsValidHeaderValue(*line.status_line)) {
      return Refuse("\"status_line\" must be an HTTP status line");
    }
    answer.status_line = std::move(*line.status_line);
  }
  return answer;
}

}  // namespace

std::optional<base::Value> ElectronPageJson(std::string_view json) {
  return base::JSONReader::Read(json, kScriptJson, kPageMaxDepth);
}

bool IsElectronEnginePage(const GURL& url) {
  return url.IsAboutBlank() || url.SchemeIs(url::kDataScheme);
}

base::expected<ElectronRequest, ElectronRefusal> ParseElectronRequest(
    std::string_view line) {
  std::optional<base::DictValue> request =
      base::JSONReader::ReadDict(line, kScriptJson);
  if (!request.has_value()) {
    return Refuse("a request must be a JSON object");
  }
  const std::string* type = request->FindString("type");
  if (type == nullptr) {
    return Refuse("a request must have a \"type\"");
  } else if (electron_wire::ReadsRequest(*type)) {
    // A line that names a window is refused as that window's.
    std::optional<ElectronWindow> window;
    if (request->contains("window")) {
      const base::expected<ElectronWindow, std::string> named =
          WindowIn(*request);
      if (!named.has_value()) {
        return Refuse(named.error());
      }
      window = *named;
    }
    base::expected<electron_wire::Request, std::string> read =
        electron_wire::ReadRequest(*request);
    if (!read.has_value()) {
      // A protocol answer fails the request it names, and a session or page
      // call is answered as the call it names.
      const auto named = [&](std::string_view key,
                             bool names) -> std::optional<int> {
        const std::optional<int> number = request->FindInt(key);
        return names && number.has_value() && *number >= 1 ? number
                                                           : std::nullopt;
      };
      return base::unexpected(ElectronRefusal{
          .why = base::StrCat({*type, ": ", read.error()}),
          .window = window,
          .request = named("request",
                           IsLineOf<electron_wire::RequestProtocolResponse,
                                    electron_wire::RequestProtocolData,
                                    electron_wire::RequestProtocolEnd>(*type)),
          .call =
              named("call", IsLineOf<electron_wire::RequestSessionCall>(*type)),
          // A page call is answered by its window too.
          .page_call = named(
              "call", window.has_value() &&
                          IsLineOf<electron_wire::RequestPageCall>(*type))});
    }
    return std::visit(
        [](auto& read_line) { return Convert(std::move(read_line)); }, *read);
  }
  return Refuse(base::StrCat({"no request is named ", *type}));
}

bool IsBlockingElectronWebRequestEvent(ElectronWebRequestEvent event) {
  return event == ElectronWebRequestEvent::kBeforeRequest ||
         event == ElectronWebRequestEvent::kBeforeSendHeaders ||
         event == ElectronWebRequestEvent::kHeadersReceived;
}

std::string ElectronWebRequest(ElectronWebRequestEvent event,
                               std::optional<int> ask,
                               std::optional<ElectronWindow> window,
                               std::string_view session,
                               const ElectronWebRequestDetails& details) {
  // The loader made every string UTF-8.
  return LineOf(electron_wire::EventWebRequest{
      .ask = ask,
      .error = details.error,
      .event = event,
      .frame = {.process = details.frame.process,
                .routing = details.frame.routing},
      .from_cache = details.from_cache ? std::optional(true) : std::nullopt,
      .id = details.id,
      .ip = details.ip,
      .main_frame = details.main_frame,
      .method = details.method,
      .redirect_url = details.redirect_url.has_value()
                          ? std::optional(details.redirect_url->spec())
                          : std::nullopt,
      .referrer = details.referrer,
      .request_headers = details.request_headers.has_value()
                             ? std::optional(PairsOf(*details.request_headers))
                             : std::nullopt,
      .resource_type = details.resource_type,
      .response_headers =
          details.response_headers.has_value()
              ? std::optional(PairsOf(*details.response_headers))
              : std::nullopt,
      .session = std::string(session),
      .status_code = details.status_code,
      .status_line = details.status_line,
      .url = details.url.spec(),
      .window = window});
}

std::string ElectronWindowOpen(int ask,
                               ElectronWindow window,
                               const ElectronWindowOpenDetails& details,
                               bool keeps_opener) {
  return LineOf(electron_wire::EventWindowOpen{
      .ask = ask,
      .disposition = details.disposition,
      .features = details.features,
      .frame_name = details.frame_name,
      .keeps_opener = keeps_opener,
      .referrer = details.referrer.possibly_invalid_spec(),
      .url = details.url.possibly_invalid_spec(),
      .window = window});
}

namespace {

std::optional<electron_wire::Frame> WireFrame(
    const std::optional<ElectronFrame>& frame) {
  if (!frame.has_value()) {
    return std::nullopt;
  }
  return electron_wire::Frame{.process = frame->process,
                              .routing = frame->routing};
}

std::optional<electron_wire::LeavingPage> WireLeavingPage(
    const std::optional<ElectronLeavingPage>& page) {
  if (!page.has_value()) {
    return std::nullopt;
  }
  return electron_wire::LeavingPage{
      .frame = {.process = page->frame.process, .routing = page->frame.routing},
      .origin = page->origin,
      .url = page->url};
}

// An event of `navigation` of `window`'s page, with its own keys to set.
template <typename Wire>
Wire NavigationEvent(ElectronWindow window,
                     const ElectronNavigation& navigation) {
  Wire event;
  event.frame = WireFrame(navigation.frame);
  event.initiator = WireFrame(navigation.initiator);
  event.main_frame = navigation.main_frame;
  event.same_document = navigation.same_document;
  event.url = navigation.url.possibly_invalid_spec();
  event.window = window;
  return event;
}

}  // namespace

std::string ElectronNavigationStarted(ElectronWindow window,
                                      const ElectronNavigation& navigation) {
  return LineOf(NavigationEvent<electron_wire::EventNavigationStarted>(
      window, navigation));
}

std::string ElectronNavigationRedirected(ElectronWindow window,
                                         const ElectronNavigation& navigation) {
  return LineOf(NavigationEvent<electron_wire::EventNavigationRedirected>(
      window, navigation));
}

std::string ElectronNavigationCommitted(
    ElectronWindow window,
    const ElectronNavigationCommit& commit) {
  auto event = NavigationEvent<electron_wire::EventNavigationCommitted>(
      window, commit.navigation);
  event.origin = commit.origin;
  event.http_response_code = commit.http_response_code;
  event.http_status_text = commit.http_status_text;
  return LineOf(event);
}

std::string ElectronLoadFailed(ElectronWindow window,
                               const ElectronLoadFailure& failure) {
  return LineOf(electron_wire::EventLoadFailed{
      .error_code = failure.error_code,
      .error_description = failure.error_description,
      .frame = WireFrame(failure.frame),
      .main_frame = failure.main_frame,
      .provisional = failure.provisional,
      .url = failure.url.possibly_invalid_spec(),
      .window = window});
}

std::string ElectronFrameLoaded(ElectronWindow window,
                                const ElectronFrame& frame) {
  return LineOf(electron_wire::EventFrameLoaded{
      .frame = {.process = frame.process, .routing = frame.routing},
      .window = window});
}

std::string ElectronFrameCreated(ElectronWindow window,
                                 const ElectronFrame& frame,
                                 bool main_frame) {
  return LineOf(electron_wire::EventFrameCreated{
      .frame = {.process = frame.process, .routing = frame.routing},
      .main_frame = main_frame,
      .window = window});
}

std::string ElectronWillNavigate(int ask,
                                 ElectronWindow window,
                                 const ElectronNavigation& navigation,
                                 bool redirect) {
  auto event =
      NavigationEvent<electron_wire::EventWillNavigate>(window, navigation);
  event.ask = ask;
  event.redirect = redirect;
  return LineOf(event);
}

std::string ElectronWillPreventUnload(int ask, ElectronWindow window) {
  return LineOf(
      electron_wire::EventWillPreventUnload{.ask = ask, .window = window});
}

std::string ElectronPermissionRequest(
    int ask,
    std::optional<ElectronWindow> window,
    std::string_view session,
    const ElectronPermissionDetails& details) {
  return LineOf(electron_wire::EventPermissionRequest{
      .ask = ask,
      .media_types = details.media_types.empty()
                         ? std::nullopt
                         : std::optional(details.media_types),
      .permission = details.permission,
      .requesting_url = details.requesting_url.spec(),
      .session = std::string(session),
      .window = window});
}

std::string ElectronPermissionCheck(std::optional<ElectronWindow> window,
                                    std::string_view session,
                                    std::string_view requesting_origin,
                                    std::string_view embedding_origin) {
  return LineOf(electron_wire::EventPermissionCheck{
      .embedding_origin = std::string(embedding_origin),
      .requesting_origin = std::string(requesting_origin),
      .session = std::string(session),
      .window = window});
}

std::string ElectronWillDownload(int download,
                                 std::optional<ElectronWindow> window,
                                 std::string_view session,
                                 const ElectronDownloadDetails& details) {
  std::vector<std::string> chain;
  chain.reserve(details.url_chain.size());
  for (const GURL& url : details.url_chain) {
    chain.push_back(url.possibly_invalid_spec());
  }
  // Sizes go as doubles: a size may not fit an int.
  return LineOf(electron_wire::EventWillDownload{
      .content_disposition = details.content_disposition,
      .download = download,
      .etag = details.etag,
      .filename = details.filename,
      .has_user_gesture = details.has_user_gesture,
      .initiator_origin = details.initiator_origin,
      .last_modified = details.last_modified,
      .mime_type = details.mime_type,
      .session = std::string(session),
      .start_time = details.start_time,
      .total_bytes = static_cast<double>(details.total_bytes),
      .url = details.url.possibly_invalid_spec(),
      .url_chain = std::move(chain),
      .window = window});
}

std::string ElectronDownloadUpdated(int download,
                                    const ElectronDownloadProgress& progress) {
  return LineOf(electron_wire::EventDownloadUpdated{
      .bytes_per_second = static_cast<double>(progress.bytes_per_second),
      .can_resume = progress.can_resume,
      .done = progress.done,
      .download = download,
      .end_time = progress.end_time,
      .filename = progress.filename,
      .mime_type = progress.mime_type,
      .paused = progress.paused,
      .received_bytes = static_cast<double>(progress.received_bytes),
      .save_path = progress.save_path.AsUTF8Unsafe(),
      .state = progress.state,
      .total_bytes = static_cast<double>(progress.total_bytes)});
}

bool IsElectronStorage(std::string_view storage) {
  return std::ranges::find(kElectronStorages, storage) !=
         std::end(kElectronStorages);
}

bool ElectronCookieMatches(const ElectronCookie& cookie,
                           const ElectronCookieFilter& filter) {
  // Electron compares domains without a leading dot, and takes a cookie
  // of a domain inside the filter's.
  const std::string_view domain =
      base::TrimString(cookie.domain, ".", base::TRIM_LEADING);
  const std::string_view wanted =
      filter.domain.has_value()
          ? base::TrimString(*filter.domain, ".", base::TRIM_LEADING)
          : std::string_view();
  return (!filter.name.has_value() || cookie.name == *filter.name) &&
         (!filter.domain.has_value() || domain == wanted ||
          domain.ends_with(base::StrCat({".", wanted}))) &&
         (!filter.path.has_value() || cookie.path == *filter.path) &&
         (!filter.secure.has_value() || cookie.secure == *filter.secure) &&
         (!filter.session.has_value() ||
          !cookie.expiration_date.has_value() == *filter.session) &&
         (!filter.http_only.has_value() ||
          cookie.http_only == *filter.http_only);
}

std::string ElectronJavaScriptResult(
    ElectronWindow window,
    int call,
    const base::expected<base::Value, std::string>& result) {
  electron_wire::EventJavascriptResult event{.call = call, .window = window};
  if (!result.has_value()) {
    event.error = result.error();
    return LineOf(event);
  }
  event.result = result->Clone();
  base::DictValue line = electron_wire::WriteLine(event);
  std::string written;
  if (base::JSONWriter::Write(line, &written)) {
    written.push_back('\n');
    return written;
  }
  // A value of the page's that JSON can't carry is the page's to fix, as
  // Electron's structured clone refuses what it can't carry.
  event.result.reset();
  event.error = "the script's result can't be carried to the app";
  return LineOf(event);
}

std::string ElectronSessionResult(
    int call,
    const base::expected<base::Value, std::string>& result) {
  electron_wire::EventSessionResult event{.call = call};
  if (result.has_value()) {
    event.result = result->Clone();
  } else {
    event.error = result.error();
  }
  return LineOf(event);
}

namespace {

electron_wire::Cookie WireCookieOf(const ElectronCookie& cookie) {
  return {.domain = cookie.domain,
          .expirationDate = cookie.expiration_date,
          .hostOnly = cookie.host_only,
          .httpOnly = cookie.http_only,
          .name = cookie.name,
          .path = cookie.path,
          .sameSite = cookie.same_site,
          .secure = cookie.secure,
          .session = !cookie.expiration_date.has_value(),
          .value = cookie.value};
}

}  // namespace

base::DictValue ElectronCookieValue(const ElectronCookie& cookie) {
  // The cookie as a cookie_changed line says it, so cookies.get's result and
  // the events say a cookie alike.
  base::DictValue line = electron_wire::WriteLine(
      electron_wire::EventCookieChanged{.cookie = WireCookieOf(cookie)});
  return std::move(*line.FindDict("cookie"));
}

std::string ElectronCookieChanged(std::string_view session,
                                  const ElectronCookieChange& change) {
  return LineOf(
      electron_wire::EventCookieChanged{.cause = change.cause,
                                        .cookie = WireCookieOf(change.cookie),
                                        .removed = change.removed,
                                        .session = std::string(session)});
}

std::string ElectronReady(const std::vector<ElectronScheme>& schemes,
                          const ElectronEngineInfo& engine) {
  electron_wire::EventReady ready{.chrome_version = engine.chrome_version,
                                  .user_agent = engine.user_agent};
  for (const ElectronScheme& scheme : schemes) {
    ready.schemes.push_back({.privileges = ElectronSchemePrivileges(scheme),
                             .scheme = scheme.scheme});
  }
  return LineOf(ready);
}

std::string ElectronRefused(std::string_view why) {
  return LineOf(electron_wire::EventRefused{.why = std::string(why)});
}

std::string ElectronWindowOpened(ElectronWindow window) {
  return LineOf(electron_wire::EventWindowOpened{.window = window});
}

std::string ElectronWindowRefused(ElectronWindow window, std::string_view why) {
  return LineOf(electron_wire::EventWindowRefused{.why = std::string(why),
                                                  .window = window});
}

std::string ElectronWindowLoaded(ElectronWindow window) {
  return LineOf(electron_wire::EventWindowLoaded{.window = window});
}

std::string ElectronWindowDomReady(ElectronWindow window) {
  return LineOf(electron_wire::EventWindowDomReady{.window = window});
}

std::string ElectronTitleChanged(ElectronWindow window,
                                 std::string_view title) {
  return LineOf(electron_wire::EventTitleChanged{.title = std::string(title),
                                                 .window = window});
}

std::string ElectronWindowClosed(ElectronWindow window) {
  return LineOf(electron_wire::EventWindowClosed{.window = window});
}

std::string ElectronCloseAsked(ElectronWindow window) {
  return LineOf(electron_wire::EventCloseAsked{.window = window});
}

std::string ElectronPageStateChanged(ElectronWindow window,
                                     const ElectronPageState& state) {
  electron_wire::EventPageState event{.focused = state.focused,
                                      .frame_token = state.frame_token,
                                      .index = state.index,
                                      .loading = state.loading,
                                      .pid = state.pid,
                                      .process_id = state.process_id,
                                      .routing_id = state.routing_id,
                                      .waiting = state.waiting,
                                      .window = window};
  for (const ElectronPageState::Entry& entry : state.entries) {
    event.entries.push_back({.title = entry.title, .url = entry.url});
  }
  if (state.gone) {
    event.gone = electron_wire::ProcessGone{.exit_code = state.gone->exit_code,
                                            .reason = state.gone->reason};
  }
  return LineOf(event);
}

std::string ElectronFoundInPage(ElectronWindow window,
                                const ElectronFindResult& result) {
  return LineOf(electron_wire::EventFoundInPage{
      .active_match_ordinal = result.active_match_ordinal,
      .matches = result.matches,
      .request = result.request,
      .selection = {.height = result.height,
                    .width = result.width,
                    .x = result.x,
                    .y = result.y},
      .window = window});
}

std::string ElectronContextMenuAsked(ElectronWindow window,
                                     const ElectronContextMenu& menu) {
  const ElectronContextMenu::EditFlags& edit = menu.edit_flags;
  const ElectronContextMenu::MediaFlags& media = menu.media_flags;
  return LineOf(electron_wire::EventContextMenu{
      .alt_text = menu.alt_text,
      .dictionary_suggestions = menu.dictionary_suggestions,
      .edit_flags = {.can_copy = edit.can_copy,
                     .can_cut = edit.can_cut,
                     .can_delete = edit.can_delete,
                     .can_edit_richly = edit.can_edit_richly,
                     .can_paste = edit.can_paste,
                     .can_redo = edit.can_redo,
                     .can_select_all = edit.can_select_all,
                     .can_undo = edit.can_undo},
      .frame_charset = menu.frame_charset,
      .frame_url = menu.frame_url,
      .has_image_contents = menu.has_image_contents,
      .is_editable = menu.is_editable,
      .link_text = menu.link_text,
      .link_url = menu.link_url,
      .media_flags = {.can_loop = media.can_loop,
                      .can_print = media.can_print,
                      .can_rotate = media.can_rotate,
                      .can_save = media.can_save,
                      .can_show_picture_in_picture =
                          media.can_show_picture_in_picture,
                      .can_toggle_controls = media.can_toggle_controls,
                      .has_audio = media.has_audio,
                      .in_error = media.in_error,
                      .is_controls_visible = media.is_controls_visible,
                      .is_looping = media.is_looping,
                      .is_muted = media.is_muted,
                      .is_paused = media.is_paused,
                      .is_showing_picture_in_picture =
                          media.is_showing_picture_in_picture},
      .media_type = menu.media_type,
      .misspelled_word = menu.misspelled_word,
      .page_url = menu.page_url,
      .selection_text = menu.selection_text,
      .spellcheck_enabled = menu.spellcheck_enabled,
      .src_url = menu.src_url,
      .suggested_filename = menu.suggested_filename,
      .title_text = menu.title_text,
      .window = window,
      .x = menu.x,
      .y = menu.y});
}

std::string ElectronWindowResized(ElectronWindow window,
                                  int width,
                                  int height) {
  return LineOf(electron_wire::EventResized{
      .height = height, .width = width, .window = window});
}

std::string ElectronMenuClicked(ElectronWindow window, int command) {
  return LineOf(
      electron_wire::EventMenuClicked{.command = command, .window = window});
}

std::string ElectronAppCommanded(ElectronWindow window,
                                 ElectronAppCommand command) {
  return LineOf(
      electron_wire::EventAppCommand{.command = command, .window = window});
}

std::string ElectronWindowStateChanged(ElectronWindow window,
                                       const ElectronWindowState& state) {
  return LineOf(electron_wire::EventWindowState{.fullscreen = state.fullscreen,
                                                .maximized = state.maximized,
                                                .minimized = state.minimized,
                                                .window = window});
}

std::string ElectronPopupMenuClosed(ElectronWindow window,
                                    int popup,
                                    int command) {
  return LineOf(electron_wire::EventPopupMenuClosed{
      .command = command, .popup = popup, .window = window});
}

std::string ElectronMessageBoxAnswered(ElectronWindow window,
                                       int box,
                                       int response,
                                       bool checkbox_checked) {
  return LineOf(electron_wire::EventMessageBoxAnswered{
      .box = box,
      .checkbox_checked = checkbox_checked,
      .response = response,
      .window = window});
}

std::string ElectronIpcMessage(
    ElectronWindow window,
    std::string_view channel,
    const base::ListValue& args,
    const std::optional<ElectronLeavingPage>& leaving) {
  return LineOf(
      electron_wire::EventIpcMessage{.args = ValuesOf(args),
                                     .channel = std::string(channel),
                                     .leaving = WireLeavingPage(leaving),
                                     .window = window});
}

std::string ElectronIpcInvoke(
    ElectronWindow window,
    int invoke,
    std::string_view channel,
    const base::ListValue& args,
    const std::optional<ElectronLeavingPage>& leaving) {
  return LineOf(
      electron_wire::EventIpcInvoke{.args = ValuesOf(args),
                                    .channel = std::string(channel),
                                    .invoke = invoke,
                                    .leaving = WireLeavingPage(leaving),
                                    .window = window});
}

std::string ElectronIpcSendSync(
    ElectronWindow window,
    int invoke,
    std::string_view channel,
    const base::ListValue& args,
    const std::optional<ElectronLeavingPage>& leaving) {
  return LineOf(
      electron_wire::EventIpcSendSync{.args = ValuesOf(args),
                                      .channel = std::string(channel),
                                      .invoke = invoke,
                                      .leaving = WireLeavingPage(leaving),
                                      .window = window});
}

std::string ElectronIpcPost(ElectronWindow window,
                            std::string_view channel,
                            const base::Value& message,
                            const std::vector<std::string>& ports,
                            const std::optional<ElectronLeavingPage>& leaving) {
  return LineOf(electron_wire::EventIpcPost{.channel = std::string(channel),
                                            .leaving = WireLeavingPage(leaving),
                                            .message = message.Clone(),
                                            .ports = ports,
                                            .window = window});
}

std::string ElectronPortMessage(ElectronWindow window,
                                std::string_view port,
                                const base::Value& data) {
  return LineOf(electron_wire::EventPortMessage{
      .data = data.Clone(), .port = std::string(port), .window = window});
}

std::string ElectronPortClosed(ElectronWindow window, std::string_view port) {
  return LineOf(
      electron_wire::EventPortClosed{.port = std::string(port), .window = window});
}

std::string ElectronPageGone(ElectronWindow window) {
  return LineOf(electron_wire::EventPageGone{.window = window});
}

std::string ElectronProtocolRequest(int request,
                                    std::string_view session,
                                    const ElectronFetch& fetch) {
  // Strings throughout; header bytes that are not UTF-8 were refused by the
  // page's own fetch.
  return LineOf(electron_wire::EventProtocolRequest{
      .body = fetch.body.has_value()
                  ? std::optional(base::Base64Encode(*fetch.body))
                  : std::nullopt,
      .headers = PairsOf(fetch.headers),
      .method = fetch.method,
      .request = request,
      .session = std::string(session),
      .url = fetch.url.spec()});
}

std::string ElectronProtocolTaken(int request, int bytes) {
  return LineOf(
      electron_wire::EventProtocolTaken{.bytes = bytes, .request = request});
}

std::string ElectronProtocolCanceled(int request) {
  return LineOf(electron_wire::EventProtocolCanceled{.request = request});
}

}  // namespace domicile
