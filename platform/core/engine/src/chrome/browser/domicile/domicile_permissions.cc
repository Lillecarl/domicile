// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_permissions.h"

#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include "base/check.h"
#include "base/functional/bind.h"
#include "base/location.h"
#include "base/logging.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/notreached.h"
#include "base/task/sequenced_task_runner.h"
#include "base/types/expected.h"
#include "chrome/browser/domicile/domicile_electron_page.h"
#include "chrome/browser/domicile/domicile_media_devices.h"
#include "chrome/browser/media/webrtc/media_capture_devices_dispatcher.h"
#include "chrome/browser/profiles/profile.h"
#include "components/content_settings/core/common/content_settings_types.h"
#include "components/domicile/browser/command_protocol.h"
#include "components/domicile/browser/electron_app.h"
#include "components/domicile/browser/site_permissions.h"
#include "components/domicile/browser/web_view_guest.h"
#include "components/domicile/mojom/web_view_guest.mojom.h"
#include "components/permissions/permission_prompt.h"
#include "components/permissions/permission_request.h"
#include "components/permissions/permission_request_manager.h"
#include "components/permissions/permission_uma_constants.h"
#include "components/permissions/resolvers/permission_prompt_options.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/media_stream_request.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace domicile {
namespace {

// A prompt the shell answers. Lives while PermissionRequestManager shows it.
//
// Every answer is acted on in a later task. Acting deletes this prompt, and an
// answer can arrive while the manager is still making it: a closed pipe
// answers as soon as it is asked.
class ShellPermissionPrompt : public permissions::PermissionPrompt {
 public:
  // Asks `guest` for `permissions`, or, given nothing, ignores the request
  // without asking.
  ShellPermissionPrompt(
      WebViewGuest& guest,
      Delegate& delegate,
      std::optional<std::vector<mojom::WebViewPermission>> permissions)
      : guest_(guest.GetWeakPtr()), delegate_(&delegate) {
    if (!permissions.has_value()) {
      LOG(WARNING) << "domicile: a <webview>'s page asked for a permission "
                      "the shell is not asked about; it is ignored.";
      Answered(std::nullopt);
      return;
    }
    asking_ = true;
    guest.AskPermission(delegate.GetRequestingOrigin(),
                        std::move(*permissions),
                        base::BindOnce(&ShellPermissionPrompt::Answered,
                                       weak_factory_.GetWeakPtr()));
  }

  ShellPermissionPrompt(const ShellPermissionPrompt&) = delete;
  ShellPermissionPrompt& operator=(const ShellPermissionPrompt&) = delete;

  // The manager drops a prompt for a navigation, a hidden tab or a decision.
  // Only the first two leave the shell holding a request.
  ~ShellPermissionPrompt() override {
    if (asking_ && guest_) {
      guest_->WithdrawPermissionRequest();
    }
  }

  // permissions::PermissionPrompt:
  bool UpdateAnchor() override { return true; }
  // Hidden with the guest, and asked again when it shows: a window on another
  // workspace waits for the user to see it.
  TabSwitchingBehavior GetTabSwitchingBehavior() override {
    return kDestroyPromptButKeepRequestPending;
  }
  permissions::PermissionPromptDisposition GetPromptDisposition()
      const override {
    return permissions::PermissionPromptDisposition::ANCHORED_BUBBLE;
  }
  bool IsAskPrompt() const override { return true; }
  std::optional<gfx::Rect> GetViewBoundsInScreen() const override {
    return std::nullopt;
  }
  std::vector<permissions::ElementAnchoredBubbleVariant> GetPromptVariants()
      const override {
    return {};
  }
  std::optional<permissions::feature_params::PermissionElementPromptPosition>
  GetPromptPosition() const override {
    return std::nullopt;
  }

