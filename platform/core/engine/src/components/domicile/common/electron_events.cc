// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT
//
// Generated from `platform/app-runtimes/electron/wire/electron.schema.json`
// by `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change the
// schema and run `bun run generate` in `platform/sdk/core`.
//
// The engine's lines on the Electron socket, as structs, and their writer.
// A type electron-host's lines hold too is `electron_lines.h`'s.

#include "components/domicile/common/electron_events.h"

#include <cmath>
#include <type_traits>
#include <utility>

#include "base/check_op.h"
#include "base/containers/span.h"
#include "base/notreached.h"
#include "base/numerics/safe_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"

namespace domicile::electron_wire {

namespace {

template <typename T>
  requires std::is_same_v<T, std::string>
base::Value ValueOf(const T& value) {
  if (base::IsStringUTF8AllowingNoncharacters(value)) {
    return base::Value(value);
  }
  // A server's cookies, headers and certificates may hold bytes that are not
  // UTF-8, which base::Value refuses. They become the characters with their
  // codes, as fetch's Headers shows them.
  const auto bytes = base::as_byte_span(value);
  return base::Value(
      base::UTF16ToUTF8(std::u16string(bytes.begin(), bytes.end())));
}

template <typename T>
  requires std::is_same_v<T, bool>
base::Value ValueOf(T value) {
  return base::Value(value);
}

// base::Value holds a whole number that fits an int as one. A 64-bit one past
// that goes as a double, exact to 2^53, which the compositor reads with
// `whole_number`. A 32-bit one past it cannot go at all: serde refuses a
// double for a `u32`.
template <typename T>
  requires(std::is_integral_v<T> && !std::is_same_v<T, bool>)
base::Value ValueOf(T value) {
  if (base::IsValueInRangeForNumericType<int>(value)) {
    return base::Value(static_cast<int>(value));
  }
  CHECK_EQ(sizeof(T), 8u) << "domicile: " << value
                          << " is past what base::Value holds as a whole "
                             "number, and the compositor reads no double here";
  CHECK_LE(std::fabs(static_cast<double>(value)), std::ldexp(1.0, 53))
      << "domicile: " << value << " is past what a double holds exactly";
  return base::Value(static_cast<double>(value));
}

template <typename T>
  requires std::is_floating_point_v<T>
base::Value ValueOf(T value) {
  return base::Value(static_cast<double>(value));
}

template <typename T>
  requires std::is_enum_v<T>
base::Value ValueOf(T value) {
  return base::Value(NameOf(value));
}

template <typename T>
  requires std::is_same_v<T, base::Value>
base::Value ValueOf(const T& value) {
  return value.Clone();
}

template <typename T>
  requires std::is_same_v<T, base::DictValue>
base::Value ValueOf(const T& value) {
  return base::Value(value.Clone());
}

template <typename T>
base::Value ValueOf(const std::optional<T>& value);
template <typename T>
base::Value ValueOf(const std::vector<T>& value);
template <typename T, size_t N>
base::Value ValueOf(const std::array<T, N>& value);
template <typename T>
base::Value ValueOf(const base::flat_map<std::string, T>& value);

base::DictValue FieldsOf(const Scheme& value);
base::Value ValueOf(const Scheme& value);
base::DictValue FieldsOf(const EventReady& value);
base::DictValue FieldsOf(const EventRefused& value);
base::DictValue FieldsOf(const EventWindowOpened& value);
base::DictValue FieldsOf(const EventWindowRefused& value);
base::DictValue FieldsOf(const EventWindowOpen& value);
base::DictValue FieldsOf(const EventWindowDomReady& value);
base::DictValue FieldsOf(const EventWindowLoaded& value);
base::DictValue FieldsOf(const EventTitleChanged& value);
base::DictValue FieldsOf(const EventWindowClosed& value);
base::DictValue FieldsOf(const EventCloseAsked& value);
base::DictValue FieldsOf(const HistoryEntry& value);
base::Value ValueOf(const HistoryEntry& value);
base::DictValue FieldsOf(const ProcessGone& value);
base::Value ValueOf(const ProcessGone& value);
base::DictValue FieldsOf(const EventPageState& value);
base::DictValue FieldsOf(const Rect& value);
base::Value ValueOf(const Rect& value);
base::DictValue FieldsOf(const EventFoundInPage& value);
base::DictValue FieldsOf(const EditFlags& value);
base::Value ValueOf(const EditFlags& value);
base::DictValue FieldsOf(const MediaFlags& value);
base::Value ValueOf(const MediaFlags& value);
base::DictValue FieldsOf(const EventContextMenu& value);
base::DictValue FieldsOf(const EventResized& value);
base::DictValue FieldsOf(const EventMenuClicked& value);
base::DictValue FieldsOf(const EventAppCommand& value);
base::DictValue FieldsOf(const EventWindowState& value);
base::DictValue FieldsOf(const EventPopupMenuClosed& value);
base::DictValue FieldsOf(const EventMessageBoxAnswered& value);
base::DictValue FieldsOf(const Frame& value);
base::Value ValueOf(const Frame& value);
base::DictValue FieldsOf(const EventNavigationStarted& value);
base::DictValue FieldsOf(const EventNavigationRedirected& value);
base::DictValue FieldsOf(const EventNavigationCommitted& value);
base::DictValue FieldsOf(const EventWillNavigate& value);
base::DictValue FieldsOf(const EventLoadFailed& value);
base::DictValue FieldsOf(const EventFrameLoaded& value);
base::DictValue FieldsOf(const EventFrameCreated& value);
base::DictValue FieldsOf(const EventWillPreventUnload& value);
base::DictValue FieldsOf(const EventPageGone& value);
base::DictValue FieldsOf(const LeavingPage& value);
base::Value ValueOf(const LeavingPage& value);
base::DictValue FieldsOf(const EventIpcMessage& value);
base::DictValue FieldsOf(const EventIpcInvoke& value);
base::DictValue FieldsOf(const EventIpcSendSync& value);
base::DictValue FieldsOf(const EventIpcPost& value);
base::DictValue FieldsOf(const EventPortMessage& value);
base::DictValue FieldsOf(const EventPortClosed& value);
base::DictValue FieldsOf(const EventJavascriptResult& value);
base::DictValue FieldsOf(const EventProtocolRequest& value);
base::DictValue FieldsOf(const EventProtocolCanceled& value);
base::DictValue FieldsOf(const EventProtocolTaken& value);
base::DictValue FieldsOf(const EventWebRequest& value);
base::DictValue FieldsOf(const EventPermissionRequest& value);
base::DictValue FieldsOf(const EventPermissionCheck& value);
base::DictValue FieldsOf(const EventWillDownload& value);
base::DictValue FieldsOf(const EventDownloadUpdated& value);
base::DictValue FieldsOf(const EventPageResult& value);
base::DictValue FieldsOf(const EventDevtoolsEvent& value);
base::DictValue FieldsOf(const EventDebuggerDetached& value);
base::DictValue FieldsOf(const EventConsoleMessage& value);
base::DictValue FieldsOf(const EventPreloadError& value);
base::DictValue FieldsOf(const EventResponsive& value);
base::DictValue FieldsOf(const EventHtmlFullscreen& value);
base::DictValue FieldsOf(const EventMediaPlaying& value);
base::DictValue FieldsOf(const EventAudible& value);
base::DictValue FieldsOf(const EventFavicons& value);
base::DictValue FieldsOf(const EventTargetUrl& value);
base::DictValue FieldsOf(const EventZoomAsked& value);
base::DictValue FieldsOf(const EventThemeColor& value);
base::DictValue FieldsOf(const EventCursorChanged& value);
base::DictValue FieldsOf(const EventPreferredSize& value);
base::DictValue FieldsOf(const EventContentBounds& value);
base::DictValue FieldsOf(const KeyInput& value);
base::Value ValueOf(const KeyInput& value);
base::DictValue FieldsOf(const EventBeforeInput& value);
base::DictValue FieldsOf(const InputEvent& value);
base::Value ValueOf(const InputEvent& value);
base::DictValue FieldsOf(const EventBeforeMouse& value);
base::DictValue FieldsOf(const EventInputEvent& value);
base::DictValue FieldsOf(const EventLoginAuthInfo& value);
base::Value ValueOf(const EventLoginAuthInfo& value);
base::DictValue FieldsOf(const EventLogin& value);
base::DictValue FieldsOf(const CertificatePrincipal& value);
base::Value ValueOf(const CertificatePrincipal& value);
base::DictValue FieldsOf(const Certificate& value);
base::Value ValueOf(const Certificate& value);
base::DictValue FieldsOf(const EventCertificateError& value);
base::DictValue FieldsOf(const EventSelectClientCertificate& value);
base::DictValue FieldsOf(const EventSessionResult& value);
base::DictValue FieldsOf(const Cookie& value);
base::Value ValueOf(const Cookie& value);
base::DictValue FieldsOf(const EventCookieChanged& value);
base::DictValue FieldsOf(const EventPreconnect& value);
base::DictValue FieldsOf(const EventSpellcheckDictionaryInitialized& value);
base::DictValue FieldsOf(const EventGpuInfoUpdate& value);
base::DictValue FieldsOf(const RunningServiceWorker& value);
base::Value ValueOf(const RunningServiceWorker& value);
base::DictValue FieldsOf(const EventServiceWorkerRunningStatus& value);
base::DictValue FieldsOf(const EventServiceWorkerRegistrationCompleted& value);
base::DictValue FieldsOf(const EventServiceWorkerConsoleMessage& value);

template <typename T>
base::Value ValueOf(const std::optional<T>& value) {
  return value ? ValueOf(*value) : base::Value();
}

template <typename T>
base::Value ValueOf(const std::vector<T>& value) {
  base::ListValue list;
  for (const T& item : value) {
    list.Append(ValueOf(item));
  }
  return base::Value(std::move(list));
}

template <typename T, size_t N>
base::Value ValueOf(const std::array<T, N>& value) {
  base::ListValue list;
  for (const T& item : value) {
    list.Append(ValueOf(item));
  }
  return base::Value(std::move(list));
}

template <typename T>
base::Value ValueOf(const base::flat_map<std::string, T>& value) {
  base::DictValue dict;
  for (const auto& [key, entry] : value) {
    dict.Set(key, ValueOf(entry));
  }
  return base::Value(std::move(dict));
}

base::DictValue FieldsOf(const Scheme& value) {
  base::DictValue dict;
  dict.Set("privileges", ValueOf(value.privileges));
  dict.Set("scheme", ValueOf(value.scheme));
  return dict;
}

base::Value ValueOf(const Scheme& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EventReady& value) {
  base::DictValue dict;
  dict.Set("chrome_version", ValueOf(value.chrome_version));
  dict.Set("schemes", ValueOf(value.schemes));
  dict.Set("user_agent", ValueOf(value.user_agent));
  return dict;
}

base::DictValue FieldsOf(const EventRefused& value) {
  base::DictValue dict;
  dict.Set("why", ValueOf(value.why));
  return dict;
}

base::DictValue FieldsOf(const EventWindowOpened& value) {
  base::DictValue dict;
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventWindowRefused& value) {
  base::DictValue dict;
  dict.Set("why", ValueOf(value.why));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventWindowOpen& value) {
  base::DictValue dict;
  dict.Set("ask", ValueOf(value.ask));
  dict.Set("disposition", ValueOf(value.disposition));
  dict.Set("features", ValueOf(value.features));
  dict.Set("frame_name", ValueOf(value.frame_name));
  dict.Set("keeps_opener", ValueOf(value.keeps_opener));
  dict.Set("referrer", ValueOf(value.referrer));
  dict.Set("url", ValueOf(value.url));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventWindowDomReady& value) {
  base::DictValue dict;
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventWindowLoaded& value) {
  base::DictValue dict;
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventTitleChanged& value) {
  base::DictValue dict;
  dict.Set("title", ValueOf(value.title));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventWindowClosed& value) {
  base::DictValue dict;
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventCloseAsked& value) {
  base::DictValue dict;
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const HistoryEntry& value) {
  base::DictValue dict;
  dict.Set("title", ValueOf(value.title));
  dict.Set("url", ValueOf(value.url));
  return dict;
}

base::Value ValueOf(const HistoryEntry& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const ProcessGone& value) {
  base::DictValue dict;
  dict.Set("exit_code", ValueOf(value.exit_code));
  dict.Set("reason", ValueOf(value.reason));
  return dict;
}

base::Value ValueOf(const ProcessGone& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EventPageState& value) {
  base::DictValue dict;
  dict.Set("entries", ValueOf(value.entries));
  dict.Set("focused", ValueOf(value.focused));
  dict.Set("frame_token", ValueOf(value.frame_token));
  if (value.gone) {
    dict.Set("gone", ValueOf(*value.gone));
  }
  dict.Set("index", ValueOf(value.index));
  dict.Set("loading", ValueOf(value.loading));
  dict.Set("pid", ValueOf(value.pid));
  dict.Set("process_id", ValueOf(value.process_id));
  dict.Set("routing_id", ValueOf(value.routing_id));
  dict.Set("waiting", ValueOf(value.waiting));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const Rect& value) {
  base::DictValue dict;
  dict.Set("height", ValueOf(value.height));
  dict.Set("width", ValueOf(value.width));
  dict.Set("x", ValueOf(value.x));
  dict.Set("y", ValueOf(value.y));
  return dict;
}

base::Value ValueOf(const Rect& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EventFoundInPage& value) {
  base::DictValue dict;
  dict.Set("active_match_ordinal", ValueOf(value.active_match_ordinal));
  dict.Set("matches", ValueOf(value.matches));
  dict.Set("request", ValueOf(value.request));
  dict.Set("selection", ValueOf(value.selection));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EditFlags& value) {
  base::DictValue dict;
  dict.Set("can_copy", ValueOf(value.can_copy));
  dict.Set("can_cut", ValueOf(value.can_cut));
  dict.Set("can_delete", ValueOf(value.can_delete));
  dict.Set("can_edit_richly", ValueOf(value.can_edit_richly));
  dict.Set("can_paste", ValueOf(value.can_paste));
  dict.Set("can_redo", ValueOf(value.can_redo));
  dict.Set("can_select_all", ValueOf(value.can_select_all));
  dict.Set("can_undo", ValueOf(value.can_undo));
  return dict;
}

base::Value ValueOf(const EditFlags& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const MediaFlags& value) {
  base::DictValue dict;
  dict.Set("can_loop", ValueOf(value.can_loop));
  dict.Set("can_print", ValueOf(value.can_print));
  dict.Set("can_rotate", ValueOf(value.can_rotate));
  dict.Set("can_save", ValueOf(value.can_save));
  dict.Set("can_show_picture_in_picture", ValueOf(value.can_show_picture_in_picture));
  dict.Set("can_toggle_controls", ValueOf(value.can_toggle_controls));
  dict.Set("has_audio", ValueOf(value.has_audio));
  dict.Set("in_error", ValueOf(value.in_error));
  dict.Set("is_controls_visible", ValueOf(value.is_controls_visible));
  dict.Set("is_looping", ValueOf(value.is_looping));
  dict.Set("is_muted", ValueOf(value.is_muted));
  dict.Set("is_paused", ValueOf(value.is_paused));
  dict.Set("is_showing_picture_in_picture", ValueOf(value.is_showing_picture_in_picture));
  return dict;
}

base::Value ValueOf(const MediaFlags& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EventContextMenu& value) {
  base::DictValue dict;
  dict.Set("alt_text", ValueOf(value.alt_text));
  dict.Set("dictionary_suggestions", ValueOf(value.dictionary_suggestions));
  dict.Set("edit_flags", ValueOf(value.edit_flags));
  dict.Set("frame_charset", ValueOf(value.frame_charset));
  dict.Set("frame_url", ValueOf(value.frame_url));
  dict.Set("has_image_contents", ValueOf(value.has_image_contents));
  dict.Set("is_editable", ValueOf(value.is_editable));
  dict.Set("link_text", ValueOf(value.link_text));
  dict.Set("link_url", ValueOf(value.link_url));
  dict.Set("media_flags", ValueOf(value.media_flags));
  dict.Set("media_type", ValueOf(value.media_type));
  dict.Set("misspelled_word", ValueOf(value.misspelled_word));
  dict.Set("page_url", ValueOf(value.page_url));
  dict.Set("selection_text", ValueOf(value.selection_text));
  dict.Set("spellcheck_enabled", ValueOf(value.spellcheck_enabled));
  dict.Set("src_url", ValueOf(value.src_url));
  dict.Set("suggested_filename", ValueOf(value.suggested_filename));
  dict.Set("title_text", ValueOf(value.title_text));
  dict.Set("window", ValueOf(value.window));
  dict.Set("x", ValueOf(value.x));
  dict.Set("y", ValueOf(value.y));
  return dict;
}

base::DictValue FieldsOf(const EventResized& value) {
  base::DictValue dict;
  dict.Set("height", ValueOf(value.height));
  dict.Set("width", ValueOf(value.width));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventMenuClicked& value) {
  base::DictValue dict;
  dict.Set("command", ValueOf(value.command));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventAppCommand& value) {
  base::DictValue dict;
  dict.Set("command", ValueOf(value.command));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventWindowState& value) {
  base::DictValue dict;
  dict.Set("fullscreen", ValueOf(value.fullscreen));
  dict.Set("maximized", ValueOf(value.maximized));
  dict.Set("minimized", ValueOf(value.minimized));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventPopupMenuClosed& value) {
  base::DictValue dict;
  dict.Set("command", ValueOf(value.command));
  dict.Set("popup", ValueOf(value.popup));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventMessageBoxAnswered& value) {
  base::DictValue dict;
  dict.Set("box", ValueOf(value.box));
  dict.Set("checkbox_checked", ValueOf(value.checkbox_checked));
  dict.Set("response", ValueOf(value.response));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const Frame& value) {
  base::DictValue dict;
  dict.Set("process", ValueOf(value.process));
  dict.Set("routing", ValueOf(value.routing));
  return dict;
}

base::Value ValueOf(const Frame& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EventNavigationStarted& value) {
  base::DictValue dict;
  if (value.frame) {
    dict.Set("frame", ValueOf(*value.frame));
  }
  if (value.initiator) {
    dict.Set("initiator", ValueOf(*value.initiator));
  }
  dict.Set("main_frame", ValueOf(value.main_frame));
  dict.Set("same_document", ValueOf(value.same_document));
  dict.Set("url", ValueOf(value.url));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventNavigationRedirected& value) {
  base::DictValue dict;
  if (value.frame) {
    dict.Set("frame", ValueOf(*value.frame));
  }
  if (value.initiator) {
    dict.Set("initiator", ValueOf(*value.initiator));
  }
  dict.Set("main_frame", ValueOf(value.main_frame));
  dict.Set("same_document", ValueOf(value.same_document));
  dict.Set("url", ValueOf(value.url));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventNavigationCommitted& value) {
  base::DictValue dict;
  if (value.frame) {
    dict.Set("frame", ValueOf(*value.frame));
  }
  dict.Set("http_response_code", ValueOf(value.http_response_code));
  dict.Set("http_status_text", ValueOf(value.http_status_text));
  if (value.initiator) {
    dict.Set("initiator", ValueOf(*value.initiator));
  }
  dict.Set("main_frame", ValueOf(value.main_frame));
  dict.Set("origin", ValueOf(value.origin));
  dict.Set("same_document", ValueOf(value.same_document));
  dict.Set("url", ValueOf(value.url));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventWillNavigate& value) {
  base::DictValue dict;
  dict.Set("ask", ValueOf(value.ask));
  if (value.frame) {
    dict.Set("frame", ValueOf(*value.frame));
  }
  if (value.initiator) {
    dict.Set("initiator", ValueOf(*value.initiator));
  }
  dict.Set("main_frame", ValueOf(value.main_frame));
  dict.Set("redirect", ValueOf(value.redirect));
  dict.Set("same_document", ValueOf(value.same_document));
  dict.Set("url", ValueOf(value.url));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventLoadFailed& value) {
  base::DictValue dict;
  dict.Set("error_code", ValueOf(value.error_code));
  dict.Set("error_description", ValueOf(value.error_description));
  if (value.frame) {
    dict.Set("frame", ValueOf(*value.frame));
  }
  dict.Set("main_frame", ValueOf(value.main_frame));
  dict.Set("provisional", ValueOf(value.provisional));
  dict.Set("url", ValueOf(value.url));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventFrameLoaded& value) {
  base::DictValue dict;
  dict.Set("frame", ValueOf(value.frame));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventFrameCreated& value) {
  base::DictValue dict;
  dict.Set("frame", ValueOf(value.frame));
  dict.Set("main_frame", ValueOf(value.main_frame));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventWillPreventUnload& value) {
  base::DictValue dict;
  dict.Set("ask", ValueOf(value.ask));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventPageGone& value) {
  base::DictValue dict;
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const LeavingPage& value) {
  base::DictValue dict;
  dict.Set("frame", ValueOf(value.frame));
  dict.Set("origin", ValueOf(value.origin));
  dict.Set("url", ValueOf(value.url));
  return dict;
}

base::Value ValueOf(const LeavingPage& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EventIpcMessage& value) {
  base::DictValue dict;
  dict.Set("args", ValueOf(value.args));
  dict.Set("channel", ValueOf(value.channel));
  if (value.leaving) {
    dict.Set("leaving", ValueOf(*value.leaving));
  }
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventIpcInvoke& value) {
  base::DictValue dict;
  dict.Set("args", ValueOf(value.args));
  dict.Set("channel", ValueOf(value.channel));
  dict.Set("invoke", ValueOf(value.invoke));
  if (value.leaving) {
    dict.Set("leaving", ValueOf(*value.leaving));
  }
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventIpcSendSync& value) {
  base::DictValue dict;
  dict.Set("args", ValueOf(value.args));
  dict.Set("channel", ValueOf(value.channel));
  dict.Set("invoke", ValueOf(value.invoke));
  if (value.leaving) {
    dict.Set("leaving", ValueOf(*value.leaving));
  }
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventIpcPost& value) {
  base::DictValue dict;
  dict.Set("channel", ValueOf(value.channel));
  if (value.leaving) {
    dict.Set("leaving", ValueOf(*value.leaving));
  }
  dict.Set("message", ValueOf(value.message));
  dict.Set("ports", ValueOf(value.ports));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventPortMessage& value) {
  base::DictValue dict;
  dict.Set("data", ValueOf(value.data));
  dict.Set("port", ValueOf(value.port));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventPortClosed& value) {
  base::DictValue dict;
  dict.Set("port", ValueOf(value.port));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventJavascriptResult& value) {
  base::DictValue dict;
  dict.Set("call", ValueOf(value.call));
  if (value.error) {
    dict.Set("error", ValueOf(*value.error));
  }
  if (value.result) {
    dict.Set("result", ValueOf(*value.result));
  }
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventProtocolRequest& value) {
  base::DictValue dict;
  if (value.body) {
    dict.Set("body", ValueOf(*value.body));
  }
  dict.Set("headers", ValueOf(value.headers));
  dict.Set("method", ValueOf(value.method));
  dict.Set("request", ValueOf(value.request));
  dict.Set("session", ValueOf(value.session));
  dict.Set("url", ValueOf(value.url));
  return dict;
}

base::DictValue FieldsOf(const EventProtocolCanceled& value) {
  base::DictValue dict;
  dict.Set("request", ValueOf(value.request));
  return dict;
}

base::DictValue FieldsOf(const EventProtocolTaken& value) {
  base::DictValue dict;
  dict.Set("bytes", ValueOf(value.bytes));
  dict.Set("request", ValueOf(value.request));
  return dict;
}

base::DictValue FieldsOf(const EventWebRequest& value) {
  base::DictValue dict;
  if (value.ask) {
    dict.Set("ask", ValueOf(*value.ask));
  }
  if (value.error) {
    dict.Set("error", ValueOf(*value.error));
  }
  dict.Set("event", ValueOf(value.event));
  dict.Set("frame", ValueOf(value.frame));
  if (value.from_cache) {
    dict.Set("from_cache", ValueOf(*value.from_cache));
  }
  dict.Set("id", ValueOf(value.id));
  if (value.ip) {
    dict.Set("ip", ValueOf(*value.ip));
  }
  dict.Set("main_frame", ValueOf(value.main_frame));
  dict.Set("method", ValueOf(value.method));
  if (value.redirect_url) {
    dict.Set("redirect_url", ValueOf(*value.redirect_url));
  }
  dict.Set("referrer", ValueOf(value.referrer));
  if (value.request_headers) {
    dict.Set("request_headers", ValueOf(*value.request_headers));
  }
  dict.Set("resource_type", ValueOf(value.resource_type));
  if (value.response_headers) {
    dict.Set("response_headers", ValueOf(*value.response_headers));
  }
  dict.Set("session", ValueOf(value.session));
  if (value.status_code) {
    dict.Set("status_code", ValueOf(*value.status_code));
  }
  if (value.status_line) {
    dict.Set("status_line", ValueOf(*value.status_line));
  }
  dict.Set("url", ValueOf(value.url));
  if (value.window) {
    dict.Set("window", ValueOf(*value.window));
  }
  return dict;
}

base::DictValue FieldsOf(const EventPermissionRequest& value) {
  base::DictValue dict;
  dict.Set("ask", ValueOf(value.ask));
  if (value.media_types) {
    dict.Set("media_types", ValueOf(*value.media_types));
  }
  dict.Set("permission", ValueOf(value.permission));
  dict.Set("requesting_url", ValueOf(value.requesting_url));
  dict.Set("session", ValueOf(value.session));
  if (value.window) {
    dict.Set("window", ValueOf(*value.window));
  }
  return dict;
}

base::DictValue FieldsOf(const EventPermissionCheck& value) {
  base::DictValue dict;
  dict.Set("embedding_origin", ValueOf(value.embedding_origin));
  dict.Set("requesting_origin", ValueOf(value.requesting_origin));
  dict.Set("session", ValueOf(value.session));
  if (value.window) {
    dict.Set("window", ValueOf(*value.window));
  }
  return dict;
}

base::DictValue FieldsOf(const EventWillDownload& value) {
  base::DictValue dict;
  dict.Set("content_disposition", ValueOf(value.content_disposition));
  dict.Set("download", ValueOf(value.download));
  dict.Set("etag", ValueOf(value.etag));
  dict.Set("filename", ValueOf(value.filename));
  dict.Set("has_user_gesture", ValueOf(value.has_user_gesture));
  dict.Set("initiator_origin", ValueOf(value.initiator_origin));
  dict.Set("last_modified", ValueOf(value.last_modified));
  dict.Set("mime_type", ValueOf(value.mime_type));
  dict.Set("session", ValueOf(value.session));
  dict.Set("start_time", ValueOf(value.start_time));
  dict.Set("total_bytes", ValueOf(value.total_bytes));
  dict.Set("url", ValueOf(value.url));
  dict.Set("url_chain", ValueOf(value.url_chain));
  if (value.window) {
    dict.Set("window", ValueOf(*value.window));
  }
  return dict;
}

base::DictValue FieldsOf(const EventDownloadUpdated& value) {
  base::DictValue dict;
  dict.Set("bytes_per_second", ValueOf(value.bytes_per_second));
  dict.Set("can_resume", ValueOf(value.can_resume));
  dict.Set("done", ValueOf(value.done));
  dict.Set("download", ValueOf(value.download));
  if (value.end_time) {
    dict.Set("end_time", ValueOf(*value.end_time));
  }
  dict.Set("filename", ValueOf(value.filename));
  dict.Set("mime_type", ValueOf(value.mime_type));
  dict.Set("paused", ValueOf(value.paused));
  dict.Set("received_bytes", ValueOf(value.received_bytes));
  dict.Set("save_path", ValueOf(value.save_path));
  dict.Set("state", ValueOf(value.state));
  dict.Set("total_bytes", ValueOf(value.total_bytes));
  return dict;
}

base::DictValue FieldsOf(const EventPageResult& value) {
  base::DictValue dict;
  dict.Set("call", ValueOf(value.call));
  if (value.error) {
    dict.Set("error", ValueOf(*value.error));
  }
  if (value.result) {
    dict.Set("result", ValueOf(*value.result));
  }
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventDevtoolsEvent& value) {
  base::DictValue dict;
  if (value.debugger) {
    dict.Set("debugger", ValueOf(*value.debugger));
  }
  dict.Set("method", ValueOf(value.method));
  dict.Set("params", ValueOf(value.params));
  if (value.session_id) {
    dict.Set("session_id", ValueOf(*value.session_id));
  }
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventDebuggerDetached& value) {
  base::DictValue dict;
  dict.Set("reason", ValueOf(value.reason));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventConsoleMessage& value) {
  base::DictValue dict;
  dict.Set("level", ValueOf(value.level));
  dict.Set("line", ValueOf(value.line));
  dict.Set("message", ValueOf(value.message));
  dict.Set("source", ValueOf(value.source));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventPreloadError& value) {
  base::DictValue dict;
  dict.Set("message", ValueOf(value.message));
  dict.Set("name", ValueOf(value.name));
  dict.Set("stack", ValueOf(value.stack));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventResponsive& value) {
  base::DictValue dict;
  dict.Set("responsive", ValueOf(value.responsive));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventHtmlFullscreen& value) {
  base::DictValue dict;
  dict.Set("fullscreen", ValueOf(value.fullscreen));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventMediaPlaying& value) {
  base::DictValue dict;
  dict.Set("playing", ValueOf(value.playing));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventAudible& value) {
  base::DictValue dict;
  dict.Set("audible", ValueOf(value.audible));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventFavicons& value) {
  base::DictValue dict;
  dict.Set("urls", ValueOf(value.urls));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventTargetUrl& value) {
  base::DictValue dict;
  dict.Set("url", ValueOf(value.url));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventZoomAsked& value) {
  base::DictValue dict;
  dict.Set("window", ValueOf(value.window));
  dict.Set("zoom_in", ValueOf(value.zoom_in));
  return dict;
}

base::DictValue FieldsOf(const EventThemeColor& value) {
  base::DictValue dict;
  if (value.color) {
    dict.Set("color", ValueOf(*value.color));
  }
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventCursorChanged& value) {
  base::DictValue dict;
  dict.Set("cursor", ValueOf(value.cursor));
  if (value.height) {
    dict.Set("height", ValueOf(*value.height));
  }
  if (value.hotspot_x) {
    dict.Set("hotspot_x", ValueOf(*value.hotspot_x));
  }
  if (value.hotspot_y) {
    dict.Set("hotspot_y", ValueOf(*value.hotspot_y));
  }
  if (value.image) {
    dict.Set("image", ValueOf(*value.image));
  }
  if (value.scale) {
    dict.Set("scale", ValueOf(*value.scale));
  }
  if (value.width) {
    dict.Set("width", ValueOf(*value.width));
  }
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventPreferredSize& value) {
  base::DictValue dict;
  dict.Set("height", ValueOf(value.height));
  dict.Set("width", ValueOf(value.width));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventContentBounds& value) {
  base::DictValue dict;
  dict.Set("height", ValueOf(value.height));
  dict.Set("width", ValueOf(value.width));
  dict.Set("window", ValueOf(value.window));
  dict.Set("x", ValueOf(value.x));
  dict.Set("y", ValueOf(value.y));
  return dict;
}

base::DictValue FieldsOf(const KeyInput& value) {
  base::DictValue dict;
  dict.Set("alt", ValueOf(value.alt));
  dict.Set("code", ValueOf(value.code));
  dict.Set("control", ValueOf(value.control));
  dict.Set("is_auto_repeat", ValueOf(value.is_auto_repeat));
  dict.Set("is_composing", ValueOf(value.is_composing));
  dict.Set("key", ValueOf(value.key));
  dict.Set("location", ValueOf(value.location));
  dict.Set("meta", ValueOf(value.meta));
  dict.Set("modifiers", ValueOf(value.modifiers));
  dict.Set("shift", ValueOf(value.shift));
  dict.Set("type", ValueOf(value.type));
  return dict;
}

base::Value ValueOf(const KeyInput& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EventBeforeInput& value) {
  base::DictValue dict;
  dict.Set("ask", ValueOf(value.ask));
  dict.Set("input", ValueOf(value.input));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const InputEvent& value) {
  base::DictValue dict;
  if (value.button) {
    dict.Set("button", ValueOf(*value.button));
  }
  if (value.click_count) {
    dict.Set("click_count", ValueOf(*value.click_count));
  }
  if (value.delta_x) {
    dict.Set("delta_x", ValueOf(*value.delta_x));
  }
  if (value.delta_y) {
    dict.Set("delta_y", ValueOf(*value.delta_y));
  }
  if (value.global_x) {
    dict.Set("global_x", ValueOf(*value.global_x));
  }
  if (value.global_y) {
    dict.Set("global_y", ValueOf(*value.global_y));
  }
  if (value.has_precise_scrolling_deltas) {
    dict.Set("has_precise_scrolling_deltas", ValueOf(*value.has_precise_scrolling_deltas));
  }
  if (value.key_code) {
    dict.Set("key_code", ValueOf(*value.key_code));
  }
  dict.Set("modifiers", ValueOf(value.modifiers));
  if (value.movement_x) {
    dict.Set("movement_x", ValueOf(*value.movement_x));
  }
  if (value.movement_y) {
    dict.Set("movement_y", ValueOf(*value.movement_y));
  }
  dict.Set("type", ValueOf(value.type));
  if (value.wheel_ticks_x) {
    dict.Set("wheel_ticks_x", ValueOf(*value.wheel_ticks_x));
  }
  if (value.wheel_ticks_y) {
    dict.Set("wheel_ticks_y", ValueOf(*value.wheel_ticks_y));
  }
  if (value.x) {
    dict.Set("x", ValueOf(*value.x));
  }
  if (value.y) {
    dict.Set("y", ValueOf(*value.y));
  }
  return dict;
}

base::Value ValueOf(const InputEvent& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EventBeforeMouse& value) {
  base::DictValue dict;
  dict.Set("ask", ValueOf(value.ask));
  dict.Set("mouse", ValueOf(value.mouse));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventInputEvent& value) {
  base::DictValue dict;
  dict.Set("event", ValueOf(value.event));
  dict.Set("window", ValueOf(value.window));
  return dict;
}

base::DictValue FieldsOf(const EventLoginAuthInfo& value) {
  base::DictValue dict;
  dict.Set("host", ValueOf(value.host));
  dict.Set("is_proxy", ValueOf(value.is_proxy));
  dict.Set("port", ValueOf(value.port));
  dict.Set("realm", ValueOf(value.realm));
  dict.Set("scheme", ValueOf(value.scheme));
  return dict;
}

base::Value ValueOf(const EventLoginAuthInfo& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EventLogin& value) {
  base::DictValue dict;
  dict.Set("ask", ValueOf(value.ask));
  dict.Set("auth_info", ValueOf(value.auth_info));
  dict.Set("session", ValueOf(value.session));
  dict.Set("url", ValueOf(value.url));
  if (value.window) {
    dict.Set("window", ValueOf(*value.window));
  }
  return dict;
}

base::DictValue FieldsOf(const CertificatePrincipal& value) {
  base::DictValue dict;
  dict.Set("commonName", ValueOf(value.commonName));
  dict.Set("country", ValueOf(value.country));
  dict.Set("locality", ValueOf(value.locality));
  dict.Set("organizations", ValueOf(value.organizations));
  dict.Set("organizationUnits", ValueOf(value.organizationUnits));
  dict.Set("state", ValueOf(value.state));
  return dict;
}

base::Value ValueOf(const CertificatePrincipal& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const Certificate& value) {
  base::DictValue dict;
  dict.Set("data", ValueOf(value.data));
  dict.Set("fingerprint", ValueOf(value.fingerprint));
  dict.Set("issuer", ValueOf(value.issuer));
  dict.Set("issuerName", ValueOf(value.issuerName));
  dict.Set("serialNumber", ValueOf(value.serialNumber));
  dict.Set("subject", ValueOf(value.subject));
  dict.Set("subjectName", ValueOf(value.subjectName));
  dict.Set("validExpiry", ValueOf(value.validExpiry));
  dict.Set("validStart", ValueOf(value.validStart));
  return dict;
}

base::Value ValueOf(const Certificate& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EventCertificateError& value) {
  base::DictValue dict;
  dict.Set("ask", ValueOf(value.ask));
  dict.Set("chain", ValueOf(value.chain));
  dict.Set("error", ValueOf(value.error));
  dict.Set("is_main_frame", ValueOf(value.is_main_frame));
  dict.Set("session", ValueOf(value.session));
  dict.Set("url", ValueOf(value.url));
  if (value.window) {
    dict.Set("window", ValueOf(*value.window));
  }
  return dict;
}

base::DictValue FieldsOf(const EventSelectClientCertificate& value) {
  base::DictValue dict;
  dict.Set("ask", ValueOf(value.ask));
  dict.Set("chains", ValueOf(value.chains));
  dict.Set("session", ValueOf(value.session));
  dict.Set("url", ValueOf(value.url));
  if (value.window) {
    dict.Set("window", ValueOf(*value.window));
  }
  return dict;
}

base::DictValue FieldsOf(const EventSessionResult& value) {
  base::DictValue dict;
  dict.Set("call", ValueOf(value.call));
  if (value.error) {
    dict.Set("error", ValueOf(*value.error));
  }
  if (value.result) {
    dict.Set("result", ValueOf(*value.result));
  }
  return dict;
}

base::DictValue FieldsOf(const Cookie& value) {
  base::DictValue dict;
  dict.Set("domain", ValueOf(value.domain));
  if (value.expirationDate) {
    dict.Set("expirationDate", ValueOf(*value.expirationDate));
  }
  dict.Set("hostOnly", ValueOf(value.hostOnly));
  dict.Set("httpOnly", ValueOf(value.httpOnly));
  dict.Set("name", ValueOf(value.name));
  dict.Set("path", ValueOf(value.path));
  dict.Set("sameSite", ValueOf(value.sameSite));
  dict.Set("secure", ValueOf(value.secure));
  dict.Set("session", ValueOf(value.session));
  dict.Set("value", ValueOf(value.value));
  return dict;
}

base::Value ValueOf(const Cookie& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EventCookieChanged& value) {
  base::DictValue dict;
  dict.Set("cause", ValueOf(value.cause));
  dict.Set("cookie", ValueOf(value.cookie));
  dict.Set("removed", ValueOf(value.removed));
  dict.Set("session", ValueOf(value.session));
  return dict;
}

base::DictValue FieldsOf(const EventPreconnect& value) {
  base::DictValue dict;
  dict.Set("allow_credentials", ValueOf(value.allow_credentials));
  dict.Set("session", ValueOf(value.session));
  dict.Set("url", ValueOf(value.url));
  return dict;
}

base::DictValue FieldsOf(const EventSpellcheckDictionaryInitialized& value) {
  base::DictValue dict;
  dict.Set("language", ValueOf(value.language));
  return dict;
}

base::DictValue FieldsOf(const EventGpuInfoUpdate& value) {
  (void)value;
  base::DictValue dict;
  return dict;
}

base::DictValue FieldsOf(const RunningServiceWorker& value) {
  base::DictValue dict;
  dict.Set("render_process_id", ValueOf(value.render_process_id));
  dict.Set("scope", ValueOf(value.scope));
  dict.Set("script_url", ValueOf(value.script_url));
  dict.Set("version_id", ValueOf(value.version_id));
  return dict;
}

base::Value ValueOf(const RunningServiceWorker& value) {
  return base::Value(FieldsOf(value));
}

base::DictValue FieldsOf(const EventServiceWorkerRunningStatus& value) {
  base::DictValue dict;
  dict.Set("running_status", ValueOf(value.running_status));
  dict.Set("session", ValueOf(value.session));
  dict.Set("version_id", ValueOf(value.version_id));
  if (value.worker) {
    dict.Set("worker", ValueOf(*value.worker));
  }
  return dict;
}

base::DictValue FieldsOf(const EventServiceWorkerRegistrationCompleted& value) {
  base::DictValue dict;
  dict.Set("scope", ValueOf(value.scope));
  dict.Set("session", ValueOf(value.session));
  return dict;
}

base::DictValue FieldsOf(const EventServiceWorkerConsoleMessage& value) {
  base::DictValue dict;
  dict.Set("level", ValueOf(value.level));
  dict.Set("line_number", ValueOf(value.line_number));
  dict.Set("message", ValueOf(value.message));
  dict.Set("session", ValueOf(value.session));
  dict.Set("source", ValueOf(value.source));
  dict.Set("source_url", ValueOf(value.source_url));
  dict.Set("version_id", ValueOf(value.version_id));
  return dict;
}

}  // namespace

base::DictValue WriteLine(const EventReady& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "ready");
  return dict;
}

