// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/page_privacy.h"

#include <algorithm>
#include <utility>

#include "base/functional/bind.h"
#include "base/time/time.h"
#include "components/domicile/browser/site_privacy.h"
#include "components/prefs/pref_service.h"
#include "components/user_prefs/user_prefs.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"

namespace domicile {
namespace {

// How often what a page's requests and popups change is reported at most: a
// page that loads a hundred ads sends a few messages, not a hundred.
constexpr base::TimeDelta kReportEvery = base::Milliseconds(250);

}  // namespace

BlockedPopup::BlockedPopup() = default;
BlockedPopup::BlockedPopup(const BlockedPopup&) = default;
BlockedPopup& BlockedPopup::operator=(const BlockedPopup&) = default;
BlockedPopup::~BlockedPopup() = default;

BlockedPopupList::BlockedPopupList() = default;
BlockedPopupList::~BlockedPopupList() = default;

bool BlockedPopupList::Add(const GURL& url,
                           const LoadSource& source,
                           BlockedPopup::Reason reason) {
  if (url.possibly_invalid_spec().size() > kLongestUrl) {
    return false;
  }
  BlockedPopup popup;
  popup.id = next_id_++;
  popup.url = url;
  popup.source = source;
  popup.reason = reason;
  popups_.push_back(std::move(popup));
  if (popups_.size() > kMost) {
    popups_.erase(popups_.begin());
  }
  return true;
}

std::optional<BlockedPopup> BlockedPopupList::Take(int id) {
  const auto found = std::ranges::find(popups_, id, &BlockedPopup::id);
  if (found == popups_.end()) {
    return std::nullopt;
  }
  BlockedPopup popup = *found;
  popups_.erase(found);
  return popup;
}

void BlockedPopupList::Clear() {
  popups_.clear();
}

PagePrivacy::PagePrivacy(content::WebContents* contents)
    : content::WebContentsObserver(contents),
      content::WebContentsUserData<PagePrivacy>(*contents) {
  watched_.Init(&prefs());
  // Another window, or Settings, may change the site's or the profile's.
  watched_.Add(kSiteAdBlockingPref, base::BindRepeating(&PagePrivacy::Changed,
                                               base::Unretained(this)));
  watched_.Add(kProfileAdBlockingPref, base::BindRepeating(&PagePrivacy::Changed,
                                                 base::Unretained(this)));
  for (const char* pref :
       {kSiteProtectionsPref, kSiteHiddenElementsPref, kHideDeviceDetailsPref,
        kRemoveLinkTrackingPref, kHideCookieBannersPref, kBlockPopupsPref}) {
    watched_.Add(pref, base::BindRepeating(&PagePrivacy::Changed,
                                           base::Unretained(this)));
  }
}

PagePrivacy::~PagePrivacy() = default;

PrefService& PagePrivacy::prefs() const {
  return *user_prefs::UserPrefs::Get(
      web_contents()->GetBrowserContext());
}

std::string PagePrivacy::site() const {
  return PrivacySiteOf(
      GetWebContents().GetPrimaryMainFrame()->GetLastCommittedURL());
}

AdBlockingMode PagePrivacy::mode() const {
  return ModeFor(GetWebContents().GetPrimaryMainFrame()->GetLastCommittedURL());
}

AdBlockingMode PagePrivacy::ModeFor(const GURL& page) const {
  if (window_.has_value()) {
    return *window_;
  }
  const std::string page_site = PrivacySiteOf(page);
  if (!page_site.empty()) {
    if (const std::optional<AdBlockingMode> mode =
            SiteAdBlocking(prefs(), page_site)) {
      return *mode;
    }
  }
  return ProfileAdBlocking(prefs());
}

AdBlockingSetFor PagePrivacy::set_for() const {
  if (window_.has_value()) {
    return AdBlockingSetFor::kWindow;
  }
  const std::string page_site = site();
  if (!page_site.empty() && SiteAdBlocking(prefs(), page_site).has_value()) {
    return AdBlockingSetFor::kSite;
  }
  return AdBlockingSetFor::kProfile;
}

std::vector<HiddenElement> PagePrivacy::hidden() const {
  const std::string page_site = site();
  return page_site.empty() ? std::vector<HiddenElement>()
                           : HiddenOnSite(prefs(), page_site);
}

std::vector<std::string> PagePrivacy::HiddenSelectorsFor(
    const GURL& page) const {
  std::vector<std::string> selectors;
  const std::string page_site = PrivacySiteOf(page);
  if (!page_site.empty() && ModeFor(page) != AdBlockingMode::kOff) {
    for (HiddenElement& element : HiddenOnSite(prefs(), page_site)) {
      selectors.push_back(std::move(element.selector));
    }
  }
  return selectors;
}

bool PagePrivacy::IsOn(PageProtection protection) const {
  return IsOnFor(protection,
                 GetWebContents().GetPrimaryMainFrame()->GetLastCommittedURL());
}

bool PagePrivacy::IsOnFor(PageProtection protection, const GURL& page) const {
  // Protections off for the page are all off, whatever each one says.
  if (ModeFor(page) == AdBlockingMode::kOff) {
    return false;
  }
  if (const auto own = window_protections_.find(protection);
      own != window_protections_.end()) {
    return own->second;
  }
  const std::string page_site = PrivacySiteOf(page);
  if (!page_site.empty()) {
    if (const std::optional<bool> on =
            SiteProtection(prefs(), page_site, protection)) {
      return *on;
    }
  }
  return ProfileProtection(prefs(), protection);
}

AdBlockingSetFor PagePrivacy::SetFor(PageProtection protection) const {
  if (window_protections_.contains(protection)) {
    return AdBlockingSetFor::kWindow;
  }
  const std::string page_site = site();
  if (!page_site.empty() &&
      SiteProtection(prefs(), page_site, protection).has_value()) {
    return AdBlockingSetFor::kSite;
  }
  return AdBlockingSetFor::kProfile;
}

void PagePrivacy::SetForWindow(PageProtection protection,
                               std::optional<bool> on) {
  if (on.has_value()) {
    window_protections_[protection] = *on;
  } else {
    window_protections_.erase(protection);
  }
  Changed();
}

void PagePrivacy::CountBlocked() {
  ++blocked_;
  ChangedSoon();
}

void PagePrivacy::AddBlockedPopup(const GURL& url,
                                  const LoadSource& source,
                                  BlockedPopup::Reason reason) {
  if (blocked_popups_.Add(url, source, reason)) {
    ChangedSoon();
  }
}

std::optional<BlockedPopup> PagePrivacy::TakeBlockedPopup(int id) {
  std::optional<BlockedPopup> popup = blocked_popups_.Take(id);
  if (popup.has_value()) {
    Changed();
  }
  return popup;
}

void PagePrivacy::SetForWindow(std::optional<AdBlockingMode> mode) {
  window_ = mode;
  Changed();
}

void PagePrivacy::OnChanged(base::RepeatingClosure changed) {
  changed_ = std::move(changed);
}

void PagePrivacy::PrimaryPageChanged(content::Page& page) {
  blocked_ = 0;
  blocked_popups_.Clear();
  report_.Stop();
  Changed();
}

void PagePrivacy::ChangedSoon() {
  if (!report_.IsRunning()) {
    report_.Start(FROM_HERE, kReportEvery,
                  base::BindOnce(&PagePrivacy::Changed,
                                 base::Unretained(this)));
  }
}

void PagePrivacy::Changed() {
  if (changed_) {
    changed_.Run();
  }
}

WEB_CONTENTS_USER_DATA_KEY_IMPL(PagePrivacy);

}  // namespace domicile
