// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "third_party/blink/renderer/core/html/domicile/html_web_view_element.h"

#include <cstdint>
#include <limits>
#include <optional>
#include <utility>

#include "base/functional/callback.h"
#include "base/logging.h"
#include "base/task/single_thread_task_runner.h"
#include "components/domicile/common/web_view_names.h"
#include "components/domicile/mojom/page_login.mojom-blink.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "third_party/blink/public/common/page/page_zoom.h"
#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"
#include "third_party/blink/public/platform/task_type.h"
#include "third_party/blink/renderer/bindings/core/v8/script_promise_resolver.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_domicile_history.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_domicile_blocked_popup.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_domicile_history_entry.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_domicile_login.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_domicile_login_form.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_domicile_login_request.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_domicile_media_device.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_domicile_media_devices.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_domicile_page_outlines.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_domicile_pointed_element.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_keyboard_event_init.h"
#include "third_party/blink/renderer/core/dom/events/event.h"
#include "third_party/blink/renderer/core/event_type_names.h"
#include "third_party/blink/renderer/core/events/focus_event.h"
#include "third_party/blink/renderer/core/events/keyboard_event.h"
#include "third_party/blink/renderer/core/execution_context/execution_context.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/remote_frame.h"
#include "third_party/blink/renderer/core/frame/remote_frame_view.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_context_menu_event.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_device_request_event.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_dialog_event.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_external_app_event.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_file_chooser_event.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_identity_event.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_page_elements.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_permission_request_event.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_pick_event.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_picker_event.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_prompt_event.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_sign_in_event.h"
#include "third_party/blink/renderer/core/html/domicile/domicile_will_navigate_event.h"
#include "third_party/blink/renderer/core/html/parser/html_parser_idioms.h"
#include "third_party/blink/renderer/core/html_names.h"
#include "third_party/blink/renderer/core/layout/layout_iframe.h"
#include "third_party/blink/renderer/core/style/computed_style.h"
#include "third_party/blink/renderer/core/page/focus_controller.h"
#include "third_party/blink/renderer/core/page/page.h"
#include "third_party/blink/renderer/platform/bindings/exception_state.h"
#include "third_party/blink/renderer/platform/heap/garbage_collected.h"
#include "third_party/blink/renderer/platform/heap/persistent.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "third_party/blink/renderer/platform/wtf/functional.h"

namespace blink {

// Event names. State events carry no detail: the state is readable on the
// element, so a shell that mounts late still sees it. The other end is
// platform/sdk/core/src/webview-element.ts.
//
// Char arrays, not AtomicStrings, because the atom table does not exist at
// static initialization.

// The guest took focus. Not `focus`; see SetFocused in the header.
constexpr char kGuestFocusEvent[] = "domicile-guest-focus";

// State changes.
constexpr char kHistoryChangeEvent[] = "domicile-history-change";
constexpr char kLoadingChangeEvent[] = "domicile-loading-change";
constexpr char kLoadProgressChangeEvent[] = "domicile-load-progress-change";
constexpr char kPageChangeEvent[] = "domicile-page-change";

// An unhandled chord, as a KeyboardEvent with its own type so shell `keydown`
// listeners do not mistake it for a key in the shell's document. The zoom
// requests encode direction in the name, so they stay plain Events.
constexpr char kGuestKeydownEvent[] = "domicile-guest-keydown";
constexpr char kGuestKeyupEvent[] = "domicile-guest-keyup";
// A key press reached the guest, which `<app>` also dispatches for its client.
constexpr char kKeyDeliveredEvent[] = "domicile-key-delivered";
constexpr char kZoomChangeEvent[] = "domicile-zoom-change";
constexpr char kZoomInRequestEvent[] = "domicile-zoom-in-request";
constexpr char kZoomOutRequestEvent[] = "domicile-zoom-out-request";

// More state changes.
constexpr char kFaviconChangeEvent[] = "domicile-favicon-change";
constexpr char kDescriptionChangeEvent[] = "domicile-description-change";
constexpr char kTargetUrlChangeEvent[] = "domicile-target-url-change";
constexpr char kTooltipChangeEvent[] = "domicile-tooltip-change";

namespace {

// The document's `mousemove`, for HTMLWebViewElement::PointerMoved.
class PointerMovedListener final : public NativeEventListener {
 public:
  explicit PointerMovedListener(base::RepeatingCallback<void(Event*)> moved)
      : moved_(std::move(moved)) {}

  void Invoke(ExecutionContext*, Event* event) override { moved_.Run(event); }