base::DictValue WriteLine(const EventRefused& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "refused");
  return dict;
}

base::DictValue WriteLine(const EventWindowOpened& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "window_opened");
  return dict;
}

base::DictValue WriteLine(const EventWindowRefused& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "window_refused");
  return dict;
}

base::DictValue WriteLine(const EventWindowOpen& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "window_open");
  return dict;
}

base::DictValue WriteLine(const EventWindowDomReady& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "window_dom_ready");
  return dict;
}

base::DictValue WriteLine(const EventWindowLoaded& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "window_loaded");
  return dict;
}

base::DictValue WriteLine(const EventTitleChanged& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "title_changed");
  return dict;
}

base::DictValue WriteLine(const EventWindowClosed& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "window_closed");
  return dict;
}

base::DictValue WriteLine(const EventCloseAsked& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "close_asked");
  return dict;
}

base::DictValue WriteLine(const EventPageState& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "page_state");
  return dict;
}

base::DictValue WriteLine(const EventFoundInPage& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "found_in_page");
  return dict;
}

base::DictValue WriteLine(const EventContextMenu& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "context_menu");
  return dict;
}

base::DictValue WriteLine(const EventResized& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "resized");
  return dict;
}

base::DictValue WriteLine(const EventMenuClicked& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "menu_clicked");
  return dict;
}

