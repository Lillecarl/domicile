// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_PRIVATE_AREAS_H_
#define COMPONENTS_DOMICILE_BROWSER_PRIVATE_AREAS_H_

#include <string>
#include <vector>

#include "base/functional/callback_forward.h"
#include "base/time/time.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "ui/gfx/geometry/rect.h"

namespace domicile {

// The attribute a shell marks what shows a private page with, such as a
// private window's title or address. See docs/AGENTS.md.
inline constexpr char kPrivateAttribute[] = "data-domicile-private";

// The script `private_areas` runs in the shell's page, in a world of its own:
// for each element marked kPrivateAttribute, through open shadow roots, the
// box of what it draws, as [x, y, width, height] in CSS pixels.
//
// What a mark draws is its own box and every descendant's, each grown by its
// box shadows and outline, so a dot hung off a tab's icon is covered too. A
// box is cut to the boxes its in-flow ancestors clip their overflow to, so a
// long title cut to its tab covers only the tab; one taken out of flow is
// not cut, since what clips it is not known here, and covers more rather
// than less. What is not drawn, under `opacity: 0`, `visibility: hidden` or
// `clip-path: inset(50%)`, covers nothing, such as a tooltip mounted unseen at
// the page's corner before it is placed, or an input kept there for its form.
inline constexpr char16_t kMarkedPrivateScript[] = uR"JS((() => {
  // How far `style`'s box shadows and outline draw past its border box:
  // [left, top, right, bottom].
  const reach = (style) => {
    // Commas inside a color's parentheses don't split shadows.
    const shadows =
      style.boxShadow === "none"
        ? []
        : style.boxShadow
            .split(/,(?![^(]*\))/)
            .filter((shadow) => !/\binset\b/.test(shadow))
            .map((shadow) => {
              const [x = 0, y = 0, blur = 0, spread = 0] = (
                shadow.replace(/\([^)]*\)/g, "").match(/-?[\d.]+(?=px)/g) ??
                []
              ).map(Number);
              const out = blur + spread;
              return [out - x, out - y, out + x, out + y];
            });
    const outline =
      style.outlineStyle === "none"
        ? 0
        : parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    return [0, 1, 2, 3].map((side) =>
      Math.max(0, outline, ...shadows.map((shadow) => shadow[side])),
    );
  };
  // A clip that leaves nothing.
  const EMPTY = { left: 0, top: 0, right: 0, bottom: 0 };
  // `box` cut to `clip`, or undefined where nothing is left.
  const cut = (box, clip) => {
    const left = clip === undefined ? box.left : Math.max(box.left, clip.left);
    const top = clip === undefined ? box.top : Math.max(box.top, clip.top);
    const right =
      clip === undefined ? box.right : Math.min(box.right, clip.right);
    const bottom =
      clip === undefined ? box.bottom : Math.min(box.bottom, clip.bottom);
    return right > left && bottom > top
      ? { left, top, right, bottom }
      : undefined;
  };
  // Whether `style` takes its element out of flow, so what clips it is its
  // containing block's, not known here.
  const outOfFlow = (style) =>
    style.position === "absolute" || style.position === "fixed";
  // Whether `style` clips its element's descendants to its box.
  const clips = (style) =>
    style.overflowX !== "visible" || style.overflowY !== "visible";
  // Whether `element` is drawn, not under `opacity: 0` or
  // `visibility: hidden`.
  const drawn = (element) =>
    element.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
    });
  // What `element`'s in-flow ancestors clip it to, through shadow roots, or
  // undefined where none does.
  const clipOf = (element) => {
    const parent = outOfFlow(getComputedStyle(element))
      ? undefined
      : (element.parentElement ?? element.parentNode?.host);
    if (parent === undefined) {
      return undefined;
    }
    const above = clipOf(parent);
    return clips(getComputedStyle(parent))
      ? (cut(parent.getBoundingClientRect(), above) ?? EMPTY)
      : above;
  };
  // The boxes `node` and its descendants draw, cut to `clip`.
  const paint = (node, clip) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = cut(range.getBoundingClientRect(), clip);
      // A text node right in a shadow root has its host for a parent.
      const parent = node.parentElement ?? node.parentNode.host;
      return box !== undefined && drawn(parent) ? [box] : [];
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return [];
    }
    const style = getComputedStyle(node);
    // Cuts away its element and all it holds, even out of flow.
    if (style.clipPath === "inset(50%)") {
      return [];
    }
    const own = outOfFlow(style) ? undefined : clip;
    const box = node.getBoundingClientRect();
    const [left, top, right, bottom] = reach(style);
    const grown = cut(
      {
        left: box.left - left,
        top: box.top - top,
        right: box.right + right,
        bottom: box.bottom + bottom,
      },
      own,
    );
    const inner = clips(style) ? (cut(box, own) ?? EMPTY) : own;
    const children = [
      ...node.childNodes,
      ...(node.shadowRoot === null ? [] : node.shadowRoot.childNodes),
    ];
    return [
      ...(grown !== undefined && drawn(node) ? [grown] : []),
      ...children.flatMap((child) => paint(child, inner)),
    ];
  };
  // What `element` draws, as [x, y, width, height], or undefined where it
  // draws nothing.
  const area = (element) => {
    const boxes = paint(element, clipOf(element));
    if (boxes.length === 0) {
      return undefined;
    }
    const left = Math.min(...boxes.map((box) => box.left));
    const top = Math.min(...boxes.map((box) => box.top));
    const right = Math.max(...boxes.map((box) => box.right));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    return [left, top, right - left, bottom - top];
  };
  const visit = (root) =>
    [...root.querySelectorAll("*")].flatMap((element) => [
      ...(element.hasAttribute("data-domicile-private")
        ? [area(element)].filter((found) => found !== undefined)
        : []),
      ...(element.shadowRoot === null ? [] : visit(element.shadowRoot)),
    ]);
  return visit(document);
})())JS";

// What kMarkedPrivateScript `said`, each box grown to whole pixels, or why it
// is not what the script returns.
base::expected<std::vector<gfx::Rect>, std::string> MarkedPrivateAreas(
    const base::Value& said);

// A callback that runs `said` with the first of what it is given and, after
// `patience`, none. A shell page that hangs never answers the script.
base::OnceCallback<void(base::Value)> OrNoneAfter(
    base::TimeDelta patience,
    base::OnceCallback<void(base::Value)> said);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_PRIVATE_AREAS_H_