 private:
  const base::RepeatingCallback<void(Event*)> moved_;
};

}  // namespace
constexpr char kFindChangeEvent[] = "domicile-find-change";
constexpr char kContentSizeChangeEvent[] = "domicile-content-size-change";
constexpr char kPageFullscreenChangeEvent[] =
    "domicile-page-fullscreen-change";
constexpr char kWakeLockChangeEvent[] = "domicile-wake-lock-change";
constexpr char kPickHoverEvent[] = "domicile-pick-hover";
constexpr char kOutlinesEvent[] = "domicile-outlines";
// An element was picked. See domicile_pick_event.h.
constexpr char kPickEvent[] = "domicile-pick";
constexpr char kRenderProcessChangeEvent[] = "domicile-render-process-change";
constexpr char kPageFailureChangeEvent[] = "domicile-page-failure-change";

// A request the shell answers on the event. See
// domicile_file_chooser_event.h.
constexpr char kFileChooserEvent[] = "domicile-file-chooser";

// See domicile_context_menu_event.h.
constexpr char kContextMenuEvent[] = "domicile-context-menu";

// A request the shell answers on the event, and its withdrawal. See
// domicile_permission_request_event.h.
constexpr char kPermissionRequestEvent[] = "domicile-permission-request";
constexpr char kPermissionRequestWithdrawnEvent[] =
    "domicile-permission-request-withdrawn";
constexpr char kSitePermissionsChangeEvent[] =
    "domicile-site-permissions-change";
constexpr char kSitePrivacyChangeEvent[] = "domicile-site-privacy-change";

// A request the shell answers on the event, a change to its devices, and its
// withdrawal. See domicile_device_request_event.h.
constexpr char kDeviceRequestEvent[] = "domicile-device-request";
constexpr char kDeviceRequestChangeEvent[] = "domicile-device-request-change";
constexpr char kDeviceRequestWithdrawnEvent[] =
    "domicile-device-request-withdrawn";

// A page's `alert()`, `confirm()` or `prompt()`, which the shell answers on
// the event, and its withdrawal. See domicile_dialog_event.h.
constexpr char kDialogEvent[] = "domicile-dialog";
constexpr char kDialogWithdrawnEvent[] = "domicile-dialog-withdrawn";

// A link for an application the shell answers on the event, and its
// withdrawal. See domicile_external_app_event.h.
constexpr char kExternalAppEvent[] = "domicile-external-app";
constexpr char kExternalAppWithdrawnEvent[] = "domicile-external-app-withdrawn";

// A sign-in a site or proxy asked for, which the shell answers on the event,
// and its withdrawal. See domicile_sign_in_event.h.
constexpr char kSignInEvent[] = "domicile-sign-in";
constexpr char kSignInWithdrawnEvent[] = "domicile-sign-in-withdrawn";

// A question Chrome would ask with its own dialog, which the shell answers on
// the event, and its withdrawal. See domicile_prompt_event.h.
constexpr char kPromptEvent[] = "domicile-prompt";
constexpr char kPickerEvent[] = "domicile-picker";
constexpr char kPickerWithdrawnEvent[] = "domicile-picker-withdrawn";
constexpr char kPromptWithdrawnEvent[] = "domicile-prompt-withdrawn";

// A step of a site's "Sign in with" request, which the shell answers on the
// event, and its withdrawal. See domicile_identity_event.h.
constexpr char kIdentityEvent[] = "domicile-identity";
constexpr char kIdentityWithdrawnEvent[] = "domicile-identity-withdrawn";

// The page is about to navigate. See domicile_will_navigate_event.h.
constexpr char kWillNavigateEvent[] = "domicile-will-navigate";

// The page called window.close().
constexpr char kCloseEvent[] = "domicile-close";
// An extension asked to raise this window.
constexpr char kFocusRequestEvent[] = "domicile-focus-request";

// Marks the <webview> as an extension action popup, so its guest is a popup
// rather than a tab. Read once, on requesting the guest; only presence
// matters.
constexpr char kExtensionPopupAttr[] = "extensionpopup";

// Makes the guest's page private: in the default private profile, off the
// record. Read once, on requesting the guest; only presence matters.
constexpr char kPrivateAttr[] = "private";

// Says the shell draws the guest's page where nobody sees it, such as under
// its wallpaper for an agent, so the engine draws none of its popups. Read on
// requesting the guest and on each change; only presence matters.
constexpr char kUnseenAttr[] = "unseen";

// Puts the guest's page in the browser profile it names, by id. Read once, on
// requesting the guest. See docs/architecture/BROWSER-PROFILES.md.
constexpr char kProfileAttr[] = "profile";

// Gives the guest's page storage of its own: "persist:<name>" on disk, any
// other name in memory. Read once, on requesting the guest. See
// components/domicile/browser/web_view_partition.h.
constexpr char kPartitionAttr[] = "partition";

// Names the browser window a <webview> shows. Read once, on requesting the
// guest. Not in html_names, to avoid patching Chromium's list. See
// browser_windows.mojom.
constexpr char kWindowAttr[] = "window";

// Whether `action` is an edit command, which acts on the focused frame. No
// default arm, so a new action fails the build.
bool IsEdit(domicile::mojom::blink::WebViewContextMenuAction action) {
  switch (action) {
    case domicile::mojom::blink::WebViewContextMenuAction::kUndo:
    case domicile::mojom::blink::WebViewContextMenuAction::kRedo:
    case domicile::mojom::blink::WebViewContextMenuAction::kCut:
    case domicile::mojom::blink::WebViewContextMenuAction::kCopy:
    case domicile::mojom::blink::WebViewContextMenuAction::kPaste:
    case domicile::mojom::blink::WebViewContextMenuAction::kPasteAndMatchStyle:
    case domicile::mojom::blink::WebViewContextMenuAction::kDelete:
    case domicile::mojom::blink::WebViewContextMenuAction::kSelectAll:
      return true;
    case domicile::mojom::blink::WebViewContextMenuAction::kCopyLinkAddress:
    case domicile::mojom::blink::WebViewContextMenuAction::kSaveLinkAs:
    case domicile::mojom::blink::WebViewContextMenuAction::kCopyImage:
    case domicile::mojom::blink::WebViewContextMenuAction::kCopyMediaAddress:
    case domicile::mojom::blink::WebViewContextMenuAction::kSaveMediaAs:
    case domicile::mojom::blink::WebViewContextMenuAction::kPictureInPicture:
    case domicile::mojom::blink::WebViewContextMenuAction::kInspect:
    case domicile::mojom::blink::WebViewContextMenuAction::kAddToDictionary:
      return false;
  }
}

HTMLWebViewElement::HTMLWebViewElement(Document& document)
    : HTMLFrameElementBase(html_names::kWebviewTag, document),
      // Null for a document with no window (e.g. a template's), which
      // HeapMojoRemote accepts. Nothing binds before there is a frame.
      host_(document.GetExecutionContext()),
      guest_(document.GetExecutionContext()),
      client_receiver_(this, document.GetExecutionContext()) {
  // Without it Blink never calls DidRecalcStyle, so a `visibility` change
  // would not show an unloaded page.
  SetHasCustomStyleCallbacks();
}

HTMLWebViewElement::~HTMLWebViewElement() = default;

void HTMLWebViewElement::Trace(Visitor* visitor) const {
  visitor->Trace(host_);
  visitor->Trace(guest_);
  visitor->Trace(client_receiver_);
  visitor->Trace(context_menu_);
  visitor->Trace(waiting_choosers_);
  visitor->Trace(permission_request_);
  visitor->Trace(device_request_);
  visitor->Trace(dialog_);
  visitor->Trace(external_app_);
  visitor->Trace(sign_in_);
  visitor->Trace(prompt_);
  visitor->Trace(identity_);
  visitor->Trace(picker_);
  visitor->Trace(pointer_listener_);
  HTMLFrameElementBase::Trace(visitor);
}

void HTMLWebViewElement::ParseAttribute(
    const AttributeModificationParams& params) {
  // `src` goes to the guest. The base would navigate the placeholder frame,
  // which must stay on about:blank.
  if (params.name == html_names::kSrcAttr) {
    // Navigating an unloaded window's page loads it, rendered or not.
    if (shows_when_rendered_ && isConnected()) {
      shows_when_rendered_ = false;
      HTMLFrameElementBase::DidNotifySubtreeInsertionsToDocument();
      RequestGuest(/*rendered=*/true);
    }
    NavigateGuest();
  } else if (params.name.LocalName() == kUnseenAttr) {
    SendUnseen();
  } else {
    HTMLFrameElementBase::ParseAttribute(params);
  }
}

void HTMLWebViewElement::DidNotifySubtreeInsertionsToDocument() {
  // Nothing is rendered yet as it is inserted.
  if (shows_when_rendered_) {
    return;
  }
  // Creates the placeholder frame on about:blank, as AttachInnerWebContents
  // prefers (to avoid beforeunload problems).
  HTMLFrameElementBase::DidNotifySubtreeInsertionsToDocument();
  RequestGuest(IsRendered());
  // A parsed `src` arrived before there was a guest, so send it now. A browser
  // window's page is already loaded and gets no `src` on attach.
  if (BrowserWindow().IsNull()) {
    NavigateGuest();
  }
}

void HTMLWebViewElement::RemovedFrom(ContainerNode& insertion_point) {
  HTMLFrameElementBase::RemovedFrom(insertion_point);
  if (insertion_point.isConnected() && !IsInAtomicMoveSubtree()) {
    DropGuest();
    // Silently, as no event may be dispatched here. Without a page there is no
    // report to clear these, and the document's listener would stay.
    target_url_ = g_empty_string;
    tooltip_ = g_empty_string;
    UpdatePointerListener();
    picking_ = false;
    outlined_selector_ = String();
    pick_hover_.reset();
    outlines_ = domicile::mojom::blink::PageOutlines::New();
  }
}

void HTMLWebViewElement::DropGuest() {
  host_.reset();
  guest_.reset();
  client_receiver_.reset();
  context_menu_ = nullptr;
}

void HTMLWebViewElement::AttachLayoutTree(AttachContext& context) {
  HTMLFrameElementBase::AttachLayoutTree(context);
  ShowSoonIfUnloaded();
}

// `visibility` changes with no new layout object.
void HTMLWebViewElement::DidRecalcStyle(const StyleRecalcChange change) {
  HTMLFrameElementBase::DidRecalcStyle(change);
  ShowSoonIfUnloaded();
}

void HTMLWebViewElement::setFrozen(bool frozen) {
  if (frozen_ == frozen) {
    return;
  }
  frozen_ = frozen;
  // Without a guest frame yet, the frame reads `frozen_` once it attaches.
  if (auto* remote = DynamicTo<RemoteFrame>(ContentFrame())) {
    if (RemoteFrameView* view = remote->View()) {
      view->FrozenChanged();
    }
  }
}

bool HTMLWebViewElement::IsRendered() const {
  const LayoutObject* layout = GetLayoutObject();
  return layout && layout->Style().Visibility() == EVisibility::kVisible;
}

void HTMLWebViewElement::ShowSoonIfUnloaded() {
  // Posted, as a frame is not made during style or layout.
  if (shows_when_rendered_) {
    GetDocument()
        .GetTaskRunner(TaskType::kInternalDefault)
        ->PostTask(FROM_HERE, BindOnce(&HTMLWebViewElement::ShowIfRendered,
                                       WrapWeakPersistent(this)));
  }
}

void HTMLWebViewElement::ShowIfRendered() {
  if (!shows_when_rendered_ || !isConnected() || !IsRendered()) {
    return;
  }
  shows_when_rendered_ = false;
  DidNotifySubtreeInsertionsToDocument();
}

void HTMLWebViewElement::RequestGuest(bool rendered) {
  if (guest_.is_bound()) {
    return;
  }
  ExecutionContext* context = GetDocument().GetExecutionContext();
  if (!context) {
    return;
  }
  // The local about:blank placeholder. Absent when subframe loading is
  // disabled or the document has no frame.
  LocalFrame* placeholder = DynamicTo<LocalFrame>(ContentFrame());
  if (!placeholder) {
    return;
  }

  // Not moved into the calls below: argument evaluation order is unspecified,
  // so a moved-from runner could reach another pipe.
  const scoped_refptr<base::SingleThreadTaskRunner> task_runner =
      context->GetTaskRunner(TaskType::kInternalDefault);
  // Kept open; see `host_`.
  context->GetBrowserInterfaceBroker().GetInterface(
      host_.BindNewPipeAndPassReceiver(task_runner));
  // The client goes in the same message, so no early report from the guest
  // is lost.
  host_->CreateGuest(placeholder->GetLocalFrameToken(),
                     guest_.BindNewPipeAndPassReceiver(task_runner),
                     client_receiver_.BindNewPipeAndPassRemote(task_runner),
                     BrowserWindow(), rendered,
                     hasAttribute(AtomicString(kExtensionPopupAttr)),
                     hasAttribute(AtomicString(kPrivateAttr)), Profile(),
                     Partition());
  SendUnseen();
  SendPicking();
}

void HTMLWebViewElement::SendPicking() {
  if (picking_) {
    guest_->StartPicking();
  }
  if (!outlined_selector_.empty()) {
    guest_->Outline({}, outlined_selector_);
  }
}

void HTMLWebViewElement::SendUnseen() {
  if (guest_.is_bound()) {
    guest_->SetUnseen(hasAttribute(AtomicString(kUnseenAttr)));
  }
}

void HTMLWebViewElement::ResizedWithoutRenderer(const gfx::Size& size) {
  if (guest_.is_bound()) {
    guest_->ResizedWithoutRenderer(size);
  }
}

String HTMLWebViewElement::BrowserWindow() const {
  return getAttribute(AtomicString(kWindowAttr));
}

String HTMLWebViewElement::Profile() const {
  const AtomicString& profile = getAttribute(AtomicString(kProfileAttr));
  // Empty, not null, when absent, as Partition.
  return profile.IsNull() ? g_empty_string : profile.GetString();
}

String HTMLWebViewElement::Partition() const {
  const AtomicString& partition = getAttribute(AtomicString(kPartitionAttr));
  // Empty, not null, when absent: Mojo's string cannot be null.
  return partition.IsNull() ? g_empty_string : partition.GetString();
}

void HTMLWebViewElement::NavigateGuest() {
  if (!guest_.is_bound()) {
    return;
  }
  const AtomicString& source = FastGetAttribute(html_names::kSrcAttr);
  if (source.IsNull()) {
    return;
  }
  // Resolved against this document, like <iframe src>. An invalid URL is still
  // sent so the guest shows an error page, as an <iframe> would.
  guest_->Navigate(
      GetDocument().CompleteURL(StripLeadingAndTrailingHtmlSpaces(source)));
}

void HTMLWebViewElement::SetFocused(bool received,
                                    mojom::blink::FocusType type,
                                    BlurEventBehavior blur_event_behavior) {
  // Logged first and unconditionally, so a log shows whether this ran at all.
  LOG(INFO) << "domicile: <webview> SetFocused received=" << received
            << " page=" << (type == mojom::blink::FocusType::kPage);

  // The embedder's page taking or losing focus only updates the element. The
  // browser decides which page has focus: when it gives the shell's page focus
  // (the shell was clicked), the base asking for its frame's focus would move
  // it back into the guest and out of whatever the click focused. Keeping the
  // frame focused on the page's loss keeps its return from reaching here.
  // guard-webview-focus-stays-in-shell.sh checks it.
  if (type == mojom::blink::FocusType::kPage) {
    HTMLFrameOwnerElement::SetFocused(received, type, blur_event_behavior);
    return;
  }

  HTMLFrameElementBase::SetFocused(received, type, blur_event_behavior);
  if (received) {
    // Tell the browser first, so the active tab is updated before shell
    // handlers run. Unbound means no guest yet.
    if (guest_.is_bound()) {
      guest_->Focused();
    }
    DispatchSuppressedFocus(type);
    DispatchGuestFocus();
  }
}

void HTMLWebViewElement::DispatchSuppressedFocus(
    mojom::blink::FocusType type) {
  Page* page = GetDocument().GetPage();
  if (!page || page->GetFocusController().IsFocused()) {
    return;
  }
  LOG(INFO) << "domicile: dispatching the focus a <webview>'s guest took";
  // Stop if a handler moved focus away, as Document's dispatch does.
  DispatchFocusEvent(nullptr, type, nullptr);
  if (GetDocument().FocusedElement() != this) {
    return;
  }
  DispatchEvent(*FocusEvent::Create(event_type_names::kFocusin,
                                    Event::Bubbles::kYes,
                                    GetDocument().domWindow(), 0, nullptr,
                                    nullptr));
}

void HTMLWebViewElement::DispatchGuestFocus() {
  // These two log lines bracket the dispatch so a log separates "never ran"
  // from "ran but the page heard nothing". guard-webview-click.sh reads them.
  LOG(INFO) << "domicile: a <webview>'s guest took focus; announcing it";

  // Synchronous: Document::SetFocusedElement expects SetFocused to dispatch
  // events ("Element::setFocused for frames can dispatch events"), and
  // deferring loses the event.
  //
  // Bubbles so a shell can listen once on the window it drew. See
  // BrowserWindow.tsx in the Domicile repository.
  DispatchEvent(*Event::CreateBubble(AtomicString(kGuestFocusEvent)));

  // Closes the bracket: a missing second line means a handler never returned.
  LOG(INFO) << "domicile: announced a <webview>'s guest focus";
}

LayoutObject* HTMLWebViewElement::CreateLayoutObject(
    const ComputedStyle& style) {
  return MakeGarbageCollected<LayoutIFrame>(this);
}

network::ParsedPermissionsPolicy HTMLWebViewElement::ConstructContainerPolicy()
    const {
  // No `allow` attribute, so no features are delegated, as for an <iframe>
  // with no allow list. Delegating a feature should be an explicit change.
  return network::ParsedPermissionsPolicy();
}

// History controls, sent to the guest in the browser.
//
// Without a guest (the element is not in a document yet) they do nothing, as
// NavigateGuest does.
void HTMLWebViewElement::goBack() {
  if (guest_.is_bound()) {
    guest_->GoBack();
  }
}

void HTMLWebViewElement::goForward() {
  if (guest_.is_bound()) {
    guest_->GoForward();
  }
}

void HTMLWebViewElement::goBackInNewWindow() {
  if (guest_.is_bound()) {
    guest_->GoBackInNewWindow();
  }
}

void HTMLWebViewElement::goForwardInNewWindow() {
  if (guest_.is_bound()) {
    guest_->GoForwardInNewWindow();
  }
}

namespace {

// Runs when the guest's pipe closes before it answered, as when the element is
// removed or shows another page.
void RejectUnanswered(ScriptPromiseResolverBase* resolver) {
  resolver->RejectWithDOMException(DOMExceptionCode::kInvalidStateError,
                                   "The page went before it answered.");
}

HeapVector<Member<DomicileHistoryEntry>> HistoryListed(
    const Vector<domicile::mojom::blink::WebViewHistoryEntryPtr>& entries) {
  HeapVector<Member<DomicileHistoryEntry>> listed;
  listed.reserve(entries.size());
  for (const auto& entry : entries) {
    auto* page = DomicileHistoryEntry::Create();
    page->setId(entry->id);
    page->setUrl(entry->url.GetString());
    page->setTitle(entry->title);
    page->setFavicon(entry->favicon);
    listed.push_back(page);
  }
  return listed;
}

void ResolveHistory(ScriptPromiseResolver<DomicileHistory>* resolver,
                    domicile::mojom::blink::WebViewHistoryPtr history) {
  auto* answer = DomicileHistory::Create();
  answer->setBack(HistoryListed(history->back));
  answer->setForward(HistoryListed(history->forward));
  resolver->Resolve(answer);
}

}  // namespace

ScriptPromise<DomicileHistory> HTMLWebViewElement::history(
    ScriptState* script_state,
    ExceptionState& exception_state) {
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return EmptyPromise();
  }
  auto* resolver = MakeGarbageCollected<ScriptPromiseResolver<DomicileHistory>>(
      script_state, exception_state.GetContext());
  auto promise = resolver->Promise();
  guest_->ListHistory(mojo::WrapCallbackWithDropHandler(
      BindOnce(&ResolveHistory, WrapPersistent(resolver)),
      BindOnce(&RejectUnanswered, WrapPersistent(resolver))));
  return promise;
}