base::DictValue WriteLine(const EventAppCommand& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "app_command");
  return dict;
}

base::DictValue WriteLine(const EventWindowState& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "window_state");
  return dict;
}

base::DictValue WriteLine(const EventPopupMenuClosed& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "popup_menu_closed");
  return dict;
}

base::DictValue WriteLine(const EventMessageBoxAnswered& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "message_box_answered");
  return dict;
}

base::DictValue WriteLine(const EventNavigationStarted& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "navigation_started");
  return dict;
}

base::DictValue WriteLine(const EventNavigationRedirected& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "navigation_redirected");
  return dict;
}

base::DictValue WriteLine(const EventNavigationCommitted& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "navigation_committed");
  return dict;
}

base::DictValue WriteLine(const EventWillNavigate& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "will_navigate");
  return dict;
}

base::DictValue WriteLine(const EventLoadFailed& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "load_failed");
  return dict;
}

base::DictValue WriteLine(const EventFrameLoaded& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "frame_loaded");
  return dict;
}

base::DictValue WriteLine(const EventFrameCreated& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "frame_created");
  return dict;
}

base::DictValue WriteLine(const EventWillPreventUnload& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "will_prevent_unload");
  return dict;
}

base::DictValue WriteLine(const EventPageGone& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "page_gone");
  return dict;
}