 private:
  void Answered(std::optional<mojom::WebViewPermissionAnswer> answer) {
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&ShellPermissionPrompt::Decide,
                                  weak_factory_.GetWeakPtr(), answer));
  }

  // Deletes this prompt.
  void Decide(std::optional<mojom::WebViewPermissionAnswer> answer) {
    asking_ = false;
    const PromptOptions options = std::monostate();
    if (!answer.has_value()) {
      delegate_->Ignore(options);
      return;
    }
    switch (*answer) {
      case mojom::WebViewPermissionAnswer::kAllow:
        delegate_->Accept(options);
        return;
      case mojom::WebViewPermissionAnswer::kDeny:
        delegate_->Deny(options);
        return;
      case mojom::WebViewPermissionAnswer::kDismiss:
        delegate_->Dismiss(options);
        return;
    }
  }

  const base::WeakPtr<WebViewGuest> guest_;
  // Owns this prompt.
  const raw_ptr<Delegate> delegate_;
  // Whether the shell holds the request.
  bool asking_ = false;
  base::WeakPtrFactory<ShellPermissionPrompt> weak_factory_{this};
};

// A prompt an Electron app's permission request handler answers, in place of
// the shell, for a page in one of its sessions. Lives while
// PermissionRequestManager shows it.
//
// The answer is Chrome's to keep, as the user's would be: the handler is
// asked when Chrome would prompt.
class ElectronPermissionPrompt : public permissions::PermissionPrompt {
 public:
  ElectronPermissionPrompt(ElectronSession& session,
                           const std::string& window,
                           Delegate& delegate,
                           ElectronPermissionDetails details)
      : delegate_(&delegate) {
    session.AskPermission(window, std::move(details),
                          base::BindOnce(&ElectronPermissionPrompt::Answered,
                                         weak_factory_.GetWeakPtr()));
  }

  ElectronPermissionPrompt(const ElectronPermissionPrompt&) = delete;
  ElectronPermissionPrompt& operator=(const ElectronPermissionPrompt&) = delete;
  // An answer that comes after the manager dropped this prompt finds
  // nothing: the request went with its page.
  ~ElectronPermissionPrompt() override = default;

  // permissions::PermissionPrompt:
  bool UpdateAnchor() override { return true; }
  // The app answers whether or not its window shows, and asking it again
  // for the same request would be a second request to its handler.
  TabSwitchingBehavior GetTabSwitchingBehavior() override {
    return kKeepPromptAlive;
  }
  // As ShellPermissionPrompt's, for Chrome's records.
  permissions::PermissionPromptDisposition GetPromptDisposition()
      const override {
    return permissions::PermissionPromptDisposition::ANCHORED_BUBBLE;
  }
  bool IsAskPrompt() const override { return true; }
  std::optional<gfx::Rect> GetViewBoundsInScreen() const override {
    return std::nullopt;
  }
  std::vector<permissions::ElementAnchoredBubbleVariant> GetPromptVariants()
      const override {
    return {};
  }
  std::optional<permissions::feature_params::PermissionElementPromptPosition>
  GetPromptPosition() const override {
    return std::nullopt;
  }

 private:
  // Acted on in a later task, as ShellPermissionPrompt's answers are: an app
  // that is already gone answers while the manager is still making this
  // prompt.
  void Answered(bool granted) {
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&ElectronPermissionPrompt::Decide,
                                  weak_factory_.GetWeakPtr(), granted));
  }

  // Deletes this prompt.
  void Decide(bool granted) {
    const PromptOptions options = std::monostate();
    if (granted) {
      delegate_->Accept(options);
    } else {
      delegate_->Deny(options);
    }
  }

  // Owns this prompt.
  const raw_ptr<Delegate> delegate_;
  base::WeakPtrFactory<ElectronPermissionPrompt> weak_factory_{this};
};

// The kinds `delegate`'s requests ask for, or nothing if any has no kind.
std::optional<std::vector<mojom::WebViewPermission>> PermissionsAsked(
    const permissions::PermissionPrompt::Delegate& delegate) {
  std::vector<mojom::WebViewPermission> asked;
  for (const std::unique_ptr<permissions::PermissionRequest>& request :
       delegate.Requests()) {
    const std::optional<mojom::WebViewPermission> permission =
        PermissionForRequest(request->request_type());
    if (!permission.has_value()) {
      return std::nullopt;
    }
    asked.push_back(*permission);
  }
  return asked;
}

