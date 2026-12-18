// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/page_matches.h"

#include "base/json/string_escape.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"

namespace domicile {

std::u16string CountMatchesScript(std::string_view selector) {
  // Document.prototype's, as the page can clobber `document`'s own name with
  // an element named querySelectorAll, which every world sees.
  return base::UTF8ToUTF16(
      base::StrCat({"Document.prototype.querySelectorAll.call(document, ",
                    base::GetQuotedJSONString(selector), ").length"}));
}

std::u16string NextCountScript(std::string_view selector, int32_t count) {
  // querySelectorAll is Document.prototype's, as in CountMatchesScript. The
  // page's changes are checked at most every quarter second, so a busy page
  // runs one query per check rather than one per mutation, on
  // scheduler.postTask, whose tasks the page cannot cancel as it could a
  // timer's id. A query that throws settles the promise, so it never waits
  // forever.
  return base::UTF8ToUTF16(base::StrCat(
      {"((selector, count) => {"
       "const query = Document.prototype.querySelectorAll;"
       "const now = () => query.call(document, selector).length;"
       "const first = now();"
       "if (first !== count) { return first; }"
       "return new Promise((resolve, reject) => {"
       "let due = false;"
       "const check = () => {"
       "due = false;"
       "try {"
       "const next = now();"
       "if (next !== count) { observer.disconnect(); resolve(next); }"
       "} catch (error) { observer.disconnect(); reject(error); }"
       "};"
       "const observer = new MutationObserver(() => {"
       "if (!due) { due = true;"
       " scheduler.postTask(check, { delay: 250 }); }"
       "});"
       "observer.observe(document,"
       " { attributes: true, childList: true, subtree: true });"
       "});"
       "})(",
       base::GetQuotedJSONString(selector), ", ", base::NumberToString(count),
       ")"}));
}

std::optional<int32_t> CountFrom(const base::Value& result) {
  return result.is_int() ? std::make_optional(result.GetInt()) : std::nullopt;
}

std::u16string ClickMatchScript(std::string_view selector) {
  return base::UTF8ToUTF16(base::StrCat(
      {"((selector) => {"
       "const element = [...Document.prototype.querySelectorAll"
       ".call(document, selector)]"
       ".find((each) => each.checkVisibility());"
       "if (element === undefined) { return false; }"
       "element.scrollIntoView({ block: 'nearest', inline: 'nearest' });"
       "const box = element.getBoundingClientRect();"
       "const at = { bubbles: true, cancelable: true, composed: true,"
       " button: 0, clientX: box.left + box.width / 2,"
       " clientY: box.top + box.height / 2 };"
       "const pointer = { ...at, isPrimary: true, pointerId: 1,"
       " pointerType: 'mouse' };"
       "element.dispatchEvent(new PointerEvent('pointerdown',"
       " { ...pointer, buttons: 1 }));"
       "element.dispatchEvent(new MouseEvent('mousedown',"
       " { ...at, buttons: 1 }));"
       "element.dispatchEvent(new PointerEvent('pointerup', pointer));"
       "element.dispatchEvent(new MouseEvent('mouseup', at));"
       "element.dispatchEvent(new MouseEvent('click', at));"
       "return true;"
       "})(",
       base::GetQuotedJSONString(selector), ")"}));
}

std::optional<bool> ClickedFrom(const base::Value& result) {
  return result.is_bool() ? std::make_optional(result.GetBool()) : std::nullopt;
}

}  // namespace domicile
