// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_tab_helpers.h"

#include <optional>

#include "base/check.h"
#include "base/scoped_observation.h"
#include "chrome/browser/domicile/domicile_ad_blocking.h"
#include "chrome/browser/domicile/domicile_desk.h"
#include "chrome/browser/domicile/domicile_device_details.h"
#include "chrome/browser/domicile/domicile_devtools.h"
#include "chrome/browser/domicile/domicile_permissions.h"
#include "chrome/browser/domicile/domicile_printing.h"
#include "chrome/browser/extensions/api/web_navigation/web_navigation_tab_observer.h"
#include "chrome/browser/extensions/tab_helper.h"
#include "chrome/browser/external_protocol/external_protocol_observer.h"
#include "chrome/browser/favicon/favicon_utils.h"
#include "chrome/browser/history/history_tab_helper.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_observer.h"
#include "chrome/browser/sessions/session_tab_helper_factory.h"
#include "chrome/browser/ui/prefs/prefs_tab_helper.h"
#include "components/site_engagement/content/site_engagement_helper.h"
#include "components/site_engagement/content/site_engagement_service.h"
#include "components/domicile/browser/web_view_guest.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_user_data.h"
#include "extensions/browser/view_type_utils.h"
#include "extensions/common/mojom/view_type.mojom.h"

