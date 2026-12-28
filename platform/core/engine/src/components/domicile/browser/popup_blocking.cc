// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/popup_blocking.h"

#include <memory>
#include <string_view>
#include <utility>

#include "base/functional/bind.h"
#include "base/location.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "components/domicile/ad_blocking/ad_blocker.h"
#include "components/domicile/browser/page_privacy.h"
#include "components/domicile/browser/site_privacy.h"
#include "components/domicile/browser/web_view_guest.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/navigation_throttle_registry.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/visibility.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_user_data.h"
#include "content/public/common/referrer.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "ui/base/page_transition_types.h"
#include "url/gurl.h"

namespace domicile {

namespace {

// How long a popup and its opener are watched after it opens, as uBlock
// Origin watches them.
constexpr base::TimeDelta kWatchFor = base::Seconds(10);

base::RepeatingCallback<const AdBlocker*()>& BlockerSource() {
  static base::NoDestructor<base::RepeatingCallback<const AdBlocker*()>>
      source;
  return *source;
}

const AdBlocker* Blocker() {
  return BlockerSource() ? BlockerSource().Run() : nullptr;
}

const char* ReasonName(BlockedPopup::Reason reason) {
  switch (reason) {
    case BlockedPopup::Reason::kNoClick:
      return "it was opened without a click";
    case BlockedPopup::Reason::kAdPopup:
      return "the lists' $popup rules name it";
    case BlockedPopup::Reason::kPopunder:
      return "the lists' $popunder rules name it";
    case BlockedPopup::Reason::kTabUnder:
      return "the page left for another site unseen right after opening a "
             "window";
  }
}

// The page of a website in a <webview> whose popups are blocked: its
// PagePrivacy, or null for any other page.
PagePrivacy* BlockingPrivacyOf(content::WebContents& contents,
                               const GURL& page) {
  const WebViewGuest* guest = WebViewGuest::FromWebContents(&contents);
  if (!guest || guest->is_app_page() || !page.SchemeIsHTTPOrHTTPS()) {
    return nullptr;
  }
  PagePrivacy* privacy = PagePrivacy::FromWebContents(&contents);
  if (!privacy || !privacy->IsOnFor(PageProtection::kBlockPopups, page)) {
    return nullptr;
  }
  return privacy;
}

void Block(PagePrivacy& privacy,
           const GURL& url,
           const LoadSource& source,
           BlockedPopup::Reason reason) {
  // guard-popup-blocking.sh greps for this. Cut short: the page picks the URL
  // and how often it asks.
  LOG(INFO) << "domicile: popup blocking stopped "
            << std::string_view(url.possibly_invalid_spec()).substr(0, 1024)
            << ": " << ReasonName(reason) << ".";
  privacy.AddBlockedPopup(url, source, reason);
}

// On a window a website page opened, for its first kWatchFor.
class OpenedPopup : public content::WebContentsUserData<OpenedPopup> {
 public:
  ~OpenedPopup() override = default;

  bool watching() const {
    return opener_ && base::TimeTicks::Now() - opened_ < kWatchFor;
  }
  content::WebContents* opener() const { return opener_.get(); }

 private:
  friend class content::WebContentsUserData<OpenedPopup>;
  OpenedPopup(content::WebContents* popup, content::WebContents& opener)
      : content::WebContentsUserData<OpenedPopup>(*popup),
        opener_(opener.GetWeakPtr()),
        opened_(base::TimeTicks::Now()) {}

  base::WeakPtr<content::WebContents> opener_;
  base::TimeTicks opened_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(OpenedPopup);

// On a website page that opened a window, for kWatchFor after its last.
class PopupOpener : public content::WebContentsUserData<PopupOpener> {
 public:
  ~PopupOpener() override = default;

  void Opened(content::WebContents& popup) {
    popup_ = popup.GetWeakPtr();
    opened_ = base::TimeTicks::Now();
  }
  bool watching() const {
    return popup_ && base::TimeTicks::Now() - opened_ < kWatchFor;
  }
  content::WebContents* popup() const { return popup_.get(); }

 private:
  friend class content::WebContentsUserData<PopupOpener>;
  explicit PopupOpener(content::WebContents* opener)
      : content::WebContentsUserData<PopupOpener>(*opener) {}

