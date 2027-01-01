// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_debug_pipe.h"

#include <map>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/containers/queue.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/functional/callback_helpers.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_view_util.h"
#include "base/task/bind_post_task.h"
#include "base/threading/sequence_bound.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "chrome/browser/domicile/domicile_agent_devtools.h"
#include "chrome/browser/domicile/domicile_agent_input.h"
#include "chrome/browser/domicile/domicile_browser_windows.h"
#include "chrome/browser/domicile/domicile_devtools.h"
#include "components/domicile/browser/debug_pipe_rules.h"
#include "components/domicile/browser/desk_lock.h"
#include "components/domicile/browser/shell_origin.h"
#include "components/domicile/browser/web_view_guest.h"
#include "components/domicile/common/domicile_scheme.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/browser_task_traits.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/devtools_agent_host.h"
#include "content/public/browser/devtools_agent_host_client.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/security_principal.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/web_contents.h"
#include "content/public/common/url_constants.h"
#include "extensions/common/constants.h"
#include "net/base/io_buffer.h"
#include "net/base/net_errors.h"
#include "net/socket/stream_socket.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size.h"
#include "url/gurl.h"
#include "url/origin.h"
#include "url/url_constants.h"

namespace domicile {
namespace {

constexpr int kReadBufferSize = 64 * 1024;

// The most either way holds at once: a line the script never ends, or answers
// it never reads. Past it the pipe closes. Files a script gives a page go
// through whole, so this is large.
constexpr size_t kMaxHeld = 256 * 1024 * 1024;

// How long a new page waits for the script to let it start. A script that hung
// would otherwise leave every page the user opens blank.
constexpr base::TimeDelta kPagePatience = base::Seconds(10);

// How messages from DevTools begin; it writes these first.
constexpr std::string_view kAnswerStart = "{\"id\":";
constexpr std::string_view kTargetEventStart = "{\"method\":\"Target.";
constexpr std::string_view kScreencastFrameStart =
    "{\"method\":\"Page.screencastFrame\"";

constexpr char kLocked[] = "the desktop is locked";

// Whose page this is, to a script.
enum class Whose {
  // A browser window's, and so the script's to drive.
  kWindow,
  // The shell's.
  kShell,
  // A browser window's too, but too new to be in it: DevTools attaches as a
  // page is made, before it loads anything.
  kNew,
  // A private window's, DevTools', an extension's, or no window's at all.
  kNobodys,
};

Whose WhosePage(content::WebContents* page) {
  if (page == nullptr || page->GetBrowserContext()->IsOffTheRecord()) {
    return Whose::kNobodys;
  }
  if (page == DeskShellContents()) {
    return Whose::kShell;
  }
  // The visible one too: DevTools names a page by it before it commits.
  const GURL& url = page->GetLastCommittedURL();
  for (const GURL& at : {url, page->GetVisibleURL()}) {
    if (at.SchemeIs(content::kChromeDevToolsScheme) ||
        at.SchemeIs(extensions::kExtensionScheme)) {
      return Whose::kNobodys;
    }
  }
  if (ShowsDevTools(*page)) {
    return Whose::kNobodys;
  }
  if (!BrowserWindowOfPage(page).empty()) {
    return Whose::kWindow;
  }
  // Only a browser window's page is a guest with a window's id.
  const WebViewGuest* guest = WebViewGuest::FromWebContents(page);
  return guest != nullptr && !guest->window_id().empty() &&
                 (url.is_empty() || url.IsAboutBlank())
             ? Whose::kNew
             : Whose::kNobodys;
}

// What DevTools says, parsed. A page's title or text may hold half a
// surrogate pair, which would fail a strict parse.
std::optional<base::DictValue> ReadDevTools(std::string_view text) {
  return base::JSONReader::ReadDict(text,
                                    base::JSON_REPLACE_INVALID_CHARACTERS);
}

// The id of the answer `text`; none if it is no answer.
std::optional<int> AnsweredId(std::string_view text) {
  if (!text.starts_with(kAnswerStart)) {
    return std::nullopt;
  }
  text.remove_prefix(kAnswerStart.size());
  int id = 0;
  return base::StringToInt(text.substr(0, text.find_first_of(",}")), &id)
             ? std::make_optional(id)
             : std::nullopt;
}

// The browser's half of a pipe, on the UI thread: a DevTools client on the
// browser itself, whose sessions are the desk's pages.
class DebuggedDesk : public content::DevToolsAgentHostClient {
 public:
  // `send` takes one message for the script; `closed` runs when DevTools lets
  // go of the client.
  DebuggedDesk(const DebugPipe& pipe,
               base::RepeatingCallback<void(std::string)> send,
               base::OnceClosure closed)
      : pipe_(pipe),
        send_(std::move(send)),
        closed_(std::move(closed)),
        browser_(content::DevToolsAgentHost::CreateForBrowser(
            /*tethering_task_runner=*/nullptr,
            content::DevToolsAgentHost::CreateServerSocketCallback())) {
    VLOG(1) << "domicile: a script for " << pipe_.agent
            << " drives the desk's pages"
            << (pipe_.shell ? ", the shell's too" : "");
    attached_ = browser_->AttachClient(this);
    if (!attached_) {
      LOG(ERROR) << "domicile: DevTools would not attach to the browser";
      LetGo();
    }
  }