base::DictValue WriteLine(const EventIpcMessage& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "ipc_message");
  return dict;
}

base::DictValue WriteLine(const EventIpcInvoke& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "ipc_invoke");
  return dict;
}

base::DictValue WriteLine(const EventIpcSendSync& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "ipc_send_sync");
  return dict;
}

base::DictValue WriteLine(const EventIpcPost& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "ipc_post");
  return dict;
}

base::DictValue WriteLine(const EventPortMessage& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "port_message");
  return dict;
}

base::DictValue WriteLine(const EventPortClosed& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "port_closed");
  return dict;
}

base::DictValue WriteLine(const EventJavascriptResult& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "javascript_result");
  return dict;
}

base::DictValue WriteLine(const EventProtocolRequest& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "protocol_request");
  return dict;
}

base::DictValue WriteLine(const EventProtocolCanceled& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "protocol_canceled");
  return dict;
}

base::DictValue WriteLine(const EventProtocolTaken& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "protocol_taken");
  return dict;
}

base::DictValue WriteLine(const EventWebRequest& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "web_request");
  return dict;
}

base::DictValue WriteLine(const EventPermissionRequest& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "permission_request");
  return dict;
}

base::DictValue WriteLine(const EventPermissionCheck& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "permission_check");
  return dict;
}