namespace domicile {
namespace {

// Holds `guest`'s SiteEngagementService::Helper for the guest's life, as
// Chrome's TabFeatures does for a tab.
class SiteEngagement final
    : public content::WebContentsUserData<SiteEngagement> {
 public:
  ~SiteEngagement() override = default;

 private:
  friend class content::WebContentsUserData<SiteEngagement>;

  explicit SiteEngagement(content::WebContents* guest)
      : content::WebContentsUserData<SiteEngagement>(*guest),
        helper_(guest) {}

  site_engagement::SiteEngagementService::Helper helper_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(SiteEngagement);

// Ends `guest`'s page with its profile. A browser profile can go while the
// shell runs, and Chrome CHECKs that no page outlives one.
class EndsWithProfile final
    : public content::WebContentsUserData<EndsWithProfile>,
      public ProfileObserver {
 public:
  ~EndsWithProfile() override = default;

  // ProfileObserver:
  void OnProfileWillBeDestroyed(Profile* profile) override {
    observation_.Reset();
    // Destroys this.
    WebViewGuest::FromWebContents(&GetWebContents())->EndPage();
  }

 private:
  friend class content::WebContentsUserData<EndsWithProfile>;

  explicit EndsWithProfile(content::WebContents* guest)
      : content::WebContentsUserData<EndsWithProfile>(*guest) {
    observation_.Observe(
        Profile::FromBrowserContext(guest->GetBrowserContext()));
  }

  base::ScopedObservation<Profile, ProfileObserver> observation_{this};

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(EndsWithProfile);

// Lets each press or key in a page open one more link for an application,
// such as `mailto:`.
class AppLinks final : public content::WebContentsUserData<AppLinks> {
 public:
  ~AppLinks() override = default;

 private:
  friend class content::WebContentsUserData<AppLinks>;

  explicit AppLinks(content::WebContents* guest)
      : content::WebContentsUserData<AppLinks>(*guest), observer_(guest) {}

  ExternalProtocolObserver observer_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(AppLinks);

// Marks an Electron app's page. See IsHiddenFromExtensions.
class HiddenFromExtensions final
    : public content::WebContentsUserData<HiddenFromExtensions> {
 public:
  ~HiddenFromExtensions() override = default;

 private:
  friend class content::WebContentsUserData<HiddenFromExtensions>;

  explicit HiddenFromExtensions(content::WebContents* guest)
      : content::WebContentsUserData<HiddenFromExtensions>(*guest) {}

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(HiddenFromExtensions);

enum class PageOf {
  kBrowser,
  // An app window's page, or an app module's own <webview>'s.
  kApp,
  kElectron,
};

// What any page gets, in a window or not.
void AttachPage(content::WebContents& guest) {
  // As Chrome's TabFeatures does. Without it a page's renderer preferences
  // are not its own profile's: a profile's Global Privacy Control and WebRTC
  // IP policy never reach its pages, nor do later changes to them.
  PrefsTabHelper::CreateForWebContents(&guest);
  // Before the popup check: a popup's page may ask for permissions too.
  AttachPermissionPrompts(guest);
  // As Chrome's TabFeatures does, and before the popup check: any page may
  // notify. Visits and input are what a site's engagement score counts, and
  // Chrome revokes the notification permission of a site that notifies often
  // with none ("disruptive" notifications): a page in an app window, such as
  // Google Messages', lost it with the score never moving from 0.
  if (site_engagement::SiteEngagementService::IsEnabled()) {
    SiteEngagement::CreateForWebContents(&guest);
  }
  // As Chrome's TabFeatures does, and before the popup check. Without it only
  // the first such link opened, until the user pressed something of the shell's.
  AppLinks::CreateForWebContents(&guest);
  // A popup's page may print too.
  AttachPrinting(guest);
  // And a popup's page may show ads too.
  AttachCosmeticFiltering(guest);
  // And read the device's details.
  AttachDeviceDetailsHiding(guest);

  // A browser window's page is DeskWindows' to close with its profile.
  WebViewGuest* web_view = WebViewGuest::FromWebContents(&guest);
  CHECK(web_view);
  if (web_view->window_id().empty()) {
    EndsWithProfile::CreateForWebContents(&guest);
  }
}

// What a page in a window gets besides, which makes it a tab unless it is an
// extension's popup or an Electron app's.
void AttachInWindow(content::WebContents& guest,
                    PageOf page_of,
                    std::optional<int> window_id) {
  // An action popup is not a tab, as in Chrome. Without a SessionTabHelper,
  // tabs.getCurrent() returns nothing and it never becomes the active tab.
  if (WebViewGuest::FromWebContents(&guest)->extension_popup()) {
    extensions::SetViewType(&guest,
                            extensions::mojom::ViewType::kExtensionPopup);
    return;
  }

  if (page_of != PageOf::kElectron) {
    // Use Chrome's factory because it also makes ExtensionWebContentsObserver
    // track the tab's window id. The SessionService it attaches records nothing
    // for guests (SessionServiceBase::ShouldTrackChangesToWindow), nor for a
    // private page's off-the-record profile, which has none.
    CreateSessionServiceTabHelper(&guest);
  }

  // Visits and their favicons go into the profile's history, which the
  // History app reads, except an app window's. A private page keeps none.
  if (!guest.GetBrowserContext()->IsOffTheRecord()) {
    if (page_of == PageOf::kBrowser) {
      HistoryTabHelper::GetOrCreateForWebContents(&guest)->set_desk_tab();
    }
    favicon::CreateContentFaviconDriverForWebContents(&guest);
  }

  // Set the view type before extensions::TabHelper, as Chrome's
  // tab_helpers.cc does. A kInvalid view type crashes runtime.getContexts
  // (called by Bitwarden's popup) on a NOTREACHED.
  if (extensions::GetViewType(&guest) ==
      extensions::mojom::ViewType::kInvalid) {
    extensions::SetViewType(&guest, extensions::mojom::ViewType::kTabContents);
  }
  if (page_of == PageOf::kElectron) {
    HiddenFromExtensions::CreateForWebContents(&guest);
  } else {
    // As Chrome's TabFeatures does. Without it no frame has a navigation state,
    // so webNavigation sends no events and getAllFrames lists nothing, and
    // extensions that fill through it, such as 1Password, find no page.
    extensions::WebNavigationTabObserver::CreateForWebContents(&guest);
    extensions::TabHelper::CreateForWebContents(&guest);

    // Needs the tab id assigned above.
    AddToDesk(guest, window_id);
  }

  // So this guest can become a DevTools window.
  WatchForDevTools(guest);
}

void Attach(content::WebContents& guest,
            PageOf page_of,
            std::optional<int> window_id) {
  AttachPage(guest);
  AttachInWindow(guest, page_of, window_id);
}

}  // namespace

void AttachTabHelpers(content::WebContents& guest) {
  Attach(guest, PageOf::kBrowser, /*window_id=*/std::nullopt);
}

void AttachAppTabHelpers(content::WebContents& guest) {
  Attach(guest, PageOf::kApp, /*window_id=*/std::nullopt);
}

void AttachElectronTabHelpers(content::WebContents& guest) {
  Attach(guest, PageOf::kElectron, /*window_id=*/std::nullopt);
}

void AttachHeldPageHelpers(content::WebContents& guest) {
  AttachPage(guest);
}

void AttachShownPageHelpers(content::WebContents& guest) {
  AttachInWindow(guest, PageOf::kBrowser, /*window_id=*/std::nullopt);
}

void AttachReplacementTabHelpers(bool records_history,
                                 std::optional<int> window_id,
                                 content::WebContents& guest) {
  Attach(guest, records_history ? PageOf::kBrowser : PageOf::kApp, window_id);
}

bool IsHiddenFromExtensions(content::RenderFrameHost* frame) {
  content::WebContents* page = content::WebContents::FromRenderFrameHost(frame);
  return page != nullptr &&
         HiddenFromExtensions::FromWebContents(page) != nullptr;
}

}  // namespace domicile
