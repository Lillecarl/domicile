// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_desk_functions.h"

#include <map>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/auto_reset.h"
#include "base/check.h"
#include "base/functional/bind.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/scoped_refptr.h"
#include "base/strings/pattern.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "chrome/browser/domicile/domicile_browser_windows.h"
#include "chrome/browser/domicile/domicile_extension_tray.h"
#include "chrome/browser/domicile/domicile_window_controller.h"
#include "chrome/browser/extensions/api/side_panel/side_panel_service.h"
#include "chrome/browser/extensions/api/tabs/tabs_constants.h"
#include "chrome/browser/extensions/extension_tab_util.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/common/extensions/api/side_panel.h"
#include "chrome/common/extensions/api/tab_groups.h"
#include "chrome/common/extensions/api/tabs.h"
#include "chrome/common/extensions/api/windows.h"
#include "components/domicile/browser/desk_tabs.h"
#include "components/domicile/browser/web_view_guest.h"
#include "components/sessions/content/session_tab_helper.h"
#include "components/zoom/zoom_controller.h"
#include "content/public/browser/host_zoom_map.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/common/url_constants.h"
#include "extensions/browser/extension_action.h"
#include "extensions/browser/extension_action_manager.h"
#include "extensions/browser/extension_function.h"
#include "extensions/browser/extension_function_registry.h"
#include "extensions/common/constants.h"
#include "extensions/common/error_utils.h"
#include "extensions/common/extension.h"
#include "extensions/common/manifest_handlers/options_page_info.h"
#include "extensions/common/permissions/permissions_data.h"
#include "extensions/common/url_pattern.h"
#include "extensions/common/url_pattern_set.h"
#include "third_party/blink/public/common/page/page_zoom.h"
#include "url/gurl.h"
#include "url/url_constants.h"

