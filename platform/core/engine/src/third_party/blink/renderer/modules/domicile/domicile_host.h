// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef THIRD_PARTY_BLINK_RENDERER_MODULES_DOMICILE_DOMICILE_HOST_H_
#define THIRD_PARTY_BLINK_RENDERER_MODULES_DOMICILE_DOMICILE_HOST_H_

#include <optional>

#include "base/time/time.h"
#include "components/domicile/common/focus_asks.h"
#include "components/domicile/common/forwarded_keys.h"
#include "components/domicile/common/held_chords.h"
#include "components/domicile/common/warp_landing.h"
#include "components/domicile/mojom/browser_windows.mojom-blink.h"
#include "components/domicile/mojom/cast_sinks.mojom-blink.h"
#include "components/domicile/mojom/control_channel.mojom-blink.h"
#include "components/domicile/mojom/downloads.mojom-blink.h"
#include "components/domicile/mojom/extension_tray.mojom-blink.h"
#include "components/domicile/mojom/picture_in_picture.mojom-blink.h"
#include "components/domicile/mojom/shader_effects.mojom-blink.h"
#include "components/domicile/mojom/shell_fetch.mojom-blink.h"
#include "third_party/blink/renderer/bindings/core/v8/idl_types.h"
#include "third_party/blink/renderer/bindings/core/v8/script_promise.h"
#include "third_party/blink/renderer/bindings/core/v8/script_promise_resolver.h"
#include "third_party/blink/renderer/bindings/modules/v8/v8_domicile_picture_in_picture_action.h"
#include "third_party/blink/renderer/bindings/modules/v8/v8_domicile_shader_effect_init.h"
#include "third_party/blink/renderer/bindings/modules/v8/v8_domicile_theme.h"
#include "third_party/blink/renderer/bindings/modules/v8/v8_domicile_tray_action.h"
#include "third_party/blink/renderer/core/dom/events/event_target.h"
#include "third_party/blink/renderer/core/html/domicile/html_app_element.h"
#include "third_party/blink/renderer/core/typed_arrays/array_buffer_view_helpers.h"
#include "third_party/blink/renderer/core/typed_arrays/dom_typed_array.h"
#include "third_party/blink/renderer/modules/domicile/domicile_chord.h"
#include "third_party/blink/renderer/modules/domicile/domicile_event_names.h"
#include "third_party/blink/renderer/modules/modules_export.h"
#include "third_party/blink/renderer/platform/bindings/exception_state.h"
#include "third_party/blink/renderer/platform/bindings/script_state.h"
#include "third_party/blink/renderer/platform/heap/garbage_collected.h"
#include "third_party/blink/renderer/platform/mojo/heap_mojo_receiver.h"
#include "third_party/blink/renderer/platform/mojo/heap_mojo_remote.h"
#include "third_party/blink/renderer/platform/wtf/hash_map.h"
#include "third_party/blink/renderer/platform/wtf/text/wtf_string.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/size_f.h"