void HTMLWebViewElement::goToHistoryEntry(int32_t id) {
  if (guest_.is_bound()) {
    guest_->GoToHistoryEntry(id);
  }
}

void HTMLWebViewElement::goToHistoryEntryInNewWindow(int32_t id) {
  if (guest_.is_bound()) {
    guest_->GoToHistoryEntryInNewWindow(id);
  }
}

void HTMLWebViewElement::stop() {
  if (guest_.is_bound()) {
    guest_->Stop();
  }
}

void HTMLWebViewElement::reload() {
  if (guest_.is_bound()) {
    guest_->Reload();
  }
}

// Does not set `zoom_`: the browser's result may differ (e.g. another window
// on the site zooms), so only ZoomChanged updates it.
void HTMLWebViewElement::setZoom(double factor,
                                 ExceptionState& exception_state) {
  if (factor < kMinimumBrowserZoomFactor ||
      factor > kMaximumBrowserZoomFactor) {
    exception_state.ThrowRangeError(
        "The zoom factor must be between 0.25 and 5.");
    return;
  }
  if (guest_.is_bound()) {
    guest_->SetZoom(factor);
  }
}

// Results come from the browser, which counts across frames this renderer
// cannot see. Does nothing without a guest.
void HTMLWebViewElement::find(const String& text, bool backward) {
  if (guest_.is_bound()) {
    if (text.empty()) {
      // Empty text ends the find; content cannot search for nothing. See
      // WebViewGuest.Find.
      guest_->StopFinding(/*keep_selection=*/false);
    } else {
      guest_->Find(text, !backward);
    }
  }
}

void HTMLWebViewElement::stopFinding() {
  if (guest_.is_bound()) {
    guest_->StopFinding(/*keep_selection=*/true);
  }
}

// A no-op with no guest, like the history controls.
void HTMLWebViewElement::inspect() {
  if (guest_.is_bound()) {
    guest_->Inspect();
  }
}

// A no-op with no guest, like inspect().
void HTMLWebViewElement::print() {
  if (guest_.is_bound()) {
    guest_->Print();
  }
}

void HTMLWebViewElement::exitPageFullscreen() {
  if (guest_.is_bound()) {
    guest_->ExitPageFullscreen();
  }
}

void HTMLWebViewElement::proceedPastWarning() {
  if (guest_.is_bound()) {
    guest_->ProceedPastWarning();
  }
}

bool HTMLWebViewElement::IsCurrentMenu(const DomicileContextMenuEvent& menu,
                                       ExceptionState& exception_state) {
  // A menu outlives its guest's pipe when the shell's document goes.
  if (context_menu_.Get() == &menu && guest_.is_bound()) {
    return true;
  }
  exception_state.ThrowDOMException(
      DOMExceptionCode::kInvalidStateError,
      "A newer context menu or page has replaced this one.");
  return false;
}

