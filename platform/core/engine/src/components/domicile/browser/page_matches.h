// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_PAGE_MATCHES_H_
#define COMPONENTS_DOMICILE_BROWSER_PAGE_MATCHES_H_

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "base/values.h"
#include "content/public/common/isolated_world_ids.h"

namespace domicile {

// Chrome's ISOLATED_WORLD_ID_CHROME_INTERNAL, the world for Chrome's own reads
// of a page, which //components cannot include. The page's own script cannot
// reach it, and a read leaves nothing in it.
inline constexpr int32_t kChromeInternalWorld =
    content::ISOLATED_WORLD_ID_CONTENT_END + 3;

// How a shell counts, follows the count of, and clicks the elements in a
// <webview>'s page that match a CSS selector. See WebViewGuest.CountMatches,
// NextMatchCount and ClickMatch in
// components/domicile/mojom/web_view_guest.mojom.

// The script that counts `selector`'s matches in the page's document. The
// selector is a JSON string literal in it, so no selector can end the call
// and run script of its own.
std::u16string CountMatchesScript(std::string_view selector);

// The script that answers how many elements in the page's document match
// `selector` once that is no longer `count`: at once when it already differs,
// else when a change to the document makes it differ, heard by a
// MutationObserver rather than read on a timer. A promise until then, which
// mojom::PageMatches awaits. Quoted as in CountMatchesScript.
std::u16string NextCountScript(std::string_view selector, int32_t count);

// The count the script answered with, or nothing when it threw or the page
// went before it ran: either way the result is not a number.
std::optional<int32_t> CountFrom(const base::Value& result);

// The script that clicks the first shown element in the page's document
// matching `selector` (what checkVisibility() says shows), as a press of the
// mouse's main button on its middle does: it scrolls the element into view,
// then sends it pointerdown, mousedown, pointerup, mouseup and click. Answers
// whether an element matched. The selector is a JSON string literal in it, as
// in CountMatchesScript.
std::u16string ClickMatchScript(std::string_view selector);

// Whether the click script found an element to click, or nothing when it
// threw or the page went before it ran.
std::optional<bool> ClickedFrom(const base::Value& result);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_PAGE_MATCHES_H_
