// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/app_scope.h"

#include "url/gurl.h"
#include "url/origin.h"

namespace domicile {

bool InAppScope(const GURL& start, const GURL& url) {
  // An opaque origin, as about:blank's, is not even its own.
  return start.is_valid() && url.is_valid() &&
         url::IsSameOriginWith(start, url) &&
         url.path().starts_with(start.GetWithoutFilename().path());
}

}  // namespace domicile