void HTMLWebViewElement::RunContextMenuAction(
    const DomicileContextMenuEvent& menu,
    domicile::mojom::blink::WebViewContextMenuAction action,
    ExceptionState& exception_state) {
  if (!IsCurrentMenu(menu, exception_state)) {
    return;
  }
  // The browser edits the frame the menu was over, whatever has focus; the
  // page takes the focus back from the shell's menu too, so typing goes on
  // there, as after Chrome's menu.
  if (IsEdit(action)) {
    // Qualified: a frame owner's Focus(const FocusParams&) override hides the
    // no-argument overload.
    Element::Focus();
    // The shell's focus listeners may have removed this or replaced the menu.
    if (!IsCurrentMenu(menu, exception_state)) {
      return;
    }
  }
  guest_->RunContextMenuAction(menu.id(), action);
}

void HTMLWebViewElement::ReplaceMisspelling(
    const DomicileContextMenuEvent& menu,
    const String& word,
    ExceptionState& exception_state) {
  if (!IsCurrentMenu(menu, exception_state)) {
    return;
  }
  // An edit, so the page takes the focus back first, as RunContextMenuAction.
  Element::Focus();
  if (!IsCurrentMenu(menu, exception_state)) {
    return;
  }
  guest_->ReplaceMisspelling(menu.id(), word);
}

void HTMLWebViewElement::RunContextMenuExtensionItem(
    const DomicileContextMenuEvent& menu,
    int32_t item,
    ExceptionState& exception_state) {
  if (!IsCurrentMenu(menu, exception_state)) {
    return;
  }
  // The extension may act on the focused field, so the page takes the focus
  // back from the shell's menu first.
  Element::Focus();
  if (!IsCurrentMenu(menu, exception_state)) {
    return;
  }
  guest_->RunContextMenuExtensionItem(menu.id(), item);
}

// Does not change `site_permissions_`: the browser reports the stored result
// in SitePermissionsChanged.
void HTMLWebViewElement::setSitePermission(const String& permission,
                                           const String& setting,
                                           ExceptionState& exception_state) {
  const std::optional<domicile::mojom::blink::WebViewPermission> named =
      DomicilePermissionRequestEvent::PermissionNamed(permission);
  if (!named.has_value()) {
    exception_state.ThrowTypeError(String("Unknown permission: ") +
                                   permission + ".");
    return;
  }
  const std::optional<domicile::mojom::blink::WebViewPermissionSetting>
      stored = domicile::WebViewPermissionSettingNamed<
          domicile::mojom::blink::WebViewPermissionSetting>(setting.Utf8());
  if (!stored.has_value()) {
    exception_state.ThrowTypeError(
        "A setting must be \"ask\", \"allow\" or \"block\".");
    return;
  }
  // The last page's permissions stay when it goes, so check for a guest too.
  if (site_permissions_.empty() || !guest_.is_bound()) {
    exception_state.ThrowDOMException(
        DOMExceptionCode::kInvalidStateError,
        "This page has no site permissions.");
    return;
  }
  guest_->SetSitePermission(*named, *stored);
}

namespace {

HeapVector<Member<DomicileMediaDevice>> Listed(
    const Vector<domicile::mojom::blink::WebViewMediaDevicePtr>& devices) {
  HeapVector<Member<DomicileMediaDevice>> listed;
  listed.reserve(devices.size());
  for (const auto& device : devices) {
    auto* entry = DomicileMediaDevice::Create();
    entry->setId(device->id);
    entry->setName(device->name);
    listed.push_back(entry);
  }
  return listed;
}

void ResolveMediaDevices(
    ScriptPromiseResolver<DomicileMediaDevices>* resolver,
    domicile::mojom::blink::WebViewMediaDevicesPtr devices) {
  auto* answer = DomicileMediaDevices::Create();
  answer->setCameras(Listed(devices->cameras));
  answer->setMicrophones(Listed(devices->microphones));
  resolver->Resolve(answer);
}

void SettleMediaDevice(ScriptPromiseResolver<IDLUndefined>* resolver,
                       const String& refusal) {
  if (refusal.IsNull()) {
    resolver->Resolve();
  } else {
    resolver->RejectWithDOMException(DOMExceptionCode::kNotFoundError,
                                     refusal);
  }
}

void SettleCount(ScriptPromiseResolver<IDLLong>* resolver,
                 std::optional<int32_t> count) {
  if (count.has_value()) {
    resolver->Resolve(*count);
  } else {
    resolver->RejectWithDOMException(DOMExceptionCode::kInvalidStateError,
                                     "The page gave no count.");
  }
}

void SettleClick(ScriptPromiseResolver<IDLBoolean>* resolver,
                 std::optional<bool> clicked) {
  if (clicked.has_value()) {
    resolver->Resolve(*clicked);
  } else {
    resolver->RejectWithDOMException(DOMExceptionCode::kInvalidStateError,
                                     "The page gave no answer.");
  }
}

}  // namespace

// The preference is the profile's, so the browser answers the same for every
// element; the guest is only the way there.
ScriptPromise<DomicileMediaDevices> HTMLWebViewElement::mediaDevices(
    ScriptState* script_state,
    ExceptionState& exception_state) {
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return EmptyPromise();
  }
  auto* resolver =
      MakeGarbageCollected<ScriptPromiseResolver<DomicileMediaDevices>>(
          script_state, exception_state.GetContext());
  auto promise = resolver->Promise();
  guest_->ListMediaDevices(mojo::WrapCallbackWithDropHandler(
      BindOnce(&ResolveMediaDevices, WrapPersistent(resolver)),
      BindOnce(&RejectUnanswered, WrapPersistent(resolver))));
  return promise;
}

ScriptPromise<IDLUndefined> HTMLWebViewElement::setMediaDevice(
    ScriptState* script_state,
    const String& kind,
    const String& id,
    ExceptionState& exception_state) {
  const std::optional<domicile::mojom::blink::WebViewMediaDeviceKind> named =
      domicile::WebViewMediaDeviceKindNamed<
          domicile::mojom::blink::WebViewMediaDeviceKind>(kind.Utf8());
  if (!named.has_value()) {
    exception_state.ThrowTypeError(
        "A kind must be \"camera\" or \"microphone\".");
    return EmptyPromise();
  }
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return EmptyPromise();
  }
  auto* resolver = MakeGarbageCollected<ScriptPromiseResolver<IDLUndefined>>(
      script_state, exception_state.GetContext());
  auto promise = resolver->Promise();
  guest_->SetMediaDevice(
      *named, id,
      mojo::WrapCallbackWithDropHandler(
          BindOnce(&SettleMediaDevice, WrapPersistent(resolver)),
          BindOnce(&RejectUnanswered, WrapPersistent(resolver))));
  return promise;
}

// The selector is parsed here first, against the shell's own document, so a
// bad one throws as querySelectorAll() does rather than rejecting later.
ScriptPromise<IDLLong> HTMLWebViewElement::countMatches(
    ScriptState* script_state,
    const String& selector,
    ExceptionState& exception_state) {
  GetDocument().QuerySelector(AtomicString(selector), exception_state);
  if (exception_state.HadException()) {
    return EmptyPromise();
  }
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return EmptyPromise();
  }
  auto* resolver = MakeGarbageCollected<ScriptPromiseResolver<IDLLong>>(
      script_state, exception_state.GetContext());
  auto promise = resolver->Promise();
  guest_->CountMatches(
      selector, mojo::WrapCallbackWithDropHandler(
                    BindOnce(&SettleCount, WrapPersistent(resolver)),
                    BindOnce(&RejectUnanswered, WrapPersistent(resolver))));
  return promise;
}

// The selector is parsed here first, as countMatches() parses it.
ScriptPromise<IDLLong> HTMLWebViewElement::nextMatchCount(
    ScriptState* script_state,
    const String& selector,
    int32_t count,
    ExceptionState& exception_state) {
  GetDocument().QuerySelector(AtomicString(selector), exception_state);
  if (exception_state.HadException()) {
    return EmptyPromise();
  }
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return EmptyPromise();
  }
  auto* resolver = MakeGarbageCollected<ScriptPromiseResolver<IDLLong>>(
      script_state, exception_state.GetContext());
  auto promise = resolver->Promise();
  guest_->NextMatchCount(
      selector, count,
      mojo::WrapCallbackWithDropHandler(
          BindOnce(&SettleCount, WrapPersistent(resolver)),
          BindOnce(&RejectUnanswered, WrapPersistent(resolver))));
  return promise;
}

// The selector is parsed here first, as countMatches() parses it.
ScriptPromise<IDLBoolean> HTMLWebViewElement::clickMatch(
    ScriptState* script_state,
    const String& selector,
    ExceptionState& exception_state) {
  GetDocument().QuerySelector(AtomicString(selector), exception_state);
  if (exception_state.HadException()) {
    return EmptyPromise();
  }
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return EmptyPromise();
  }
  auto* resolver = MakeGarbageCollected<ScriptPromiseResolver<IDLBoolean>>(
      script_state, exception_state.GetContext());
  auto promise = resolver->Promise();
  guest_->ClickMatch(
      selector, mojo::WrapCallbackWithDropHandler(
                    BindOnce(&SettleClick, WrapPersistent(resolver)),
                    BindOnce(&RejectUnanswered, WrapPersistent(resolver))));
  return promise;
}