std::unique_ptr<permissions::PermissionPrompt> MakePrompt(
    content::WebContents* contents,
    permissions::PermissionPrompt::Delegate* delegate) {
  // AttachPermissionPrompts gives a manager only to guests.
  WebViewGuest* guest = WebViewGuest::FromWebContents(contents);
  CHECK(guest);
  std::optional<std::vector<mojom::WebViewPermission>> asked =
      PermissionsAsked(*delegate);
  // An Electron app's handler answers its pages, for the kinds Electron
  // asks about.
  const base::WeakPtr<ElectronSession> session =
      ElectronPage::SessionOf(*contents);
  if (session && session->HandlesPermissions() && asked.has_value()) {
    std::optional<ElectronPermissionDetails> details =
        ElectronPermissionFor(*asked, delegate->GetRequestingOrigin());
    if (details.has_value()) {
      return std::make_unique<ElectronPermissionPrompt>(
          *session, guest->window_id(), *delegate, std::move(*details));
    }
  }
  return std::make_unique<ShellPermissionPrompt>(*guest, *delegate,
                                                 std::move(asked));
}

// Whether `contents` is an Electron window's page and its app still runs.
bool IsElectronPage(content::WebContents* contents) {
  return ElectronPage::SessionOf(*contents) != nullptr;
}

// Electron's name for `type`, as a check handler is asked about it, or
// nothing for Chrome to answer. Not media's kinds: getUserMedia reads their
// status before it asks, and Electron's request handler must be asked
// whatever the check handler says. ChromeMediaAccess::Check asks the app
// about media.
std::optional<std::string_view> ElectronCheckName(ContentSettingsType type) {
  switch (type) {
    case ContentSettingsType::NOTIFICATIONS:
      return "notifications";
    case ContentSettingsType::GEOLOCATION:
      return "geolocation";
    case ContentSettingsType::CLIPBOARD_READ_WRITE:
      return "clipboard-read";
    case ContentSettingsType::CLIPBOARD_SANITIZED_WRITE:
      return "clipboard-sanitized-write";
    case ContentSettingsType::MIDI:
      return "midi";
    case ContentSettingsType::MIDI_SYSEX:
      return "midiSysex";
    case ContentSettingsType::IDLE_DETECTION:
      return "idle-detection";
    case ContentSettingsType::STORAGE_ACCESS:
      return "storage-access";
    case ContentSettingsType::WINDOW_MANAGEMENT:
      return "window-management";
    default:
      return std::nullopt;
  }
}

// What `frame`'s app's check handler said of `name` for `requesting`, when
// `frame` is in an Electron window's page whose session has one and it has
// answered for those origins; else nothing, for Chrome to answer. An opaque
// origin can't be named to the app, so Chrome answers for it.
std::optional<bool> CheckedByApp(content::RenderFrameHost& frame,
                                 std::string_view name,
                                 const url::Origin& requesting) {
  content::WebContents* contents =
      content::WebContents::FromRenderFrameHost(&frame);
  WebViewGuest* guest = WebViewGuest::FromWebContents(contents);
  const base::WeakPtr<ElectronSession> session =
      ElectronPage::SessionOf(*contents);
  const url::Origin& embedding = frame.GetMainFrame()->GetLastCommittedOrigin();
  if (!guest || !session || !session->HandlesPermissionChecks() ||
      requesting.opaque() || embedding.opaque()) {
    return std::nullopt;
  }
  return session->CheckPermission(
      guest->window_id(), name, requesting.Serialize(), embedding.Serialize());
}

// Patch 0416's check: `type`, checked by `frame` for `requesting_origin`
// (the frame's own, or the origin a storage access query names), as the app
// answers it.
std::optional<bool> CheckedByAppFor(ContentSettingsType type,
                                    content::RenderFrameHost& frame,
                                    const GURL& requesting_origin) {
  // Electron has no Local Network Access checks. A WebSocket and a frame's
  // navigation ask here; see ElectronPage::OverrideURLLoaderFactoryParams for
  // the rest.
  if ((type == ContentSettingsType::LOCAL_NETWORK ||
       type == ContentSettingsType::LOOPBACK_NETWORK) &&
      IsElectronPage(content::WebContents::FromRenderFrameHost(&frame))) {
    return true;
  }
  const std::optional<std::string_view> name = ElectronCheckName(type);
  return name.has_value() ? CheckedByApp(frame, *name,
                                         url::Origin::Create(requesting_origin))
                          : std::nullopt;
}

