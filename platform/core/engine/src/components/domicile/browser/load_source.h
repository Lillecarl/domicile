// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_LOAD_SOURCE_H_
#define COMPONENTS_DOMICILE_BROWSER_LOAD_SOURCE_H_

#include <optional>

#include "content/public/common/referrer.h"
#include "url/origin.h"

namespace domicile {

// What asked for a load: a page or an extension, or with no `initiator` the
// user, as when they type an address. An address a page or an extension picked
// loads as theirs, as in Chrome.
struct LoadSource {
  LoadSource();
  explicit LoadSource(std::optional<url::Origin> initiator,
                      content::Referrer referrer = content::Referrer());
  LoadSource(const LoadSource&);
  LoadSource& operator=(const LoadSource&);
  ~LoadSource();

  std::optional<url::Origin> initiator;
  content::Referrer referrer;
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_LOAD_SOURCE_H_