namespace domicile {
namespace {

namespace tab_groups = extensions::api::tab_groups;
namespace tabs = extensions::api::tabs;
namespace windows = extensions::api::windows;
using extensions::ExtensionTabUtil;

// Matches Chrome's message, so extensions that match on it still work.
constexpr char kTabNotFoundError[] = "No tab with id: *.";

// Chrome's tab group errors, in its words.
constexpr char kGroupNotFoundError[] = "No group with id: *.";
constexpr char kNoTabsToGroupError[] = "You must specify at least one tab.";
constexpr char kGroupParamsError[] =
    "Cannot specify 'createProperties' along with a 'groupId'.";

// Returned for grouping a popup window's tab: Chrome groups only a normal
// window's.
constexpr char kGroupInPopupError[] =
    "Tabs can only be grouped in normal windows.";

// Returned when the desk has no window to ask the shell through.
constexpr char kNoWindowToAskError[] =
    "No browser window on this Domicile desk to ask the shell through.";

// Returned when there is no shell to show a new tab.
constexpr char kNoShellError[] = "No shell on this Domicile desk to open a tab.";

// Chrome's own words, from runtime_api.cc.
constexpr char kNoOptionsPageError[] = "Could not create an options page.";

// Returned when the config opens the new tab's site in another browser profile.
constexpr char kOpenedInAnotherProfileError[] =
    "The site opened in another browser profile, whose tabs this extension "
    "can't see.";

// tabs.move's error for no ids, in Chrome's words.
constexpr char kNoTabsToMoveError[] = "No tabs given.";

// action.openPopup's errors, in Chrome's words.
constexpr char kNoActiveWindowFound[] =
    "Could not find an active browser window.";
constexpr char kNoToolbar[] = "Browser window has no toolbar.";
constexpr char kNoActivePopup[] =
    "Extension does not have a popup on the active tab.";
constexpr char kFailedToOpenPopup[] = "Failed to open popup.";

// Returned for a zoom factor outside blink's browser range, which the
// <webview> element's own setZoom also enforces.
constexpr char kZoomOutOfRangeError[] =
    "Zoom factor * is outside the range a Domicile desk zooms to.";

// The desk of the calling profile, or null.
DomicileWindowController* DeskOf(ExtensionFunction& function) {
  return DomicileWindowController::Find(function.browser_context());
}

// The desks `function` sees: its profile's, and its private profile's too for
// an extension allowed in private windows. See
// DomicileWindowController::Visible.
std::vector<DomicileWindowController*> DesksOf(ExtensionFunction& function) {
  return DomicileWindowController::Visible(
      function.browser_context(), function.include_incognito_information());
}

// Of DesksOf, the desk whose tab last took focus, or null with no desk.
DomicileWindowController* LastFocusedDeskOf(ExtensionFunction& function) {
  return DomicileWindowController::LastFocusedDesk(
      function.browser_context(), function.include_incognito_information());
}

// The desk holding the caller's tab, or for a caller with no tab (such as a
// service worker) the last focused desk. Null with no desk.
DomicileWindowController* CurrentDeskOf(ExtensionFunction& function) {
  content::WebContents* sender = function.GetSenderWebContents();
  if (sender != nullptr) {
    for (DomicileWindowController* desk : DesksOf(function)) {
      if (desk->WindowOf(*sender) != nullptr) {
        return desk;
      }
    }
  }
  return LastFocusedDeskOf(function);
}

// chrome.windows' "current" window: the caller's tab's window, or for a
// caller with no tab the last focused desk's CurrentWindow. Null with no desk.
DomicileWindowController* CurrentWindowOf(ExtensionFunction& function) {
  DomicileWindowController* desk = CurrentDeskOf(function);
  if (desk == nullptr) {
    return nullptr;
  }
  content::WebContents* sender = function.GetSenderWebContents();
  DomicileWindowController* window =
      sender == nullptr ? nullptr : desk->WindowOf(*sender);
  return window == nullptr ? &desk->CurrentWindow() : window;
}

// The window `window_id` names, including kCurrentWindowId, or null.
DomicileWindowController* WindowNamed(ExtensionFunction& function,
                                      int window_id) {
  if (window_id == kCurrentWindowId) {
    return CurrentWindowOf(function);
  }
  for (DomicileWindowController* desk : DesksOf(function)) {
    if (DomicileWindowController* window = desk->WindowWithId(window_id)) {
      return window;
    }
  }
  return nullptr;
}

std::string WindowNotFound(int window_id) {
  return extensions::ErrorUtils::FormatErrorMessage(
      ExtensionTabUtil::kWindowNotFoundError, base::NumberToString(window_id));
}

// The tab with `tab_id` in any window, or the current window's active tab
// when `tab_id` is unset (Chrome's default). Null if neither exists.
content::WebContents* TabOrActive(ExtensionFunction& function,
                                  std::optional<int> tab_id) {
  if (!tab_id.has_value()) {
    DomicileWindowController* current = CurrentWindowOf(function);
    return current == nullptr ? nullptr : current->GetActiveTab();
  }
  for (DomicileWindowController* desk : DesksOf(function)) {
    if (DomicileWindowController* window = desk->WindowWithTab(*tab_id)) {
      return window->TabWithId(*tab_id);
    }
  }
  return nullptr;
}

std::string TabNotFound(std::optional<int> tab_id) {
  return extensions::ErrorUtils::FormatErrorMessage(
      kTabNotFoundError, base::NumberToString(tab_id.value_or(-1)));
}

std::string GroupNotFound(int group_id) {
  return extensions::ErrorUtils::FormatErrorMessage(
      kGroupNotFoundError, base::NumberToString(group_id));
}

// The window holding tab `tab_id` in any desk `function` sees, or null.
DomicileWindowController* WindowOfTab(ExtensionFunction& function,
                                      int tab_id) {
  for (DomicileWindowController* desk : DesksOf(function)) {
    if (DomicileWindowController* window = desk->WindowWithTab(tab_id)) {
      return window;
    }
  }
  return nullptr;
}

// The window holding group `group_id`, or null.
DomicileWindowController* WindowOfGroup(ExtensionFunction& function,
                                        int group_id) {
  for (DomicileWindowController* desk : DesksOf(function)) {
    for (DomicileWindowController* window : desk->Windows()) {
      if (window->FindGroup(group_id) != nullptr) {
        return window;
      }
    }
  }
  return nullptr;
}

// `tabIds` as tabs.move, group and ungroup take them: one id or a list.
template <typename TabIds>
std::vector<int> IdsOf(const TabIds& ids) {
  if (ids.as_integer) {
    return {*ids.as_integer};
  }
  return ids.as_integers.value_or(std::vector<int>());
}

// The page to open a window on `desk` through, which gives it its profile: the
// active tab, or with no tab an Electron app's window, which is none. Null with
// neither.
content::WebContents* AskerOn(DomicileWindowController& desk) {
  content::WebContents* active = desk.CurrentWindow().GetActiveTab();
  return active == nullptr ? AnElectronWindowIn(*desk.profile()) : active;
}

WebViewGuest& GuestOf(content::WebContents& tab) {
  WebViewGuest* guest = WebViewGuest::FromWebContents(&tab);
  CHECK(guest);
  return *guest;
}

// Why no extension may move `tab`, in `window`, to another window, in Chrome's
// words where it refuses too, or nothing if one may. A shell's own page stays
// where its element is.
std::optional<std::string> WhyTabStays(DomicileWindowController& window,
                                       content::WebContents& tab) {
  if (tab.GetLastCommittedURL().SchemeIs(content::kChromeDevToolsScheme)) {
    return extensions::tabs_constants::kNotAllowedForDevToolsError;
  }
  if (window.IsPopup()) {
    return ExtensionTabUtil::kCanOnlyMoveTabsWithinNormalWindowsError;
  }
  if (GuestOf(tab).window_id().empty()) {
    return kNotOnADesk;
  }
  return std::nullopt;
}

// Moves tab `tab_id` to index `index` of `window`, on the same desk, and tells
// the shell.
void MoveTab(int tab_id, DomicileWindowController& window, int index) {
  DomicileWindowController* desk =
      DomicileWindowController::Find(window.profile());
  CHECK(desk);
  desk->MoveTab(tab_id, window, index);
  ListMovedBrowserWindow(*window.TabWithId(tab_id));
}

// The profile's default zoom, which `tabs.setZoom(id, 0)` restores.
double DefaultZoomFactor(content::WebContents& tab) {
  return blink::ZoomLevelToZoomFactor(
      content::HostZoomMap::GetForWebContents(&tab)->GetDefaultZoomLevel());
}

// The ZoomController mode tabs.setZoomSettings asks for, as Chrome's maps it.
// DeskTakesZoomSettings has already refused a per-origin mode that is not
// automatic.
zoom::ZoomController::ZoomMode ZoomModeFor(const tabs::ZoomSettings& settings) {
  switch (settings.mode) {
    case tabs::ZoomSettingsMode::kNone:
    case tabs::ZoomSettingsMode::kAutomatic:
      return settings.scope == tabs::ZoomSettingsScope::kPerTab
                 ? zoom::ZoomController::ZOOM_MODE_ISOLATED
                 : zoom::ZoomController::ZOOM_MODE_DEFAULT;
    case tabs::ZoomSettingsMode::kManual:
      return zoom::ZoomController::ZOOM_MODE_MANUAL;
    case tabs::ZoomSettingsMode::kDisabled:
      return zoom::ZoomController::ZOOM_MODE_DISABLED;
  }
}

base::Value TabValue(ExtensionFunction& function, content::WebContents& tab) {
  return base::Value(
      ExtensionTabUtil::CreateTabObject(
          &tab,
          ExtensionTabUtil::GetScrubTabBehavior(
              function.extension(), function.source_context_type(), &tab),
          function.extension())
          .ToValue());
}

// Converts queryInfo for //components/domicile:desk_tabs.
DeskTabQuery AsDeskTabQuery(const tabs::Query::Params::QueryInfo& info) {
  DeskTabQuery query;
  query.active = info.active;
  query.highlighted = info.highlighted;
  query.current_window = info.current_window;
  query.last_focused_window = info.last_focused_window;
  query.pinned = info.pinned;
  query.audible = info.audible;
  query.muted = info.muted;
  query.discarded = info.discarded;
  query.frozen = info.frozen;
  query.auto_discardable = info.auto_discardable;
  query.window_id = info.window_id;
  query.index = info.index;
  query.group_id = info.group_id;
  query.split_view_id = info.split_view_id;
  if (info.status != tabs::TabStatus::kNone) {
    query.status = std::string(tabs::ToString(info.status));
  }
  if (info.window_type != tabs::WindowType::kNone) {
    query.window_type = std::string(tabs::ToString(info.window_type));
  }
  return query;
}

// The facts a query compares about `tab`, relative to `current` and the
// last focused window.
DeskTabFacts FactsOf(DomicileWindowController& window,
                     DomicileWindowController& current,
                     DomicileWindowController& last_focused,
                     content::WebContents& tab) {
  return DeskTabFacts{
      .active = window.IsActive(tab),
      .index = window.IndexOf(tab),
      .window_id = window.GetWindowId(),
      .audible = tab.IsCurrentlyAudible(),
      .muted = tab.IsAudioMuted(),
      .status =
          std::string(tabs::ToString(ExtensionTabUtil::GetLoadingStatus(&tab))),
      .window_type = window.GetWindowTypeText(),
      .in_current_window = &window == &current,
      .in_last_focused_window = &window == &last_focused,
      .group_id = window.GroupOf(tab)};
}

// Matches the privileged `title` and `url` filters. A tab the extension may
// not read matches neither, as in TabsQueryFunction::MatchesTab.
bool MatchesPrivileged(ExtensionFunction& function,
                       const tabs::Query::Params::QueryInfo& info,
                       const extensions::URLPatternSet& url_patterns,
                       content::WebContents& tab) {
  const ExtensionTabUtil::ScrubTabBehavior scrub =
      ExtensionTabUtil::GetScrubTabBehavior(
          function.extension(), function.source_context_type(), &tab);
  const bool may_read =
      scrub.committed_info != ExtensionTabUtil::kScrubTabFully;
  if (info.title && !info.title->empty() &&
      !(may_read &&
        base::MatchPattern(tab.GetTitle(), base::UTF8ToUTF16(*info.title)))) {
    return false;
  }
  if (url_patterns.is_empty()) {
    return true;
  }
  content::NavigationEntry* pending = tab.GetController().GetPendingEntry();
  return (may_read && url_patterns.MatchesURL(tab.GetLastCommittedURL())) ||
         (pending != nullptr &&
          scrub.pending_info != ExtensionTabUtil::kScrubTabFully &&
          url_patterns.MatchesURL(pending->GetVirtualURL()));
}

// Answers every function in RefusedOnDesk() with kNotOnADesk.
class DeskRefusalFunction : public ExtensionFunction {
 private:
  ~DeskRefusalFunction() override = default;