ScriptPromise<IDLNullable<DomicilePointedElement>>
HTMLWebViewElement::elementAt(ScriptState* script_state,
                              double x,
                              double y,
                              ExceptionState& exception_state) {
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return EmptyPromise();
  }
  auto* resolver = MakeGarbageCollected<
      ScriptPromiseResolver<IDLNullable<DomicilePointedElement>>>(
      script_state, exception_state.GetContext());
  auto promise = resolver->Promise();
  guest_->ElementAt(
      gfx::PointF(x, y),
      mojo::WrapCallbackWithDropHandler(
          BindOnce(&SettlePointedElement, WrapPersistent(resolver)),
          BindOnce(&RejectUnanswered, WrapPersistent(resolver))));
  return promise;
}

ScriptPromise<IDLNullable<DomicilePointedElement>>
HTMLWebViewElement::elementFor(ScriptState* script_state,
                               const String& ref,
                               ExceptionState& exception_state) {
  const std::optional<int32_t> id = ElementRefFrom(ref);
  if (!id.has_value()) {
    exception_state.ThrowTypeError(
        "\"" + ref + "\" is no element of the page's main document.");
    return EmptyPromise();
  }
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return EmptyPromise();
  }
  auto* resolver = MakeGarbageCollected<
      ScriptPromiseResolver<IDLNullable<DomicilePointedElement>>>(
      script_state, exception_state.GetContext());
  auto promise = resolver->Promise();
  guest_->ElementFor(
      *id, mojo::WrapCallbackWithDropHandler(
               BindOnce(&SettlePointedElement, WrapPersistent(resolver)),
               BindOnce(&RejectUnanswered, WrapPersistent(resolver))));
  return promise;
}

void HTMLWebViewElement::startPicking(ExceptionState& exception_state) {
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return;
  }
  picking_ = true;
  guest_->StartPicking();
}

void HTMLWebViewElement::stopPicking() {
  picking_ = false;
  if (guest_.is_bound()) {
    guest_->StopPicking();
  }
}

DomicilePointedElement* HTMLWebViewElement::pickHover() const {
  return pick_hover_ ? PointedElementFrom(*pick_hover_) : nullptr;
}

// The selector is parsed here first, as countMatches() parses it.
void HTMLWebViewElement::outline(const Vector<String>& refs,
                                 const String& selector,
                                 ExceptionState& exception_state) {
  if (!selector.empty()) {
    GetDocument().QuerySelector(AtomicString(selector), exception_state);
    if (exception_state.HadException()) {
      return;
    }
  }
  if (refs.size() > domicile::mojom::blink::kMaxOutlinedElements) {
    exception_state.ThrowTypeError("Too many elements to outline.");
    return;
  }
  Vector<int32_t> ids;
  for (const String& ref : refs) {
    const std::optional<int32_t> id = ElementRefFrom(ref);
    if (!id.has_value()) {
      exception_state.ThrowTypeError(
          "\"" + ref + "\" is no element of the page's main document.");
      return;
    }
    ids.push_back(*id);
  }
  // Stopping is never refused: an unloaded page has no guest until it is shown,
  // and would be outlined then.
  if (ids.empty() && selector.empty()) {
    outlined_selector_ = String();
    if (guest_.is_bound()) {
      guest_->Outline({}, g_empty_string);
    }
    return;
  }
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return;
  }
  outlined_selector_ = selector;
  guest_->Outline(ids, selector);
}

DomicilePageOutlines* HTMLWebViewElement::outlines() const {
  return PageOutlinesFrom(*outlines_);
}

namespace {

void ResolveLoginForm(
    ScriptPromiseResolver<IDLNullable<DomicileLoginForm>>* resolver,
    domicile::mojom::blink::WebViewLoginFormPtr form) {
  DomicileLoginForm* found = nullptr;
  if (form) {
    found = DomicileLoginForm::Create();
    found->setUrl(form->url.GetString());
    found->setUsername(form->username);
    found->setPassword(form->password);
  }
  resolver->Resolve(found);
}

void ResolveLogin(ScriptPromiseResolver<IDLNullable<DomicileLogin>>* resolver,
                  domicile::mojom::blink::PageLoginValuesPtr values) {
  DomicileLogin* login = nullptr;
  if (values) {
    login = DomicileLogin::Create();
    login->setUsername(values->username);
    login->setPassword(values->password);
  }
  resolver->Resolve(login);
}

void ResolveFilled(ScriptPromiseResolver<IDLBoolean>* resolver, bool filled) {
  resolver->Resolve(filled);
}

}  // namespace

ScriptPromise<IDLNullable<DomicileLoginForm>> HTMLWebViewElement::loginForm(
    ScriptState* script_state,
    ExceptionState& exception_state) {
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return EmptyPromise();
  }
  auto* resolver = MakeGarbageCollected<
      ScriptPromiseResolver<IDLNullable<DomicileLoginForm>>>(
      script_state, exception_state.GetContext());
  auto promise = resolver->Promise();
  guest_->FindLogin(mojo::WrapCallbackWithDropHandler(
      BindOnce(&ResolveLoginForm, WrapPersistent(resolver)),
      BindOnce(&RejectUnanswered, WrapPersistent(resolver))));
  return promise;
}

ScriptPromise<IDLBoolean> HTMLWebViewElement::fillLogin(
    ScriptState* script_state,
    const DomicileLogin* login,
    ExceptionState& exception_state) {
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return EmptyPromise();
  }
  auto* resolver = MakeGarbageCollected<ScriptPromiseResolver<IDLBoolean>>(
      script_state, exception_state.GetContext());
  auto promise = resolver->Promise();
  // A null String is mojom's null.
  guest_->FillLogin(login->hasUsername() ? login->username() : String(),
                    login->hasPassword() ? login->password() : String(),
                    mojo::WrapCallbackWithDropHandler(
                        BindOnce(&ResolveFilled, WrapPersistent(resolver)),
                        BindOnce(&RejectUnanswered, WrapPersistent(resolver))));
  return promise;
}

ScriptPromise<IDLNullable<DomicileLogin>> HTMLWebViewElement::askForLogin(
    ScriptState* script_state,
    const DomicileLoginRequest* request,
    ExceptionState& exception_state) {
  const KURL url(request->url());
  if (!url.IsValid() || !url.ProtocolIs("https")) {
    exception_state.ThrowTypeError("A login form's address must be https.");
    return EmptyPromise();
  }
  if (!request->hasUsername() && !request->hasPassword()) {
    exception_state.ThrowTypeError(
        "A login form must have a username or a password.");
    return EmptyPromise();
  }
  if (!guest_.is_bound()) {
    exception_state.ThrowDOMException(DOMExceptionCode::kInvalidStateError,
                                      "This <webview> has no page yet.");
    return EmptyPromise();
  }
  auto* resolver =
      MakeGarbageCollected<ScriptPromiseResolver<IDLNullable<DomicileLogin>>>(
          script_state, exception_state.GetContext());
  auto promise = resolver->Promise();
  guest_->AskForLogin(
      domicile::mojom::blink::WebViewLoginRequest::New(
          url, request->title(),
          request->hasUsername() ? request->username() : String(),
          request->hasPassword() ? request->password() : String(),
          request->submit(), request->style()),
      mojo::WrapCallbackWithDropHandler(
          BindOnce(&ResolveLogin, WrapPersistent(resolver)),
          BindOnce(&RejectUnanswered, WrapPersistent(resolver))));
  return promise;
}

// State updates store the new value before dispatching, so handlers read it.
void HTMLWebViewElement::HistoryChanged(bool can_go_back, bool can_go_forward) {
  can_go_back_ = can_go_back;
  can_go_forward_ = can_go_forward;

  // Bubbles, like the focus event.
  DispatchEvent(*Event::CreateBubble(AtomicString(kHistoryChangeEvent)));
}

void HTMLWebViewElement::LoadingChanged(bool is_loading) {
  loading_ = is_loading;

  DispatchEvent(*Event::CreateBubble(AtomicString(kLoadingChangeEvent)));
}

void HTMLWebViewElement::LoadProgressChanged(double progress) {
  load_progress_ = progress;

  DispatchEvent(*Event::CreateBubble(AtomicString(kLoadProgressChangeEvent)));
}

void HTMLWebViewElement::PageChanged(
    const KURL& url,
    domicile::mojom::blink::WebViewSecurity security) {
  // Set both before dispatching, so a handler never sees a new URL with the
  // old security level.
  url_ = url.GetString();
  security_ = String(domicile::WebViewSecurityName(security));

  DispatchEvent(*Event::CreateBubble(AtomicString(kPageChangeEvent)));
}

void HTMLWebViewElement::UnhandledKeyDown(const String& key,
                                          const String& code,
                                          bool alt_key,
                                          bool ctrl_key,
                                          bool shift_key,
                                          bool meta_key,
                                          bool repeat) {
  KeyboardEventInit* init = KeyboardEventInit::Create();
  init->setBubbles(true);
  init->setKey(key);
  init->setCode(code);
  init->setAltKey(alt_key);
  init->setCtrlKey(ctrl_key);
  init->setShiftKey(shift_key);
  init->setMetaKey(meta_key);
  init->setRepeat(repeat);
  DispatchEvent(*MakeGarbageCollected<KeyboardEvent>(
      AtomicString(kGuestKeydownEvent), init));
}

