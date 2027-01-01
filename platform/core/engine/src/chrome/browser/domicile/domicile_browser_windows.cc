// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_browser_windows.h"

#include <algorithm>
#include <deque>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/barrier_callback.h"
#include "base/barrier_closure.h"
#include "base/callback_list.h"
#include "base/check.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/functional/callback_helpers.h"
#include "base/functional/function_ref.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/location.h"
#include "base/logging.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/raw_ref.h"
#include "base/memory/self_deleting.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/observer_list.h"
#include "base/observer_list_types.h"
#include "base/process/kill.h"
#include "base/process/process.h"
#include "base/scoped_multi_source_observation.h"
#include "base/scoped_observation.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/supports_user_data.h"
#include "base/task/bind_post_task.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "base/types/expected.h"
#include "chrome/browser/domicile/domicile_browser_profiles.h"
#include "chrome/browser/domicile/domicile_desk.h"
#include "chrome/browser/domicile/domicile_electron_page.h"
#include "chrome/browser/domicile/domicile_electron_page_events.h"
#include "chrome/browser/domicile/domicile_page_discarding.h"
#include "chrome/browser/domicile/domicile_tab_helpers.h"
#include "chrome/browser/history/history_tab_helper.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_observer.h"
#include "chrome/browser/ui/browser_window/public/browser_collection.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "components/domicile/browser/app_scope.h"
#include "components/domicile/browser/browser_window_capture_target.h"
#include "components/domicile/browser/browser_window_listing.h"
#include "components/domicile/browser/context_menu.h"
#include "components/domicile/browser/desk_opener.h"
#include "components/domicile/browser/load_source.h"
#include "components/domicile/browser/message_boxes.h"
#include "components/domicile/browser/notification_window.h"
#include "components/domicile/browser/paced_report.h"
#include "components/domicile/browser/page_targets.h"
#include "components/domicile/browser/private_areas.h"
#include "components/domicile/browser/take_matching.h"
#include "components/domicile/browser/web_view_guest.h"
#include "components/domicile/browser/web_view_partition.h"
#include "components/domicile/common/domicile_scheme.h"
#include "components/embedder_support/user_agent_utils.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/document_service.h"
#include "content/public/browser/domicile_agent_input.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/notification_event_dispatcher.h"
#include "content/public/browser/page_navigator.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_process_host.h"
#include "content/public/browser/render_widget_host.h"
#include "content/public/browser/render_widget_host_iterator.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/storage_partition_config.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/common/isolated_world_ids.h"
#include "content/public/common/url_constants.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "third_party/blink/public/common/user_agent/user_agent_metadata.h"
#include "ui/base/mojom/window_open_disposition.mojom-shared.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/gfx/geometry/size.h"
#include "ui/gfx/geometry/vector2d.h"
#include "ui/gfx/geometry/vector2d_f.h"
#include "url/gurl.h"

namespace domicile {
namespace {

// The renderer process `contents`' main frame is in; 0 for none, as before its
// first page and once it crashes.
int RendererPidOf(content::WebContents& contents) {
  const base::Process& process =
      contents.GetPrimaryMainFrame()->GetProcess()->GetProcess();
  return process.IsValid() ? process.Pid() : 0;
}

// A page's new window held while its Electron app decides on it.
class HeldPage : public ElectronHeldPage {
 public:
  explicit HeldPage(std::unique_ptr<content::WebContents> contents)
      : contents_(std::move(contents)) {}
  std::unique_ptr<content::WebContents> Take() { return std::move(contents_); }

 private:
  std::unique_ptr<content::WebContents> contents_;
};

// Electron's name for how a page asked for a window.
std::string ElectronDisposition(ui::mojom::WindowOpenDisposition disposition) {
  switch (disposition) {
    case ui::mojom::WindowOpenDisposition::kCurrentTab:
      return "default";
    case ui::mojom::WindowOpenDisposition::kNewForegroundTab:
      return "foreground-tab";
    case ui::mojom::WindowOpenDisposition::kNewBackgroundTab:
      return "background-tab";
    case ui::mojom::WindowOpenDisposition::kNewPopup:
    case ui::mojom::WindowOpenDisposition::kNewWindow:
      return "new-window";
    default:
      return "other";
  }
}

// window.open's features, from what Blink kept of them: its size and place.
std::string ElectronFeatures(const WebViewGuest::WindowRequest& request) {
  std::vector<std::string> features;
  if (request.width.has_value()) {
    features.push_back("width=" + base::NumberToString(*request.width));
  }
  if (request.height.has_value()) {
    features.push_back("height=" + base::NumberToString(*request.height));
  }
  if (request.x.has_value()) {
    features.push_back("left=" + base::NumberToString(*request.x));
  }
  if (request.y.has_value()) {
    features.push_back("top=" + base::NumberToString(*request.y));
  }
  return base::JoinString(features, ",");
}

// An Electron page's new windows go to its app, which decides on each as
// setWindowOpenHandler does.
WebViewGuest::WindowOpening AskTheApp(
    base::RepeatingCallback<void(ElectronWindowOpenDetails,
                                 std::unique_ptr<ElectronHeldPage>)> opening) {
  return base::BindRepeating(
      [](const base::RepeatingCallback<void(ElectronWindowOpenDetails,
                                            std::unique_ptr<ElectronHeldPage>)>&
             opening,
         WebViewGuest::WindowRequest request,
         std::unique_ptr<content::WebContents> held) {
        ElectronWindowOpenDetails details{
            .url = request.url,
            .frame_name = request.frame_name,
            .features = ElectronFeatures(request),
            .disposition = ElectronDisposition(request.disposition),
            .referrer = request.referrer,
        };
        opening.Run(
            std::move(details),
            held ? std::make_unique<HeldPage>(std::move(held)) : nullptr);
      },
      std::move(opening));
}

// Hands each context menu an Electron window's page asks for to its app, as
// Electron's webContents `context-menu`.
WebViewGuest::ContextMenuTaking TellTheApp(
    base::RepeatingCallback<void(ElectronContextMenu)> context_menu) {
  return base::BindRepeating(
      [](const base::RepeatingCallback<void(ElectronContextMenu)>&
             context_menu,
         const content::ContextMenuParams& params, const gfx::Point& in_page) {
        context_menu.Run(AsElectronContextMenu(params, in_page));
      },
      std::move(context_menu));
}

// `history`'s entries as a guest restores them.
std::vector<WebViewGuest::HistoryEntry> HistoryEntries(
    const ElectronHistory& history) {
  std::vector<WebViewGuest::HistoryEntry> entries;
  for (const ElectronHistory::Entry& entry : history.entries) {
    entries.push_back(
        {.url = entry.url, .title = base::UTF8ToUTF16(entry.title)});
  }
  return entries;
}

// Has `contents` load as `user_agent`: its next browser navigation, as
// WebViewGuest::Navigate asks for the override, and the navigations its
// page makes after its current document, which take its entry's.
void UseUserAgent(content::WebContents& contents,
                  const std::string& user_agent) {
  blink::UserAgentOverride override =
      blink::UserAgentOverride::UserAgentOnly(user_agent);
  // Without metadata a page's navigator.userAgentData and Sec-CH-UA go
  // blank; Electron keeps the engine's. No user agent is no override, which
  // takes none.
  if (!user_agent.empty()) {
    override.ua_metadata_override = embedder_support::GetUserAgentMetadata();
  }
  contents.SetUserAgentOverride(override, /*override_in_new_tabs=*/true);
  if (content::NavigationEntry* entry =
          contents.GetController().GetLastCommittedEntry()) {
    entry->SetIsOverridingUserAgent(true);
  }
}

// Makes `guest` an Electron app's page, as `page` says.
void GiveToTheApp(WebViewGuest& guest, ElectronWindowPage page) {
  // An app, not a page: Energy Saver leaves it at full rate.
  guest.KeepFullFrameRate();
  // Its new windows are the app's to decide on.
  guest.DecideWindowsWith(AskTheApp(page.calls.window_opening));
  // Its context menus are the app's to draw.
  guest.TakeContextMenusWith(TellTheApp(page.calls.context_menu));
  // It captures its app's windows by their getMediaSourceId.
  guest.FindWindowSourcesWith(page.calls.window_source);
  if (page.session && !page.session->user_agent().empty()) {
    UseUserAgent(guest.contents(), page.session->user_agent());
  }
  // Its own (webContents.setUserAgent), which is over its session's.
  if (!page.user_agent.empty()) {
    UseUserAgent(guest.contents(), page.user_agent);
  }
  ElectronPageEvents::Attach(guest, page.calls.reported);
  ElectronPage::Attach(guest.contents(), page.preload, page.context_isolation,
                       page.arguments, page.node, std::move(page.calls),
                       std::move(page.session), page.web_security);
  ElectronPage& electron_page =
      *ElectronPage::FromWebContents(&guest.contents());
  // Its navigations and beforeunloads are the app's to decide on.
  electron_page.DecideFor(guest);
  electron_page.HearSizesFrom(guest);
}

constexpr char kWindowsUserDataKey[] = "domicile_browser_windows";

// Each browser window's page that finished loading, by the window's id. See
// WatchBrowserWindowLoads.
base::RepeatingCallbackList<void(const std::string&)>& BrowserWindowLoads() {
  static base::NoDestructor<
      base::RepeatingCallbackList<void(const std::string&)>>
      loads;
  return *loads;
}

// Each browser window whose main frame's DOM is ready, by the window's id. See
// WatchBrowserWindowDomReadies.
base::RepeatingCallbackList<void(const std::string&)>&
BrowserWindowDomReadies() {
  static base::NoDestructor<
      base::RepeatingCallbackList<void(const std::string&)>>
      readies;
  return *readies;
}

// Returns the shell's WebContents in `context`, or null when it has none.
//
// Matches by scheme, as the command socket does: the shell is the page served
// over domicile://, and a guest has no window of its own. Creation order keeps
// the result independent of which window the user touched last.
content::WebContents* ShellContentsIn(content::BrowserContext* context) {
  content::WebContents* shell = nullptr;
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&shell, context](BrowserWindowInterface* browser) {
        tabs::TabInterface* tab = browser->GetActiveTabInterface();
        if (tab != nullptr &&
            (context == nullptr ||
             tab->GetContents()->GetBrowserContext() == context) &&
            tab->GetContents()->GetLastCommittedURL().SchemeIs(
                kDomicileScheme)) {
          shell = tab->GetContents();
          return false;
        }
        return true;
      },
      BrowserCollection::Order::kCreation);
  return shell;
}

