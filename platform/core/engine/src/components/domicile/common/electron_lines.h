// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT
//
// Generated from `platform/app-runtimes/electron/wire/electron.schema.json`
// by `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change the
// schema and run `bun run generate` in `platform/sdk/core`.
//
// The Electron socket's lines electron-host writes, as structs, and their
// reader. A key it does not know is ignored.

#ifndef COMPONENTS_DOMICILE_COMMON_ELECTRON_LINES_H_
#define COMPONENTS_DOMICILE_COMMON_ELECTRON_LINES_H_

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/types/expected.h"
#include "base/values.h"

namespace domicile::electron_wire {

struct MenuEntry;

// The app's first line: what it is, which its pages are told.
struct RequestHello {
  // The app's desktop id, never empty.
  std::string app_id;
  // process.versions.electron in its pages. Never empty.
  std::string electron_version;
  // Where the app's pages keep their data. Never the profile's own.
  std::string partition;
  // process.resourcesPath in its pages, absolute.
  std::string resources_path;
  // The protocol's version, 1.
  int32_t version = 0;
};

// One entry of a page's history: an address and its title.
struct HistoryEntry {
  std::string title;
  std::string url;
};

// navigationHistory.restore: the history a page opens with and the entry it
// shows.
struct History {
  // Oldest first; never empty.
  std::vector<HistoryEntry> entries;
  // The entry the page shows.
  int32_t index = 0;
};

// Node.js in a window's page, as Electron gives a window that isn't sandboxed:
// its preload loads through Node's require, in its own world, or in the page's
// without context isolation.
struct Node {
  // The app's directory, which a page that isn't a file searches for modules
  // from.
  std::string app_path = "";
  // contextIsolation: the preload runs in a world of its own, not the page's.
  bool context_isolation = true;
  // The main process's environment, which the page's process.env is. Left out
  // for none.
  std::optional<base::flat_map<std::string, std::string>> env;
  // nodeIntegration: Node's require and globals in the page's own world too.
  // Electron gives them only without context isolation.
  bool integration = false;
  // The preload's file, absolute, for Node's require. Left out for none.
  std::optional<std::string> preload;
};

// Opens window `window` at `url`; then `window_opened` or `window_refused`.
struct RequestOpenWindow {
  // webPreferences.additionalArguments, in the page's process.argv. Left out
  // for none.
  std::optional<std::vector<std::string>> arguments;
  // Whether the window opens hidden, as `show: false`. Never a view.
  bool hidden = false;
  // navigationHistory.restore: the page opens with this history at entry
  // `index`, whose address `url` is, instead of loading `url`.
  std::optional<History> history;
  // Node.js in the page of a window that isn't sandboxed; left out when it is.
  // Its preload is a file Node loads, so the top-level `preload` is left out.
  std::optional<Node> node;
  // The preload's source, run before each page's own scripts, for a sandboxed
  // page. Left out for none, and for a page with `node`.
  std::optional<std::string> preload;
  // Its session's Electron partition. Left out or empty for the app's own
  // session.
  std::optional<std::string> session;
  // A window's own title, which the desktop shows over its page's. Left out for
  // none; never a view's.
  std::optional<std::string> title;
  std::string url;
  // webContents.setUserAgent's, over its session's, from its first load. Left
  // out for its session's.
  std::optional<std::string> user_agent;
  // A WebContentsView's page rather than a BrowserWindow's: listed to the shell
  // only while a window holds it (`set_views`).
  bool view = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// Whether the app's setWindowOpenHandler lets a page's new window open.
enum class WindowOpenAction {
  kAllow,
  kDeny,
};

// The app's answer to a page's `window_open`. An allowed window opens where the
// page asked, with open_window's other keys, and is window `window`.
struct RequestWindowOpenAnswer {
  WindowOpenAction action;
  // webPreferences.additionalArguments, in the page's process.argv. Left out
  // for none.
  std::optional<std::vector<std::string>> arguments;
  // The engine's number for the question, which the answer names.
  int32_t ask = 0;
  // Whether the window opens hidden, as `show: false`. Never a view.
  bool hidden = false;
  // Node.js in the page of a window that isn't sandboxed; left out when it is.
  // Its preload is a file Node loads, so the top-level `preload` is left out.
  std::optional<Node> node;
  // The preload's source, run before each page's own scripts, for a sandboxed
  // page. Left out for none, and for a page with `node`.
  std::optional<std::string> preload;
  // Its session's Electron partition. Left out or empty for the app's own
  // session.
  std::optional<std::string> session;
  // A window's own title, which the desktop shows over its page's. Left out for
  // none; never a view's.
  std::optional<std::string> title;
  // webContents.setUserAgent's, over its session's, from its first load. Left
  // out for its session's.
  std::optional<std::string> user_agent;
  // A WebContentsView's page rather than a BrowserWindow's: listed to the shell
  // only while a window holds it (`set_views`).
  bool view = false;
  // The window, numbered by the host from 1.
  std::optional<int32_t> window;
};

// Where a window holds one of its views, in CSS pixels from the top left of the
// window's page, as the app asked: the shell lays the view out there or
// elsewhere.
struct ViewPlacement {
  int32_t height = 0;
  bool hidden = false;
  int32_t width = 0;
  // The view's number.
  int32_t window = 0;
  int32_t x = 0;
  int32_t y = 0;
};

// contentView.addChildView and friends: the views a window holds.
struct RequestSetViews {
  // Bottom first, replacing those it held.
  std::vector<ViewPlacement> views;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// webContents.loadURL.
struct RequestLoadUrl {
  std::string url;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// win.focus.
struct RequestFocusWindow {
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// navigationHistory.goToIndex, and goBack and goForward.
struct RequestGoToIndex {
  // An index the last page_state listed.
  int32_t index = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// navigationHistory.clear: every entry but the one shown.
struct RequestClearHistory {
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// navigationHistory.removeEntryAtIndex.
struct RequestRemoveHistoryEntry {
  // An index the last page_state listed, not the one shown.
  int32_t index = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// Whether the window's webContents has a will-navigate, will-frame-navigate or
// will-redirect listener: only then do its navigations wait on a
// navigation_answer.
struct RequestNavigationListen {
  bool listening = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// Whether a navigation `will_navigate` asked about goes on.
struct RequestNavigationAnswer {
  // The engine's number for the question, which the answer names.
  int32_t ask = 0;
  bool proceed = false;
};

// Whether a page whose `beforeunload` asked to stay leaves anyway.
struct RequestUnloadAnswer {
  // The engine's number for the question, which the answer names.
  int32_t ask = 0;
  bool unload = false;
};

// What webContents.undo and the rest of the Edit menu do at the page's focus.
enum class EditCommand {
  kUndo,
  kRedo,
  kCut,
  kCopy,
  kPaste,
  kPasteAndMatchStyle,
  kDelete,
  kSelectAll,
  kUnselect,
  kCenterSelection,
};

// webContents.undo and the rest of the Edit menu, at the page's focus.
struct RequestEdit {
  EditCommand command;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// webContents.replace, or replaceMisspelling.
struct RequestReplace {
  // replaceMisspelling rather than replace.
  bool misspelling = false;
  std::string text;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// webContents.findInPage; answered by found_in_page.
struct RequestFindInPage {
  bool find_next = false;
  bool forward = false;
  bool match_case = false;
  // The app's number for the search, from 1.
  int32_t request = 0;
  // Never empty.
  std::string text;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// What webContents.stopFindInPage does with the match it found.
enum class StopFindAction {
  kClearSelection,
  kKeepSelection,
  kActivateSelection,
};

// webContents.stopFindInPage.
struct RequestStopFindInPage {
  StopFindAction action;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// win.setTitle, and a page title the app let through.
struct RequestSetTitle {
  std::string title;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// win.hide, and win.show with false.
struct RequestSetHidden {
  bool hidden = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// app.userAgentFallback: the user agent of each session without its own.
struct RequestSetUserAgentFallback {
  std::string user_agent;
};

// win.maximize, minimize, setFullScreen and their undoing: what the app asks
// the shell to make the window. The shell decides, and says what it did with
// window_state.
struct RequestSetWindowState {
  bool fullscreen = false;
  bool maximized = false;
  bool minimized = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// win.flashFrame: whether the window asks for the user's attention.
struct RequestFlashFrame {
  bool flash = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// win.setIgnoreMouseEvents: the pointer goes through the window.
struct RequestSetIgnoreMouseEvents {
  bool ignore = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// A rectangle of a window's page, in its CSS pixels from its top left.
struct Rect {
  int32_t height = 0;
  int32_t width = 0;
  int32_t x = 0;
  int32_t y = 0;
};

// win.setShape: the window draws and takes input only within `rects`.
struct RequestSetShape {
  std::vector<Rect> rects;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// Menu.closePopup: puts the popup away, if it still shows.
struct RequestClosePopupMenu {
  // The popup_menu's number, from 1.
  int32_t popup = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// win.close: the page may refuse.
struct RequestCloseWindow {
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// win.destroy: closes without asking.
struct RequestDestroyWindow {
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// What a menu entry is, as Electron's MenuItem type names it.
enum class MenuItemType {
  kNormal,
  kSeparator,
  kSubmenu,
  kCheckbox,
  kRadio,
};

// One entry of a menu the shell draws, with only what it shows.
struct MenuEntry {
  // The keys that press it, as Electron spells an accelerator. Left out for
  // none.
  std::optional<std::string> accelerator;
  // Whether a checkbox or radio entry shows its check.
  bool checked = false;
  // Whether it can be pressed.
  bool enabled = false;
  // Its icon as a PNG data: URL. Left out for none.
  std::optional<std::string> icon;
  // Names the entry in its menu_clicked, from 1.
  int32_t id = 0;
  // Its text, with Electron's & before an access key.
  std::string label;
  // A submenu entry's entries, at most 16 submenus deep. Left out for none.
  std::optional<std::vector<MenuEntry>> submenu;
  MenuItemType type;
  // Whether it shows.
  bool visible = false;
};

// Menu.setApplicationMenu and BrowserWindow.setMenu: the menu bar the shell
// draws over the window.
struct RequestSetMenuBar {
  // Hidden until the user presses Alt.
  bool auto_hide = false;
  // The menu as the menu bar draws it, or null for no menu bar.
  std::optional<std::vector<MenuEntry>> menu;
  // Whether the menu bar shows.
  bool visible = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// Menu.popup: the shell draws the menu over the window, and says
// popup_menu_closed when it goes.
struct RequestPopupMenu {
  // Its entries, at least one.
  std::vector<MenuEntry> menu;
  // Names this popup in its popup_menu_closed, from 1.
  int32_t popup = 0;
  // The window, numbered by the host from 1.
  int32_t window = 0;
  // Where, in CSS pixels from the page's left; with y, or else the last press.
  std::optional<int32_t> x;
  // Where, in CSS pixels from the page's top; with x, or else the last press.
  std::optional<int32_t> y;
};

// The kind of box dialog.showMessageBox asks for, which picks its icon.
enum class MessageBoxType {
  kNone,
  kInfo,
  kError,
  kQuestion,
  kWarning,
};

// dialog.showMessageBox over the window, which the engine answers with
// message_box_answered.
struct RequestShowMessageBox {
  // Names the box in its message_box_answered, from 1.
  int32_t box = 0;
  MessageBoxType box_type;
  // The buttons' labels, 1 to 16.
  std::vector<std::string> buttons;
  // The button Escape presses.
  int32_t cancel_id = 0;
  // Whether the checkbox starts checked.
  bool checkbox_checked = false;
  // The checkbox's label, or empty for no checkbox.
  std::string checkbox_label;
  // The button Enter presses, or -1 for none.
  int32_t default_id = 0;
  // The text under the message.
  std::string detail;
  // The box's main text.
  std::string message;
  // The box's title.
  std::string title;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// webContents.send: a message to the page's ipcRenderer.
struct RequestIpcSend {
  // Its arguments, as the page's structured clone made them JSON.
  std::vector<base::Value> args;
  // The IPC channel.
  std::string channel;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// webContents.postMessage: a message and the main process's ends of ports to
// the page.
struct RequestIpcPost {
  // The IPC channel.
  std::string channel;
  base::Value message;
  // The main process's own ports that go with it, each "m" then a number. Left
  // out for none.
  std::optional<std::vector<std::string>> ports;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// MessagePortMain.postMessage: data on a port whose other end is the page's.
struct RequestPortPost {
  base::Value data;
  // The port: "m" for one the main process made or "r" for the page's, then a
  // number.
  std::string port;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// MessagePortMain.close: the main process closed a port.
struct RequestPortClose {
  // The port: "m" for one the main process made or "r" for the page's, then a
  // number.
  std::string port;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// webContents.executeJavaScript: runs code in the page's main world, answered
// by javascript_result.
struct RequestExecuteJavascript {
  // Names the call in its javascript_result, from 1.
  int32_t call = 0;
  // The script.
  std::string code;
  // Run it as if the user had acted.
  bool user_gesture = false;
  // The window, numbered by the host from 1.
  int32_t window = 0;
};

// ipcMain.handle's answer to an ipc_invoke or ipc_send_sync: its result, or the
// error it threw.
struct RequestIpcReply {
  // What the handler threw. Left out when it returned.
  std::optional<std::string> error;
  // The ipc_invoke's or ipc_send_sync's number, from 1.
  int32_t invoke = 0;
  std::optional<base::Value> result;
};

// protocol.handle: the session's pages' requests for a scheme go to the app as
// protocol_request.
struct RequestHandleProtocol {
  // The scheme, without its colon.
  std::string scheme;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
};

// protocol.unhandle: the session's requests for a scheme no longer go to the
// app.
struct RequestUnhandleProtocol {
  // The scheme, without its colon.
  std::string scheme;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
};

// A protocol handler's answer: a response with one of body, file and stream, or
// the error it threw.
struct RequestProtocolResponse {
  // The whole body, in base64.
  std::optional<std::string> body;
  // Why the handler failed, instead of a response.
  std::optional<std::string> error;
  // An absolute path whose file is the body.
  std::optional<std::string> file;
  // The response's headers, as [name, value] pairs in order.
  std::optional<std::vector<std::array<std::string, 2>>> headers;
  // The protocol_request it answers, from 1.
  int32_t request = 0;
  // The response's status, from 100 to 599.
  std::optional<int32_t> status;
  // The body comes in protocol_data lines, then protocol_end.
  std::optional<bool> stream;
};

// A piece of a streamed response's body.
struct RequestProtocolData {
  // The piece, in base64.
  std::string data;
  // The protocol_request it answers, from 1.
  int32_t request = 0;
};

// A streamed response's end: complete, or why it broke off.
struct RequestProtocolEnd {
  // Why it broke off. Left out when complete.
  std::optional<std::string> error;
  // The protocol_request it answers, from 1.
  int32_t request = 0;
};

// A session.webRequest event, in the order a request meets them.
enum class WebRequestEvent {
  kBeforeRequest,
  kBeforeSendHeaders,
  kSendHeaders,
  kHeadersReceived,
  kResponseStarted,
  kBeforeRedirect,
  kCompleted,
  kErrorOccurred,
};

// The webRequest events the session's listeners hear, replacing those it heard.
struct RequestWebRequestListen {
  // The events.
  std::vector<WebRequestEvent> events;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
};

// A listener's answer to a waiting web_request. Empty, it changes nothing.
struct RequestWebRequestAnswer {
  // The web_request's ask, from 1.
  int32_t ask = 0;
  // Cancel the request.
  bool cancel = false;
  // onBeforeRequest's redirectURL.
  std::optional<std::string> redirect_url;
  // onBeforeSendHeaders's requestHeaders: all of them, replacing the request's.
  std::optional<std::vector<std::array<std::string, 2>>> request_headers;
  // onHeadersReceived's responseHeaders, replacing the response's.
  std::optional<std::vector<std::array<std::string, 2>>> response_headers;
  // onHeadersReceived's statusLine, an HTTP status line.
  std::optional<std::string> status_line;
};

// The session's permission request handler is set, or cleared when `handle` is
// false: its pages' permission requests go to the app, or are the shell's.
struct RequestPermissionHandler {
  // Whether the app answers the session's permission requests.
  bool handle = false;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
};

// The handler's answer to a permission_request.
struct RequestPermissionAnswer {
  // The permission_request's ask, from 1.
  int32_t ask = 0;
  // Whether to grant it.
  bool granted = false;
};

// The app's answer to a will_download: save it at `path`, cancel it, or, with
// neither, ask the user where.
struct RequestDownloadAnswer {
  // Cancel the download.
  bool cancel = false;
  // The will_download's download, from 1.
  int32_t download = 0;
  // An absolute path to save it at.
  std::optional<std::string> path;
};

// What download_control does: DownloadItem's pause, resume or cancel.
enum class DownloadAction {
  kPause,
  kResume,
  kCancel,
};

// What the app does to a download.
struct RequestDownloadControl {
  DownloadAction action;
  // The download, from 1.
  int32_t download = 0;
};

// Electron's CookiesGetFilter. Left out, it matches every cookie.
struct RequestSessionCallCookiesGetFilter {
  // Only cookies of this domain or one inside it.
  std::optional<std::string> domain;
  // Only HttpOnly cookies, or only others.
  std::optional<bool> http_only;
  // Only cookies of this name.
  std::optional<std::string> name;
  // Only cookies of this path.
  std::optional<std::string> path;
  // Only Secure cookies, or only others.
  std::optional<bool> secure;
  // Only session cookies, or only others.
  std::optional<bool> session;
  // Only cookies a request to this URL would carry.
  std::optional<std::string> url;
};

// cookies.get: the cookies `filter` matches.
struct RequestSessionCallCookiesGet {
  // Electron's CookiesGetFilter. Left out, it matches every cookie.
  std::optional<RequestSessionCallCookiesGetFilter> filter;
};

// A cookie's SameSite, as Electron names it.
enum class CookieSameSite {
  kUnspecified,
  kNoRestriction,
  kLax,
  kStrict,
};

// Electron's CookiesSetDetails.
struct RequestSessionCallCookiesSetDetails {
  // Its domain; host-only when left out.
  std::optional<std::string> domain;
  // When it expires, in seconds since the epoch; a session cookie when left
  // out.
  std::optional<double> expiration_date;
  // Whether it is HttpOnly.
  bool http_only = false;
  // Its name: "" when left out.
  std::optional<std::string> name;
  // Its path.
  std::optional<std::string> path;
  std::optional<CookieSameSite> same_site;
  // Whether it is Secure.
  bool secure = false;
  // The URL the cookie is for.
  std::string url;
  // Its value: "" when left out.
  std::optional<std::string> value;
};

// cookies.set.
struct RequestSessionCallCookiesSet {
  // Electron's CookiesSetDetails.
  RequestSessionCallCookiesSetDetails details;
};

// cookies.remove: the cookie `name` that requests to `url` carry.
struct RequestSessionCallCookiesRemove {
  // The cookie's name.
  std::string name;
  // The URL.
  std::string url;
};

// cookies.flushStore.
struct RequestSessionCallCookiesFlush {
};

// The session's cookie changes come as cookie_changed from now on.
struct RequestSessionCallCookiesWatch {
};

// clearStorageData.
struct RequestSessionCallClearStorageData {
  // Only this origin's, a URL.
  std::optional<std::string> origin;
  // Only these, by Electron's names: cookies, filesystem, indexdb,
  // localstorage, shadercache, websql, serviceworkers, cachestorage. Every one
  // when left out.
  std::optional<std::vector<std::string>> storages;
};

// clearCache.
struct RequestSessionCallClearCache {
};

// setUserAgent, for the session's pages from now on.
struct RequestSessionCallSetUserAgent {
  // The user agent.
  std::string user_agent;
};

// clearData's originMatchingMode.
enum class OriginMatchingMode {
  kThirdPartiesIncluded,
  kOriginInAllContexts,
};

// clearData.
struct RequestSessionCallClearData {
  // Leave the network connections open.
  bool avoid_closing_connections = false;
  // Only these, by Electron's names. Every type when left out.
  std::optional<std::vector<std::string>> data_types;
  // Every origin's but these, as URLs. Never with `origins`.
  std::optional<std::vector<std::string>> exclude_origins;
  std::optional<OriginMatchingMode> origin_matching_mode;
  // Only these origins' data, as URLs.
  std::optional<std::vector<std::string>> origins;
};

// clearAuthCache.
struct RequestSessionCallClearAuthCache {
};

// clearCodeCaches.
struct RequestSessionCallClearCodeCaches {
  // Only these scripts' caches. Every one when left out.
  std::optional<std::vector<std::string>> urls;
};

// resolveHost's cacheUsage.
enum class HostCacheUsage {
  kAllowed,
  kStaleAllowed,
  kDisallowed,
};

// resolveHost's queryType.
enum class DnsQueryType {
  kA,
  kAAAA,
};

// resolveHost's secureDnsPolicy.
enum class SecureDnsPolicy {
  kAllow,
  kDisable,
};

// resolveHost's source.
enum class HostResolverSource {
  kAny,
  kSystem,
  kDns,
  kMdns,
  kLocalOnly,
};

// resolveHost.
struct RequestSessionCallResolveHost {
  std::optional<HostCacheUsage> cache_usage;
  // The host name.
  std::string host;
  std::optional<DnsQueryType> query_type;
  std::optional<SecureDnsPolicy> secure_dns_policy;
  std::optional<HostResolverSource> source;
};

// preconnect.
struct RequestSessionCallPreconnectSockets {
  // How many sockets, from 1 to 6.
  int32_t sockets = 0;
  // The URL to connect to.
  std::string url;
};

// storagePath: where the engine keeps the session's data.
struct RequestSessionCallStoragePath {
};

// setCodeCachePath.
struct RequestSessionCallSetCodeCachePath {
  // An absolute path.
  std::string path;
};

// clearSharedDictionaryCache.
struct RequestSessionCallClearSharedDictionaryCache {
};

// clearSharedDictionaryCacheForIsolationKey.
struct RequestSessionCallClearSharedDictionaryCacheForIsolationKey {
  // The frame's origin, a URL.
  std::string frame_origin;
  // Its top-level site, a URL.
  std::string top_frame_site;
};

// getSharedDictionaryInfo.
struct RequestSessionCallGetSharedDictionaryInfo {
  // The frame's origin, a URL.
  std::string frame_origin;
  // Its top-level site, a URL.
  std::string top_frame_site;
};

// getSharedDictionaryUsageInfo.
struct RequestSessionCallGetSharedDictionaryUsageInfo {
};

// serviceWorkers: the session's service workers' changes come as service_worker
// from now on, and the result is those running.
struct RequestSessionCallServiceWorkersWatch {
};

// Which one its `method` names.
using RequestSessionCallMethod = std::variant<
    RequestSessionCallCookiesGet,
    RequestSessionCallCookiesSet,
    RequestSessionCallCookiesRemove,
    RequestSessionCallCookiesFlush,
    RequestSessionCallCookiesWatch,
    RequestSessionCallClearStorageData,
    RequestSessionCallClearCache,
    RequestSessionCallSetUserAgent,
    RequestSessionCallClearData,
    RequestSessionCallClearAuthCache,
    RequestSessionCallClearCodeCaches,
    RequestSessionCallResolveHost,
    RequestSessionCallPreconnectSockets,
    RequestSessionCallStoragePath,
    RequestSessionCallSetCodeCachePath,
    RequestSessionCallClearSharedDictionaryCache,
    RequestSessionCallClearSharedDictionaryCacheForIsolationKey,
    RequestSessionCallGetSharedDictionaryInfo,
    RequestSessionCallGetSharedDictionaryUsageInfo,
    RequestSessionCallServiceWorkersWatch>;

// A call on a session, which the engine answers with a session_result under its
// `call`. Its `method` names which.
struct RequestSessionCall {
  // Names the call in its session_result, from 1.
  int32_t call = 0;
  // The session, by its Electron partition: "" for the app's own.
  std::string session;
  RequestSessionCallMethod method;
};

// reloadIgnoringCache.
struct RequestPageCallReloadIgnoringCache {
};

// insertCSS, in the main frame's document; the result is its key.
struct RequestPageCallInsertCss {
  // The style sheet.
  std::string css;
  // Whether it is a user style sheet, rather than the author's.
  bool user = false;
};

// removeInsertedCSS.
struct RequestPageCallRemoveInsertedCss {
  // insertCSS's key.
  std::string key;
  // Whether insertCSS inserted it as a user style sheet.
  bool user = false;
};

struct RequestPageCallExecuteInIsolatedWorldScriptsItem {
  // The script.
  std::string code;
  // Its URL, for stack traces.
  std::optional<std::string> url;
};

// executeJavaScriptInIsolatedWorld; the result is the last script's.
struct RequestPageCallExecuteInIsolatedWorld {
  // The scripts, in order; never empty.
  std::vector<RequestPageCallExecuteInIsolatedWorldScriptsItem> scripts;
  // Whether the scripts run as from a user gesture.
  bool user_gesture = false;
  // The world: 0 is the page's, 999 the preload's.
  int32_t world = 0;
};

// copyImageAt.
struct RequestPageCallCopyImageAt {
  // Across, in the page's CSS pixels.
  int32_t x = 0;
  // Down, in the page's CSS pixels.
  int32_t y = 0;
};

// copyVideoFrameAt.
struct RequestPageCallCopyVideoFrameAt {
  // Across, in the page's CSS pixels.
  int32_t x = 0;
  // Down, in the page's CSS pixels.
  int32_t y = 0;
};

// adjustSelection.
struct RequestPageCallAdjustSelection {
  // How far to move its end.
  int32_t end = 0;
  // How far to move the selection's start.
  int32_t start = 0;
};

// Caret browsing, on or off.
struct RequestPageCallSetCaretBrowsing {
  // Whether it is on.
  bool enabled = false;
};

// setWebRTCIPHandlingPolicy's policy.
enum class WebRtcIpPolicy {
  kDefault,
  kDefaultPublicInterfaceOnly,
  kDefaultPublicAndPrivateInterfaces,
  kDisableNonProxiedUdp,
};

// setWebRTCIPHandlingPolicy.
struct RequestPageCallSetWebrtcIpPolicy {
  WebRtcIpPolicy policy;
};

// win.setEnabled, and a modal's parent: whether the page ignores the user's
// input.
struct RequestPageCallSetIgnoreInput {
  // Whether it ignores it.
  bool ignore = false;
};

// saveVideoFrameAs: the frame goes to the app's will-download.
struct RequestPageCallSaveVideoFrameAt {
  // Across, in the page's CSS pixels.
  int32_t x = 0;
  // Down, in the page's CSS pixels.
  int32_t y = 0;
};

// setImageAnimationPolicy's policy.
enum class ImageAnimationPolicy {
  kAnimate,
  kAnimateOnce,
  kNoAnimation,
};

// setImageAnimationPolicy.
struct RequestPageCallSetImageAnimationPolicy {
  ImageAnimationPolicy policy;
};

// setWebRTCUDPPortRange: ports from 1 to 65535, the least first, or both 0 for
// any.
struct RequestPageCallSetWebrtcUdpPortRange {
  // The greatest port.
  int32_t max = 0;
  // The least port.
  int32_t min = 0;
};

// forcefullyCrashRenderer.
struct RequestPageCallCrashRenderer {
};

// getPrintersAsync.
struct RequestPageCallPrinters {
};

// A DevTools method, on one of the page's DevTools clients; the result is its.
struct RequestPageCallDevtools {
  // On webContents.debugger's client, rather than the host members'.
  bool debugger = false;
  // The DevTools method, such as Page.captureScreenshot.
  std::string devtools_method;
  // Its parameters.
  base::DictValue params;
  // A target the client attached to; the page when left out.
  std::optional<std::string> session_id;
};

// webContents.debugger.attach.
struct RequestPageCallDebuggerAttach {
};

// webContents.debugger.detach.
struct RequestPageCallDebuggerDetach {
};

// Which one its `method` names.
using RequestPageCallMethod = std::variant<
    RequestPageCallReloadIgnoringCache,
    RequestPageCallInsertCss,
    RequestPageCallRemoveInsertedCss,
    RequestPageCallExecuteInIsolatedWorld,
    RequestPageCallCopyImageAt,
    RequestPageCallCopyVideoFrameAt,
    RequestPageCallAdjustSelection,
    RequestPageCallSetCaretBrowsing,
    RequestPageCallSetWebrtcIpPolicy,
    RequestPageCallSetIgnoreInput,
    RequestPageCallSaveVideoFrameAt,
    RequestPageCallSetImageAnimationPolicy,
    RequestPageCallSetWebrtcUdpPortRange,
    RequestPageCallCrashRenderer,
    RequestPageCallPrinters,
    RequestPageCallDevtools,
    RequestPageCallDebuggerAttach,
    RequestPageCallDebuggerDetach>;

// A webContents member the engine carries out on a window's page, answered by
// page_result under its `call`. Its `method` names which.
struct RequestPageCall {
  // Names the call in its page_result, from 1.
  int32_t call = 0;
  // The window.
  int32_t window = 0;
  RequestPageCallMethod method;
};

// A line electron-host writes and the engine reads.
// Which one its `type` names.
using Request = std::variant<
    RequestHello,
    RequestOpenWindow,
    RequestWindowOpenAnswer,
    RequestSetViews,
    RequestLoadUrl,
    RequestFocusWindow,
    RequestGoToIndex,
    RequestClearHistory,
    RequestRemoveHistoryEntry,
    RequestNavigationListen,
    RequestNavigationAnswer,
    RequestUnloadAnswer,
    RequestEdit,
    RequestReplace,
    RequestFindInPage,
    RequestStopFindInPage,
    RequestSetTitle,
    RequestSetHidden,
    RequestSetUserAgentFallback,
    RequestSetWindowState,
    RequestFlashFrame,
    RequestSetIgnoreMouseEvents,
    RequestSetShape,
    RequestClosePopupMenu,
    RequestCloseWindow,
    RequestDestroyWindow,
    RequestSetMenuBar,
    RequestPopupMenu,
    RequestShowMessageBox,
    RequestIpcSend,
    RequestIpcPost,
    RequestPortPost,
    RequestPortClose,
    RequestExecuteJavascript,
    RequestIpcReply,
    RequestHandleProtocol,
    RequestUnhandleProtocol,
    RequestProtocolResponse,
    RequestProtocolData,
    RequestProtocolEnd,
    RequestWebRequestListen,
    RequestWebRequestAnswer,
    RequestPermissionHandler,
    RequestPermissionAnswer,
    RequestDownloadAnswer,
    RequestDownloadControl,
    RequestSessionCall,
    RequestPageCall>;

// Each enum's value by its name on the wire.
std::string_view NameOf(WindowOpenAction value);
std::string_view NameOf(EditCommand value);
std::string_view NameOf(StopFindAction value);
std::string_view NameOf(MenuItemType value);
std::string_view NameOf(MessageBoxType value);
std::string_view NameOf(WebRequestEvent value);
std::string_view NameOf(DownloadAction value);
std::string_view NameOf(CookieSameSite value);
std::string_view NameOf(OriginMatchingMode value);
std::string_view NameOf(HostCacheUsage value);
std::string_view NameOf(DnsQueryType value);
std::string_view NameOf(SecureDnsPolicy value);
std::string_view NameOf(HostResolverSource value);
std::string_view NameOf(WebRtcIpPolicy value);
std::string_view NameOf(ImageAnimationPolicy value);

// `line` as the Request its `type` names, or where and why it is not
// one. A `type` this engine does not read is an error too: ask
// ReadsRequest first.
base::expected<Request, std::string> ReadRequest(
    const base::DictValue& line);

// Whether `type` is a line ReadRequest reads.
bool ReadsRequest(std::string_view type);

// The `type` each line ReadRequest reads has, by its struct.
template <typename Line>
inline constexpr std::string_view kTypeOf = std::string_view();
template <>
inline constexpr std::string_view kTypeOf<RequestHello> =
    "hello";
template <>
inline constexpr std::string_view kTypeOf<RequestOpenWindow> =
    "open_window";
template <>
inline constexpr std::string_view kTypeOf<RequestWindowOpenAnswer> =
    "window_open_answer";
template <>
inline constexpr std::string_view kTypeOf<RequestSetViews> =
    "set_views";
template <>
inline constexpr std::string_view kTypeOf<RequestLoadUrl> =
    "load_url";
template <>
inline constexpr std::string_view kTypeOf<RequestFocusWindow> =
    "focus_window";
template <>
inline constexpr std::string_view kTypeOf<RequestGoToIndex> =
    "go_to_index";
template <>
inline constexpr std::string_view kTypeOf<RequestClearHistory> =
    "clear_history";
template <>
inline constexpr std::string_view kTypeOf<RequestRemoveHistoryEntry> =
    "remove_history_entry";
template <>
inline constexpr std::string_view kTypeOf<RequestNavigationListen> =
    "navigation_listen";
template <>
inline constexpr std::string_view kTypeOf<RequestNavigationAnswer> =
    "navigation_answer";
template <>
inline constexpr std::string_view kTypeOf<RequestUnloadAnswer> =
    "unload_answer";
template <>
inline constexpr std::string_view kTypeOf<RequestEdit> =
    "edit";
template <>
inline constexpr std::string_view kTypeOf<RequestReplace> =
    "replace";
template <>
inline constexpr std::string_view kTypeOf<RequestFindInPage> =
    "find_in_page";
template <>
inline constexpr std::string_view kTypeOf<RequestStopFindInPage> =
    "stop_find_in_page";
template <>
inline constexpr std::string_view kTypeOf<RequestSetTitle> =
    "set_title";
template <>
inline constexpr std::string_view kTypeOf<RequestSetHidden> =
    "set_hidden";
template <>
inline constexpr std::string_view kTypeOf<RequestSetUserAgentFallback> =
    "set_user_agent_fallback";
template <>
inline constexpr std::string_view kTypeOf<RequestSetWindowState> =
    "set_window_state";
template <>
inline constexpr std::string_view kTypeOf<RequestFlashFrame> =
    "flash_frame";
template <>
inline constexpr std::string_view kTypeOf<RequestSetIgnoreMouseEvents> =
    "set_ignore_mouse_events";
template <>
inline constexpr std::string_view kTypeOf<RequestSetShape> =
    "set_shape";
template <>
inline constexpr std::string_view kTypeOf<RequestClosePopupMenu> =
    "close_popup_menu";
template <>
inline constexpr std::string_view kTypeOf<RequestCloseWindow> =
    "close_window";
template <>
inline constexpr std::string_view kTypeOf<RequestDestroyWindow> =
    "destroy_window";
template <>
inline constexpr std::string_view kTypeOf<RequestSetMenuBar> =
    "set_menu_bar";
template <>
inline constexpr std::string_view kTypeOf<RequestPopupMenu> =
    "popup_menu";
template <>
inline constexpr std::string_view kTypeOf<RequestShowMessageBox> =
    "show_message_box";
template <>
inline constexpr std::string_view kTypeOf<RequestIpcSend> =
    "ipc_send";
template <>
inline constexpr std::string_view kTypeOf<RequestIpcPost> =
    "ipc_post";
template <>
inline constexpr std::string_view kTypeOf<RequestPortPost> =
    "port_post";
template <>
inline constexpr std::string_view kTypeOf<RequestPortClose> =
    "port_close";
template <>
inline constexpr std::string_view kTypeOf<RequestExecuteJavascript> =
    "execute_javascript";
template <>
inline constexpr std::string_view kTypeOf<RequestIpcReply> =
    "ipc_reply";
template <>
inline constexpr std::string_view kTypeOf<RequestHandleProtocol> =
    "handle_protocol";
template <>
inline constexpr std::string_view kTypeOf<RequestUnhandleProtocol> =
    "unhandle_protocol";
template <>
inline constexpr std::string_view kTypeOf<RequestProtocolResponse> =
    "protocol_response";
template <>
inline constexpr std::string_view kTypeOf<RequestProtocolData> =
    "protocol_data";
template <>
inline constexpr std::string_view kTypeOf<RequestProtocolEnd> =
    "protocol_end";
template <>
inline constexpr std::string_view kTypeOf<RequestWebRequestListen> =
    "web_request_listen";
template <>
inline constexpr std::string_view kTypeOf<RequestWebRequestAnswer> =
    "web_request_answer";
template <>
inline constexpr std::string_view kTypeOf<RequestPermissionHandler> =
    "permission_handler";
template <>
inline constexpr std::string_view kTypeOf<RequestPermissionAnswer> =
    "permission_answer";
template <>
inline constexpr std::string_view kTypeOf<RequestDownloadAnswer> =
    "download_answer";
template <>
inline constexpr std::string_view kTypeOf<RequestDownloadControl> =
    "download_control";
template <>
inline constexpr std::string_view kTypeOf<RequestSessionCall> =
    "session_call";
template <>
inline constexpr std::string_view kTypeOf<RequestPageCall> =
    "page_call";

}  // namespace domicile::electron_wire

#endif  // COMPONENTS_DOMICILE_COMMON_ELECTRON_LINES_H_
