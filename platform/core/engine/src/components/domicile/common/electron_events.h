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

  friend bool operator==(const Scheme&, const Scheme&) = default;
};

// The engine's answer to hello.
struct EventReady {
  // Chrome's full version.
  std::string chrome_version;
  // The apps' own schemes the engine registered as it started.
  std::vector<Scheme> schemes;
  // The engine's own user agent, which Electron's is made from.
  std::string user_agent;

  friend bool operator==(const EventReady&, const EventReady&) = default;
};

// A line the engine refused, or a hello.
struct EventRefused {
  std::string why;

  friend bool operator==(const EventRefused&, const EventRefused&) = default;
};

// An open_window, or an allowed window_open_answer, opened its window.
struct EventWindowOpened {
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventWindowOpened&,
                         const EventWindowOpened&) = default;
};

// A request of the window's the engine refused.
struct EventWindowRefused {
  std::string why;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventWindowRefused&,
                         const EventWindowRefused&) = default;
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
  // The new window's page keeps a handle on its opener (window.opener): false
  // for noopener, noreferrer, a target="_blank" link and a middle click.
  bool keeps_opener = false;
  std::string referrer;
  std::string url;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventWindowOpen&,
                         const EventWindowOpen&) = default;
};

// The main frame's DOMContentLoaded: Electron's dom-ready.
struct EventWindowDomReady {
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventWindowDomReady&,
                         const EventWindowDomReady&) = default;
};

// The page finished loading.
struct EventWindowLoaded {
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventWindowLoaded&,
                         const EventWindowLoaded&) = default;
};

// The page's title changed.
struct EventTitleChanged {
  std::string title;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventTitleChanged&,
                         const EventTitleChanged&) = default;
};

// The window closed.
struct EventWindowClosed {
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventWindowClosed&,
                         const EventWindowClosed&) = default;
};

// The user asked to close the window: the app decides, as a BrowserWindow's
// `close` event.
struct EventCloseAsked {
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventCloseAsked&,
                         const EventCloseAsked&) = default;
};

// How a page's renderer ended, as render-process-gone tells it.
struct ProcessGone {
  // The process's exit code.
  int32_t exit_code = 0;
  // Why, by Electron's name: "crashed".
  std::string reason;

  friend bool operator==(const ProcessGone&, const ProcessGone&) = default;
};

// What the page is now, each time any of it changes.
struct EventPageState {
  std::vector<HistoryEntry> entries;
  // Whether it has the keyboard focus.
  bool focused = false;
  // The main frame's token, as webFrameMain.fromFrameToken takes it.
  std::string frame_token;
  // How its renderer ended. Left out while it runs.
  std::optional<ProcessGone> gone;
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

  friend bool operator==(const EventPageState&,
                         const EventPageState&) = default;
};

// A find_in_page search's last answer, as Electron's found-in-page.
struct EventFoundInPage {
  int32_t active_match_ordinal = 0;
  int32_t matches = 0;
  int32_t request = 0;
  Rect selection;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventFoundInPage&,
                         const EventFoundInPage&) = default;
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

  friend bool operator==(const EditFlags&, const EditFlags&) = default;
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

  friend bool operator==(const MediaFlags&, const MediaFlags&) = default;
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

  friend bool operator==(const EventContextMenu&,
                         const EventContextMenu&) = default;
};

// The size the shell gives a page, a window's or a view's.
struct EventResized {
  int32_t height = 0;
  int32_t width = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventResized&, const EventResized&) = default;
};

// The user chose an entry of the window's menu bar.
struct EventMenuClicked {
  // The menu entry's command.
  int32_t command = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventMenuClicked&,
                         const EventMenuClicked&) = default;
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

  friend bool operator==(const EventAppCommand&,
                         const EventAppCommand&) = default;
};

// What the shell made the window, each time that changes.
struct EventWindowState {
  bool fullscreen = false;
  bool maximized = false;
  bool minimized = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventWindowState&,
                         const EventWindowState&) = default;
};

// A popup menu closed.
struct EventPopupMenuClosed {
  // The entry chosen, or 0 for none.
  int32_t command = 0;
  int32_t popup = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventPopupMenuClosed&,
                         const EventPopupMenuClosed&) = default;
};