// One profile's browser windows, held as profile user data like the desk's
// window.
//
// Emptied on OnProfileWillBeDestroyed, not with the user data. Each window is
// a tab of the desk window and must not outlive it, and SupportsUserData's
// destruction order does not guarantee that.
class DeskWindows final : public base::SupportsUserData::Data,
                          public ProfileObserver {
 public:
  // A shell document listening.
  class Observer : public base::CheckedObserver {
   public:
    virtual void OnWindowsChanged() = 0;
    // See mojom::BrowserWindowsClient.MemoryShort.
    virtual void OnMemoryShort(const std::vector<std::string>& ids,
                               base::OnceCallback<void(bool)> handled) = 0;
  };

  // A window closed, as RestoreClosed opens it again: its page's profile,
  // partition and app, and its back and forward list as addresses and titles,
  // at the entry it was at.
  struct ClosedWindow {
    std::string id;
    std::string profile;
    std::optional<WebViewPartition> partition;
    bool app = false;
    std::string app_id;
    // See Window::app_start.
    GURL app_start;
    std::vector<WebViewGuest::HistoryEntry> history;
    int index = 0;
  };

  // Returns `profile`'s windows, creating them on first use.
  static DeskWindows& For(Profile* profile) {
    if (DeskWindows* windows = Existing(profile)) {
      return *windows;
    }
    auto made = std::make_unique<DeskWindows>(profile);
    DeskWindows& windows = *made;
    profile->SetUserData(kWindowsUserDataKey, std::move(made));
    return windows;
  }

  // `profile`'s windows, or null when it never had any. Safe while `profile`
  // is being destroyed, when For would watch it for an end already told.
  static DeskWindows* Existing(Profile* profile) {
    return static_cast<DeskWindows*>(profile->GetUserData(kWindowsUserDataKey));
  }

  explicit DeskWindows(Profile* profile) : profile_(profile) {
    profile_observation_.Observe(profile);
    // Unretained: it is a member.
    discarding_.emplace(
        base::BindRepeating(&DeskWindows::Discardable, base::Unretained(this)),
        base::BindRepeating(&DeskWindows::AskMemoryShort,
                            base::Unretained(this)),
        base::BindRepeating(&DeskWindows::Discard, base::Unretained(this)));
  }
  DeskWindows(const DeskWindows&) = delete;
  DeskWindows& operator=(const DeskWindows&) = delete;
  ~DeskWindows() override { ListBrowserWindows(this, {}); }

  // Opens a window at `url` as a tab of the desk's own window, in browser
  // profile `profile` (BrowserWindowHost::ContextFor), in `partition` when
  // there is one, for agent seat `agent` when it isn't empty. `source` is
  // WebViewGuest::NavigateFor's. Returns it, or null when the profile has no
  // shell to own it.
  WebViewGuest* Open(const GURL& url,
                     bool private_browsing,
                     const std::string& profile,
                     const std::optional<WebViewPartition>& partition,
                     const std::string& agent = std::string(),
                     const LoadSource& source = LoadSource()) {
    return Make([&](WebViewGuest& guest) { guest.NavigateFor(url, source); },
                /*popup_window=*/std::nullopt, 0, 0, private_browsing, profile,
                /*app=*/false, partition, /*app_host=*/std::string(),
                /*app_id=*/std::string(), /*view=*/false,
                /*app_title=*/std::string(), /*hidden=*/false, agent);
  }

  // Opens a window with a copy of `source`'s history and takes `step` there,
  // as Open. Returns false and opens nothing when the profile has no shell to
  // own it.
  bool OpenHistoryStep(WebViewGuest& source,
                       HistoryStep step,
                       bool private_browsing,
                       const std::string& profile,
                       const std::optional<WebViewPartition>& partition) {
    return Make(
        [&](WebViewGuest& guest) { guest.TakeHistoryStep(source, step); },
        /*popup_window=*/std::nullopt, 0, 0, private_browsing, profile,
        /*app=*/false, partition) != nullptr;
  }

  // Opens an app window at `url`: a window of the desk's own window that the
  // shell draws without an address bar. Its page's new windows are browser
  // windows, as a link out of a Chrome app opens in the browser.
  //
  // With an `app_id` and a `reuse` other than kNew, reuses the oldest open app
  // window with that id instead; see mojom::BrowserWindows.OpenApp. A new
  // one is in browser profile `profile`.
  //
  // Returns the id of the window it opened or reused, or nothing when the
  // profile has no shell to own it.
  std::optional<std::string> OpenApp(const GURL& url,
                                     const std::string& app_id,
                                     mojom::AppReuse reuse,
                                     const std::string& profile) {
    return OpenApp(url, app_id, reuse, profile, /*first=*/url, LoadSource());
  }

  // As above, for the app that starts at `start`, with a new window's page at
  // `first`, which `source` picked.
  std::optional<std::string> OpenApp(const GURL& start,
                                     const std::string& app_id,
                                     mojom::AppReuse reuse,
                                     const std::string& profile,
                                     const GURL& first,
                                     const LoadSource& source) {
    if (!app_id.empty() && reuse != mojom::AppReuse::kNew) {
      auto open = std::ranges::find(windows_, app_id, &Window::app_id);
      if (open != windows_.end()) {
        LOG(INFO) << "domicile: reused app window " << open->id << " for "
                  << app_id << ".";
        if (reuse == mojom::AppReuse::kNavigate) {
          open->app_start = start;
          open->guest->NavigateFor(first, source);
        }
        open->guest->RequestFocus();
        return open->id;
      }
    }
    WebViewGuest* made =
        Make([&](WebViewGuest& guest) { guest.NavigateFor(first, source); },
             /*popup_window=*/std::nullopt, 0, 0,
             /*private_browsing=*/false, profile,
             /*app=*/true, /*partition=*/std::nullopt,
             /*app_host=*/std::string(), app_id);
    if (made == nullptr) {
      return std::nullopt;
    }
    windows_.back().app_start = start;
    return made->window_id();
  }

  // Opens a window at `url` for a worker of browser profile `profile`, whose
  // context is `context` and whose origin is `source`'s. See
  // OpenWindowForWorker.
  WebViewGuest* OpenForWorker(content::BrowserContext& context,
                              const GURL& url,
                              const std::string& profile,
                              const std::optional<WebViewPartition>& partition,
                              const LoadSource& source) {
    if (partition.has_value()) {
      // An app module's or Electron app's worker is in its app's partition,
      // where no browser window is.
      if (std::ranges::none_of(windows_, [&](const Window& window) {
            return window.profiled && window.guest->partition() == partition &&
                   window.guest->contents().GetBrowserContext() == &context;
          })) {
        LOG(WARNING) << "domicile: refused a service worker's new window: no "
                        "browser window is in its partition, "
                     << WebViewPartitionAttribute(*partition) << ".";
        return nullptr;
      }
      return Open(url, context.IsOffTheRecord(), profile, partition,
                  /*agent=*/std::string(), source);
    }
    // No app window is private, and a private worker's address must not open
    // outside private browsing.
    const std::optional<WebApp> app =
        context.IsOffTheRecord() ? std::nullopt : AppAt(context, url, profile);
    if (!app.has_value()) {
      return Open(url, context.IsOffTheRecord(), profile, partition,
                  /*agent=*/std::string(), source);
    }
    const std::optional<std::string> id = OpenApp(
        app->start, app->id, mojom::AppReuse::kNew, profile, url, source);
    return id.has_value() ? Find(*id) : nullptr;
  }

  // Opens an app window for an Electron app's `page`: see ElectronDesk::Open.
  // Returns its id, or nothing when the profile has no shell to own it.
  std::optional<std::string> OpenElectron(
      const GURL& url,
      const std::optional<ElectronHistory>& history,
      const WebViewPartition& partition,
      bool view,
      ElectronWindowPage page) {
    // Kept, as making the window takes `page`'s calls and session.
    const std::string app_id = page.app_id;
    const std::string title = page.title;
    const bool hidden = page.hidden;
    WebViewGuest* made = Make(
        [&](WebViewGuest& guest) {
          // Before the first navigation, which runs the preload and loads
          // through the session too.
          GiveToTheApp(guest, std::move(page));
          if (history.has_value()) {
            guest.RestoreHistory(HistoryEntries(*history), history->index);
          } else {
            guest.Navigate(url);
          }
        },
        /*popup_window=*/std::nullopt, 0, 0,
        /*private_browsing=*/false, /*profile=*/std::string(), /*app=*/true,
        partition, /*app_host=*/std::string(), app_id, view, title, hidden);
    if (made == nullptr) {
      return std::nullopt;
    }
    return made->window_id();
  }

  // Makes `contents`, a page's new window its Electron app allowed, the app's
  // window for `page`; see ElectronDesk::Adopt. Returns its id.
  std::string AdoptElectron(std::unique_ptr<content::WebContents> contents,
                            ElectronWindowPage page) {
    std::unique_ptr<WebViewGuest> guest =
        WebViewGuest::AdoptOpenedWindow(std::move(contents));
    const std::string app_id = page.app_id;
    const std::string title = page.title;
    const bool hidden = page.hidden;
    // Content started its first navigation before the app answered, so the
    // preload runs from the page's next document, and the session's user agent
    // from its next request.
    GiveToTheApp(*guest, std::move(page));
    const std::string id = guest->window_id();
    std::unique_ptr<Watch> watch = WatchOver(*guest, id);
    windows_.push_back(Window{.id = id,
                              .guest = std::move(guest),
                              .watch = std::move(watch),
                              .app = true,
                              .profiled = false,
                              .app_id = app_id,
                              .hidden = hidden,
                              .app_title = title});
    // guard-electron-window-open.sh greps for this.
    LOG(INFO) << "domicile: Electron app " << app_id
              << " allowed its page's window " << id << ".";
    Changed();
    return id;
  }

  // Electron window `id`'s own title, shown over its page's. The app made
  // sure `id` is one of its windows, not a view; one that closed meanwhile
  // is skipped.
  void SetTitle(const std::string& id, const std::string& title) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    if (window == windows_.end()) {
      LOG(WARNING) << "domicile: asked to title browser window " << id
                   << ", which is not open.";
      return;
    }
    CHECK(!window->view) << "browser window " << id << " is a view";
    window->app_title = title;
    // Paced, as a page's title is.
    PageChanged();
  }

  // Whether Electron window `id` is hidden, as SetTitle.
  void SetHidden(const std::string& id, bool hidden) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    if (window == windows_.end()) {
      LOG(WARNING) << "domicile: asked to hide or show browser window " << id
                   << ", which is not open.";
      return;
    }
    CHECK(!window->view) << "browser window " << id << " is a view";
    if (window->hidden != hidden) {
      window->hidden = hidden;
      Changed();
    }
  }

  // The state the Electron app asks for window `id`. The app made sure `id`
  // is one of its windows; one that closed meanwhile is skipped.
  void SetWindowState(const std::string& id, ElectronWindowState state) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    if (window == windows_.end()) {
      LOG(WARNING) << "domicile: asked to set the state of browser window "
                   << id << ", which is not open.";
      return;
    }
    CHECK(!window->view) << "browser window " << id
                         << " was given a window state and is a view";
    if (window->wanted_state != state) {
      window->wanted_state = state;
      Changed();
    }
  }

  // Whether Electron window `id` asks for the user's attention, as SetTitle.
  void SetUrgent(const std::string& id, bool urgent) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    if (window == windows_.end()) {
      LOG(WARNING) << "domicile: asked for attention for browser window "
                   << id << ", which is not open.";
      return;
    }
    CHECK(!window->view) << "browser window " << id << " is a view";
    if (window->urgent != urgent) {
      window->urgent = urgent;
      Changed();
    }
  }

  // Whether the pointer goes through Electron window `id`, as SetTitle.
  void SetIgnoresPointer(const std::string& id, bool ignores) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    if (window == windows_.end()) {
      LOG(WARNING) << "domicile: asked to let the pointer through browser "
                      "window "
                   << id << ", which is not open.";
      return;
    }
    CHECK(!window->view) << "browser window " << id << " is a view";
    if (window->ignores_pointer != ignores) {
      window->ignores_pointer = ignores;
      Changed();
    }
  }

  // Where Electron window `id` draws and takes input, as SetTitle.
  void SetShape(const std::string& id,
                const std::vector<ElectronShapeRect>& rects) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    if (window == windows_.end()) {
      LOG(WARNING) << "domicile: asked to shape browser window " << id
                   << ", which is not open.";
      return;
    }
    CHECK(!window->view) << "browser window " << id << " is a view";
    // Electron's empty shape is the whole window again, which lists none.
    std::string shape;
    if (!rects.empty()) {
      base::ListValue listed;
      for (const ElectronShapeRect& rect : rects) {
        listed.Append(base::DictValue()
                          .Set("x", rect.x)
                          .Set("y", rect.y)
                          .Set("width", rect.width)
                          .Set("height", rect.height));
      }
      CHECK(base::JSONWriter::Write(listed, &shape));
    }
    if (window->shape != shape) {
      window->shape = std::move(shape);
      Changed();
    }
  }

  // The shell made window `id` `state`. Only an Electron app hears it; a
  // window that closed meanwhile is a report that raced it.
  void ReportWindowState(const std::string& id, ElectronWindowState state) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    // A view has no state of its own: its window's is the view's.
    if (window == windows_.end() || window->view) {
      return;
    }
    if (ElectronPage* page =
            ElectronPage::FromWebContents(&window->guest->contents())) {
      page->WindowStateChanged(state);
    }
  }

  // Window `id` holds `views`, bottom first, and no others. The app made
  // sure `id` is a window and each of `views` a view, both its own; a window
  // or view that closed meanwhile is skipped.
  void SetViews(const std::string& id, std::vector<ElectronDeskView> views) {
    if (std::ranges::find(windows_, id, &Window::id) == windows_.end()) {
      LOG(WARNING) << "domicile: asked to set the views of browser window "
                   << id << ", which is not open.";
      return;
    }
    for (Window& window : windows_) {
      if (window.parent == id) {
        window.parent.clear();
      }
    }
    int stack = 0;
    for (const ElectronDeskView& placed : views) {
      auto view = std::ranges::find(windows_, placed.id, &Window::id);
      if (view == windows_.end()) {
        continue;
      }
      CHECK(view->view) << "browser window " << placed.id
                        << " was placed as a view and is a window";
      view->parent = id;
      view->x = placed.x;
      view->y = placed.y;
      view->width = placed.width;
      view->height = placed.height;
      view->hidden = placed.hidden;
      view->stack = stack++;
    }
    Changed();
  }

  // Window `id`'s menu bar. The app made sure `id` is one of its windows; one
  // that closed meanwhile is skipped.
  void SetMenuBar(const std::string& id, ElectronDeskMenuBar bar) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    if (window == windows_.end()) {
      LOG(WARNING) << "domicile: asked to set the menu bar of browser window "
                   << id << ", which is not open.";
      return;
    }
    CHECK(!window->view) << "browser window " << id
                         << " was given a menu bar and is a view";
    if (window->menu_bar == bar) {
      return;
    }
    window->menu_bar = std::move(bar);
    Changed();
  }

  // The user clicked entry `command` of window `id`'s menu bar. A window that
  // closed meanwhile, or that has no menu, is a click that raced it.
  void ClickMenu(const std::string& id, int command) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    if (window == windows_.end() || window->menu_bar.menu.empty()) {
      LOG(WARNING) << "domicile: a click on the menu of browser window " << id
                   << ", which has none.";
      return;
    }
    ElectronPage* page = ElectronPage::FromWebContents(&window->guest->contents());
    CHECK(page) << "browser window " << id
                << " has a menu bar and no Electron app";
    page->MenuClicked(command);
  }

  // Asks `box` over window `id`, after any it is already asking. The app made
  // sure `id` is one of its windows; one that closed meanwhile answers with
  // the box's cancel button at once.
  void ShowMessageBox(const std::string& id,
                      ElectronDeskMessageBox box,
                      base::OnceCallback<void(int, bool)> answered) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    if (window == windows_.end()) {
      LOG(WARNING) << "domicile: asked to show a message box over browser "
                      "window "
                   << id << ", which is not open; it answers Cancel.";
      std::move(answered).Run(box.cancel_id, false);
      return;
    }
    CHECK(!window->view) << "browser window " << id
                         << " was asked to show a message box and is a view";
    // The shell lists only the first; later ones wait their turn.
    if (window->message_boxes.Ask(std::move(box), std::move(answered))) {
      Changed();
    }
  }

  // Shows `menu` over window `id`, in place of any it shows, which closes
  // with nothing chosen. The app made sure `id` is one of its windows; one
  // that closed meanwhile closes the menu at once.
  void ShowPopupMenu(const std::string& id,
                     ElectronDeskPopupMenu menu,
                     base::OnceCallback<void(int)> closed) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    if (window == windows_.end()) {
      LOG(WARNING) << "domicile: asked to pop up a menu over browser window "
                   << id << ", which is not open; it closes at once.";
      std::move(closed).Run(0);
      return;
    }
    CHECK(!window->view) << "browser window " << id
                         << " was asked to pop up a menu and is a view";
    std::optional<ShownPopup> replaced = std::move(window->popup_menu);
    window->popup_menu = ShownPopup{.listed = PopupMenuListing(*window, menu),
                                    .closed = std::move(closed)};
    Changed();
    if (replaced.has_value()) {
      std::move(replaced->closed).Run(0);
    }
  }

  // Puts away the popup menu window `id` shows, as if nothing was chosen.
  void ClosePopupMenu(const std::string& id) {
    // An unknown window, or one showing none, is a close that raced it.
    AnswerPopupMenu(id, 0);
  }

  // The user chose entry `command` of the popup menu window `id` shows, or
  // put it away for 0. A window that closed meanwhile, or shows none, is an
  // answer that raced it.
  void AnswerPopupMenu(const std::string& id, int command) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    if (window == windows_.end() || !window->popup_menu.has_value()) {
      LOG(WARNING) << "domicile: an answer to a popup menu over browser "
                      "window "
                   << id << ", which shows none.";
      return;
    }
    base::OnceCallback<void(int)> closed =
        std::move(window->popup_menu->closed);
    window->popup_menu.reset();
    Changed();
    std::move(closed).Run(command);
  }

  // The user answered message box `box` of window `id`, or whichever it shows
  // for 0, with button `response`. A window that closed meanwhile, or a box
  // that doesn't take the answer, is an answer that raced another.
  void AnswerMessageBox(const std::string& id,
                        int box,
                        int response,
                        bool checkbox_checked) {
    auto window = std::ranges::find(windows_, id, &Window::id);
    if (window == windows_.end()) {
      LOG(WARNING) << "domicile: an answer to a message box over browser "
                      "window "
                   << id << ", which is not open.";
      return;
    }
    base::expected<MessageBoxes::Answered, std::string> answered =
        window->message_boxes.Answer(box, response);
    if (!answered.has_value()) {
      LOG(WARNING) << "domicile: dropped an answer to a message box over "
                      "browser window "
                   << id << ": " << answered.error() << ".";
      return;
    }
    Changed();
    std::move(*answered).Run(response, checkbox_checked);
  }

  // Opens an app window at an app module's `url`, pinned to `app_host`. See
  // WebViewGuest::PinToApp.
  bool OpenAppModule(const GURL& url, const std::string& app_host) {
    return Make([&](WebViewGuest& guest) { guest.Navigate(url); },
                /*popup_window=*/std::nullopt, 0, 0,
                /*private_browsing=*/false, /*profile=*/std::string(),
                /*app=*/true, /*partition=*/std::nullopt,
                app_host) != nullptr;
  }

  // Makes the page of a window a page opened, for content to hold until
  // Adopt. A page in a guest implies a shell to own it.
  std::unique_ptr<content::WebContents> MakeOpened(
      const content::WebContents::CreateParams& params,
      bool electron) {
    content::WebContents* shell = ShellContentsIn(profile_);
    CHECK(shell);
    // Taken now, so an unshown window content drops leaves a gap. Ids are
    // still never reused.
    std::unique_ptr<content::WebContents> page = WebViewGuest::MakeOpenedWindow(
        *shell, base::NumberToString(next_id_++), params,
        base::BindRepeating(electron ? &AttachElectronTabHelpers
                                     : &AttachTabHelpers));
    // As in WebViewGuest::ReportToApp, which comes once its app allows it.
    if (electron) {
      WebViewGuest::FromWebContents(page.get())->StopWaitingToBeShown();
    }
    return page;
  }

  // Lists a window MakeOpened made, at the `size` its page asked for.
  // Content navigates it, so this does not.
  void Adopt(std::unique_ptr<content::WebContents> contents,
             const GURL& target_url,
             const gfx::Size& size,
             const std::string& opener) {
    ListMade(std::move(contents), target_url, size);
    windows_.back().opener = opener;
    Changed();
  }

  // DeskOpener's MakeSignIn, null with no shell, and ShowSignIn once its page
  // has something to show.
  std::unique_ptr<content::WebContents> MakeSignIn(
      content::BrowserContext& context) {
    content::WebContents* shell = ShellContentsIn(profile_);
    if (shell == nullptr) {
      LOG(WARNING) << "domicile: no shell to show an extension's sign-in.";
      return nullptr;
    }
    std::unique_ptr<content::WebContents> page = WebViewGuest::MakeOpenedWindow(
        *shell, base::NumberToString(next_id_++),
        content::WebContents::CreateParams(&context),
        base::BindRepeating(&AttachHeldPageHelpers));
    // It shows only once it has loaded, which a question could hold up.
    WebViewGuest::FromWebContents(page.get())->StopWaitingToBeShown();
    return page;
  }
  void ShowSignIn(std::unique_ptr<content::WebContents> page,
                  const GURL& url,
                  const gfx::Size& size) {
    AttachShownPageHelpers(*page);
    ListMade(std::move(page), url, size);
    windows_.back().sign_in = true;
    // The sign-in guard greps for this.
    LOG(INFO) << "domicile: browser window " << windows_.back().id
              << " shows a sign-in an extension asked for.";
    Changed();
  }

  // Opens a window at `url` as popup window `window_id`'s one tab, in browser
  // profile `profile`, private or not as it is.
  bool OpenPopupWindow(int window_id,
                       const GURL& url,
                       int width,
                       int height,
                       bool private_browsing,
                       const std::string& profile) {
    return Make([&](WebViewGuest& guest) { guest.Navigate(url); }, window_id,
                width, height, private_browsing, profile,
                /*app=*/false, /*partition=*/std::nullopt) != nullptr;
  }

  // Closes window `id`. An unknown id is a close that raced another.
  void Close(const std::string& id) {
    auto found = std::ranges::find(windows_, id, &Window::id);
    if (found == windows_.end()) {
      LOG(WARNING) << "domicile: asked to close browser window " << id
                   << ", which is not open.";
      return;
    }
    // Remove from the list now and destroy later. Close runs inside the
    // window's own WebContents (window.close(), tabs.remove), and destroying a
    // WebContents under its own call stack is a use-after-free.
    //
    // Later is kLinger: the shell animates a closed window out, and its
    // <webview> shows the page only while the page exists. Muted meanwhile,
    // since the window is closed as far as anyone hears.
    found->guest->contents().SetAudioMuted(true);
    KeepClosed(*found);
    // Its message boxes answer with their cancel buttons, as the app waits on
    // each.
    MessageBoxes boxes = std::move(found->message_boxes);
    std::optional<ShownPopup> popup = std::move(found->popup_menu);
    ReapIn(kLinger, std::move(found->guest));
    windows_.erase(found);
    // Its views stay open, unlisted, as an Electron app's WebContentsViews
    // outlive the window that held them until the app closes them.
    for (Window& window : windows_) {
      if (window.parent == id) {
        window.parent.clear();
      }
    }
    LOG(INFO) << "domicile: closed browser window " << id << ".";
    Changed();
    boxes.Cancel();
    if (popup.has_value()) {
      std::move(popup->closed).Run(0);
    }
  }

  // Takes closed window `id` off the closed windows, for RestoreClosed, or
  // nothing for one not among them.
  std::optional<ClosedWindow> TakeClosed(const std::string& id) {
    auto found = std::ranges::find(closed_, id, &ClosedWindow::id);
    if (found == closed_.end()) {
      LOG(INFO) << "domicile: asked to restore browser window " << id
                << ", which it kept nothing of.";
      return std::nullopt;
    }
    ClosedWindow taken = std::move(*found);
    closed_.erase(found);
    return taken;
  }

  // Opens `closed` again, as a new window; see
  // mojom::BrowserWindows.RestoreClosed. Returns its id, or nothing when the
  // profile has no shell to own it.
  std::optional<std::string> Restore(const ClosedWindow& closed) {
    WebViewGuest* made =
        Make([&](WebViewGuest& guest) {
               guest.RestoreHistory(closed.history, closed.index);
             },
             /*popup_window=*/std::nullopt, 0, 0,
             /*private_browsing=*/false, closed.profile, closed.app,
             closed.partition, /*app_host=*/std::string(), closed.app_id);
    if (made == nullptr) {
      return std::nullopt;
    }
    windows_.back().app_start = closed.app_start;
    // The restore guard greps for this.
    LOG(INFO) << "domicile: restored closed browser window " << closed.id
              << " as " << made->window_id() << ".";
    return made->window_id();
  }

  // Moves window `id`'s page to browser profile `profile`, as `move` says; see
  // mojom::BrowserWindows.Reopen. The new page takes the window's place in
  // the list, and the old one lingers as a closed window's does, muted.
  void Reopen(const std::string& id,
              const std::string& profile,
              const PageMove& move) {
    Reopen(id, profile, move, /*loaded=*/false);
  }

  // Reopen, once its profile has loaded (BrowserProfileRegistry::WhenLoaded).
  void ReopenLoaded(const std::string& id,
                    const std::string& profile,
                    const PageMove& move) {
    Reopen(id, profile, move, /*loaded=*/true);
  }

  void Reopen(const std::string& id,
              const std::string& profile,
              const PageMove& move,
              bool loaded) {
    auto found = std::ranges::find(windows_, id, &Window::id);
    if (found == windows_.end()) {
      LOG(WARNING) << "domicile: asked to move browser window " << id
                   << ", which is not open, to browser profile " << profile
                   << ".";
      return;
    }
    if (found->app) {
      LOG(WARNING) << "domicile: asked to move app window " << id
                   << " to browser profile " << profile
                   << "; an app window's page is its app's, and stays.";
      return;
    }
    if (found->sign_in) {
      // The extension waits for this page.
      LOG(WARNING) << "domicile: asked to move sign-in " << id
                   << " to browser profile " << profile << "; it stays.";
      return;
    }
    BrowserProfileRegistry& registry = BrowserProfileRegistry::Get();
    if (registry.profiles().Find(profile) == nullptr) {
      LOG(WARNING) << "domicile: asked to move browser window " << id
                   << " to browser profile " << profile
                   << ", which the desk does not have; it stays.";
      return;
    }
    if (!loaded) {
      // A profile still loading would block the UI thread on the disk, so
      // the move waits for it, and finds the window again then.
      registry.WhenLoaded(
          *profile_, profile,
          base::BindOnce(&DeskWindows::ReopenLoaded,
                         weak_factory_.GetWeakPtr(), id, profile, move));
      return;
    }
    WebViewGuest& old = *found->guest;
    if (registry.IdOf(*old.contents().GetBrowserContext()) == profile) {
      LOG(INFO) << "domicile: browser window " << id
                << " is already in browser profile " << profile << ".";
      return;
    }
    content::WebContents* shell = ShellContentsIn(profile_);
    if (shell == nullptr) {
      LOG(WARNING) << "domicile: no shell to move browser window " << id
                   << " in.";
      return;
    }
    std::unique_ptr<WebViewGuest> guest = WebViewGuest::MakeWindow(
        *shell, id, old.popup_window(), /*private_browsing=*/false, profile,
        old.partition(), base::BindRepeating(&AttachTabHelpers));
    WatchProfileOf(*guest);
    std::unique_ptr<Watch> watch = WatchOver(*guest, id);
    guest->MoveHistoryFrom(old, move);
    std::unique_ptr<WebViewGuest> replaced =
        std::exchange(found->guest, std::move(guest));
    found->watch = std::move(watch);
    found->opened_at = GURL();
    // Its <webview> asks for the window again, and gets the new page.
    replaced->Replaced(/*unloaded=*/false);
    replaced->contents().SetAudioMuted(true);
    ReapIn(kLinger, std::move(replaced));
    // The profile-routing guard greps for this.
    LOG(INFO) << "domicile: moved browser window " << id
              << " to browser profile " << profile << ".";
    Changed();
  }

  // Whether window `id` keeps its page in the profile it opened in, wherever
  // the page goes: an app's window, or a sign-in, listed or not yet.
  bool StaysInProfile(const std::string& id) const {
    auto found = std::ranges::find(windows_, id, &Window::id);
    return found == windows_.end() || found->app || found->sign_in;
  }

  void UnloadForExit(base::OnceClosure unloaded) {
    // Posted, as a page calls it from its destructor too.
    const base::RepeatingClosure page_unloaded =
        base::BindPostTaskToCurrentDefault(
            base::BarrierClosure(windows_.size(), std::move(unloaded)));
    for (const Window& window : windows_) {
      window.guest->UnloadForExit(page_unloaded);
    }
  }

  // Closes window `id` once its page agrees; see WebViewGuest::AskToClose. An
  // unknown id is a close that raced another.
  void AskToClose(const std::string& id) {
    WebViewGuest* guest = Find(id);
    if (guest == nullptr) {
      LOG(WARNING) << "domicile: asked to close browser window " << id
                   << ", which is not open.";
      return;
    }
    guest->AskToClose();
  }

  // The user asked to close window `id`. An Electron app's window asks its
  // app, which closes it or not, as Electron's `close` event can prevent;
  // any other is AskToClose.
  void UserAskedToClose(const std::string& id) {
    WebViewGuest* guest = Find(id);
    if (ElectronPage* page = guest == nullptr ? nullptr
                                              : ElectronPage::FromWebContents(
                                                    &guest->contents())) {
      page->CloseAsked();
    } else {
      AskToClose(id);
    }
  }

  // An extension moved `page` to another chrome.windows window. A page that
  // is no browser window's is in no list.
  void Moved(const content::WebContents& page) {
    if (!IdOf(page).empty()) {
      Changed();
    }
  }

  WebViewGuest* Find(const std::string& id) {
    auto found = std::ranges::find(windows_, id, &Window::id);
    return found == windows_.end() ? nullptr : found->guest.get();
  }

  // Each window's id and page, in open order.
  std::vector<std::pair<std::string, content::WebContents*>> Pages() const {
    std::vector<std::pair<std::string, content::WebContents*>> pages;
    pages.reserve(windows_.size());
    for (const Window& window : windows_) {
      pages.emplace_back(window.id, &window.guest->contents());
    }
    return pages;
  }

  // The id of the window `page` is the page of, or empty when none: for an
  // Electron app's view, the window holding it.
  std::string WindowOf(const content::WebContents& page) const {
    auto found = std::ranges::find_if(windows_, [&page](const Window& window) {
      return &window.guest->contents() == &page;
    });
    if (found == windows_.end()) {
      return std::string();
    }
    return found->view ? found->parent : found->id;
  }

  // Unloads window `id`'s page; see mojom::BrowserWindows.Discard.
  void Discard(const std::string& id) {
    auto found = std::ranges::find(windows_, id, &Window::id);
    const std::string refused =
        found == windows_.end() ? "it is not open" : DiscardWindow(*found);
    if (refused.empty()) {
      LOG(INFO) << "domicile: unloaded browser window " << id << ".";
      Changed();
    } else {
      LOG(WARNING) << "domicile: asked to unload browser window " << id << "; "
                   << refused << ".";
    }
  }

  // The id of the window showing `page`, or empty when none does.
  std::string IdOf(const content::WebContents& page) const {
    auto found = std::ranges::find_if(windows_, [&page](const Window& window) {
      return &window.guest->contents() == &page;
    });
    return found == windows_.end() ? std::string() : found->id;
  }

  // The whole list, as sent to the shell: the windows oldest first, each
  // followed by the views it holds, bottom first. A view no window holds is
  // left out.
  std::vector<mojom::BrowserWindowPtr> List() const {
    std::vector<mojom::BrowserWindowPtr> list;
    for (const Window& window : windows_) {
      if (window.view) {
        continue;
      }
      list.push_back(Listed(window));
      std::vector<const Window*> views;
      for (const Window& view : windows_) {
        if (view.view && view.parent == window.id) {
          views.push_back(&view);
        }
      }
      std::ranges::sort(views, {}, &Window::stack);
      for (const Window* view : views) {
        list.push_back(Listed(*view));
      }
    }
    return list;
  }

  // The windows whose pages `on_screen` is on, and where on each. Both are
  // in screen coordinates, which a guest's view bounds are in.
  std::vector<PointerOverWindow> At(const gfx::PointF& on_screen) const {
    std::vector<PointerOverWindow> over;
    for (const Window& window : windows_) {
      content::RenderWidgetHostView* view =
          window.guest->contents().GetRenderWidgetHostView();
      if (view == nullptr) {
        continue;
      }
      const gfx::Rect bounds = view->GetViewBounds();
      if (bounds.IsEmpty() || !gfx::RectF(bounds).Contains(on_screen)) {
        continue;
      }
      over.push_back(PointerOverWindow{
          window.id,
          gfx::PointF((on_screen.x() - bounds.x()) / bounds.width(),
                      (on_screen.y() - bounds.y()) / bounds.height())});
    }
    return over;
  }

  // Counts a capture of window `id` until the returned runner runs, and lists
  // the window as captured meanwhile. An unknown id counts nothing.
  base::ScopedClosureRunner Capture(const std::string& id) {
    auto found = std::ranges::find(windows_, id, &Window::id);
    if (found == windows_.end()) {
      return base::ScopedClosureRunner();
    }
    if (found->captures++ == 0) {
      Changed();
    }
    return base::ScopedClosureRunner(base::BindOnce(
        &DeskWindows::Uncapture, weak_factory_.GetWeakPtr(), id));
  }

  // Lists the window whose page `page` is as shared until the returned runner
  // runs. `stop` ends the share. Counts nothing for a page that is no window.
  base::ScopedClosureRunner Share(const content::WebContents& page,
                                  base::RepeatingClosure stop) {
    auto found = std::ranges::find_if(windows_, [&page](const Window& window) {
      return &window.guest->contents() == &page;
    });
    if (found == windows_.end()) {
      return base::ScopedClosureRunner();
    }
    const int share = next_share_++;
    found->shares.emplace(share, std::move(stop));
    const std::string id = found->id;
    Changed();
    return base::ScopedClosureRunner(base::BindOnce(
        &DeskWindows::Unshare, weak_factory_.GetWeakPtr(), id, share));
  }

  // Ends every share of window `id`'s page. Each is unlisted as its stream
  // ends.
  void StopSharing(const std::string& id) {
    auto found = std::ranges::find(windows_, id, &Window::id);
    if (found == windows_.end()) {
      return;
    }
    // A copy, as a stop may end its share, and so change the map.
    const std::map<int, base::RepeatingClosure> shares = found->shares;
    for (const auto& [share, stop] : shares) {
      stop.Run();
    }
  }

  void AddObserver(Observer* observer) { observers_.AddObserver(observer); }
  void RemoveObserver(Observer* observer) {
    observers_.RemoveObserver(observer);
  }

 private:
  // Reports a change to a page's address or title, and its loads. Knows
  // whether the page is unloaded.
  class Watch final : public content::WebContentsObserver {
   public:
    Watch(content::WebContents& contents,
          std::string id,
          base::RepeatingClosure changed)
        : WebContentsObserver(&contents),
          id_(std::move(id)),
          changed_(std::move(changed)) {}

    // Whether Discard made the page and nothing has loaded in it yet. Not
    // NavigationController::NeedsReload, which a crashed hidden subframe
    // sets too, under a page that runs.
    bool discarded() const { return discarded_; }
    void SetDiscarded() { discarded_ = true; }

    void DidStartNavigation(content::NavigationHandle* navigation) override {
      if (discarded_ && navigation->IsInPrimaryMainFrame()) {
        discarded_ = false;
        changed_.Run();
      }
    }
    // A capture of the window follows it to the new page's frame sink.
    void RenderFrameHostChanged(content::RenderFrameHost* old_host,
                                content::RenderFrameHost* new_host) override {
      if (new_host->IsInPrimaryMainFrame()) {
        NotifyBrowserWindowPageSwapped(
            id_, new_host->GetRenderWidgetHost()->GetFrameSinkId());
      }
    }
    void DOMContentLoaded(content::RenderFrameHost* frame) override {
      if (frame->IsInPrimaryMainFrame()) {
        BrowserWindowDomReadies().Notify(id_);
      }
    }
    void DocumentOnLoadCompletedInPrimaryMainFrame() override {
      BrowserWindowLoads().Notify(id_);
    }

    void TitleWasSet(content::NavigationEntry* entry) override {
      changed_.Run();
    }
    void DidFinishNavigation(content::NavigationHandle* navigation) override {
      if (navigation->IsInPrimaryMainFrame()) {
        changed_.Run();
      }
    }
    // A crashed page has no process until it loads again.
    void PrimaryMainFrameRenderProcessGone(
        base::TerminationStatus status) override {
      changed_.Run();
    }

   private:
    const std::string id_;
    base::RepeatingClosure changed_;
    bool discarded_ = false;
  };

  // A popup menu a window shows: as the shell lists it, and where the
  // entry chosen goes.
  struct ShownPopup {
    std::string listed;
    base::OnceCallback<void(int)> closed;
  };

  struct Window {
    std::string id;
    std::unique_ptr<WebViewGuest> guest;
    std::unique_ptr<Watch> watch;
    int width = 0;
    int height = 0;
    bool app = false;
    // Whether its page is in a browser profile: every browser window, and a
    // site's app window (OpenApp). An app module's or an Electron app's page
    // is its app's, in none.
    bool profiled = false;
    // The id OpenApp was given; empty for none.
    std::string app_id;
    // The address a web app's window was opened at, which says which addresses
    // are the app's (InAppScope); empty for any other window.
    GURL app_start;
    // For a window a page opened, the address content navigates it to. Listed
    // until its first navigation commits, since content lists it first.
    GURL opened_at;
    // The captures of its page running; see Capture.
    int captures = 0;
    // What ends each share of its page running, by number; see Share.
    std::map<int, base::RepeatingClosure> shares;
    // An Electron app's WebContentsView page: listed only while a window
    // holds it, as `parent`, at `x`, `y`, `width` and `height` in its page,
    // `stack` from the bottom of its views, and `hidden` when the app hid it.
    bool view = false;
    std::string parent;
    int x = 0;
    int y = 0;
    // A view the app hid, or an Electron app window the app hid: listed so,
    // for the shell to keep out of sight while its page runs.
    bool hidden = false;
    // An Electron app window's own title, listed over its page's; empty for
    // none.
    std::string app_title;
    int stack = 0;
    // An Electron app window's menu bar, which the shell draws under its tab.
    ElectronDeskMenuBar menu_bar;
    // The message boxes its Electron app asks over it, first shown first.
    MessageBoxes message_boxes;
    // The popup menu its Electron app shows over it, if any.
    std::optional<ShownPopup> popup_menu;
    // The state its Electron app asks for it.
    ElectronWindowState wanted_state;
    // Whether its Electron app asks for the user's attention (flashFrame).
    bool urgent = false;
    // Whether the pointer goes through it (setIgnoreMouseEvents).
    bool ignores_pointer = false;
    // Where it draws and takes input (setShape), as the shell lists it:
    // [{"x", "y", "width", "height"}, ...], empty for all of it (no shape,
    // or Electron's empty one).
    std::string shape;
    // The browser window whose page opened it; empty for none.
    std::string opener;
    // The agent seat that opened it, `agent-<session>`; empty for none.
    std::string agent;
    // Whether it shows a sign-in an extension waits for (DeskOpener).
    bool sign_in = false;
  };

  // A web app the desk has had a window of.
  struct WebApp {
    // As `domicile open --app-id` gave it; empty for none.
    std::string id;
    GURL start;
  };

  // The web app of browser profile `profile`, whose context is `context`, that
  // `url` belongs to: of the apps with a window open, then of those with one
  // closed, newest first.
  std::optional<WebApp> AppAt(content::BrowserContext& context,
                              const GURL& url,
                              const std::string& profile) const {
    for (const Window& window : windows_) {
      if (InAppScope(window.app_start, url) &&
          window.guest->contents().GetBrowserContext() == &context) {
        return WebApp{.id = window.app_id, .start = window.app_start};
      }
    }
    for (const ClosedWindow& closed : closed_) {
      if (InAppScope(closed.app_start, url) && closed.profile == profile) {
        return WebApp{.id = closed.app_id, .start = closed.app_start};
      }
    }
    return std::nullopt;
  }

  // `menu` as the shell lists it over `window`: {"menu": its entries, "x",
  // "y"}, where the app asked, or where the user last pressed in the page.
  static std::string PopupMenuListing(const Window& window,
                                      const ElectronDeskPopupMenu& menu) {
    std::optional<base::Value> entries =
        base::JSONReader::Read(menu.menu, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
    CHECK(entries.has_value() && entries->is_list())
        << "an Electron popup menu's entries are not a JSON list: "
        << menu.menu;
    gfx::Point at;
    if (menu.x.has_value() && menu.y.has_value()) {
      at = gfx::Point(*menu.x, *menu.y);
    } else if (const ElectronPage* page =
                   ElectronPage::FromWebContents(&window.guest->contents())) {
      at = page->last_press().value_or(gfx::Point());
    }
    std::string listed;
    CHECK(base::JSONWriter::Write(base::DictValue()
                                      .Set("menu", std::move(*entries))
                                      .Set("x", at.x())
                                      .Set("y", at.y()),
                                  &listed));
    return listed;
  }

  // One window as the shell's list has it.
  static mojom::BrowserWindowPtr Listed(const Window& window) {
    content::WebContents& contents = window.guest->contents();
    content::NavigationEntry* entry =
        contents.GetController().GetVisibleEntry();
    // A page's new window has only its initial entry until its first
    // navigation commits.
    const bool navigated = entry != nullptr && !entry->IsInitialEntry();
    const std::optional<WebViewPartition> partition = window.guest->partition();
    return mojom::BrowserWindow::New(
        window.id, navigated ? entry->GetVirtualURL() : window.opened_at,
        window.app_title.empty() ? base::UTF16ToUTF8(contents.GetTitle())
                                 : window.app_title,
        window.guest->popup_window().value_or(0), window.width, window.height,
        contents.GetBrowserContext()->IsOffTheRecord(),
        // An app module's or Electron app's page is its app's: listed in
        // no browser profile.
        window.profiled
            ? BrowserProfileRegistry::Get().IdOf(*contents.GetBrowserContext())
            : std::string(),
        partition.has_value() ? WebViewPartitionAttribute(*partition)
                              : std::string(),
        window.app, window.app_id,
        // A share is a capture of the page alone.
        window.captures > 0 || !window.shares.empty(), !window.shares.empty(),
        window.watch->discarded(), window.parent, window.x, window.y,
        window.hidden, window.menu_bar.menu, window.menu_bar.visible,
        window.menu_bar.auto_hide,
        window.message_boxes.Shown(),
        window.popup_menu.has_value() ? window.popup_menu->listed
                                      : std::string(),
        window.wanted_state.maximized, window.wanted_state.minimized,
        window.wanted_state.fullscreen, window.urgent, window.ignores_pointer,
        window.shape, window.opener, window.agent, RendererPidOf(contents),
        ExtensionWindowOf(contents).value_or(0));
  }

  // Makes a window and gives it its first page with `load`. Returns it, or
  // null when the profile has no shell to own it.
  WebViewGuest* Make(base::FunctionRef<void(WebViewGuest&)> load,
                     std::optional<int> popup_window,
                     int width,
                     int height,
                     bool private_browsing,
                     const std::string& profile,
                     bool app,
                     const std::optional<WebViewPartition>& partition,
                     const std::string& app_host = std::string(),
                     const std::string& app_id = std::string(),
                     bool view = false,
                     const std::string& app_title = std::string(),
                     bool hidden = false,
                     const std::string& agent = std::string()) {
    // The shell owns every guest, browser windows included: content's guest
    // machinery reads the owner's WebContents when making a guest. A desk with
    // no shell has nothing to draw a window in anyway.
    content::WebContents* shell = ShellContentsIn(profile_);
    if (shell == nullptr) {
      LOG(WARNING) << "domicile: no shell to open a browser window in.";
      return nullptr;
    }
    const std::string id = base::NumberToString(next_id_++);
    // Only an Electron app's window is an app's and in a partition.
    const bool electron = app && partition.has_value();
    std::unique_ptr<WebViewGuest> guest = WebViewGuest::MakeWindow(
        *shell, id, popup_window, private_browsing, profile, partition,
        base::BindRepeating(electron ? &AttachElectronTabHelpers
                            : app    ? &AttachAppTabHelpers
                                     : &AttachTabHelpers));
    WatchProfileOf(*guest);
    // `windows_` owns `guest` and the watch from here.
    std::unique_ptr<Watch> watch = WatchOver(*guest, id);
    if (!app_host.empty()) {
      guest->PinToApp(app_host);
    }
    load(*guest);
    WebViewGuest* made = guest.get();
    windows_.push_back(
        Window{.id = id,
               .guest = std::move(guest),
               .watch = std::move(watch),
               .width = width,
               .height = height,
               .app = app,
               .profiled = !app || (app_host.empty() && !partition.has_value()),
               .app_id = app_id,
               .view = view,
               .hidden = hidden,
               .app_title = app_title,
               .agent = agent});
    Changed();
    return made;
  }

  // Lists `page`, which WebViewGuest::MakeOpenedWindow made, as the last
  // window, opened at `url` with `size`.
  void ListMade(std::unique_ptr<content::WebContents> page,
                const GURL& url,
                const gfx::Size& size) {
    std::unique_ptr<WebViewGuest> guest =
        WebViewGuest::AdoptOpenedWindow(std::move(page));
    WatchProfileOf(*guest);
    const std::string id = guest->window_id();
    std::unique_ptr<Watch> watch = WatchOver(*guest, id);
    windows_.push_back(Window{.id = id,
                              .guest = std::move(guest),
                              .watch = std::move(watch),
                              .width = size.width(),
                              .height = size.height(),
                              .app = false,
                              .profiled = true,
                              .opened_at = url});
  }

  // Keeps `window`, closing, for RestoreClosed, unless WhyNotKept says why
  // not. The oldest past kMostClosed is forgotten.
  void KeepClosed(const Window& window) {
    const std::string why = WhyNotKept(window);
    if (!why.empty()) {
      LOG(INFO) << "domicile: kept nothing of closed browser window "
                << window.id << "; " << why << ".";
      return;
    }
    content::WebContents& page = window.guest->contents();
    content::NavigationController& history = page.GetController();
    ClosedWindow closed{
        .id = window.id,
        .profile =
            BrowserProfileRegistry::Get().IdOf(*page.GetBrowserContext()),
        .partition = window.guest->partition(),
        .app = window.app,
        .app_id = window.app_id,
        .app_start = window.app_start,
        .index = history.GetLastCommittedEntryIndex()};
    for (int i = 0; i < history.GetEntryCount(); ++i) {
      const content::NavigationEntry& entry = *history.GetEntryAtIndex(i);
      closed.history.push_back(
          {.url = entry.GetURL(), .title = entry.GetTitle()});
    }
    closed_.push_front(std::move(closed));
    if (closed_.size() > kMostClosed) {
      closed_.pop_back();
    }
  }

  // Why closing `window` keeps nothing for RestoreClosed, or an empty string
  // when it keeps it: an app module's or Electron app's page, which is its
  // app's; an extension's popup window, which closes with its one tab; a
  // private page, which leaves nothing behind; a DevTools window, whose front
  // end would load again inspecting nothing; and a page that showed nothing.
  static std::string WhyNotKept(const Window& window) {
    content::WebContents& page = window.guest->contents();
    if (!window.profiled) {
      return "it is in no browser profile";
    }
    if (window.guest->popup_window().has_value()) {
      return "it is an extension's popup window";
    }
    if (window.sign_in) {
      return "it is a sign-in an extension asked for";
    }
    if (page.GetBrowserContext()->IsOffTheRecord()) {
      return "it is private";
    }
    if (page.GetLastCommittedURL().SchemeIs(content::kChromeDevToolsScheme)) {
      return "it is a DevTools window";
    }
    if (page.GetController().GetLastCommittedEntry()->IsInitialEntry()) {
      return "it showed nothing";
    }
    return std::string();
  }

  // Destroys `guest`, which its window no longer shows, after `linger`.
  void ReapIn(base::TimeDelta linger, std::unique_ptr<WebViewGuest> guest) {
    const int serial = next_closing_++;
    closing_.push_back({serial, std::move(guest)});
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(&DeskWindows::Reap, weak_factory_.GetWeakPtr(), serial),
        linger);
  }

  // Destroys a closed or replaced page once its linger is over. A profile
  // destroyed first already took it.
  //
  // Takes it out of the list first: destroying a page can close another
  // window, as DevTools closes its own with the page it inspects, and that
  // Close adds to `closing_` and posts its own Reap.
  void Reap(int serial) {
    auto found = std::ranges::find(closing_, serial, &Closing::serial);
    if (found == closing_.end()) {
      return;
    }
    std::unique_ptr<WebViewGuest> reaping = std::move(found->guest);
    closing_.erase(found);
  }

  // Watches the profile `guest`'s page is in, when it is not this desk's own,
  // so its windows close before it is destroyed: a private profile ends with
  // its last page, and a browser profile the config drops unloads.
  void WatchProfileOf(WebViewGuest& guest) {
    Profile* in =
        Profile::FromBrowserContext(guest.contents().GetBrowserContext());
    if (in != profile_.get() && !page_profiles_.IsObservingSource(in)) {
      page_profiles_.AddObservation(in);
    }
  }

  // A capture Capture counted ended. The window may have closed first.
  void Uncapture(const std::string& id) {
    auto found = std::ranges::find(windows_, id, &Window::id);
    if (found != windows_.end() && --found->captures == 0) {
      Changed();
    }
  }

  // Share `share` of window `id` ended. The window may have closed first.
  void Unshare(const std::string& id, int share) {
    auto found = std::ranges::find(windows_, id, &Window::id);
    if (found != windows_.end() && found->shares.erase(share) > 0) {
      Changed();
    }
  }

  // Reports what the list says of window `id`'s page `guest`.
  std::unique_ptr<Watch> WatchOver(WebViewGuest& guest, const std::string& id) {
    return std::make_unique<Watch>(
        guest.contents(), id,
        base::BindRepeating(&DeskWindows::PageChanged, base::Unretained(this)));
  }

  // The desk changed its windows, which lists them now.
  void Changed() { list_report_.ReportNow(); }

  // A window's page changed what the list says of it.
  void PageChanged() { list_report_.Changed(); }

  void ReportList() {
    for (Observer& observer : observers_) {
      observer.OnWindowsChanged();
    }
    ListBrowserWindows(this, Listing());
  }

  // The windows as a capture tool lists them, each view a window holds and
  // shows with where the app placed it.
  std::vector<ListedBrowserWindow> Listing() const {
    std::vector<ListedBrowserWindow> listing;
    for (const Window& window : windows_) {
      content::WebContents& contents = window.guest->contents();
      const GURL& committed = contents.GetLastCommittedURL();
      const bool placed =
          window.view && !window.hidden && !window.parent.empty();
      listing.push_back(ListedBrowserWindow{
          .id = window.id,
          .title = base::UTF16ToUTF8(contents.GetTitle()),
          .app_title = window.app_title,
          .app_id = window.app_id,
          .url = (committed.is_empty() ? window.opened_at : committed)
                     .possibly_invalid_spec(),
          .off_the_record = contents.GetBrowserContext()->IsOffTheRecord(),
          .view = window.view,
          .hidden = !window.view && window.hidden,
          .parent = placed ? window.parent : std::string(),
          .x = placed ? window.x : 0,
          .y = placed ? window.y : 0,
          .width = placed ? window.width : 0,
          .height = placed ? window.height : 0,
          .stack = placed ? window.stack : 0});
    }
    return listing;
  }

  // Gives `window` a new page with its page's history and mute, which loads
  // when a <webview> next shows it, and ends the old one. To extensions that is
  // a new tab. Returns why not, or an empty string.
  //
  // Not WebContents::Discard, which keeps the page and ends its renderer:
  // content attaches no page whose renderer is gone to a <webview>.
  std::string DiscardWindow(Window& window) {
    WebViewGuest& old = *window.guest;
    content::WebContents& page = old.contents();
    // An Electron app's page is its app's to keep.
    if (!window.profiled) {
      return "it is in no browser profile";
    }
    // Its window closes with its one tab.
    if (old.popup_window().has_value()) {
      return "it is an extension's popup window";
    }
    // The extension would take its page's end for the user's no.
    if (window.sign_in) {
      return "it is a sign-in an extension waits for";
    }
    // What it inspects is not kept: its front end loads again with no page.
    if (page.GetLastCommittedURL().SchemeIs(content::kChromeDevToolsScheme)) {
      return "it is a DevTools window";
    }
    if (old.IsShown()) {
      return "a <webview> shows it";
    }
    // The capture would lose its page, and what keeps that page drawing.
    if (window.captures > 0) {
      return "it is being captured";
    }
    if (window.watch->discarded()) {
      return "it is unloaded already";
    }
    if (page.GetController().GetLastCommittedEntry()->IsInitialEntry()) {
      return "it has shown nothing yet";
    }
    content::WebContents* shell = ShellContentsIn(profile_);
    if (shell == nullptr) {
      return "there is no shell to own its new page";
    }
    content::BrowserContext& context = *page.GetBrowserContext();
    std::unique_ptr<WebViewGuest> guest = WebViewGuest::MakeWindow(
        *shell, window.id, /*popup_window=*/std::nullopt,
        context.IsOffTheRecord(), BrowserProfileRegistry::Get().IdOf(context),
        old.partition(),
        base::BindRepeating(&AttachReplacementTabHelpers, !window.app,
                            ExtensionWindowOf(page)));
    WatchProfileOf(*guest);
    std::unique_ptr<Watch> watch = WatchOver(*guest, window.id);
    guest->contents().GetController().CopyStateFrom(&page.GetController(),
                                                    /*needs_reload=*/true);
    watch->SetDiscarded();
    guest->contents().SetAudioMuted(page.IsAudioMuted());
    std::unique_ptr<WebViewGuest> replaced =
        std::exchange(window.guest, std::move(guest));
    window.watch = std::move(watch);
    window.opened_at = GURL();
    // Not now, which may be under the page's own call stack. A <webview> that
    // is not rendered holds it until it hears of this.
    base::TimeDelta linger;
    if (replaced->IsAttached()) {
      replaced->Replaced(/*unloaded=*/true);
      linger = kLinger;
    }
    ReapIn(linger, std::move(replaced));
    return std::string();
  }

  // Asks every document whether its shell decides which of `ids` to unload.
  void AskMemoryShort(const std::vector<std::string>& ids,
                      base::OnceCallback<void(bool)> handled) {
    size_t documents = 0;
    for ([[maybe_unused]] Observer& observer : observers_) {
      ++documents;
    }
    const auto answered = base::BarrierCallback<bool>(
        documents, base::BindOnce([](std::vector<bool> answers) {
                     return std::ranges::find(answers, true) != answers.end();
                   }).Then(std::move(handled)));
    for (Observer& observer : observers_) {
      observer.OnMemoryShort(ids, answered);
    }
  }

  // The windows a shortage of memory may unload: no app's, whose notifications
  // would stop, and no extension's popup window.
  std::vector<PageDiscarding::Candidate> Discardable() {
    std::vector<PageDiscarding::Candidate> candidates;
    for (const Window& window : windows_) {
      content::WebContents& page = window.guest->contents();
      if (window.profiled && !window.app && !window.sign_in &&
          !window.guest->popup_window().has_value() &&
          !window.guest->IsShown() && !window.watch->discarded()) {
        candidates.push_back({window.id, raw_ref(page)});
      }
    }
    return candidates;
  }

  // ProfileObserver:
  void OnProfileWillBeDestroyed(Profile* profile) override {
    if (profile != profile_.get()) {
      // Only that profile's windows, which would otherwise outlive it.
      page_profiles_.RemoveObservation(profile);
      {
        // Out of the lists first, as in Reap: a page's end lists the windows
        // again, or closes one.
        const std::vector<Window> windows =
            TakeMatching(windows_, [profile](const Window& window) {
              return window.guest->contents().GetBrowserContext() == profile;
            });
        const std::vector<Closing> closing =
            TakeMatching(closing_, [profile](const Closing& closing) {
              return closing.guest->contents().GetBrowserContext() == profile;
            });
      }
      Changed();
      return;
    }
    profile_observation_.Reset();
    page_profiles_.RemoveAllObservations();
    {
      const std::vector<Window> windows = std::exchange(windows_, {});
      const std::vector<Closing> closing = std::exchange(closing_, {});
    }
    list_report_.Stop();
    ListBrowserWindows(this, {});
  }

  const raw_ptr<Profile> profile_;

  // Lists the windows to the shell and to capture tools. Unretained: it is a
  // member.
  PacedReport list_report_{base::BindRepeating(&DeskWindows::ReportList,
                                               base::Unretained(this))};

  // In open order, which is the order sent to the shell.
  std::vector<Window> windows_;
  int next_id_ = 1;
  // The next number Share gives.
  int next_share_ = 1;

  // How many closed windows RestoreClosed can open again, as a browser keeps
  // its recently closed tabs.
  static constexpr size_t kMostClosed = 25;

  // The windows closed, newest first, for RestoreClosed; see KeepClosed.
  std::deque<ClosedWindow> closed_;

  // How long a closed window's page outlives it: longer than the shell's
  // close animation, which draws its <webview> until the end.
  static constexpr base::TimeDelta kLinger = base::Seconds(1);

  // A page awaiting Reap. By a serial of its own, not its window's id: one
  // window can have several, moved to another profile and then unloaded.
  struct Closing {
    int serial;
    std::unique_ptr<WebViewGuest> guest;
  };
  int next_closing_ = 0;

  // Closed and awaiting Reap. Held here, not in a DeleteSoon, so a profile
  // destroyed first takes them with it, before its desk's window.
  std::vector<Closing> closing_;

  base::ObserverList<Observer> observers_;
  base::ScopedObservation<Profile, ProfileObserver> profile_observation_{this};
  // The other profiles its windows' pages are in: browser profiles', private
  // ones' off-the-record profiles. See WatchProfileOf.
  base::ScopedMultiSourceObservation<Profile, ProfileObserver> page_profiles_{
      this};

  std::optional<PageDiscarding> discarding_;

  base::WeakPtrFactory<DeskWindows> weak_factory_{this};
};

