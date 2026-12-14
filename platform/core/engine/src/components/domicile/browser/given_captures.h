// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_GIVEN_CAPTURES_H_
#define COMPONENTS_DOMICILE_BROWSER_GIVEN_CAPTURES_H_

#include <cstdint>
#include <set>
#include <utility>

#include "third_party/blink/public/mojom/mediastream/media_stream.mojom.h"
#include "url/origin.h"

namespace domicile {

// The cameras and microphones the shell let a <webview>'s current page
// capture, by the requesting origin, for origins that are not sites.
//
// Chrome stores no permission for a page that is not a site, such as an app's
// domicile:// page, so its check says no even to a page the shell just let
// capture, and enumerateDevices() then hides every device's id and name. A
// site's permission is Chrome's to store and check, so a site gets nothing
// here. WebViewGuest::CheckMediaAccessPermission answers yes for what this
// holds.
class GivenCaptures {
 public:
  GivenCaptures();
  GivenCaptures(const GivenCaptures&) = delete;
  GivenCaptures& operator=(const GivenCaptures&) = delete;
  ~GivenCaptures();

  // The current page, counted from 0. A request takes it when it goes out
  // and hands it back to Answered.
  uint64_t page() const { return page_; }

  // A media request from `origin`, sent while `page` was current, was
  // answered with `devices` and `result`. Only an answer of OK for the
  // current page gives anything: an answer that arrives after the page
  // changed was for the old page.
  void Answered(uint64_t page,
                const url::Origin& origin,
                const blink::mojom::StreamDevicesSet& devices,
                blink::mojom::MediaStreamRequestResult result);

  // Whether a device of `type` was given to `origin`.
  bool Gave(const url::Origin& origin,
            blink::mojom::MediaStreamType type) const;

  // Forgets everything given, for a new page.
  void Clear();

 private:
  uint64_t page_ = 0;
  std::set<std::pair<url::Origin, blink::mojom::MediaStreamType>> given_;
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_GIVEN_CAPTURES_H_