  DebuggedDesk(const DebuggedDesk&) = delete;
  DebuggedDesk& operator=(const DebuggedDesk&) = delete;

  ~DebuggedDesk() override {
    if (attached_) {
      browser_->DetachClient(this);
    }
  }

  // Carries out one line from the script.
  void Receive(const std::string& line) {
    if (!attached_) {
      return;
    }
    base::expected<DebugMessage, std::string> message = ReadDebugMessage(line);
    if (!message.has_value()) {
      send_.Run(DebugLineError(message.error()));
      return;
    }
    if (base::expected<void, std::string> done = CarryOut(*message);
        !done.has_value()) {
      send_.Run(DebugError(message->id, message->session, done.error()));
    }
  }

  // content::DevToolsAgentHostClient:
  void DispatchProtocolMessage(content::DevToolsAgentHost* host,
                               base::span<const uint8_t> message) override {
    const std::string_view text = base::as_string_view(message);
    if (text.starts_with(kTargetEventStart)) {
      if (!NoteTargetEvent(text)) {
        LOG(ERROR) << "domicile: could not read what DevTools attached, so the "
                      "script for "
                   << pipe_.agent << " is let go";
        // The page would wait for a script that never heard of it. Letting go
        // starts it.
        LetGo();
        return;
      }
    } else if (TakesAnswer(text)) {
      return;
    } else if (DeskLock::IsLocked() &&
               text.starts_with(kScreencastFrameStart)) {
      DropFrame(text);
      return;
    }
    send_.Run(std::string(text));
  }

  void AgentHostClosed(content::DevToolsAgentHost* host) override {
    attached_ = false;
    LetGo();
  }

  bool MayAttachToURL(const GURL& url, bool is_webui) override {
    return !is_webui && !url.SchemeIs(content::kChromeDevToolsScheme) &&
           !url.SchemeIs(content::kChromeUIScheme) &&
           MayReach(url::Origin::Create(url));
  }

  bool MayAttachToRenderFrameHost(content::RenderFrameHost* frame) override {
    const content::SecurityPrincipal& principal =
        frame->GetSiteInstance()->GetSecurityPrincipal();
    const url::Origin& origin = frame->GetLastCommittedOrigin();
    // An extension's frame in a page is the extension's.
    if (frame->GetLastCommittedURL().SchemeIs(extensions::kExtensionScheme) ||
        principal.SchemeIs(extensions::kExtensionScheme)) {
      return false;
    }
    switch (WhosePage(content::WebContents::FromRenderFrameHost(frame))) {
      case Whose::kWindow:
      case Whose::kNew:
        // By the frame, not its address: an about:blank the shell or an app
        // module opened has its origin, and through its opener reaches it. A
        // file's page too, which a page's own history may go back to.
        return origin.scheme() != kDomicileScheme &&
               !principal.SchemeIs(kDomicileScheme) &&
               origin.scheme() != url::kFileScheme &&
               !principal.SchemeIs(url::kFileScheme);
      case Whose::kShell:
        return pipe_.shell && MayReach(origin);
      case Whose::kNobodys:
        return false;
    }
  }