// WebViewGuest's host. Routes each call to the desk that lists the guest:
// the shell's, for a page in any browser profile (BrowserProfileRegistry).
class Host final : public BrowserWindowHost {
 public:
  // A page's new window with no opener is in its page's profile; an
  // extension's new tab is in the profile its site opens in, and an
  // extension's own page in the profile that asked for it
  // (ProfileForNewWindow). A private page's stays in its profile.
  WebViewGuest* Open(content::BrowserContext& context,
                     NewWindowFrom from,
                     const GURL& url,
                     const std::optional<WebViewPartition>& partition,
                     const LoadSource& source) override {
    BrowserProfileRegistry& registry = BrowserProfileRegistry::Get();
    const bool private_browsing = context.IsOffTheRecord();
    const std::string asker = registry.IdOf(context);
    return Windows(context).Open(
        url, private_browsing,
        private_browsing
            ? asker
            : ProfileForNewWindow(registry.profiles(), asker, from, url),
        partition, /*agent=*/std::string(), source);
  }

  // As Open, in `source`'s context and partition.
  void OpenHistoryStep(WebViewGuest& source, HistoryStep step) override {
    content::BrowserContext& context = *source.contents().GetBrowserContext();
    Windows(context).OpenHistoryStep(
        source, step, context.IsOffTheRecord(),
        BrowserProfileRegistry::Get().IdOf(context), source.partition());
  }