class ChromeMediaAccess : public MediaAccess {
 public:
  // No extension: a guest's page is a site, and an extension popup's
  // microphone goes through the prompt like any other page's.
  void Request(content::WebContents& contents,
               const content::MediaStreamRequest& request,
               content::MediaResponseCallback callback) override {
    MediaCaptureDevicesDispatcher::GetInstance()->ProcessMediaAccessRequest(
        &contents, request, std::move(callback), /*extension=*/nullptr);
  }

  bool Check(content::RenderFrameHost& frame,
             const url::Origin& origin,
             blink::mojom::MediaStreamType type) override {
    // An Electron app's check handler answers its pages, as for other
    // checks.
    const std::optional<std::string_view> name =
        type == blink::mojom::MediaStreamType::DEVICE_AUDIO_CAPTURE
            ? std::optional<std::string_view>("media:audio")
        : type == blink::mojom::MediaStreamType::DEVICE_VIDEO_CAPTURE
            ? std::optional<std::string_view>("media:video")
            : std::nullopt;
    if (name.has_value()) {
      if (const std::optional<bool> granted =
              CheckedByApp(frame, *name, origin)) {
        return *granted;
      }
    }
    return MediaCaptureDevicesDispatcher::GetInstance()
        ->CheckMediaAccessPermission(&frame, origin, type);
  }

  void WhenDevicesListed(base::OnceClosure listed) override {
    WhenMediaDevicesListed(std::move(listed));
  }

  mojom::WebViewMediaDevicesPtr ListDevices(
      content::BrowserContext& context) override {
    const MediaDeviceList list = RankedMediaDevices(PrefsOf(context));
    return mojom::WebViewMediaDevices::New(Mojom(list.cameras),
                                           Mojom(list.microphones));
  }

  base::expected<void, std::string> PreferDevice(
      content::BrowserContext& context,
      mojom::WebViewMediaDeviceKind kind,
      const std::string& id) override {
    return PreferMediaDevice(PrefsOf(context), KindOf(kind), id);
  }

 private:
  // The original profile's prefs, so a private window's choice is the
  // profile's, as Chrome's settings are.
  static PrefService& PrefsOf(content::BrowserContext& context) {
    return *Profile::FromBrowserContext(&context)
                ->GetOriginalProfile()
                ->GetPrefs();
  }

  static std::vector<mojom::WebViewMediaDevicePtr> Mojom(
      const std::vector<MediaDevice>& devices) {
    std::vector<mojom::WebViewMediaDevicePtr> listed;
    for (const MediaDevice& device : devices) {
      listed.push_back(mojom::WebViewMediaDevice::New(device.id, device.name));
    }
    return listed;
  }

  static MediaDeviceKind KindOf(mojom::WebViewMediaDeviceKind kind) {
    switch (kind) {
      case mojom::WebViewMediaDeviceKind::kCamera:
        return MediaDeviceKind::kCamera;
      case mojom::WebViewMediaDeviceKind::kMicrophone:
        return MediaDeviceKind::kMicrophone;
    }
    NOTREACHED();
  }
};

}  // namespace

void AttachPermissionPrompts(content::WebContents& guest) {
  permissions::PermissionRequestManager::CreateForWebContents(&guest);
  permissions::PermissionRequestManager* manager =
      permissions::PermissionRequestManager::FromWebContents(&guest);
  // Patch 0103 adds the setter.
  manager->set_view_factory(base::BindRepeating(&MakePrompt));
  // Patch 0400 adds this one. `guest` owns the manager, so outlives it.
  manager->set_may_notify(
      base::BindRepeating(&IsElectronPage, base::Unretained(&guest)));
  // And patch 0416 this one.
  manager->set_app_check(base::BindRepeating(&CheckedByAppFor));
}

void UseChromeForGuestMedia() {
  static base::NoDestructor<ChromeMediaAccess> access;
  WebViewGuest::SetMediaAccess(access.get());
  HearMediaDeviceLists();
}

}  // namespace domicile