void HTMLWebViewElement::UnhandledModifierUp(const String& key,
                                             const String& code) {
  KeyboardEventInit* init = KeyboardEventInit::Create();
  init->setBubbles(true);
  init->setKey(key);
  init->setCode(code);
  DispatchEvent(*MakeGarbageCollected<KeyboardEvent>(
      AtomicString(kGuestKeyupEvent), init));
}

void HTMLWebViewElement::Replaced(bool unloaded) {
  // The old page's asks go with it, as when it withdraws them.
  PermissionRequestWithdrawn();
  DeviceRequestWithdrawn();
  DialogWithdrawn();
  SignInWithdrawn();
  PromptWithdrawn();
  IdentityWithdrawn();
  PickerWithdrawn();
  if (external_app_) {
    external_app_->DismissIfUnanswered();
  }
  DropGuest();
  // The old page is attached to the placeholder frame, and stays there until
  // the frame goes, so the new page needs a new one. Removing the frame
  // detaches the old page, which the browser destroys. Inserting this element
  // makes a placeholder and asks for the window the same way, and the window
  // id now names the new page.
  DisconnectContentFrame();
  // The new page reports these only when set.
  if (!target_url_.empty()) {
    TargetUrlChanged(KURL());
  }
  if (!tooltip_.empty()) {
    TooltipChanged(g_empty_string, 0, 0);
  }
  if (page_fullscreen_) {
    PageFullscreenChanged(false);
  }
  if (wake_lock_) {
    WakeLockChanged(false);
  }
  if (!render_process_gone_.empty()) {
    RenderProcessChanged(
        domicile::mojom::blink::WebViewRenderProcess::kRunning, 0);
  }
  if (!page_failure_.empty()) {
    PageFailureChanged(nullptr);
  }
  if (!privacy_site_.empty()) {
    SitePrivacyChanged(nullptr);
  }
  if (pick_hover_) {
    SetPickHover(nullptr);
  }
  if (!outlines_->elements.empty() || outlines_->total > 0) {
    SetOutlines(domicile::mojom::blink::PageOutlines::New());
  }
  // A handler of these may have removed this element.
  if (!isConnected()) {
    return;
  }
  shows_when_rendered_ = unloaded && !IsRendered();
  // A listener for one of the events above may have removed this. It asks for
  // the page when it is inserted again.
  if (isConnected()) {
    DidNotifySubtreeInsertionsToDocument();
  }
}

void HTMLWebViewElement::ZoomChanged(double factor) {
  zoom_ = factor;

  DispatchEvent(*Event::CreateBubble(AtomicString(kZoomChangeEvent)));
}

void HTMLWebViewElement::FaviconChanged(const KURL& icon) {
  favicon_ = icon.IsValid() ? icon.GetString() : String("");

  DispatchEvent(*Event::CreateBubble(AtomicString(kFaviconChangeEvent)));
}

void HTMLWebViewElement::DescriptionChanged(const String& description) {
  description_ = description;

  DispatchEvent(*Event::CreateBubble(AtomicString(kDescriptionChangeEvent)));
}

void HTMLWebViewElement::TargetUrlChanged(const KURL& url) {
  target_url_ = url.IsValid() ? url.GetString() : String("");
  UpdatePointerListener();

  DispatchEvent(*Event::CreateBubble(AtomicString(kTargetUrlChangeEvent)));
}

void HTMLWebViewElement::TooltipChanged(const String& text,
                                        int32_t x,
                                        int32_t y) {
  tooltip_ = text;
  tooltip_x_ = x;
  tooltip_y_ = y;
  UpdatePointerListener();

  DispatchEvent(*Event::CreateBubble(AtomicString(kTooltipChangeEvent)));
}

void HTMLWebViewElement::UpdatePointerListener() {
  // The guest's renderer reports nothing when the pointer leaves the page, but
  // the pointer then moves over this document.
  if (target_url_.empty() && tooltip_.empty()) {
    if (pointer_listener_) {
      GetDocument().removeEventListener(event_type_names::kMousemove,
                                        pointer_listener_.Get(),
                                        /*use_capture=*/false);
      pointer_listener_ = nullptr;
    }
  } else if (!pointer_listener_) {
    pointer_listener_ = MakeGarbageCollected<PointerMovedListener>(
        BindRepeating(&HTMLWebViewElement::PointerMoved,
                      WrapWeakPersistent(this)));
    GetDocument().addEventListener(event_type_names::kMousemove,
                                   pointer_listener_.Get());
  }
}

void HTMLWebViewElement::PointerMoved(Event* event) {
  // A move on this element is the pointer entering the page.
  if (event->target() != this && guest_.is_bound()) {
    guest_->PointerLeft();
  }
}

void HTMLWebViewElement::FindChanged(int32_t matches, int32_t active_match) {
  find_matches_ = matches;
  find_active_match_ = active_match;

  DispatchEvent(*Event::CreateBubble(AtomicString(kFindChangeEvent)));
}

void HTMLWebViewElement::ContentSizeChanged(int32_t width, int32_t height) {
  content_width_ = width;
  content_height_ = height;

  DispatchEvent(*Event::CreateBubble(AtomicString(kContentSizeChangeEvent)));
}

void HTMLWebViewElement::PageFullscreenChanged(bool fullscreen) {
  page_fullscreen_ = fullscreen;

  DispatchEvent(
      *Event::CreateBubble(AtomicString(kPageFullscreenChangeEvent)));
}

void HTMLWebViewElement::WakeLockChanged(bool held) {
  wake_lock_ = held;

  DispatchEvent(*Event::CreateBubble(AtomicString(kWakeLockChangeEvent)));
}

void HTMLWebViewElement::PickHoverChanged(
    domicile::mojom::blink::PointedElementPtr element,
    PickHoverChangedCallback callback) {
  SetPickHover(std::move(element));
  std::move(callback).Run();
}

void HTMLWebViewElement::SetPickHover(
    domicile::mojom::blink::PointedElementPtr element) {
  pick_hover_ = std::move(element);

  DispatchEvent(*Event::CreateBubble(AtomicString(kPickHoverEvent)));
}

void HTMLWebViewElement::Picked(
    domicile::mojom::blink::PointedElementPtr element) {
  DispatchEvent(*MakeGarbageCollected<DomicilePickEvent>(
      AtomicString(kPickEvent), std::move(element)));
}

void HTMLWebViewElement::OutlinesChanged(
    domicile::mojom::blink::PageOutlinesPtr outlines,
    OutlinesChangedCallback callback) {
  SetOutlines(std::move(outlines));
  std::move(callback).Run();
}

void HTMLWebViewElement::SetOutlines(
    domicile::mojom::blink::PageOutlinesPtr outlines) {
  outlines_ = std::move(outlines);

  DispatchEvent(*Event::CreateBubble(AtomicString(kOutlinesEvent)));
}

void HTMLWebViewElement::RenderProcessChanged(
    domicile::mojom::blink::WebViewRenderProcess state,
    int32_t exit_code) {
  // Set both before dispatching, so a handler reads a matching pair.
  render_process_gone_ = String(domicile::WebViewRenderProcessName(state));
  render_process_exit_code_ = exit_code;

  DispatchEvent(*Event::CreateBubble(AtomicString(kRenderProcessChangeEvent)));
}

void HTMLWebViewElement::PageFailureChanged(
    domicile::mojom::blink::WebViewPageFailurePtr failure) {
  // Set all before dispatching, so a handler reads a matching set.
  if (failure) {
    page_failure_ = String(domicile::WebViewPageFailureKindName(failure->kind));
    page_failure_url_ = failure->url.GetString();
    page_failure_error_ = failure->error;
    page_failure_http_status_ = failure->http_status;
    page_failure_can_proceed_ = failure->can_proceed;
  } else {
    page_failure_ = g_empty_string;
    page_failure_url_ = g_empty_string;
    page_failure_error_ = g_empty_string;
    page_failure_http_status_ = 0;
    page_failure_can_proceed_ = false;
  }

  DispatchEvent(*Event::CreateBubble(AtomicString(kPageFailureChangeEvent)));
}

void HTMLWebViewElement::KeyDelivered() {
  DispatchEvent(*Event::CreateBubble(AtomicString(kKeyDeliveredEvent)));
}

void HTMLWebViewElement::ZoomRequested(bool zoom_in) {
  DispatchEvent(*Event::CreateBubble(
      AtomicString(zoom_in ? kZoomInRequestEvent : kZoomOutRequestEvent)));
}

// Held in `waiting_choosers_` until answered. If no listener calls
// `preventDefault()`, the shell has no picker, so cancel immediately.
void HTMLWebViewElement::FileChooserRequested(
    domicile::mojom::blink::WebViewFileChooserMode mode,
    const Vector<String>& accept,
    const String& suggested_name,
    const String& home,
    const String& folder,
    FileChooserRequestedCallback callback) {
  auto* event = MakeGarbageCollected<DomicileFileChooserEvent>(
      AtomicString(kFileChooserEvent), mode, accept, suggested_name, home,
      folder, std::move(callback), *this);
  waiting_choosers_.insert(event);
  DispatchEvent(*event);
  if (!event->defaultPrevented()) {
    event->CancelIfUnanswered();
  }
}