  std::unique_ptr<content::WebContents> MakeOpenedWindow(
      const content::WebContents::CreateParams& params,
      bool electron) override {
    return Windows(*params.browser_context).MakeOpened(params, electron);
  }

  void AdoptOpenedWindow(std::unique_ptr<content::WebContents> contents,
                         const GURL& target_url,
                         const gfx::Size& size,
                         const std::string& opener) override {
    content::BrowserContext& context = *contents->GetBrowserContext();
    Windows(context).Adopt(std::move(contents), target_url, size, opener);
  }

  void OpenPopupWindow(content::BrowserContext& context,
                       int window_id,
                       const GURL& url,
                       int width,
                       int height) override {
    // In the profile of the extension that asked: a popup of another
    // profile's would show it a page it may not see.
    Windows(context).OpenPopupWindow(
        window_id, url, width, height, context.IsOffTheRecord(),
        BrowserProfileRegistry::Get().IdOf(context));
  }

  void Close(content::BrowserContext& context, const std::string& id) override {
    Windows(context).Close(id);
  }

  WebViewGuest* Find(content::BrowserContext& context,
                     const std::string& id) override {
    return Windows(context).Find(id);
  }

  base::ScopedClosureRunner Share(content::WebContents& page,
                                  base::RepeatingClosure stop) override {
    return Windows(*page.GetBrowserContext()).Share(page, std::move(stop));
  }

