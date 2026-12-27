// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef THIRD_PARTY_BLINK_RENDERER_CORE_HTML_DOMICILE_HTML_WEB_VIEW_ELEMENT_H_
#define THIRD_PARTY_BLINK_RENDERER_CORE_HTML_DOMICILE_HTML_WEB_VIEW_ELEMENT_H_

#include <cstdint>
#include <optional>
#include <utility>

#include "components/domicile/mojom/page_elements.mojom-blink.h"
#include "components/domicile/mojom/web_view_guest.mojom-blink.h"
#include "third_party/blink/renderer/bindings/core/v8/idl_types.h"
#include "third_party/blink/renderer/bindings/core/v8/script_promise.h"
#include "third_party/blink/renderer/core/core_export.h"
#include "third_party/blink/renderer/core/dom/events/native_event_listener.h"
#include "third_party/blink/renderer/core/html/html_frame_element_base.h"
#include "third_party/blink/renderer/platform/mojo/heap_mojo_receiver.h"
#include "third_party/blink/renderer/platform/heap/collection_support/heap_hash_set.h"
#include "third_party/blink/renderer/platform/heap/collection_support/heap_vector.h"
#include "third_party/blink/renderer/platform/mojo/heap_mojo_remote.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/wtf/text/wtf_string.h"
#include "third_party/blink/renderer/platform/wtf/vector.h"
#include "ui/gfx/geometry/size.h"