  ResponseAction Run() override { return RespondNow(Error(kNotOnADesk)); }
};

class DeskTabsQueryFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabs.query", TABS_QUERY)

 private:
  ~DeskTabsQueryFunction() override = default;

  ResponseAction Run() override {
    std::optional<tabs::Query::Params> params =
        tabs::Query::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    const tabs::Query::Params::QueryInfo& info = params->query_info;

    // SCHEME_ALL, as in Chrome: matching grants no access.
    std::vector<std::string> patterns;
    if (info.url && info.url->as_string) {
      patterns.push_back(*info.url->as_string);
    } else if (info.url && info.url->as_strings) {
      patterns = *info.url->as_strings;
    }
    extensions::URLPatternSet url_patterns;
    std::string error;
    if (!url_patterns.Populate(patterns, URLPattern::SCHEME_ALL,
                               true, &error)) {
      return RespondNow(Error(std::move(error)));
    }

    const DeskTabQuery query = AsDeskTabQuery(info);
    base::ListValue result;
    DomicileWindowController* focused = LastFocusedDeskOf(*this);
    if (focused == nullptr) {
      return RespondNow(WithArguments(std::move(result)));
    }
    DomicileWindowController& current = *CurrentWindowOf(*this);
    DomicileWindowController& last_focused = focused->LastFocused();
    for (DomicileWindowController* desk : DesksOf(*this)) {
      for (DomicileWindowController* window : desk->Windows()) {
        for (int i = 0; i < window->GetTabCount(); ++i) {
          content::WebContents& tab = *window->GetWebContentsAt(i);
          if (DeskTabMatches(query,
                             FactsOf(*window, current, last_focused, tab)) &&
              MatchesPrivileged(*this, info, url_patterns, tab)) {
            result.Append(TabValue(*this, tab));
          }
        }
      }
    }
    return RespondNow(WithArguments(std::move(result)));
  }
};

class DeskTabsUpdateFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabs.update", TABS_UPDATE)

 private:
  ~DeskTabsUpdateFunction() override = default;

  ResponseAction Run() override {
    std::optional<tabs::Update::Params> params =
        tabs::Update::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    const auto& update = params->update_properties;

    // `pinned`, `openerTabId` and `autoDiscardable` are the shell's to decide,
    // so they are ignored.
    content::WebContents* tab = TabOrActive(*this, params->tab_id);
    if (tab == nullptr) {
      return RespondNow(Error(TabNotFound(params->tab_id)));
    }

    std::optional<GURL> url;
    if (update.url) {
      base::expected<GURL, std::string> prepared =
          ExtensionTabUtil::PrepareURLForNavigation(*update.url, extension(),
                                                    browser_context());
      if (!prepared.has_value()) {
        return RespondNow(Error(std::move(prepared.error())));
      }
      url = *prepared;
    }

    // An app module's window is its app's, and Chrome too refuses to navigate
    // DevTools.
    if (url.has_value()) {
      if (tab->GetLastCommittedURL().SchemeIs(content::kChromeDevToolsScheme)) {
        return RespondNow(
            Error(extensions::tabs_constants::kNotAllowedForDevToolsError));
      }
      if (!GuestOf(*tab).app_host().empty()) {
        return RespondNow(Error(kNotOnADesk));
      }
    }

    if (update.muted) {
      tab->SetAudioMuted(*update.muted);
    }
    if (url.has_value()) {
      GuestOf(*tab).Navigate(*url);
    }
    // The shell decides focus. The reply reflects the current state; the tab
    // becomes active once the shell focuses it.
    if (update.active.value_or(false) || update.highlighted.value_or(false) ||
        update.selected.value_or(false)) {
      GuestOf(*tab).RequestFocus();
    }
    return RespondNow(WithArguments(TabValue(*this, *tab)));
  }
};

class DeskTabsCreateFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabs.create", TABS_CREATE)

 private:
  ~DeskTabsCreateFunction() override = default;

  ResponseAction Run() override {
    std::optional<tabs::Create::Params> params =
        tabs::Create::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    const auto& create = params->create_properties;

    // Placement, pinning, splitting and openers belong to the shell, so those
    // properties are ignored. The tab opens in the current normal window, or
    // the one `windowId` names: private, from a private page.
    const bool current =
        !create.window_id || *create.window_id == kCurrentWindowId;
    DomicileWindowController* window =
        current ? CurrentWindowOf(*this)
                : WindowNamed(*this, *create.window_id);
    if (current && window != nullptr && window->IsPopup()) {
      window = &CurrentDeskOf(*this)->CurrentWindow();
    }
    const bool on_desk = current || (window != nullptr && !window->IsPopup());
    if (!on_desk) {
      return RespondNow(Error(kNotOnADesk));
    }

    // With no address, a blank page, as a shell's own new browser window.
    base::expected<GURL, std::string> url =
        ExtensionTabUtil::PrepareURLForNavigation(
            create.url.value_or(url::kAboutBlankURL), extension(),
            browser_context());
    if (!url.has_value()) {
      return RespondNow(Error(std::move(url.error())));
    }

    // An extension's own page opens on the profile's desk, as Chrome opens a
    // spanning extension's pages in a normal window.
    DomicileWindowController* own = DeskOf(*this);
    if (url->SchemeIs(extensions::kExtensionScheme) && window != nullptr &&
        window->profile() != own->profile()) {
      window = &own->CurrentWindow();
    }

    DomicileWindowController* desk =
        window == nullptr ? nullptr
                          : DomicileWindowController::Find(window->profile());
    content::WebContents* asker = desk == nullptr ? nullptr : AskerOn(*desk);
    if (asker == nullptr) {
      return RespondNow(Error(kNoWindowToAskError));
    }
    WebViewGuest* created = nullptr;
    {
      const base::AutoReset<int> joins = desk->NewTabsJoin(*window);
      created = GuestOf(*asker).RequestWindow(*url);
    }
    if (created == nullptr) {
      return RespondNow(Error(kNoShellError));
    }
    content::WebContents& tab = created->contents();
    // The site's profile may be another: `browser.sites` in the config.
    if (tab.GetBrowserContext() != window->profile()) {
      return RespondNow(Error(kOpenedInAnotherProfileError));
    }
    // In front before this answers, as in Chrome, not once the shell focuses
    // it: AdGuard then asks for the window's focus, which its active tab gets.
    if (create.active.value_or(create.selected.value_or(true))) {
      window->Activate(tab);
    }
    return RespondNow(WithArguments(TabValue(*this, tab)));
  }
};