// Held in `permission_request_` until answered. If no listener calls
// `preventDefault()`, the shell draws no prompt, so ignore immediately.
void HTMLWebViewElement::PermissionRequested(
    const KURL& origin,
    const Vector<domicile::mojom::blink::WebViewPermission>& permissions,
    PermissionRequestedCallback callback) {
  // The browser withdraws a request before sending the next one. Answer a
  // stale one anyway, so its callback is never dropped unrun.
  if (permission_request_) {
    permission_request_->IgnoreIfUnanswered();
  }
  auto* event = MakeGarbageCollected<DomicilePermissionRequestEvent>(
      AtomicString(kPermissionRequestEvent),
      SecurityOrigin::Create(origin)->ToString(), permissions,
      std::move(callback), *this);
  permission_request_ = event;
  DispatchEvent(*event);
  if (!event->defaultPrevented()) {
    event->IgnoreIfUnanswered();
  }
}

// Only for a request still held: one the shell answered is already gone.
void HTMLWebViewElement::PermissionRequestWithdrawn() {
  if (permission_request_) {
    permission_request_->IgnoreIfUnanswered();
    DispatchEvent(
        *Event::CreateBubble(AtomicString(kPermissionRequestWithdrawnEvent)));
  }
}

void HTMLWebViewElement::PermissionRequestAnswered(
    DomicilePermissionRequestEvent& event) {
  if (permission_request_ == &event) {
    permission_request_ = nullptr;
  }
}

// Held in `device_request_` until answered. If no listener calls
// `preventDefault()`, the shell draws no chooser, so cancel immediately.
void HTMLWebViewElement::DeviceRequested(const String& title,
                                         bool multiple,
                                         DeviceRequestedCallback callback) {
  // The browser withdraws a request before sending the next one. Answer a
  // stale one anyway, so its callback is never dropped unrun.
  if (device_request_) {
    device_request_->CancelIfUnanswered();
  }
  auto* event = MakeGarbageCollected<DomicileDeviceRequestEvent>(
      AtomicString(kDeviceRequestEvent), title, multiple, std::move(callback),
      *this);
  device_request_ = event;
  DispatchEvent(*event);
  if (!event->defaultPrevented()) {
    event->CancelIfUnanswered();
  }
}

// Only for a request still held: devices for one already answered are stale.
void HTMLWebViewElement::DevicesOffered(
    Vector<domicile::mojom::blink::WebViewDevicePtr> devices) {
  if (device_request_) {
    device_request_->Offer(devices);
    DispatchEvent(
        *Event::CreateBubble(AtomicString(kDeviceRequestChangeEvent)));
  }
}

// Only for a request still held: one the shell answered is already gone.
void HTMLWebViewElement::DeviceRequestWithdrawn() {
  if (device_request_) {
    device_request_->CancelIfUnanswered();
    DispatchEvent(
        *Event::CreateBubble(AtomicString(kDeviceRequestWithdrawnEvent)));
  }
}

void HTMLWebViewElement::DeviceRequestAnswered(
    DomicileDeviceRequestEvent& event) {
  if (device_request_ == &event) {
    device_request_ = nullptr;
  }
}

// Held in `dialog_` until answered. If no listener calls `preventDefault()`,
// the shell shows nothing, so answer immediately (AnswerUnclaimed).
void HTMLWebViewElement::DialogRequested(
    const KURL& origin,
    domicile::mojom::blink::WebViewDialogType type,
    const String& message,
    const String& default_prompt,
    DialogRequestedCallback callback) {
  // The browser withdraws a dialog before sending the next one. Answer a stale
  // one anyway, so its callback is never dropped unrun.
  if (dialog_) {
    dialog_->DismissIfUnanswered();
  }
  auto* event = MakeGarbageCollected<DomicileDialogEvent>(
      AtomicString(kDialogEvent), type,
      SecurityOrigin::Create(origin)->ToString(), message, default_prompt,
      std::move(callback), *this);
  dialog_ = event;
  DispatchEvent(*event);
  if (!event->defaultPrevented()) {
    event->AnswerUnclaimed();
  }
}

// Only for a dialog still held: one the shell answered is already gone.
void HTMLWebViewElement::DialogWithdrawn() {
  if (dialog_) {
    dialog_->DismissIfUnanswered();
    DispatchEvent(*Event::CreateBubble(AtomicString(kDialogWithdrawnEvent)));
  }
}

// Answered when dispatch returns, so the navigation waits only on the shell's
// listeners.
void HTMLWebViewElement::WillNavigate(const KURL& url,
                                      WillNavigateCallback callback) {
  auto* event = MakeGarbageCollected<DomicileWillNavigateEvent>(
      AtomicString(kWillNavigateEvent), url.GetString());
  DispatchEvent(*event);
  std::move(callback).Run(!event->defaultPrevented());
}

// Held in `external_app_` until answered. A newer request replaces an older
// one, which opens nothing and is withdrawn from the shell first.
void HTMLWebViewElement::ExternalAppRequested(
    const KURL& url,
    const KURL& origin,
    bool may_remember,
    ExternalAppRequestedCallback callback) {
  if (external_app_) {
    external_app_->DismissIfUnanswered();
    DispatchEvent(
        *Event::CreateBubble(AtomicString(kExternalAppWithdrawnEvent)));
  }
  auto* event = MakeGarbageCollected<DomicileExternalAppEvent>(
      AtomicString(kExternalAppEvent), url.GetString(),
      origin.IsValid() ? SecurityOrigin::Create(origin)->ToString()
                       : g_empty_string,
      may_remember, std::move(callback), *this);
  external_app_ = event;
  DispatchEvent(*event);
  if (!event->defaultPrevented()) {
    event->DismissIfUnanswered();
  }
}

void HTMLWebViewElement::ExternalAppAnswered(DomicileExternalAppEvent& event) {
  if (external_app_ == &event) {
    external_app_ = nullptr;
  }
}

// Held in `sign_in_` until answered. A newer request replaces an older one,
// which is canceled and withdrawn from the shell first.
void HTMLWebViewElement::SignInRequested(const KURL& url,
                                         const String& realm,
                                         bool proxy,
                                         bool secure,
                                         SignInRequestedCallback callback) {
  if (sign_in_) {
    sign_in_->DismissIfUnanswered();
    DispatchEvent(*Event::CreateBubble(AtomicString(kSignInWithdrawnEvent)));
  }
  auto* event = MakeGarbageCollected<DomicileSignInEvent>(
      AtomicString(kSignInEvent), url.GetString(), realm, proxy, secure,
      std::move(callback), *this);
  sign_in_ = event;
  DispatchEvent(*event);
  if (!event->defaultPrevented()) {
    event->DismissIfUnanswered();
  }
}

// Only for a request still held: one the shell answered is already gone.
void HTMLWebViewElement::SignInWithdrawn() {
  if (sign_in_) {
    sign_in_->DismissIfUnanswered();
    DispatchEvent(*Event::CreateBubble(AtomicString(kSignInWithdrawnEvent)));
  }
}

void HTMLWebViewElement::SignInAnswered(DomicileSignInEvent& event) {
  if (sign_in_ == &event) {
    sign_in_ = nullptr;
  }
}

// Held in `prompt_` until answered. A newer prompt replaces an older one,
// which is answered no and withdrawn from the shell first.
void HTMLWebViewElement::PromptRequested(
    domicile::mojom::blink::WebViewPromptPtr prompt,
    PromptRequestedCallback callback) {
  if (prompt_) {
    prompt_->DismissIfUnanswered();
    DispatchEvent(*Event::CreateBubble(AtomicString(kPromptWithdrawnEvent)));
  }
  auto* event = MakeGarbageCollected<DomicilePromptEvent>(
      AtomicString(kPromptEvent), *prompt, std::move(callback), *this);
  prompt_ = event;
  DispatchEvent(*event);
  if (!event->defaultPrevented()) {
    event->DismissIfUnanswered();
  }
}

// Only for a prompt still held: one the shell answered is already gone.
void HTMLWebViewElement::PromptWithdrawn() {
  if (prompt_) {
    prompt_->DismissIfUnanswered();
    DispatchEvent(*Event::CreateBubble(AtomicString(kPromptWithdrawnEvent)));
  }
}

void HTMLWebViewElement::PromptAnswered(DomicilePromptEvent& event) {
  if (prompt_ == &event) {
    prompt_ = nullptr;
  }
}

// Held in `identity_` until answered. The next step replaces the one shown,
// which is answered as unanswered and withdrawn from the shell first.
void HTMLWebViewElement::IdentityRequested(
    domicile::mojom::blink::WebViewIdentityRequestPtr request,
    IdentityRequestedCallback callback) {
  if (identity_) {
    identity_->NoneIfUnanswered();
    DispatchEvent(*Event::CreateBubble(AtomicString(kIdentityWithdrawnEvent)));
  }
  auto* event = MakeGarbageCollected<DomicileIdentityEvent>(
      AtomicString(kIdentityEvent), std::move(request), std::move(callback),
      *this);
  identity_ = event;
  DispatchEvent(*event);
  if (!event->defaultPrevented()) {
    event->NoneIfUnanswered();
  }
}

// Only for a step still held: one the shell answered is already gone.
void HTMLWebViewElement::IdentityWithdrawn() {
  if (identity_) {
    identity_->NoneIfUnanswered();
    DispatchEvent(*Event::CreateBubble(AtomicString(kIdentityWithdrawnEvent)));
  }
}