  content::BrowserContext& ContextFor(content::BrowserContext& owner,
                                      bool private_browsing,
                                      const std::string& profile) override {
    // The owner is the shell, in the default profile.
    Profile& shell = *Profile::FromBrowserContext(&owner)->GetOriginalProfile();
    BrowserProfileRegistry& registry = BrowserProfileRegistry::Get();
    const std::string& fallback =
        private_browsing ? registry.profiles().default_private_profile
                         : registry.profiles().default_profile;
    Profile* context =
        registry.ContextOf(shell, profile.empty() ? fallback : profile);
    if (context == nullptr && !profile.empty()) {
      // The shell's list may be a change behind the config.
      LOG(WARNING) << "domicile: a page asked for browser profile \""
                   << profile << "\", which the desk does not have; it opens "
                   << "in " << fallback << ".";
      context = registry.ContextOf(shell, fallback);
    }
    if (private_browsing && context != nullptr &&
        !context->IsOffTheRecord()) {
      // A private page is never made where it would keep anything.
      LOG(WARNING) << "domicile: a private page asked for browser profile \""
                   << profile << "\", which is not private; it opens in "
                   << fallback << ".";
      context = registry.ContextOf(shell, fallback);
    }
    if (context != nullptr) {
      return *context;
    }
    // The profile would not load, which the registry logged. A private page
    // still opens off the record, in the shell's own off-the-record profile.
    LOG(ERROR) << "domicile: browser profile " << fallback
               << " is not loaded; the page opens in the shell's profile"
               << (private_browsing ? ", off the record." : ".");
    return private_browsing ? *shell.GetPrimaryOTRProfile(
                                  /*create_if_needed=*/true)
                            : shell;
  }