namespace blink {

// Forward-declared rather than included, which is how every other Blink header
// carrying one does it -- see xr_input_sources_change_event.h. `frozen_array.h`
// is included by the .cc.
template <typename IDLType>
class FrozenArray;

class DOMPointReadOnly;
class DOMRectReadOnly;
class DomicileBrowserProfile;
class DomicileBrowserWindow;
class DomicileCastSink;
class DomicileDisplay;
class DomicileDownload;
class DomicilePictureInPictureVideo;
class DomicilePointedElement;
class DomicileClipboardEntry;
class DomicileSeat;
class DomicileTrayItem;
class DomicileNotification;
class DomicileExtension;
class DomicileExtensionSettings;
class DomicileInstalledExtension;
class DomicileWindow;
class DomicileFileSearch;
class DomicileHintTarget;
class DomicileFetchHeader;
class DomicileFetchResponse;
struct DomicileWindowState;
class LocalDOMWindow;
class MediaQueryList;
class MediaQueryListListener;
class NativeEventListener;

// The desktop a shell is handed — the shell's control channel to the compositor.
//
// The page calls methods and listens for events; the wire protocol lives in the
// browser process. That is the whole design decision, and its cost is that
// adding a message is an engine release rather than a TypeScript edit. What it
// buys is that a page cannot construct a malformed message, and -- much more
// importantly -- that the channel is reachable by origin rather than by
// whoever can open a TCP connection to a loopback port.
//
// See docs/architecture/ENGINE-FORK.md, "The page is served over a TCP port,
// and it should not be".
//
// IT ROUTES THE PAGE'S INPUT TOO. An <app> maps a pointer over it into its own
// box and hands it here (AppInputClient), which scales it to what the client
// drew; the keys the page hears go to whichever window has the keyboard. See
// RouteInput().
class MODULES_EXPORT DomicileHost final
    : public EventTarget,
      public domicile::mojom::blink::ControlChannelClient,
      public domicile::mojom::blink::ExtensionTrayClient,
      public domicile::mojom::blink::BrowserWindowsClient,
      public domicile::mojom::blink::CastSinksClient,
      public domicile::mojom::blink::DownloadsClient,
      public domicile::mojom::blink::PictureInPictureVideosClient,
      public domicile::mojom::blink::ShaderEffectsClient,
      public AppInputClient {
  DEFINE_WRAPPERTYPEINFO();

 public:
  explicit DomicileHost(LocalDOMWindow&);
  ~DomicileHost() override;

  // Become the desktop the window's <app>s send to, and route the keys its
  // document hears. Called once, by DomicileShell, before the shell runs: the
  // listeners go on the document first, so a shell's own come after them, the
  // order `registerElements` used to be called in.
  void RouteInput();

  // Tells the browser the shell's module ran, or why it did not. Called once,
  // by DomicileShell, so a `domicile load-shell` hears it. Not the shell's to
  // call, so not in the IDL.
  // `serial` is the one the shell document names; see ShellSource::Serial.
  void ReportShellRan(const String& serial);
  void ReportShellFailed(const String& serial, const String& why);

  // AppInputClient:
  void AppPressed(HTMLAppElement& app, const String& app_id) override;
  String KeyboardWindowOf(const String& app_id) const override;
  void AppPointerMotion(const String& app_id,
                        const gfx::PointF& point,
                        const gfx::SizeF& size,
                        bool moved) override;
  void AppPointerRelative(const String& app_id,
                          const gfx::Vector2dF& movement,
                          const std::optional<gfx::Vector2dF>& unaccelerated,
                          const gfx::PointF& on_page,
                          const gfx::SizeF& size) override;
  void AppPointerButton(const String& app_id,
                        uint32_t button,
                        bool pressed) override;
  void AppPointerLeave(const String& app_id) override;
  void AppPointerPinch(const String& app_id, const ui::NativePinch&) override;
  void AppTouch(const String& app_id,
                AppTouchPhase phase,
                int32_t id,
                uint32_t time,
                const gfx::PointF& point,
                const gfx::SizeF& size) override;
  void AppDrag(const String& app_id,
               AppDragPhase phase,
               const gfx::PointF& point,
               const gfx::SizeF& size) override;
  void AppPointerAxis(const String& app_id,
                      double dx,
                      double dy,
                      int32_t v120_x,
                      int32_t v120_y,
                      ui::NativeScrollSource source,
                      bool stop_x,
                      bool stop_y) override;

  // Run a command on the machine running the desktop.
  //
  // Throws on an empty argv. The browser refuses it too -- this check is a
  // better error message, not the enforcement.
  void spawn(ScriptState*,
             const Vector<String>& command,
             const String& from,
             ExceptionState&);
  // Ask what in the home matches `query`; the promise settles with the answer.
  // Names no path -- see the IDL, where that is written down as a property
  // rather than a convenience.
  ScriptPromise<DomicileFileSearch> searchFiles(ScriptState*,
                                                const String& query,
                                                ExceptionState&);
  void callSystem(ScriptState*,
                  uint32_t id,
                  const String& request,
                  ExceptionState&);
  void answerPortalRequest(ScriptState*,
                           uint32_t id,
                           const String& answer,
                           ExceptionState&);
  void changeConfig(ScriptState*, const String& request, ExceptionState&);
  void copyClipboardEntry(ScriptState*, uint32_t entry, ExceptionState&);
  void removeClipboardEntry(ScriptState*, uint32_t entry, ExceptionState&);
  void activateTrayItem(ScriptState*,
                        const String& id,
                        V8DomicileTrayAction action,
                        ExceptionState&);
  void dismissNotifications(ScriptState*,
                            const Vector<uint32_t>& ids,
                            ExceptionState&);
  void invokeNotificationAction(ScriptState*,
                                uint32_t id,
                                const String& action,
                                ExceptionState&);
  void replyToNotification(ScriptState*,
                           uint32_t id,
                           const String& text,
                           ExceptionState&);
  void focusApp(ScriptState*, const String& app_id, ExceptionState&);
  void focusChrome(ScriptState*, ExceptionState&);
  void syncFrames(ScriptState*, ExceptionState&);
  void warpPointer(ScriptState*,
                   double x,
                   double y,
                   const HeapVector<Member<DOMRectReadOnly>>& only_over,
                   DOMRectReadOnly* unless_over,
                   ExceptionState&);
  void closeApp(ScriptState*, const String& app_id, ExceptionState&);
  void takeOver(ScriptState*, const String& app_id, ExceptionState&);
  void giveBack(ScriptState*, const String& app_id, ExceptionState&);
  void answerAgent(ScriptState*,
                   const String& seat_id,
                   const String& app_id,
                   bool hand_over,
                   ExceptionState&);
  void pointerConstrained(ScriptState*,
                          const String& app_id,
                          bool active,
                          ExceptionState&);
  ScriptPromise<IDLBoolean> confinePointer(
      ScriptState*,
      const HeapVector<Member<DOMRectReadOnly>>& boxes,
      ExceptionState&);
  ScriptPromise<IDLNullable<DOMPointReadOnly>> pointerPosition(
      ScriptState*,
      ExceptionState&);
  void watchPointer(bool watching, ExceptionState&);
  void setAppBounds(ScriptState*,
                    const String& app_id,
                    double x,
                    double y,
                    double width,
                    double height,
                    ExceptionState&);
  // Draw the desktop the other way round. Answered with `themechanged` to
  // every chrome on the desk, this one included.
  //
  // BY VALUE, which is what the bindings hand an enumeration: `blink_v8_bridge`
  // gives an IDL enum `ref_fmt` and `const_ref_fmt` of `{}` alike, and
  // `V8DomicileTheme` is a trivially copyable wrapper over an `enum class`. A
  // `const&` compiles -- the generated call site passes an lvalue -- and is a
  // pointer where the value is smaller. `DomicileWindowState` holds its
  // `V8DomicileCursorShape` the same way.
  void setTheme(ScriptState*, V8DomicileTheme theme, ExceptionState&);
  // Offer a passphrase at a locked desk. Answered with `lockedchanged` to
  // every chrome, and only when the desk actually opened -- see the IDL,
  // where that is written down as the property it is rather than as a
  // convenience.
  void unlock(ScriptState*, const String& passphrase, ExceptionState&);
  // Lock the desk now. Answered with `lockedchanged` to every chrome.
  void lock(ScriptState*, ExceptionState&);
  // This page's old frame is held for `theme`: the desk's windows may turn.
  // Answered with `windowsthemechanged` once they have.
  void themeCaptured(ScriptState*, V8DomicileTheme theme, ExceptionState&);
  // The chord, `Meta+Shift+l`, resolved here against the keys the compositor
  // says the keyboard has, and again whenever it says so anew. A modifier
  // alone, `Meta`, is a tap of it, matched in the browser process: see
  // DeskModifierTaps.
  void grabShortcut(ScriptState*,
                    const String& chord,
                    bool while_inhibited,
                    uint32_t longest_tap,
                    ExceptionState&);
  // Answers one grabShortcut of that name. The last one gives the chord back,
  // and its key too unless another name grabbed is on it.
  void ungrabShortcut(ScriptState*, const String& chord, ExceptionState&);
  // The gesture, `swipe:3`, grabbed in the browser process, which hears the
  // touchpad. Counted by name, like grabShortcut.
  void grabGesture(ScriptState*, const String& gesture, ExceptionState&);
  void ungrabGesture(ScriptState*, const String& gesture, ExceptionState&);
  void activateExtension(ScriptState*, const String& id, ExceptionState&);
  void setExtensionsProfile(ScriptState*,
                            const String& profile,
                            ExceptionState&);
  void reserveExtensionKeys(ScriptState*,
                            const Vector<String>& keys,
                            ExceptionState&);
  void runExtensionCommand(ScriptState*,
                           const String& id,
                           const String& name,
                           ExceptionState&);
  ScriptPromise<IDLString> extensionMenu(ScriptState*,
                                         const String& id,
                                         ExceptionState&);
  void runExtensionMenuItem(ScriptState*, int32_t item, ExceptionState&);
  ScriptPromise<IDLUndefined> setExtensionEnabled(ScriptState*,
                                                  const String& id,
                                                  bool enabled,
                                                  ExceptionState&);
  ScriptPromise<IDLUndefined> configureExtension(
      ScriptState*,
      const String& id,
      const DomicileExtensionSettings* settings,
      ExceptionState&);
  ScriptPromise<IDLUndefined> uninstallExtension(ScriptState*,
                                                 const String& id,
                                                 ExceptionState&);

  // Each on<name> handler as Blink's DEFINE_ATTRIBUTE_EVENT_LISTENER makes
  // it, keyed on the fork's own names rather than event_type_names, and
  // written out: see domicile_event_names.h for why.
  EventListener* onshortcut() {
    return GetAttributeEventListener(domicile_event_names::Shortcut());
  }
  void setOnshortcut(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Shortcut(), listener);
  }
  EventListener* onshortcutrelease() {
    return GetAttributeEventListener(domicile_event_names::Shortcutrelease());
  }
  void setOnshortcutrelease(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Shortcutrelease(),
                              listener);
  }
  EventListener* ongesture() {
    return GetAttributeEventListener(domicile_event_names::Gesture());
  }
  void setOngesture(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Gesture(), listener);
  }
  EventListener* onfocusrequested() {
    return GetAttributeEventListener(domicile_event_names::Focusrequested());
  }
  void setOnfocusrequested(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Focusrequested(), listener);
  }
  EventListener* ondisplayschanged() {
    return GetAttributeEventListener(domicile_event_names::Displayschanged());
  }
  void setOndisplayschanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Displayschanged(),
                              listener);
  }
  EventListener* onbrowsermemoryshort() {
    return GetAttributeEventListener(
        domicile_event_names::Browsermemoryshort());
  }
  void setOnbrowsermemoryshort(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Browsermemoryshort(),
                              listener);
  }
  EventListener* onbrowserprofileschanged() {
    return GetAttributeEventListener(
        domicile_event_names::Browserprofileschanged());
  }
  void setOnbrowserprofileschanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Browserprofileschanged(),
                              listener);
  }
  EventListener* onbrowserwindowschanged() {
    return GetAttributeEventListener(
        domicile_event_names::Browserwindowschanged());
  }
  void setOnbrowserwindowschanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Browserwindowschanged(),
                              listener);
  }
  EventListener* oncastsinkschanged() {
    return GetAttributeEventListener(domicile_event_names::Castsinkschanged());
  }
  void setOncastsinkschanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Castsinkschanged(),
                              listener);
  }
  EventListener* ondownloadschanged() {
    return GetAttributeEventListener(domicile_event_names::Downloadschanged());
  }
  void setOndownloadschanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Downloadschanged(),
                              listener);
  }
  EventListener* onpictureinpicturevideoschanged() {
    return GetAttributeEventListener(
        domicile_event_names::Pictureinpicturevideoschanged());
  }
  void setOnpictureinpicturevideoschanged(EventListener* listener) {
    SetAttributeEventListener(
        domicile_event_names::Pictureinpicturevideoschanged(), listener);
  }
  EventListener* onwindowschanged() {
    return GetAttributeEventListener(domicile_event_names::Windowschanged());
  }
  void setOnwindowschanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Windowschanged(), listener);
  }
  EventListener* onfocusedwindowchanged() {
    return GetAttributeEventListener(
        domicile_event_names::Focusedwindowchanged());
  }
  void setOnfocusedwindowchanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Focusedwindowchanged(),
                              listener);
  }
  EventListener* onclipboardchanged() {
    return GetAttributeEventListener(domicile_event_names::Clipboardchanged());
  }
  void setOnclipboardchanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Clipboardchanged(),
                              listener);
  }
  EventListener* onseatschanged() {
    return GetAttributeEventListener(domicile_event_names::Seatschanged());
  }
  void setOnseatschanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Seatschanged(), listener);
  }
  EventListener* ontraychanged() {
    return GetAttributeEventListener(domicile_event_names::Traychanged());
  }
  void setOntraychanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Traychanged(), listener);
  }
  EventListener* onnotificationschanged() {
    return GetAttributeEventListener(
        domicile_event_names::Notificationschanged());
  }
  void setOnnotificationschanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Notificationschanged(),
                              listener);
  }
  EventListener* onextensionschanged() {
    return GetAttributeEventListener(domicile_event_names::Extensionschanged());
  }
  void setOnextensionschanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Extensionschanged(),
                              listener);
  }
  EventListener* onextensionpopuprequested() {
    return GetAttributeEventListener(
        domicile_event_names::Extensionpopuprequested());
  }
  void setOnextensionpopuprequested(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Extensionpopuprequested(),
                              listener);
  }
  EventListener* onextensioncommandschanged() {
    return GetAttributeEventListener(
        domicile_event_names::Extensioncommandschanged());
  }
  void setOnextensioncommandschanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Extensioncommandschanged(),
                              listener);
  }
  EventListener* onextensioncommandpressed() {
    return GetAttributeEventListener(
        domicile_event_names::Extensioncommandpressed());
  }
  void setOnextensioncommandpressed(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Extensioncommandpressed(),
                              listener);
  }
  EventListener* oninstalledextensionschanged() {
    return GetAttributeEventListener(
        domicile_event_names::Installedextensionschanged());
  }
  void setOninstalledextensionschanged(EventListener* listener) {
    SetAttributeEventListener(
        domicile_event_names::Installedextensionschanged(), listener);
  }
  EventListener* onidlechanged() {
    return GetAttributeEventListener(domicile_event_names::Idlechanged());
  }
  void setOnidlechanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Idlechanged(), listener);
  }
  EventListener* onlockedchanged() {
    return GetAttributeEventListener(domicile_event_names::Lockedchanged());
  }
  void setOnlockedchanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Lockedchanged(), listener);
  }
  EventListener* onwatchedpointerchanged() {
    return GetAttributeEventListener(
        domicile_event_names::Watchedpointerchanged());
  }
  void setOnwatchedpointerchanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Watchedpointerchanged(),
                              listener);
  }
  EventListener* onthemechanged() {
    return GetAttributeEventListener(domicile_event_names::Themechanged());
  }
  void setOnthemechanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Themechanged(), listener);
  }
  EventListener* onwindowsthemechanged() {
    return GetAttributeEventListener(
        domicile_event_names::Windowsthemechanged());
  }
  void setOnwindowsthemechanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Windowsthemechanged(),
                              listener);
  }
  EventListener* onmodifierschanged() {
    return GetAttributeEventListener(domicile_event_names::Modifierschanged());
  }
  void setOnmodifierschanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Modifierschanged(),
                              listener);
  }
  EventListener* onappearancechanged() {
    return GetAttributeEventListener(domicile_event_names::Appearancechanged());
  }
  void setOnappearancechanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Appearancechanged(),
                              listener);
  }
  EventListener* onshelloptionschanged() {
    return GetAttributeEventListener(
        domicile_event_names::Shelloptionschanged());
  }
  void setOnshelloptionschanged(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Shelloptionschanged(),
                              listener);
  }
  EventListener* onsystem() {
    return GetAttributeEventListener(domicile_event_names::System());
  }
  void setOnsystem(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::System(), listener);
  }
  EventListener* onportalrequests() {
    return GetAttributeEventListener(domicile_event_names::Portalrequests());
  }
  void setOnportalrequests(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Portalrequests(), listener);
  }
  EventListener* onconfigoverrides() {
    return GetAttributeEventListener(domicile_event_names::Configoverrides());
  }
  void setOnconfigoverrides(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Configoverrides(),
                              listener);
  }
  EventListener* oncompositorreplaced() {
    return GetAttributeEventListener(
        domicile_event_names::Compositorreplaced());
  }
  void setOncompositorreplaced(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Compositorreplaced(),
                              listener);
  }
  EventListener* onshadereffectlost() {
    return GetAttributeEventListener(domicile_event_names::Shadereffectlost());
  }
  void setOnshadereffectlost(EventListener* listener) {
    SetAttributeEventListener(domicile_event_names::Shadereffectlost(),
                              listener);
  }

  // The desktop's screens, or null until the compositor has described them.
  // An empty array is a desktop with no screens, which is a different answer.
  const FrozenArray<DomicileDisplay>* displays() const {
    return displays_.Get();
  }

  // The desk's browser windows, or null until the browser has listed them.
  const FrozenArray<DomicileBrowserWindow>* browserWindows() const {
    return browser_windows_.Get();
  }

  // The desk's browser profiles, or null until the browser has listed them.
  const FrozenArray<DomicileBrowserProfile>* browserProfiles() const {
    return browser_profiles_.Get();
  }

  // Opens or closes a browser window. The next `browserwindowschanged`
  // reflects it.
  void openBrowserWindow(ScriptState*,
                         const String& url,
                         const String& partition,
                         const String& profile,
                         ExceptionState&);
  void openPrivateBrowserWindow(ScriptState*,
                                const String& url,
                                ExceptionState&);
  void openAppWindow(ScriptState*,
                     const String& url,
                     const String& app_id,
                     const String& reuse,
                     const String& profile,
                     ExceptionState&);
  ScriptPromise<IDLLong> countBrowserWindowMatches(ScriptState*,
                                                   const String& id,
                                                   const String& selector,
                                                   ExceptionState&);
  ScriptPromise<IDLLong> nextBrowserWindowMatchCount(ScriptState*,
                                                     const String& id,
                                                     const String& selector,
                                                     int32_t count,
                                                     ExceptionState&);
  ScriptPromise<IDLBoolean> clickBrowserWindowMatch(ScriptState*,
                                                    const String& id,
                                                    const String& selector,
                                                    ExceptionState&);
  ScriptPromise<IDLNullable<DomicilePointedElement>> browserWindowElementAt(
      ScriptState*,
      const String& id,
      double x,
      double y,
      ExceptionState&);
  ScriptPromise<IDLSequence<DomicileHintTarget>> browserWindowHintTargets(
      ScriptState*,
      const String& id,
      ExceptionState&);
  ScriptPromise<IDLBoolean> pressBrowserWindowTarget(ScriptState*,
                                                     const String& id,
                                                     const String& ref,
                                                     bool new_window,
                                                     ExceptionState&);
  void closeBrowserWindow(ScriptState*, const String& id, ExceptionState&);
  void discardBrowserWindow(ScriptState*, const String& id, ExceptionState&);
  void stopSharingBrowserWindow(ScriptState*,
                                const String& id,
                                ExceptionState&);
  void reopenBrowserWindow(ScriptState*,
                           const String& id,
                           const String& profile,
                           ExceptionState&);
  ScriptPromise<IDLString> restoreClosedBrowserWindow(ScriptState*,
                                                      const String& id,
                                                      ExceptionState&);
  ScriptPromise<IDLString> browserProfileFor(ScriptState*,
                                             const String& url,
                                             ExceptionState&);
  ScriptPromise<IDLString> browserSiteFor(ScriptState*,
                                          const String& url,
                                          ExceptionState&);
  ScriptPromise<IDLUndefined> pinBrowserSite(ScriptState*,
                                             const String& site,
                                             const String& profile,
                                             ExceptionState&);
  ScriptPromise<IDLUndefined> setBrowserProfileExtensionEnabled(
      ScriptState*,
      const String& profile,
      const String& id,
      bool enabled,
      ExceptionState&);
  void clickBrowserWindowMenu(ScriptState*,
                              const String& id,
                              int32_t command,
                              ExceptionState&);
  void answerBrowserWindowPopupMenu(ScriptState*,
                                    const String& id,
                                    int32_t command,
                                    ExceptionState&);
  void setBrowserWindowState(ScriptState*,
                             const String& id,
                             bool maximized,
                             bool minimized,
                             bool fullscreen,
                             ExceptionState&);
  void answerBrowserWindowMessageBox(ScriptState*,
                                     const String& id,
                                     int32_t response,
                                     bool checkbox_checked,
                                     int32_t box,
                                     ExceptionState&);

  // The TVs, or null until the browser has listed them.
  const FrozenArray<DomicileCastSink>* castSinks() const {
    return cast_sinks_.Get();
  }

  // Starts or stops a cast of the desktop. The next `castsinkschanged`
  // reflects it.
  ScriptPromise<IDLString> startCasting(ScriptState*,
                                        const String& id,
                                        bool silent,
                                        const String& output,
                                        ExceptionState&);
  void stopCasting(ScriptState*, const String& route, ExceptionState&);

  // The desk's downloads, or null until the browser has listed them.
  const FrozenArray<DomicileDownload>* downloads() const {
    return downloads_.Get();
  }

  // Cancel or remove downloads. The next `downloadschanged` reflects it.
  void cancelDownload(ScriptState*, const String& id, ExceptionState&);
  void removeDownload(ScriptState*, const String& id, ExceptionState&);
  void clearDownloads(ScriptState*, ExceptionState&);

  // The videos in picture-in-picture, or null until the browser has listed
  // them.
  const FrozenArray<DomicilePictureInPictureVideo>* pictureInPictureVideos()
      const {
    return picture_in_picture_videos_.Get();
  }

  // Act on, seek or resize a video in picture-in-picture. The next
  // `pictureinpicturevideoschanged` reflects what changed.
  void actOnPictureInPictureVideo(ScriptState*,
                                  const String& id,
                                  V8DomicilePictureInPictureAction action,
                                  ExceptionState&);
  void seekPictureInPictureVideo(ScriptState*,
                                 const String& id,
                                 double seconds,
                                 ExceptionState&);
  void resizePictureInPictureVideo(ScriptState*,
                                   const String& id,
                                   uint32_t width,
                                   uint32_t height,
                                   ExceptionState&);
  // Compiles `init` in the GPU process as shader effect `name`, which
  // `domicile-shader(name, …)` then draws. Resolves with how many numbers it
  // takes; rejects with the compiler's error. See the IDL.
  ScriptPromise<IDLUnsignedLong> registerShaderEffect(
      ScriptState*,
      const String& name,
      const DomicileShaderEffectInit* init,
      ExceptionState&);
  // Sets an array of effect `name` for `element`. See the IDL.
  void updateShaderEffect(Element* element,
                          const String& name,
                          const String& uniform,
                          NotShared<DOMFloat32Array> values,
                          ExceptionState&);
  // Sends `method` to `url` with the profile's cookies, through the browser's
  // own pipe.
  // The browser refuses what the page may not send; see the IDL.
  ScriptPromise<DomicileFetchResponse> fetchWithCookies(
      ScriptState*,
      const String& url,
      const String& method,
      const HeapVector<Member<DomicileFetchHeader>>& headers,
      const String& body,
      const String& sapisid_hash_origin,
      const String& profile,
      ExceptionState&);
  // Every client window, in the order they appeared. Not const: reading it
  // binds the channel, which is what has the compositor announce them.
  const FrozenArray<DomicileWindow>& windows();

  // The window holding the keyboard, or a null String when the page holds it.
  const String& focusedWindow() const { return focused_window_; }

  // The desk's state: what the compositor last said, null until it has said
  // anything. See the IDL.
  const FrozenArray<DomicileClipboardEntry>* clipboard() const;
  const FrozenArray<DomicileSeat>* seats() const;
  const FrozenArray<DomicileTrayItem>* tray() const;
  const FrozenArray<DomicileNotification>* notifications() const;
  const FrozenArray<DomicileExtension>* extensions() const;
  // Null until the browser says.
  const String& extensionCommands() const { return extension_commands_; }
  const FrozenArray<DomicileInstalledExtension>* installedExtensions() const;
  std::optional<bool> idle() const;
  std::optional<bool> locked() const;
  // The place outlives the watch: a page that stops and watches again within a
  // frame may have an event queued, which must not read "off the desk".
  DOMPointReadOnly* watchedPointer() const {
    return pointer_watched_ ? watched_pointer_.Get() : nullptr;
  }
  std::optional<V8DomicileTheme> theme() const;
  std::optional<V8DomicileTheme> windowsTheme() const;
  std::optional<bool> altKey() const;
  std::optional<bool> ctrlKey() const;
  std::optional<bool> shiftKey() const;
  std::optional<bool> metaKey() const;
  const String& accentColor() const { return accent_color_; }
  const String& shellOptions() const { return shell_options_; }
  std::optional<bool> highContrast() const;
  std::optional<bool> reducedMotion() const;

  // EventTarget:
  const AtomicString& InterfaceName() const override;
  ExecutionContext* GetExecutionContext() const override;

  // domicile::mojom::blink::ControlChannelClient:
  void AppTitled(const String& app_id, const String& title) override;
  void AppDesktopId(const String& app_id, const String& desktop_id) override;
  void AppInhibitsShortcuts(const String& app_id, bool inhibits) override;
  void BrowserToplevelIds(
      const HashMap<String, String>& toplevel_ids) override;
  void AppAppeared(const String& app_id,
                   const String& title,
                   const String& desktop_id,
                   double width,
                   double height,
                   bool dialog,
                   bool client_frame,
                   domicile::mojom::blink::WindowOwnerPtr owner,
                   const String& toplevel_id,
                   uint32_t frame) override;
  void AppResized(const String& app_id, double width, double height) override;
  void AppMinSize(const String& app_id, double width, double height) override;
  void AppMaxSize(const String& app_id, double width, double height) override;
  void PopupPlaced(const String& app_id,
                   const String& parent_app_id,
                   double x,
                   double y,
                   double width,
                   double height,
                   bool grab,
                   Vector<domicile::mojom::blink::AppFramePtr> frames) override;
  void AppClosed(const String& app_id) override;
  void AppCursor(const String& app_id,
                 domicile::mojom::blink::CursorShape cursor,
                 domicile::mojom::blink::AppCursorImagePtr image) override;
  void AppPresented(const String& app_id) override;
  void AppPointerConstraint(
      const String& app_id,
      std::optional<domicile::mojom::blink::PointerConstraint> constraint,
      const std::optional<Vector<gfx::RectF>>& region) override;
  void AppSuspended(const String& app_id, bool suspended) override;
  void AppTransientFor(const String& app_id,
                       const String& transient_for) override;
  void AppAnchored(const String& app_id, const String& anchor) override;
  void AppLaunchedFrom(const String& app_id, const String& from) override;
  void AppUrgent(const String& app_id, bool urgent) override;
  void ShortcutPressed(domicile::mojom::blink::ShortcutPtr shortcut) override;
  void ShortcutReleased(domicile::mojom::blink::ShortcutPtr shortcut) override;
  void GesturePerformed(domicile::mojom::blink::GesturePtr gesture) override;
  void ModifierTapped(domicile::mojom::blink::TapModifier modifier,
                      base::TimeDelta held) override;
  void Modifiers(bool alt, bool ctrl, bool shift, bool meta) override;
  void Files(const String& query,
             const Vector<String>& files,
             uint32_t matched,
             bool indexing) override;
  void Clipboard(
      Vector<domicile::mojom::blink::ClipboardEntryPtr> entries) override;
  void Seats(Vector<domicile::mojom::blink::AgentSeatPtr> seats) override;
  void Tray(Vector<domicile::mojom::blink::TrayItemPtr> items) override;
  void Notifications(
      Vector<domicile::mojom::blink::NotificationPtr> items) override;
  void ThemeChanged(domicile::mojom::blink::Theme theme) override;
  void Idle(bool idle) override;
  void Locked(bool locked) override;
  void PointerMoved(const std::optional<gfx::PointF>& at) override;
  void WindowsThemeChanged(domicile::mojom::blink::Theme theme) override;
  void AppearanceChanged(const String& accent_color,
                         bool high_contrast,
                         bool reduced_motion) override;
  void ShellConfig(const String& config) override;
  void FocusChanged(const String& app_id) override;
  void WindowKeyDelivered(const String& app_id) override;
  void FocusRequested(const String& app_id) override;
  void System(const String& message) override;
  void PortalRequests(const String& message) override;
  void ConfigOverrides(const String& message) override;
  void CompositorReplaced() override;
  void Displays(
      Vector<domicile::mojom::blink::DisplayInfoPtr> displays) override;

  // domicile::mojom::blink::ExtensionTrayClient:
  void ExtensionsChanged(
      Vector<domicile::mojom::blink::TrayExtensionPtr> extensions) override;
  void CommandsChanged(const String& commands) override;
  void CommandPressed(const String& id,
                      const String& name,
                      const String& profile,
                      CommandPressedCallback handled) override;
  void InstalledChanged(
      Vector<domicile::mojom::blink::InstalledExtensionPtr> extensions)
      override;
  void PopupRequested(const String& id,
                      const String& popup,
                      const String& profile) override;

  // domicile::mojom::blink::BrowserWindowsClient:
  void WindowsChanged(
      Vector<domicile::mojom::blink::BrowserWindowPtr> windows) override;
  void ProfilesChanged(
      Vector<domicile::mojom::blink::BrowserProfilePtr> profiles,
      const String& default_profile,
      const String& default_private_profile) override;
  void MemoryShort(const Vector<String>& windows,
                   MemoryShortCallback handled) override;

  // domicile::mojom::blink::CastSinksClient:
  void SinksChanged(
      Vector<domicile::mojom::blink::CastSinkPtr> sinks) override;

  // domicile::mojom::blink::DownloadsClient:
  void DownloadsChanged(
      Vector<domicile::mojom::blink::DownloadPtr> downloads) override;

  // domicile::mojom::blink::PictureInPictureVideosClient:
  void VideosChanged(
      Vector<domicile::mojom::blink::PictureInPictureVideoPtr> videos) override;

  // domicile::mojom::blink::ShaderEffectsClient:
  void Lost(uint32_t id) override;

  void Trace(Visitor*) const override;

 protected:
  // EventTarget, and protected there. Listening is using: see `EnsureBound`.
  void AddedEventListener(const AtomicString& event_type,
                          RegisteredEventListener&) override;

 private:
  // `point` in an element `size` big, scaled into what `app_id`'s client drew.
  gfx::PointF IntoClient(const String& app_id,
                         const gfx::PointF& point,
                         const gfx::SizeF& size) const;

  // Bound lazily, on first use rather than at construction: a shell that never
  // touches the channel should not make the browser reach for the compositor's
  // socket, and the browser holds that connection open once asked.
  //
  // USE INCLUDES LISTENING, which is why `AddedEventListener` is overridden.
  // The inbound direction opens here -- `SetClient` hands the compositor its
  // way back in the same breath -- so a shell that only reacts, registering
  // `onwindowschanged` and calling nothing, would never bind and never hear a
  // word, with nothing anywhere to say why. That is most of a shell: the
  // windows a desktop shows are announced, not asked for.
  //
  // It also means nothing arrives before the page is ready for it. A socket
  // the page has not opened cannot deliver, and neither can this, so the
  // already-running clients the compositor announces on connect are announced
  // to a page that is listening by construction.
  bool EnsureBound();

  // The window `app_id` names, added at the end if the compositor has not
  // mentioned it before.
  DomicileWindowState& WindowNamed(const String& app_id);
  // Rebuild `client_windows_` from `window_states_` and say so with
  // `windowschanged`.
  void WindowsChanged();
  // Rebuild `browser_windows_` from `listed_browser_windows_` and
  // `browser_toplevel_ids_` and say so with `browserwindowschanged`.
  void ListBrowserWindows();

  // A moment rather than a state -- `focusrequested`, `shortcut` --
  // has no attribute to read late, so one that arrives before anything
  // listens for it is held, and handed to the first listener of its type.
  // Without this a chord pressed while the shell was still loading would be
  // gone. At most `kMostHeld`: a page that never listens
  // must not grow without bound.
  void DispatchOrHold(Event& event);
  void DeliverHeld(const AtomicString& event_type);

  // Dispatch `portal_requests_` as `portalrequests`. Requests are state, so
  // only the latest line is kept, and a late listener is sent it again.
  void DispatchPortalRequests();

  // The desktop's size and density, told to the compositor by the engine
  // rather than by the page: the shell's window IS the desktop, the compositor
  // never sees it, and a shell that forgot to say would leave every client laid
  // out against the compositor's startup placeholder. Sent as the channel
  // binds and again on every `resize` and every change of `devicePixelRatio`.
  // See platform/sdk/core/README.md.
  void ReportGeometry();
  void ReportDesktopSize();
  // Re-arms `density_query_` at the new ratio: a `(resolution: Ndppx)` query
  // matches one ratio, so hearing the next change means asking a new one.
  void ReportDevicePixelRatio();

  // The chords grabbed by name: resolve each against `keys_`, grab every key
  // each is newly on, and give back every key none is on any more. See
  // grabShortcut(const String&).
  void ResolveChords();
  // The chord grabbed by name that `press` is, or empty.
  String ChordFor(const DomicilePress& press) const;
  // Gives `press` back to the browser process unless a chord grabbed by name
  // is still on it.
  void UngrabUnclaimed(const DomicilePress& press);
  // Whether the window with the keyboard holds a shortcuts inhibitor, so the
  // desktop's chords are its keys.
  bool KeyboardWindowInhibitsShortcuts() const;
  // Tells the browser process when `KeyboardWindowInhibitsShortcuts` changes,
  // so the gestures it grabs go to that window. Called after each change to
  // the keyboard window or to a window's inhibitor.
  void TellWhetherTheKeyboardWindowInhibits();
  // Whether `press` is a chord a grab passed `whileInhibited` for.
  bool StaysWhileInhibited(const DomicilePress& press) const;
  // Tells the browser process whether this page takes taps of `modifier`,
  // and whether under an inhibitor, from every name grabbed on it.
  void RegrabTap(domicile::mojom::blink::TapModifier modifier);
  // A key went down on the page. One that is a chord grabbed by name is the
  // desktop's: taken from the page and dispatched as `shortcut`, the same as
  // the browser process does for one pressed in a `<webview>`.
  void PageKeyDown(Event* event);
  // Dispatches `press` as `shortcut` and holds it until its release.
  void FireShortcut(const DomicilePress& press);
  // A key came up on the page.
  void PageKeyUp(Event* event);
  // A key came up: `up.keycode` with `up`'s modifiers still held. Dispatches
  // `shortcutrelease` for each held chord it lets go.
  void ReleaseChords(const DomicilePress& up);

  // The keyboard's routing, which was `keyboard-input.ts`. A key is delivered
  // to this document and never to an element -- a client is a surface, not a
  // browsing context -- so each is sent to `keyboard_app_`.
  //
  // Give `app_id` the keyboard: here, and in the compositor's seat.
  void FocusAppKeyboard(const String& app_id);
  // And take it back to the page.
  void FocusChromeKeyboard();
  // Which window a press is for, or null for the page. A window whose <app>
  // has left the page gives the keyboard back: see the .cc.
  String KeyboardTarget();
  void ForwardKeyDown(Event* event);
  void ForwardKeyUp(Event* event);
  // A press off every <app> takes the keyboard back to the page, unless the
  // shell says the press was for the window after all.
  void ReleaseKeyboardOffApp(Event* event);
  // Every key this page forwarded and has not heard come up, released. Takes
  // the event that says the page stopped hearing them, and reads nothing of it.
  void ReleaseHeldKeys(Event*);
  void ReleaseIntoGuest(Event* event);
  // The window a popup belongs to, however many popups deep; a toplevel is
  // its own.
  String WindowOf(const String& app_id) const;
  // The <app> showing `app_id`, or null.
  HTMLAppElement* AppElement(const String& app_id) const;
  // Tell this page's <app>s that the control channel named synced frame
  // `frame` for `app_id`. See HTMLAppElement::FrameHeard.
  void FrameHeard(const String& app_id, uint32_t frame);
  // Dispatch the cancelable, bubbling `type` on `target` with `{appId}` as its
  // detail -- `{appId, pressed}` where `pressed` is given, `undefined` for a
  // null one -- and say whether nothing canceled it.
  bool Ask(Element& target,
           const char* type,
           const String& app_id,
           std::optional<Element*> pressed);
  // Dispatch the bubbling `type` on the <app> showing `app_id`, if there is
  // one, with `{appId}` as its detail.
  void Tell(const String& app_id, const char* type);

  bool Ready(ExceptionState&);

  // What openBrowserWindow and openPrivateBrowserWindow open.
  enum class WindowKind { kBrowser, kPrivate };
  // `partition` as openBrowserWindow's.
  void OpenBrowserWindow(const String& url,
                         WindowKind,
                         const String& profile,
                         const String& partition,
                         ExceptionState&);
  bool ReadyForApp(const String& app_id, ExceptionState&);

  Member<LocalDOMWindow> window_;
  // Replaced wholesale on every description rather than edited: the compositor
  // sends the whole desktop each time, and a `FrozenArray` is frozen.
  Member<FrozenArray<DomicileDisplay>> displays_;
  // What the compositor has said about each window, in the order they
  // appeared, and the frozen copy `windows` hands out.
  Vector<DomicileWindowState> window_states_;
  // Where the page last warped the pointer, until the move that lands it
  // there arrives: that move is the warp, not a hand, so it carries no
  // relative motion. See `AppPointerRelative`.
  domicile::WarpLanding warp_landing_;
  Member<FrozenArray<DomicileWindow>> client_windows_;
  String focused_window_;
  // Moments that arrived before anything listened -- see DispatchOrHold.
  HeapVector<Member<Event>> held_;
  // The latest `portal_requests` line, or null until the first.
  String portal_requests_;
  // The one outstanding search, and what it asked: an answer settles it only
  // if it answers that. A newer search rejects the older -- see searchFiles()
  // in the IDL.
  Member<ScriptPromiseResolver<DomicileFileSearch>> file_search_;
  String file_search_query_;
  // The desk's state, which its attributes read: what the compositor -- or,
  // for `extensions_`, the browser -- last said, and null or nullopt until it
  // has said anything. Each list replaced wholesale, for `displays_`'s reason.
  Member<FrozenArray<DomicileClipboardEntry>> clipboard_;
  Member<FrozenArray<DomicileSeat>> seats_;
  // The seat id holding each window an agent holds, by app id, from the last
  // `seats`: a window announced after it is held from the start.
  HashMap<String, String> held_by_;
  Member<FrozenArray<DomicileTrayItem>> tray_items_;
  Member<FrozenArray<DomicileNotification>> notifications_;
  Member<FrozenArray<DomicileExtension>> extensions_;
  String extension_commands_;
  Member<FrozenArray<DomicileInstalledExtension>> installed_extensions_;
  std::optional<bool> idle_;
  std::optional<bool> locked_;
  bool pointer_watched_ = false;
  Member<DOMPointReadOnly> watched_pointer_;
  std::optional<V8DomicileTheme> theme_;
  std::optional<V8DomicileTheme> windows_theme_;
  std::optional<bool> alt_key_;
  std::optional<bool> ctrl_key_;
  std::optional<bool> shift_key_;
  std::optional<bool> meta_key_;
  String accent_color_;
  // The config's `shell_options` as the JSON text `shell_config` carried;
  // null until the first.
  String shell_options_;
  std::optional<bool> high_contrast_;
  std::optional<bool> reduced_motion_;
  // Replaced wholesale, like `displays_`, and for its reason. Built from the
  // browser's list and the compositor's toplevel ids, which come apart.
  Member<FrozenArray<DomicileBrowserWindow>> browser_windows_;
  Vector<domicile::mojom::blink::BrowserWindowPtr> listed_browser_windows_;
  HashMap<String, String> browser_toplevel_ids_;
  // And `browser_profiles_`, for the same reason.
  Member<FrozenArray<DomicileBrowserProfile>> browser_profiles_;
  // And `cast_sinks_`, for the same reason.
  Member<FrozenArray<DomicileCastSink>> cast_sinks_;
  // And `downloads_`.
  Member<FrozenArray<DomicileDownload>> downloads_;
  // And `picture_in_picture_videos_`.
  Member<FrozenArray<DomicilePictureInPictureVideo>> picture_in_picture_videos_;
  HeapMojoRemote<domicile::mojom::blink::ControlChannel> channel_;
  HeapMojoReceiver<domicile::mojom::blink::ControlChannelClient, DomicileHost>
      client_receiver_;
  // The extensions' tray: the browser's own pipe, not the compositor's, bound
  // beside the channel -- see EnsureBound.
  HeapMojoRemote<domicile::mojom::blink::ExtensionTray> tray_;
  HeapMojoReceiver<domicile::mojom::blink::ExtensionTrayClient, DomicileHost>
      tray_receiver_;
  // What ReportGeometry listens with: `resize` on the window, and a query for
  // the ratio last reported. Null until the channel binds.
  Member<NativeEventListener> resize_listener_;
  Member<MediaQueryList> density_query_;
  Member<MediaQueryListListener> density_listener_;
  // The browser windows' pipe, also the browser's own, bound beside the tray.
  HeapMojoRemote<domicile::mojom::blink::BrowserWindows> windows_;
  HeapMojoReceiver<domicile::mojom::blink::BrowserWindowsClient, DomicileHost>
      windows_receiver_;
  // The TVs' pipe, the browser's own too, bound beside the browser windows.
  HeapMojoRemote<domicile::mojom::blink::CastSinks> cast_;
  HeapMojoReceiver<domicile::mojom::blink::CastSinksClient, DomicileHost>
      cast_receiver_;
  // The downloads' pipe, the browser's own too, bound beside the TVs.
  HeapMojoRemote<domicile::mojom::blink::Downloads> downloads_remote_;
  HeapMojoReceiver<domicile::mojom::blink::DownloadsClient, DomicileHost>
      downloads_receiver_;
  // The picture-in-picture videos' pipe, the browser's own too, bound beside
  // the downloads.
  HeapMojoRemote<domicile::mojom::blink::PictureInPictureVideos>
      picture_in_picture_;
  HeapMojoReceiver<domicile::mojom::blink::PictureInPictureVideosClient,
                   DomicileHost>
      picture_in_picture_receiver_;
  // The fetches with the profile's cookies, the browser's own pipe too. Bound
  // on the first fetch, since nothing arrives on it unasked.
  HeapMojoRemote<domicile::mojom::blink::ShellFetch> shell_fetch_;
  // The shader effects, the browser's own pipe too. Bound on the first
  // register.
  HeapMojoRemote<domicile::mojom::blink::ShaderEffects> shader_effects_;
  HeapMojoReceiver<domicile::mojom::blink::ShaderEffectsClient, DomicileHost>
      shader_effects_receiver_;

  // The browser's answer to registerShaderEffect(): `id` names effect `name`
  // in a filter, or is 0 and `error` says why.
  void ShaderEffectRegistered(
      ScriptPromiseResolver<IDLUnsignedLong>* resolver,
      const AtomicString& name,
      float outset,
      bool screen_outset,
      uint32_t id,
      uint32_t arguments,
      Vector<domicile::mojom::blink::ShaderEffectArrayPtr> arrays,
      const String& error);

  // A chord grabbed by name, a press for each key it is on on the last
  // keyboard heard, and how many grabShortcut calls no ungrabShortcut has
  // answered yet.
  struct GrabbedChord {
    String written;
    DomicileWrittenChord chord;
    Vector<DomicilePress> presses;
    uint32_t holds = 1;
    // Whether any grab of it passed `whileInhibited`, so it stays the
    // desktop's while the keyboard window holds a shortcuts inhibitor.
    bool while_inhibited = false;
  };
  Vector<GrabbedChord> chords_;
  // A modifier tap grabbed by name, `Meta` or `Super`, counted like a chord.
  struct GrabbedTap {
    String written;
    domicile::mojom::blink::TapModifier modifier;
    uint32_t holds = 1;
    bool while_inhibited = false;
    // The longest any grab of it lets the modifier be held and still tap.
    base::TimeDelta longest;
  };
  Vector<GrabbedTap> taps_;
  // A gesture grabbed by name, and how many grabGesture calls no
  // ungrabGesture has answered yet.
  struct GrabbedGesture {
    String written;
    uint32_t holds = 1;
  };
  Vector<GrabbedGesture> gestures_;
  // Every keysym the keyboard types and every evdev key it is on, from the
  // last `shell_config`; nullopt until the first.
  std::optional<HashMap<String, Vector<uint32_t>>> keys_;
  // `keydown` on the window, once a chord is grabbed by name.
  Member<NativeEventListener> key_listener_;
  // The chords fired and not yet released, wherever they were pressed.
  domicile::HeldChords<DomicilePress> held_chords_;
  // `keyup` on the window, once a chord is held.
  Member<NativeEventListener> key_up_listener_;

  // The window the page's keys go to, or null for the page itself: the last
  // one reached for -- a press, a `focusApp()` -- or the one the compositor
  // says has the keyboard, whichever said so last.
  String keyboard_app_;
  // What the page asked the compositor for since, so an older answer does not
  // move `keyboard_app_` off the window it reached for last.
  domicile::FocusAsks<String> focus_asks_;
  // What `TellWhetherTheKeyboardWindowInhibits` last told the browser.
  bool told_inhibits_ = false;
  // The window each forwarded press was sent for, until the key comes up. A
  // release is owed for every press wherever the keyboard has moved since: the
  // seat's state outlives every window, and a lock key left down latches. And
  // the keys whose press the engine took as a grabbed chord, until they come
  // up: their release is the desktop's too.
  domicile::ForwardedKeys<String> forwarded_keys_;
  // What RouteInput() listens with.
  HeapVector<Member<NativeEventListener>> input_listeners_;
};

}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_MODULES_DOMICILE_DOMICILE_HOST_H_