// The user answered a show_message_box.
struct EventMessageBoxAnswered {
  int32_t box = 0;
  bool checkbox_checked = false;
  // The button chosen.
  int32_t response = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventMessageBoxAnswered&,
                         const EventMessageBoxAnswered&) = default;
};

// A frame of a page, by Chromium's ids for it.
struct Frame {
  int32_t process = 0;
  int32_t routing = 0;

  friend bool operator==(const Frame&, const Frame&) = default;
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

  friend bool operator==(const EventNavigationStarted&,
                         const EventNavigationStarted&) = default;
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

  friend bool operator==(const EventNavigationRedirected&,
                         const EventNavigationRedirected&) = default;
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
  // The frame's committed origin, as Chromium serializes it: file:// for a
  // file, null for an opaque one.
  std::string origin;
  bool same_document = false;
  std::string url;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventNavigationCommitted&,
                         const EventNavigationCommitted&) = default;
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

  friend bool operator==(const EventWillNavigate&,
                         const EventWillNavigate&) = default;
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

  friend bool operator==(const EventLoadFailed&,
                         const EventLoadFailed&) = default;
};

// A frame other than the main frame finished loading.
struct EventFrameLoaded {
  Frame frame;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventFrameLoaded&,
                         const EventFrameLoaded&) = default;
};

// A frame was created.
struct EventFrameCreated {
  Frame frame;
  bool main_frame = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventFrameCreated&,
                         const EventFrameCreated&) = default;
};

// The page's beforeunload asked to stay: the app's will-prevent-unload decides,
// answered with unload_answer.
struct EventWillPreventUnload {
  // The engine's number for the question, which the answer names.
  int32_t ask = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventWillPreventUnload&,
                         const EventWillPreventUnload&) = default;
};

// A new document replaced the page: its ports and listeners are gone.
struct EventPageGone {
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventPageGone&, const EventPageGone&) = default;
};

// A page's document as it leaves, once another has replaced it: its unload can
// still send.
struct LeavingPage {
  // The frame that held it.
  Frame frame;
  // Its origin, as Chromium serializes it: file:// for a file, null for an
  // opaque one.
  std::string origin;
  // Its URL.
  std::string url;

  friend bool operator==(const LeavingPage&, const LeavingPage&) = default;
};

// ipcRenderer.send in the page.
struct EventIpcMessage {
  // Its arguments, as the page's structured clone made them JSON.
  std::vector<base::Value> args;
  // The IPC channel.
  std::string channel;
  // The document that sent it, when another has replaced it; left out for the
  // page the window shows.
  std::optional<LeavingPage> leaving;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventIpcMessage&,
                         const EventIpcMessage&) = default;
};

// ipcRenderer.invoke in the page, answered by ipc_reply.
struct EventIpcInvoke {
  // Its arguments, as the page's structured clone made them JSON.
  std::vector<base::Value> args;
  // The IPC channel.
  std::string channel;
  // Names the call in its ipc_reply, from 1.
  int32_t invoke = 0;
  // The document that sent it, when another has replaced it; left out for the
  // page the window shows.
  std::optional<LeavingPage> leaving;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventIpcInvoke&,
                         const EventIpcInvoke&) = default;
};

// ipcRenderer.sendSync in the page, which waits for its ipc_reply.
struct EventIpcSendSync {
  // Its arguments, as the page's structured clone made them JSON.
  std::vector<base::Value> args;
  // The IPC channel.
  std::string channel;
  // Names the call in its ipc_reply, from 1.
  int32_t invoke = 0;
  // The document that sent it, when another has replaced it; left out for the
  // page the window shows.
  std::optional<LeavingPage> leaving;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventIpcSendSync&,
                         const EventIpcSendSync&) = default;
};

// ipcRenderer.postMessage in the page: a message and the page's ends of ports.
struct EventIpcPost {
  // The IPC channel.
  std::string channel;
  // The document that sent it, when another has replaced it; left out for the
  // page the window shows.
  std::optional<LeavingPage> leaving;
  base::Value message;
  // The page's ports that go with it, each "r" then a number.
  std::vector<std::string> ports;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventIpcPost&, const EventIpcPost&) = default;
};

// Data the page posted on a port whose other end is the main process's.
struct EventPortMessage {
  base::Value data;
  // The port: "m" for one the main process made or "r" for the page's, then a
  // number.
  std::string port;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventPortMessage&,
                         const EventPortMessage&) = default;
};

