// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef CHROME_BROWSER_DOMICILE_DOMICILE_TAB_HELPERS_H_
#define CHROME_BROWSER_DOMICILE_DOMICILE_TAB_HELPERS_H_

#include <optional>

namespace content {
class RenderFrameHost;
class WebContents;
}  // namespace content

namespace domicile {

// Makes a <webview>'s guest the tab extensions expect, then adds it to its
// profile's desk (domicile_desk.h).
//
// Attaches six of the helpers Chrome's TabHelpers::AttachTabHelpers adds,
// SessionTabHelper first because other helpers rely on its tab id:
//
//   SessionTabHelper        the tab id. chrome.tabs, declarativeNetRequest's
//                           `tabIds` and webRequest's `tabId` use it; without
//                           it every guest request is tab -1
//   extensions::TabHelper   activeTab grants, scripting.executeScript and the
//                           content rules registries
//   WebNavigationTabObserver  webNavigation events and getAllFrames
//   HistoryTabHelper        records visits in the profile's history
//   ContentFaviconDriver    records each visited page's favicon
//   SiteEngagementService::Helper  scores each site's visits and input, which
//                           Chrome's notification permission revocation reads
//
// Skips the rest of Chrome's helpers, which are browser-tab UI the shell draws
// itself. Also watches for DevTools' front end loading in the guest
// (domicile_devtools.h).
//
// An extension action popup (WebViewGuest::extension_popup) gets only the
// popup view type and is not a tab, as in Chrome, so it records no history.
// Extensions that check for a popup to size themselves (such as Bitwarden)
// depend on this.
//
// A private guest, in the off-the-record profile, is a tab of that profile's
// desk, as an incognito tab is of an incognito window: only extensions
// allowed in private windows see it. It records no history or favicons.
//
// WebViewGuest calls this for each guest it creates. It lives in //chrome
// because the helpers do.
void AttachTabHelpers(content::WebContents& guest);

// AttachTabHelpers for an app window's guest (`domicile open-app`), without
// HistoryTabHelper: an app's pages are not browsing, so its visits stay out of
// the history.
void AttachAppTabHelpers(content::WebContents& guest);

// AttachAppTabHelpers for an Electron app's page, without the tab: extensions
// belong to the user's browser. It has no tab id and is on no desk, so
// chrome.tabs, scripting, webNavigation and debugger never find it.
void AttachElectronTabHelpers(content::WebContents& guest);

// AttachTabHelpers in two parts, for a page that loads before it has a window
// and may never get one: the first as it is made, the second as it is shown,
// which makes it a tab.
void AttachHeldPageHelpers(content::WebContents& guest);
void AttachShownPageHelpers(content::WebContents& guest);

// Whether `frame`, which may be null, is in an Electron app's page. Its
// requests skip extensions' webRequest and declarativeNetRequest. Content
// scripts need no check: the page is in its app's partition, and Chrome sends
// them to no partition's renderers.
bool IsHiddenFromExtensions(content::RenderFrameHost* frame);

// AttachTabHelpers, or AttachAppTabHelpers without `records_history`, for the
// page that takes the place of one in window `window_id` of its desk, or
// nothing for the desk's own.
void AttachReplacementTabHelpers(bool records_history,
                                 std::optional<int> window_id,
                                 content::WebContents& guest);

}  // namespace domicile

#endif  // CHROME_BROWSER_DOMICILE_DOMICILE_TAB_HELPERS_H_