  bool MayAttachToWorker(content::DevToolsAgentHost* worker) override {
    content::BrowserContext* context = worker->GetBrowserContext();
    if (context == nullptr || context->IsOffTheRecord()) {
      return false;
    }
    // A worker made from a blob is its page's origin's.
    const url::Origin origin = url::Origin::Create(worker->GetURL());
    return origin.scheme() != extensions::kExtensionScheme && MayReach(origin);
  }

  // Lets it attach to the browser, and so find the desk's pages. The rules
  // keep it from the rest.
  bool IsTrusted() override { return true; }
  // So a script gives a page's file input what it read itself, not a path.
  bool MayReadLocalFiles() override { return false; }
  bool MayWriteLocalFiles() override { return false; }
  bool AllowUnsafeOperations() override { return false; }

 private:
  // A page, frame or worker DevTools attached.
  struct Session {
    std::string target;
    // The session it was attached through; empty for the browser's.
    std::string parent;
    // Lets its page start once kPagePatience passes.
    base::OneShotTimer waiting;
    // Keeps its page running as if shown, from when a script first drives it.
    base::ScopedClosureRunner running;
  };

  // A message sent under an id of the pipe's own, whose answer it reads first.
  // The script picks its own ids and may use one twice, so none of them can
  // say which answer to check.
  struct Waited {
    std::string session;
    // The script's id for it; none for the pipe's own.
    std::optional<int> asked;
    // Lists the message's window as captured until it is answered.
    base::ScopedClosureRunner captured;
    // Whether the answer is the shell's picture, which a private window shown
    // meanwhile would be in.
    bool shells_picture = false;
  };

  // Has the connection close, which destroys this.
  void LetGo() {
    if (closed_) {
      std::move(closed_).Run();
    }
  }

  // Whether `origin` is neither a file nor part of the desk itself, or is the
  // shell when the script was given it. An app module is never a script's.
  bool MayReach(const url::Origin& origin) const {
    return (origin.scheme() != kDomicileScheme &&
            origin.scheme() != url::kFileScheme) ||
           (pipe_.shell && IsShellOrigin(origin));
  }

  // Carries out `message`, or says why not.
  base::expected<void, std::string> CarryOut(const DebugMessage& message) {
    if (DeskLock::IsLocked() && !PassesDeskLock(message)) {
      return base::unexpected(kLocked);
    }
    base::expected<DebugTarget, std::string> target = TargetOf(message.session);
    if (!target.has_value()) {
      return base::unexpected(std::move(target).error());
    }
    base::expected<DebugVerdict, std::string> verdict =
        JudgeDebugMessage(*target, message);
    if (!verdict.has_value()) {
      return base::unexpected(std::move(verdict).error());
    }
    switch (*verdict) {
      case DebugVerdict::kOpenWindow:
        return OpenWindow(message);
      case DebugVerdict::kNameWindow:
        return NameWindow(message);
      case DebugVerdict::kOpenHistoryEntry:
        if (!OpensAWebAddress(message)) {
          return base::unexpected(
              "Page.navigateToHistoryEntry goes to an entry of the page's that "
              "is an http, https or data address, or about:blank");
        }
        break;
      case DebugVerdict::kCloseWindow:
        if (!ClosesAWindow(message)) {
          return base::unexpected(
              "Target.closeTarget closes the page of a browser window that is "
              "open and not private");
        }
        break;
      case DebugVerdict::kSend:
        break;
    }
    if (*target == DebugTarget::kShell && SeesOrDrivesPrivate(message)) {
      DispatchUnlessPrivate(message);
      return base::ok();
    }
    if (*target == DebugTarget::kPage) {
      DrivePage(message);
      if (message.method == "Page.captureScreenshot") {
        DispatchWaited(message,
                       {.captured = CaptureBrowserWindow(
                            BrowserWindowOfPage(PageOf(message.session)))});
        return base::ok();
      }
    }
    if (message.method == "Runtime.runIfWaitingForDebugger") {
      if (auto session = sessions_.find(message.session);
          session != sessions_.end()) {
        session->second->waiting.Stop();
      }
    }
    Dispatch(WriteDebugMessage(message));
    return base::ok();
  }

