// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT
//
// Generated from `platform/app-runtimes/electron/wire/electron.schema.json`
// by `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change the
// schema and run `bun run generate` in `platform/sdk/core`.
//
// The engine's lines on the Electron socket, as structs, and their writer.
// A type electron-host's lines hold too is `electron_lines.h`'s.

#ifndef COMPONENTS_DOMICILE_COMMON_ELECTRON_EVENTS_H_
#define COMPONENTS_DOMICILE_COMMON_ELECTRON_EVENTS_H_

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/values.h"
#include "components/domicile/common/electron_lines.h"

namespace domicile::electron_wire {

// One of the app's own schemes the engine registered as it started.
struct Scheme {
  // protocol.registerSchemesAsPrivileged's privileges, by name.
  std::vector<std::string> privileges;
  std::string scheme;
};

// The engine's answer to hello.
struct EventReady {
  // Chrome's full version.
  std::string chrome_version;
  // The apps' own schemes the engine registered as it started.
  std::vector<Scheme> schemes;
  // The engine's own user agent, which Electron's is made from.
  std::string user_agent;
};

// A line the engine refused, or a hello.
struct EventRefused {
  std::string why;
};

// An open_window, or an allowed window_open_answer, opened its window.
struct EventWindowOpened {
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A request of the window's the engine refused.
struct EventWindowRefused {
  std::string why;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A page asked for a new window (window.open, a target="_blank" link, a middle
// click): the app's setWindowOpenHandler decides, answered with
// window_open_answer.
struct EventWindowOpen {
  // The engine's number for the question, which the answer names.
  int32_t ask = 0;
  std::string disposition;
  std::string features;
  std::string frame_name;
  std::string referrer;
  std::string url;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// The main frame's DOMContentLoaded: Electron's dom-ready.
struct EventWindowDomReady {
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// The page finished loading.
struct EventWindowLoaded {
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// The page's title changed.
struct EventTitleChanged {
  std::string title;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// The window closed.
struct EventWindowClosed {
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// The user asked to close the window: the app decides, as a BrowserWindow's
// `close` event.
struct EventCloseAsked {
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// What the page is now, each time any of it changes.
struct EventPageState {
  // Whether its renderer is gone.
  bool crashed = false;
  std::vector<HistoryEntry> entries;
  // Whether it has the keyboard focus.
  bool focused = false;
  // The main frame's token, as webFrameMain.fromFrameToken takes it.
  std::string frame_token;
  // The entry shown.
  int32_t index = 0;
  bool loading = false;
  // Its renderer's pid.
  int32_t pid = 0;
  // Chromium's number for the renderer, as getProcessId gives it.
  int32_t process_id = 0;
  // The main frame's number in its renderer.
  int32_t routing_id = 0;
  // Whether the page waits for its main resource's response.
  bool waiting = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A find_in_page search's last answer, as Electron's found-in-page.
struct EventFoundInPage {
  int32_t active_match_ordinal = 0;
  int32_t matches = 0;
  int32_t request = 0;
  Rect selection;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// What the page can do at a context menu's focus.
struct EditFlags {
  bool can_copy = false;
  bool can_cut = false;
  bool can_delete = false;
  bool can_edit_richly = false;
  bool can_paste = false;
  bool can_redo = false;
  bool can_select_all = false;
  bool can_undo = false;
};

// What a context menu's media is and can do.
struct MediaFlags {
  bool can_loop = false;
  bool can_print = false;
  bool can_rotate = false;
  bool can_save = false;
  bool can_show_picture_in_picture = false;
  bool can_toggle_controls = false;
  bool has_audio = false;
  bool in_error = false;
  bool is_controls_visible = false;
  bool is_looping = false;
  bool is_muted = false;
  bool is_paused = false;
  bool is_showing_picture_in_picture = false;
};

// What a context menu is over.
enum class MediaType {
  kNone,
  kImage,
  kAudio,
  kVideo,
  kCanvas,
  kFile,
  kPlugin,
};

// The user asked for a context menu over the page, at x, y in its CSS pixels:
// Electron's context-menu. The engine draws none, as Electron draws none.
struct EventContextMenu {
  std::string alt_text;
  std::vector<std::string> dictionary_suggestions;
  EditFlags edit_flags;
  std::string frame_charset;
  std::string frame_url;
  bool has_image_contents = false;
  bool is_editable = false;
  std::string link_text;
  std::string link_url;
  MediaFlags media_flags;
  MediaType media_type;
  std::string misspelled_word;
  std::string page_url;
  std::string selection_text;
  bool spellcheck_enabled = false;
  std::string src_url;
  std::string suggested_filename;
  std::string title_text;
  // The window, numbered by the host from 1.
  int32_t window = 0;
  int32_t x = 0;
  int32_t y = 0;
};

// The size the shell gives a page, a window's or a view's.
struct EventResized {
  int32_t height = 0;
  int32_t width = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// The user chose an entry of the window's menu bar.
struct EventMenuClicked {
  // The menu entry's command.
  int32_t command = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// The mouse's back or forward button, as Electron's app-command names it.
enum class AppCommand {
  kBrowserBackward,
  kBrowserForward,
};

// The user pressed the mouse's back or forward button in the page: Electron's
// app-command on Linux.
struct EventAppCommand {
  AppCommand command;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// What the shell made the window, each time that changes.
struct EventWindowState {
  bool fullscreen = false;
  bool maximized = false;
  bool minimized = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A popup menu closed.
struct EventPopupMenuClosed {
  // The entry chosen, or 0 for none.
  int32_t command = 0;
  int32_t popup = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// The user answered a show_message_box.
struct EventMessageBoxAnswered {
  int32_t box = 0;
  bool checkbox_checked = false;
  // The button chosen.
  int32_t response = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A frame of a page, by Chromium's ids for it.
struct Frame {
  int32_t process = 0;
  int32_t routing = 0;
};

// A navigation in a frame of the page: did-start-navigation.
struct EventNavigationStarted {
  // The frame navigating; left out when Chromium has no frame for it.
  std::optional<Frame> frame;
  // The frame that started the navigation; left out for none.
  std::optional<Frame> initiator;
  bool main_frame = false;
  bool same_document = false;
  std::string url;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A server redirected one: did-redirect-navigation.
struct EventNavigationRedirected {
  // The frame navigating; left out when Chromium has no frame for it.
  std::optional<Frame> frame;
  // The frame that started the navigation; left out for none.
  std::optional<Frame> initiator;
  bool main_frame = false;
  bool same_document = false;
  std::string url;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A document committed: did-navigate, did-frame-navigate or
// did-navigate-in-page.
struct EventNavigationCommitted {
  // The frame navigating; left out when Chromium has no frame for it.
  std::optional<Frame> frame;
  int32_t http_response_code = 0;
  std::string http_status_text;
  // The frame that started the navigation; left out for none.
  std::optional<Frame> initiator;
  bool main_frame = false;
  bool same_document = false;
  std::string url;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// The page navigates a frame itself (a link, a form, a script), or a server
// redirects: the app's will-navigate, will-frame-navigate and will-redirect
// decide, answered with navigation_answer.
struct EventWillNavigate {
  // The engine's number for the question, which the answer names.
  int32_t ask = 0;
  // The frame navigating; left out when Chromium has no frame for it.
  std::optional<Frame> frame;
  // The frame that started the navigation; left out for none.
  std::optional<Frame> initiator;
  bool main_frame = false;
  // A server redirect rather than the page navigating.
  bool redirect = false;
  bool same_document = false;
  std::string url;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A frame failed to load: did-fail-load.
struct EventLoadFailed {
  int32_t error_code = 0;
  std::string error_description;
  std::optional<Frame> frame;
  bool main_frame = false;
  // An error page committed, rather than a committed document failing.
  bool provisional = false;
  std::string url;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A frame other than the main frame finished loading.
struct EventFrameLoaded {
  Frame frame;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A frame was created.
struct EventFrameCreated {
  Frame frame;
  bool main_frame = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// The page's beforeunload asked to stay: the app's will-prevent-unload decides,
// answered with unload_answer.
struct EventWillPreventUnload {
  // The engine's number for the question, which the answer names.
  int32_t ask = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A new document replaced the page: its ports and listeners are gone.
struct EventPageGone {
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// ipcRenderer.send in the page.
struct EventIpcMessage {
  // Its arguments, as the page's structured clone made them JSON.
  std::vector<base::Value> args;
  // The IPC channel.
  std::string channel;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// ipcRenderer.invoke in the page, answered by ipc_reply.
struct EventIpcInvoke {
  // Its arguments, as the page's structured clone made them JSON.
  std::vector<base::Value> args;
  // The IPC channel.
  std::string channel;
  // Names the call in its ipc_reply, from 1.
  int32_t invoke = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// ipcRenderer.sendSync in the page, which waits for its ipc_reply.
struct EventIpcSendSync {
  // Its arguments, as the page's structured clone made them JSON.
  std::vector<base::Value> args;
  // The IPC channel.
  std::string channel;
  // Names the call in its ipc_reply, from 1.
  int32_t invoke = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// ipcRenderer.postMessage in the page: a message and the page's ends of ports.
struct EventIpcPost {
  // The IPC channel.
  std::string channel;
  base::Value message;
  // The page's ports that go with it, each "r" then a number.
  std::vector<std::string> ports;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// Data the page posted on a port whose other end is the main process's.
struct EventPortMessage {
  base::Value data;
  // The port: "m" for one the main process made or "r" for the page's, then a
  // number.
  std::string port;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// The page's end of a port closed.
struct EventPortClosed {
  // The port: "m" for one the main process made or "r" for the page's, then a
  // number.
  std::string port;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// What an execute_javascript gave, or why it gave nothing.
struct EventJavascriptResult {
  // The execute_javascript's number.
  int32_t call = 0;
  // Why it gave nothing. Left out when it gave a result.
  std::optional<std::string> error;
  std::optional<base::Value> result;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A page's request in a scheme its session handles, which the app answers with
// protocol_response.
struct EventProtocolRequest {
  // Its body in base64, when it has one.
  std::optional<std::string> body;
  // Its headers, as [name, value] pairs in order.
  std::vector<std::array<std::string, 2>> headers;
  // Its method.
  std::string method;
  // Names the request in its answers, from 1.
  int32_t request = 0;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
  // Its URL.
  std::string url;
};

// A session.webRequest event of a page's request.
struct EventWebRequest {
  // Set when the request waits for a web_request_answer.
  std::optional<int32_t> ask;
  // onErrorOccurred's error, as Electron names it: net::ERR_ABORTED.
  std::optional<std::string> error;
  WebRequestEvent event;
  // Whether the response came from the cache. Left out when not.
  std::optional<bool> from_cache;
  // The same for each of one request's events, redirects included.
  int32_t id = 0;
  // The server's address, when the engine knows it.
  std::optional<std::string> ip;
  // Its method.
  std::string method;
  // onBeforeRedirect's redirectURL.
  std::optional<std::string> redirect_url;
  // Its referrer, or empty.
  std::string referrer;
  // Its request headers, at the events that have them.
  std::optional<std::vector<std::array<std::string, 2>>> request_headers;
  // Electron's resourceType: mainFrame, subFrame, script, xhr...
  std::string resource_type;
  // Its response headers, at the events that have them.
  std::optional<std::vector<std::array<std::string, 2>>> response_headers;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
  // Its response's status, at the events that have one.
  std::optional<int32_t> status_code;
  // Its response's status line, at the events that have one.
  std::optional<std::string> status_line;
  // Its URL.
  std::string url;
  // The window whose page asked, if a page did.
  std::optional<int32_t> window;
};

// A page's permission request, which waits for a permission_answer.
struct EventPermissionRequest {
  // Names the request in its answer, from 1.
  int32_t ask = 0;
  // media's kinds: video, audio. Left out when it has none.
  std::optional<std::vector<std::string>> media_types;
  // Electron's name for it: media, geolocation, notifications...
  std::string permission;
  // The origin that asked.
  std::string requesting_url;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
  // The window whose page asked, if a page did.
  std::optional<int32_t> window;
};

// A download a page started, as will-download's DownloadItem first reads it. It
// waits for a download_answer.
struct EventWillDownload {
  // Its Content-Disposition header.
  std::string content_disposition;
  // Names the download from here on, from 1.
  int32_t download = 0;
  // Its ETag header.
  std::string etag;
  // The name it would be saved under.
  std::string filename;
  // Whether a user gesture started it.
  bool has_user_gesture = false;
  // The origin that started it.
  std::string initiator_origin;
  // Its Last-Modified header.
  std::string last_modified;
  // Its MIME type.
  std::string mime_type;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
  // When it started, in seconds since the epoch.
  double start_time = 0;
  // Its size, or 0 when unknown.
  double total_bytes = 0;
  // Its URL.
  std::string url;
  // The redirects it followed, `url` last.
  std::vector<std::string> url_chain;
  // The window whose page started it, if a page did.
  std::optional<int32_t> window;
};

// A download's DownloadItem state, by Electron's names.
enum class DownloadState {
  kProgressing,
  kCompleted,
  kCanceled,
  kInterrupted,
};

// How a download goes.
struct EventDownloadUpdated {
  // How fast it goes.
  double bytes_per_second = 0;
  // Whether it can resume.
  bool can_resume = false;
  // Finished for good: completed, canceled, or interrupted past resuming.
  bool done = false;
  // The download, from 1.
  int32_t download = 0;
  // When it finished, in seconds since the epoch. Left out until then.
  std::optional<double> end_time;
  // The name it is saved under.
  std::string filename;
  // Its MIME type.
  std::string mime_type;
  // Whether it is paused.
  bool paused = false;
  // The bytes it has.
  double received_bytes = 0;
  // Where it is saved.
  std::string save_path;
  DownloadState state;
  // Its size, or 0 when unknown.
  double total_bytes = 0;
};

// The answer to a page_call.
struct EventPageResult {
  // The page_call's call.
  int32_t call = 0;
  // Why it failed.
  std::optional<std::string> error;
  std::optional<base::Value> result;
  // The window.
  int32_t window = 0;
};

// An event of one of the page's DevTools clients, which page calls drive.
struct EventDevtoolsEvent {
  // Whether it is webContents.debugger's client's, not the host members'. Left
  // out when not.
  std::optional<bool> debugger;
  // The DevTools event.
  std::string method;
  // Its parameters.
  base::DictValue params;
  // The target it came from, when not the page.
  std::optional<std::string> session_id;
  // The window.
  int32_t window = 0;
};

// webContents.debugger's client went, with its page or for `reason`.
struct EventDebuggerDetached {
  // Why.
  std::string reason;
  // The window.
  int32_t window = 0;
};

// Each enum's value by its name on the wire.
std::string_view NameOf(MediaType value);
std::string_view NameOf(AppCommand value);
std::string_view NameOf(DownloadState value);

// Each line as its reader reads it, tag and all.
base::DictValue WriteLine(const EventReady& line);
base::DictValue WriteLine(const EventRefused& line);
base::DictValue WriteLine(const EventWindowOpened& line);
base::DictValue WriteLine(const EventWindowRefused& line);
base::DictValue WriteLine(const EventWindowOpen& line);
base::DictValue WriteLine(const EventWindowDomReady& line);
base::DictValue WriteLine(const EventWindowLoaded& line);
base::DictValue WriteLine(const EventTitleChanged& line);
base::DictValue WriteLine(const EventWindowClosed& line);
base::DictValue WriteLine(const EventCloseAsked& line);
base::DictValue WriteLine(const EventPageState& line);
base::DictValue WriteLine(const EventFoundInPage& line);
base::DictValue WriteLine(const EventContextMenu& line);
base::DictValue WriteLine(const EventResized& line);
base::DictValue WriteLine(const EventMenuClicked& line);
base::DictValue WriteLine(const EventAppCommand& line);
base::DictValue WriteLine(const EventWindowState& line);
base::DictValue WriteLine(const EventPopupMenuClosed& line);
base::DictValue WriteLine(const EventMessageBoxAnswered& line);
base::DictValue WriteLine(const EventNavigationStarted& line);
base::DictValue WriteLine(const EventNavigationRedirected& line);
base::DictValue WriteLine(const EventNavigationCommitted& line);
base::DictValue WriteLine(const EventWillNavigate& line);
base::DictValue WriteLine(const EventLoadFailed& line);
base::DictValue WriteLine(const EventFrameLoaded& line);
base::DictValue WriteLine(const EventFrameCreated& line);
base::DictValue WriteLine(const EventWillPreventUnload& line);
base::DictValue WriteLine(const EventPageGone& line);
base::DictValue WriteLine(const EventIpcMessage& line);
base::DictValue WriteLine(const EventIpcInvoke& line);
base::DictValue WriteLine(const EventIpcSendSync& line);
base::DictValue WriteLine(const EventIpcPost& line);
base::DictValue WriteLine(const EventPortMessage& line);
base::DictValue WriteLine(const EventPortClosed& line);
base::DictValue WriteLine(const EventJavascriptResult& line);
base::DictValue WriteLine(const EventProtocolRequest& line);
base::DictValue WriteLine(const EventWebRequest& line);
base::DictValue WriteLine(const EventPermissionRequest& line);
base::DictValue WriteLine(const EventWillDownload& line);
base::DictValue WriteLine(const EventDownloadUpdated& line);
base::DictValue WriteLine(const EventPageResult& line);
base::DictValue WriteLine(const EventDevtoolsEvent& line);
base::DictValue WriteLine(const EventDebuggerDetached& line);

}  // namespace domicile::electron_wire

#endif  // COMPONENTS_DOMICILE_COMMON_ELECTRON_EVENTS_H_