  void WhenContextReady(content::BrowserContext& owner,
                        bool private_browsing,
                        const std::string& profile,
                        base::OnceClosure ready) override {
    // Waits on the profile ContextFor will pick, so it finds it loaded.
    Profile& shell = *Profile::FromBrowserContext(&owner)->GetOriginalProfile();
    BrowserProfileRegistry& registry = BrowserProfileRegistry::Get();
    const std::string& fallback =
        private_browsing ? registry.profiles().default_private_profile
                         : registry.profiles().default_profile;
    const BrowserProfile* named =
        profile.empty() ? nullptr : registry.profiles().Find(profile);
    const std::string& id =
        named != nullptr && (!private_browsing || named->is_private)
            ? profile
            : fallback;
    registry.WhenLoaded(shell, id, std::move(ready));
  }

  std::optional<std::string> ProfileToMoveTo(WebViewGuest& guest,
                                             const GURL& from,
                                             const GURL& to) override {
    content::BrowserContext& context = *guest.contents().GetBrowserContext();
    // A private page never leaves private browsing.
    if (context.IsOffTheRecord() ||
        Windows(context).StaysInProfile(guest.window_id())) {
      return std::nullopt;
    }
    BrowserProfileRegistry& registry = BrowserProfileRegistry::Get();
    return RouteNavigation(registry.profiles(), registry.IdOf(context), from,
                           to);
  }

  void Reopen(WebViewGuest& guest,
              const std::string& profile,
              const PageMove& move) override {
    Windows(*guest.contents().GetBrowserContext())
        .Reopen(guest.window_id(), profile, move);
  }

  void PrivatePageOpened(content::BrowserContext& context) override {
    BrowserProfileRegistry::Get().PrivatePageOpened(context);
  }

  void PrivatePageClosed(content::BrowserContext& context) override {
    BrowserProfileRegistry::Get().PrivatePageClosed(context);
  }

  void LoginPageOpening(content::WebContents& page) override {
    page.RemoveUserData(HistoryTabHelper::UserDataKey());
  }

 private:
  static DeskWindows& Windows(content::BrowserContext& context) {
    return DeskWindows::For(&BrowserProfileRegistry::Get().HomeOf(context));
  }
};