// runtime.openOptionsPage. Chrome's finds no browser window to open the page in
// and makes one, which no shell draws.
class DeskRuntimeOpenOptionsPageFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("runtime.openOptionsPage", RUNTIME_OPENOPTIONSPAGE)

 private:
  ~DeskRuntimeOpenOptionsPageFunction() override = default;

  ResponseAction Run() override {
    if (!extensions::OptionsPageInfo::HasOptionsPage(extension())) {
      return RespondNow(Error(kNoOptionsPageError));
    }
    const GURL& url = extensions::OptionsPageInfo::GetOptionsPage(extension());
    DomicileWindowController* desk = DeskOf(*this);
    // As in Chrome, one already open is shown instead.
    content::WebContents* open = desk == nullptr ? nullptr : TabOn(*desk, url);
    if (open != nullptr) {
      GuestOf(*open).RequestFocus();
      return RespondNow(NoArguments());
    }
    WebViewGuest* asker = Asker(desk);
    if (asker == nullptr) {
      return RespondNow(Error(kNoWindowToAskError));
    }
    if (asker->RequestWindow(url) == nullptr) {
      return RespondNow(Error(kNoShellError));
    }
    return RespondNow(NoArguments());
  }

  // As AskerOn, or with neither the calling page: the extension's popup, which
  // the shell shows with no browser window open. Null for a service worker.
  WebViewGuest* Asker(DomicileWindowController* desk) {
    content::WebContents* on_desk = desk == nullptr ? nullptr : AskerOn(*desk);
    if (on_desk != nullptr) {
      return &GuestOf(*on_desk);
    }
    content::WebContents* caller = GetSenderWebContents();
    return caller == nullptr ? nullptr : WebViewGuest::FromWebContents(caller);
  }

  // The tab of `desk` that shows `url`, whatever its fragment, or null.
  static content::WebContents* TabOn(DomicileWindowController& desk,
                                     const GURL& url) {
    for (DomicileWindowController* window : desk.Windows()) {
      for (int index = 0; index < window->GetTabCount(); ++index) {
        content::WebContents* tab = window->GetWebContentsAt(index);
        if (tab->GetVisibleURL().EqualsIgnoringRef(url)) {
          return tab;
        }
      }
    }
    return nullptr;
  }
};

// tabs.move: moves tabs between the desk's own window and those extensions
// made (windows.create), in place: a page is not reloaded. The shell orders a
// window's tabs, so a move that would reorder them is refused, and one that
// leaves them as they are answers as Chrome's does.
class DeskTabsMoveFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabs.move", TABS_MOVE)

 private:
  ~DeskTabsMoveFunction() override = default;

  // One of the tabs asked for, and where it goes.
  struct Move {
    int tab_id;
    raw_ptr<DomicileWindowController> to;
  };

  ResponseAction Run() override {
    std::optional<tabs::Move::Params> params =
        tabs::Move::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    const std::vector<int> ids = IdsOf(params->tab_ids);
    if (ids.empty()) {
      return RespondNow(Error(kNoTabsToMoveError));
    }
    DomicileWindowController* named = nullptr;
    if (params->move_properties.window_id) {
      named = WindowNamed(*this, *params->move_properties.window_id);
      if (named == nullptr) {
        return RespondNow(
            Error(WindowNotFound(*params->move_properties.window_id)));
      }
    }

    // Resolve every move first so one refused moves nothing.
    std::vector<Move> moves;
    for (int id : ids) {
      DomicileWindowController* from = WindowOfTab(*this, id);
      if (from == nullptr) {
        return RespondNow(Error(TabNotFound(id)));
      }
      DomicileWindowController* to = named == nullptr ? from : named;
      if (std::optional<std::string> why = WhyNotMoved(*from, *to, id)) {
        return RespondNow(Error(std::move(*why)));
      }
      moves.push_back({.tab_id = id, .to = to});
    }

    // Each window's tabs as Chrome would leave them, one tab after another.
    std::map<DomicileWindowController*, std::vector<int>> orders;
    int index = params->move_properties.index;
    for (const Move& move : moves) {
      std::vector<int>& order =
          orders.try_emplace(move.to, move.to->TabIds()).first->second;
      index = PlaceDeskTab(order, move.tab_id, index) + 1;
    }
    for (const auto& [window, order] : orders) {
      if (!KeepsDeskTabOrder(window->TabIds(), order)) {
        return RespondNow(Error(kNotOnADesk));
      }
    }

    for (const Move& move : moves) {
      // Not again for an id given twice.
      if (move.to->TabWithId(move.tab_id) == nullptr) {
        // After the tabs already there that come before it.
        int at = 0;
        for (int before : orders[move.to]) {
          if (before == move.tab_id) {
            break;
          }
          at += move.to->TabWithId(before) == nullptr ? 0 : 1;
        }
        MoveTab(move.tab_id, *move.to, at);
      }
    }

    base::ListValue moved;
    for (const Move& move : moves) {
      moved.Append(TabValue(*this, *move.to->TabWithId(move.tab_id)));
    }
    return RespondNow(moved.size() == 1u
                          ? WithArguments(std::move(moved.front()))
                          : WithArguments(std::move(moved)));
  }

  // Why tab `id` does not move from `from` to `to`, or nothing if it does.
  std::optional<std::string> WhyNotMoved(DomicileWindowController& from,
                                         DomicileWindowController& to,
                                         int id) {
    if (&from == &to) {
      return std::nullopt;
    }
    if (to.IsPopup()) {
      return ExtensionTabUtil::kCanOnlyMoveTabsWithinNormalWindowsError;
    }
    if (std::optional<std::string> why =
            WhyTabStays(from, *from.TabWithId(id))) {
      return why;
    }
    if (from.profile() != to.profile()) {
      return ExtensionTabUtil::kCanOnlyMoveTabsWithinSameProfileError;
    }
    return std::nullopt;
  }
};

// tabs.group: groups tabs of one window, which Chrome would move into the
// group's window first. An extension moves them with tabs.move.
class DeskTabsGroupFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabs.group", TABS_GROUP)

 private:
  ~DeskTabsGroupFunction() override = default;

  ResponseAction Run() override {
    std::optional<tabs::Group::Params> params =
        tabs::Group::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    const tabs::Group::Params::Options& options = params->options;
    if (options.group_id && options.create_properties) {
      return RespondNow(Error(kGroupParamsError));
    }
    const std::vector<int> ids = IdsOf(options.tab_ids);
    if (ids.empty()) {
      return RespondNow(Error(kNoTabsToGroupError));
    }

    DomicileWindowController* window = nullptr;
    for (int id : ids) {
      DomicileWindowController* holder = WindowOfTab(*this, id);
      if (holder == nullptr) {
        return RespondNow(Error(TabNotFound(id)));
      }
      if (holder->IsPopup()) {
        return RespondNow(Error(kGroupInPopupError));
      }
      if (window != nullptr && holder != window) {
        return RespondNow(Error(kNotOnADesk));
      }
      window = holder;
    }

    if (options.group_id && window->FindGroup(*options.group_id) == nullptr) {
      return RespondNow(Error(WindowOfGroup(*this, *options.group_id) == nullptr
                                  ? GroupNotFound(*options.group_id)
                                  : std::string(kNotOnADesk)));
    }
    if (options.create_properties && options.create_properties->window_id &&
        WindowNamed(*this, *options.create_properties->window_id) != window) {
      return RespondNow(Error(kNotOnADesk));
    }
    return RespondNow(WithArguments(window->Group(ids, options.group_id)));
  }
};

class DeskTabsUngroupFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabs.ungroup", TABS_UNGROUP)

 private:
  ~DeskTabsUngroupFunction() override = default;

  ResponseAction Run() override {
    std::optional<tabs::Ungroup::Params> params =
        tabs::Ungroup::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    const std::vector<int> ids = IdsOf(params->tab_ids);
    if (ids.empty()) {
      return RespondNow(Error(kNoTabsToGroupError));
    }
    std::vector<DomicileWindowController*> windows;
    for (int id : ids) {
      DomicileWindowController* holder = WindowOfTab(*this, id);
      if (holder == nullptr) {
        return RespondNow(Error(TabNotFound(id)));
      }
      windows.push_back(holder);
    }
    for (size_t i = 0; i < ids.size(); ++i) {
      windows[i]->Ungroup({ids[i]});
    }
    return RespondNow(NoArguments());
  }
};

class DeskTabGroupsGetFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabGroups.get", TAB_GROUPS_GET)

 private:
  ~DeskTabGroupsGetFunction() override = default;

  ResponseAction Run() override {
    std::optional<tab_groups::Get::Params> params =
        tab_groups::Get::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    DomicileWindowController* window = WindowOfGroup(*this, params->group_id);
    if (window == nullptr) {
      return RespondNow(Error(GroupNotFound(params->group_id)));
    }
    return RespondNow(ArgumentList(tab_groups::Get::Results::Create(
        window->GroupValue(*window->FindGroup(params->group_id)))));
  }
};

class DeskTabGroupsQueryFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabGroups.query", TAB_GROUPS_QUERY)

 private:
  ~DeskTabGroupsQueryFunction() override = default;

  ResponseAction Run() override {
    std::optional<tab_groups::Query::Params> params =
        tab_groups::Query::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    const tab_groups::Query::Params::QueryInfo& info = params->query_info;

    DeskTabGroupQuery query;
    query.collapsed = info.collapsed;
    query.shared = info.shared;
    query.title = info.title;
    if (info.color != tab_groups::Color::kNone) {
      query.color = std::string(tab_groups::ToString(info.color));
    }
    DomicileWindowController* only = nullptr;
    if (info.window_id) {
      only = WindowNamed(*this, *info.window_id);
      if (only == nullptr) {
        return RespondNow(Error(WindowNotFound(*info.window_id)));
      }
    }

    std::vector<tab_groups::TabGroup> found;
    for (DomicileWindowController* desk : DesksOf(*this)) {
      for (DomicileWindowController* window : desk->Windows()) {
        if (only != nullptr && only != window) {
          continue;
        }
        for (const DeskTabGroup& group : window->Groups()) {
          if (DeskTabGroupMatches(query, group)) {
            found.push_back(window->GroupValue(group));
          }
        }
      }
    }
    return RespondNow(
        ArgumentList(tab_groups::Query::Results::Create(found)));
  }
};

class DeskTabGroupsUpdateFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabGroups.update", TAB_GROUPS_UPDATE)

 private:
  ~DeskTabGroupsUpdateFunction() override = default;

  ResponseAction Run() override {
    std::optional<tab_groups::Update::Params> params =
        tab_groups::Update::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    const auto& update = params->update_properties;
    DomicileWindowController* window = WindowOfGroup(*this, params->group_id);
    if (window == nullptr) {
      return RespondNow(Error(GroupNotFound(params->group_id)));
    }
    window->UpdateGroup(
        params->group_id, update.title,
        update.color == tab_groups::Color::kNone
            ? std::nullopt
            : std::optional<std::string>(tab_groups::ToString(update.color)),
        update.collapsed);
    return RespondNow(ArgumentList(tab_groups::Update::Results::Create(
        window->GroupValue(*window->FindGroup(params->group_id)))));
  }
};

// Runs `closed` when `tab` is destroyed, after the desk has dropped it: the
// desk's own observer was added first. Deletes itself then.
class TabClosedWatcher : public content::WebContentsObserver {
 public:
  TabClosedWatcher(content::WebContents& tab, base::OnceClosure closed)
      : content::WebContentsObserver(&tab), closed_(std::move(closed)) {}

  void WebContentsDestroyed() override {
    std::move(closed_).Run();
    delete this;
  }

 private:
  base::OnceClosure closed_;
};

void WhenClosed(content::WebContents& tab, base::OnceClosure closed) {
  new TabClosedWatcher(tab, std::move(closed));
}

class DeskTabsRemoveFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabs.remove", TABS_REMOVE)

 private:
  ~DeskTabsRemoveFunction() override = default;

  ResponseAction Run() override {
    std::optional<tabs::Remove::Params> params =
        tabs::Remove::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    std::vector<int> ids;
    if (params->tab_ids.as_integers) {
      ids = *params->tab_ids.as_integers;
    } else {
      EXTENSION_FUNCTION_VALIDATE(params->tab_ids.as_integer);
      ids.push_back(*params->tab_ids.as_integer);
    }

    // Resolve every id first so one bad id closes nothing.
    std::vector<content::WebContents*> found;
    for (int id : ids) {
      content::WebContents* tab = TabOrActive(*this, id);
      if (tab == nullptr) {
        return RespondNow(Error(extensions::ErrorUtils::FormatErrorMessage(
            kTabNotFoundError, base::NumberToString(id))));
      }
      found.push_back(tab);
    }
    if (found.empty()) {
      return RespondNow(NoArguments());
    }
    // Responds once every tab is gone, as Chrome's does: a tabs.query after
    // it lists none of them. Retained until then.
    remaining_ = found.size();
    for (content::WebContents* tab : found) {
      WhenClosed(*tab, base::BindOnce(&DeskTabsRemoveFunction::Closed,
                                      base::WrapRefCounted(this)));
    }
    for (content::WebContents* tab : found) {
      GuestOf(*tab).RequestClose();
    }
    return did_respond() ? AlreadyResponded() : RespondLater();
  }

  void Closed() {
    CHECK_GT(remaining_, 0u);
    if (--remaining_ == 0) {
      Respond(NoArguments());
    }
  }

  size_t remaining_ = 0;
};

// The zoom functions act on the guest's per-site zoom in HostZoomMap, the same
// zoom the element's setZoom sets, so the element sees every change.
class DeskTabsSetZoomFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabs.setZoom", TABS_SETZOOM)

 private:
  ~DeskTabsSetZoomFunction() override = default;

  ResponseAction Run() override {
    std::optional<tabs::SetZoom::Params> params =
        tabs::SetZoom::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    content::WebContents* tab = TabOrActive(*this, params->tab_id);
    if (tab == nullptr) {
      return RespondNow(Error(TabNotFound(params->tab_id)));
    }
    // As in Chrome, restricted pages cannot be zoomed.
    std::string error;
    if (extension()->permissions_data()->IsRestrictedUrl(
            tab->GetLastCommittedURL(), &error)) {
      return RespondNow(Error(std::move(error)));
    }
    const std::optional<double> factor = DeskZoomFactor(
        params->zoom_factor, DefaultZoomFactor(*tab),
        blink::kMinimumBrowserZoomFactor, blink::kMaximumBrowserZoomFactor);
    if (!factor.has_value()) {
      return RespondNow(Error(extensions::ErrorUtils::FormatErrorMessage(
          kZoomOutOfRangeError, base::NumberToString(params->zoom_factor))));
    }
    return RespondNow(GuestOf(*tab).ZoomTo(*factor)
                          ? NoArguments()
                          : Error(extensions::tabs_constants::
                                      kCannotZoomDisabledTabError));
  }
};

class DeskTabsGetZoomFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabs.getZoom", TABS_GETZOOM)

 private:
  ~DeskTabsGetZoomFunction() override = default;

  ResponseAction Run() override {
    std::optional<tabs::GetZoom::Params> params =
        tabs::GetZoom::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    content::WebContents* tab = TabOrActive(*this, params->tab_id);
    if (tab == nullptr) {
      return RespondNow(Error(TabNotFound(params->tab_id)));
    }
    return RespondNow(ArgumentList(
        tabs::GetZoom::Results::Create(GuestOf(*tab).GetZoomFactor())));
  }
};