// The page's end of a port closed.
struct EventPortClosed {
  // The port: "m" for one the main process made or "r" for the page's, then a
  // number.
  std::string port;
  // The window, numbered by the host from 1.
  int32_t window = 0;

  friend bool operator==(const EventPortClosed&,
                         const EventPortClosed&) = default;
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

  friend bool operator==(const EventJavascriptResult&,
                         const EventJavascriptResult&) = default;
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

  friend bool operator==(const EventProtocolRequest&,
                         const EventProtocolRequest&) = default;
};

// A page wants no more of its request's answer. The app stops sending the body
// and still ends it with protocol_end.
struct EventProtocolCanceled {
  // The protocol_request it is about, from 1.
  int32_t request = 0;

  friend bool operator==(const EventProtocolCanceled&,
                         const EventProtocolCanceled&) = default;
};

// A page took part of a streamed response's body, so the app may send as much
// again.
struct EventProtocolTaken {
  // How many bytes it took.
  int32_t bytes = 0;
  // The protocol_request it is about, from 1.
  int32_t request = 0;

  friend bool operator==(const EventProtocolTaken&,
                         const EventProtocolTaken&) = default;
};

// A session.webRequest event of a page's request.
struct EventWebRequest {
  // Set when the request waits for a web_request_answer.
  std::optional<int32_t> ask;
  // onErrorOccurred's error, as Electron names it: net::ERR_ABORTED.
  std::optional<std::string> error;
  WebRequestEvent event;
  // The frame that asked.
  Frame frame;
  // Whether the response came from the cache. Left out when not.
  std::optional<bool> from_cache;
  // The same for each of one request's events, redirects included.
  int32_t id = 0;
  // The server's address, when the engine knows it.
  std::optional<std::string> ip;
  // Whether that is the page's main frame.
  bool main_frame = false;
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

  friend bool operator==(const EventWebRequest&,
                         const EventWebRequest&) = default;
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

  friend bool operator==(const EventPermissionRequest&,
                         const EventPermissionRequest&) = default;
};

// A page checked a permission (navigator.permissions.query,
// Notification.permission, a device list's labels) in a session with a
// permission check handler: the app's answers for these origins,
// permission_check_answers, are what the next check reads. The engine answered
// this one from what it had.
struct EventPermissionCheck {
  // The origin of the page's main frame.
  std::string embedding_origin;
  // The origin of the frame that checked.
  std::string requesting_origin;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
  // The window whose page checked.
  std::optional<int32_t> window;

  friend bool operator==(const EventPermissionCheck&,
                         const EventPermissionCheck&) = default;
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

  friend bool operator==(const EventWillDownload&,
                         const EventWillDownload&) = default;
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

  friend bool operator==(const EventDownloadUpdated&,
                         const EventDownloadUpdated&) = default;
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

  friend bool operator==(const EventPageResult&,
                         const EventPageResult&) = default;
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

  friend bool operator==(const EventDevtoolsEvent&,
                         const EventDevtoolsEvent&) = default;
};

// webContents.debugger's client went, with its page or for `reason`.
struct EventDebuggerDetached {
  // Why.
  std::string reason;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventDebuggerDetached&,
                         const EventDebuggerDetached&) = default;
};

// console-message's level, by Electron's name.
enum class ConsoleLevel {
  kDebug,
  kInfo,
  kWarning,
  kError,
};

// console-message.
struct EventConsoleMessage {
  // Its level.
  ConsoleLevel level;
  // Its line.
  int32_t line = 0;
  // The message.
  std::string message;
  // Its script's URL.
  std::string source;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventConsoleMessage&,
                         const EventConsoleMessage&) = default;
};

// preload-error: what the preload threw, or a SyntaxError for one that did not
// compile.
struct EventPreloadError {
  // Its message.
  std::string message;
  // Its name.
  std::string name;
  // Its stack; "" for a thrown value with none.
  std::string stack;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventPreloadError&,
                         const EventPreloadError&) = default;
};

// unresponsive, and responsive once the page answers again.
struct EventResponsive {
  // Whether it answers.
  bool responsive = false;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventResponsive&,
                         const EventResponsive&) = default;
};

// enter- and leave-html-full-screen.
struct EventHtmlFullscreen {
  // Whether full screen.
  bool fullscreen = false;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventHtmlFullscreen&,
                         const EventHtmlFullscreen&) = default;
};