// The list for one shell document. A DocumentService like ExtensionTray, so a
// reloaded shell binds a new one and gets the list again.
class BrowserWindowsService final
    : public content::DocumentService<mojom::BrowserWindows>,
      public DeskWindows::Observer,
      public BrowserProfileRegistry::Observer {
 public:
  BrowserWindowsService(content::RenderFrameHost& frame,
                        mojo::PendingReceiver<mojom::BrowserWindows> receiver,
                        base::SelfDeletingPassKey key)
      : DocumentService(frame, std::move(receiver), key),
        windows_(&DeskWindows::For(
            Profile::FromBrowserContext(frame.GetBrowserContext()))) {
    windows_->AddObserver(this);
    BrowserProfileRegistry::Get().AddObserver(this);
  }

 private:
  ~BrowserWindowsService() override {
    BrowserProfileRegistry::Get().RemoveObserver(this);
    windows_->RemoveObserver(this);
  }

  // mojom::BrowserWindows:
  void SetClient(
      mojo::PendingRemote<mojom::BrowserWindowsClient> client) override {
    if (client_.is_bound()) {
      ReportBadMessageAndDeleteThis(
          "domicile: the browser windows have one client per document.");
      return;
    }
    client_.Bind(std::move(client));
    OnBrowserProfilesChanged();
    OnWindowsChanged();
  }

  void Open(const GURL& url,
            bool private_browsing,
            const std::string& profile,
            const std::string& partition) override {
    // The page throws for "persist:" with no name first.
    const base::expected<std::optional<WebViewPartition>, std::string> parsed =
        ParseWebViewPartition(partition);
    if (!parsed.has_value()) {
      ReportBadMessageAndDeleteThis(
          "domicile: a browser window was opened in a partition it may not "
          "have.");
      return;
    }
    // No profile is the one its site opens in, or the default private one.
    BrowserProfileRegistry& registry = BrowserProfileRegistry::Get();
    const std::string id =
        profile.empty() && !private_browsing
            ? ProfileForUrl(registry.profiles(), url)
            : profile;
    // A profile still loading would block the UI thread on the disk, so the
    // window waits for it.
    registry.WhenLoaded(
        *Profile::FromBrowserContext(
             render_frame_host().GetBrowserContext())
             ->GetOriginalProfile(),
        id.empty() ? (private_browsing
                          ? registry.profiles().default_private_profile
                          : registry.profiles().default_profile)
                   : id,
        base::BindOnce(&BrowserWindowsService::OpenLoaded,
                       weak_factory_.GetWeakPtr(), url, private_browsing, id,
                       *parsed));
  }

  void OpenLoaded(const GURL& url,
                  bool private_browsing,
                  const std::string& profile,
                  const std::optional<WebViewPartition>& partition) {
    windows_->Open(url, private_browsing, profile, partition);
  }

  void OpenApp(const GURL& url,
               const std::string& app_id,
               mojom::AppReuse reuse,
               const std::string& profile) override {
    // No profile is the one its site opens in, as for Open.
    BrowserProfileRegistry& registry = BrowserProfileRegistry::Get();
    const std::string id =
        profile.empty() ? ProfileForUrl(registry.profiles(), url) : profile;
    registry.WhenLoaded(
        *Profile::FromBrowserContext(render_frame_host().GetBrowserContext())
             ->GetOriginalProfile(),
        id,
        base::BindOnce(&BrowserWindowsService::OpenAppLoaded,
                       weak_factory_.GetWeakPtr(), url, app_id, reuse, id));
  }

  void OpenAppLoaded(const GURL& url,
                     const std::string& app_id,
                     mojom::AppReuse reuse,
                     const std::string& profile) {
    windows_->OpenApp(url, app_id, reuse, profile);
  }

  void CountMatches(const std::string& id,
                    const std::string& selector,
                    CountMatchesCallback callback) override {
    WebViewGuest* guest = windows_->Find(id);
    if (guest == nullptr) {
      std::move(callback).Run(std::nullopt);
      return;
    }
    guest->CountMatches(selector, std::move(callback));
  }

  void NextMatchCount(const std::string& id,
                      const std::string& selector,
                      int32_t count,
                      NextMatchCountCallback callback) override {
    WebViewGuest* guest = windows_->Find(id);
    if (guest == nullptr) {
      std::move(callback).Run(std::nullopt);
      return;
    }
    guest->NextMatchCount(selector, count, std::move(callback));
  }

  void ClickMatch(const std::string& id,
                  const std::string& selector,
                  ClickMatchCallback callback) override {
    WebViewGuest* guest = windows_->Find(id);
    if (guest == nullptr) {
      std::move(callback).Run(std::nullopt);
      return;
    }
    guest->ClickMatch(selector, std::move(callback));
  }

  void ElementAt(const std::string& id,
                 const gfx::PointF& at,
                 ElementAtCallback callback) override {
    WebViewGuest* guest = windows_->Find(id);
    if (guest == nullptr) {
      std::move(callback).Run(false, nullptr);
      return;
    }
    guest->ElementAt(at, std::move(callback));
  }

  void HintTargets(const std::string& id,
                   HintTargetsCallback callback) override {
    WebViewGuest* guest = windows_->Find(id);
    if (guest == nullptr) {
      std::move(callback).Run(std::nullopt);
      return;
    }
    ListTargets(*guest->contents().GetPrimaryMainFrame(), std::move(callback));
  }

  void PressTarget(const std::string& id,
                   const std::string& ref,
                   bool new_window,
                   PressTargetCallback callback) override {
    WebViewGuest* guest = windows_->Find(id);
    if (guest == nullptr) {
      std::move(callback).Run(std::nullopt);
      return;
    }
    domicile::PressTarget(*guest->contents().GetPrimaryMainFrame(), ref,
                          new_window, std::move(callback));
  }

  void Close(const std::string& id) override { windows_->UserAskedToClose(id); }

  void Discard(const std::string& id) override { windows_->Discard(id); }

  void StopSharing(const std::string& id) override {
    windows_->StopSharing(id);
  }

  void ClickMenu(const std::string& id, int32_t command) override {
    if (command < 1) {
      ReportBadMessageAndDeleteThis(
          "domicile: a menu entry was clicked by a number no entry has.");
      return;
    }
    windows_->ClickMenu(id, command);
  }

  void SetWindowState(const std::string& id,
                      bool maximized,
                      bool minimized,
                      bool fullscreen) override {
    windows_->ReportWindowState(id, {.maximized = maximized,
                                     .minimized = minimized,
                                     .fullscreen = fullscreen});
  }

  void AnswerPopupMenu(const std::string& id, int32_t command) override {
    if (command < 0) {
      ReportBadMessageAndDeleteThis(
          "domicile: a popup menu was answered with a negative entry.");
      return;
    }
    windows_->AnswerPopupMenu(id, command);
  }

  void AnswerMessageBox(const std::string& id,
                        int32_t box,
                        int32_t response,
                        bool checkbox_checked) override {
    if (box < 0 || response < 0) {
      ReportBadMessageAndDeleteThis(
          "domicile: a message box was answered with a negative box or "
          "button.");
      return;
    }
    windows_->AnswerMessageBox(id, box, response, checkbox_checked);
  }

  void Reopen(const std::string& id, const std::string& profile) override {
    windows_->Reopen(id, profile, PageMove());
  }

  void RestoreClosed(const std::string& id,
                     RestoreClosedCallback callback) override {
    std::optional<DeskWindows::ClosedWindow> closed = windows_->TakeClosed(id);
    if (!closed.has_value()) {
      std::move(callback).Run(std::nullopt);
      return;
    }
    // A profile still loading would block the UI thread on the disk, so the
    // window waits for it, as Open's does.
    const std::string profile = closed->profile;
    BrowserProfileRegistry::Get().WhenLoaded(
        *Profile::FromBrowserContext(render_frame_host().GetBrowserContext())
             ->GetOriginalProfile(),
        profile,
        base::BindOnce(&BrowserWindowsService::RestoreLoaded,
                       weak_factory_.GetWeakPtr(), std::move(*closed),
                       std::move(callback)));
  }

  void RestoreLoaded(const DeskWindows::ClosedWindow& closed,
                     RestoreClosedCallback callback) {
    std::move(callback).Run(windows_->Restore(closed));
  }

  void ProfileFor(const GURL& url, ProfileForCallback callback) override {
    std::move(callback).Run(
        ProfileForUrl(BrowserProfileRegistry::Get().profiles(), url));
  }

  void SiteFor(const GURL& url, SiteForCallback callback) override {
    const std::string* site =
        SiteForUrl(BrowserProfileRegistry::Get().profiles(), url);
    std::move(callback).Run(site == nullptr ? std::nullopt
                                            : std::optional(*site));
  }

  void PinSite(const std::string& site,
               const std::string& profile,
               PinSiteCallback callback) override {
    const base::expected<void, std::string> pinned =
        BrowserProfileRegistry::Get().PinSite(
            *Profile::FromBrowserContext(
                 render_frame_host().GetBrowserContext())
                 ->GetOriginalProfile(),
            site, profile);
    std::move(callback).Run(pinned.has_value() ? std::string()
                                               : pinned.error());
  }

  void SetExtensionEnabled(const std::string& profile,
                           const std::string& id,
                           bool enabled,
                           SetExtensionEnabledCallback callback) override {
    LOG(INFO) << "domicile: the shell switches " << id
              << (enabled ? " on" : " off") << " in browser profile "
              << profile << ".";
    const base::expected<void, std::string> done =
        BrowserProfileRegistry::Get().SetExtensionEnabled(
            *Profile::FromBrowserContext(
                 render_frame_host().GetBrowserContext())
                 ->GetOriginalProfile(),
            profile, id, enabled);
    std::move(callback).Run(done.has_value() ? std::string() : done.error());
  }

  // DeskWindows::Observer:
  void OnWindowsChanged() override {
    if (client_.is_bound()) {
      client_->WindowsChanged(windows_->List());
    }
  }
  void OnMemoryShort(const std::vector<std::string>& ids,
                     base::OnceCallback<void(bool)> handled) override {
    if (client_.is_bound()) {
      // A document that goes first may have been a listener's, so nothing is
      // unloaded until the next check.
      client_->MemoryShort(ids, mojo::WrapCallbackWithDefaultInvokeIfNotRun(
                                    std::move(handled), true));
    } else {
      std::move(handled).Run(false);
    }
  }

  // BrowserProfileRegistry::Observer:
  void OnBrowserProfilesChanged() override {
    if (!client_.is_bound()) {
      return;
    }
    BrowserProfileRegistry& registry = BrowserProfileRegistry::Get();
    const BrowserProfiles& profiles = registry.profiles();
    std::vector<mojom::BrowserProfilePtr> listed;
    for (const BrowserProfile& profile : profiles.profiles) {
      std::vector<mojom::BrowserProfileExtensionPtr> extensions;
      for (const BrowserProfileRegistry::ExtensionSwitch& extension :
           registry.ExtensionSwitchesOf(profile.id)) {
        extensions.push_back(mojom::BrowserProfileExtension::New(
            extension.id, extension.enabled, extension.locked));
      }
      listed.push_back(mojom::BrowserProfile::New(
          profile.id, profile.name, profile.color, profile.is_private,
          std::vector<std::string>(), std::vector<std::string>(),
          std::move(extensions)));
    }
    for (const auto& [site, id] : profiles.sites) {
      auto profile = std::ranges::find(profiles.profiles, id,
                                       &BrowserProfile::id);
      CHECK(profile != profiles.profiles.end())
          << "site " << site << " routes to profile " << id
          << ", which the desk does not have";
      mojom::BrowserProfilePtr& entry =
          listed[profile - profiles.profiles.begin()];
      (registry.IsConfigSite(site) ? entry->config_sites : entry->pinned_sites)
          .push_back(site);
    }
    client_->ProfilesChanged(std::move(listed), profiles.default_profile,
                             profiles.default_private_profile);
  }

  // Owned by the profile, which outlives every document in it.
  const raw_ptr<DeskWindows> windows_;
  mojo::Remote<mojom::BrowserWindowsClient> client_;
  base::WeakPtrFactory<BrowserWindowsService> weak_factory_{this};
};

// Browser window `id`'s page in the shell's profile, for a capture of it
// alone. nullopt when there is no shell, no such window, or no page drawn.
//
// The page counts as captured while the target's `drawing` is held, so it
// keeps drawing, and tells its page it is visible, as a captured tab does in
// Chrome. The list says so meanwhile, so the shell keeps a window it hides
// laid out: a page with no layout box draws nothing.
std::optional<BrowserWindowCaptureTarget> CaptureTargetOf(
    const std::string& id) {
  content::WebContents* shell = ShellContentsIn(nullptr);
  if (shell == nullptr) {
    return std::nullopt;
  }
  DeskWindows& windows =
      DeskWindows::For(Profile::FromBrowserContext(shell->GetBrowserContext()));
  WebViewGuest* guest = windows.Find(id);
  if (guest == nullptr) {
    return std::nullopt;
  }
  content::RenderWidgetHostView* view =
      guest->contents().GetRenderWidgetHostView();
  if (view == nullptr) {
    return std::nullopt;
  }
  std::optional<BrowserWindowCaptureTarget> target =
      BrowserWindowCaptureTargetOf(
          view->GetRenderWidgetHost()->GetFrameSinkId(),
          view->GetViewBounds().size(), view->GetDeviceScaleFactor());
  if (target.has_value()) {
    // Both end with the capture: the runners run as the callback holding
    // them goes.
    target->drawing = base::ScopedClosureRunner(base::BindOnce(
        [](base::ScopedClosureRunner drawing,
           base::ScopedClosureRunner listed) {},
        guest->contents().IncrementCapturerCount(
            /*capture_size=*/gfx::Size(), /*stay_hidden=*/false,
            /*stay_awake=*/true, /*is_activity=*/false),
        windows.Capture(id)));
  }
  return target;
}

// The id of the browser window whose page showed non-persistent notification
// `notification_id`, for Chrome's notification bridge to tell the desktop.
// Empty when there is no shell, or no browser window's page showed it: the
// shell's own, or one from a page already gone.
std::string NotificationWindowOf(const std::string& notification_id) {
  content::WebContents* page =
      content::NotificationEventDispatcher::GetInstance()
          ->GetNonPersistentNotificationWebContents(notification_id);
  content::WebContents* shell = ShellContentsIn(nullptr);
  if (page == nullptr || shell == nullptr) {
    return std::string();
  }
  return DeskWindows::For(
             Profile::FromBrowserContext(shell->GetBrowserContext()))
      .IdOf(*page);
}

// DeskOpener on the desk's windows.
class Opener final : public DeskOpener {
 public:
  std::unique_ptr<content::WebContents> MakeSignIn(
      content::BrowserContext& context) override {
    return DeskWindows::For(&HomeOf(context)).MakeSignIn(context);
  }

  void ShowSignIn(std::unique_ptr<content::WebContents> page,
                  const GURL& url,
                  const gfx::Size& size) override {
    // A sign-in page's usual popup size.
    constexpr gfx::Size kSignInSize(500, 700);
    DeskWindows& windows =
        DeskWindows::For(&HomeOf(*page->GetBrowserContext()));
    windows.ShowSignIn(std::move(page), url,
                       size.IsEmpty() ? kSignInSize : size);
  }

  void CloseSignIn(content::WebContents& page) override {
    // Runs as the page's profile is destroyed too, after the home profile when
    // the engine exits.
    DeskWindows* windows =
        DeskWindows::Existing(&HomeOf(*page.GetBrowserContext()));
    if (windows == nullptr) {
      return;
    }
    const std::string id = windows->IdOf(page);
    if (!id.empty()) {
      windows->Close(id);
    }
  }

 private:
  // Whose windows a page in `context` is among, as for Host's Windows.
  static Profile& HomeOf(content::BrowserContext& context) {
    return BrowserProfileRegistry::Get().HomeOf(context);
  }
};

}  // namespace

void StartBrowserWindows() {
  static base::NoDestructor<Host> host;
  WebViewGuest::SetBrowserWindowHost(host.get());
  static base::NoDestructor<Opener> opener;
  DeskOpener::Set(opener.get());
  SetBrowserWindowCaptureTargetFinder(base::BindRepeating(&CaptureTargetOf));
  SetNotificationWindowFinder(base::BindRepeating(&NotificationWindowOf));
}

void WhenBrowserWindowCanOpen(const GURL& url,
                              const std::string& profile,
                              base::OnceClosure ready) {
  content::WebContents* shell = ShellContentsIn(nullptr);
  if (shell == nullptr) {
    std::move(ready).Run();
    return;
  }
  BrowserProfileRegistry& registry = BrowserProfileRegistry::Get();
  registry.WhenLoaded(
      *Profile::FromBrowserContext(shell->GetBrowserContext())
           ->GetOriginalProfile(),
      profile.empty() ? ProfileForUrl(registry.profiles(), url) : profile,
      std::move(ready));
}

std::optional<std::string> OpenBrowserWindow(const GURL& url,
                                             const std::string& profile,
                                             const std::string& agent) {
  content::WebContents* shell = ShellContentsIn(nullptr);
  if (shell == nullptr) {
    return std::nullopt;
  }
  WebViewGuest* made =
      DeskWindows::For(Profile::FromBrowserContext(shell->GetBrowserContext()))
          .Open(url, /*private_browsing=*/false,
                profile.empty()
                    ? ProfileForUrl(BrowserProfileRegistry::Get().profiles(),
                                    url)
                    : profile,
                /*partition=*/std::nullopt, agent);
  if (made == nullptr) {
    return std::nullopt;
  }
  if (!agent.empty()) {
    VLOG(1) << "domicile: opened browser window " << made->window_id()
            << " for " << agent;
  }
  return made->window_id();
}

std::optional<std::string> OpenAppWindow(const GURL& url,
                                         const std::string& app_id,
                                         mojom::AppReuse reuse,
                                         const std::string& profile) {
  content::WebContents* shell = ShellContentsIn(nullptr);
  if (shell == nullptr) {
    return std::nullopt;
  }
  return DeskWindows::For(
             Profile::FromBrowserContext(shell->GetBrowserContext()))
      .OpenApp(url, app_id, reuse,
               profile.empty()
                   ? ProfileForUrl(BrowserProfileRegistry::Get().profiles(),
                                   url)
                   : profile);
}

bool OpenAppModuleWindow(const GURL& url, const std::string& app_host) {
  content::WebContents* shell = ShellContentsIn(nullptr);
  if (shell == nullptr) {
    return false;
  }
  return DeskWindows::For(
             Profile::FromBrowserContext(shell->GetBrowserContext()))
      .OpenAppModule(url, app_host);
}

namespace {

// The desk's windows in the shell's profile, or null while there is no shell.
DeskWindows* ShellDeskWindows() {
  content::WebContents* shell = ShellContentsIn(nullptr);
  if (shell == nullptr) {
    return nullptr;
  }
  return &DeskWindows::For(
      Profile::FromBrowserContext(shell->GetBrowserContext()));
}

}  // namespace

bool AShellCanOwnElectronWindows() {
  return ShellDeskWindows() != nullptr;
}