base::DictValue WriteLine(const EventWillDownload& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "will_download");
  return dict;
}

base::DictValue WriteLine(const EventDownloadUpdated& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "download_updated");
  return dict;
}

base::DictValue WriteLine(const EventPageResult& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "page_result");
  return dict;
}

base::DictValue WriteLine(const EventDevtoolsEvent& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "devtools_event");
  return dict;
}

base::DictValue WriteLine(const EventDebuggerDetached& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "debugger_detached");
  return dict;
}

base::DictValue WriteLine(const EventConsoleMessage& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "console_message");
  return dict;
}

base::DictValue WriteLine(const EventPreloadError& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "preload_error");
  return dict;
}

base::DictValue WriteLine(const EventResponsive& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "responsive");
  return dict;
}

base::DictValue WriteLine(const EventHtmlFullscreen& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "html_fullscreen");
  return dict;
}

base::DictValue WriteLine(const EventMediaPlaying& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "media_playing");
  return dict;
}

base::DictValue WriteLine(const EventAudible& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "audible");
  return dict;
}

base::DictValue WriteLine(const EventFavicons& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "favicons");
  return dict;
}

base::DictValue WriteLine(const EventTargetUrl& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "target_url");
  return dict;
}

base::DictValue WriteLine(const EventZoomAsked& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "zoom_asked");
  return dict;
}