  // What `session` is attached to, or why the script doesn't get it.
  base::expected<DebugTarget, std::string> TargetOf(
      const std::string& session) {
    if (session.empty()) {
      return DebugTarget::kBrowser;
    }
    auto found = sessions_.find(session);
    if (found == sessions_.end()) {
      return base::unexpected(
          base::StrCat({"no session \"", session, "\" is attached"}));
    }
    content::WebContents* page = PageOf(session);
    if (page == nullptr) {
      // A worker, which MayAttachToWorker let in: its page's, or the
      // browser's own to find.
      return found->second->parent.empty() ? DebugTarget::kPage
                                           : TargetOf(found->second->parent);
    }
    switch (WhosePage(page)) {
      case Whose::kWindow:
      case Whose::kNew:
        return DebugTarget::kPage;
      case Whose::kShell:
        if (pipe_.shell) {
          return DebugTarget::kShell;
        }
        break;
      case Whose::kNobodys:
        break;
    }
    return base::unexpected("this page is not one of the desk's windows");
  }

  // The page `session` is attached to or in; null for a worker's, or one that
  // is gone.
  content::WebContents* PageOf(const std::string& session) {
    auto found = sessions_.find(session);
    if (found == sessions_.end()) {
      return nullptr;
    }
    scoped_refptr<content::DevToolsAgentHost> host =
        content::DevToolsAgentHost::GetForId(found->second->target);
    return host == nullptr ? nullptr : host->GetWebContents();
  }

  base::expected<void, std::string> OpenWindow(const DebugMessage& message) {
    // The rules read its url, so it has one.
    const GURL url(*message.params.FindString("url"));
    const std::optional<std::string> window =
        OpenBrowserWindow(url, /*profile=*/std::string(), pipe_.agent);
    content::WebContents* page =
        window.has_value() ? BrowserWindowContents(*window) : nullptr;
    if (page == nullptr) {
      return base::unexpected("this engine has no shell page to open it in");
    }
    // The page's host is made here at the latest, and with it the event that
    // attaches the script, which Playwright reads before this answer.
    base::DictValue result;
    result.Set("targetId",
               content::DevToolsAgentHost::GetOrCreateFor(page)->GetId());
    // Beside what Chrome answers, for the script to put its seat's keyboard
    // in the window: until something does, the shell may lay it out nowhere.
    result.Set("window", *window);
    send_.Run(DebugResult(message.id, message.session, std::move(result)));
    return base::ok();
  }

  // Answers with the window `message`'s page is in, under OpenWindow's name.
  base::expected<void, std::string> NameWindow(const DebugMessage& message) {
    std::string window = BrowserWindowOfPage(PageOf(message.session));
    if (window.empty()) {
      return base::unexpected("this page is in no window yet");
    }
    base::DictValue result;
    result.Set("window", std::move(window));
    send_.Run(DebugResult(message.id, message.session, std::move(result)));
    return base::ok();
  }

  // Whether the history entry `message` goes to is one a script may load.
  bool OpensAWebAddress(const DebugMessage& message) {
    content::WebContents* page = PageOf(message.session);
    const std::optional<int> id = message.params.FindInt("entryId");
    if (page == nullptr || !id.has_value()) {
      return false;
    }
    content::NavigationController& history = page->GetController();
    for (int at = 0; at < history.GetEntryCount(); ++at) {
      content::NavigationEntry* entry = history.GetEntryAtIndex(at);
      if (entry->GetUniqueID() == *id) {
        return ScriptMayLoad(entry->GetURL());
      }
    }
    return false;
  }

  bool ClosesAWindow(const DebugMessage& message) {
    const std::string* target = message.params.FindString("targetId");
    if (target == nullptr) {
      return false;
    }
    scoped_refptr<content::DevToolsAgentHost> host =
        content::DevToolsAgentHost::GetForId(*target);
    return host != nullptr &&
           WhosePage(host->GetWebContents()) == Whose::kWindow;
  }

