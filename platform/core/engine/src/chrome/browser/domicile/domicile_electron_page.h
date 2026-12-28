// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef CHROME_BROWSER_DOMICILE_DOMICILE_ELECTRON_PAGE_H_
#define CHROME_BROWSER_DOMICILE_DOMICILE_ELECTRON_PAGE_H_

#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "components/domicile/browser/electron_app.h"
#include "components/domicile/browser/electron_protocol.h"
#include "components/domicile/mojom/electron_frame.mojom.h"
#include "content/public/browser/download_manager.h"
#include "content/public/browser/weak_document_ptr.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "mojo/public/cpp/bindings/associated_remote.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size.h"

namespace base {
class CommandLine;
}

class GURL;

namespace blink {
class WebInputEvent;
}

namespace blink::web_pref {
struct WebPreferences;
}

namespace content {
struct FocusedNodeDetails;
class RenderFrameHost;
class RenderProcessHost;
class SiteInstance;
}  // namespace content

namespace network::mojom {
class URLLoaderFactoryParams;
}

namespace domicile {

class WebViewGuest;

// An Electron app window's page, in the browser: sends its preload to the
// main frame before each navigation commits, and carries its ipcRenderer to
// the app and the app's webContents.send to it. The renderer half is
// components/domicile/renderer/electron_preload.h.
class ElectronPage final : public content::WebContentsObserver,
                           public content::WebContentsUserData<ElectronPage>,
                           public content::DownloadManager::Observer {
 public:
  ElectronPage(const ElectronPage&) = delete;
  ElectronPage& operator=(const ElectronPage&) = delete;
  ~ElectronPage() override;

  // Makes `contents` an Electron window's page whose documents run `preload`,
  // in a world of its own with `context_isolation` and in the page's without,
  // with `arguments` in its process.argv, make `calls` and load through
  // `session`. Before its first navigation, so
  // a `node` page's first renderer starts as one. A `node` page has Node.js,
  // as a window that isn't sandboxed has in Electron, and its preload is a
  // file, `node->preloads`, rather than `preload`. Without `web_security` it
  // isn't held to the same-origin policy.
  static void Attach(content::WebContents& contents,
                     std::string preload,
                     bool context_isolation,
                     std::vector<std::string> arguments,
                     std::optional<ElectronNode> node,
                     ElectronPageCalls calls,
                     base::WeakPtr<ElectronSession> session,
                     bool web_security);

  // `contents`'s preferences when it is an Electron window's page, as
  // Electron has them: a page from a file reads the app's other files and the
  // network's answers, and one without `web_security` any origin's. From
  // ChromeContentBrowserClient::OverrideWebPreferences.
  static void OverrideWebPreferences(content::WebContents& contents,
                                     blink::web_pref::WebPreferences& prefs);

  // Lets an Electron window's page reach this machine and its network through
  // `params`, and one without `web_security` read what its requests answer,
  // whatever their origin. From
  // ChromeContentBrowserClient::OverrideURLLoaderFactoryParams.
  static void OverrideURLLoaderFactoryParams(
      network::mojom::URLLoaderFactoryParams& params);

  // `frame`, a main frame, navigates into `site_instance`. When `frame` is a
  // Node page's, the renderer the navigation goes to is to start for Node:
  // marked now, or, when `site_instance` has none yet, as it gets one. Before
  // that renderer starts, from
  // ChromeContentBrowserClient::MainFrameNavigatesInto.
  static void MainFrameNavigatesInto(content::RenderFrameHost& frame,
                                     content::SiteInstance& site_instance);

  // `site_instance` got its renderer, which is to start for Node when a Node
  // page's navigation goes into it. From
  // ChromeContentBrowserClient::SiteInstanceGotProcessAndSite.
  static void SiteInstanceGotProcess(content::SiteInstance& site_instance);

  // Whether a Node page's navigation to `site_url` waits for its renderer:
  // it takes no spare, which started sandboxed. From
  // ChromeContentBrowserClient::ShouldUseSpareRenderProcessHost.
  static bool RefusesSpareRenderer(const GURL& site_url);

  // Whether `host` may take a navigation to `site_url`: a Node page's takes
  // only a renderer marked for Node, never one that started sandboxed. From
  // ChromeContentBrowserClient::IsSuitableHost.
  static bool IsSuitableHost(content::RenderProcessHost& host,
                             const GURL& site_url);

  // Starts `host` for Node.js when it is to run a Node page: unsandboxed and
  // without the zygote, as Electron starts such a renderer, marked for the
  // renderer to start Node. As it is about to launch, from
  // ChromeContentBrowserClient::AppendExtraCommandLineSwitches.
  static void AppendRendererSwitches(content::RenderProcessHost& host,
                                     base::CommandLine& command_line);

  // Whether `host` was started for a Node page.
  static bool IsNodeRenderer(content::RenderProcessHost& host);

  // Whether `host` is for a Node page, started or about to be: such a
  // renderer is its page's alone, from
  // ChromeContentBrowserClient::MayReuseHost.
  static bool IsForNode(content::RenderProcessHost& host);

  // The session `contents` loads through when it is an Electron window's
  // page and its app still runs; otherwise null.
  static base::WeakPtr<ElectronSession> SessionOf(
      content::WebContents& contents);

  // The app's IPC to the page, each dropped while no document with the
  // preload is up, as nothing in the page could hear it. webContents.send:
  void Deliver(const std::string& channel, const std::string& args_json);
  // webContents.postMessage:
  void DeliverPost(const std::string& channel,
                   const std::string& message_json,
                   const std::vector<std::string>& ports);
  // webContents.executeJavaScript, in the document now up: `done` runs once,
  // with what the code gave or why it gave nothing.
  void ExecuteJavaScript(
      const std::string& code,
      bool user_gesture,
      base::OnceCallback<void(base::expected<base::Value, std::string>)> done);
  // The user clicked entry `command` of the window's menu bar.
  void MenuClicked(int command);
  // The shell made the window `state`. The app hears only a change.
  void WindowStateChanged(ElectronWindowState state);
  // The user asked to close the window: the app decides.
  void CloseAsked();
  // navigationHistory.goToIndex: shows entry `index`, as the app last heard
  // the history. An index the history no longer has does nothing, as in
  // Electron.
  void GoToIndex(int index);
  // navigationHistory.clear: forgets every entry but the one shown.
  void ClearHistory();
  // navigationHistory.removeEntryAtIndex: forgets entry `index`. One the
  // history no longer has, or shows, stays, which the log says.
  void RemoveHistoryEntry(int index);
  // Has `guest`, whose page this is, ask the app before the page navigates
  // itself or redirects, and when its `beforeunload` asks to stay.
  void DecideFor(WebViewGuest& guest);
  // Has `guest`, whose page this is, tell the app the size of the page's box
  // while the page has no renderer, and so no view to have a size.
  void HearSizesFrom(WebViewGuest& guest);
  // webContents.undo and the rest of the Edit menu, at EditedFrame's
  // selection whether or not the page has focus.
  void Edit(ElectronEditCommand command);
  // webContents.replace and replaceMisspelling, as Edit.
  void Replace(const std::string& text, bool misspelling);
  // webContents.findInPage. Its last answer reaches the app as `found`.
  void FindInPage(const ElectronFindInPage& find);
  // webContents.stopFindInPage.
  void StopFindInPage(ElectronStopFindAction action);
  // Where the user last pressed in the page, with the pointer or a touch, in
  // its widget's pixels from the top left; nothing before the first press.
  // Menu.popup puts a menu there when the app says nowhere.
  std::optional<gfx::Point> last_press() const { return last_press_; }
  // The document now up, for the app's calls on it; null before the first
  // commits.
  mojom::ElectronFrame* frame() {
    return frame_.is_bound() ? frame_.get() : nullptr;
  }
  // What the page calls the app with.
  const ElectronPageCalls& calls() const { return calls_; }

  // A message on a port, and the main process closing one:
  void DeliverToPort(const std::string& port, const std::string& data_json);
  void ClosePort(const std::string& port);

  // content::WebContentsObserver:
  void ReadyToCommitNavigation(content::NavigationHandle* navigation) override;
  // Each tells the app of the page's frames: Electron's did-start-navigation,
  // did-redirect-navigation, did-navigate and kin, did-fail-load and
  // frame-created. Only the shown page's frames, not a prerendering page's.
  void DidStartNavigation(content::NavigationHandle* navigation) override;
  void DidRedirectNavigation(content::NavigationHandle* navigation) override;
  void DidFinishNavigation(content::NavigationHandle* navigation) override;
  void DidFailLoad(content::RenderFrameHost* frame,
                   const GURL& url,
                   int error_code) override;
  void RenderFrameCreated(content::RenderFrameHost* frame) override;
  // Each tells the app the page's new size, for getContentBounds and
  // "resize". All of them: which one fires for a guest's page is Chromium's,
  // and a size heard twice is sent once. A page the shell sized before its
  // document's widget was made hears no resize, so a new page and a finished
  // load report the size too.
  void PrimaryMainFrameWasResized(bool width_changed) override;
  void FrameSizeChanged(content::RenderFrameHost* frame,
                        const gfx::Size& frame_size) override;
  void PrimaryPageChanged(content::Page& page) override;
  void DidFinishLoad(content::RenderFrameHost* frame, const GURL& url) override;
  // Each may change what the app hears of the page's state.
  void NavigationEntryCommitted(
      const content::LoadCommittedDetails& details) override;
  void NavigationListPruned(
      const content::PrunedDetails& pruned_details) override;
  void NavigationEntriesDeleted() override;
  void NavigationEntryChanged(
      const content::EntryChangedDetails& change_details) override;
  void DidGetUserInteraction(const blink::WebInputEvent& event) override;
  void DidStartLoading() override;
  void DidStopLoading() override;
  void OnWebContentsFocused(
      content::RenderWidgetHost* render_widget_host) override;
  void OnFocusChangedInPage(
      const content::FocusedNodeDetails& details) override;
  void OnWebContentsLostFocus(
      content::RenderWidgetHost* render_widget_host) override;
  void DidReceiveFindReply(int request_id,
                           int number_of_matches,
                           const gfx::Rect& selection_rect,
                           int active_match_ordinal,
                           bool final_update) override;
  void PrimaryMainFrameRenderProcessGone(
      base::TerminationStatus status) override;

  // content::DownloadManager::Observer: marks the page's downloads as its
  // app's, for will-download.
  void OnDownloadCreated(content::DownloadManager* manager,
                         download::DownloadItem* item) override;
  void ManagerGoingDown(content::DownloadManager* manager) override;

 private:
  friend class content::WebContentsUserData<ElectronPage>;
  class Document;

  ElectronPage(content::WebContents* contents,
               std::string preload,
               bool context_isolation,
               std::vector<std::string> arguments,
               std::optional<ElectronNode> node,
               ElectronPageCalls calls,
               base::WeakPtr<ElectronSession> session,
               bool web_security);

  // The frame an edit from the app goes to: the one with focus, or, while
  // focus is outside the page (in the shell's menu the edit was chosen from),
  // the last one that had it, as in Electron, where a window's page keeps its
  // focused frame. The main frame before any had it.
  content::RenderFrameHost& EditedFrame();
  // Keeps the focused frame as `last_focused_`, if one has focus.
  void NoteFocusedFrame();
  // The page's arguments as a list, or nothing when JsonFrom gives nothing, or
  // after reporting the renderer when they are no list.
  std::optional<base::ListValue> ArgsFrom(const std::string& args_json);
  // The page's JSON, or nothing after logging why (ElectronPageJson).
  std::optional<base::Value> JsonFrom(const std::string& json);
  // Whether `port` names a port the page made, after reporting the renderer
  // when it does not.
  bool IsPagePort(const std::string& port);
  // Whether `port` names a port at all, after reporting the renderer when it
  // does not.
  bool IsPort(const std::string& port);

  // What a document sends the app, from its Document. `leaving` is that
  // document once another has replaced it.
  void Send(const std::string& channel,
            const std::string& args_json,
            std::optional<ElectronLeavingPage> leaving);
  void Invoke(const std::string& channel,
              const std::string& args_json,
              std::optional<ElectronLeavingPage> leaving,
              mojom::ElectronFrameHost::InvokeCallback callback);
  void SendSync(const std::string& channel,
                const std::string& args_json,
                std::optional<ElectronLeavingPage> leaving,
                mojom::ElectronFrameHost::SendSyncCallback callback);
  void Post(const std::string& channel,
            const std::string& message_json,
            const std::vector<std::string>& ports,
            std::optional<ElectronLeavingPage> leaving);
  void PostToPort(const std::string& port, const std::string& data_json);
  void PortClosed(const std::string& port);
  void PreloadFailed(const std::string& name,
                     const std::string& message,
                     const std::string& stack);

  // Whether a document has a preload, or Node, and so hears IPC.
  bool HasPreload() const;

  // The app's will-navigate and kin decide on `navigation`; `answered` runs
  // once, with yes for a navigation not in the shown page.
  void AskToNavigate(content::NavigationHandle& navigation,
                     bool redirect,
                     base::OnceCallback<void(bool proceed)> answered);
  // The app's will-prevent-unload decides whether the page leaves.
  void AskToUnload(base::OnceCallback<void(bool unload)> answered);

  const std::string preload_;
  // Whether `preload_` runs in a world of its own, not the page's.
  const bool context_isolation_;
  // webPreferences.additionalArguments, which the preload sees in
  // process.argv.
  const std::vector<std::string> arguments_;
  const std::optional<ElectronNode> node_;
  const ElectronPageCalls calls_;
  const base::WeakPtr<ElectronSession> session_;
  const bool web_security_;
  // The document that last committed, or is about to: its preload, IPC and
  // the app's scripts.
  mojo::AssociatedRemote<mojom::ElectronFrame> frame_;
  // Null for a document the preload does not run in.
  std::unique_ptr<Document> document_;
  // The document it replaced, until that one's renderer lets go of it.
  std::unique_ptr<Document> leaving_;
  // The size last told to the app, so a resize that changes nothing says
  // nothing.
  // Sends the page's view size to the app if it changed. `heard` names what
  // said so, for the log.
  void ReportSize(std::string_view heard);
  // The page's box is `size`, as its <webview> says while the page has no
  // renderer. A page with a view has that view's size.
  void ResizedWithoutRenderer(const gfx::Size& size);
  // Tells the app `size` if it changed.
  void SendSize(const gfx::Size& size);
  // Sends the page's state to the app if it changed.
  void ReportState();

  gfx::Size size_;
  // The state last told to the app; nothing before the first.
  std::optional<ElectronPageState> state_;
  // Whether the page has the keyboard focus, as Chromium last said.
  bool focused_ = false;
  // The document that last had focus: see EditedFrame.
  content::WeakDocumentPtr last_focused_;
  // What the shell last made the window; normal until it says otherwise.
  ElectronWindowState window_state_;
  // The app's searches still running, by Chromium's request ids, with what
  // their replies have said so far.
  base::flat_map<int, ElectronFindResult> finds_;
  // See last_press().
  std::optional<gfx::Point> last_press_;

  base::ScopedObservation<content::DownloadManager,
                          content::DownloadManager::Observer>
      download_manager_observation_{this};
  base::WeakPtrFactory<ElectronPage> weak_factory_{this};

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

}  // namespace domicile

#endif  // CHROME_BROWSER_DOMICILE_DOMICILE_ELECTRON_PAGE_H_
