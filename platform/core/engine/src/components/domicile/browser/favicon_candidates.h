// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_FAVICON_CANDIDATES_H_
#define COMPONENTS_DOMICILE_BROWSER_FAVICON_CANDIDATES_H_

#include <vector>

#include "third_party/blink/public/mojom/favicon/favicon_url.mojom-forward.h"
#include "url/gurl.h"

namespace domicile {

// The addresses of the icons a page links, each once, best for a launcher
// first: SVG, then the largest, then the first linked. At most 32. Matches the
// compositor's ranking in `domicile_host::favicons`.
std::vector<GURL> FaviconsBestFirst(
    const std::vector<blink::mojom::FaviconURLPtr>& linked);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_FAVICON_CANDIDATES_H_