  // What a page needs before `message` drives it; see
  // SendDevToolsToBrowserWindow, which does the same for one method.
  void DrivePage(const DebugMessage& message) {
    content::WebContents* page = PageOf(message.session);
    if (page == nullptr) {
      return;
    }
    if (ActsForUser(message)) {
      // A file chooser this sets off is the script's, and so are the copies
      // and pastes it makes.
      if (WebViewGuest* guest = WebViewGuest::FromWebContents(page)) {
        NoteAgentDrove(*guest, pipe_.agent);
      }
    }
    Session& session = *sessions_.at(message.session);
    if (NeedsPageRunning(message) && !session.running) {
      session.running = page->IncrementCapturerCount(
          /*capture_size=*/gfx::Size(), /*stay_hidden=*/false,
          /*stay_awake=*/false, /*is_activity=*/false);
    }
  }

  // Sends `message` to the shell's page unless it shows a private window. A
  // picture asks again once it is taken; see TakesAnswer.
  void DispatchUnlessPrivate(const DebugMessage& message) {
    DebugMessage held = {.id = message.id,
                         .session = message.session,
                         .method = message.method,
                         .params = message.params.Clone()};
    FindShellPrivateAreas(base::BindOnce(
        [](base::WeakPtr<DebuggedDesk> desk, DebugMessage message,
           base::expected<std::vector<gfx::Rect>, std::string> areas) {
          if (desk == nullptr || !desk->attached_) {
            return;
          }
          std::optional<std::string> refused;
          if (DeskLock::IsLocked()) {
            refused = kLocked;
          } else if (!areas.has_value() || !areas->empty()) {
            refused = base::StrCat(
                {message.method,
                 " is refused on the shell's page while it shows a private "
                 "window"});
          }
          if (refused.has_value()) {
            desk->send_.Run(DebugError(message.id, message.session, *refused));
            return;
          }
          if (message.method == "Page.captureScreenshot") {
            desk->DispatchWaited(message, {.shells_picture = true});
          } else {
            desk->Dispatch(WriteDebugMessage(message));
          }
        },
        weak_factory_.GetWeakPtr(), std::move(held)));
  }

  // Sends `message`, the script's, under an id of the pipe's own.
  void DispatchWaited(const DebugMessage& message, Waited waited) {
    waited.session = message.session;
    waited.asked = message.id;
    const int id = next_id_--;
    waited_for_.insert_or_assign(id, std::move(waited));
    Dispatch(WriteDebugMessage({.id = id,
                                .session = message.session,
                                .method = message.method,
                                .params = message.params.Clone()}));
  }

  void Dispatch(const std::string& json) {
    browser_->DispatchProtocolMessage(this, base::as_byte_span(json));
  }

  // Learns the sessions from DevTools' own events. False if it can't read one.
  bool NoteTargetEvent(std::string_view text) {
    const std::optional<base::DictValue> event = ReadDevTools(text);
    if (!event.has_value()) {
      return false;
    }
    const std::string* method = event->FindString("method");
    const base::DictValue* params = event->FindDict("params");
    const std::string* id =
        params == nullptr ? nullptr : params->FindString("sessionId");
    if (method == nullptr || id == nullptr) {
      return true;
    }
    if (*method == "Target.detachedFromTarget") {
      std::erase_if(sessions_, [id](const auto& session) {
        return session.first == *id || session.second->parent == *id;
      });
      std::erase_if(waited_for_, [id](const auto& waited) {
        return waited.second.session == *id;
      });
      return true;
    }
    const std::string* target =
        params->FindStringByDottedPath("targetInfo.targetId");
    if (*method != "Target.attachedToTarget" || target == nullptr) {
      return true;
    }
    auto session = std::make_unique<Session>();
    session->target = *target;
    if (const std::string* parent = event->FindString("sessionId")) {
      session->parent = *parent;
    }
    if (params->FindBool("waitingForDebugger").value_or(false)) {
      session->waiting.Start(FROM_HERE, kPagePatience,
                             base::BindOnce(&DebuggedDesk::StartWaitingPage,
                                            base::Unretained(this), *id));
    }
    sessions_.insert_or_assign(*id, std::move(session));
    return true;
  }