// Sets the guest's zoom mode, as Chrome's sets a tab's.
class DeskTabsSetZoomSettingsFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabs.setZoomSettings", TABS_SETZOOMSETTINGS)

 private:
  ~DeskTabsSetZoomSettingsFunction() override = default;

  ResponseAction Run() override {
    std::optional<tabs::SetZoomSettings::Params> params =
        tabs::SetZoomSettings::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    content::WebContents* tab = TabOrActive(*this, params->tab_id);
    if (tab == nullptr) {
      return RespondNow(Error(TabNotFound(params->tab_id)));
    }
    std::string error;
    if (extension()->permissions_data()->IsRestrictedUrl(
            tab->GetLastCommittedURL(), &error)) {
      return RespondNow(Error(std::move(error)));
    }
    const tabs::ZoomSettings& settings = params->zoom_settings;
    if (!DeskTakesZoomSettings(tabs::ToString(settings.mode),
                               tabs::ToString(settings.scope))) {
      return RespondNow(Error(
          extensions::tabs_constants::kPerOriginOnlyInAutomaticError));
    }
    GuestOf(*tab).SetZoomMode(ZoomModeFor(settings));
    return RespondNow(NoArguments());
  }
};

class DeskTabsGetZoomSettingsFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("tabs.getZoomSettings", TABS_GETZOOMSETTINGS)

 private:
  ~DeskTabsGetZoomSettingsFunction() override = default;

  ResponseAction Run() override {
    std::optional<tabs::GetZoomSettings::Params> params =
        tabs::GetZoomSettings::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    content::WebContents* tab = TabOrActive(*this, params->tab_id);
    if (tab == nullptr) {
      return RespondNow(Error(TabNotFound(params->tab_id)));
    }
    tabs::ZoomSettings settings = DeskZoomSettings(*tab);
    settings.default_zoom_factor = DefaultZoomFactor(*tab);
    return RespondNow(
        ArgumentList(tabs::GetZoomSettings::Results::Create(settings)));
  }
};

// Base for the chrome.windows reads over the desk's windows.
class DeskWindowReadFunction : public ExtensionFunction {
 protected:
  ~DeskWindowReadFunction() override = default;

  // Responds with `window`, or an error when it is null (no desk).
  ResponseAction RespondWithWindow(
      DomicileWindowController* window,
      const std::optional<windows::QueryOptions>& options) {
    if (window == nullptr) {
      return RespondNow(Error(ExtensionTabUtil::kNoCurrentWindowError));
    }
    return RespondNow(WithArguments(WindowValue(*window, options)));
  }

  base::DictValue WindowValue(
      DomicileWindowController& window,
      const std::optional<windows::QueryOptions>& options) {
    return window.CreateWindowValueForExtension(
        extension(),
        options && options->populate.value_or(false)
            ? extensions::WindowController::kPopulateTabs
            : extensions::WindowController::kDontPopulateTabs,
        source_context_type());
  }
};

class DeskWindowsGetFunction : public DeskWindowReadFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("windows.get", WINDOWS_GET)

 private:
  ~DeskWindowsGetFunction() override = default;

  ResponseAction Run() override {
    std::optional<windows::Get::Params> params =
        windows::Get::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    DomicileWindowController* window = WindowNamed(*this, params->window_id);
    if (window == nullptr) {
      return RespondNow(Error(WindowNotFound(params->window_id)));
    }
    return RespondWithWindow(window, params->query_options);
  }
};

class DeskWindowsGetCurrentFunction : public DeskWindowReadFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("windows.getCurrent", WINDOWS_GETCURRENT)

 private:
  ~DeskWindowsGetCurrentFunction() override = default;

  ResponseAction Run() override {
    std::optional<windows::GetCurrent::Params> params =
        windows::GetCurrent::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    return RespondWithWindow(CurrentWindowOf(*this), params->query_options);
  }
};

class DeskWindowsGetLastFocusedFunction : public DeskWindowReadFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("windows.getLastFocused", WINDOWS_GETLASTFOCUSED)

 private:
  ~DeskWindowsGetLastFocusedFunction() override = default;

  ResponseAction Run() override {
    std::optional<windows::GetLastFocused::Params> params =
        windows::GetLastFocused::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    DomicileWindowController* desk = LastFocusedDeskOf(*this);
    return RespondWithWindow(desk == nullptr ? nullptr : &desk->LastFocused(),
                             params->query_options);
  }
};

class DeskWindowsGetAllFunction : public DeskWindowReadFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("windows.getAll", WINDOWS_GETALL)

 private:
  ~DeskWindowsGetAllFunction() override = default;

  ResponseAction Run() override {
    std::optional<windows::GetAll::Params> params =
        windows::GetAll::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    // Filter by `windowTypes` as Chrome does; without it, return every
    // window.
    const std::optional<std::vector<windows::WindowType>>& types =
        params->query_options ? params->query_options->window_types
                              : std::nullopt;
    base::ListValue all;
    for (DomicileWindowController* desk : DesksOf(*this)) {
      for (DomicileWindowController* window : desk->Windows()) {
        if (!types.has_value() ||
            window->MatchesFilter(
                extensions::WindowController::GetFilterFromWindowTypes(
                    *types))) {
          all.Append(WindowValue(*window, params->query_options));
        }
      }
    }
    return RespondNow(WithArguments(std::move(all)));
  }
};

class DeskWindowsUpdateFunction : public DeskWindowReadFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("windows.update", WINDOWS_UPDATE)

 private:
  ~DeskWindowsUpdateFunction() override = default;

  ResponseAction Run() override {
    std::optional<windows::Update::Params> params =
        windows::Update::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    const auto& update = params->update_info;

    // Bounds, state and attention belong to the shell; only focus can be
    // requested.
    if (update.left || update.top || update.width || update.height ||
        update.draw_attention || update.state != windows::WindowState::kNone ||
        !update.focused.value_or(true)) {
      return RespondNow(Error(kNotOnADesk));
    }
    DomicileWindowController* window = WindowNamed(*this, params->window_id);
    if (window == nullptr) {
      return RespondNow(Error(WindowNotFound(params->window_id)));
    }
    if (update.focused.value_or(false)) {
      content::WebContents* active = window->GetActiveTab();
      if (active == nullptr) {
        return RespondNow(Error(kNoWindowToAskError));
      }
      GuestOf(*active).RequestFocus();
    }
    return RespondNow(WithArguments(WindowValue(*window, std::nullopt)));
  }
};