// media-started-playing, and media-paused.
struct EventMediaPlaying {
  // Whether playing.
  bool playing = false;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventMediaPlaying&,
                         const EventMediaPlaying&) = default;
};

// audio-state-changed.
struct EventAudible {
  // Whether audible.
  bool audible = false;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventAudible&, const EventAudible&) = default;
};

// page-favicon-updated.
struct EventFavicons {
  // The icons' URLs.
  std::vector<std::string> urls;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventFavicons&, const EventFavicons&) = default;
};

// update-target-url: the link under the pointer.
struct EventTargetUrl {
  // The link; "" for none.
  std::string url;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventTargetUrl&,
                         const EventTargetUrl&) = default;
};

// zoom-changed: Ctrl+wheel or a pinch the page left alone.
struct EventZoomAsked {
  // The window.
  int32_t window = 0;
  // Whether in.
  bool zoom_in = false;

  friend bool operator==(const EventZoomAsked&,
                         const EventZoomAsked&) = default;
};

// did-change-theme-color.
struct EventThemeColor {
  // The color as "#RRGGBB". Left out for none.
  std::optional<std::string> color;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventThemeColor&,
                         const EventThemeColor&) = default;
};

// cursor-changed. A custom one also has its picture.
struct EventCursorChanged {
  // Its type, by Electron's name.
  std::string cursor;
  // A custom one's height.
  std::optional<int32_t> height;
  // A custom one's hotspot.
  std::optional<int32_t> hotspot_x;
  // A custom one's hotspot.
  std::optional<int32_t> hotspot_y;
  // A custom one's picture, a PNG data: URL.
  std::optional<std::string> image;
  // A custom one's scale.
  std::optional<double> scale;
  // A custom one's width.
  std::optional<int32_t> width;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventCursorChanged&,
                         const EventCursorChanged&) = default;
};

// preferred-size-changed, after enable_preferred_size_mode.
struct EventPreferredSize {
  // Its height.
  int32_t height = 0;
  // Its width.
  int32_t width = 0;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventPreferredSize&,
                         const EventPreferredSize&) = default;
};

// content-bounds-updated: the page called window.resizeTo, moveTo or the like.
struct EventContentBounds {
  // Its height.
  int32_t height = 0;
  // Its width.
  int32_t width = 0;
  // The window.
  int32_t window = 0;
  // Its left.
  int32_t x = 0;
  // Its top.
  int32_t y = 0;

  friend bool operator==(const EventContentBounds&,
                         const EventContentBounds&) = default;
};

// before-input-event's kinds of key event.
enum class KeyInputType {
  kKeyDown,
  kKeyUp,
};

// before-input-event's input: a key the page has not seen yet.
struct KeyInput {
  // Whether Alt is held.
  bool alt = false;
  // The physical key, as KeyboardEvent.code names it.
  std::string code;
  // Whether Control is held.
  bool control = false;
  // Whether the key repeats.
  bool is_auto_repeat = false;
  // Whether an input method is composing.
  bool is_composing = false;
  // The key, as KeyboardEvent.key names it.
  std::string key;
  // KeyboardEvent.location: 0 standard, 1 left, 2 right, 3 keypad.
  int32_t location = 0;
  // Whether Meta is held.
  bool meta = false;
  // Its modifiers, by Electron's names.
  std::vector<std::string> modifiers;
  // Whether Shift is held.
  bool shift = false;
  // Down or up.
  KeyInputType type;

  friend bool operator==(const KeyInput&, const KeyInput&) = default;
};

// before-input-event, while the app listens: the key waits for input_answer.
struct EventBeforeInput {
  // Its ask, from 1.
  int32_t ask = 0;
  // The key.
  KeyInput input;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventBeforeInput&,
                         const EventBeforeInput&) = default;
};