  // Answers a screencast's frame `text` in the script's place, which doesn't
  // get it: the desk is locked. Unanswered, the screencast would not go on
  // after.
  void DropFrame(std::string_view text) {
    const std::optional<base::DictValue> event = ReadDevTools(text);
    const std::string* session =
        event.has_value() ? event->FindString("sessionId") : nullptr;
    const std::optional<int> frame =
        event.has_value() ? event->FindIntByDottedPath("params.sessionId")
                          : std::nullopt;
    if (session == nullptr || !frame.has_value()) {
      return;
    }
    const int id = next_id_--;
    waited_for_.insert_or_assign(id, Waited{.session = *session});
    base::DictValue params;
    params.Set("sessionId", *frame);
    Dispatch(WriteDebugMessage({.id = id,
                                .session = *session,
                                .method = "Page.screencastFrameAck",
                                .params = std::move(params)}));
  }

  // Lets the page of `session` start, as the script has not.
  void StartWaitingPage(const std::string& session) {
    LOG(WARNING) << "domicile: the script for " << pipe_.agent
                 << " did not let a new page start, so it starts without it";
    const int id = next_id_--;
    waited_for_.insert_or_assign(id, Waited{.session = session});
    Dispatch(WriteDebugMessage({.id = id,
                                .session = session,
                                .method = "Runtime.runIfWaitingForDebugger"}));
  }

  // Whether `text`, an answer, is to one of the pipe's own messages, which
  // the script then gets as its own or not at all.
  bool TakesAnswer(std::string_view text) {
    const std::optional<int> id = AnsweredId(text);
    if (!id.has_value() || *id > kDebugPipesFirstId) {
      return false;
    }
    auto found = waited_for_.find(*id);
    if (found == waited_for_.end()) {
      return true;
    }
    const Waited waited = std::move(found->second);
    waited_for_.erase(found);
    if (!waited.asked.has_value()) {
      return true;
    }
    // Asked before the desk locked.
    if (DeskLock::IsLocked()) {
      send_.Run(DebugError(*waited.asked, waited.session, kLocked));
      return true;
    }
    std::optional<base::DictValue> answer = ReadDevTools(text);
    if (!answer.has_value()) {
      send_.Run(DebugError(*waited.asked, waited.session,
                           "DevTools' answer could not be read"));
      return true;
    }
    if (!waited.shells_picture) {
      send_.Run(DebugAnswerAs(*waited.asked, *std::move(answer)));
      return true;
    }
    FindShellPrivateAreas(base::BindOnce(
        [](base::WeakPtr<DebuggedDesk> desk, int id, std::string session,
           base::DictValue answer,
           base::expected<std::vector<gfx::Rect>, std::string> areas) {
          if (desk == nullptr) {
            return;
          }
          std::optional<std::string> refused =
              DeskLock::IsLocked() ? std::make_optional<std::string>(kLocked)
                                   : ShellShowsPrivate(areas);
          desk->send_.Run(refused.has_value()
                              ? DebugError(id, session, *refused)
                              : DebugAnswerAs(id, std::move(answer)));
        },
        weak_factory_.GetWeakPtr(), *waited.asked, waited.session,
        *std::move(answer)));
    return true;
  }

  const DebugPipe pipe_;
  const base::RepeatingCallback<void(std::string)> send_;
  base::OnceClosure closed_;
  const scoped_refptr<content::DevToolsAgentHost> browser_;
  bool attached_ = false;

  std::map<std::string, std::unique_ptr<Session>> sessions_;
  std::map<int, Waited> waited_for_;
  int next_id_ = kDebugPipesFirstId;

  base::WeakPtrFactory<DebuggedDesk> weak_factory_{this};
};

// The socket's half of a pipe, on the IO thread. Owns itself until either end
// closes.
class DebugPipeConnection {
 public:
  DebugPipeConnection(std::unique_ptr<net::StreamSocket> connection,
                      const DebugPipe& pipe)
      : connection_(std::move(connection)),
        read_buffer_(
            base::MakeRefCounted<net::IOBufferWithSize>(kReadBufferSize)) {
    desk_ = base::SequenceBound<DebuggedDesk>(
        content::GetUIThreadTaskRunner({}), pipe,
        base::BindPostTask(content::GetIOThreadTaskRunner({}),
                           base::BindRepeating(&DebugPipeConnection::Send,
                                               weak_factory_.GetWeakPtr())),
        base::BindPostTask(content::GetIOThreadTaskRunner({}),
                           base::BindOnce(&DebugPipeConnection::Close,
                                          weak_factory_.GetWeakPtr())));
  }