// windows.create for a popup at one URL, which the shell draws, or for a normal
// window holding a tab that is already open. DeskOpensWindow in
// //components/domicile:desk_tabs decides what is refused.
//
// Creates the window with no tab. For a popup, asks the shell for a browser
// window as its tab, and responds once that tab attaches; a normal window's tab
// moves into it at once, and the shell is told where it is.
class DeskWindowsCreateFunction : public DeskWindowReadFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("windows.create", WINDOWS_CREATE)

 private:
  ~DeskWindowsCreateFunction() override = default;

  ResponseAction Run() override {
    std::optional<windows::Create::Params> params =
        windows::Create::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    // No createData means a normal window at the new tab page.
    if (!params->create_data) {
      return RespondNow(Error(kNotOnADesk));
    }
    const windows::Create::Params::CreateData& create = *params->create_data;

    std::vector<std::string> urls;
    if (create.url && create.url->as_string) {
      urls.push_back(*create.url->as_string);
    } else if (create.url && create.url->as_strings) {
      urls = *create.url->as_strings;
    }
    const DeskWindowCreate asked{
        .type = create.type == windows::CreateType::kNone
                    ? std::string()
                    : std::string(windows::ToString(create.type)),
        .urls = static_cast<int>(urls.size()),
        .tab_id = create.tab_id.has_value(),
        .incognito = create.incognito.value_or(false),
        .state = create.state == windows::WindowState::kNone
                     ? std::string()
                     : std::string(windows::ToString(create.state)),
        .set_self_as_opener = create.set_self_as_opener.value_or(false)};
    const std::optional<DeskWindowType> type = DeskOpensWindow(asked);
    if (!type.has_value()) {
      return RespondNow(Error(kNotOnADesk));
    }
    if (*type == DeskWindowType::kNormal) {
      return OpenForTab(
          *create.tab_id,
          create.incognito.value_or(browser_context()->IsOffTheRecord()),
          create.focused.value_or(true));
    }

    base::expected<GURL, std::string> url =
        ExtensionTabUtil::PrepareURLForNavigation(urls.front(), extension(),
                                                  browser_context());
    if (!url.has_value()) {
      return RespondNow(Error(std::move(url.error())));
    }

    DomicileWindowController* desk = DeskOf(*this);
    content::WebContents* asker = desk == nullptr ? nullptr : AskerOn(*desk);
    if (asker == nullptr) {
      return RespondNow(Error(kNoWindowToAskError));
    }
    DomicileWindowController& popup = desk->OpenWindow(DeskWindowType::kPopup);
    // Retained until the window gets its tab or is removed. Usually responds
    // before RequestPopupWindow returns.
    popup.WhenNextTab(base::BindOnce(&DeskWindowsCreateFunction::Opened,
                                     base::WrapRefCounted(this),
                                     popup.GetWindowId()));
    GuestOf(*asker).RequestPopupWindow(popup.GetWindowId(), *url,
                                       create.width.value_or(0),
                                       create.height.value_or(0));
    return did_respond() ? AlreadyResponded() : RespondLater();
  }

  // Moves tab `tab_id` into a new window, private or not as Chrome's would be,
  // which the tab must be too. The shell decides whether a new window takes the
  // focus, so `focused` asks it, as tabs.update's `active` does.
  ResponseAction OpenForTab(int tab_id, bool in_private, bool focused) {
    DomicileWindowController* from = WindowOfTab(*this, tab_id);
    if (from == nullptr) {
      return RespondNow(Error(TabNotFound(tab_id)));
    }
    content::WebContents& tab = *from->TabWithId(tab_id);
    if (std::optional<std::string> why = WhyTabStays(*from, tab)) {
      return RespondNow(Error(std::move(*why)));
    }
    if (from->profile()->IsOffTheRecord() != in_private) {
      return RespondNow(
          Error(ExtensionTabUtil::kCanOnlyMoveTabsWithinSameProfileError));
    }
    DomicileWindowController* desk =
        DomicileWindowController::Find(from->profile());
    CHECK(desk);
    DomicileWindowController& window =
        desk->OpenWindow(DeskWindowType::kNormal);
    MoveTab(tab_id, window, 0);
    if (focused) {
      GuestOf(tab).RequestFocus();
    }
    return RespondNow(WithArguments(Populated(window)));
  }

  // `window` with its tabs, as Chrome's windows.create responds.
  base::DictValue Populated(DomicileWindowController& window) {
    windows::QueryOptions populated;
    populated.populate = true;
    return WindowValue(window, std::move(populated));
  }

  void Opened(int window_id, content::WebContents* tab) {
    if (tab == nullptr) {
      Respond(Error(WindowNotFound(window_id)));
      return;
    }
    DomicileWindowController* desk = DeskOf(*this);
    CHECK(desk);
    DomicileWindowController* popup = desk->WindowWithId(window_id);
    CHECK(popup);
    Respond(WithArguments(Populated(*popup)));
  }
};

// windows.remove for a window an extension opened: closes its tabs, which
// closes the window, or closes a tabless popup at once. The desk's own window
// cannot be removed.
class DeskWindowsRemoveFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("windows.remove", WINDOWS_REMOVE)

 private:
  ~DeskWindowsRemoveFunction() override = default;

  ResponseAction Run() override {
    std::optional<windows::Remove::Params> params =
        windows::Remove::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    DomicileWindowController* window = WindowNamed(*this, params->window_id);
    if (window == nullptr) {
      return RespondNow(Error(WindowNotFound(params->window_id)));
    }
    if (window->IsDesk()) {
      return RespondNow(Error(kNotOnADesk));
    }
    // Not awaited, as in tabs.remove: windows.onRemoved reports it.
    if (window->GetTabCount() == 0) {
      DomicileWindowController* desk =
          DomicileWindowController::Find(window->profile());
      CHECK(desk);
      desk->CloseWindow(window->GetWindowId());
    } else {
      for (int i = 0; i < window->GetTabCount(); ++i) {
        GuestOf(*window->GetWebContentsAt(i)).RequestClose();
      }
    }
    return RespondNow(NoArguments());
  }
};

// action.openPopup: the shell's tray opens the popup, since the desk has no
// toolbar. Answers once the shell is asked, not once the popup has loaded as
// Chrome's does: the request carries the popup's URL, so an extension that
// clears its popup after the call still gets the one it asked for.
class DeskActionOpenPopupFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("action.openPopup", ACTION_OPENPOPUP)

 private:
  ~DeskActionOpenPopupFunction() override = default;

  ResponseAction Run() override {
    // Validated as Chrome's is: the action API's types are not compiled.
    EXTENSION_FUNCTION_VALIDATE(args().size() == 1u);
    EXTENSION_FUNCTION_VALIDATE(extension());
    std::optional<int> window_id;
    if (args()[0].is_dict()) {
      const base::Value* value = args()[0].GetDict().Find("windowId");
      if (value != nullptr) {
        EXTENSION_FUNCTION_VALIDATE(value->is_int());
        window_id = value->GetInt();
      }
    }

    // The current window is the last focused desk's, as Chrome's is the active
    // browser window rather than the caller's. It or a named one may be on a
    // private desk, for an extension allowed there.
    DomicileWindowController* desk = LastFocusedDeskOf(*this);
    if (desk == nullptr) {
      return RespondNow(Error(kNoActiveWindowFound));
    }
    DomicileWindowController* window =
        !window_id.has_value() || *window_id == kCurrentWindowId
            ? &desk->CurrentWindow()
            : WindowNamed(*this, *window_id);
    if (window == nullptr) {
      return RespondNow(Error(WindowNotFound(*window_id)));
    }
    if (window->IsPopup()) {
      return RespondNow(Error(kNoToolbar));
    }

    extensions::ExtensionAction* action =
        extensions::ExtensionActionManager::Get(browser_context())
            ->GetExtensionAction(*extension());
    // The bindings expose `action` only to an extension that has one.
    CHECK(action);
    content::WebContents* tab = window->GetActiveTab();
    const int tab_id = tab == nullptr
                           ? extensions::ExtensionAction::kDefaultTabId
                           : sessions::SessionTabHelper::IdForTab(tab).id();
    if (!action->HasPopup(tab_id) ||
        !action->GetIsVisibleIgnoringDeclarative(tab_id)) {
      return RespondNow(Error(kNoActivePopup));
    }

    if (!RequestExtensionPopup(browser_context(), extension_id(),
                               action->GetPopupUrl(tab_id))) {
      return RespondNow(Error(kFailedToOpenPopup));
    }
    return RespondNow(NoArguments());
  }
};

