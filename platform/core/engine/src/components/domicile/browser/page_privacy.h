// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_PAGE_PRIVACY_H_
#define COMPONENTS_DOMICILE_BROWSER_PAGE_PRIVACY_H_

#include <map>
#include <optional>
#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "base/timer/timer.h"
#include "components/domicile/browser/browser_profiles.h"
#include "components/domicile/browser/load_source.h"
#include "components/domicile/browser/site_privacy.h"
#include "components/prefs/pref_change_registrar.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "url/gurl.h"

class PrefService;

namespace domicile {

// How one page blocks ads and trackers, for a shell's shield: its profile's
// mode, changed for its site (site_privacy.h) or for its window, and how many
// of its requests were blocked; and each of its other protections
// (PageProtection), changed the same ways. A window's settings last as long
// as its page's WebContents, which is its browser window's. See
// docs/architecture/AD-BLOCKING.md.

// Where a page's mode, or one of its protections, comes from.
enum class AdBlockingSetFor {
  kProfile,
  kSite,
  kWindow,
};

// A window a page opened, or a place it went, that popup blocking stopped
// (popup_blocking.h), which the shell may open after all.
struct BlockedPopup {
  // As the SDK's WEBVIEW_POPUP_BLOCK_REASONS.
  enum class Reason {
    // A window opened without a click.
    kNoClick,
    // A window the lists' `$popup` rules name, at its first address or one
    // it went to after.
    kAdPopup,
    // The page itself, leaving for an ad the lists' `$popunder` rules name
    // right after it opened a window.
    kPopunder,
    // The page itself, leaving for another site unseen and without a click
    // right after it opened a window.
    kTabUnder,
  };

  BlockedPopup();
  BlockedPopup(const BlockedPopup&);
  BlockedPopup& operator=(const BlockedPopup&);
  ~BlockedPopup();

  // Whether it was the page itself going somewhere, which opening it
  // continues in its window, rather than a window of its own.
  bool page_went() const {
    return reason == Reason::kPopunder || reason == Reason::kTabUnder;
  }

  // Unique in its page.
  int id = 0;
  GURL url;
  // The frame that asked for it.
  LoadSource source;
  Reason reason = Reason::kNoClick;
};

// What popup blocking stopped on one page, oldest first: at most the last
// kMost.
class BlockedPopupList {
 public:
  static constexpr size_t kMost = 20;
  // The longest URL listed. The page picks it, and every listed one goes to
  // the shell with each report.
  static constexpr size_t kLongestUrl = 8 * 1024;

  BlockedPopupList();
  BlockedPopupList(const BlockedPopupList&) = delete;
  BlockedPopupList& operator=(const BlockedPopupList&) = delete;
  ~BlockedPopupList();

  // Lists one more, the oldest going past kMost. Whether it did: not one with
  // a URL past kLongestUrl.
  bool Add(const GURL& url,
           const LoadSource& source,
           BlockedPopup::Reason reason);

  // Takes popup `id` off the list, or none when it is not listed.
  std::optional<BlockedPopup> Take(int id);

  void Clear();

  const std::vector<BlockedPopup>& popups() const { return popups_; }

 private:
  std::vector<BlockedPopup> popups_;
  int next_id_ = 1;
};

// One page's ad blocking. UI thread only.
class PagePrivacy : public content::WebContentsObserver,
                    public content::WebContentsUserData<PagePrivacy> {
 public:
  PagePrivacy(const PagePrivacy&) = delete;
  PagePrivacy& operator=(const PagePrivacy&) = delete;
  ~PagePrivacy() override;

  // The page's site, as PrivacySiteOf has it.
  std::string site() const;

  // The mode the page's requests are checked in: its window's, else its
  // site's, else its profile's.
  AdBlockingMode mode() const;
  AdBlockingSetFor set_for() const;

  // The mode a page at `page` would have in this window, as mode() has it
  // for the committed one: for a navigation before it commits.
  AdBlockingMode ModeFor(const GURL& page) const;

  // What the user hid on the page's site, oldest first, whatever its mode.
  std::vector<HiddenElement> hidden() const;
  // The selectors to hide in a page at `page` in this window: its site's,
  // and none where its mode is Off.
  std::vector<std::string> HiddenSelectorsFor(const GURL& page) const;

  // Requests blocked since the page was committed.
  int blocked() const { return blocked_; }

  // Counts a request the blocker refused.
  void CountBlocked();

  // What popup blocking stopped since the page was committed, as
  // BlockedPopupList keeps it.
  const std::vector<BlockedPopup>& blocked_popups() const {
    return blocked_popups_.popups();
  }

  // Lists one more, unless its URL is too long.
  void AddBlockedPopup(const GURL& url,
                       const LoadSource& source,
                       BlockedPopup::Reason reason);

  // Takes blocked popup `id` off the list, for the shell to open, or none
  // when it is not listed.
  std::optional<BlockedPopup> TakeBlockedPopup(int id);

  // Sets the mode for the window, or none for its site's or profile's.
  void SetForWindow(std::optional<AdBlockingMode> mode);

  // Whether `protection` is on for the committed page: off wherever its mode
  // is Off, else its window's, else its site's, else its profile's.
  bool IsOn(PageProtection protection) const;
  // As IsOn, for a page at `page` in this window: for a navigation before it
  // commits.
  bool IsOnFor(PageProtection protection, const GURL& page) const;
  // Where IsOn's answer comes from, the mode aside.
  AdBlockingSetFor SetFor(PageProtection protection) const;

  // Sets `protection` on or off for the window, or none for its site's or
  // profile's.
  void SetForWindow(PageProtection protection, std::optional<bool> on);

  // Runs `changed` when anything above changes: at once for a mode, whoever
  // set it, or a new page, and at most every quarter second for the count and
  // the blocked popups, which a page can add to without end.
  // One listener, the page's guest; another replaces it.
  void OnChanged(base::RepeatingClosure changed);

 private:
  friend class content::WebContentsUserData<PagePrivacy>;
  explicit PagePrivacy(content::WebContents* contents);

  // content::WebContentsObserver:
  void PrimaryPageChanged(content::Page& page) override;

  PrefService& prefs() const;
  void Changed();
  // Changed() within a quarter second, once for all until then.
  void ChangedSoon();

  PrefChangeRegistrar watched_;
  std::optional<AdBlockingMode> window_;
  std::map<PageProtection, bool> window_protections_;
  int blocked_ = 0;
  BlockedPopupList blocked_popups_;
  base::RepeatingClosure changed_;
  base::OneShotTimer report_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_PAGE_PRIVACY_H_