base::DictValue WriteLine(const EventThemeColor& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "theme_color");
  return dict;
}

base::DictValue WriteLine(const EventCursorChanged& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "cursor_changed");
  return dict;
}

base::DictValue WriteLine(const EventPreferredSize& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "preferred_size");
  return dict;
}

base::DictValue WriteLine(const EventContentBounds& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "content_bounds");
  return dict;
}

base::DictValue WriteLine(const EventBeforeInput& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "before_input");
  return dict;
}

base::DictValue WriteLine(const EventBeforeMouse& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "before_mouse");
  return dict;
}

base::DictValue WriteLine(const EventInputEvent& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "input_event");
  return dict;
}

base::DictValue WriteLine(const EventLogin& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "login");
  return dict;
}

base::DictValue WriteLine(const EventCertificateError& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "certificate_error");
  return dict;
}

base::DictValue WriteLine(const EventSelectClientCertificate& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "select_client_certificate");
  return dict;
}

base::DictValue WriteLine(const EventSessionResult& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "session_result");
  return dict;
}

base::DictValue WriteLine(const EventCookieChanged& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "cookie_changed");
  return dict;
}

base::DictValue WriteLine(const EventPreconnect& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "preconnect");
  return dict;
}

base::DictValue WriteLine(const EventSpellcheckDictionaryInitialized& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "spellcheck_dictionary_initialized");
  return dict;
}

