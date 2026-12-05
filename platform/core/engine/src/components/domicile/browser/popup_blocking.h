// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_POPUP_BLOCKING_H_
#define COMPONENTS_DOMICILE_BROWSER_POPUP_BLOCKING_H_

#include "base/functional/callback.h"
#include "content/public/browser/navigation_throttle.h"

class GURL;

namespace content {
class NavigationThrottleRegistry;
class RenderFrameHost;
class WebContents;
struct Referrer;
}  // namespace content

namespace domicile {

class AdBlocker;

// Popup blocking, as Chrome, Brave and uBlock Origin do it, in a website page
// whose profile blocks popups (`protections.block_popups`), unless its site
// or window turns that off, and never where its ad blocking is off. See
// docs/architecture/AD-BLOCKING.md#popups.
//
// - A window the page opens without a click is refused, as Chrome refuses
//   it: `window.open()` returns null.
// - A window at an address the lists' `$popup` rules name is refused, click
//   or not; and so is one that goes to such an address in its first ten
//   seconds, which is canceled and closed.
// - For ten seconds after it opens a window, the page may not leave, without
//   a click, for an address the lists' `$popunder` rules name, with the
//   window's page as the context, as uBlock Origin checks it (a popunder);
//   nor, while it is hidden, for another site (a tab-under, as Chrome once
//   blocked it).
//
// Each is listed on the page's PagePrivacy (BlockedPopup), for the shell to
// open after all. An Electron app's pages, the shell's and extensions' are
// never checked.

// The blocker whose popup rules apply: chrome/browser/domicile's AdBlocking
// gives it, as components can't reach it. Null while there is none.
void SetPopupBlocker(base::RepeatingCallback<const AdBlocker*()> blocker);

// Whether the page `opener` is a frame of may open a window at `url`, with
// a click or not. Lists it on the page's PagePrivacy when not. From
// ChromeContentBrowserClient::CanCreateWindow (patch 0301), where Chrome's
// own popup blocker has no tab helper on a guest and allows everything.
bool MayOpenWindow(content::RenderFrameHost& opener,
                   const GURL& url,
                   const content::Referrer& referrer,
                   bool user_gesture);

// `opener`, a website page, opened `popup`: each is watched for ten
// seconds, as above. From WebViewGuest::AddNewContents.
void WatchPopup(content::WebContents& opener, content::WebContents& popup);

// Checks each navigation of a watched popup's page and of a page that opened
// one. The caller checks the navigation is in a <webview> guest; see
// BrowserPageThrottle::MaybeCreateAndAdd.
class PopupThrottle : public content::NavigationThrottle {
 public:
  static void Add(content::NavigationThrottleRegistry& registry);

  explicit PopupThrottle(content::NavigationThrottleRegistry& registry);
  PopupThrottle(const PopupThrottle&) = delete;
  PopupThrottle& operator=(const PopupThrottle&) = delete;
  ~PopupThrottle() override;

  // content::NavigationThrottle:
  ThrottleCheckResult WillStartRequest() override;
  ThrottleCheckResult WillRedirectRequest() override;
  const char* GetNameForLogging() override;

 private:
  ThrottleCheckResult Check(bool redirect);
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_POPUP_BLOCKING_H_