// The extension's side panel page, as sidePanel.open and close find it: a
// tab's own panel, else the extension's global one, as Chrome picks. An
// invalid GURL when it has none, or turned it off.
GURL SidePanelOf(ExtensionFunction& function, std::optional<int> tab_id) {
  extensions::api::side_panel::PanelOptions options =
      extensions::SidePanelService::Get(function.browser_context())
          ->GetOptions(*function.extension(), tab_id);
  if (!options.path.has_value() || !options.enabled.value_or(false)) {
    return GURL();
  }
  return function.extension()->GetResourceURL(*options.path);
}

// The desk's popup window already showing side panel `panel`, or null. Matched
// on the page's address without its query or fragment, which a panel's own
// navigation changes.
DomicileWindowController* SidePanelWindow(DomicileWindowController& desk,
                                          const GURL& panel) {
  GURL::Replacements bare;
  bare.ClearQuery();
  bare.ClearRef();
  const GURL wanted = panel.ReplaceComponents(bare);
  for (DomicileWindowController* window : desk.Windows()) {
    content::WebContents* tab = window->GetActiveTab();
    if (window->IsPopup() && tab != nullptr &&
        tab->GetLastCommittedURL().ReplaceComponents(bare) == wanted) {
      return window;
    }
  }
  return nullptr;
}

// sidePanel.open and close's checks, shared: a target, the desk, the window
// named, and an enabled panel. Sets `panel`, or returns Chrome's error.
std::optional<std::string> SidePanelCheck(ExtensionFunction& function,
                                          std::optional<int> tab_id,
                                          std::optional<int> window_id,
                                          GURL& panel) {
  if (!tab_id.has_value() && !window_id.has_value()) {
    return "At least one of `tabId` and `windowId` must be provided";
  }
  if (DeskOf(function) == nullptr) {
    return kNoActiveWindowFound;
  }
  if (window_id.has_value() && WindowNamed(function, *window_id) == nullptr) {
    return WindowNotFound(*window_id);
  }
  panel = SidePanelOf(function, tab_id);
  if (!panel.is_valid()) {
    // In Chrome's words.
    return tab_id.has_value()
               ? base::StringPrintf("No active side panel for tabId: %d",
                                    *tab_id)
               : base::StringPrintf("No active side panel for windowId: %d",
                                    *window_id);
  }
  return std::nullopt;
}

// sidePanel.open: the desk has no side panel, so the panel opens as a popup
// window of its own with no size asked, which the shell tiles like any window,
// or the one already showing it is raised. A tile is taller than the 600 an
// action's popup may grow to, so an extension that checks its height (Phantom
// does) lays itself out as a side panel. Phantom opens in its side panel by default from 26.37, so a desk
// that refused this opened nothing.
//
// Unlike Chrome's, it asks for no user gesture: the desk's action clicks carry
// none.
class DeskSidePanelOpenFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("sidePanel.open", SIDEPANEL_OPEN)

 private:
  ~DeskSidePanelOpenFunction() override = default;

  ResponseAction Run() override {
    EXTENSION_FUNCTION_VALIDATE(extension());
    std::optional<extensions::api::side_panel::Open::Params> params =
        extensions::api::side_panel::Open::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    GURL panel;
    if (std::optional<std::string> error = SidePanelCheck(
            *this, params->options.tab_id, params->options.window_id, panel)) {
      return RespondNow(Error(std::move(*error)));
    }

    DomicileWindowController* desk = DeskOf(*this);
    if (DomicileWindowController* open = SidePanelWindow(*desk, panel)) {
      GuestOf(*open->GetActiveTab()).RequestFocus();
      return RespondNow(NoArguments());
    }
    content::WebContents* asker = AskerOn(*desk);
    if (asker == nullptr) {
      return RespondNow(Error(kNoWindowToAskError));
    }
    DomicileWindowController& window = desk->OpenWindow(DeskWindowType::kPopup);
    GuestOf(*asker).RequestPopupWindow(window.GetWindowId(), panel, 0, 0);
    return RespondNow(NoArguments());
  }
};

// sidePanel.close: closes the side panel's window, if one is open.
class DeskSidePanelCloseFunction : public ExtensionFunction {
 public:
  DECLARE_EXTENSION_FUNCTION("sidePanel.close", SIDEPANEL_CLOSE)

 private:
  ~DeskSidePanelCloseFunction() override = default;

  ResponseAction Run() override {
    EXTENSION_FUNCTION_VALIDATE(extension());
    std::optional<extensions::api::side_panel::Close::Params> params =
        extensions::api::side_panel::Close::Params::Create(args());
    EXTENSION_FUNCTION_VALIDATE(params);
    GURL panel;
    if (std::optional<std::string> error = SidePanelCheck(
            *this, params->options.tab_id, params->options.window_id, panel)) {
      return RespondNow(Error(std::move(*error)));
    }

    if (DomicileWindowController* open =
            SidePanelWindow(*DeskOf(*this), panel)) {
      GuestOf(*open->GetActiveTab()).RequestClose();
    }
    return RespondNow(NoArguments());
  }
};

}  // namespace

void RegisterDeskFunctions() {
  ExtensionFunctionRegistry& registry =
      ExtensionFunctionRegistry::GetInstance();
  registry.RegisterFunction<DeskRuntimeOpenOptionsPageFunction>();
  registry.RegisterFunction<DeskTabsQueryFunction>();
  registry.RegisterFunction<DeskTabsUpdateFunction>();
  registry.RegisterFunction<DeskTabsCreateFunction>();
  registry.RegisterFunction<DeskTabsRemoveFunction>();
  registry.RegisterFunction<DeskTabsMoveFunction>();
  registry.RegisterFunction<DeskTabsGroupFunction>();
  registry.RegisterFunction<DeskTabsUngroupFunction>();
  registry.RegisterFunction<DeskTabGroupsGetFunction>();
  registry.RegisterFunction<DeskTabGroupsQueryFunction>();
  registry.RegisterFunction<DeskTabGroupsUpdateFunction>();
  registry.RegisterFunction<DeskTabsSetZoomFunction>();
  registry.RegisterFunction<DeskTabsGetZoomFunction>();
  registry.RegisterFunction<DeskTabsSetZoomSettingsFunction>();
  registry.RegisterFunction<DeskTabsGetZoomSettingsFunction>();
  registry.RegisterFunction<DeskWindowsGetFunction>();
  registry.RegisterFunction<DeskWindowsGetCurrentFunction>();
  registry.RegisterFunction<DeskWindowsGetLastFocusedFunction>();
  registry.RegisterFunction<DeskWindowsGetAllFunction>();
  registry.RegisterFunction<DeskWindowsUpdateFunction>();
  registry.RegisterFunction<DeskWindowsCreateFunction>();
  registry.RegisterFunction<DeskWindowsRemoveFunction>();
  registry.RegisterFunction<DeskActionOpenPopupFunction>();
  registry.RegisterFunction<DeskSidePanelOpenFunction>();
  registry.RegisterFunction<DeskSidePanelCloseFunction>();
  // Histogram UNKNOWN, so refusals are not counted as the refused calls.
  for (const char* name : RefusedOnDesk()) {
    registry.Register(ExtensionFunctionRegistry::FactoryEntry(
        &NewExtensionFunction<DeskRefusalFunction>, name,
        extensions::functions::UNKNOWN));
  }
}

}  // namespace domicile