base::DictValue WriteLine(const EventGpuInfoUpdate& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "gpu_info_update");
  return dict;
}

base::DictValue WriteLine(const EventServiceWorkerRunningStatus& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "service_worker_running_status");
  return dict;
}

base::DictValue WriteLine(const EventServiceWorkerRegistrationCompleted& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "service_worker_registration_completed");
  return dict;
}

base::DictValue WriteLine(const EventServiceWorkerConsoleMessage& line) {
  base::DictValue dict = FieldsOf(line);
  dict.Set("type", "service_worker_console_message");
  return dict;
}

std::string_view NameOf(MediaType value) {
  switch (value) {
    case MediaType::kNone:
      return "none";
    case MediaType::kImage:
      return "image";
    case MediaType::kAudio:
      return "audio";
    case MediaType::kVideo:
      return "video";
    case MediaType::kCanvas:
      return "canvas";
    case MediaType::kFile:
      return "file";
    case MediaType::kPlugin:
      return "plugin";
  }
  NOTREACHED();
}

std::string_view NameOf(AppCommand value) {
  switch (value) {
    case AppCommand::kBrowserBackward:
      return "browser-backward";
    case AppCommand::kBrowserForward:
      return "browser-forward";
  }
  NOTREACHED();
}

std::string_view NameOf(DownloadState value) {
  switch (value) {
    case DownloadState::kProgressing:
      return "progressing";
    case DownloadState::kCompleted:
      return "completed";
    case DownloadState::kCanceled:
      return "canceled";
    case DownloadState::kInterrupted:
      return "interrupted";
  }
  NOTREACHED();
}