std::optional<std::string> AdoptElectronWindow(
    std::unique_ptr<ElectronHeldPage> held,
    ElectronWindowPage page) {
  DeskWindows* windows = ShellDeskWindows();
  if (windows == nullptr) {
    return std::nullopt;
  }
  // Every held page is one AskTheApp made.
  return windows->AdoptElectron(static_cast<HeldPage&>(*held).Take(),
                                std::move(page));
}

std::optional<std::string> OpenElectronWindow(
    const GURL& url,
    const std::optional<ElectronHistory>& history,
    const WebViewPartition& partition,
    bool view,
    ElectronWindowPage page) {
  DeskWindows* windows = ShellDeskWindows();
  if (windows == nullptr) {
    return std::nullopt;
  }
  return windows->OpenElectron(url, history, partition, view, std::move(page));
}

void SetElectronTitle(const std::string& id, const std::string& title) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->SetTitle(id, title);
  }
}

void SetElectronHidden(const std::string& id, bool hidden) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->SetHidden(id, hidden);
  }
}

void SetElectronWindowState(const std::string& id, ElectronWindowState state) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->SetWindowState(id, state);
  }
}

void SetElectronUrgent(const std::string& id, bool urgent) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->SetUrgent(id, urgent);
  }
}

void SetElectronIgnoresPointer(const std::string& id, bool ignores) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->SetIgnoresPointer(id, ignores);
  }
}

void SetElectronShape(const std::string& id,
                      const std::vector<ElectronShapeRect>& rects) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->SetShape(id, rects);
  }
}

void SetElectronViews(const std::string& id,
                      std::vector<ElectronDeskView> views) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->SetViews(id, std::move(views));
  }
}

void SetElectronMenuBar(const std::string& id, ElectronDeskMenuBar bar) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->SetMenuBar(id, std::move(bar));
  }
}

void ShowElectronPopupMenu(const std::string& id,
                           ElectronDeskPopupMenu menu,
                           base::OnceCallback<void(int)> closed) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->ShowPopupMenu(id, std::move(menu), std::move(closed));
  } else {
    std::move(closed).Run(0);
  }
}

void CloseElectronPopupMenu(const std::string& id) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->ClosePopupMenu(id);
  }
}

void ShowElectronMessageBox(const std::string& id,
                            ElectronDeskMessageBox box,
                            base::OnceCallback<void(int, bool)> answered) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->ShowMessageBox(id, std::move(box), std::move(answered));
  } else {
    std::move(answered).Run(box.cancel_id, false);
  }
}

ElectronPage* ElectronPageOf(const std::string& id) {
  DeskWindows* windows = ShellDeskWindows();
  WebViewGuest* guest = windows == nullptr ? nullptr : windows->Find(id);
  if (guest == nullptr) {
    LOG(WARNING) << "domicile: asked to message browser window " << id
                 << ", which is not open.";
    return nullptr;
  }
  return ElectronPage::FromWebContents(&guest->contents());
}

void SetBrowserWindowUserAgent(const std::string& id,
                               const std::string& user_agent) {
  DeskWindows* windows = ShellDeskWindows();
  WebViewGuest* guest = windows == nullptr ? nullptr : windows->Find(id);
  if (guest == nullptr) {
    LOG(WARNING) << "domicile: asked to set the user agent of browser window "
                 << id << ", which is not open.";
  } else {
    UseUserAgent(guest->contents(), user_agent);
  }
}

void LoadBrowserWindow(const std::string& id, const GURL& url) {
  DeskWindows* windows = ShellDeskWindows();
  WebViewGuest* guest = windows == nullptr ? nullptr : windows->Find(id);
  if (guest == nullptr) {
    LOG(WARNING) << "domicile: asked to load browser window " << id
                 << ", which is not open.";
  } else {
    guest->Navigate(url);
  }
}

content::WebContents* BrowserWindowContents(const std::string& id) {
  DeskWindows* windows = ShellDeskWindows();
  WebViewGuest* guest = windows == nullptr ? nullptr : windows->Find(id);
  return guest == nullptr ? nullptr : &guest->contents();
}

void ListMovedBrowserWindow(const content::WebContents& page) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->Moved(page);
  }
}

base::ScopedClosureRunner CaptureBrowserWindow(const std::string& id) {
  DeskWindows* windows = ShellDeskWindows();
  return windows == nullptr ? base::ScopedClosureRunner()
                            : windows->Capture(id);
}

content::WebContents* AnElectronWindowIn(content::BrowserContext& context) {
  DeskWindows* windows = ShellDeskWindows();
  if (windows == nullptr) {
    return nullptr;
  }
  for (const auto& [id, page] : windows->Pages()) {
    if (ElectronPage::FromWebContents(page) != nullptr &&
        page->GetBrowserContext() == &context) {
      return page;
    }
  }
  return nullptr;
}

content::WebContents* OpenWindowForWorker(content::SiteInstance& worker,
                                          const content::OpenURLParams& asked) {
  DeskWindows* windows = ShellDeskWindows();
  if (windows == nullptr) {
    LOG(WARNING) << "domicile: refused a service worker's new window: no "
                    "shell to draw it.";
    return nullptr;
  }
  content::BrowserContext& context = *worker.GetBrowserContext();
  const content::StoragePartitionConfig& storage =
      context.GetStoragePartition(&worker)->GetConfig();
  std::optional<WebViewPartition> partition;
  if (!storage.is_default()) {
    if (storage.partition_domain() != kWebViewPartitionDomain) {
      LOG(WARNING) << "domicile: refused a service worker's new window: it is "
                      "in Chrome's own partition "
                   << storage << ", which no window can be in.";
      return nullptr;
    }
    partition = WebViewPartition{.name = storage.partition_name(),
                                 .persist = !storage.in_memory()};
  }
  WebViewGuest* made = windows->OpenForWorker(
      context, asked.url, BrowserProfileRegistry::Get().IdOf(context),
      partition, LoadSource(asked.initiator_origin, asked.referrer));
  if (made == nullptr) {
    return nullptr;
  }
  // The worker window guard greps for this.
  LOG(INFO) << "domicile: opened browser window " << made->window_id()
            << " for a service worker.";
  return &made->contents();
}

std::string BrowserWindowOfPage(content::WebContents* page) {
  DeskWindows* windows = ShellDeskWindows();
  if (windows == nullptr) {
    return std::string();
  }
  for (content::WebContents* at = page; at != nullptr;
       at = at->GetOuterWebContents()) {
    if (std::string id = windows->WindowOf(*at); !id.empty()) {
      return id;
    }
  }
  return std::string();
}

std::vector<BrowserWindowState> BrowserWindowStates() {
  DeskWindows* windows = ShellDeskWindows();
  if (windows == nullptr) {
    return {};
  }
  content::WebContents* shell = ShellContentsIn(nullptr);
  content::WebContents* users = content::DomicileUsersFocusedPage(shell);
  const std::string focused = users == nullptr || users == shell
                                  ? std::string()
                                  : BrowserWindowOfPage(users);
  std::vector<BrowserWindowState> states;
  for (const auto& [id, page] : windows->Pages()) {
    BrowserWindowState state{
        .id = id, .focused = id == focused, .pid = RendererPidOf(*page)};
    // A page the shell doesn't draw has no size of its own.
    content::RenderWidgetHostView* view = page->GetRenderWidgetHostView();
    if (page->GetOuterWebContents() != nullptr && view != nullptr) {
      state.size = view->GetViewBounds().size();
    }
    states.push_back(std::move(state));
  }
  return states;
}

void FocusBrowserWindow(const std::string& id) {
  DeskWindows* windows = ShellDeskWindows();
  WebViewGuest* guest = windows == nullptr ? nullptr : windows->Find(id);
  if (guest == nullptr) {
    LOG(WARNING) << "domicile: asked to focus browser window " << id
                 << ", which is not open.";
  } else {
    guest->RequestFocus();
  }
}

void AskToCloseBrowserWindow(const std::string& id) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->AskToClose(id);
  }
}

void UserAskedToCloseBrowserWindow(const std::string& id) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->UserAskedToClose(id);
  }
}

void CloseBrowserWindow(const std::string& id) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->Close(id);
  }
}

void UnloadBrowserWindowsForExit(base::OnceClosure unloaded) {
  if (DeskWindows* windows = ShellDeskWindows()) {
    windows->UnloadForExit(std::move(unloaded));
  } else {
    std::move(unloaded).Run();
  }
}

base::CallbackListSubscription WatchBrowserWindowLoads(
    base::RepeatingCallback<void(const std::string& id)> loaded) {
  return BrowserWindowLoads().Add(std::move(loaded));
}

base::CallbackListSubscription WatchBrowserWindowDomReadies(
    base::RepeatingCallback<void(const std::string& id)> ready) {
  return BrowserWindowDomReadies().Add(std::move(ready));
}

content::WebContents* DeskShellContents() {
  return ShellContentsIn(nullptr);
}

content::BrowserContext* DeskShellContext() {
  content::BrowserContext* context = nullptr;
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&context](BrowserWindowInterface* browser) {
        tabs::TabInterface* tab = browser->GetActiveTabInterface();
        // The visible URL is the committed one, or the one a first page is
        // opening.
        if (tab != nullptr &&
            tab->GetContents()->GetVisibleURL().SchemeIs(kDomicileScheme)) {
          context = tab->GetContents()->GetBrowserContext();
          return false;
        }
        return true;
      },
      BrowserCollection::Order::kCreation);
  return context;
}

std::vector<PointerOverWindow> BrowserWindowsAt(const gfx::PointF& at) {
  content::WebContents* shell = ShellContentsIn(nullptr);
  if (shell == nullptr) {
    return {};
  }
  content::RenderWidgetHostView* page = shell->GetRenderWidgetHostView();
  if (page == nullptr) {
    return {};
  }
  const gfx::PointF on_screen =
      at + gfx::Vector2dF(page->GetViewBounds().OffsetFromOrigin());
  return DeskWindows::For(
             Profile::FromBrowserContext(shell->GetBrowserContext()))
      .At(on_screen);
}

namespace {

// The world FindShellPrivateAreas reads the shell's page in: Chrome's internal
// one, ISOLATED_WORLD_ID_CHROME_INTERNAL, which no page script reaches.
constexpr int32_t kChromeInternalWorld =
    content::ISOLATED_WORLD_ID_CONTENT_END + 1;

// How long the shell's page has to say what it marks private.
constexpr base::TimeDelta kPrivateAreasPatience = base::Seconds(10);

}  // namespace

void FindShellPrivateAreas(
    base::OnceCallback<void(
        base::expected<std::vector<gfx::Rect>, std::string> areas)> found) {
  CHECK_CURRENTLY_ON(content::BrowserThread::UI);
  content::WebContents* shell = ShellContentsIn(nullptr);
  if (shell == nullptr) {
    std::move(found).Run(std::vector<gfx::Rect>());
    return;
  }
  content::RenderWidgetHostView* page = shell->GetRenderWidgetHostView();
  if (page == nullptr) {
    std::move(found).Run(base::unexpected(
        "the shell's page has no view, so where it draws private pages is "
        "unknown"));
    return;
  }
  // Each widget of a private page the desk shows: the page, its frames in
  // processes of their own, and its popups, such as a <select>'s list. As
  // BrowserWindowsAt finds a point's: its view's bounds on screen, less the
  // shell page's.
  const gfx::Vector2d shell_origin = page->GetViewBounds().OffsetFromOrigin();
  std::vector<gfx::Rect> areas;
  std::unique_ptr<content::RenderWidgetHostIterator> widgets =
      content::RenderWidgetHost::GetRenderWidgetHosts();
  while (content::RenderWidgetHost* widget = widgets->GetNextHost()) {
    content::WebContents* owner = content::DomicilePageOfWidget(widget);
    content::RenderWidgetHostView* view = widget->GetView();
    if (owner == nullptr || !owner->GetBrowserContext()->IsOffTheRecord() ||
        view == nullptr || !view->IsShowing() ||
        view->GetViewBounds().IsEmpty()) {
      continue;
    }
    areas.push_back(view->GetViewBounds() - shell_origin);
  }
  VLOG(1) << "domicile: " << areas.size()
          << " widgets of private pages are drawn; asking the shell what "
             "else it marks private";
  // A shell page that goes before it answers, or hangs, is refused, so a
  // screenshot that asked is not taken.
  base::OnceCallback<void(base::Value)> answer = base::BindOnce(
      [](std::vector<gfx::Rect> areas,
         base::OnceCallback<void(
             base::expected<std::vector<gfx::Rect>, std::string>)> found,
         base::Value said) {
        base::expected<std::vector<gfx::Rect>, std::string> marked =
            MarkedPrivateAreas(said);
        if (!marked.has_value()) {
          LOG(WARNING) << "domicile: " << marked.error();
          std::move(found).Run(base::unexpected(marked.error()));
          return;
        }
        VLOG(1) << "domicile: the shell marks " << marked->size()
                << " areas private";
        areas.insert(areas.end(), marked->begin(), marked->end());
        std::move(found).Run(std::move(areas));
      },
      std::move(areas), std::move(found));
  shell->GetPrimaryMainFrame()->ExecuteJavaScriptInIsolatedWorld(
      kMarkedPrivateScript,
      mojo::WrapCallbackWithDefaultInvokeIfNotRun(
          OrNoneAfter(kPrivateAreasPatience, std::move(answer)),
          base::Value()),
      kChromeInternalWorld);
}

void BindBrowserWindows(content::RenderFrameHost* frame,
                        mojo::PendingReceiver<mojom::BrowserWindows> receiver) {
  // Owns itself and dies with the document, like every DocumentService.
  base::MakeSelfDeleting<BrowserWindowsService>(*frame, std::move(receiver));
}

}  // namespace domicile