// An input event the page gets, by Electron's names: a key's has key_code, a
// mouse event's its position, button and clicks, a wheel's also its deltas.
struct InputEvent {
  // A mouse event's button; left out for none, or one Electron has no name for.
  std::optional<MouseButton> button;
  // A mouse event's clicks.
  std::optional<int32_t> click_count;
  // A wheel's sideways scroll.
  std::optional<double> delta_x;
  // A wheel's scroll.
  std::optional<double> delta_y;
  // A mouse event's place on the screen.
  std::optional<double> global_x;
  // A mouse event's place on the screen.
  std::optional<double> global_y;
  // Whether a wheel's deltas are pixels.
  std::optional<bool> has_precise_scrolling_deltas;
  // A key's, as KeyboardEvent.key names it.
  std::optional<std::string> key_code;
  // Its modifiers, by Electron's names.
  std::vector<std::string> modifiers;
  // A mouse event's movement since the last.
  std::optional<int32_t> movement_x;
  // A mouse event's movement since the last.
  std::optional<int32_t> movement_y;
  // Its type by Electron's name: "rawKeyDown", "mouseMove",
  // "gestureScrollBegin".
  std::string type;
  // A wheel's sideways notches.
  std::optional<double> wheel_ticks_x;
  // A wheel's notches.
  std::optional<double> wheel_ticks_y;
  // A mouse event's place in the page.
  std::optional<double> x;
  // A mouse event's place in the page.
  std::optional<double> y;

  friend bool operator==(const InputEvent&, const InputEvent&) = default;
};

// before-mouse-event, while the app listens: the event waits for input_answer.
struct EventBeforeMouse {
  // Its ask, from 1.
  int32_t ask = 0;
  // The mouse event.
  InputEvent mouse;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventBeforeMouse&,
                         const EventBeforeMouse&) = default;
};

// input-event, while the app listens: an input event that reached the page.
struct EventInputEvent {
  // The event.
  InputEvent event;
  // The window.
  int32_t window = 0;

  friend bool operator==(const EventInputEvent&,
                         const EventInputEvent&) = default;
};

// The challenge.
struct EventLoginAuthInfo {
  // The host that asks.
  std::string host;
  // Whether a proxy asks.
  bool is_proxy = false;
  // Its port.
  int32_t port = 0;
  // Its realm.
  std::string realm;
  // The scheme, lowercase: "basic", "digest", "ntlm", "negotiate".
  std::string scheme;

  friend bool operator==(const EventLoginAuthInfo&,
                         const EventLoginAuthInfo&) = default;
};

// A sign-in a site or a proxy asks for: login.
struct EventLogin {
  // Its ask, from 1, which its answer names.
  int32_t ask = 0;
  // The challenge.
  EventLoginAuthInfo auth_info;
  // The session's partition, "" for the default one.
  std::string session;
  // The page's URL.
  std::string url;
  // The window whose page asked. Left out when no window's page did.
  std::optional<int32_t> window;

  friend bool operator==(const EventLogin&, const EventLogin&) = default;
};

// Electron's CertificatePrincipal: who a certificate names.
struct CertificatePrincipal {
  // Its common name.
  std::string commonName;
  // Its country.
  std::string country;
  // Its locality.
  std::string locality;
  // Its organizations.
  std::vector<std::string> organizations;
  // Its organizational units.
  std::vector<std::string> organizationUnits;
  // Its state or province.
  std::string state;

  friend bool operator==(const CertificatePrincipal&,
                         const CertificatePrincipal&) = default;
};

// Electron's Certificate, without its issuer's: a chain lists those.
struct Certificate {
  // Its PEM.
  std::string data;
  // "sha256/" and the base64 of its DER's SHA-256.
  std::string fingerprint;
  // Who issued it.
  CertificatePrincipal issuer;
  // Its issuer's common name.
  std::string issuerName;
  // Its serial number, in hex.
  std::string serialNumber;
  // Who it names.
  CertificatePrincipal subject;
  // Its subject's common name.
  std::string subjectName;
  // When it expires, in seconds since the epoch.
  double validExpiry = 0;
  // When it starts, in seconds since the epoch.
  double validStart = 0;

  friend bool operator==(const Certificate&, const Certificate&) = default;
};

// A certificate the engine could not verify: certificate-error.
struct EventCertificateError {
  // Its ask, from 1, which its answer names.
  int32_t ask = 0;
  // The certificate, then each issuer's the engine could parse, in order.
  std::vector<Certificate> chain;
  // net's name for the error, "net::ERR_CERT_AUTHORITY_INVALID".
  std::string error;
  // Whether the page's main frame asked.
  bool is_main_frame = false;
  // The session's partition, "" for the default one.
  std::string session;
  // The URL asked for.
  std::string url;
  // The window whose page asked. Left out when no window's page did.
  std::optional<int32_t> window;

