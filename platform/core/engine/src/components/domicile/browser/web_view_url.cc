// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/web_view_url.h"

#include <string_view>

#include "components/domicile/common/domicile_scheme.h"
#include "url/gurl.h"
#include "url/origin.h"
#include "url/url_constants.h"

namespace domicile {

bool MayShowInWebView(const GURL& url, std::string_view app_host) {
  // Unwrapped once: each level of a long nested one copies the rest of it, and
  // no page has the source of a source.
  const GURL page = url.SchemeIs(url::kViewSourceScheme)
                        ? GURL(url.GetContent())
                        : url;
  if (page.SchemeIs(url::kViewSourceScheme)) {
    return false;
  }
  const url::Origin origin = url::Origin::Create(page);
  return origin.scheme() != kDomicileScheme ||
         (!app_host.empty() && origin.host() == app_host);
}

}  // namespace domicile