  DebugPipeConnection(const DebugPipeConnection&) = delete;
  DebugPipeConnection& operator=(const DebugPipeConnection&) = delete;

  // Reads until there is nothing to read or the pipe closes, which deletes
  // this.
  void Read() {
    int result;
    do {
      result = connection_->Read(read_buffer_.get(), kReadBufferSize,
                                 base::BindOnce(&DebugPipeConnection::OnRead,
                                                weak_factory_.GetWeakPtr()));
    } while (result != net::ERR_IO_PENDING && Took(result));
  }

 private:
  // Only Close ends it.
  ~DebugPipeConnection() = default;

  void OnRead(int result) {
    if (Took(result)) {
      Read();
    }
  }

  // Passes on the lines `result` bytes end. False once the pipe is closed, and
  // this deleted.
  bool Took(int result) {
    if (result <= 0) {
      Close();
      return false;
    }
    const std::string_view read = base::as_string_view(
        read_buffer_->span().first(static_cast<size_t>(result)));
    // Only what was just read can end the line.
    size_t newline = read.find('\n');
    size_t start = 0;
    while (newline != std::string_view::npos) {
      line_.append(read.substr(start, newline - start));
      desk_.AsyncCall(&DebuggedDesk::Receive)
          .WithArgs(std::exchange(line_, std::string()));
      start = newline + 1;
      newline = read.find('\n', start);
    }
    line_.append(read.substr(start));
    if (line_.size() > kMaxHeld) {
      LOG(ERROR) << "domicile: a script's message never ended";
      Close();
      return false;
    }
    return true;
  }

  void Send(std::string message) {
    message.push_back('\n');
    held_ += message.size();
    if (held_ > kMaxHeld) {
      LOG(ERROR) << "domicile: a script stopped reading what its pages say";
      Close();
      return;
    }
    messages_.push(base::MakeRefCounted<net::DrainableIOBuffer>(
        base::MakeRefCounted<net::StringIOBuffer>(message), message.size()));
    if (messages_.size() == 1) {
      Write();
    }
  }

  // Writes until there is nothing left, the socket is full, or the pipe
  // closes, which deletes this.
  void Write() {
    int result;
    do {
      result = connection_->Write(messages_.front().get(),
                                  messages_.front()->BytesRemaining(),
                                  base::BindOnce(&DebugPipeConnection::OnWrite,
                                                 weak_factory_.GetWeakPtr()),
                                  MISSING_TRAFFIC_ANNOTATION);
    } while (result != net::ERR_IO_PENDING && HasMoreAfter(result));
  }

  void OnWrite(int result) {
    if (HasMoreAfter(result)) {
      Write();
    }
  }

  // Counts `result` bytes written. False when nothing is left to write, or
  // once the pipe is closed, and this deleted.
  bool HasMoreAfter(int result) {
    if (result < 0) {
      Close();
      return false;
    }
    held_ -= static_cast<size_t>(result);
    messages_.front()->DidConsume(result);
    if (messages_.front()->BytesRemaining() == 0) {
      messages_.pop();
    }
    return !messages_.empty();
  }

  void Close() {
    VLOG(1) << "domicile: a script let go of the desk's pages";
    delete this;
  }

  const std::unique_ptr<net::StreamSocket> connection_;
  const scoped_refptr<net::IOBufferWithSize> read_buffer_;
  std::string line_;

  // What is not written yet, the first partly.
  base::queue<scoped_refptr<net::DrainableIOBuffer>> messages_;
  size_t held_ = 0;

  base::SequenceBound<DebuggedDesk> desk_;

  base::WeakPtrFactory<DebugPipeConnection> weak_factory_{this};
};

}  // namespace

void ServeDebugPipe(std::unique_ptr<net::StreamSocket> connection,
                    const DebugPipe& pipe) {
  CHECK_CURRENTLY_ON(content::BrowserThread::IO);
  (new DebugPipeConnection(std::move(connection), pipe))->Read();
}

}  // namespace domicile