void HTMLWebViewElement::IdentityAnswered(DomicileIdentityEvent& event) {
  if (identity_ == &event) {
    identity_ = nullptr;
  }
}

void HTMLWebViewElement::PickerRequested(
    domicile::mojom::blink::WebViewPickerPtr picker,
    PickerRequestedCallback callback) {
  if (picker_) {
    picker_->CancelIfUnanswered();
    DispatchEvent(*Event::CreateBubble(AtomicString(kPickerWithdrawnEvent)));
  }
  auto* event = MakeGarbageCollected<DomicilePickerEvent>(
      AtomicString(kPickerEvent), *picker, std::move(callback), *this);
  picker_ = event;
  DispatchEvent(*event);
  if (!event->defaultPrevented()) {
    event->CancelIfUnanswered();
  }
}

void HTMLWebViewElement::PickerWithdrawn() {
  if (picker_) {
    picker_->CancelIfUnanswered();
    DispatchEvent(*Event::CreateBubble(AtomicString(kPickerWithdrawnEvent)));
  }
}

void HTMLWebViewElement::PickerAnswered(DomicilePickerEvent& event) {
  if (picker_ == &event) {
    picker_ = nullptr;
  }
}

void HTMLWebViewElement::DialogAnswered(DomicileDialogEvent& event) {
  if (dialog_ == &event) {
    dialog_ = nullptr;
  }
}

void HTMLWebViewElement::SitePermissionsChanged(
    Vector<domicile::mojom::blink::WebViewSitePermissionPtr> permissions) {
  site_permissions_.clear();
  for (const auto& permission : permissions) {
    site_permissions_.push_back(std::make_pair(
        DomicilePermissionRequestEvent::PermissionName(permission->permission),
        String(domicile::WebViewPermissionSettingName(permission->setting))));
  }

  DispatchEvent(
      *Event::CreateBubble(AtomicString(kSitePermissionsChangeEvent)));
}

void HTMLWebViewElement::SitePrivacyChanged(
    domicile::mojom::blink::WebViewSitePrivacyPtr privacy) {
  if (privacy) {
    privacy_site_ = privacy->site;
    block_ads_and_trackers_ = domicile::WebViewAdBlockingName(
        privacy->block_ads_and_trackers);
    block_ads_and_trackers_set_for_ = domicile::WebViewAdBlockingSetForName(privacy->set_for);
    blocked_count_ = privacy->blocked;
    privacy_protections_.clear();
    privacy_protections_set_for_.clear();
    for (const auto& protection : privacy->protections) {
      const String name = domicile::WebViewProtectionName(protection->protection);
      privacy_protections_.emplace_back(name, protection->on ? "on" : "off");
      privacy_protections_set_for_.emplace_back(
          name, domicile::WebViewAdBlockingSetForName(protection->set_for));
    }
    blocked_popups_.clear();
    for (const auto& popup : privacy->blocked_popups) {
      blocked_popups_.push_back(BlockedPopup{
          .id = popup->id,
          .url = popup->url.GetString(),
          .reason = domicile::WebViewPopupBlockReasonName(popup->reason)});
    }
    hidden_elements_.clear();
    for (const auto& element : privacy->hidden_elements) {
      hidden_elements_.emplace_back(element->selector, element->name);
    }
  } else {
    privacy_site_ = g_empty_string;
    block_ads_and_trackers_ = g_empty_string;
    block_ads_and_trackers_set_for_ = g_empty_string;
    blocked_count_ = 0;
    privacy_protections_.clear();
    privacy_protections_set_for_.clear();
    blocked_popups_.clear();
    hidden_elements_.clear();
  }

  DispatchEvent(*Event::CreateBubble(AtomicString(kSitePrivacyChangeEvent)));
}

// Does not change the reported mode: the browser reports the result in
// SitePrivacyChanged.
void HTMLWebViewElement::setBlockAdsAndTrackers(
    const String& mode,
    const String& scope,
    ExceptionState& exception_state) {
  std::optional<domicile::mojom::blink::WebViewAdBlocking> named;
  if (!mode.IsNull()) {
    named = domicile::WebViewAdBlockingNamed<domicile::mojom::blink::WebViewAdBlocking>(
        mode.Utf8());
    if (!named.has_value()) {
      exception_state.ThrowTypeError(
          "A mode must be \"standard\", \"strict\", \"off\" or null.");
      return;
    }
  }
  if (scope != "site" && scope != "window") {
    exception_state.ThrowTypeError("It must be for \"site\" or \"window\".");
    return;
  }
  // The last page's site stays when it goes, so check for a guest too.
  if (privacy_site_.empty() || !guest_.is_bound()) {
    exception_state.ThrowDOMException(
        DOMExceptionCode::kInvalidStateError,
        "This page is not a website, which is never blocked.");
    return;
  }
  if (scope == "site") {
    guest_->SetAdBlockingForSite(named);
  } else {
    guest_->SetAdBlockingForWindow(named);
  }
}

HeapVector<Member<DomicileBlockedPopup>> HTMLWebViewElement::blockedPopups()
    const {
  HeapVector<Member<DomicileBlockedPopup>> listed;
  listed.reserve(blocked_popups_.size());
  for (const BlockedPopup& popup : blocked_popups_) {
    auto* entry = DomicileBlockedPopup::Create();
    entry->setId(popup.id);
    entry->setUrl(popup.url);
    entry->setReason(popup.reason);
    listed.push_back(entry);
  }
  return listed;
}

// The browser reports what is left in SitePrivacyChanged.
void HTMLWebViewElement::openBlockedPopup(int32_t id) {
  // Only a guest lists blocked popups; an id from before it went is dropped.
  if (guest_.is_bound()) {
    guest_->OpenBlockedPopup(id);
  }
}

// The browser reports the result in SitePrivacyChanged. The selector is parsed
// here first, as countMatches() parses it.
void HTMLWebViewElement::hideElement(const String& selector,
                                     const String& name,
                                     ExceptionState& exception_state) {
  GetDocument().QuerySelector(AtomicString(selector), exception_state);
  if (exception_state.HadException()) {
    return;
  }
  // The page's stylesheet leaves out a selector that could end its rule
  // (CosmeticStylesheetOf).
  if (selector.contains('{') || selector.contains('}')) {
    exception_state.ThrowDOMException(
        DOMExceptionCode::kSyntaxError,
        "A selector to hide by must have its braces escaped.");
    return;
  }
  // The last page's site stays when it goes, so check for a guest too.
  if (privacy_site_.empty() || !guest_.is_bound()) {
    exception_state.ThrowDOMException(
        DOMExceptionCode::kInvalidStateError,
        "This page is not a website, which nothing can be hidden on.");
    return;
  }
  guest_->HideElement(selector, name);
}

void HTMLWebViewElement::showElement(const String& selector,
                                     ExceptionState& exception_state) {
  // The last page's site stays when it goes, so check for a guest too.
  if (privacy_site_.empty() || !guest_.is_bound()) {
    exception_state.ThrowDOMException(
        DOMExceptionCode::kInvalidStateError,
        "This page is not a website, which hides nothing.");
    return;
  }
  guest_->ShowElement(selector);
}

// As setBlockAdsAndTrackers: the browser reports the result.
void HTMLWebViewElement::setPrivacyProtection(const String& protection,
                                              std::optional<bool> on,
                                              const String& scope,
                                              ExceptionState& exception_state) {
  const std::optional<domicile::mojom::blink::WebViewProtection> named =
      domicile::WebViewProtectionNamed<domicile::mojom::blink::WebViewProtection>(
          protection.Utf8());
  if (!named.has_value()) {
    exception_state.ThrowTypeError(
        "A protection must be \"hideDeviceDetails\", "
        "\"removeTrackingFromLinks\", \"hideCookieBanners\" or "
        "\"blockPopups\".");
    return;
  }
  if (scope != "site" && scope != "window") {
    exception_state.ThrowTypeError("It must be for \"site\" or \"window\".");
    return;
  }
  // The last page's site stays when it goes, so check for a guest too.
  if (privacy_site_.empty() || !guest_.is_bound()) {
    exception_state.ThrowDOMException(
        DOMExceptionCode::kInvalidStateError,
        "This page is not a website, which has no protections.");
    return;
  }
  if (scope == "site") {
    guest_->SetProtectionForSite(*named, on);
  } else {
    guest_->SetProtectionForWindow(*named, on);
  }
}

// Stored before dispatch, so a handler can run the menu immediately.
void HTMLWebViewElement::ContextMenuRequested(
    domicile::mojom::blink::WebViewContextMenuPtr menu) {
  auto* event = MakeGarbageCollected<DomicileContextMenuEvent>(
      AtomicString(kContextMenuEvent), std::move(menu), *this);
  context_menu_ = event;
  DispatchEvent(*event);
}

// Bubbles, like the state events.
void HTMLWebViewElement::CloseRequested() {
  DispatchEvent(*Event::CreateBubble(AtomicString(kCloseEvent)));
}

// Bubbles, like CloseRequested.
void HTMLWebViewElement::FocusRequested() {
  DispatchEvent(*Event::CreateBubble(AtomicString(kFocusRequestEvent)));
}

void HTMLWebViewElement::FileChooserAnswered(DomicileFileChooserEvent& event) {
  waiting_choosers_.erase(&event);
}

}  // namespace blink