  friend bool operator==(const EventCertificateError&,
                         const EventCertificateError&) = default;
};

// A client certificate a site asks for, from the ones the system has:
// select-client-certificate.
struct EventSelectClientCertificate {
  // Its ask, from 1, which its answer names.
  int32_t ask = 0;
  // Each certificate offered, as its chain. Never none.
  std::vector<std::vector<Certificate>> chains;
  // The session's partition, "" for the default one.
  std::string session;
  // The site's host and port, "a.test:443".
  std::string url;
  // The window whose page asked. Left out when no window's page did.
  std::optional<int32_t> window;

  friend bool operator==(const EventSelectClientCertificate&,
                         const EventSelectClientCertificate&) = default;
};

// The answer to a session_call: its result, or why it failed.
struct EventSessionResult {
  // The session_call's call.
  int32_t call = 0;
  // Why it failed.
  std::optional<std::string> error;
  std::optional<base::Value> result;

  friend bool operator==(const EventSessionResult&,
                         const EventSessionResult&) = default;
};

// Why a cookie changed, as session.cookies' `changed` names it.
enum class CookieChangeCause {
  kInserted,
  kInsertedNoChangeOverwrite,
  kInsertedNoValueChangeOverwrite,
  kExplicit,
  kOverwrite,
  kExpired,
  kEvicted,
  kExpiredOverwrite,
};

// Electron's Cookie, as session.cookies shows it.
struct Cookie {
  // Its domain.
  std::string domain;
  // When it expires, in seconds since the epoch. Left out for a session cookie.
  std::optional<double> expirationDate;
  // Whether it is sent only to its own host.
  bool hostOnly = false;
  // Whether pages' scripts can't read it.
  bool httpOnly = false;
  // Its name.
  std::string name;
  // Its path.
  std::string path;
  // Its SameSite.
  CookieSameSite sameSite;
  // Whether it is sent only over secure connections.
  bool secure = false;
  // Whether it ends with the session: it has no expirationDate.
  bool session = false;
  // Its value.
  std::string value;

  friend bool operator==(const Cookie&, const Cookie&) = default;
};

// A change to the cookies of a session the app watches (session_call
// cookies_watch): session.cookies' `changed`.
struct EventCookieChanged {
  // Why it changed.
  CookieChangeCause cause;
  // The cookie.
  Cookie cookie;
  // Whether the cookie was removed.
  bool removed = false;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;

  friend bool operator==(const EventCookieChanged&,
                         const EventCookieChanged&) = default;
};

// A page's resource hint opened a connection: Session's `preconnect`.
struct EventPreconnect {
  // Whether the connection may send credentials.
  bool allow_credentials = false;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
  // The URL it connected to.
  std::string url;

  friend bool operator==(const EventPreconnect&,
                         const EventPreconnect&) = default;
};

// A dictionary the engine checks spelling with is loaded: every session's
// `spellcheck-dictionary-initialized`, as the app's sessions share the engine's
// dictionaries.
struct EventSpellcheckDictionaryInitialized {
  // Its language, "en-US".
  std::string language;

  friend bool operator==(const EventSpellcheckDictionaryInitialized&,
                         const EventSpellcheckDictionaryInitialized&) = default;
};

// The engine learned more of its GPU: app's `gpu-info-update`.
struct EventGpuInfoUpdate {

  friend bool operator==(const EventGpuInfoUpdate&,
                         const EventGpuInfoUpdate&) = default;
};

// How far a service worker is in running, as Electron's
// `running-status-changed` names it.
enum class ServiceWorkerRunningStatus {
  kStarting,
  kRunning,
  kStopping,
  kStopped,
};

// A service worker that runs: Electron's ServiceWorkerInfo, by its version.
struct RunningServiceWorker {
  // The process it runs in.
  int32_t render_process_id = 0;
  // Its scope.
  std::string scope;
  // Its script's URL.
  std::string script_url;
  // Its version.
  int64_t version_id = 0;

  friend bool operator==(const RunningServiceWorker&,
                         const RunningServiceWorker&) = default;
};