std::string_view NameOf(ConsoleLevel value) {
  switch (value) {
    case ConsoleLevel::kDebug:
      return "debug";
    case ConsoleLevel::kInfo:
      return "info";
    case ConsoleLevel::kWarning:
      return "warning";
    case ConsoleLevel::kError:
      return "error";
  }
  NOTREACHED();
}

std::string_view NameOf(KeyInputType value) {
  switch (value) {
    case KeyInputType::kKeyDown:
      return "keyDown";
    case KeyInputType::kKeyUp:
      return "keyUp";
  }
  NOTREACHED();
}

std::string_view NameOf(CookieChangeCause value) {
  switch (value) {
    case CookieChangeCause::kInserted:
      return "inserted";
    case CookieChangeCause::kInsertedNoChangeOverwrite:
      return "inserted-no-change-overwrite";
    case CookieChangeCause::kInsertedNoValueChangeOverwrite:
      return "inserted-no-value-change-overwrite";
    case CookieChangeCause::kExplicit:
      return "explicit";
    case CookieChangeCause::kOverwrite:
      return "overwrite";
    case CookieChangeCause::kExpired:
      return "expired";
    case CookieChangeCause::kEvicted:
      return "evicted";
    case CookieChangeCause::kExpiredOverwrite:
      return "expired-overwrite";
  }
  NOTREACHED();
}

std::string_view NameOf(ServiceWorkerRunningStatus value) {
  switch (value) {
    case ServiceWorkerRunningStatus::kStarting:
      return "starting";
    case ServiceWorkerRunningStatus::kRunning:
      return "running";
    case ServiceWorkerRunningStatus::kStopping:
      return "stopping";
    case ServiceWorkerRunningStatus::kStopped:
      return "stopped";
  }
  NOTREACHED();
}

}  // namespace domicile::electron_wire