  base::WeakPtr<content::WebContents> popup_;
  base::TimeTicks opened_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(PopupOpener);

// Closes a popup the lists name, once its navigation is canceled: not from
// inside its own throttle.
void ClosePopup(base::WeakPtr<content::WebContents> popup) {
  if (!popup) {
    return;
  }
  if (WebViewGuest* guest = WebViewGuest::FromWebContents(popup.get())) {
    guest->RequestClose();
  }
}

}  // namespace

void SetPopupBlocker(base::RepeatingCallback<const AdBlocker*()> blocker) {
  BlockerSource() = std::move(blocker);
}

bool MayOpenWindow(content::RenderFrameHost& opener,
                   const GURL& url,
                   const content::Referrer& referrer,
                   bool user_gesture) {
  content::WebContents* contents =
      content::WebContents::FromRenderFrameHost(&opener);
  if (!contents) {
    return true;
  }
  const GURL& page = opener.GetOutermostMainFrame()->GetLastCommittedURL();
  PagePrivacy* privacy = BlockingPrivacyOf(*contents, page);
  if (!privacy) {
    return true;
  }
  const LoadSource source(opener.GetLastCommittedOrigin(), referrer);
  if (const AdBlocker* blocker = Blocker();
      blocker && url.is_valid() && blocker->BlocksPopup(url, page)) {
    Block(*privacy, url, source, BlockedPopup::Reason::kAdPopup);
    return false;
  }
  if (!user_gesture) {
    Block(*privacy, url, source, BlockedPopup::Reason::kNoClick);
    return false;
  }
  return true;
}

void WatchPopup(content::WebContents& opener, content::WebContents& popup) {
  const GURL& page = opener.GetPrimaryMainFrame()->GetLastCommittedURL();
  if (!BlockingPrivacyOf(opener, page)) {
    return;
  }
  OpenedPopup::CreateForWebContents(&popup, opener);
  PopupOpener::CreateForWebContents(&opener);
  PopupOpener::FromWebContents(&opener)->Opened(popup);
}

// static
void PopupThrottle::Add(content::NavigationThrottleRegistry& registry) {
  registry.AddThrottle(std::make_unique<PopupThrottle>(registry));
}

PopupThrottle::PopupThrottle(content::NavigationThrottleRegistry& registry)
    : content::NavigationThrottle(registry) {}

PopupThrottle::~PopupThrottle() = default;

content::NavigationThrottle::ThrottleCheckResult
PopupThrottle::WillStartRequest() {
  return Check(/*redirect=*/false);
}

content::NavigationThrottle::ThrottleCheckResult
PopupThrottle::WillRedirectRequest() {
  return Check(/*redirect=*/true);
}

const char* PopupThrottle::GetNameForLogging() {
  return "DomicilePopupThrottle";
}

content::NavigationThrottle::ThrottleCheckResult PopupThrottle::Check(
    bool redirect) {
  content::NavigationHandle& navigation = *navigation_handle();
  const ui::PageTransition transition = navigation.GetPageTransition();
  if (!navigation.IsInPrimaryMainFrame() || navigation.IsSameDocument() ||
      (transition & ui::PAGE_TRANSITION_FORWARD_BACK) ||
      ui::PageTransitionCoreTypeIs(transition, ui::PAGE_TRANSITION_RELOAD)) {
    return PROCEED;
  }
  content::WebContents& contents = *navigation.GetWebContents();
  const GURL& url = navigation.GetURL();
  const LoadSource source(navigation.GetInitiatorOrigin(),
                          content::Referrer(navigation.GetReferrer()));
  const AdBlocker* blocker = Blocker();

  // A popup going where the lists name an ad.
  if (const OpenedPopup* opened = OpenedPopup::FromWebContents(&contents);
      opened && opened->watching() && blocker) {
    content::WebContents& opener = *opened->opener();
    const GURL& page = opener.GetPrimaryMainFrame()->GetLastCommittedURL();
    PagePrivacy* privacy = BlockingPrivacyOf(opener, page);
    if (privacy && blocker->BlocksPopup(url, page)) {
      Block(*privacy, url, source, BlockedPopup::Reason::kAdPopup);
      base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE, base::BindOnce(&ClosePopup, contents.GetWeakPtr()));
      return CANCEL_AND_IGNORE;
    }
  }

  // A page leaving right after it opened a window, on its own.
  const PopupOpener* opener = PopupOpener::FromWebContents(&contents);
  if (!opener || !opener->watching() || !navigation.IsRendererInitiated() ||
      navigation.HasUserGesture()) {
    return PROCEED;
  }
  const GURL& page = contents.GetPrimaryMainFrame()->GetLastCommittedURL();
  PagePrivacy* privacy = BlockingPrivacyOf(contents, page);
  if (!privacy) {
    return PROCEED;
  }
  content::WebContents& popup = *opener->popup();
  const GURL popup_page = popup.GetLastCommittedURL().is_empty() ||
                                  popup.GetLastCommittedURL().IsAboutBlank()
                              ? popup.GetVisibleURL()
                              : popup.GetLastCommittedURL();
  if (blocker && popup_page.is_valid() &&
      blocker->BlocksPopunder(url, popup_page)) {
    Block(*privacy, url, source, BlockedPopup::Reason::kPopunder);
    return CANCEL_AND_IGNORE;
  }
  // A redirect of a navigation that started on the page's own site is the
  // site's.
  if (!redirect &&
      contents.GetVisibility() != content::Visibility::VISIBLE &&
      !net::registry_controlled_domains::SameDomainOrHost(
          url, page,
          net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES)) {
    Block(*privacy, url, source, BlockedPopup::Reason::kTabUnder);
    return CANCEL_AND_IGNORE;
  }
  return PROCEED;
}

}  // namespace domicile