namespace blink {

class DomicileBlockedPopup;
class DomicileContextMenuEvent;
class DomicileDeviceRequestEvent;
class DomicileDialogEvent;
class DomicileExternalAppEvent;
class DomicilePageOutlines;
class DomicilePickerEvent;
class DomicilePointedElement;
class DomicileIdentityEvent;
class DomicilePromptEvent;
class DomicileSignInEvent;
class DomicileFileChooserEvent;
class DomicileHistory;
class DomicileLogin;
class DomicileLoginForm;
class DomicileLoginRequest;
class DomicileMediaDevices;
class DomicilePermissionRequestEvent;
class ExceptionState;
class ScriptState;

// <webview>: a browser page embedded in a shell, driven by `src`, goBack(),
// goForward(), stop() and reload(). Defined by the fork because a custom
// element's name needs a hyphen.
//
// The element owns a placeholder frame that stays on about:blank. `src` goes
// to the browser over WebViewGuestHost, which attaches a guest WebContents to
// that frame. A guest's main frame passes X-Frame-Options and CSP
// frame-ancestors; see components/domicile/browser/web_view_guest.h.
//
// Known gap: `srcdoc` is not intercepted, so setting it would navigate the
// placeholder frame. The IDL has no srcdoc and nothing sets it.
class CORE_EXPORT HTMLWebViewElement final
    : public HTMLFrameElementBase,
      public domicile::mojom::blink::WebViewGuestClient {
  DEFINE_WRAPPERTYPEINFO();

 public:
  explicit HTMLWebViewElement(Document&);
  ~HTMLWebViewElement() override;

  // Required for `DynamicTo` and `IsA`: without it every downcast returns null
  // and nothing else fails. See node.h and
  // scripts/test-fork-elements-know-their-type.sh.
  ElementType GetElementType() const final {
    return ElementType::kHTMLWebViewElement;
  }

  // Address bar controls. They act on the guest's history in the browser, not
  // on the placeholder frame's.
  //
  // They never throw: the pipe lives as long as the element, and going back
  // with no history is a no-op.
  void goBack();
  void goForward();
  void goBackInNewWindow();
  void goForwardInNewWindow();
  ScriptPromise<DomicileHistory> history(ScriptState*, ExceptionState&);
  void goToHistoryEntry(int32_t id);
  void goToHistoryEntryInNewWindow(int32_t id);
  void stop();
  void reload();

  // Whether goBack() and goForward() would navigate, for graying out buttons.
  //
  // Properties, so a shell that mounts late can read the current state;
  // `domicile-history-change` only signals a change. Not content attributes,
  // which authors could overwrite. The browser pushes the values (see
  // WebViewGuestClient in components/domicile/mojom/web_view_guest.mojom) so
  // reading them never blocks.
  bool canGoBack() const { return can_go_back_; }
  bool canGoForward() const { return can_go_forward_; }

  // Whether a browser would show a loading spinner. A property, like
  // canGoBack. Combines `IsLoading()` with `should_show_loading_ui`, so
  // same-document navigations do not count. See WebViewGuest::ReportLoading.
  bool loading() const { return loading_; }

  // How far the page has loaded. A property, like canGoBack. See
  // LoadProgressChanged in components/domicile/mojom/web_view_guest.mojom.
  double loadProgress() const { return load_progress_; }

  // The page's current URL and security level, for an address bar. Both come
  // from the same navigation entry in one message, so they always match.
  // Properties, like canGoBack.
  //
  // Empty means the browser has not reported yet (the initial entry). Do not
  // read it as any security level.
  const String& url() const { return url_; }
  const String& security() const { return security_; }

  double zoom() const { return zoom_; }

  // The page's icon, or empty. See FaviconChanged in
  // components/domicile/mojom/web_view_guest.mojom.
  const String& favicon() const { return favicon_; }

  // The page's description, or empty. See DescriptionChanged in
  // components/domicile/mojom/web_view_guest.mojom.
  const String& description() const { return description_; }

  // The link under the pointer, or empty. See TargetUrlChanged in
  // components/domicile/mojom/web_view_guest.mojom.
  const String& targetUrl() const { return target_url_; }

  // The tooltip under the pointer, or empty, and where the pointer was when it
  // appeared, in this element's CSS pixels. See TooltipChanged in
  // components/domicile/mojom/web_view_guest.mojom.
  const String& tooltip() const { return tooltip_; }
  int32_t tooltipX() const { return tooltip_x_; }
  int32_t tooltipY() const { return tooltip_y_; }

  // Tells the browser the pointer left the page when the document sees a
  // move off this element. Listens only while a link or tooltip is shown;
  // UpdatePointerListener adds and removes it.
  void PointerMoved(Event* event);
  void UpdatePointerListener();
  void setZoom(double factor, ExceptionState&);

  // Find in page. The browser searches the guest; results arrive in
  // FindChanged.
  void find(const String& text, bool backward);
  void stopFinding();
  int32_t findMatches() const { return find_matches_; }
  int32_t findActiveMatch() const { return find_active_match_; }

  // The content's preferred size, from ContentSizeChanged.
  int32_t contentWidth() const { return content_width_; }
  int32_t contentHeight() const { return content_height_; }

  // Opens DevTools on the guest's page. See WebViewGuest.Inspect.
  void inspect();

  // Prints the guest's page. See WebViewGuest.Print.
  void print();

  // Whether the page is fullscreen, from PageFullscreenChanged.
  bool pageFullscreen() const { return page_fullscreen_; }
  void exitPageFullscreen();

  // Whether the page keeps the screens on, from WakeLockChanged.
  bool wakeLock() const { return wake_lock_; }

  // Whether the page is frozen. See RemoteFrameView::VisibilityChanged.
  bool frozen() const { return frozen_; }
  void setFrozen(bool frozen);

  // Tells the guest its box is `size`, in DIPs, while it has no renderer. From
  // RemoteFrame::SynchronizeVisualProperties.
  void ResizedWithoutRenderer(const gfx::Size& size);

  // Why the page's renderer went away, or empty while it runs, and its exit
  // code. See RenderProcessChanged in
  // components/domicile/mojom/web_view_guest.mojom.
  const String& renderProcessGone() const { return render_process_gone_; }
  int32_t renderProcessExitCode() const { return render_process_exit_code_; }

  // Why the page failed to load, or empty while it loaded, with the address,
  // Chromium's error name, the HTTP status and whether a warning may be
  // passed. See PageFailureChanged in
  // components/domicile/mojom/web_view_guest.mojom.
  const String& pageFailure() const { return page_failure_; }
  const String& pageFailureUrl() const { return page_failure_url_; }
  const String& pageFailureError() const { return page_failure_error_; }
  int32_t pageFailureHttpStatus() const { return page_failure_http_status_; }
  bool pageFailureCanProceed() const { return page_failure_can_proceed_; }
  void proceedPastWarning();

  // Runs `action` for `menu`. Throws InvalidStateError if a newer menu has
  // replaced it. See domicile_context_menu_event.h.
  void RunContextMenuAction(
      const DomicileContextMenuEvent& menu,
      domicile::mojom::blink::WebViewContextMenuAction action,
      ExceptionState&);
  // Replaces `menu`'s misspelled word with `word`. Throws as
  // RunContextMenuAction.
  void ReplaceMisspelling(const DomicileContextMenuEvent& menu,
                          const String& word,
                          ExceptionState&);
  // Runs `menu`'s extension entry `item`. Throws as RunContextMenuAction.
  void RunContextMenuExtensionItem(const DomicileContextMenuEvent& menu,
                                   int32_t item,
                                   ExceptionState&);

  // Releases a dispatched file chooser event once answered. See
  // `waiting_choosers_`.
  void FileChooserAnswered(DomicileFileChooserEvent&);

  // The site permissions from SitePermissionsChanged, as name and setting.
  const Vector<std::pair<String, String>>& sitePermissions() const {
    return site_permissions_;
  }
  void setSitePermission(const String& permission,
                         const String& setting,
                         ExceptionState&);
  // How the page blocks ads and trackers, from SitePrivacyChanged. Empty
  // strings and 0 for a page that is not a website.
  const String& privacySite() const { return privacy_site_; }
  const String& blockAdsAndTrackers() const { return block_ads_and_trackers_; }
  const String& blockAdsAndTrackersSetFor() const {
    return block_ads_and_trackers_set_for_;
  }
  int32_t blockedCount() const { return blocked_count_; }
  void setBlockAdsAndTrackers(const String& mode,
                              const String& scope,
                              ExceptionState&);
  // The page's other protections, by name, from SitePrivacyChanged.
  const Vector<std::pair<String, String>>& privacyProtections() const {
    return privacy_protections_;
  }
  const Vector<std::pair<String, String>>& privacyProtectionsSetFor() const {
    return privacy_protections_set_for_;
  }
  void setPrivacyProtection(const String& protection,
                            std::optional<bool> on,
                            const String& scope,
                            ExceptionState&);
  // What popup blocking stopped, from SitePrivacyChanged.
  HeapVector<Member<DomicileBlockedPopup>> blockedPopups() const;
  void openBlockedPopup(int32_t id);
  // What the user hid on the page's site, as selector and name, from
  // SitePrivacyChanged.
  const Vector<std::pair<String, String>>& hiddenElements() const {
    return hidden_elements_;
  }
  void hideElement(const String& selector, const String& name, ExceptionState&);
  void showElement(const String& selector, ExceptionState&);
  ScriptPromise<DomicileMediaDevices> mediaDevices(ScriptState*,
                                                   ExceptionState&);
  ScriptPromise<IDLUndefined> setMediaDevice(ScriptState*,
                                             const String& kind,
                                             const String& id,
                                             ExceptionState&);
  ScriptPromise<IDLLong> countMatches(ScriptState*,
                                      const String& selector,
                                      ExceptionState&);
  ScriptPromise<IDLLong> nextMatchCount(ScriptState*,
                                        const String& selector,
                                        int32_t count,
                                        ExceptionState&);
  ScriptPromise<IDLBoolean> clickMatch(ScriptState*,
                                       const String& selector,
                                       ExceptionState&);
  ScriptPromise<IDLNullable<DomicileLoginForm>> loginForm(ScriptState*,
                                                          ExceptionState&);
  ScriptPromise<IDLBoolean> fillLogin(ScriptState*,
                                      const DomicileLogin* login,
                                      ExceptionState&);
  ScriptPromise<IDLNullable<DomicileLogin>> askForLogin(
      ScriptState*,
      const DomicileLoginRequest* request,
      ExceptionState&);

  ScriptPromise<IDLNullable<DomicilePointedElement>>
  elementAt(ScriptState*, double x, double y, ExceptionState&);
  ScriptPromise<IDLNullable<DomicilePointedElement>>
  elementFor(ScriptState*, const String& ref, ExceptionState&);
  void startPicking(ExceptionState&);
  void stopPicking();
  DomicilePointedElement* pickHover() const;
  void outline(const Vector<String>& refs,
               const String& selector,
               ExceptionState&);
  DomicilePageOutlines* outlines() const;

  // Releases the permission request once answered. See
  // `permission_request_`.
  void PermissionRequestAnswered(DomicilePermissionRequestEvent&);

  // Releases the device request once answered. See `device_request_`.
  void DeviceRequestAnswered(DomicileDeviceRequestEvent&);

  // Releases the dialog once answered. See `dialog_`.
  void DialogAnswered(DomicileDialogEvent&);

  // Releases the external app request once answered. See `external_app_`.
  void ExternalAppAnswered(DomicileExternalAppEvent&);

  // Releases the sign-in request once answered. See `sign_in_`.
  void SignInAnswered(DomicileSignInEvent&);

  // Releases the prompt once answered. See `prompt_`.
  void PromptAnswered(DomicilePromptEvent&);
  // Releases the sign-in step once answered. See `identity_`.
  void IdentityAnswered(DomicileIdentityEvent&);
  // Releases the picker once answered. See `picker_`.
  void PickerAnswered(DomicilePickerEvent&);

  void Trace(Visitor*) const override;

 private:
  /**
   * Dispatches an event when this element gains focus, so the shell can raise
   * the window.
   *
   * A guest taking focus unfocuses the embedder's page first
   * (WebContentsImpl::SetFocusedFrameTree), and Document::SetFocusedElement
   * skips `focus` and `focusin` on an unfocused page. Without this, a click in
   * a browser window would produce no event. guard-webview-click.sh checks
   * this.
   *
   * Overrides SetFocused because Document::SetFocusedElement always calls it,
   * whatever route focus took. Patch 0011 makes the base's SetFocused callable
   * from a subclass.
   *
   * The embedder's page taking or losing focus (FocusType::kPage) only
   * updates the element: it neither moves focus into the guest nor
   * announces it. The browser decides which page has focus.
   * guard-webview-focus-stays-in-shell.sh checks this.
   */
  void SetFocused(bool received,
                  mojom::blink::FocusType,
                  BlurEventBehavior) override;

  /**
   * Dispatches the focus event synchronously. Deferring it (by queue or task)
   * loses the event. Document::SetFocusedElement allows frames to dispatch
   * events from SetFocused. Logs before and after for diagnosis.
   */
  void DispatchGuestFocus();

  /**
   * Dispatches the `focus` and `focusin` that Document::SetFocusedElement
   * skipped because the embedder's page is unfocused. Only then: a focused
   * page already got them.
   *
   * Upstream defers them until the page regains focus, but here the page lost
   * focus to its own guest, so focus-out handlers and React's onFocus would
   * see stale focus. The matching `blur` and `focusout` already fired in
   * FocusController::FocusHasChanged.
   *
   * Dispatched directly, not via Element::DispatchFocusInEvent, which may
   * queue on a ScopedEventQueue and lose the event. guard-webview-click.sh
   * checks this.
   */
  void DispatchSuppressedFocus(mojom::blink::FocusType);

  LayoutObject* CreateLayoutObject(const ComputedStyle&) override;
  void AttachLayoutTree(AttachContext&) override;
  void DidRecalcStyle(const StyleRecalcChange) override;

  // `src` never reaches HTMLFrameElementBase, which would navigate the
  // placeholder frame. Everything else does.
  void ParseAttribute(const AttributeModificationParams&) override;

  // The base creates the about:blank placeholder frame here, so this is the
  // earliest point to request a guest.
  void DidNotifySubtreeInsertionsToDocument() override;

  // Leaving the document removes the frame the page was attached to, and
  // content detaches the page. Drops every pipe to the browser, so it hides
  // the page and an element put back in the document (a move, as React's
  // `insertBefore` does) asks for it again from its new frame. `moveBefore`
  // keeps the frame, so it keeps the pipes.
  void RemovedFrom(ContainerNode& insertion_point) override;

  // Shows the window's unloaded page if this is rendered. See
  // `shows_when_rendered_`.
  void ShowIfRendered();
  void ShowSoonIfUnloaded();

  // Whether it is laid out and not `visibility: hidden`.
  bool IsRendered() const;

  // Requests a guest for the placeholder frame. Does nothing if there already
  // is one or there is no placeholder yet.
  void RequestGuest(bool rendered);

  // Sends the current `src` to the guest. Safe before the attach finishes.
  void NavigateGuest();
  // Tells the guest whether the element has `unseen`.
  void SendUnseen();

  // Drops the pipes to the browser and the menu of the page behind them.
  void DropGuest();

  // Whether `menu` is the newest of the current page's. Throws
  // InvalidStateError if not.
  bool IsCurrentMenu(const DomicileContextMenuEvent& menu, ExceptionState&);

  // Asks a new guest for the picking and outlines the last one had.
  void SendPicking();

  // Store what a page says and tell the shell.
  void SetPickHover(domicile::mojom::blink::PointedElementPtr element);
  void SetOutlines(domicile::mojom::blink::PageOutlinesPtr outlines);

  // kIframe, not a new value: everything that switches on owner type should
  // treat this like an <iframe>, and a new value in this //content enum would
  // touch every such switch.
  FrameOwnerElementType OwnerType() const final {
    return FrameOwnerElementType::kIframe;
  }

  network::ParsedPermissionsPolicy ConstructContainerPolicy() const override;

  // domicile::mojom::blink::WebViewGuestClient:
  //
  // The browser sends these only on change, so each dispatches its event
  // unconditionally.
  void HistoryChanged(bool can_go_back, bool can_go_forward) override;
  void LoadingChanged(bool is_loading) override;
  void LoadProgressChanged(double progress) override;
  void PageChanged(const KURL& url,
                   domicile::mojom::blink::WebViewSecurity security) override;

  // Dispatches a chord the page did not handle as a KeyboardEvent on this
  // element. See UnhandledKeyDown in
  // components/domicile/mojom/web_view_guest.mojom.
  void UnhandledKeyDown(const String& key,
                        const String& code,
                        bool alt_key,
                        bool ctrl_key,
                        bool shift_key,
                        bool meta_key,
                        bool repeat) override;

  // Dispatches a modifier the page let go of as a `domicile-guest-keyup`
  // KeyboardEvent on this element. See UnhandledModifierUp in
  // components/domicile/mojom/web_view_guest.mojom.
  void UnhandledModifierUp(const String& key, const String& code) override;
  // The window this shows has a new page: shows it in a new placeholder, an
  // unloaded one only once this is rendered. See WebViewGuestClient.Replaced.
  void Replaced(bool unloaded) override;

  // Dispatches `domicile-key-delivered`, which names no key. See KeyDelivered
  // in components/domicile/mojom/web_view_guest.mojom.
  void KeyDelivered() override;

  void ZoomChanged(double factor) override;

  void ZoomRequested(bool zoom_in) override;

  void FaviconChanged(const KURL& icon) override;

  void DescriptionChanged(const String& description) override;

  void TargetUrlChanged(const KURL& url) override;
  void TooltipChanged(const String& text, int32_t x, int32_t y) override;

  // Sent only on change, like HistoryChanged.
  void FindChanged(int32_t matches, int32_t active_match) override;
  void ContentSizeChanged(int32_t width, int32_t height) override;
  void PageFullscreenChanged(bool fullscreen) override;
  void WakeLockChanged(bool held) override;
  void PickHoverChanged(domicile::mojom::blink::PointedElementPtr element,
                        PickHoverChangedCallback callback) override;
  void Picked(domicile::mojom::blink::PointedElementPtr element) override;
  void OutlinesChanged(domicile::mojom::blink::PageOutlinesPtr outlines,
                       OutlinesChangedCallback callback) override;
  void RenderProcessChanged(domicile::mojom::blink::WebViewRenderProcess state,
                            int32_t exit_code) override;
  void PageFailureChanged(
      domicile::mojom::blink::WebViewPageFailurePtr failure) override;

  // Dispatches `domicile-file-chooser` for the shell to answer. If no listener
  // calls `preventDefault()`, the chooser is canceled after dispatch. See
  // domicile_file_chooser_event.h.
  void FileChooserRequested(
      domicile::mojom::blink::WebViewFileChooserMode mode,
      const Vector<String>& accept,
      const String& suggested_name,
      const String& home,
      const String& folder,
      FileChooserRequestedCallback callback) override;

  // Dispatches `domicile-permission-request`. If no listener calls
  // `preventDefault()`, the request is ignored after dispatch. See
  // domicile_permission_request_event.h.
  void PermissionRequested(
      const KURL& origin,
      const Vector<domicile::mojom::blink::WebViewPermission>& permissions,
      PermissionRequestedCallback callback) override;

  // Ignores the held request and dispatches
  // `domicile-permission-request-withdrawn`, so the shell stops showing it.
  void PermissionRequestWithdrawn() override;

  void SitePermissionsChanged(
      Vector<domicile::mojom::blink::WebViewSitePermissionPtr> permissions)
      override;

  void SitePrivacyChanged(
      domicile::mojom::blink::WebViewSitePrivacyPtr privacy) override;

  // Dispatches `domicile-device-request`. If no listener calls
  // `preventDefault()`, the request is canceled after dispatch. See
  // domicile_device_request_event.h.
  void DeviceRequested(const String& title,
                       bool multiple,
                       DeviceRequestedCallback callback) override;

  // Gives the held request its devices and dispatches
  // `domicile-device-request-change`.
  void DevicesOffered(
      Vector<domicile::mojom::blink::WebViewDevicePtr> devices) override;

  // Cancels the held request and dispatches
  // `domicile-device-request-withdrawn`, so the shell stops showing it.
  void DeviceRequestWithdrawn() override;

  // Dispatches `domicile-dialog`. If no listener calls `preventDefault()`,
  // the dialog is dismissed after dispatch. See domicile_dialog_event.h.
  void DialogRequested(const KURL& origin,
                       domicile::mojom::blink::WebViewDialogType type,
                       const String& message,
                       const String& default_prompt,
                       DialogRequestedCallback callback) override;

  // Dismisses the held dialog and dispatches `domicile-dialog-withdrawn`, so
  // the shell stops showing it.
  void DialogWithdrawn() override;

  // Dispatches `domicile-external-app`. If no listener calls
  // `preventDefault()`, it is dismissed after dispatch. See
  // domicile_external_app_event.h.
  void ExternalAppRequested(const KURL& url,
                            const KURL& origin,
                            bool may_remember,
                            ExternalAppRequestedCallback callback) override;

  // Dispatches `domicile-sign-in`. If no listener calls `preventDefault()`,
  // it is dismissed after dispatch. See domicile_sign_in_event.h.
  void SignInRequested(const KURL& url,
                       const String& realm,
                       bool proxy,
                       bool secure,
                       SignInRequestedCallback callback) override;

  // Dismisses the held sign-in request and dispatches
  // `domicile-sign-in-withdrawn`, so the shell stops showing it.
  void SignInWithdrawn() override;

  // Dispatches `domicile-prompt`. If no listener calls `preventDefault()`, it
  // is dismissed after dispatch. See domicile_prompt_event.h.
  void PromptRequested(domicile::mojom::blink::WebViewPromptPtr prompt,
                       PromptRequestedCallback callback) override;

  // Dismisses the held prompt and dispatches `domicile-prompt-withdrawn`, so
  // the shell stops showing it.
  void PromptWithdrawn() override;
  // Dispatches `domicile-identity`. If no listener calls `preventDefault()`,
  // it is answered as unanswered after dispatch. See
  // domicile_identity_event.h.
  void IdentityRequested(
      domicile::mojom::blink::WebViewIdentityRequestPtr request,
      IdentityRequestedCallback callback) override;

  // Answers the held sign-in step as unanswered and dispatches
  // `domicile-identity-withdrawn`, so the shell stops showing it.
  void IdentityWithdrawn() override;
  void PickerRequested(domicile::mojom::blink::WebViewPickerPtr picker,
                       PickerRequestedCallback callback) override;
  void PickerWithdrawn() override;

  // Dispatches `domicile-will-navigate`; `preventDefault()` cancels. See
  // domicile_will_navigate_event.h.
  void WillNavigate(const KURL& url, WillNavigateCallback callback) override;

  // Dispatches `domicile-context-menu`. See domicile_context_menu_event.h.
  void ContextMenuRequested(
      domicile::mojom::blink::WebViewContextMenuPtr menu) override;

  // Dispatches `domicile-close` when the page called window.close(); the shell
  // removes the element. Only for elements without `window`, since the browser
  // closes browser windows itself.
  void CloseRequested() override;

  // Dispatches `domicile-focus-request` when an extension asks to raise this
  // window. The shell decides window order.
  void FocusRequested() override;

  // The `window` attribute for CreateGuest, or a null String if absent.
  String BrowserWindow() const;

  // The `profile` and `partition` attributes for CreateGuest, or empty if
  // absent.
  String Profile() const;
  String Partition() const;

  // Kept open while the element is in the document: the browser may hold the
  // request on this pipe until the placeholder frame arrives. Reset on
  // removal, with the placeholder; see RemovedFrom. See WebViewGuestHost in
  // components/domicile/browser/web_view_guest.cc.
  HeapMojoRemote<domicile::mojom::blink::WebViewGuestHost> host_;

  // Bound once while in the document. A later `src` reuses it, since the
  // attach destroys the placeholder frame a second request would need. Reset
  // on removal; see RemovedFrom.
  HeapMojoRemote<domicile::mojom::blink::WebViewGuest> guest_;

  // Passed in CreateGuest, so the browser always has somewhere to report.
  HeapMojoReceiver<domicile::mojom::blink::WebViewGuestClient,
                   HTMLWebViewElement>
      client_receiver_;

  // Whether the window's page was unloaded while this was not rendered.
  // Showing a page loads it, so this has no frame until it is rendered.
  bool shows_when_rendered_ = false;

  bool frozen_ = false;

  // The browser's last reports. Defaults match a fresh guest, for which the
  // browser sends nothing. `security_` is empty, not "neutral", until the
  // browser reports one.
  bool can_go_back_ = false;
  bool can_go_forward_ = false;
  bool loading_ = false;
  double load_progress_ = 0.0;
  String url_;
  String security_;
  double zoom_ = 1.0;
  String favicon_;
  String description_;
  String target_url_;
  String tooltip_;
  int32_t tooltip_x_ = 0;
  int32_t tooltip_y_ = 0;
  // On the document's `mousemove` while `target_url_` or `tooltip_` is set.
  // See
  // PointerMoved.
  Member<NativeEventListener> pointer_listener_;
  // What the shell asked for, which a page that replaces this one is asked for
  // too.
  bool picking_ = false;
  String outlined_selector_;
  // From PickHoverChanged, null for none, and OutlinesChanged.
  domicile::mojom::blink::PointedElementPtr pick_hover_;
  domicile::mojom::blink::PageOutlinesPtr outlines_ =
      domicile::mojom::blink::PageOutlines::New();
  int32_t find_matches_ = 0;
  int32_t find_active_match_ = 0;
  int32_t content_width_ = 0;
  int32_t content_height_ = 0;
  bool page_fullscreen_ = false;
  bool wake_lock_ = false;
  String render_process_gone_;
  int32_t render_process_exit_code_ = 0;
  String page_failure_;
  String page_failure_url_;
  String page_failure_error_;
  int32_t page_failure_http_status_ = 0;
  bool page_failure_can_proceed_ = false;

  // The newest context menu the current page dispatched; the browser acts only
  // on it. The event rather than its id, as each guest counts ids from 1.
  Member<DomicileContextMenuEvent> context_menu_;

  // File chooser events the shell has not answered yet.
  //
  // Held so garbage collection cannot destroy the browser's reply callback
  // unrun, which would leave the page waiting forever.
  HeapHashSet<Member<DomicileFileChooserEvent>> waiting_choosers_;

  // The permission request the shell has not answered, if any. The browser
  // sends one at a time. Held for `waiting_choosers_`' reason.
  Member<DomicilePermissionRequestEvent> permission_request_;

  // The device request the shell has not answered, if any. The browser sends
  // one at a time. Held for `waiting_choosers_`' reason, and so DevicesOffered
  // reaches it.
  Member<DomicileDeviceRequestEvent> device_request_;

  // The dialog the shell has not answered, if any. The browser sends one at a
  // time. Held for `waiting_choosers_`' reason.
  Member<DomicileDialogEvent> dialog_;

  // The external app request the shell has not answered, if any. A newer one
  // replaces it. Held for `waiting_choosers_`' reason.
  Member<DomicileExternalAppEvent> external_app_;

  // The sign-in request the shell has not answered, if any. A newer one
  // replaces it. Held for `waiting_choosers_`' reason.
  Member<DomicileSignInEvent> sign_in_;

  // The prompt the shell has not answered, if any. A newer one replaces it.
  // Held for `waiting_choosers_`' reason.
  Member<DomicilePromptEvent> prompt_;
  // The open picker, held as `prompt_` is.
  Member<DomicilePickerEvent> picker_;
  // The sign-in step the shell shows, held as `prompt_` is.
  Member<DomicileIdentityEvent> identity_;

  // See sitePermissions().
  Vector<std::pair<String, String>> site_permissions_;

  // See privacySite().
  String privacy_site_ = g_empty_string;
  String block_ads_and_trackers_ = g_empty_string;
  String block_ads_and_trackers_set_for_ = g_empty_string;
  int32_t blocked_count_ = 0;
  // See privacyProtections().
  Vector<std::pair<String, String>> privacy_protections_;
  Vector<std::pair<String, String>> privacy_protections_set_for_;
  // See hiddenElements().
  Vector<std::pair<String, String>> hidden_elements_;
  // See blockedPopups().
  struct BlockedPopup {
    int32_t id;
    String url;
    String reason;
  };
  Vector<BlockedPopup> blocked_popups_;
};

}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_CORE_HTML_DOMICILE_HTML_WEB_VIEW_ELEMENT_H_