// A service worker of a session whose workers the app watches (session_call
// service_workers_watch) starts or stops running: ServiceWorkers'
// `running-status-changed`.
struct EventServiceWorkerRunningStatus {
  // How far it is.
  ServiceWorkerRunningStatus running_status;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
  // Its version.
  int64_t version_id = 0;
  // With running, the worker.
  std::optional<RunningServiceWorker> worker;

  friend bool operator==(const EventServiceWorkerRunningStatus&,
                         const EventServiceWorkerRunningStatus&) = default;
};

// A service worker registered for a session whose workers the app watches:
// ServiceWorkers' `registration-completed`.
struct EventServiceWorkerRegistrationCompleted {
  // Its scope.
  std::string scope;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;

  friend bool operator==(const EventServiceWorkerRegistrationCompleted&,
                         const EventServiceWorkerRegistrationCompleted&) = default;
};

// A service worker of a session whose workers the app watches logged to its
// console: ServiceWorkers' `console-message`.
struct EventServiceWorkerConsoleMessage {
  // Its level: 0 verbose, 1 info, 2 warning, 3 error.
  int32_t level = 0;
  // The line it was logged from.
  int32_t line_number = 0;
  // What it logged.
  std::string message;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
  // Electron's name for where it came from: "javascript", "console-api".
  std::string source;
  // The script it was logged from.
  std::string source_url;
  // The worker's version.
  int64_t version_id = 0;

  friend bool operator==(const EventServiceWorkerConsoleMessage&,
                         const EventServiceWorkerConsoleMessage&) = default;
};

// Each enum's value by its name on the wire.
std::string_view NameOf(MediaType value);
std::string_view NameOf(AppCommand value);
std::string_view NameOf(DownloadState value);
std::string_view NameOf(ConsoleLevel value);
std::string_view NameOf(KeyInputType value);
std::string_view NameOf(CookieChangeCause value);
std::string_view NameOf(ServiceWorkerRunningStatus value);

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
base::DictValue WriteLine(const EventProtocolCanceled& line);
base::DictValue WriteLine(const EventProtocolTaken& line);
base::DictValue WriteLine(const EventWebRequest& line);
base::DictValue WriteLine(const EventPermissionRequest& line);
base::DictValue WriteLine(const EventPermissionCheck& line);
base::DictValue WriteLine(const EventWillDownload& line);
base::DictValue WriteLine(const EventDownloadUpdated& line);
base::DictValue WriteLine(const EventPageResult& line);
base::DictValue WriteLine(const EventDevtoolsEvent& line);
base::DictValue WriteLine(const EventDebuggerDetached& line);
base::DictValue WriteLine(const EventConsoleMessage& line);
base::DictValue WriteLine(const EventPreloadError& line);
base::DictValue WriteLine(const EventResponsive& line);
base::DictValue WriteLine(const EventHtmlFullscreen& line);
base::DictValue WriteLine(const EventMediaPlaying& line);
base::DictValue WriteLine(const EventAudible& line);
base::DictValue WriteLine(const EventFavicons& line);
base::DictValue WriteLine(const EventTargetUrl& line);
base::DictValue WriteLine(const EventZoomAsked& line);
base::DictValue WriteLine(const EventThemeColor& line);
base::DictValue WriteLine(const EventCursorChanged& line);
base::DictValue WriteLine(const EventPreferredSize& line);
base::DictValue WriteLine(const EventContentBounds& line);
base::DictValue WriteLine(const EventBeforeInput& line);
base::DictValue WriteLine(const EventBeforeMouse& line);
base::DictValue WriteLine(const EventInputEvent& line);
base::DictValue WriteLine(const EventLogin& line);
base::DictValue WriteLine(const EventCertificateError& line);
base::DictValue WriteLine(const EventSelectClientCertificate& line);
base::DictValue WriteLine(const EventSessionResult& line);
base::DictValue WriteLine(const EventCookieChanged& line);
base::DictValue WriteLine(const EventPreconnect& line);
base::DictValue WriteLine(const EventSpellcheckDictionaryInitialized& line);
base::DictValue WriteLine(const EventGpuInfoUpdate& line);
base::DictValue WriteLine(const EventServiceWorkerRunningStatus& line);
base::DictValue WriteLine(const EventServiceWorkerRegistrationCompleted& line);
base::DictValue WriteLine(const EventServiceWorkerConsoleMessage& line);

}  // namespace domicile::electron_wire

#endif  // COMPONENTS_DOMICILE_COMMON_ELECTRON_EVENTS_H_
