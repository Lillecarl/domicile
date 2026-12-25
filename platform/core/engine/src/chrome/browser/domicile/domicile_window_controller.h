// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef CHROME_BROWSER_DOMICILE_DOMICILE_WINDOW_CONTROLLER_H_
#define CHROME_BROWSER_DOMICILE_DOMICILE_WINDOW_CONTROLLER_H_

#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "base/auto_reset.h"
#include "base/containers/circular_deque.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/observer_list.h"
#include "base/scoped_observation.h"
#include "base/supports_user_data.h"
#include "chrome/browser/domicile/domicile_desk.h"
#include "chrome/browser/extensions/window_controller.h"
#include "chrome/browser/profiles/profile_observer.h"
#include "chrome/common/extensions/api/tab_groups.h"
#include "chrome/common/extensions/api/tabs.h"
#include "components/domicile/browser/desk_tabs.h"
#include "components/sessions/core/session_id.h"
#include "extensions/browser/extension_event_histogram_value.h"
#include "extensions/browser/extension_registry_observer.h"
#include "ui/base/base_window.h"

class GURL;
class Profile;

namespace content {
class BrowserContext;
class WebContents;
}  // namespace content

namespace extensions {
class ExtensionRegistry;
}  // namespace extensions

namespace domicile {

// The ui::BaseWindow a WindowController requires, for a window the shell
// draws.
//
// Reports itself active, visible and normal; every command is a no-op. The
// desk replaces the chrome.windows functions that would issue commands
// (domicile_desk_functions.h).
class DeskWindow final : public ui::BaseWindow {
 public:
  // ui::BaseWindow:
  bool IsActive() const override;
  bool IsMaximized() const override;
  bool IsMinimized() const override;
  bool IsFullscreen() const override;
  gfx::NativeWindow GetNativeWindow() const override;
  gfx::Rect GetRestoredBounds() const override;
  ui::mojom::WindowShowState GetRestoredState() const override;
  gfx::Rect GetBounds() const override;
  void Show() override;
  void Hide() override;
  bool IsVisible() const override;
  void ShowInactive() override;
  void Close() override;
  void Activate() override;
  void Deactivate() override;
  void Maximize() override;
  void Minimize() override;
  void Restore() override;
  void SetBounds(const gfx::Rect& bounds) override;
  void FlashFrame(bool flash) override;
  ui::ZOrderLevel GetZOrderLevel() const override;
  void SetZOrderLevel(ui::ZOrderLevel order) override;
};

// A desk tab's zoom settings: its guest's zoom mode, as Chrome reports a tab's.
extensions::api::tabs::ZoomSettings DeskZoomSettings(
    content::WebContents& tab);

// A chrome.windows window of a profile's desk. See domicile_desk.h.
//
// - The desk's own window: type `normal`, tabs are the profile's <webview>s.
//   Owned by the profile as user data, so it outlives every guest in it.
// - A window an extension opened (windows.create), owned by the desk's window
//   and closed when its last tab goes: type `popup` with one browser-window
//   tab, closed by windows.remove before it has it; or type `normal`, holding
//   the tabs extensions move into it.
//
// A private profile's desk goes on OnProfileWillBeDestroyed, not with the
// user data: removing a window tells the original profile's
// WindowsEventRouter, which asks the window's profile, and an
// off-the-record profile clears its user data only once half destroyed.
class DomicileWindowController final : public extensions::WindowController,
                                       public base::SupportsUserData::Data,
                                       public ProfileObserver,
                                       public extensions::ExtensionRegistryObserver {
 public:
  // `profile`'s desk, created on first use.
  static DomicileWindowController& For(Profile* profile);

  // `context`'s desk, or null if none exists.
  static DomicileWindowController* Find(content::BrowserContext* context);

  // Every desk's windows, for ForEachTab.
  static std::vector<DomicileWindowController*> All();

  // The desks an extension calling from `context` sees: `context`'s, then,
  // with `include_private`, its private profile's, as Chrome shows incognito
  // windows to an extension allowed in them. `include_private` is
  // ExtensionFunction::include_incognito_information(), or
  // util::IsIncognitoEnabled. Empty with no desk.
  static std::vector<DomicileWindowController*> Visible(
      content::BrowserContext* context,
      bool include_private);

  // Of Visible(), the desk whose tab last took focus, as Chrome's current
  // window is the last active browser; `context`'s desk before any has. Null
  // with no desk.
  static DomicileWindowController* LastFocusedDesk(
      content::BrowserContext* context,
      bool include_private);

  // A desk's own window.
  explicit DomicileWindowController(Profile* profile);
  DomicileWindowController(const DomicileWindowController&) = delete;
  DomicileWindowController& operator=(const DomicileWindowController&) = delete;
  ~DomicileWindowController() override;

  // Adds `guest` as a tab and fires chrome.tabs.onCreated, plus onActivated
  // for the first tab.
  void Add(content::WebContents& guest);

  // The members down to IsPopup() are for the desk's own window only.
  //
  // Creates a window with no tab and fires chrome.windows.onCreated. The
  // caller opens a browser window as a popup's tab, or moves a tab into a
  // normal window.
  DomicileWindowController& OpenWindow(DeskWindowType type);

  // The popup window `window_id` if it is still waiting for its tab, or null.
  DomicileWindowController* PopupAwaitingTab(int window_id) const;

  // Closes the tabless window `window_id`, which an extension opened, fires
  // chrome.windows.onRemoved, and runs its WhenNextTab callbacks with null.
  void CloseWindow(int window_id);

  // Moves tab `tab_id` to index `index` of `to`, another of Windows(); neither
  // window is a popup. The page is not told. Fires tabs.onDetached and
  // onAttached, and onActivated where a window's active tab changed. If the
  // user was on the tab they are still on it, so `to` is then the last focused
  // window; otherwise the tab waits behind the others there. The tab leaves its
  // group, and a window an extension opened closes with its last tab.
  void MoveTab(int tab_id, DomicileWindowController& to, int index);

  // While the returned value lives, a new tab of this desk joins `window`, a
  // normal window in Windows(), instead of this one. For tabs.create, which
  // opens its browser window before it returns.
  [[nodiscard]] base::AutoReset<int> NewTabsJoin(
      DomicileWindowController& window);
  // The window a new tab joins.
  DomicileWindowController& NewTabWindow() const;

  // This window and those extensions opened, in creation order.
  std::vector<DomicileWindowController*> Windows() const;

  // The window in Windows() with `window_id`, or null.
  DomicileWindowController* WindowWithId(int window_id) const;

  // The window holding tab `tab_id`, or null.
  DomicileWindowController* WindowWithTab(int tab_id) const;

  // The window holding `contents`, or null.
  DomicileWindowController* WindowOf(content::WebContents& contents) const;

  // chrome.windows.getLastFocused: the window whose tab last took focus, or
  // this one if none has.
  DomicileWindowController& LastFocused() const;

  // The normal window whose tab last took focus, as Chrome's current window is
  // never a popup: the first with a tab if that one has none, or this one if
  // no normal window has.
  DomicileWindowController& CurrentWindow() const;

  // Whether this is a popup window.
  bool IsPopup() const { return type_ == DeskWindowType::kPopup; }

  // Whether this is a desk's own window, rather than one an extension opened.
  bool IsDesk() const { return desk_ == nullptr; }

  // The tab `tab_id` in this window, or null.
  content::WebContents* TabWithId(int tab_id) const;

  // Every tab in this window, in index order.
  const std::vector<int>& TabIds() const { return tabs_.InOrder(); }

  // Whether `contents` is a tab of this window.
  bool Contains(content::WebContents& contents) const;

  // `tab`'s index and whether it is active. `tab` must be in this window.
  int IndexOf(content::WebContents& tab) const;
  bool IsActive(content::WebContents& tab) const;

  // Tab groups, which a popup has none of: Chrome groups only a normal
  // window's tabs.
  //
  // The group `tab` is in, or kNoGroup.
  int GroupOf(content::WebContents& tab) const;
  // Groups `tab_ids`, which must be this window's, into `group_id`, or into
  // a new group when it is unset, and returns the group. Fires
  // tabGroups.onCreated, tabs.onUpdated for each tab that moved, and
  // tabGroups.onRemoved for each group this emptied.
  int Group(const std::vector<int>& tab_ids, std::optional<int> group_id);
  // Takes `tab_ids` out of their groups, firing as Group does.
  void Ungroup(const std::vector<int>& tab_ids);
  // The group `group_id` in this window, or null.
  const DeskTabGroup* FindGroup(int group_id) const;
  // Every group in this window, in creation order.
  const std::vector<DeskTabGroup>& Groups() const { return groups_.Groups(); }
  // Sets each of `group_id`'s fields that is given, and fires
  // tabGroups.onUpdated. `color` is a tabGroups.Color value.
  void UpdateGroup(int group_id,
                   std::optional<std::string> title,
                   std::optional<std::string> color,
                   std::optional<bool> collapsed);
  // chrome.tabGroups' object for `group`, a group of this window.
  extensions::api::tab_groups::TabGroup GroupValue(
      const DeskTabGroup& group) const;

  // Runs `gained` once with the next tab this window gains, in request order.
  // For windows.create, whose window can close before its tab opens.
  // Runs with null if the window closes before getting a tab.
  void WhenNextTab(base::OnceCallback<void(content::WebContents*)> gained);

  void AddObserver(DeskObserver* observer);
  void RemoveObserver(DeskObserver* observer);

  // extensions::WindowController:
  int GetWindowId() const override;
  std::string GetWindowTypeText() const override;
  void SetFullscreenMode(bool is_fullscreen,
                         const GURL& extension_url) const override;
  content::WebContents* GetActiveTab() const override;
  int GetTabCount() const override;
  content::WebContents* GetWebContentsAt(int i) const override;
  bool IsVisibleToTabsAPIForExtension(
      const extensions::Extension* extension,
      bool include_dev_tools_windows) const override;
  base::DictValue CreateWindowValueForExtension(
      const extensions::Extension* extension,
      PopulateTabBehavior populate_tab_behavior,
      extensions::mojom::ContextType context) const override;
  base::ListValue CreateTabList(
      const extensions::Extension* extension,
      extensions::mojom::ContextType context) const override;
  bool OpenOptionsPage(const extensions::Extension* extension,
                       const GURL& url,
                       bool open_in_tab) override;

 private:
  class Tab;

  // A window an extension opened on `desk`.
  DomicileWindowController(Profile* profile,
                           DomicileWindowController& desk,
                           DeskWindowType type);

  // ProfileObserver, for a private profile's desk: deletes it.
  void OnProfileWillBeDestroyed(Profile* profile) override;

  // extensions::ExtensionRegistryObserver, for a profile's own desk: closes the
  // unloaded extension's pages on it and on its private profile's desk.
  void OnExtensionUnloaded(content::BrowserContext* context,
                           const extensions::Extension* extension,
                           extensions::UnloadedExtensionReason reason) override;
  void OnShutdown(extensions::ExtensionRegistry* registry) override;

  // The desk this window is on: itself for a desk's own.
  DomicileWindowController& Desk();

  // Desk window only: a tab of `window` took focus. Notifies observers when
  // that changes the current window, or when another desk had the focus.
  void TookFocus(DomicileWindowController& window);

  // A profile's own desk only: fires windows.onFocusChanged for `window`, on it
  // or on its private profile's desk, unless that is the last one it named.
  void BroadcastFocus(DomicileWindowController& window);

  // Desk window only: tells observers, and for a private profile's desk the
  // profile's desk's observers, that the active tab may have changed. Not in
  // the middle of MoveTab, which does once the tab is in its new window.
  void NotifyActiveTabChanged();

  // Fires windows.onCreated or onRemoved for `window`.
  void BroadcastWindowEvent(DomicileWindowController& window, bool created);

  // MoveTab's two halves. Detach fires what the window the tab leaves reports,
  // and Attach what the one it joins does.
  std::unique_ptr<Tab> Detach(int tab_id);
  void Attach(int tab_id, std::unique_ptr<Tab> tab, int index, bool focused);

  // Notifications from each tab's guest.
  void Focused(int tab_id, content::WebContents& tab);
  void Updated(int tab_id, std::set<std::string> changed);
  void Zoomed(int tab_id,
              content::WebContents& tab,
              double old_factor,
              double new_factor);
  // Deletes the Tab calling it.
  void Removed(int tab_id);

  // Fires tabs.onUpdated's groupId for each of `moved`, then
  // tabGroups.onRemoved for each of `emptied`, as it was in `before`.
  void GroupsChanged(const std::vector<int>& moved,
                     const std::vector<int>& emptied,
                     const std::vector<DeskTabGroup>& before);
  // Fires a tabGroups event for `group`.
  void BroadcastGroupEvent(extensions::events::HistogramValue histogram,
                           const std::string& event_name,
                           const DeskTabGroup& group);
  // Fires onActivated and notifies observers if the active tab changed from
  // `before`.
  void ActiveMaybeChanged(std::optional<int> before);

  DeskWindow window_;
  const SessionID session_id_;
  // The desk's window, for one an extension opened; null for the desk's own.
  const raw_ptr<DomicileWindowController> desk_;
  const DeskWindowType type_;
  DeskTabs tabs_;
  // Empty for a popup.
  DeskTabGroups groups_;
  std::map<int, std::unique_ptr<Tab>> by_id_;
  base::circular_deque<base::OnceCallback<void(content::WebContents*)>>
      waiting_for_tab_;
  base::ObserverList<DeskObserver> observers_;

  // Desk window only: the windows extensions opened, by id (map order is
  // creation order, since SessionIDs increase); the last focused window, and
  // the last focused normal one; and the window NewTabsJoin named, or -1.
  std::map<int, std::unique_ptr<DomicileWindowController>> opened_;
  int last_focused_ = -1;
  int last_focused_normal_ = -1;
  int new_tabs_join_ = -1;
  // A profile's own desk only: the window windows.onFocusChanged last named, on
  // it or on its private profile's desk, or -1.
  int told_focused_ = -1;
  // Desk window only: whether MoveTab is moving a tab.
  bool moving_tab_ = false;
  // When one of this desk's windows last took focus, in a count shared by
  // every desk; 0 before any has. Orders a profile's desk and its private
  // profile's for LastFocusedDesk.
  uint64_t focused_at_ = 0;
  // A private profile's desk only: its profile, until it is destroyed.
  base::ScopedObservation<Profile, ProfileObserver> private_profile_{this};
  // A profile's own desk only.
  base::ScopedObservation<extensions::ExtensionRegistry,
                          extensions::ExtensionRegistryObserver>
      extensions_{this};
};

}  // namespace domicile

#endif  // CHROME_BROWSER_DOMICILE_DOMICILE_WINDOW_CONTROLLER_H_
